# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Key wraps (spec §2): the capsule data key (CDK) wrapped once per recipient.

* ``passphrase`` — ``KEK = scrypt(NFC(passphrase) as UTF-8, salt)``; record ``{kid,type,kdf:"scrypt",N,r,p,salt,nonce,ct}``
* ``x25519`` — ephemeral ``(e, E)``; ``shared = X25519(e, R)``; ``KEK = HKDF(shared ‖ E ‖ R, "ohana-capsule/0.1/wrap/x25519")``;
  record ``{kid,type,eph,nonce,ct}``
* ``raw`` — ``KEK`` is the 32-byte key itself; record ``{kid,type,nonce,ct}``
* ``ct = AEAD(KEK, nonce, aad = "ohana-capsule/0.1/wrap" ‖ kid_utf8, CDK)`` (48 bytes)

Credentials (what a *restorer* holds) never show their secret in ``repr`` or in an error message.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable

from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey

from . import b64u
from .errors import CapsuleError
from .header import KID_RE, WRAP_AAD_PREFIX
from .prims import (
    SCRYPT_N, SCRYPT_P, SCRYPT_R, InvalidTag, aead_open, aead_seal, hkdf, load_x25519_private, normalize_passphrase,
    scrypt_kek, x25519_public_raw, x25519_shared,
)

X25519_INFO = b"ohana-capsule/0.1/wrap/x25519"


# ------------------------------------------------------------------------------------------------ restorer credentials


@dataclass(frozen=True)
class Passphrase:
    """``Passphrase("…", kid=None)`` — kid restricts which wraps are tried."""

    passphrase: str = field(repr=False)
    kid: str | None = None

    type = "passphrase"

    def __repr__(self) -> str:
        return "Passphrase(<redacted>)"


@dataclass(frozen=True)
class X25519Key:
    """The recovery/recipient X25519 private key: a ``cryptography`` key, 32 raw bytes, or PKCS#8 (DER/PEM)."""

    secret: Any = field(repr=False)
    kid: str | None = None

    type = "x25519"

    def __repr__(self) -> str:
        return "X25519Key(<redacted>)"


@dataclass(frozen=True)
class RawKey:
    """A 32-byte key that is itself the KEK of a ``raw`` wrap."""

    key: bytes = field(repr=False)
    kid: str | None = None

    type = "raw"

    def __repr__(self) -> str:
        return "RawKey(<redacted>)"


def coerce_credential(c: Any) -> Passphrase | X25519Key | RawKey:
    """Accept the dataclasses above or the Node-style dicts ``{type, passphrase|secretKey|key, kid?}``."""
    if isinstance(c, (Passphrase, X25519Key, RawKey)):
        return c
    if isinstance(c, dict):
        t = c.get("type")
        if t == "passphrase" and isinstance(c.get("passphrase"), str):
            return Passphrase(c["passphrase"], c.get("kid"))
        if t == "x25519" and c.get("secretKey", c.get("secret")) is not None:
            return X25519Key(c.get("secretKey", c.get("secret")), c.get("kid"))
        if t == "raw" and isinstance(c.get("key"), (bytes, bytearray)):
            return RawKey(bytes(c["key"]), c.get("kid"))
    raise CapsuleError("bad-options", "recipient credential must be Passphrase, X25519Key or RawKey")


# ---------------------------------------------------------------------------------------------------------- creation


@dataclass(frozen=True)
class PassphraseRecipient:
    kid: str
    passphrase: str = field(repr=False)
    type = "passphrase"

    def __repr__(self) -> str:
        return f"PassphraseRecipient(kid={self.kid!r}, <redacted>)"


@dataclass(frozen=True)
class X25519Recipient:
    kid: str
    public_key: str  # b64u of the 32-byte X25519 public key (public by nature)
    type = "x25519"


@dataclass(frozen=True)
class RawRecipient:
    kid: str
    key: bytes = field(repr=False)
    type = "raw"

    def __repr__(self) -> str:
        return f"RawRecipient(kid={self.kid!r}, <redacted>)"


def coerce_recipient(r: Any) -> PassphraseRecipient | X25519Recipient | RawRecipient:
    if isinstance(r, (PassphraseRecipient, X25519Recipient, RawRecipient)):
        return r
    if isinstance(r, dict):
        t, kid = r.get("type"), r.get("kid")
        if t == "passphrase":
            return PassphraseRecipient(kid, r.get("passphrase"))  # type: ignore[arg-type]
        if t == "x25519":
            return X25519Recipient(kid, r.get("public_key", r.get("publicKey")))  # type: ignore[arg-type]
        if t == "raw":
            return RawRecipient(kid, r.get("key"))  # type: ignore[arg-type]
    raise CapsuleError("bad-recipient", "unknown recipient")


def validate_recipient(r: PassphraseRecipient | X25519Recipient | RawRecipient) -> None:
    if not isinstance(r.kid, str) or not KID_RE.fullmatch(r.kid):
        raise CapsuleError("bad-recipient", "kid must match ^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,63}$")
    if isinstance(r, PassphraseRecipient):
        if not isinstance(r.passphrase, str):
            raise CapsuleError("bad-recipient", "passphrase must be text")
        if r.passphrase == "":
            raise CapsuleError("bad-recipient", "passphrase must not be empty")
        normalize_passphrase(r.passphrase)
    elif isinstance(r, X25519Recipient):
        if not b64u.is_canonical(r.public_key, 32):
            raise CapsuleError("bad-recipient", "x25519 public key must be 32 bytes of base64url")
    elif isinstance(r, RawRecipient):
        if not isinstance(r.key, (bytes, bytearray)) or len(r.key) != 32:
            raise CapsuleError("bad-recipient", "raw key must be exactly 32 bytes")


