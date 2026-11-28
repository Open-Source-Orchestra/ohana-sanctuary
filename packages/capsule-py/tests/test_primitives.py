# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The primitives of suite ``oc1`` against published known-answer vectors (RFC 5869, GCM spec, RFC 8032, RFC 7748) and
against independent re-derivations — a wrong primitive would otherwise hide behind a self-consistent round trip."""

from __future__ import annotations

import hashlib
import hmac

import pytest

from ohcap import CapsuleError
from ohcap.prims import (
    InvalidTag, aead_open, aead_seal, be64, ct_equal, ed25519_public_raw, ed25519_sign, ed25519_verify, hkdf,
    load_ed25519_private, load_x25519_private, normalize_passphrase, scrypt_kek, x25519_public_raw, x25519_shared,
)

H = bytes.fromhex


def test_hkdf_rfc5869_a3_zero_length_salt_and_info():
    ikm = H("0b" * 22)
    assert hkdf(ikm, b"", 42).hex() == "8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8"


def test_hkdf_matches_hand_written_extract_and_expand():
    """HKDF-SHA256 with an empty salt (= 32 zero bytes), written out with plain HMAC."""
    for info in (b"", b"ohana-capsule/0.1/manifest", b"ohana-capsule/0.1/chunk/17", bytes(range(200))):
        for length in (1, 32, 33, 64, 100):
            ikm = hashlib.sha256(info + b"ikm").digest()
            prk = hmac.new(bytes(32), ikm, hashlib.sha256).digest()
            okm, t, i = b"", b"", 1
            while len(okm) < length:
                t = hmac.new(prk, t + info + bytes([i]), hashlib.sha256).digest()
                okm += t
                i += 1
            assert hkdf(ikm, info, length) == okm[:length]


def test_aes_256_gcm_known_answer_gcm_spec_test_case_16():
    key = H("feffe9928665731c6d6a8f9467308308feffe9928665731c6d6a8f9467308308")
    nonce = H("cafebabefacedbaddecaf888")
    aad = H("feedfacedeadbeeffeedfacedeadbeefabaddad2")
    pt = H(
        "d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39"
    )
    ct = H(
        "522dc1f099567d07f47f37a32a84427d643a8cdcbfe5c0c97598a2bd2555d1aa8cb08e48590dbb3da7b08b1056828838c5f61e6393ba7a0abcc9f662"
    )
    tag = H("76fc6ece0f4e1768cddf8853bb2d551b")
    assert aead_seal(key, nonce, aad, pt) == ct + tag, "output is ciphertext ‖ tag"
    assert aead_open(key, nonce, aad, ct + tag) == pt


def test_aead_rejects_every_kind_of_tampering():
    key, nonce, aad = bytes(32), bytes(12), b"aad"
    sealed = aead_seal(key, nonce, aad, b"plaintext")
    assert aead_open(key, nonce, aad, sealed) == b"plaintext"
    for i in range(len(sealed)):  # every single-bit flip, in the ciphertext and in the tag
        bad = bytearray(sealed)
        bad[i] ^= 1
        with pytest.raises(InvalidTag):
            aead_open(key, nonce, aad, bytes(bad))
    with pytest.raises(InvalidTag):
        aead_open(key, nonce, b"other", sealed)  # AAD is bound
    with pytest.raises(InvalidTag):
        aead_open(key, b"\x01" + bytes(11), aad, sealed)  # nonce is bound
    with pytest.raises(InvalidTag):
        aead_open(bytes([1]) + bytes(31), nonce, aad, sealed)  # key is bound
    with pytest.raises(InvalidTag):
        aead_open(key, nonce, aad, sealed[:15])  # shorter than a tag
    with pytest.raises(CapsuleError):
        aead_seal(bytes(31), nonce, aad, b"x")  # wrong key size is a programming error, never silently accepted


def test_ed25519_rfc8032_test_1_and_verification_semantics():
    seed = H("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")
    sk = load_ed25519_private(seed)
    assert ed25519_public_raw(sk).hex() == "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a"
    sig = ed25519_sign(sk, b"")
    assert sig.hex() == (
        "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"
    )
    pub = ed25519_public_raw(sk)
    assert ed25519_verify(pub, b"", sig)
    assert not ed25519_verify(pub, b"x", sig)
    bad = bytearray(sig)
    bad[0] ^= 1
    assert not ed25519_verify(pub, b"", bytes(bad))
    assert not ed25519_verify(pub[:31], b"", sig)  # a malformed public key is "not valid", never an exception
    assert ed25519_sign(sk, b"m") == ed25519_sign(sk, b"m"), "Ed25519 is deterministic"


def test_x25519_rfc7748_section_6_1():
    a = load_x25519_private(H("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a"))
    b = load_x25519_private(H("5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb"))
    assert x25519_public_raw(a).hex() == "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a"
    assert x25519_public_raw(b).hex() == "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f"
    shared = "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742"
    assert x25519_shared(a, x25519_public_raw(b)).hex() == shared == x25519_shared(b, x25519_public_raw(a)).hex()


def test_x25519_low_order_point_is_an_error_not_a_zero_secret():
    a = load_x25519_private(bytes(range(32)))
    with pytest.raises(ValueError):
        x25519_shared(a, bytes(32))  # the all-zero point yields an all-zero secret: refused


def test_scrypt_parameters_and_nfc():
    salt = bytes(range(16))
    composed, decomposed = "pässword", "pässword"
    assert composed != decomposed
    assert normalize_passphrase(composed) == normalize_passphrase(decomposed) == "pässword".encode()
    k1 = scrypt_kek(normalize_passphrase(composed), salt)
    assert k1 == scrypt_kek(normalize_passphrase(decomposed), salt)
    assert k1 != scrypt_kek(normalize_passphrase("pässword "), salt)
    assert k1 != scrypt_kek(normalize_passphrase(composed), bytes(16))
    assert len(k1) == 32
    assert k1 == hashlib.scrypt(b"p\xc3\xa4ssword", salt=salt, n=32768, r=8, p=1, dklen=32, maxmem=128 * 1024 * 1024)
    with pytest.raises(CapsuleError) as ei:
        normalize_passphrase("lone\ud800")
    assert ei.value.cls == "bad-recipient"
    with pytest.raises(CapsuleError):
        normalize_passphrase(b"bytes")  # type: ignore[arg-type]


def test_be64_and_ct_equal():
    assert be64(0) == bytes(8) and be64(2**64 - 1) == b"\xff" * 8 and be64(258) == b"\0\0\0\0\0\0\1\2"
    with pytest.raises(ValueError):
        be64(-1)
    with pytest.raises(ValueError):
        be64(2**64)
    assert ct_equal("abc", "abc") and not ct_equal("abc", "abd") and ct_equal(b"x", "x") and not ct_equal(b"x", b"xx")


def test_private_key_loading_never_echoes_key_material():
    pem_like = b"-----BEGIN " + b"PRIVATE KEY-----\nbm90IGEga2V5\n-----END " + b"PRIVATE KEY-----\n"  # assembled: no whole look-alike in the file
    for junk in (pem_like, b"short", b"\x00" * 64, 12345, None):
        with pytest.raises(CapsuleError) as ei:
            load_ed25519_private(junk)
        assert ei.value.cls == "bad-key"
        assert "bm90IGEga2V5" not in str(ei.value) and "short" not in str(ei.value)
    # the other key type is not accepted for the wrong purpose
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey

    x_pem = X25519PrivateKey.generate().private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    )
    with pytest.raises(CapsuleError):
        load_ed25519_private(x_pem)
    assert load_x25519_private(x_pem) is not None
