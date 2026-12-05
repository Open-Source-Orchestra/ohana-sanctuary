# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Keccak-256 and the typehashes. If these are wrong, every other test lies."""

from monitor import abi
from monitor.keccak import keccak_hex, selector, text_hash

VECTORS = [
    (b"", "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"),
    (b"abc", "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45"),
    (b"The quick brown fox jumps over the lazy dog",
     "4d741b6f1eb29cb2a9b9911c82f56fa8d73b04959d3d9d222895df6c0b28aa15"),
]

REDEEMED_SIG = ("RedeemedDelegation(address,address,"
                "(address,address,bytes32,(address,bytes,bytes)[],uint256,bytes))")


def test_known_vectors():
    for data, expect in VECTORS:
        assert keccak_hex(data) == expect


def test_padding_edges_differ_from_nist_sha3():
    import hashlib
    for n in (135, 136, 137, 272):
        assert keccak_hex(b"a" * n) != hashlib.sha3_256(b"a" * n).hexdigest()


def test_redeemed_delegation_topic_is_derived_not_remembered():
    """The constant in abi.py must be what the signature actually hashes to.

    This is the check that catches a mistyped topic0 — the failure mode that
    silently returns zero logs and makes a monitor look calm.
    """
    assert "0x" + text_hash(REDEEMED_SIG).hex() == abi.REDEEMED_DELEGATION_TOPIC
    assert abi.REDEEMED_DELEGATION_TOPIC == (
        "0x40dadaa36c6c2e3d7317e24757451ffb2d603d875f0ad5e92c5dd156573b1873")


def test_transfer_topic_is_the_erc20_one():
    assert "0x" + text_hash("Transfer(address,address,uint256)").hex() == abi.TRANSFER_TOPIC


def test_typehashes():
    assert text_hash(abi.DELEGATION_TYPEHASH_STR).hex() == (
        "88c1d2ecf185adf710588203a5f263f0ff61be0d33da39792cde19ba9aa4331e")
    assert text_hash(abi.CAVEAT_TYPEHASH_STR).hex() == (
        "80ad7e1b04ee6d994a125f4714ca0720908bd80ed16063ec8aee4b88e9253e2d")


def test_selectors():
    assert selector("transfer(address,uint256)") == "0xa9059cbb"
    assert selector(abi.GET_DELEGATION_HASH_SIG) == "0x66134607"