def wrap_cdk(r: PassphraseRecipient | X25519Recipient | RawRecipient, cdk: bytes, rng: Callable[[int], bytes]) -> tuple[dict, dict]:
    """Build the wrap record for ``r``. Draw order is fixed (spec §13.7): passphrase → ``wrap_salt(16)``, ``wrap_nonce(12)``;
    x25519 → ``ephemeral_secret(32)``, ``wrap_nonce(12)``; raw → ``wrap_nonce(12)``. Returns ``(record, intermediates)``
    (intermediates = the KEK and friends, for the vectors' cross-checks — never written anywhere)."""
    aad = WRAP_AAD_PREFIX + r.kid.encode("utf-8")
    inter: dict[str, Any] = {"kid": r.kid, "type": r.type, "aad": aad}
    if isinstance(r, PassphraseRecipient):
        salt = rng(16)
        nonce = rng(12)
        pw = normalize_passphrase(r.passphrase)
        kek = scrypt_kek(pw, salt)
        inter.update(passphrase_nfc_utf8=pw, kek=kek)
        rec = {
            "kid": r.kid, "type": "passphrase", "kdf": "scrypt", "N": SCRYPT_N, "r": SCRYPT_R, "p": SCRYPT_P,
            "salt": b64u.encode(salt), "nonce": b64u.encode(nonce), "ct": b64u.encode(aead_seal(kek, nonce, aad, cdk)),
        }
    elif isinstance(r, X25519Recipient):
        e_raw = rng(32)
        nonce = rng(12)
        e = X25519PrivateKey.from_private_bytes(e_raw)
        E = x25519_public_raw(e)
        R = b64u.decode_fixed(r.public_key, 32)
        try:
            shared = x25519_shared(e, R)
        except ValueError:
            raise CapsuleError("bad-recipient", "x25519 public key is not usable") from None
        kek = hkdf(shared + E + R, X25519_INFO, 32)
        inter.update(ephemeral_secret=e_raw, shared=shared, kek=kek)
        rec = {
            "kid": r.kid, "type": "x25519", "eph": b64u.encode(E), "nonce": b64u.encode(nonce),
            "ct": b64u.encode(aead_seal(kek, nonce, aad, cdk)),
        }
    else:
        nonce = rng(12)
        kek = bytes(r.key)
        inter.update(kek=kek)
        rec = {"kid": r.kid, "type": "raw", "nonce": b64u.encode(nonce), "ct": b64u.encode(aead_seal(kek, nonce, aad, cdk))}
    return rec, inter


# --------------------------------------------------------------------------------------------------------- opening


def _open(kek: bytes, rec: dict) -> bytes | None:
    try:
        cdk = aead_open(
            kek, b64u.decode_fixed(rec["nonce"], 12), WRAP_AAD_PREFIX + rec["kid"].encode("utf-8"), b64u.decode_fixed(rec["ct"], 48)
        )
    except InvalidTag:
        return None
    return cdk if len(cdk) == 32 else None


def unwrap_cdk(wraps: list[dict], credential: Passphrase | X25519Key | RawKey) -> bytes:
    """Try every wrap of the credential's type (and ``kid`` when it names one). Returns the CDK or raises ``wrong-key``
    with one uniform message — wrong passphrase, wrong key and wrong kid are indistinguishable on purpose."""
    cred = coerce_credential(credential)
    uniform = CapsuleError("wrong-key", "the supplied credential does not open this capsule")
    try:
        candidates = [w for w in wraps if w["type"] == cred.type and (cred.kid is None or w["kid"] == cred.kid)]
        if not candidates:
            raise uniform
        if isinstance(cred, Passphrase):
            pw = normalize_passphrase(cred.passphrase)
            for w in candidates:
                cdk = _open(scrypt_kek(pw, b64u.decode_fixed(w["salt"], 16)), w)
                if cdk is not None:
                    return cdk
        elif isinstance(cred, X25519Key):
            try:
                r_key = load_x25519_private(cred.secret)
            except CapsuleError:
                raise uniform from None
            R = x25519_public_raw(r_key)
            for w in candidates:
                E = b64u.decode_fixed(w["eph"], 32)
                try:
                    shared = x25519_shared(r_key, E)
                except ValueError:
                    continue
                cdk = _open(hkdf(shared + E + R, X25519_INFO, 32), w)
                if cdk is not None:
                    return cdk
        else:
            if not isinstance(cred.key, (bytes, bytearray)) or len(cred.key) != 32:
                raise uniform
            for w in candidates:
                cdk = _open(bytes(cred.key), w)
                if cdk is not None:
                    return cdk
    except CapsuleError as e:
        if e.cls == "wrong-key":
            raise
        raise uniform from None  # e.g. a passphrase that is not valid text: still one uniform answer
    raise uniform
