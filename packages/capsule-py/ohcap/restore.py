# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Restore a capsule (spec §8, §13.6).

``hydrate ∈ {core, project, full}``: decrypt **only** the groups needed (other chunk files are never requested from the
source), write files with path-traversal protection, verify each file's SHA-256, run the probes that concern restored
files, write ``restore-report.json`` (§10). Any integrity failure deletes everything: plaintext goes into a private
staging directory next to ``dest_dir`` and is renamed into place only after **every** check passed, so ``dest_dir`` never
holds partial plaintext — not even if the process is killed (the next restore sweeps the stale staging directory).

Restored files are **data**: nothing is ever imported or executed; modes become ``mode & 0o755 | 0o600``, directories
``0o700``. A failed *probe* is the one exception to "delete everything": the files authenticated, so they are kept and the
report says ``ok: false``; the Reserve decides what to do.
"""

from __future__ import annotations

import errno
import os
import re
import stat
import time
from dataclasses import dataclass
from typing import Any

from . import b64u
from .canon import canonicalize
from .clock import format_now
from .engine import open_manifest, stream_groups
from .errors import CapsuleError, internal_error
from .fsio import (
    O_CLOEXEC, O_DIRECTORY, O_NOFOLLOW, open_regular, read_fd_limited, rmtree_quiet, write_new_file,
)
from .header import MAX_MANIFEST_READ, check_capsule_id, check_signature_text, is_pq, parse_header, verify_signature
from .manifest import FileInfo
from .pathrules import RESERVED_NAME
from .prims import SPEC, agent_ref_bytes, ct_equal, sha256_hex
from .probes import MAX_PROBE_FILE, run_probe
from .source import FsSource, call_source
from .trust import judge_owner, normalize_anchor
from .verify import MAX_HEADER_BYTES, MAX_SIG_BYTES
from .wraps import coerce_credential, unwrap_cdk

STAGE_MARKER = ".ohcap-staging"  # a regular file inside the staging directory: the owner's pid as decimal text
STAGE_INFIX = ".ohcap-restore-"  # staging name: ``.<destination name>.ohcap-restore-<pid>-<16 hex>`` (same convention as the reference)
HYDRATE_LEVELS = ("core", "project", "full")
_STALE_SECONDS = 24 * 3600


@dataclass
class RestoreResult:
    ok: bool
    report: dict
    dest_dir: str | None
    kept: bool
    trusted: bool = False  # sig_ok ∧ id_ok ∧ owner_matches: about the capsule's provenance, whatever happens to the restore later

    def to_dict(self) -> dict:
        return {"ok": self.ok, "kept": self.kept, "trusted": self.trusted, "report": self.report}


# ------------------------------------------------------------------------------------------------ staging directory


def _pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except (ProcessLookupError, OverflowError, ValueError):  # no such process (or a number no process can have)
        return False
    except OSError:  # EPERM: it exists, it is not ours
        return True
    return True


def _safe_base(dest: bytes) -> str:
    # at most 96 characters of the destination name: a staging name is this + ~45 and a file name is limited to 255 bytes
    return re.sub(r"[^A-Za-z0-9_-]", "_", os.fsdecode(os.path.basename(dest)))[:96]


def sweep_stale_staging(parent: bytes, dest: bytes) -> int:
    """Remove staging directories a *killed* restore to the same destination name left in ``parent`` (by name, marker file,
    owner and a dead process id — or a marker older than a day). The reference implementation writes and sweeps the same
    names, so each cleans up after the other. Never follows symlinks. Returns how many were removed."""
    removed = 0
    rx = re.compile(rf"\.{re.escape(_safe_base(dest))}{re.escape(STAGE_INFIX)}([0-9]+)-[0-9a-f]{{16}}")
    try:
        names = os.listdir(parent)
    except OSError:
        return 0
    for name in names:
        m = rx.fullmatch(os.fsdecode(name))
        if not m:
            continue
        pid = int(m.group(1))
        if pid == os.getpid() or (pid > 0 and _pid_alive(pid) and not _marker_is_old(os.path.join(parent, name))):
            continue
        path = os.path.join(parent, name)
        try:
            st = os.lstat(path)
            if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid():
                continue
            if not stat.S_ISREG(os.lstat(os.path.join(path, STAGE_MARKER.encode())).st_mode):
                continue
            rmtree_quiet(path)
            removed += 1
        except OSError:
            continue
    return removed


def _marker_is_old(path: bytes) -> bool:
    try:
        return time.time() - os.lstat(os.path.join(path, STAGE_MARKER.encode())).st_mtime > _STALE_SECONDS
    except OSError:
        return False


class _Stage:
    """The private staging directory and ``dir_fd``-relative writing: a path can never leave it, whatever a manifest says."""

    def __init__(self, parent: bytes, dest: bytes):
        tag = f"{os.getpid()}-{os.urandom(8).hex()}"
        self.path = os.path.join(parent, os.fsencode(f".{_safe_base(dest)}{STAGE_INFIX}{tag}"))
        os.mkdir(self.path, 0o700)
        self.root_fd = -1
        self._dirs: dict[bytes, int] = {}
        try:
            self.root_fd = os.open(self.path, os.O_RDONLY | O_CLOEXEC | O_DIRECTORY | O_NOFOLLOW)
            os.fchmod(self.root_fd, 0o700)
            write_new_file(os.path.join(self.path, STAGE_MARKER.encode()), str(os.getpid()).encode("ascii"), 0o600)
        except BaseException:
            self.close()
            rmtree_quiet(self.path)
            raise

    def heartbeat(self) -> None:
        """Refresh the marker's modification time: a restore that is still working is never "older than a day" to a sweeper (spec §13.9; pids are reused)."""
        try:
            os.utime(os.path.join(self.path, STAGE_MARKER.encode()))
        except OSError:
            pass

    def close(self) -> None:
        for fd in self._dirs.values():
            try:
                os.close(fd)
            except OSError:
                pass
        self._dirs.clear()
        if self.root_fd >= 0:
            try:
                os.close(self.root_fd)
            except OSError:
                pass
            self.root_fd = -1

    def _dir(self, parts: list[bytes]) -> int:
        dfd, key = self.root_fd, b""
        for part in parts:
            key += b"/" + part
            nfd = self._dirs.get(key)
            if nfd is None:
                try:
                    os.mkdir(part, 0o700, dir_fd=dfd)
                except FileExistsError:
                    pass
                try:
                    nfd = os.open(part, os.O_RDONLY | O_CLOEXEC | O_DIRECTORY | O_NOFOLLOW, dir_fd=dfd)
                except OSError:
                    raise CapsuleError("manifest-malformed", "a path conflicts with another path") from None
                os.fchmod(nfd, 0o700)
                self._dirs[key] = nfd
            dfd = nfd
        return dfd

    def create_file(self, rel: str) -> int:
        if len(self._dirs) > 64:  # bounded descriptor use: files arrive in path order, so the working set is tiny
            for fd in self._dirs.values():
                os.close(fd)
            self._dirs.clear()
        parts = rel.encode("utf-8").split(b"/")
        # second line of defence (the manifest validator is the first): `dir_fd` makes a path relative, it does not make
        # it stay inside — `..` would still climb out of the staging directory, so no such component is ever opened
        if any(p in (b"", b".", b"..") or b"\x00" in p for p in parts):
            raise CapsuleError("manifest-malformed", "a path component is not a plain name")
        dfd = self._dir(parts[:-1])
        try:
            return os.open(parts[-1], os.O_WRONLY | os.O_CREAT | os.O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0o600, dir_fd=dfd)
        except OSError:
            raise CapsuleError("manifest-malformed", "a path conflicts with another path") from None

    def open_for_read(self, rel: str) -> int:
        return open_regular(os.path.join(self.path, rel.encode("utf-8")))


