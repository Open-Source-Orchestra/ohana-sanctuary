# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The public header ``capsule.json`` (spec §3, §13.1), its identity and its signature (spec §4).

``capsule.json`` is exactly the canonical JSON bytes of the header. ``capsule_id = hex(SHA256(canonical(header without
"capsule_id")))``. ``capsule.sig`` = ``b64u(Ed25519(owner_sk, "ohana-capsule/0.1/sig\\n" ‖ canonical(header)))``, exactly
86 characters.
"""

from __future__ import annotations

import datetime as _dt
import re
from typing import Any

from . import b64u
from .canon import canonicalize, parse_canonical
from .errors import CapsuleError
from .prims import SCRYPT_N, SCRYPT_P, SCRYPT_R, SPEC, SUITE, be64, ct_equal, ed25519_verify, sha256, sha256_hex

HEADER_KEYS = frozenset(
    "spec suite created seq previous agent_ref owner_pub salt chunk_size chunks manifest wrapped_keys hydration capsule_id".split()
)
HYDRATION = ["core", "project", "full"]
CHUNK_SIZE_MIN, CHUNK_SIZE_MAX = 16, 2**28
DEFAULT_CHUNK_SIZE = 262144
MAX_WRAPS = 32
MAX_SEQ = 2**53
MAX_COUNT = 2**40  # chunks.count and manifest.bytes: a local sanity bound shared with the reference (spec §13.1 is silent)
SIG_PREFIX = b"ohana-capsule/0.1/sig\n"
AAD_PREFIX = b"ohana-capsule/0.1"
WRAP_AAD_PREFIX = b"ohana-capsule/0.1/wrap"
# a local resource guard, not a spec rule: at most this many bytes of ``manifest.enc`` are ever read; a header that announces
# more simply never matches what was read (``manifest-hash-mismatch``)
MAX_MANIFEST_READ = 2**30

KID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:@+-]{0,63}")
HEX64_RE = re.compile(r"[0-9a-f]{64}")
_TIME_RE = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})Z")
_DATE_RE = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})")

WRAP_KEYS = {
    "passphrase": frozenset("kid type kdf N r p salt nonce ct".split()),
    "x25519": frozenset("kid type eph nonce ct".split()),
    "raw": frozenset("kid type nonce ct".split()),
}


def is_int(v: object) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def valid_timestamp(text: object) -> bool:
    """RFC 3339 UTC, ``Z`` suffix, second precision, a real instant."""
    if not isinstance(text, str):
        return False
    m = _TIME_RE.fullmatch(text)
    if not m:
        return False
    try:
        _dt.datetime(*(int(x) for x in m.groups()))
    except ValueError:
        return False
    return True


def valid_date(text: object) -> bool:
    """``YYYY-MM-DD`` and a real calendar date."""
    if not isinstance(text, str):
        return False
    m = _DATE_RE.fullmatch(text)
    if not m:
        return False
    try:
        _dt.date(*(int(x) for x in m.groups()))
    except ValueError:
        return False
    return True


def _bad(msg: str) -> CapsuleError:
    return CapsuleError("header-malformed", msg)


def _b64_field(h: dict, name: str, n: int) -> None:
    if not b64u.is_canonical(h.get(name), n):
        raise _bad(f"{name} is not canonical base64url of {n} bytes")


def _validate_wrap(w: Any, index: int) -> str:
    if not isinstance(w, dict):
        raise _bad("wrapped_keys entry is not an object")
    typ = w.get("type")
    if not isinstance(typ, str) or typ not in WRAP_KEYS:  # (a list or object would be unhashable: never use it as a key unchecked)
        raise _bad("unknown wrap type")
    if typ == "passphrase":
        # bounded work first: a hostile header must not be able to demand other scrypt parameters (spec §13.1)
        if "kdf" in w and w["kdf"] != "scrypt":
            raise CapsuleError("unsupported-kdf", "only scrypt is supported")
        if all(k in w for k in ("N", "r", "p")) and not all(is_int(w[k]) and w[k] == v for k, v in (("N", SCRYPT_N), ("r", SCRYPT_R), ("p", SCRYPT_P))):
            raise CapsuleError("unsupported-kdf", "scrypt parameters other than N=32768, r=8, p=1 are refused")
    if set(w.keys()) != WRAP_KEYS[typ]:
        raise _bad("wrapped_keys entry has missing or unknown fields")
    kid = w["kid"]
    if not isinstance(kid, str) or not KID_RE.fullmatch(kid):
        raise _bad("invalid kid")
    for field, n in (("nonce", 12), ("ct", 48)) + ((("salt", 16),) if typ == "passphrase" else ()) + (
        (("eph", 32),) if typ == "x25519" else ()
    ):
        if not b64u.is_canonical(w.get(field), n):
            raise _bad(f"wrap {field} is not canonical base64url of {n} bytes")
    return kid


def validate_header(h: Any) -> None:
    """Raise ``unsupported-spec`` / ``unsupported-suite`` / ``unsupported-kdf`` / ``header-malformed`` unless ``h`` is a
    well-formed ``ohana-capsule/0.1`` / ``oc1`` header (exactly the fields of §3, exact value shapes of §13.1)."""
    if not isinstance(h, dict):
        raise _bad("header is not an object")
    if h.get("spec") != SPEC:
        raise CapsuleError("unsupported-spec", "unknown or missing spec version")
    if h.get("suite") != SUITE:
        raise CapsuleError("unsupported-suite", "unknown or missing suite")
    if set(h.keys()) != HEADER_KEYS:
        raise _bad("header has missing or unknown fields")
    if not valid_timestamp(h["created"]):
        raise _bad("created is not an RFC 3339 UTC second-precision timestamp")
    seq = h["seq"]
    if not is_int(seq) or not 1 <= seq <= MAX_SEQ:
        raise _bad("seq out of range")
    prev = h["previous"]
    if seq == 1:
        if prev is not None:
            raise _bad("previous must be null when seq is 1")
    elif not (isinstance(prev, str) and HEX64_RE.fullmatch(prev)):
        raise _bad("previous must be a capsule id when seq > 1")
    _b64_field(h, "agent_ref", 16)
    _b64_field(h, "owner_pub", 32)
    _b64_field(h, "salt", 16)
    cs = h["chunk_size"]
    if not is_int(cs) or not CHUNK_SIZE_MIN <= cs <= CHUNK_SIZE_MAX:
        raise _bad("chunk_size out of range")
    ch = h["chunks"]
    if not isinstance(ch, dict) or set(ch.keys()) != {"count"} or not is_int(ch["count"]) or not 0 <= ch["count"] <= MAX_COUNT:
        raise _bad("chunks must be {count}")
    mf = h["manifest"]
    if not isinstance(mf, dict) or set(mf.keys()) != {"nonce", "bytes", "ct_sha256"}:
        raise _bad("manifest must be {nonce, bytes, ct_sha256}")
    if not b64u.is_canonical(mf["nonce"], 12):
        raise _bad("manifest.nonce is not canonical base64url of 12 bytes")
    if not is_int(mf["bytes"]) or not 16 <= mf["bytes"] <= MAX_COUNT:
        raise _bad("manifest.bytes out of range")
    if not (isinstance(mf["ct_sha256"], str) and HEX64_RE.fullmatch(mf["ct_sha256"])):
        raise _bad("manifest.ct_sha256 is not a lowercase sha-256")
    wraps = h["wrapped_keys"]
    if not isinstance(wraps, list) or not 1 <= len(wraps) <= MAX_WRAPS:
        raise _bad("wrapped_keys must hold 1..32 records")
    kids = [_validate_wrap(w, i) for i, w in enumerate(wraps)]
    if len(set(kids)) != len(kids):
        raise _bad("duplicate kid")
    if h["hydration"] != HYDRATION:
        raise _bad("hydration must be [core, project, full]")
    if not (isinstance(h["capsule_id"], str) and HEX64_RE.fullmatch(h["capsule_id"])):
        raise _bad("capsule_id is not a lowercase sha-256")


def parse_header(data: bytes) -> dict:
    """``capsule.json`` bytes → validated header. Requires canonical bytes (spec §13.1)."""
    try:
        h = parse_canonical(data)
    except CapsuleError as e:
        raise _bad(f"capsule.json is not canonical JSON ({e.message})") from None
    validate_header(h)
    return h


def header_bytes(h: dict) -> bytes:
    return canonicalize(h)


def compute_capsule_id(h: dict) -> str:
    body = {k: v for k, v in h.items() if k != "capsule_id"}
    return sha256_hex(canonicalize(body))


def check_capsule_id(h: dict) -> bool:
    return ct_equal(compute_capsule_id(h), h["capsule_id"])


def signature_message(header_canonical: bytes) -> bytes:
    return SIG_PREFIX + header_canonical


_SIG_RE = re.compile(rb"[A-Za-z0-9_-]{86}")


def check_signature_text(sig_text: bytes) -> bytes | None:
    """``capsule.sig`` bytes → the 64-byte signature. ``signature-malformed`` unless the file is exactly 86 characters of the
    base64url alphabet (no newline, no whitespace, no padding). Eighty-six alphabet characters that are *not* the canonical
    encoding of 64 bytes (non-zero trailing bits) decode to nothing: ``None`` — the signature does not verify
    (``signature-invalid``), as in the reference implementation."""
    if _SIG_RE.fullmatch(sig_text) is None:
        raise CapsuleError("signature-malformed", "capsule.sig must be exactly 86 base64url characters")
    try:
        return b64u.decode_fixed(sig_text.decode("ascii"), 64)
    except CapsuleError:
        return None


def verify_signature(h: dict, header_canonical: bytes, signature: bytes) -> bool:
    return ed25519_verify(b64u.decode_fixed(h["owner_pub"], 32), signature_message(header_canonical), signature)


def capsule_aad(h: dict) -> bytes:
    """``SHA256("ohana-capsule/0.1" ‖ salt ‖ owner_pub ‖ be64(seq))`` (spec §5): independent of every ciphertext."""
    return sha256(
        AAD_PREFIX + b64u.decode_fixed(h["salt"], 16) + b64u.decode_fixed(h["owner_pub"], 32) + be64(h["seq"])
    )
