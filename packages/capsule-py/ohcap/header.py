# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The public header ``capsule.json`` (spec §3, §13.1), its identity and its signature (spec §4) — for ``ohana-capsule/0.1`` AND ``/0.2``.

``capsule.json`` is exactly the canonical JSON bytes of the header. ``capsule_id = hex(SHA256(canonical(header without
"capsule_id")))``. ``capsule.sig`` = ``b64u(Sign(owner_sk, "<spec>/sig\\n" ‖ canonical(header)))``: for 0.1 an Ed25519 signature of
exactly 86 characters; for 0.2 (spec/capsule-0.2.md) the HYBRID Ed25519 ‖ ML-DSA-65 signature of exactly 4498 characters, which verifies
only when BOTH halves verify (law L26). A 0.2 header carries ``sig_alg``, the ``owner`` bundle ``{ed25519_pub, mldsa65_pub}`` and
``owner_id = "oid1:" ‖ b64u(SHA256(canonical(owner)))`` (48 characters, never the shape of a key) in place of ``owner_pub``, and may hold
``hybrid-x25519-mlkem768`` wraps.
The ML-DSA half needs the optional backend (``pq.py``): without it a 0.2 signature is ``pq-unsupported`` — never "ok by its classical half".
"""

from __future__ import annotations

import datetime as _dt
import re
from typing import Any

from . import b64u
from . import pq
from .canon import canonicalize, parse_canonical
from .errors import CapsuleError
from .prims import SCRYPT_N, SCRYPT_P, SCRYPT_R, SPEC, SPEC_02, SUITE, be64, ct_equal, ed25519_verify, sha256, sha256_hex

HEADER_KEYS = frozenset(
    "spec suite created seq previous agent_ref owner_pub salt chunk_size chunks manifest wrapped_keys hydration capsule_id".split()
)
HEADER_KEYS_02 = frozenset(
    "spec suite created seq previous agent_ref sig_alg owner owner_id salt chunk_size chunks manifest wrapped_keys hydration capsule_id".split()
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
WRAP_AAD_PREFIX_02 = b"ohana-capsule/0.2/wrap"  # the hybrid wrap type only; the three 0.1 types keep their 0.1 bytes in every header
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
    pq.HYBRID_WRAP_TYPE: frozenset("kid type eph kem_ct nonce ct".split()),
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


def is_pq(h: dict) -> bool:
    """True for a 0.2 (hybrid, post-quantum) header. Only for a validated header or one whose ``spec`` was read."""
    return isinstance(h, dict) and h.get("spec") == SPEC_02


def owner_identity(h: dict) -> str:
    """The string a trust anchor is compared with: ``owner_pub`` (0.1) or ``owner_id`` (0.2)."""
    return h["owner_id"] if is_pq(h) else h["owner_pub"]


OWNER_ID_PREFIX = "oid1:"
_OWNER_ID_RE = re.compile(r"^oid1:[A-Za-z0-9_-]{43}$")


def is_owner_id(s: object) -> bool:
    """True iff ``s`` has the owner_id shape: ``"oid1:"`` + canonical base64url of 32 bytes (48 characters; spec 0.2 §2)."""
    return isinstance(s, str) and bool(_OWNER_ID_RE.match(s)) and b64u.is_canonical(s[len(OWNER_ID_PREFIX):], 32)


def owner_id_bytes(s: str) -> bytes:
    """The 32 digest bytes of an owner_id (what ``capsule_aad`` binds; the prefix is not part of them). ``bad-key`` for anything else."""
    if not is_owner_id(s):
        raise CapsuleError("bad-key", 'not an owner_id ("oid1:" followed by 43 base64url characters)')
    return b64u.decode_fixed(s[len(OWNER_ID_PREFIX):], 32)


def owner_bytes(h: dict) -> bytes:
    """The 32 bytes that identify the owner in ``capsule_aad``: owner_pub (0.1) or the digest inside owner_id (0.2)."""
    return owner_id_bytes(h["owner_id"]) if is_pq(h) else b64u.decode_fixed(h["owner_pub"], 32)


def sig_alg(h: dict) -> str:
    return pq.HYBRID_SIG_ALG if is_pq(h) else "ed25519"


def sig_chars(h: dict) -> int:
    return pq.HYBRID_SIG_CHARS if is_pq(h) else 86


def owner_id_of(bundle: dict) -> str:
    """``"oid1:" ‖ b64u(SHA256(canonical({ed25519_pub, mldsa65_pub})))`` — spec 0.2 §2 (the prefix keeps it from ever looking like an Ed25519 key)."""
    return OWNER_ID_PREFIX + b64u.encode(sha256(canonicalize({"ed25519_pub": bundle["ed25519_pub"], "mldsa65_pub": bundle["mldsa65_pub"]})))


def _validate_wrap(w: Any, index: int, pq_header: bool) -> str:
    if not isinstance(w, dict):
        raise _bad("wrapped_keys entry is not an object")
    typ = w.get("type")
    if not isinstance(typ, str) or typ not in WRAP_KEYS:  # (a list or object would be unhashable: never use it as a key unchecked)
        raise _bad("unknown wrap type")
    if typ == pq.HYBRID_WRAP_TYPE and not pq_header:
        raise _bad("a hybrid-x25519-mlkem768 wrap needs an ohana-capsule/0.2 header")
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
    extra: tuple = ()
    if typ == "passphrase":
        extra = (("salt", 16),)
    elif typ == "x25519":
        extra = (("eph", 32),)
    elif typ == pq.HYBRID_WRAP_TYPE:
        extra = (("eph", 32), ("kem_ct", pq.MLKEM_CIPHERTEXT))
    for field, n in (("nonce", 12), ("ct", 48)) + extra:
        if not b64u.is_canonical(w.get(field), n):
            raise _bad(f"wrap {field} is not canonical base64url of {n} bytes")
    return kid


def validate_header(h: Any) -> None:
    """Raise ``unsupported-spec`` / ``unsupported-suite`` / ``unsupported-kdf`` / ``header-malformed`` unless ``h`` is a
    well-formed ``ohana-capsule/0.1`` or ``/0.2`` · ``oc1`` header (exactly the fields of §3 / 0.2 §4, exact value shapes of §13.1)."""
    if not isinstance(h, dict):
        raise _bad("header is not an object")
    if h.get("spec") not in (SPEC, SPEC_02):
        raise CapsuleError("unsupported-spec", "unknown or missing spec version")
    if h.get("suite") != SUITE:
        raise CapsuleError("unsupported-suite", "unknown or missing suite")
    pq_header = h["spec"] == SPEC_02
    if set(h.keys()) != (HEADER_KEYS_02 if pq_header else HEADER_KEYS):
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
    if pq_header:
        if h["sig_alg"] != pq.HYBRID_SIG_ALG:
            raise _bad("sig_alg must be hybrid-ed25519-mldsa65 in an ohana-capsule/0.2 header")
        owner = h["owner"]
        if not isinstance(owner, dict) or set(owner.keys()) != {"ed25519_pub", "mldsa65_pub"}:
            raise _bad("owner must be {ed25519_pub, mldsa65_pub}")
        if not b64u.is_canonical(owner["ed25519_pub"], 32):
            raise _bad("owner.ed25519_pub is not canonical base64url of 32 bytes")
        if not b64u.is_canonical(owner["mldsa65_pub"], pq.MLDSA_PUBLIC):
            raise _bad(f"owner.mldsa65_pub is not canonical base64url of {pq.MLDSA_PUBLIC} bytes")
        if not is_owner_id(h.get("owner_id")):
            raise _bad('owner_id must be "oid1:" followed by 43 base64url characters (the SHA-256 of the owner bundle)')
        if not ct_equal(owner_id_of(owner), h["owner_id"]):
            raise _bad("owner_id is not the SHA-256 of the owner bundle")
    else:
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
    kids = [_validate_wrap(w, i, pq_header) for i, w in enumerate(wraps)]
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


def signature_message(header_canonical: bytes, h: dict | None = None) -> bytes:
    """``"<spec>/sig\\n" ‖ canonical(header)`` — the header's own spec string (0.1 when no header is given, for old callers)."""
    prefix = (h["spec"].encode("ascii") + b"/sig\n") if h is not None else SIG_PREFIX
    return prefix + header_canonical


