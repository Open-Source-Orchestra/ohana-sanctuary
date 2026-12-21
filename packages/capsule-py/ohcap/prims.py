# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The primitives of suite ``oc1`` (spec §1), through ``cryptography`` and ``hashlib.scrypt`` — nothing hand-rolled.

SHA-256 · HKDF-SHA256 (empty salt) · AES-256-GCM (12-byte nonce, 16-byte tag) · Ed25519 · X25519 · scrypt
(N=32768, r=8, p=1) · HMAC-SHA256. Key material is handled as ``bytes``; no function here logs or formats a key.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import unicodedata

from cryptography.exceptions import InvalidSignature, InvalidTag
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from .errors import CapsuleError

SPEC = "ohana-capsule/0.1"
SPEC_02 = "ohana-capsule/0.2"  # post-quantum ready: hybrid wraps + hybrid signatures (spec/capsule-0.2.md)
SUITE = "oc1"
SCRYPT_N, SCRYPT_R, SCRYPT_P = 32768, 8, 1
_SCRYPT_MAXMEM = 128 * 1024 * 1024  # OpenSSL's default limit (32 MiB) is exactly too small for N=2^15, r=8

__all__ = [
    "SPEC", "SUITE", "SCRYPT_N", "SCRYPT_R", "SCRYPT_P", "InvalidTag", "sha256", "sha256_hex", "be64", "hkdf",
    "aead_seal", "aead_open", "ct_equal", "scrypt_kek", "normalize_passphrase", "hmac_sha256", "agent_ref_bytes",
    "ed25519_public_raw", "ed25519_sign", "ed25519_verify", "x25519_public_raw", "x25519_shared",
    "load_ed25519_private", "load_x25519_private", "system_rng",
]


def sha256(data: bytes) -> bytes:
    return hashlib.sha256(data).digest()


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def be64(n: int) -> bytes:
    if not 0 <= n < 2**64:
        raise ValueError("be64 out of range")
    return n.to_bytes(8, "big")


def ct_equal(a: bytes | str, b: bytes | str) -> bool:
    """Timing-safe equality for hashes, ids and keys."""
    if isinstance(a, str):
        a = a.encode("utf-8", "surrogatepass")
    if isinstance(b, str):
        b = b.encode("utf-8", "surrogatepass")
    return hmac.compare_digest(a, b)


def hkdf(ikm: bytes, info: bytes, length: int = 32) -> bytes:
    """HKDF-SHA256 (RFC 5869) with an empty salt (= 32 zero bytes)."""
    return HKDF(algorithm=hashes.SHA256(), length=length, salt=None, info=info).derive(ikm)


def aead_seal(key: bytes, nonce: bytes, aad: bytes, plaintext: bytes) -> bytes:
    """AES-256-GCM: returns ciphertext ‖ tag."""
    if len(key) != 32 or len(nonce) != 12:
        raise CapsuleError("internal-error", "bad AEAD parameters")
    return AESGCM(key).encrypt(nonce, plaintext, aad)


def aead_open(key: bytes, nonce: bytes, aad: bytes, data: bytes) -> bytes:
    """Returns the plaintext or raises ``InvalidTag`` (callers map that to their own error class)."""
    if len(key) != 32 or len(nonce) != 12:
        raise CapsuleError("internal-error", "bad AEAD parameters")
    if len(data) < 16:
        raise InvalidTag()
    return AESGCM(key).decrypt(nonce, data, aad)


def normalize_passphrase(passphrase: str) -> bytes:
    """``passphrase_utf8_NFC`` of spec §2. Raises ``bad-recipient`` for text that cannot be UTF-8 (lone surrogates)."""
    if not isinstance(passphrase, str):
        raise CapsuleError("bad-recipient", "passphrase must be text")
    try:
        return unicodedata.normalize("NFC", passphrase).encode("utf-8")
    except UnicodeEncodeError:
        raise CapsuleError("bad-recipient", "passphrase is not valid Unicode text") from None


def scrypt_kek(passphrase_nfc_utf8: bytes, salt: bytes) -> bytes:
    return hashlib.scrypt(
        passphrase_nfc_utf8, salt=salt, n=SCRYPT_N, r=SCRYPT_R, p=SCRYPT_P, dklen=32, maxmem=_SCRYPT_MAXMEM
    )


def hmac_sha256(key: bytes, msg: bytes) -> bytes:
    return hmac.new(key, msg, hashlib.sha256).digest()


def agent_ref_bytes(ref_key: bytes, slug: str) -> bytes:
    """``HMAC-SHA256(ref_key, "ohana-agent:" ‖ slug)[0:16]`` (spec §2)."""
    return hmac_sha256(ref_key, b"ohana-agent:" + slug.encode("utf-8"))[:16]


# --------------------------------------------------------------------------------------------------------- Ed25519 / X25519


def ed25519_public_raw(secret: Ed25519PrivateKey) -> bytes:
    return secret.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def ed25519_sign(secret: Ed25519PrivateKey, message: bytes) -> bytes:
    return secret.sign(message)


def ed25519_verify(public_raw: bytes, message: bytes, signature: bytes) -> bool:
    try:
        Ed25519PublicKey.from_public_bytes(public_raw).verify(signature, message)
        return True
    except (InvalidSignature, ValueError):
        return False


def x25519_public_raw(secret: X25519PrivateKey) -> bytes:
    return secret.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def x25519_shared(secret: X25519PrivateKey, peer_public_raw: bytes) -> bytes:
    """X25519 (RFC 7748). Low-order peer points (all-zero output) raise ``ValueError``."""
    return secret.exchange(X25519PublicKey.from_public_bytes(peer_public_raw))


def _load_private(data: bytes, ctor_raw, expected_type, kind: str):
    """Accepts a ``cryptography`` key object, a 32-byte seed/scalar, or PKCS#8 (DER or PEM)."""
    if isinstance(data, expected_type):
        return data
    if isinstance(data, (bytes, bytearray, memoryview)):
        raw = bytes(data)
        if len(raw) == 32:
            return ctor_raw(raw)
        try:
            key = (
                serialization.load_pem_private_key(raw, password=None)
                if raw.lstrip().startswith(b"-----BEGIN")
                else serialization.load_der_private_key(raw, password=None)
            )
        except (ValueError, TypeError, Exception):  # noqa: BLE001 — never echo parser details (they may hold key bytes)
            raise CapsuleError("bad-key", f"not a valid {kind} private key") from None
        if isinstance(key, expected_type):
            return key
    raise CapsuleError("bad-key", f"not a valid {kind} private key")


def load_ed25519_private(data) -> Ed25519PrivateKey:
    return _load_private(data, Ed25519PrivateKey.from_private_bytes, Ed25519PrivateKey, "Ed25519")


def load_x25519_private(data) -> X25519PrivateKey:
    return _load_private(data, X25519PrivateKey.from_private_bytes, X25519PrivateKey, "X25519")


def system_rng(n: int) -> bytes:
    """The production randomness source: the operating system CSPRNG."""
    return os.urandom(n)