class _StageSink:
    """Engine sink: files are created under the staging directory and chmod-ed when complete."""

    def __init__(self, stage: _Stage):
        self.stage = stage
        self.fd = -1
        self.written = 0
        self.restored = 0

    def begin(self, f: FileInfo) -> None:
        self.fd = self.stage.create_file(f.path)

    def group_done(self) -> None:
        self.stage.heartbeat()

    def write(self, data: bytes) -> None:
        view = memoryview(data)
        while view:
            n = os.write(self.fd, view)
            view = view[n:]

    def end(self, f: FileInfo, sha_ok: bool) -> None:
        try:
            os.fchmod(self.fd, (f.mode & 0o755) | 0o600)
        finally:
            os.close(self.fd)
            self.fd = -1
        self.written += f.bytes
        self.restored += 1

    def abort(self) -> None:
        if self.fd >= 0:
            try:
                os.close(self.fd)
            except OSError:
                pass
            self.fd = -1


# ------------------------------------------------------------------------------------------------------ main flow


def _check_dest(dest: bytes) -> None:
    try:
        st = os.lstat(dest)
    except FileNotFoundError:
        return
    except OSError:
        raise CapsuleError("dest-unusable", "dest_dir cannot be inspected") from None
    if stat.S_ISLNK(st.st_mode):
        raise CapsuleError("dest-is-symlink", "dest_dir is a symbolic link")
    if not stat.S_ISDIR(st.st_mode):
        raise CapsuleError("dest-not-directory", "dest_dir exists and is not a directory")
    try:
        with os.scandir(dest) as it:
            if next(it, None) is not None:
                raise CapsuleError("dest-not-empty", "dest_dir is not empty; nothing is ever overwritten")
    except OSError:
        raise CapsuleError("dest-unusable", "dest_dir cannot be read") from None