_SIG_RE = re.compile(rb"[A-Za-z0-9_-]{86}")
_SIG_RE_02 = re.compile(rb"[A-Za-z0-9_-]{" + str(pq.HYBRID_SIG_CHARS).encode("ascii") + rb"}")


def check_signature_text(sig_text: bytes, h: dict | None = None) -> bytes | None:
    """``capsule.sig`` bytes → the signature bytes (64 for 0.1; 3373 = Ed25519 ‖ ML-DSA-65 for 0.2). ``signature-malformed`` unless the file is
    exactly the right number of base64url characters (86 or 4498; no newline, no whitespace, no padding). Alphabet characters that are *not*
    the canonical encoding (non-zero trailing bits) decode to nothing: ``None`` — the signature does not verify (``signature-invalid``), as in
    the reference implementation."""
    if h is not None and is_pq(h):
        if _SIG_RE_02.fullmatch(sig_text) is None:
            raise CapsuleError("signature-malformed", f"capsule.sig must be exactly {pq.HYBRID_SIG_CHARS} base64url characters (hybrid Ed25519 ‖ ML-DSA-65)")
        try:
            return b64u.decode_fixed(sig_text.decode("ascii"), pq.HYBRID_SIG_BYTES)
        except CapsuleError:
            return None
    if _SIG_RE.fullmatch(sig_text) is None:
        raise CapsuleError("signature-malformed", "capsule.sig must be exactly 86 base64url characters")
    try:
        return b64u.decode_fixed(sig_text.decode("ascii"), 64)
    except CapsuleError:
        return None


