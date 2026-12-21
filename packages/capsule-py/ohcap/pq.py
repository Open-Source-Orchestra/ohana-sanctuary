# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Post-quantum primitives of ``ohana-capsule/0.2`` — ML-KEM-768 (FIPS 203) and ML-DSA-65 (FIPS 204) — behind an OPTIONAL dependency.

The Python standard library and ``cryptography`` (50.x, Dec 2026) have no ML-KEM / ML-DSA. The twin uses ``pqcrypto`` (PyPI, 1.0.0,
Apache-2.0, a thin wrapper of PQClean's C reference code; verified in this container on 21 Dec 2026 against Node 24.15.0 / OpenSSL 3.5.5:
Node's ML-KEM ciphertexts decapsulate to the same shared secret, Node's ML-DSA signatures verify, and pqcrypto's signatures verify in Node).
Install it with ``python3 -m pip install pqcrypto``; it is an *extra* — nothing else in ohcap needs it.

WITHOUT the backend this module refuses honestly: every operation raises ``pq-unsupported``. A 0.2 capsule is then **never** judged by its
classical half alone (law L26): ``verify`` reports ``pq-unsupported`` and is not ok; ``restore`` fails before any key is derived.

Key material (spec 0.2 §2, PAʻA PQ-4): the kit WRITES OpenSSL 3.5's default PKCS#8 — ``seed ‖ expanded key`` (``ml-kem.output_formats=seed-priv``:
a 30-byte header, the 64-byte seed, 4 bytes of DER tagging, the 2400-byte expanded key = 2498 bytes) — and every reader MUST accept the three
encodings of draft-ietf-lamps-kyber-certificates ``CHOICE { seed [0] OCTET STRING(64), expandedKey OCTET STRING(2400), both SEQUENCE { seed, expandedKey } }``.
pqcrypto takes the expanded key, so this reader walks the DER (OID 2.16.840.1.101.3.4.4.2 checked) and uses the expanded key of ``both`` or
``expandedKey``; a ``seed``-only file cannot be expanded by pqcrypto (no keygen-from-seed API), which is said out loud (``bad-key``: give the
``seed ‖ expanded`` file the kit wrote) — never a guess.
"""

from __future__ import annotations

from typing import Any

from .errors import CapsuleError

MLKEM_PUBLIC = 1184
MLKEM_CIPHERTEXT = 1088
MLKEM_SECRET = 2400  # PQClean expanded secret key
MLKEM_SEED = 64
MLDSA_PUBLIC = 1952
MLDSA_SIGNATURE = 3309
MLDSA_SEED = 32
HYBRID_SIG_ALG = "hybrid-ed25519-mldsa65"
HYBRID_WRAP_TYPE = "hybrid-x25519-mlkem768"
ED25519_SIG = 64
HYBRID_SIG_BYTES = ED25519_SIG + MLDSA_SIGNATURE  # 3373 → 4498 base64url characters
HYBRID_SIG_CHARS = -(-HYBRID_SIG_BYTES * 4 // 3)

# PKCS#8 of an ML-KEM-768 private key: SEQUENCE { version 0, AlgorithmIdentifier { OID 2.16.840.1.101.3.4.4.2 }, OCTET STRING { <ML-KEM-768-PrivateKey> } }
# where ML-KEM-768-PrivateKey ::= CHOICE { seed [0] IMPLICIT OCTET STRING (64), expandedKey OCTET STRING (2400), both SEQUENCE { seed OCTET STRING, expandedKey OCTET STRING } }
_MLKEM_ALG_ID = bytes.fromhex("300b0609608648016503040402")
_MLKEM_PKCS8_PREFIX = bytes.fromhex("308209be020100300b0609608648016503040402048209aa308209a60440")  # the `both` form OpenSSL 3.5 / the kit write (kept for the docstring's 2498 figure)
_MLKEM_PKCS8_LEN = len(_MLKEM_PKCS8_PREFIX) + MLKEM_SEED + 4 + MLKEM_SECRET  # 2498


def _der_tlv(buf: bytes, off: int) -> tuple[int, bytes, int]:
    """One DER TLV at ``off`` → (tag, value, next_offset). Definite lengths only; anything odd raises ValueError."""
    if off + 2 > len(buf):
        raise ValueError("short")
    tag = buf[off]
    first = buf[off + 1]
    off += 2
    if first < 0x80:
        length = first
    else:
        n = first & 0x7F
        if n == 0 or n > 2 or off + n > len(buf):
            raise ValueError("length")
        length = int.from_bytes(buf[off:off + n], "big")
        off += n
    if off + length > len(buf):
        raise ValueError("short")
    return tag, buf[off:off + length], off + length


def mlkem_pkcs8_parts(der: bytes) -> dict:
    """Walk an ML-KEM-768 PKCS#8 DER → ``{"seed": bytes|None, "expanded": bytes|None}`` for the three encodings (seed-only / priv-only / both).
    Raises ``ValueError`` for anything that is not an ML-KEM-768 PKCS#8 of one of those shapes."""
    tag, body, end = _der_tlv(der, 0)
    if tag != 0x30 or end != len(der):
        raise ValueError("not a SEQUENCE")
    t, version, off = _der_tlv(body, 0)
    if t != 0x02 or version != b"\x00":
        raise ValueError("version")
    t, alg, off = _der_tlv(body, off)
    if t != 0x30 or _MLKEM_ALG_ID != body[off - len(alg) - 2:off]:
        raise ValueError("algorithm")
    t, inner, off = _der_tlv(body, off)
    if t != 0x04 or off != len(body):
        raise ValueError("privateKey")
    t, value, end2 = _der_tlv(inner, 0)
    if end2 != len(inner):
        raise ValueError("trailing")
    if t == 0x80 and len(value) == MLKEM_SEED:  # seed [0]
        return {"seed": value, "expanded": None}
    if t == 0x04 and len(value) == MLKEM_SECRET:  # expandedKey
        return {"seed": None, "expanded": value}
    if t == 0x30:  # both
        t1, seed, o = _der_tlv(value, 0)
        t2, expanded, o2 = _der_tlv(value, o)
        if t1 == 0x04 and len(seed) == MLKEM_SEED and t2 == 0x04 and len(expanded) == MLKEM_SECRET and o2 == len(value):
            return {"seed": seed, "expanded": expanded}
    raise ValueError("shape")