def _normalize_project(project: Any) -> str:
    if not isinstance(project, str) or project in ("", "project:"):
        raise CapsuleError("bad-options", "hydrate=project needs a project name")
    return project if project.startswith("project:") else "project:" + project


def restore_capsule(
    *,
    dest_dir: str | os.PathLike,
    recipient: Any,
    dir: str | os.PathLike | None = None,  # noqa: A002 — mirrors the Node API
    source: Any = None,
    hydrate: str = "core",
    project: str | None = None,
    expected_owner_pub: str | bytes | dict | None = None,
    allow_untrusted: bool = False,
    ref_key: bytes | None = None,
    now: Any = None,
    accept_legacy: bool = True,
) -> RestoreResult:
    """Restore a capsule into ``dest_dir`` (must not exist, or be an empty non-symlink directory).

    **Trust anchor (spec §4, §13.6):** without ``expected_owner_pub`` — the owner public key the capsule must be signed by — and
    without the explicit opt-out ``allow_untrusted=True`` the capsule is refused (``owner-untrusted``) at the header, before the
    manifest or any chunk is requested and before any key is derived. An anchor, once given, always wins. ``ref_key`` is an extra
    ``agent_ref`` check, **not** an anchor (``agent_ref`` is public).

    Bad *options* raise ``CapsuleError('bad-options')``; bad *data* never raises: ``ok`` is False and
    ``report['failures'][0]['class']`` names the first failure (spec vectors README §1.4)."""
    if hydrate not in HYDRATE_LEVELS:
        raise CapsuleError("bad-options", "hydrate must be core, project or full")
    if (dir is None) == (source is None):
        raise CapsuleError("bad-options", "exactly one of dir or source is required")
    if not isinstance(dest_dir, (str, os.PathLike, bytes)):
        raise CapsuleError("bad-options", "dest_dir is required")
    wanted_project = None
    if hydrate == "project":
        wanted_project = _normalize_project(project)
    elif project is not None:
        raise CapsuleError("bad-options", "project is only meaningful with hydrate=project")
    cred = coerce_credential(recipient)
    anchor = normalize_anchor(expected_owner_pub)  # a malformed anchor is a bad-options error, never "no anchor"
    if accept_legacy is not True and accept_legacy is not False:
        raise CapsuleError("bad-options", "accept_legacy must be a boolean")
    if ref_key is not None and (not isinstance(ref_key, (bytes, bytearray)) or len(ref_key) != 32):
        raise CapsuleError("bad-options", "ref_key must be exactly 32 bytes")
    src = source if source is not None else FsSource(dir)  # type: ignore[arg-type]
    started = format_now(now)
    report: dict[str, Any] = {
        "spec": SPEC, "capsule_id": None, "hydrate": hydrate, "project": wanted_project, "started": started,
        "finished": started, "files_total": 0, "files_restored": 0, "bytes_restored": 0, "skipped_by_hydration": [],
        "excluded_at_export": [], "failures": [], "probes": [], "probes_skipped": [], "owner_trusted": False, "ok": False,
    }
    dest = os.path.abspath(os.fsencode(os.fspath(dest_dir)))
    state = {"trusted": False, "accept_legacy": accept_legacy}
    try:
        _check_dest(dest)
        parent = os.path.dirname(dest)
        try:
            os.makedirs(parent, mode=0o700, exist_ok=True)
        except OSError:
            raise CapsuleError("dest-unusable", "the parent of dest_dir cannot be created") from None
        try:
            sweep_stale_staging(parent, dest)
        except Exception:  # noqa: BLE001 — tidying a previous crash is best effort and must never fail this restore
            pass
        _run(src, cred, wanted_project, hydrate, anchor, allow_untrusted, ref_key, report, dest, parent, now, state)
        # success — or a probe failure: the files authenticated, so they are kept (ok is False, class probe-failed)
        return RestoreResult(ok=report["ok"], report=report, dest_dir=os.fsdecode(dest), kept=True, trusted=state["trusted"])
    except CapsuleError as e:
        failure = e.to_dict()
    except Exception as exc:  # noqa: BLE001 — fail closed, never leak a foreign exception's text
        failure = internal_error(exc).to_dict()
    # failure: nothing remains on disk (the staging directory was deleted by _run), the report lives in memory only
    report["failures"] = [failure]
    report["ok"] = False
    report["files_restored"], report["bytes_restored"] = 0, 0
    report["probes"], report["probes_skipped"] = [], []
    report["finished"] = format_now(now)
    return RestoreResult(ok=False, report=report, dest_dir=None, kept=False, trusted=state["trusted"])


