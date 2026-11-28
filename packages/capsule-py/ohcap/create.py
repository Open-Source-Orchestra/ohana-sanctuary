# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Create a capsule (spec §7, §13.4, §13.5, §13.7).

1. collect candidate files under ``src_dir`` by ``policy.allow`` (default **deny**), minus ``policy.deny`` and the
   built-in deny list;  2. assign each file to a group;  3. scan every allowed file for secrets (``on_secret="fail"``
   aborts and lists findings, ``"exclude"`` drops the file and records it in ``blocked``);  4. build the manifest and the
   streams, encrypt chunks and manifest, wrap the CDK for ≥ 1 recipient, build the header, sign.

Nothing here logs plaintext, keys, passphrases or scan previews. Symlinks are never followed; only regular files and
``mode & 0o777`` are carried. The capsule directory is written under a temporary name and renamed: all or nothing.

``rng`` is for **tests and vectors only** (spec §13.7): production code never passes it and gets ``os.urandom``.
"""

from __future__ import annotations

import errno
import hashlib
import heapq
import os
import stat
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable

from . import b64u
from .canon import canonicalize
from .clock import format_now
from .errors import CapsuleError, internal_error
from .fsio import errno_code, fsync_dir, open_regular, read_fd_limited, rmtree_quiet, write_new_file, iter_fd
from .globs import BUILTIN_DENY, DEFAULT_ALLOW, Glob, compile_all
from .header import (
    CHUNK_SIZE_MAX, CHUNK_SIZE_MIN, DEFAULT_CHUNK_SIZE, HEX64_RE, HYDRATION, MAX_SEQ, MAX_WRAPS, capsule_aad, is_int,
    signature_message, validate_header,
)
from .manifest import MAX_GLOBS, MAX_NOT_ALLOWED_LISTED, agent_problem, growth_problem, probes_problem, validate_manifest
from .pathrules import find_collision, fold, group_of, is_reserved, nfc, unsafe_why, utf8_key
from .prims import (
    SPEC, SUITE, agent_ref_bytes, aead_seal, be64, ed25519_public_raw, ed25519_sign, hkdf, load_ed25519_private,
    sha256_hex, system_rng,
)
from .scanner import scan_for_secrets
from .wraps import coerce_recipient, validate_recipient, wrap_cdk

MAX_FILE_BYTES = 256 * 1024 * 1024  # 256 MiB (§13.5, CAP-4): a larger file is reported as `too-large` and never read — one huge file never stops the backup of everything else
_READ_BLOCK = 1 << 20

__all__ = ["create_capsule", "CreateResult", "DEFAULT_ALLOW", "BUILTIN_DENY", "is_builtin_denied"]


@dataclass
class CreateResult:
    capsule_id: str
    dir: str
    header: dict
    report: dict = field(default_factory=dict)  # {included:[{path,bytes,group}], blocked:[{path,reason,action}], chunks, warnings}


# ------------------------------------------------------------------------------------------------------ options


def _checked_rng(rng: Callable[[int], bytes] | None) -> Callable[[int], bytes]:
    base = rng or system_rng

    def draw(n: int) -> bytes:
        out = base(n)
        if not isinstance(out, (bytes, bytearray)) or len(out) != n:
            raise CapsuleError("bad-rng", "rng must return exactly the requested number of bytes")
        return bytes(out)

    return draw


# --------------------------------------------------------------------------------------------------------- walk


class _Rev:
    """Reverses ordering so ``heapq`` keeps the *largest* key at the top (bounded "k smallest" collector)."""

    __slots__ = ("k",)

    def __init__(self, k: bytes):
        self.k = k

    def __lt__(self, other: "_Rev") -> bool:
        return self.k > other.k


@dataclass
class _Cand:
    path: str  # NFC, '/'-separated
    real: bytes  # the on-disk name (bytes) — what we open
    size: int
    mode: int
    group: str = ""
    sha256: str = ""
    bytes: int = 0


_BUILTIN = compile_all(BUILTIN_DENY)


def is_builtin_denied(path: str) -> bool:
    """Is this capsule path covered by the built-in deny list (spec §7.1)? Matched CASE-INSENSITIVELY, against the folded path (§13.4): the one check every
    consumer should use, so none re-implements the list case-sensitively."""
    folded = fold(nfc(path))
    return any(g.match(folded) for g in _BUILTIN)


class _Walker:
    def __init__(self, src: bytes, out_id: tuple[int, int] | None, allow: list[Glob], deny: list[Glob]):
        self.src = src
        self.out_id = out_id  # (st_dev, st_ino) of the directory that receives the new capsule, if it exists
        self.builtin = compile_all(BUILTIN_DENY)
        self.allow, self.deny = allow, deny
        self.cands: list[_Cand] = []
        self.blocked: list[tuple[str, str]] = []
        self._na_heap: list[_Rev] = []
        self.na_total = 0

    def _not_allowed(self, path: str) -> None:
        self.na_total += 1
        heapq.heappush(self._na_heap, _Rev(path.encode("utf-8")))
        if len(self._na_heap) > MAX_NOT_ALLOWED_LISTED:
            heapq.heappop(self._na_heap)

    def not_allowed_entries(self) -> list[tuple[str, str]]:
        out = [(r.k.decode("utf-8"), "not-allowed") for r in sorted(self._na_heap, key=lambda r: r.k)]
        if self.na_total > MAX_NOT_ALLOWED_LISTED:
            out.append(("*", f"not-allowed:+{self.na_total - MAX_NOT_ALLOWED_LISTED}-more"))
        return out

    def _dir_denied(self, rel: str) -> str | None:
        folded = fold(rel)  # the built-in list is case-insensitive (§13.4); policy.deny stays exactly as the owner wrote it
        if any(g.match_dir_probe(folded) for g in self.builtin):
            return "deny:builtin"
        if any(g.match_dir_probe(rel) for g in self.deny):
            return "deny:policy"
        return None

    def run(self) -> None:
        try:
            os.stat(self.src)  # srcDir itself may be a symlink; entries inside never are followed
        except OSError:
            raise CapsuleError("source-unreadable", "src_dir cannot be read") from None
        stack: list[tuple[bytes, str]] = [(self.src, "")]
        while stack:
            abs_dir, rel_dir = stack.pop()
            try:
                with os.scandir(abs_dir) as it:
                    entries = sorted((e.name for e in it))
            except OSError as e:
                if rel_dir == "":
                    raise CapsuleError("source-unreadable", f"src_dir cannot be read ({errno_code(e)})") from None
                self.blocked.append((rel_dir + "/", f"unreadable:{errno_code(e)}"))
                continue
            subdirs: list[tuple[bytes, str]] = []
            for name_b in entries:
                real = os.path.join(abs_dir, name_b)
                try:
                    name = name_b.decode("utf-8")
                except UnicodeDecodeError:
                    # never a lossy rendering of the name: only its length (file or directory alike; a directory is not entered)
                    label = (rel_dir + "/" if rel_dir else "") + f"<{len(name_b)}-byte name>"
                    self.blocked.append((label, "unsafe-path:invalid-utf8"))
                    continue
                rel = (rel_dir + "/" if rel_dir else "") + nfc(name)
                try:
                    st = os.lstat(real)
                except FileNotFoundError:
                    self.blocked.append((rel, "vanished"))
                    continue
                except OSError as e:
                    self.blocked.append((rel, f"unreadable:{errno_code(e)}"))
                    continue
                if stat.S_ISDIR(st.st_mode):
                    if self.out_id is not None and (st.st_dev, st.st_ino) == self.out_id:
                        self.blocked.append((rel + "/", "capsule-output"))
                        continue
                    reason = self._dir_denied(rel)
                    if reason:
                        self.blocked.append((rel + "/", reason))
                        continue
                    subdirs.append((real, rel))
                else:
                    self._file(rel, real, st)
            stack.extend(reversed(subdirs))

    def _file(self, rel: str, real: bytes, st: os.stat_result) -> None:
        if is_reserved(rel):
            self.blocked.append((rel, "reserved-name"))
            return
        why = unsafe_why(rel)
        if why is not None:
            self.blocked.append((rel, f"unsafe-path:{why}"))
            return
        if any(g.match(fold(rel)) for g in self.builtin):
            self.blocked.append((rel, "deny:builtin"))
            return
        if any(g.match(rel) for g in self.deny):
            self.blocked.append((rel, "deny:policy"))
            return
        if not any(g.match(rel) for g in self.allow):
            self._not_allowed(rel)
            return
        if stat.S_ISLNK(st.st_mode):
            self.blocked.append((rel, "symlink"))
            return
        if not stat.S_ISREG(st.st_mode):
            self.blocked.append((rel, "not-regular-file"))
            return
        if st.st_size > MAX_FILE_BYTES:
            self.blocked.append((rel, "too-large"))
            return
        self.cands.append(_Cand(rel, real, st.st_size, st.st_mode & 0o777))


# ------------------------------------------------------------------------------------------------------ the create


def _scan_candidates(cands: list[_Cand], on_secret: str) -> tuple[list[_Cand], list[tuple[str, str]], list[dict]]:
    """Read, hash and scan every allowed file. Returns (kept, newly blocked, findings)."""
    kept: list[_Cand] = []
    blocked: list[tuple[str, str]] = []
    findings: list[dict] = []
    for c in sorted(cands, key=lambda c: utf8_key(c.path)):
        try:
            fd = open_regular(c.real)
        except FileNotFoundError:
            blocked.append((c.path, "vanished"))
            continue
        except CapsuleError:
            blocked.append((c.path, "not-regular-file"))
            continue
        except OSError as e:
            blocked.append((c.path, "symlink" if e.errno == errno.ELOOP else f"unreadable:{errno_code(e)}"))
            continue
        try:
            size = os.fstat(fd).st_size
            if size > MAX_FILE_BYTES:
                blocked.append((c.path, "too-large"))
                continue
            data = read_fd_limited(fd, size)  # at most what the file reported when it was examined: one that grows meanwhile cannot grow the allocation (the seal's re-read catches the change)
        except OSError as e:
            blocked.append((c.path, f"unreadable:{errno_code(e)}"))
            continue
        finally:
            os.close(fd)
        try:
            found = scan_for_secrets(data, path=c.path)
        except Exception:  # noqa: BLE001 — a scanner that fails on one file excludes THAT file (reported, never silently included, never aborting the capsule; §13.5)
            blocked.append((c.path, "unreadable:scan"))
            continue
        c.sha256, c.bytes = sha256_hex(data), len(data)
        if found:
            if on_secret == "fail":
                findings.extend(found)
            else:
                # one entry per distinct rule that fired (a file can trip several); the final sort orders them by (path, reason)
                blocked.extend((c.path, "secret:" + rule) for rule in sorted({f["rule"] for f in found}))
            continue
        kept.append(c)
    return kept, blocked, findings


def _group_order(names: Iterable[str]) -> list[str]:
    rank = lambda n: (0, b"") if n == "core" else ((2, b"") if n == "rest" else (1, utf8_key(n)))  # noqa: E731
    return sorted(set(names), key=rank)


class _Streamer:
    """Cuts a group's byte stream into ``chunk_size`` pieces (the last may be shorter) and hands each to ``emit``."""

    def __init__(self, chunk_size: int, emit: Callable[[bytes], None]):
        self.size, self.emit, self.buf = chunk_size, emit, bytearray()

    def feed(self, data: bytes) -> None:
        mv = memoryview(data)
        if self.buf:
            take = mv[: self.size - len(self.buf)]
            self.buf += take
            mv = mv[len(take):]
            if len(self.buf) == self.size:
                self.emit(bytes(self.buf))
                self.buf.clear()
        while len(mv) >= self.size:
            self.emit(bytes(mv[: self.size]))
            mv = mv[self.size:]
        if len(mv):
            self.buf += mv

    def finish(self) -> None:
        if self.buf:
            self.emit(bytes(self.buf))
            self.buf.clear()


