# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Post-quantum primitives of ``ohana-capsule/0.2`` — ML-KEM-768 (FIPS 203) and ML-DSA-65 (FIPS 204) — behind an OPTIONAL dependency.

The Python standard library and ``cryptography`` (50.x, Dec 2026) have no ML-KEM / ML-DSA. The twin uses ``pqcrypto`` (PyPI, 1.0.0,
Apache-2.0, a thin wrapper of PQClean's C reference code; verified in this container on 21 Dec 2026 against Node 24.15.0 / OpenSSL 3.5.5:
Node's ML-KEM ciphertexts decapsulate to the same shared secret, Node's ML-DSA signatures verify, and pqcrypto's signatures verify in Node).
Install it with ``python3 -m pip install pqcrypto``; it is an *extra* — nothing else in ohcap needs it.

WITHOUT the backend this module refuses honestly: every operation raises ``pq-unsupported``. A 0.2 capsule is then **never** judged by its
classical half alone (law L26): ``verify`` reports ``pq-unsupported`` and is not ok; ``restore`` fails before any key is derived.

Key material as the Node reference writes it (OpenSSL 3.5 PKCS#8): a 30-byte header, the SEED (ML-KEM-768: 64 bytes; ML-DSA-65: 32 bytes),
4 bytes of DER tagging, then the EXPANDED key (ML-KEM-768: 2400 bytes; ML-DSA-65: 4032 bytes). pqcrypto takes the expanded key, so the last
2400 bytes of an ML-KEM-768 PKCS#8 file are its secret key here (the DER prefix and the OID 2.16.840.1.101.3.4.4.2 are checked first). A seed
alone cannot be expanded by pqcrypto (no keygen-from-seed API), which is said out loud (``bad-key``).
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

# PKCS#8 (OpenSSL 3.5) of an ML-KEM-768 private key: SEQUENCE { version 0, AlgorithmIdentifier { OID 2.16.840.1.101.3.4.4.2 }, OCTET STRING { SEQUENCE { seed, expanded } } }
_MLKEM_PKCS8_PREFIX = bytes.fromhex("308209be020100300b0609608648016503040402048209aa308209a60440")
_MLKEM_PKCS8_LEN = len(_MLKEM_PKCS8_PREFIX) + MLKEM_SEED + 4 + MLKEM_SECRET  # 2498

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
    """The 2400-byte ML-KEM-768 secret key out of: the expanded key itself, or the PKCS#8 DER/PEM the reference writes (seed ‖ expanded)."""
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
        raise CapsuleError("bad-key", "an ML-KEM-768 SEED alone cannot be expanded by this backend (pqcrypto has no keygen-from-seed): give the PKCS#8 file the reference wrote")
    if len(raw) == _MLKEM_PKCS8_LEN and raw.startswith(_MLKEM_PKCS8_PREFIX):
        return raw[-MLKEM_SECRET:]
    raise CapsuleError("bad-key", "not a valid ML-KEM-768 private key (PKCS#8 of OpenSSL 3.5, or the expanded 2400-byte key)")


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
