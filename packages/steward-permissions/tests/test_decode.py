# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The decoder against ten real Base logs, plus the traps.

The oracle is not our own arithmetic: fixtures/chain_hashes.json holds what the
DelegationManager itself answered to getDelegationHash(delegation) when the
fixtures were captured. Same delegation in, same hash out, or the test fails.
"""

import copy

import pytest
from conftest import fixture, raw_logs, redemptions

from monitor.abi import (DecodeError, decode_delegation, decode_redeemed_log,
                         encode_delegation, delegation_hash, unhex)
from monitor.keccak import keccak_hex


def test_all_fixture_logs_decode():
    recs = redemptions()
    assert len(recs) >= 5, "the brief asks for at least five real decoded logs"
    for rec in recs:
        assert rec["delegation_hash"].startswith("0x") and len(rec["delegation_hash"]) == 66
        assert rec["tx_hash"].startswith("0x")
        assert rec["block"] > 0


def test_hash_agrees_with_the_live_manager_on_every_fixture():
    oracle = fixture("chain_hashes.json")
    assert len(oracle) >= 5
    checked = 0
    for log in raw_logs():
        rec = decode_redeemed_log(log)
        key = f"{rec['tx_hash']}:{rec['log_index']}"
        if key in oracle:
            assert rec["delegation_hash"] == oracle[key].lower(), key
            checked += 1
    assert checked >= 5


def test_round_trip_is_byte_identical():
    for log in raw_logs():
        rec = decode_redeemed_log(log)
        assert "0x" + encode_delegation(rec).hex() == log["data"].lower()


def test_the_offset_trap_is_real_and_handled():
    """Word 0 is an offset (0x20), not a field. A naive decoder says 0x…0020."""
    log = raw_logs()[0]
    assert int(log["data"][2:66], 16) == 32
    naive = "0x" + log["data"][2 + 24:66]
    rec = decode_redeemed_log(log)
    assert naive == "0x0000000000000000000000000000000000000020"
    assert rec["delegate"] != naive
    assert rec["delegator"] == rec["root_delegator"]


def test_caveat_offsets_are_relative_to_the_array_data_area():
    """If they were absolute, the first caveat would decode as an address of 0x80."""
    for log in raw_logs():
        for cav in decode_delegation(log["data"])["caveats"]:
            assert int(cav["enforcer"], 16) > 0x1000, cav
            assert cav["terms"].startswith("0x")


def test_args_are_ignored_by_the_hash():
    """The framework excludes Caveat.args on purpose; so must we."""
    rec = decode_redeemed_log(raw_logs()[0])
    squat = copy.deepcopy(rec)
    squat["caveats"][0]["args"] = "0xdeadbeef"
    assert delegation_hash(squat) == delegation_hash(rec)


def test_signature_is_ignored_and_salt_is_not():
    rec = decode_redeemed_log(raw_logs()[0])
    bumped = copy.deepcopy(rec)
    bumped["signature"] = "0x" + "00" * 65
    assert delegation_hash(bumped) == delegation_hash(rec)
    salted = copy.deepcopy(rec)
    salted["salt"] += 1
    assert delegation_hash(salted) != delegation_hash(rec)


def test_garbage_is_refused_not_guessed():
    for junk in ("0x", "0x00", "0x" + "ff" * 40, "not hex at all"):
        with pytest.raises(DecodeError):
            decode_delegation(junk)


def test_a_transfer_log_is_what_we_think_it_is():
    from conftest import drill_transfers
    transfers = drill_transfers()
    assert len(transfers) == 3
    assert all(t["from"] == transfers[0]["from"] for t in transfers)
    assert sum(t["value"] for t in transfers) == 300_000_000_000_000_000


def test_keccak_of_encoded_payload_is_stable():
    """A cheap canary: if the encoder drifts, this changes."""
    rec = decode_redeemed_log(raw_logs()[0])
    assert keccak_hex(encode_delegation(rec)) == keccak_hex(unhex(rec["payload"]))