def _run(src, cred, wanted_project, hydrate, anchor, allow_untrusted, ref_key, report, dest: bytes, parent: bytes, now, state) -> None:  # noqa: C901
    """The checks in the order of the vectors README §1.4. Returns after ``dest`` holds the verified files; on any failure
    the staging directory is deleted and the exception propagates."""

    def fetch(name: str, limit: int | None) -> bytes | None:
        return call_source(src, name, limit)

    # (1) header ------------------------------------------------------------------------------------------------------
    header_text = fetch("capsule.json", MAX_HEADER_BYTES)
    if header_text is None:
        raise CapsuleError("header-missing", "capsule.json is missing")
    header = parse_header(header_text)
    report["capsule_id"] = header["capsule_id"]
    report["spec"] = header["spec"]  # a 0.2 capsule's report says 0.2
    # (2) capsule_id (3) signature (4) owner ------------------------------------------------------------------------------
    if not check_capsule_id(header):
        raise CapsuleError("capsule-id-mismatch", "capsule_id is not the SHA-256 of the header")
    sig_text = fetch("capsule.sig", MAX_SIG_BYTES)
    if sig_text is None:
        raise CapsuleError("signature-missing", "capsule.sig is missing")
    sig = check_signature_text(sig_text, header)
    # a 0.2 header without the post-quantum backend raises pq-unsupported here — before any key is derived (never a classical-only pass)
    if sig is None or not verify_signature(header, header_text, sig):
        raise CapsuleError("signature-invalid", "the signature does not verify under the owner key" + (" (both halves of a hybrid signature must verify)" if is_pq(header) else ""))
    # (4) the trust anchor — refused HERE, at the header: no manifest, no chunk, no key derivation has happened yet
    owner_matches, refusal = judge_owner(anchor, allow_untrusted, header, state.get("accept_legacy", True))
    state["trusted"] = owner_matches  # the signature and the id were just verified, so trusted = sig_ok ∧ id_ok ∧ owner_matches
    if refusal is not None:
        raise refusal
    report["owner_trusted"] = owner_matches
    # (5) manifest.enc ------------------------------------------------------------------------------------------------
    mf = header["manifest"]
    manifest_enc = fetch("manifest.enc", min(mf["bytes"], MAX_MANIFEST_READ) + 1)
    if manifest_enc is None:
        raise CapsuleError("manifest-missing", "manifest.enc is missing")
    if len(manifest_enc) != mf["bytes"] or not ct_equal(sha256_hex(manifest_enc), mf["ct_sha256"]):
        raise CapsuleError("manifest-hash-mismatch", "manifest.enc does not match the header")
    # (6) key (7) manifest authenticates (8) manifest valid -----------------------------------------------------------
    cdk = unwrap_cdk(header["wrapped_keys"], cred)
    manifest = open_manifest(header, cdk, manifest_enc)
    if ref_key is not None:
        want = b64u.encode(agent_ref_bytes(bytes(ref_key), manifest.raw["agent"]["slug"]))
        if not ct_equal(want, header["agent_ref"]):
            raise CapsuleError("header-malformed", "agent_ref does not match the agent slug under ref_key")
    report["files_total"] = len(manifest.files)
    report["excluded_at_export"] = [{"path": b["path"], "reason": b["reason"]} for b in manifest.raw["blocked"]]

    # which groups does this hydration level need?
    by_name = {g.name: g for g in manifest.groups}
    if hydrate == "full":
        needed = list(manifest.groups)
    else:
        needed = [by_name["core"]] if "core" in by_name else []
        if hydrate == "project":
            if wanted_project not in by_name or by_name[wanted_project].kind != "project":
                raise CapsuleError("project-not-found", "this capsule has no such project")
            needed.append(by_name[wanted_project])
    needed_names = {g.name for g in needed}
    report["skipped_by_hydration"] = [f.path for f in manifest.files if f.group not in needed_names]

    # (9)(10) decrypt + write into the staging directory ---------------------------------------------------------------
    try:
        stage = _Stage(parent, dest)
    except OSError:
        raise CapsuleError("dest-unusable", "a private staging directory cannot be created next to dest_dir") from None
    sink = _StageSink(stage)
    try:
        stream_groups(header, manifest, cdk, needed, fetch, sink)
        restored = [f for f in manifest.files if f.group in needed_names]
        report["files_restored"], report["bytes_restored"] = len(restored), sum(f.bytes for f in restored)
        # (11) probes: those whose file was restored are run; the others are listed, never counted as failed ----------
        restored_paths = {f.path for f in restored}
        for p in manifest.raw["probes"]:
            if p["path"] not in restored_paths:
                report["probes_skipped"].append(p["id"])
                continue

            def read(path: str, _stage=stage) -> bytes:
                fd = _stage.open_for_read(path)
                try:
                    if os.fstat(fd).st_size > MAX_PROBE_FILE:  # a longer file fails the probe and is not read (§13.2)
                        raise ValueError("probe file too large")  # run_probe turns any failure into "did not pass"
                    data = read_fd_limited(fd, MAX_PROBE_FILE + 1)  # (the +1 only guards a file that grew since the check)
                finally:
                    os.close(fd)
                if len(data) > MAX_PROBE_FILE:
                    raise ValueError("probe file too large")
                return data

            ok = run_probe(p, read)
            report["probes"].append({"id": p["id"], "ok": ok})
            if not ok:
                report["failures"].append({"class": "probe-failed", "message": f'probe "{p["id"]}" did not pass'})
        report["ok"] = not report["failures"]
        report["finished"] = format_now(now)
        # the report is written inside the staging directory, the marker removed, and everything renamed into place at once
        write_new_file(os.path.join(stage.path, RESERVED_NAME.encode()), canonicalize(report), 0o600)
        os.unlink(os.path.join(stage.path, STAGE_MARKER.encode()))
        try:
            os.rename(stage.path, dest)
        except OSError as e:
            if e.errno in (errno.ENOTEMPTY, errno.EEXIST):
                raise CapsuleError("dest-not-empty", "dest_dir is not empty; nothing is ever overwritten") from None
            raise CapsuleError("dest-unusable", "dest_dir cannot be created") from None
    except BaseException:
        sink.abort()
        stage.close()
        rmtree_quiet(stage.path)
        raise
    stage.close()