def create_capsule(
    *,
    src_dir: str | os.PathLike,
    out_dir: str | os.PathLike,
    agent: dict,
    policy: dict,
    recipients: list,
    owner_secret_key: Any,
    ref_key: bytes,
    seq: int = 1,
    previous: str | None = None,
    growth: list | None = None,
    probes: list | None = None,
    now: Any = None,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    on_secret: str = "fail",
    rng: Callable[[int], bytes] | None = None,
) -> CreateResult:
    """Create ``<out_dir>/<capsule_id>/`` from the files under ``src_dir``. See the module docstring and spec §7/§13."""
    try:
        return _create(
            src_dir, out_dir, agent, policy, recipients, owner_secret_key, ref_key, seq, previous, growth, probes, now,
            chunk_size, on_secret, rng,
        )
    except CapsuleError:
        raise
    except Exception as exc:  # noqa: BLE001 — never leak user data through a foreign exception message
        raise internal_error(exc) from None


def _create(src_dir, out_dir, agent, policy, recipients, owner_secret_key, ref_key, seq, previous, growth, probes, now, chunk_size, on_secret, rng) -> CreateResult:  # noqa: C901
    # ---- options (fail early, before any file is read) ------------------------------------------------------------
    if not isinstance(src_dir, (str, os.PathLike, bytes)) or not isinstance(out_dir, (str, os.PathLike, bytes)):
        raise CapsuleError("bad-options", "src_dir and out_dir are required")
    # (the reference reuses its manifest validators for the agent, the policy, the growth entries and the probes: their refusals are
    # `manifest-malformed` — the class the vectors' `create_checks` pin — not a separate "bad option" class)
    problem = agent_problem(agent)
    if problem:
        raise CapsuleError("manifest-malformed", problem)
    if not isinstance(policy, dict) or not isinstance(policy.get("allow"), list) or not policy["allow"]:
        raise CapsuleError("bad-options", "policy.allow is required and non-empty (default deny)")
    if set(policy.keys()) - {"allow", "deny"}:
        raise CapsuleError("bad-options", "policy has unknown fields")
    deny_patterns = policy.get("deny", [])
    if not isinstance(deny_patterns, list):
        raise CapsuleError("bad-options", "policy.deny must be a list")
    for which, globs in (("allow", policy["allow"]), ("deny", deny_patterns)):
        if len(globs) > MAX_GLOBS:  # the reader refuses more (§13.9): say so before a single file is read, not after the capsule is sealed
            raise CapsuleError("manifest-malformed", f"policy.{which} has more than {MAX_GLOBS} globs")
    try:
        allow = compile_all(policy["allow"])
        deny = compile_all(deny_patterns)
    except CapsuleError as e:
        raise CapsuleError("manifest-malformed", f"policy holds an unsupported glob ({e.message})") from None
    if on_secret not in ("fail", "exclude"):
        raise CapsuleError("bad-options", "on_secret must be 'fail' or 'exclude'")
    if not is_int(seq) or not 1 <= seq <= MAX_SEQ:
        raise CapsuleError("bad-options", "seq must be an integer ≥ 1")
    if seq == 1 and previous is not None:
        raise CapsuleError("bad-options", "previous must be null when seq is 1")
    if seq > 1 and not (isinstance(previous, str) and HEX64_RE.fullmatch(previous)):
        raise CapsuleError("bad-options", "previous must be the previous capsule_id when seq > 1")
    if not is_int(chunk_size) or not CHUNK_SIZE_MIN <= chunk_size <= CHUNK_SIZE_MAX:
        raise CapsuleError("bad-options", "chunk_size must be an integer in [16, 2^28]")
    for what, value in (("growth", growth), ("probes", probes)):
        if value is not None and not isinstance(value, (list, tuple)):
            raise CapsuleError("bad-options", f"{what} must be a list")
    growth = list(growth or [])
    probes = list(probes or [])
    problem = growth_problem(growth)
    if problem:
        raise CapsuleError("manifest-malformed", problem)
    if not isinstance(ref_key, (bytes, bytearray)) or len(ref_key) != 32:
        raise CapsuleError("bad-key", "ref_key must be exactly 32 bytes")
    owner = load_ed25519_private(owner_secret_key)
    recips = [coerce_recipient(r) for r in (recipients or [])]
    if not 1 <= len(recips) <= MAX_WRAPS:
        raise CapsuleError("bad-recipient", "1..32 recipients are required")
    for r in recips:
        validate_recipient(r)
    if len({r.kid for r in recips}) != len(recips):
        raise CapsuleError("bad-recipient", "recipient kids must be unique")
    created = format_now(now)
    draw = _checked_rng(rng)

    # ---- walk, hash, scan -----------------------------------------------------------------------------------------
    src_b = os.fsencode(os.fspath(src_dir))
    try:
        ost = os.stat(os.fsencode(os.fspath(out_dir)))
        out_id: tuple[int, int] | None = (ost.st_dev, ost.st_ino) if stat.S_ISDIR(ost.st_mode) else None
    except OSError:
        out_id = None  # not created yet: nothing to skip
    walker = _Walker(src_b, out_id, allow, deny)
    walker.run()
    kept, blocked_scan, findings = _scan_candidates(walker.cands, on_secret)
    if findings:
        findings.sort(key=lambda f: (utf8_key(f["path"]), f["line"], f["rule"]))
        shown = ", ".join(f"{f['path']}: {f['rule']}@{f['line']}" for f in findings[:20])
        more = f" (+{len(findings) - 20} more)" if len(findings) > 20 else ""
        raise CapsuleError(
            "secrets-found",
            f"{len({f['path'] for f in findings})} file(s) look like they contain secrets — {shown}{more}",
            findings=[{"path": f["path"], "rule": f["rule"], "line": f["line"]} for f in findings],
        )
    blocked_all = walker.blocked + walker.not_allowed_entries() + blocked_scan
    if not kept:
        raise CapsuleError("nothing-to-capsule", "no file is allowed, readable and free of secrets")
    for c in kept:
        c.group = group_of(c.path)
    if find_collision(c.path for c in kept) is not None:
        raise CapsuleError("path-collision", "two files collide after case/Unicode folding (or share a directory name)")
    included_paths = {c.path for c in kept}
    problem = probes_problem(probes, included_paths)
    if problem:
        raise CapsuleError("manifest-malformed", problem)

    # ---- plan -----------------------------------------------------------------------------------------------------
    group_names = _group_order(c.group for c in kept)
    by_group: dict[str, list[_Cand]] = {g: [] for g in group_names}
    for c in kept:  # one pass: never a scan of every file per group (CAP-5)
        by_group[c.group].append(c)
    for members in by_group.values():
        members.sort(key=lambda c: utf8_key(c.path))
    group_bytes = {g: sum(c.bytes for c in by_group[g]) for g in group_names}
    chunk_counts = {g: -(-group_bytes[g] // chunk_size) for g in group_names}
    total_chunks = sum(chunk_counts.values())

    # ---- randomness, keys, wraps (draw order is spec §13.7) -----------------------------------------------------
    cdk = draw(32)
    salt = draw(16)
    manifest_nonce = draw(12)
    wraps: list[dict] = []
    for r in recips:
        rec, _inter = wrap_cdk(r, cdk, draw)
        wraps.append(rec)
    owner_pub_raw = ed25519_public_raw(owner)
    header_stub = {"salt": b64u.encode(salt), "owner_pub": b64u.encode(owner_pub_raw), "seq": seq}
    aad = capsule_aad(header_stub)

    # ---- seal: stream, encrypt, write (all inside a temporary directory) ---------------------------------------
    out_b = os.fsencode(os.fspath(out_dir))
    os.makedirs(out_b, exist_ok=True)
    tmp = os.path.join(out_b, b".capsule-tmp-" + os.urandom(8).hex().encode("ascii"))
    os.mkdir(tmp, 0o700)
    try:
        os.mkdir(os.path.join(tmp, b"chunks"), 0o700)
        chunk_names: list[str] = []

        def emit(plain: bytes) -> None:
            i = len(chunk_names)
            key = hkdf(cdk, b"ohana-capsule/0.1/chunk/" + str(i).encode("ascii"), 32)
            ct = aead_seal(key, b"\x00\x00\x00\x00" + be64(i), aad + be64(i) + be64(total_chunks), plain)
            name = sha256_hex(ct)
            write_new_file(os.path.join(tmp, b"chunks", name.encode("ascii") + b".chunk"), ct)
            chunk_names.append(name)

        groups_out: list[dict] = []
        files_out: list[dict] = []
        for g in group_names:
            first = len(chunk_names)
            streamer = _Streamer(chunk_size, emit)
            offset = 0
            for c in by_group[g]:
                h = hashlib.sha256()
                n = 0
                try:
                    fd = open_regular(c.real)
                except OSError:
                    raise CapsuleError("file-changed", f"{c.path} changed between scan and seal") from None
                try:
                    for block in iter_fd(fd, _READ_BLOCK):
                        h.update(block)
                        n += len(block)
                        if n > c.bytes:
                            break
                        streamer.feed(block)
                finally:
                    os.close(fd)
                if n != c.bytes or h.hexdigest() != c.sha256:
                    raise CapsuleError("file-changed", f"{c.path} changed between scan and seal")
                files_out.append(
                    {"path": c.path, "sha256": c.sha256, "bytes": c.bytes, "group": g, "offset": offset, "mode": c.mode}
                )
                offset += c.bytes
            streamer.finish()
            if len(chunk_names) - first != chunk_counts[g]:
                raise CapsuleError("internal-error", "chunk bookkeeping diverged")
            groups_out.append(
                {
                    "name": g,
                    "kind": "core" if g == "core" else ("rest" if g == "rest" else "project"),
                    "chunks": list(range(first, first + chunk_counts[g])),
                    "bytes": group_bytes[g],
                }
            )

        blocked_entries = sorted(
            ({"path": p, "reason": r, "action": "excluded"} for p, r in blocked_all),
            key=lambda b: (utf8_key(b["path"]), utf8_key(b["reason"])),
        )
        manifest = {
            "spec": SPEC,
            "agent": agent,
            "groups": groups_out,
            "files": files_out,
            "chunk_ct_sha256": chunk_names,
            "growth": growth,
            "blocked": blocked_entries,
            "probes": probes,
            "policy": {"allow": list(policy["allow"]), "deny": list(deny_patterns)},
        }
        manifest_ct = aead_seal(hkdf(cdk, b"ohana-capsule/0.1/manifest", 32), manifest_nonce, aad + b"manifest", canonicalize(manifest))
        header = {
            "spec": SPEC,
            "suite": SUITE,
            "created": created,
            "seq": seq,
            "previous": previous,
            "agent_ref": b64u.encode(agent_ref_bytes(bytes(ref_key), agent["slug"])),
            "owner_pub": b64u.encode(owner_pub_raw),
            "salt": b64u.encode(salt),
            "chunk_size": chunk_size,
            "chunks": {"count": total_chunks},
            "manifest": {"nonce": b64u.encode(manifest_nonce), "bytes": len(manifest_ct), "ct_sha256": sha256_hex(manifest_ct)},
            "wrapped_keys": wraps,
            "hydration": list(HYDRATION),
        }
        capsule_id = sha256_hex(canonicalize(header))
        header["capsule_id"] = capsule_id
        header_text = canonicalize(header)
        sig = b64u.encode(ed25519_sign(owner, signature_message(header_text)))

        # self-check: what we are about to publish must pass our own strict validators
        validate_header(header)
        validate_manifest(manifest, header)

        write_new_file(os.path.join(tmp, b"capsule.json"), header_text)
        write_new_file(os.path.join(tmp, b"capsule.sig"), sig.encode("ascii"))
        write_new_file(os.path.join(tmp, b"manifest.enc"), manifest_ct)
        fsync_dir(os.path.join(tmp, b"chunks"))
        fsync_dir(tmp)
        final = os.path.join(out_b, capsule_id.encode("ascii"))
        if os.path.lexists(final):
            raise CapsuleError("exists", "a capsule with this id already exists in out_dir")
        os.rename(tmp, final)
        fsync_dir(out_b)
    except BaseException:
        rmtree_quiet(tmp)
        raise

    warnings = [] if "core" in group_names else ["no-core-files"]
    report = {
        "included": [{"path": f["path"], "bytes": f["bytes"], "group": f["group"]} for f in files_out],
        "blocked": blocked_entries,
        "chunks": total_chunks,
        "warnings": warnings,
    }
    return CreateResult(capsule_id=capsule_id, dir=os.fsdecode(final), header=header, report=report)
