# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Verify a capsule (spec §8, vectors README §1.4).

*Shallow* (no key): directory contents · header canonical + shape · ``capsule_id`` · signature · optional trusted owner
key · ``manifest.enc`` size/hash · every chunk file's name equals the SHA-256 of its bytes · chunk count · the
``previous`` chain when the predecessor is supplied. It reports the **set** of classes it finds — it does not stop.

*Deep* (a credential): opens the manifest, authenticates every chunk (tag, AAD, exact plaintext length), checks every
file's SHA-256 and that no chunk file is unlisted.

``verify_capsule`` never raises for a bad capsule: every problem is ``{class, message}`` in ``errors``.

**Trust anchor (spec §4, §13.6).** Without ``expected_owner_pub`` — and without the explicit opt-out ``allow_untrusted=True`` —
the capsule is refused (``owner-untrusted``): anyone can sign a capsule addressed to your *public* recovery key. An anchor, once
given, always wins. ``trusted = sig_ok ∧ id_ok ∧ owner_matches``: never true for a bad signature or id.
"""

from __future__ import annotations

import hashlib
import os
import stat
from dataclasses import dataclass, field
from typing import Any

from . import b64u
from .engine import deep_check, open_manifest
from .errors import CapsuleError, internal_error
from .fsio import O_CLOEXEC, O_NOFOLLOW, iter_fd
from .header import MAX_MANIFEST_READ, check_capsule_id, check_signature_text, is_pq, parse_header, sig_alg, verify_signature
from .prims import agent_ref_bytes, ct_equal
from .source import CHUNK_FILE_RE, FsSource, call_source
from .trust import Anchor, is_legacy, judge_owner, normalize_anchor
from .wraps import coerce_credential, unwrap_cdk

MAX_HEADER_BYTES = 1 << 20
MAX_SIG_BYTES = 1 << 13  # capsule.sig is 86 chars (0.1) or 4498 (0.2 hybrid Ed25519 ‖ ML-DSA-65); 8 KiB bounds any read


@dataclass
class VerifyResult:
    ok: bool
    errors: list[dict] = field(default_factory=list)  # [{class, message}]
    header: dict | None = None
    capsule_id: str | None = None
    trusted: bool = False
    deep: bool = False
    agent_ref_checked: bool = False  # True only when ref_key was supplied and the check ran
    sig_alg: str | None = None  # 'ed25519' (0.1) or 'hybrid-ed25519-mldsa65' (0.2)
    legacy: bool = False  # a 0.1 capsule matched by a bundle anchor's Ed25519 half (the owner upgraded after sealing it; spec 0.2 §9)

    def classes(self) -> set[str]:
        return {e["class"] for e in self.errors}

    def to_dict(self) -> dict:
        return {
            "ok": self.ok, "capsule_id": self.capsule_id, "trusted": self.trusted, "deep": self.deep,
            "agent_ref_checked": self.agent_ref_checked, "sig_alg": self.sig_alg, "legacy": self.legacy, "errors": list(self.errors),
        }


class _Errors:
    def __init__(self) -> None:
        self.items: list[dict] = []
        self._seen: set[tuple[str, str]] = set()

    def add(self, cls: str, message: str) -> None:
        if (cls, message) not in self._seen:
            self._seen.add((cls, message))
            self.items.append({"class": cls, "message": message})

    def add_error(self, e: CapsuleError) -> None:
        self.add(e.cls, e.message)


def check_identity(header: dict, header_text: bytes, sig_text: bytes | None, anchor: Anchor | None, allow_untrusted: Any, errs: _Errors, accept_legacy: bool = True) -> bool:
    """capsule_id, signature and the trust anchor. Records every problem in ``errs`` (does not stop).
    Returns ``trusted = sig_ok ∧ id_ok ∧ owner_matches`` (``anchor`` is already normalised: an ``Anchor`` or ``None``)."""
    id_ok = check_capsule_id(header)
    if not id_ok:
        errs.add("capsule-id-mismatch", "capsule_id is not the SHA-256 of the header")
    sig_ok = False
    if sig_text is None:
        errs.add("signature-missing", "capsule.sig is missing")
    else:
        try:
            sig = check_signature_text(sig_text, header)
        except CapsuleError as e:
            errs.add_error(e)
        else:
            try:
                sig_ok = sig is not None and verify_signature(header, header_text, sig)
            except CapsuleError as e:  # a 0.2 capsule on a Python without the post-quantum backend: pq-unsupported, never a classical-only pass
                errs.add_error(e)
                sig_ok = False
            else:
                if not sig_ok:
                    errs.add("signature-invalid", "the signature does not verify under the owner key" + (" (both halves of a hybrid signature must verify)" if is_pq(header) else ""))
    owner_matches, refusal = judge_owner(anchor, allow_untrusted, header, accept_legacy)
    if refusal is not None:
        errs.add_error(refusal)
    return sig_ok and id_ok and owner_matches


def _scan_root(root: bytes, errs: _Errors) -> None:
    try:
        entries = list(os.scandir(root))
    except OSError:  # (no such directory, not a directory, not readable: the capsule is not there to be read — spec §13.8)
        raise CapsuleError("capsule-missing", "capsule directory cannot be read") from None
    for e in entries:
        name = e.name.decode("utf-8", "replace")
        try:
            st = e.stat(follow_symlinks=False)
        except OSError:
            errs.add("unexpected-entry", f"entry {_esc(name)} cannot be inspected")
            continue
        if e.name in (b"capsule.json", b"capsule.sig", b"manifest.enc"):
            if not stat.S_ISREG(st.st_mode):
                errs.add("unexpected-entry", f"{_esc(name)} is not a regular file")
        elif e.name == b"chunks":
            if not stat.S_ISDIR(st.st_mode):
                errs.add("unexpected-entry", "chunks is not a directory")
        else:
            errs.add("unexpected-entry", f"unexpected entry {_esc(name)}")


def _esc(text: str) -> str:
    return "".join(c if c.isprintable() and c not in "\\" else "\\u%04x" % ord(c) for c in text)[:120]


def _list_chunk_files(root: bytes, errs: _Errors) -> list[str]:
    """Valid-named regular chunk files (hex names); everything else in ``chunks/`` is an unexpected entry."""
    cdir = os.path.join(root, b"chunks")
    try:
        st = os.lstat(cdir)
    except FileNotFoundError:
        return []
    except OSError:
        return []
    if not stat.S_ISDIR(st.st_mode):
        return []
    names: list[str] = []
    try:
        entries = list(os.scandir(cdir))
    except OSError:
        errs.add("unexpected-entry", "chunks cannot be listed")
        return []
    for e in entries:
        text = e.name.decode("utf-8", "replace")
        try:
            est = e.stat(follow_symlinks=False)
        except OSError:
            errs.add("unexpected-entry", f"chunks/{_esc(text)} cannot be inspected")
            continue
        if not stat.S_ISREG(est.st_mode) or not CHUNK_FILE_RE.fullmatch(text):
            errs.add("unexpected-entry", f"chunks/{_esc(text)} is not a chunk file")
            continue
        names.append(text[:-6])
    return sorted(names)


def _hash_file(path: bytes) -> tuple[str, int] | None:
    """``(sha256 hex, size)`` of a regular file, streamed in blocks (constant memory); ``None`` for anything else (a link, a device, unreadable)."""
    try:
        fd = os.open(path, os.O_RDONLY | O_CLOEXEC | O_NOFOLLOW | getattr(os, "O_NONBLOCK", 0))
    except OSError:
        return None
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            return None
        h = hashlib.sha256()
        size = 0
        for block in iter_fd(fd):
            h.update(block)
            size += len(block)
        return h.hexdigest(), size
    except OSError:
        return None
    finally:
        os.close(fd)


def _read(source: FsSource, name: str, limit: int) -> bytes | None:
    return call_source(source, name, limit)


def verify_capsule(
    *,
    dir: str | os.PathLike,  # noqa: A002 — the public name mirrors the Node API
    expected_owner_pub: str | bytes | dict | None = None,
    allow_untrusted: bool = False,
    deep: Any = None,
    previous_dir: str | os.PathLike | None = None,
    ref_key: bytes | None = None,
    accept_legacy: bool = True,
) -> VerifyResult:
    anchor = normalize_anchor(expected_owner_pub)  # a malformed anchor is a bad-options error, never "no anchor"
    if accept_legacy is not True and accept_legacy is not False:
        raise CapsuleError("bad-options", "accept_legacy must be a boolean")
    errs = _Errors()
    result = VerifyResult(ok=False)
    try:
        _verify(dir, anchor, allow_untrusted, deep, previous_dir, ref_key, errs, result, accept_legacy)
    except CapsuleError as e:
        if e.cls == "bad-options":
            raise
        errs.add_error(e)
    except Exception as exc:  # noqa: BLE001
        errs.add_error(internal_error(exc))
    result.errors = errs.items
    result.ok = not errs.items
    return result


def _verify(dir_, anchor, allow_untrusted, deep, previous_dir, ref_key, errs: _Errors, result: VerifyResult, accept_legacy: bool = True) -> None:  # noqa: C901
    root = os.fsencode(os.fspath(dir_))
    if not os.path.isdir(root):
        raise CapsuleError("capsule-missing", "capsule directory cannot be read")
    source = FsSource(root)
    cred = coerce_credential(deep) if deep is not None else None

    _scan_root(root, errs)
    chunk_files = _list_chunk_files(root, errs)
    chunk_set = set(chunk_files)

    header_text = _read(source, "capsule.json", MAX_HEADER_BYTES)
    header: dict | None = None
    if header_text is None:
        errs.add("header-missing", "capsule.json is missing")
    else:
        try:
            header = parse_header(header_text)
        except CapsuleError as e:
            errs.add_error(e)

    if header is None:
        return
    result.header, result.capsule_id = header, header["capsule_id"]
    result.sig_alg = sig_alg(header)
    sig_text = _read(source, "capsule.sig", MAX_SIG_BYTES)
    trusted = check_identity(header, header_text, sig_text, anchor, allow_untrusted, errs, accept_legacy)  # type: ignore[arg-type]
    result.trusted = trusted
    result.legacy = trusted and is_legacy(anchor, header)

    manifest_enc = _read(source, "manifest.enc", min(header["manifest"]["bytes"], MAX_MANIFEST_READ) + 1)
    if manifest_enc is None:
        errs.add("manifest-missing", "manifest.enc is missing")
    elif len(manifest_enc) != header["manifest"]["bytes"] or not ct_equal(hashlib.sha256(manifest_enc).hexdigest(), header["manifest"]["ct_sha256"]):
        errs.add("manifest-hash-mismatch", "manifest.enc does not match the header")

    if len(chunk_files) != header["chunks"]["count"]:
        errs.add("chunk-count-mismatch", f"{len(chunk_files)} chunk file(s) present, header says {header['chunks']['count']}")

    # every chunk file's name must equal the SHA-256 of its bytes, and no chunk file of a capsule is longer than chunk_size + 16 (the tag):
    # an oversized store object simply fails the hash check (§13.9). The file is streamed — nothing is allocated from its size.
    biggest = header["chunk_size"] + 16
    for name in chunk_files:
        hashed = _hash_file(os.path.join(root, b"chunks", name.encode("ascii") + b".chunk"))
        if hashed is None or hashed[1] > biggest or not ct_equal(hashed[0], name):
            errs.add("chunk-hash-mismatch", f"chunk file {name[:12]}… does not match its name")

    if previous_dir is not None:
        _check_previous(header, previous_dir, anchor, allow_untrusted, errs, accept_legacy)

    if cred is not None and manifest_enc is not None:
        result.deep = True
        _deep(header, manifest_enc, cred, source, chunk_set, ref_key, errs, result)


def _check_previous(header: dict, previous_dir, anchor: Anchor | None, allow_untrusted: Any, errs: _Errors, accept_legacy: bool = True) -> None:
    prev = verify_capsule(dir=previous_dir, expected_owner_pub=anchor, allow_untrusted=allow_untrusted, accept_legacy=accept_legacy)  # held to the SAME anchor
    if not prev.ok or prev.header is None:
        errs.add("previous-invalid", "the supplied predecessor does not verify")
        return
    ph = prev.header
    if header["previous"] is None or not ct_equal(header["previous"], ph["capsule_id"]):
        errs.add("previous-mismatch", "previous is not the supplied predecessor's capsule_id")
    elif header["seq"] != ph["seq"] + 1:
        errs.add("previous-mismatch", "seq is not the predecessor's seq + 1")
    elif header["owner_pub"] != ph["owner_pub"] or header["agent_ref"] != ph["agent_ref"]:
        errs.add("previous-mismatch", "owner or agent differs from the predecessor")


def _deep(header: dict, manifest_enc: bytes, cred, source: FsSource, chunk_set: set[str], ref_key, errs: _Errors, result: VerifyResult) -> None:
    try:
        cdk = unwrap_cdk(header["wrapped_keys"], cred)
        manifest = open_manifest(header, cdk, manifest_enc)
    except CapsuleError as e:
        errs.add_error(e)
        return
    if ref_key is not None:
        if not isinstance(ref_key, (bytes, bytearray)) or len(ref_key) != 32:
            raise CapsuleError("bad-options", "ref_key must be exactly 32 bytes")
        result.agent_ref_checked = True
        want = b64u.encode(agent_ref_bytes(bytes(ref_key), manifest.raw["agent"]["slug"]))
        if not ct_equal(want, header["agent_ref"]):
            errs.add("header-malformed", "agent_ref does not match the agent slug under ref_key")

    def fetch(name: str, limit: int | None) -> bytes | None:
        return call_source(source, name, limit)

    for e in deep_check(header, manifest, cdk, fetch):
        errs.add_error(e)
    for name in sorted(chunk_set - set(manifest.chunk_names)):
        errs.add("chunk-unexpected", f"chunk file {name[:12]}… is not listed in the manifest")


def inspect_capsule_header(
    *, dir: str | os.PathLike | None = None, source=None, expected_owner_pub: str | bytes | dict | None = None, allow_untrusted: bool = False, accept_legacy: bool = True  # noqa: A002
) -> dict:
    """Header-only check for storage adapters: reads just ``capsule.json`` and ``capsule.sig``.

    Same trust anchor as ``verify_capsule``: refused (``owner-untrusted``) unless ``expected_owner_pub`` or ``allow_untrusted=True``.
    Returns ``{ok, errors, header, capsule_id, trusted, sig_alg, legacy}``."""
    anchor = normalize_anchor(expected_owner_pub)
    errs = _Errors()
    header = None
    trusted = False
    try:
        if source is None:
            if dir is None:
                raise CapsuleError("bad-options", "dir or source is required")
            source = FsSource(dir)
        text = call_source(source, "capsule.json", MAX_HEADER_BYTES)
        if text is None:
            errs.add("header-missing", "capsule.json is missing")
        else:
            try:
                header = parse_header(text)
            except CapsuleError as e:
                errs.add_error(e)
        if header is not None:
            sig_text = call_source(source, "capsule.sig", MAX_SIG_BYTES)
            trusted = check_identity(header, text, sig_text, anchor, allow_untrusted, errs, accept_legacy)  # type: ignore[arg-type]
    except CapsuleError as e:
        if e.cls == "bad-options":
            raise
        errs.add_error(e)
    return {
        "ok": not errs.items, "errors": errs.items, "header": header,
        "capsule_id": header["capsule_id"] if header else None, "trusted": trusted,
        "sig_alg": sig_alg(header) if header else None, "legacy": bool(header is not None and trusted and is_legacy(anchor, header)),
    }


__all__ = ["VerifyResult", "verify_capsule", "inspect_capsule_header", "check_identity"]