try:  # the optional backend
    import pqcrypto as _pqcrypto  # type: ignore
    from pqcrypto.kem import ml_kem_768 as _kem  # type: ignore
    from pqcrypto.sign import ml_dsa_65 as _dsa  # type: ignore

    BACKEND: str | None = "pqcrypto"
except Exception:  # noqa: BLE001 — an absent or broken backend is one fact: no post-quantum here
    _pqcrypto = _kem = _dsa = None  # type: ignore
    BACKEND = None


def available() -> bool:
    """True when a post-quantum backend is importable. Tests may set ``pq.BACKEND = None`` to rehearse the honest refusal."""
    return BACKEND is not None


def _require() -> None:
    if BACKEND is None:
        raise CapsuleError(
            "pq-unsupported",
            "this Python has no ML-KEM-768 / ML-DSA-65 backend (python3 -m pip install pqcrypto): a post-quantum capsule cannot be "
            "verified or opened here, and is not judged by its classical half alone",
        )


def mldsa_verify(public_raw: bytes, message: bytes, signature: bytes) -> bool:
    """Pure ML-DSA-65, empty context (FIPS 204 Algorithm 3 with ctx = ""). Anything malformed is ``False``, never an exception."""
    _require()
    if len(public_raw) != MLDSA_PUBLIC or len(signature) != MLDSA_SIGNATURE:
        return False
    try:
        _dsa.verify(bytes(public_raw), bytes(message), bytes(signature))  # type: ignore[union-attr]
        return True
    except Exception:  # noqa: BLE001 — pqcrypto.InvalidSignatureError, or a malformed input
        return False


def mlkem_secret_from(data: Any) -> bytes:
    """The 2400-byte ML-KEM-768 secret key out of: the expanded key itself, or a PKCS#8 DER/PEM in any of the three encodings — ``seed ‖ expanded``
    (what the kit writes) or ``expandedKey`` alone open here; a ``seed``-only file is refused out loud (pqcrypto cannot expand a seed)."""
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise CapsuleError("bad-key", "an ML-KEM-768 secret key must be bytes (PKCS#8 DER/PEM, or the 2400-byte expanded key)")
    raw = bytes(data)
    if raw.lstrip().startswith(b"-----BEGIN"):
        import base64

        body = b"".join(line.strip() for line in raw.strip().splitlines()[1:-1])
        try:
            raw = base64.b64decode(body, validate=True)
        except Exception:  # noqa: BLE001
            raise CapsuleError("bad-key", "not a valid ML-KEM-768 PKCS#8 PEM") from None
    if len(raw) == MLKEM_SECRET:
        return raw
    if len(raw) == MLKEM_SEED:
        raise CapsuleError("bad-key", "an ML-KEM-768 SEED alone cannot be expanded by this backend (pqcrypto has no keygen-from-seed): give the seed ‖ expanded PKCS#8 file the kit wrote")
    try:
        parts = mlkem_pkcs8_parts(raw)
    except ValueError:
        raise CapsuleError("bad-key", "not a valid ML-KEM-768 private key (PKCS#8 seed ‖ expanded, expandedKey or seed — or the expanded 2400-byte key)") from None
    if parts["expanded"] is not None:
        return parts["expanded"]
    raise CapsuleError("bad-key", "this ML-KEM-768 PKCS#8 holds the SEED only, which this backend cannot expand (pqcrypto has no keygen-from-seed): give the seed ‖ expanded file the kit wrote")


def mlkem_decapsulate(secret_expanded: bytes, ciphertext: bytes) -> bytes:
    """→ the 32-byte shared secret. A ciphertext made for another key yields a DIFFERENT secret (implicit rejection, FIPS 203 §7.3), never an error:
    the AEAD that follows is the check."""
    _require()
    if len(secret_expanded) != MLKEM_SECRET:
        raise CapsuleError("bad-key", "ML-KEM-768 secret key must be 2400 bytes")
    if len(ciphertext) != MLKEM_CIPHERTEXT:
        raise CapsuleError("wrong-key", "ML-KEM-768 ciphertext must be 1088 bytes")
    try:
        return bytes(_kem.decaps(bytes(secret_expanded), bytes(ciphertext)))  # type: ignore[union-attr]
    except Exception:  # noqa: BLE001
        raise CapsuleError("wrong-key", "ML-KEM-768 decapsulation failed") from None


def mlkem_public_of(secret_expanded: bytes) -> bytes:
    """The 1184-byte public key embedded in a PQClean ML-KEM-768 secret key: dk_pke(1152) ‖ ek(1184) ‖ H(ek)(32) ‖ z(32)."""
    if len(secret_expanded) != MLKEM_SECRET:
        raise CapsuleError("bad-key", "ML-KEM-768 secret key must be 2400 bytes")
    return bytes(secret_expanded[1152 : 1152 + MLKEM_PUBLIC])