def verify_signature(h: dict, header_canonical: bytes, signature: bytes) -> bool:
    """0.1: Ed25519 under ``owner_pub``. 0.2: Ed25519 under ``owner.ed25519_pub`` AND ML-DSA-65 under ``owner.mldsa65_pub`` over the same bytes —
    both must verify (law L26). Raises ``pq-unsupported`` for a 0.2 header when no post-quantum backend is installed (never a classical-only pass)."""
    msg = signature_message(header_canonical, h)
    if not is_pq(h):
        return ed25519_verify(b64u.decode_fixed(h["owner_pub"], 32), msg, signature)
    if len(signature) != pq.HYBRID_SIG_BYTES:
        return False
    ed_ok = ed25519_verify(b64u.decode_fixed(h["owner"]["ed25519_pub"], 32), msg, signature[: pq.ED25519_SIG])
    ml_ok = pq.mldsa_verify(b64u.decode_fixed(h["owner"]["mldsa65_pub"], pq.MLDSA_PUBLIC), msg, signature[pq.ED25519_SIG :])  # raises pq-unsupported
    return ed_ok and ml_ok


def capsule_aad(h: dict) -> bytes:
    """``SHA256(spec ‖ salt ‖ owner_bytes ‖ be64(seq))`` (spec §5 / 0.2 §5): the header's own spec string, owner_pub or owner_id; independent of every ciphertext."""
    prefix = h["spec"].encode("ascii") if "spec" in h else AAD_PREFIX
    owner = owner_bytes(h) if ("owner_id" in h or "owner_pub" in h) else b""
    return sha256(prefix + b64u.decode_fixed(h["salt"], 16) + owner + be64(h["seq"]))
