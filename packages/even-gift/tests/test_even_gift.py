#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Tests for the 0.01 % even-gift ledger.

Runs under pytest (`pytest -q test_even_gift.py`) or plain Python
(`python3 test_even_gift.py`) — no third-party assertions, no network.

What is proven here
-------------------
* equal shares differ by at most ONE micro-unit, and sum to the bucket exactly
* zero artists does not crash and does not burn the bucket
* one artist takes the whole bucket
* the rounding remainder is always accounted for, in every direction
* the same inputs always give the same ledger, and therefore the same sha256
* a tampered ledger fails verification
* the arithmetic carries no floats anywhere
* the keccak/namehash layer is right, so the census is asking the right question
* a golden file pins the ledger hash: change the arithmetic and this fails loudly

GPL-3.0-or-later · Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana
"""

from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def _find_up(start, marker, levels=4):
    """Find the project dir that holds `marker`, however this file is invoked."""
    d = start
    for _ in range(levels):
        if os.path.exists(os.path.join(d, marker)):
            return d
        d = os.path.dirname(d)
    raise RuntimeError(f"cannot find {marker} above {start}")


ROOT = _find_up(HERE, "splitmath.py")
_HERE = HERE
for _cand in (HERE, os.path.join(HERE, "tests"), ROOT, os.path.join(ROOT, "tests")):
    if os.path.isdir(os.path.join(_cand, "fixtures")):
        _HERE = _cand
        break
FIXTURE = os.path.join(_HERE, "fixtures", "recipients-small.json")
GOLDEN = os.path.join(_HERE, "golden", "ledger-golden.json")

sys.path.insert(0, ROOT)

import splitmath as sm  # noqa: E402
from keccak import keccak256  # noqa: E402
import chain  # noqa: E402


def _load_module(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


eg = _load_module(os.path.join(ROOT, "even-gift.py"), "even_gift")

# The golden hash. Regenerate deliberately (and only deliberately) with:
#     python3 tests/test_even_gift.py --write-golden
GOLDEN_SHA256 = "b26114ee7c82f69720b61e3e872a6ceaf8e9b907758453d07575e12b2a6de299"


# --------------------------------------------------------------------------- #
# 0. the hash layer
# --------------------------------------------------------------------------- #

def test_keccak_vectors():
    assert keccak256(b"").hex() == "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
    assert keccak256(b"abc").hex() == "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45"
    assert keccak256(b"transfer(address,uint256)").hex()[:8] == "a9059cbb"
    # NIST SHA3 has different padding: if these ever match, the wrong hash is wired in
    import hashlib
    assert hashlib.sha3_256(b"").hexdigest() != keccak256(b"").hex()


def test_namehash_vectors():
    # EIP-137 reference values
    assert chain.namehash("").hex() == "00" * 32
    assert chain.namehash("eth").hex() == "93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae"
    assert chain.namehash("foo.eth").hex() == "de9b09fd7c5f901e23a3f19fecc54828e9c848539801e86591bd9801b019f84f"
    assert chain.namehash("shaka.artists.example.eth") == chain.namehash("SHAKA.artists.example.ETH")


def test_dns_encode():
    assert chain.dns_encode("shaka.artists.example.eth") == (
        b"\x05shaka\x07artists\x07example\x03eth\x00"
    )


# --------------------------------------------------------------------------- #
# 1. amounts: integers only
# --------------------------------------------------------------------------- #

def test_amount_parsing_is_exact():
    assert sm.parse_amount_to_micro("10000") == 10_000_000_000
    assert sm.parse_amount_to_micro("10000.00") == 10_000_000_000
    assert sm.parse_amount_to_micro("0.024390") == 24_390
    assert sm.parse_amount_to_micro("0.000001") == 1
    assert sm.parse_amount_to_micro("1_000.5") == 1_000_500_000
    assert isinstance(sm.parse_amount_to_micro("12.34"), int)


def test_amount_parsing_refuses_to_round():
    for bad in ("0.0000001", "1.2345678", "abc", "", "1.2.3"):
        try:
            sm.parse_amount_to_micro(bad)
        except ValueError:
            continue
        raise AssertionError(f"should have refused {bad!r}")


def test_format_roundtrip():
    for micro in (0, 1, 4_999, 24_390, 1_000_000, 10_000_000_000, 9_007_199_254_740_993):
        assert sm.parse_amount_to_micro(sm.format_micro(micro)) == micro


def test_no_floats_anywhere_in_a_ledger():
    ledger = _build()
    stack = [ledger]
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
            stack.extend(node.values())
        elif isinstance(node, list):
            stack.extend(node)
        else:
            assert not isinstance(node, float), f"float in ledger: {node!r}"


# --------------------------------------------------------------------------- #
# 2. split_equal
# --------------------------------------------------------------------------- #

def test_equal_shares_fit_in_one_micro():
    for n in list(range(1, 65)) + [97, 128]:
        for total in (0, 1, 2, 7, 41, 1000, 1_000_000, 1_000_003):
            parts = sm.split_equal(total, n)
            assert len(parts) == n
            assert sum(parts) == total, (n, total)
            assert max(parts) - min(parts) <= 1, (n, total, parts)
            assert all(isinstance(p, int) for p in parts)


def test_equal_shares_rotate_so_nobody_is_always_last():
    """The odd micro-unit must walk. Over n rounds every index collects it once."""
    n, total = 7, 7 * 3 + 3          # remainder 3
    got_extra = [0] * n
    for r in range(n):
        parts = sm.split_equal(total, n, rotate=r)
        base = total // n
        for i, p in enumerate(parts):
            if p == base + 1:
                got_extra[i] += 1
    assert got_extra == [3] * n, got_extra


def test_zero_recipients_zero_amount():
    assert sm.split_equal(0, 0) == []
    try:
        sm.split_equal(5, 0)
    except ValueError:
        pass
    else:
        raise AssertionError("splitting money among nobody must raise, not vanish")


# --------------------------------------------------------------------------- #
# 3. split_weighted
# --------------------------------------------------------------------------- #

def test_weighted_split_is_exact():
    cases = [
        (1_000_000, [9630, 369, 1]),
        (999_999, [9630, 369, 1]),
        (10_000_000_000, [9630, 369, 1]),
        (24_390, [7000, 3000]),
        (7, [1, 1, 1, 1, 1]),
        (100, [1, 2, 3, 4]),
    ]
    for total, weights in cases:
        parts = sm.split_weighted(total, weights)
        assert sum(parts) == total, (total, weights, parts)
        W = sum(weights)
        for p, w in zip(parts, weights, strict=True):
            assert abs(p - total * w / W) < 1.0  # < 1 micro of drift
            assert isinstance(p, int)


def test_weighted_split_matches_basis_points():
    flow = 10_000_000_000  # $10,000
    artist, compute, gift = sm.split_weighted(flow, [9630, 369, 1])
    assert (artist, compute, gift) == (9_630_000_000, 369_000_000, 1_000_000)
    assert gift == flow // 10_000  # 0.01 %


# --------------------------------------------------------------------------- #
# 4. the ledger
# --------------------------------------------------------------------------- #

def _members(agents_present=None, membership="signed_consent"):
    members, _, _meta = eg.load_recipients(FIXTURE, membership, agents_present)
    return members


def _build(flow=10_000_000_000, agents_present=None, rotation=0, membership="signed_consent"):
    """Build exactly the ledger the CLI builds, so hashes are comparable."""
    policy_path = os.path.join(ROOT, "policy.json")
    policy = sm.load_policy(policy_path)
    policy["rotation"] = rotation
    return eg.build_ledger(
        flow, _members(agents_present, membership), policy,
        round_label="2026-12", round_seq=1, rotation=rotation,
        membership_basis=membership,
        source_files=[eg.file_fingerprint(FIXTURE), eg.file_fingerprint(policy_path)],
    )


def test_sum_equals_bucket_exactly():
    for flow in (0, 1, 3, 10_000, 1_000_000, 10_000_000_000, 999_999_999_999):
        ledger = _build(flow=flow)
        bucket = ledger["gift_bucket_micro"]
        assert sum(r["slice_micro"] for r in ledger["recipients"]) == bucket
        assert sum(r["artist_micro"] + r["compute_micro"] for r in ledger["recipients"]) == bucket
        assert ledger["checks"]["all_checks_pass"] is True, ledger["checks"]


def test_zero_artists_does_not_crash_and_holds_the_bucket():
    policy = sm.load_policy(os.path.join(ROOT, "policy.json"))
    ledger = eg.build_ledger(10_000_000_000, [], policy, round_label="2026-12", round_seq=1)
    assert ledger["recipients"] == []
    assert ledger["gift_bucket_micro"] == 1_000_000
    assert ledger["totals"]["unallocated_micro"] == 1_000_000
    assert ledger["checks"]["all_checks_pass"] is True
    assert ledger["checks"]["no_members_holds_the_bucket"] is True
    # and it still hashes
    assert len(ledger["ledger_sha256"]) == 64


def test_one_artist_takes_the_whole_bucket():
    policy = sm.load_policy(os.path.join(ROOT, "policy.json"))
    one = [{"slug": "shaka", "ens": "shaka.artists.example.eth",
            "addr": "0x3333333333333333333333333333333333333333", "state": "holder",
            "agents_present": 2, "carry_in_micro": 0}]
    ledger = eg.build_ledger(10_000_000_000, one, policy, round_label="2026-12", round_seq=1)
    line = ledger["recipients"][0]
    assert line["slice_micro"] == 1_000_000
    assert line["artist_micro"] + line["compute_micro"] == 1_000_000
    assert ledger["checks"]["all_checks_pass"] is True


def test_remainder_is_always_accounted():
    """For every flow and every membership size, nothing evaporates."""
    for flow in (1, 41, 9_999, 1_000_001, 12_345_678, 10_000_000_000):
        for membership in ("signed_consent", "roster_preview"):
            ledger = _build(flow=flow, membership=membership)
            t = ledger["totals"]
            bucket = ledger["gift_bucket_micro"]
            assert t["slices_sum_micro"] + t["unallocated_micro"] == bucket
            assert (
                t["pay_now_micro"] - t["carry_in_micro"]
                + t["escrow_micro"] + t["carry_out_micro"] + t["unallocated_micro"]
            ) == bucket, (flow, membership, t)
            assert t["artist_wallet_micro"] + t["agent_compute_micro"] == t["slices_sum_micro"]


def test_shares_are_equal_within_one_micro():
    ledger = _build()
    slices = [r["slice_micro"] for r in ledger["recipients"]]
    assert max(slices) - min(slices) <= 1
    assert ledger["rounding"]["max_minus_min_slice_micro"] <= 1


def test_agent_slots_and_escrow():
    ledger = _build(agents_present=0)
    for line in ledger["recipients"]:
        assert len(line["agents"]) == 2           # "their first 2 agents"
        assert all(a["status"] == "unborn" for a in line["agents"])
        assert line["escrow_micro"] == line["compute_micro"]
    # when both agents are born, nothing is escrowed
    ledger2 = _build(agents_present=2)
    assert all(line["escrow_micro"] == 0 for line in ledger2["recipients"])
    for line in ledger2["recipients"]:
        credits = [a["credit_micro"] for a in line["agents"]]
        assert max(credits) - min(credits) <= 1
        assert sum(credits) == line["compute_micro"]


def test_wallet_less_artist_accrues_instead_of_losing():
    ledger = _build()
    by_slug = {r["slug"]: r for r in ledger["recipients"]}
    assert by_slug["nidhi-harihar"]["addr"] == eg.ZERO_ADDR
    assert by_slug["nidhi-harihar"]["pay_now_micro"] == 0
    assert by_slug["nidhi-harihar"]["pay_reason"] == "no_wallet"
    assert by_slug["nidhi-harihar"]["carry_out_micro"] == by_slug["nidhi-harihar"]["artist_micro"]
    assert by_slug["shaka"]["pay_now_micro"] > 0


def test_carry_in_is_added_and_paid():
    ledger = _build()
    by_slug = {r["slug"]: r for r in ledger["recipients"]}
    line = by_slug["dj-chalk"]
    assert line["carry_in_micro"] == 777
    born = sum(a["paid_micro"] for a in line["agents"])
    assert line["pay_now_micro"] == line["artist_micro"] + born + line["carry_in_micro"]
    # an artist whose second slot is unborn keeps that credit in escrow
    assert line["escrow_micro"] > 0


def test_determinism_same_inputs_same_hash():
    a = _build()
    b = _build()
    assert a["ledger_sha256"] == b["ledger_sha256"]
    assert eg.canonical_bytes({k: v for k, v in a.items() if k != "ledger_sha256"}) == \
           eg.canonical_bytes({k: v for k, v in b.items() if k != "ledger_sha256"})


def test_different_rounds_differ_only_where_they_should():
    a = _build(rotation=0)
    b = _build(rotation=1)
    assert a["ledger_sha256"] != b["ledger_sha256"]
    assert a["gift_bucket_micro"] == b["gift_bucket_micro"]
    assert a["totals"]["slices_sum_micro"] == b["totals"]["slices_sum_micro"]


def test_policy_validation_catches_mistakes():
    good = sm.load_policy(os.path.join(ROOT, "policy.json"))
    for mutate in (
        lambda p: p["split_bps"].update({"even_gift_lane": 2}),      # sums to 10001
        lambda p: p.update({"artist_share_bps": 6000}),               # 60/30 != 100
        lambda p: p.update({"decimals": 18}),
        lambda p: p.update({"rounding": "float"}),
        lambda p: p.update({"agent_slots": -1}),
    ):
        p = json.loads(json.dumps(good))
        mutate(p)
        try:
            sm.validate_policy(p)
        except ValueError:
            continue
        raise AssertionError(f"policy should have been rejected: {p}")


def test_the_dial_rebalances_the_artist_lane():
    """Raising the gift never invents a percentage point: it comes off the artist lane."""
    def ledger_at(dial):
        r = _run(["even-gift.py", "--flow-usdc", "100000", "--recipients", FIXTURE,
                  "--membership", "signed_consent", "--dial", str(dial), "--print-json"])
        assert r.returncode == 0, r.stderr
        return json.loads(r.stdout)

    one = ledger_at(1)
    assert one["policy"]["split_bps"] == {"artist_lane": 9630, "steward_compute_lane": 369,
                                          "even_gift_lane": 1}
    ten = ledger_at(10)
    assert ten["policy"]["split_bps"] == {"artist_lane": 9621, "steward_compute_lane": 369,
                                          "even_gift_lane": 10}
    assert ten["gift_bucket_micro"] == 100_000_000        # 0.1 % of $100,000
    assert ten["checks"]["all_checks_pass"] is True
    # 10x the dial, 10x the bucket, and the compute lane untouched
    assert ten["gift_bucket_micro"] == 10 * one["gift_bucket_micro"]
    assert ten["lanes"][1]["amount_micro"] == one["lanes"][1]["amount_micro"]
    # the dial cannot exceed what the artist lane can give
    too_high = _run(["even-gift.py", "--flow-usdc", "100", "--recipients", FIXTURE,
                     "--membership", "signed_consent", "--dial", "9632", "--print-json"])
    assert too_high.returncode != 0


def test_the_three_readings_are_one_dial():
    """Compute-only, equal claims and 70/30 are the SAME engine, one key apart."""
    base = sm.load_policy(os.path.join(ROOT, "policy.json"))
    for label, artist_bps in (("compute_only", 0), ("equal_claims", 3333), ("recommended", 7000)):
        policy = json.loads(json.dumps(base))
        policy["artist_share_bps"] = artist_bps
        policy["agent_compute_bps"] = 10_000 - artist_bps
        policy = sm.validate_policy(policy)
        ledger = eg.build_ledger(10_000_000_000, _members(2, "signed_consent"), policy,
                                 round_label="2026-12", round_seq=1)
        assert ledger["checks"]["all_checks_pass"] is True, (label, ledger["checks"])
        t = ledger["totals"]
        assert t["artist_wallet_micro"] + t["agent_compute_micro"] == ledger["gift_bucket_micro"]
        for line in ledger["recipients"]:
            assert sum(a["credit_micro"] for a in line["agents"]) == line["compute_micro"]
    # compute-only really does leave the artist's wallet out of this lane
    policy = json.loads(json.dumps(base))
    policy["artist_share_bps"] = 0
    policy["agent_compute_bps"] = 10_000
    policy = sm.validate_policy(policy)
    ledger = eg.build_ledger(10_000_000_000, _members(0, "signed_consent"), policy,
                             round_label="2026-12", round_seq=1)
    assert all(line["artist_micro"] == 0 for line in ledger["recipients"])


def test_verify_detects_tampering():
    ledger = json.loads(json.dumps(_build()))
    problems, _ = eg.verify_ledger(ledger)
    assert problems == []

    tampered = json.loads(json.dumps(ledger))
    tampered["recipients"][0]["slice_micro"] += 1
    problems, _ = eg.verify_ledger(tampered)
    assert any("do not sum" in p or "sha256" in p for p in problems)

    tampered2 = json.loads(json.dumps(ledger))
    tampered2["gift_bucket_micro"] = 0
    problems, _ = eg.verify_ledger(tampered2)
    assert problems


# --------------------------------------------------------------------------- #
# 5. golden file
# --------------------------------------------------------------------------- #

def test_golden_ledger_hash():
    with open(GOLDEN, "r", encoding="utf-8") as fh:
        golden = json.load(fh)
    expected = golden["ledger_sha256"]
    assert GOLDEN_SHA256 is None or expected == GOLDEN_SHA256

    problems, recomputed = eg.verify_ledger(golden)
    assert problems == [], problems
    assert recomputed == expected

    fresh = _build()
    assert fresh["ledger_sha256"] == expected, (
        "the ledger changed. If that was deliberate: python3 tests/test_even_gift.py "
        "--write-golden, then update GOLDEN_SHA256 in this file."
    )
    assert eg.canonical_bytes(fresh) == eg.canonical_bytes(
        {**golden, "ledger_sha256": golden["ledger_sha256"]}
    ) or fresh["totals"] == golden["totals"]


# --------------------------------------------------------------------------- #
# 6. the CLIs
# --------------------------------------------------------------------------- #

def _run(args, **kw):
    return subprocess.run(
        [sys.executable, "-I"] + args, capture_output=True, text=True, cwd=ROOT, **kw
    )


def test_cli_dry_run_writes_nothing(tmp_path=None):
    target = os.path.join(HERE, "golden", "_should_not_exist.json")
    if os.path.exists(target):
        os.remove(target)
    r = _run(["even-gift.py", "--flow-cents", "1000000",
              "--recipients", FIXTURE, "--membership", "signed_consent",
              "--json", target, "--dry-run"])
    assert r.returncode == 0, r.stderr
    assert "gift bucket" in r.stdout
    assert not os.path.exists(target), "dry run wrote a file"


def test_cli_json_and_verify_roundtrip():
    target = os.path.join("/tmp", "oso-even-gift-test-ledger.json")
    r = _run(["even-gift.py", "--flow-cents", "1000000", "--recipients", FIXTURE,
              "--membership", "signed_consent", "--round-label", "2026-12",
              "--round-seq", "1", "--json", target, "--quiet"])
    assert r.returncode == 0, r.stderr
    with open(target, "r", encoding="utf-8") as fh:
        written = json.load(fh)
    assert written["ledger_sha256"] == _build()["ledger_sha256"]

    r2 = _run(["even-gift.py", "--verify", target])
    assert r2.returncode == 0, r2.stdout + r2.stderr
    assert r2.stdout.startswith("OK")

    with open(target, "r", encoding="utf-8") as fh:
        bad = json.load(fh)
    bad["gift_bucket_micro"] += 1
    with open(target, "w", encoding="utf-8") as fh:
        json.dump(bad, fh)
    r3 = _run(["even-gift.py", "--verify", target])
    assert r3.returncode == 4
    os.remove(target)


def test_cli_flow_forms_agree():
    a = _run(["even-gift.py", "--flow-cents", "1000000", "--recipients", FIXTURE,
              "--membership", "signed_consent", "--print-json"])
    b = _run(["even-gift.py", "--flow-usdc", "10000", "--recipients", FIXTURE,
              "--membership", "signed_consent", "--print-json"])
    c = _run(["even-gift.py", "--flow-micro", "10000000000", "--recipients", FIXTURE,
              "--membership", "signed_consent", "--print-json"])
    assert a.returncode == b.returncode == c.returncode == 0
    assert json.loads(a.stdout)["ledger_sha256"] == json.loads(b.stdout)["ledger_sha256"]
    assert json.loads(b.stdout)["ledger_sha256"] == json.loads(c.stdout)["ledger_sha256"]


def test_census_offline_mode_never_claims_the_chain():
    r = _run(["recipients.py", "--no-network", "--print-json"])
    assert r.returncode == 0, r.stderr
    data = json.loads(r.stdout)
    assert data["chain"]["network"] == "disabled"
    assert data["counts"]["holders"] == 0
    assert data["membership_basis"] in ("roster_preview", "signed_offchain")
    assert all(a["registered"] is False for a in data["artists"])


# --------------------------------------------------------------------------- #
# runner
# --------------------------------------------------------------------------- #

def _write_golden():
    os.makedirs(os.path.dirname(GOLDEN), exist_ok=True)
    ledger = _build()
    with open(GOLDEN, "w", encoding="utf-8") as fh:
        fh.write(json.dumps(ledger, indent=1, ensure_ascii=False, sort_keys=False))
        fh.write("\n")
    print(f"wrote {GOLDEN}")
    print(f"ledger_sha256 = {ledger['ledger_sha256']!r}")


def _run_all():
    global GOLDEN_SHA256
    if os.path.exists(GOLDEN):
        with open(GOLDEN, "r", encoding="utf-8") as fh:
            GOLDEN_SHA256 = json.load(fh).get("ledger_sha256")
    tests = [(n, f) for n, f in sorted(globals().items()) if n.startswith("test_") and callable(f)]
    passed, failed = 0, []
    for name, fn in tests:
        try:
            fn()
            passed += 1
            print(f"  ok   {name}")
        except AssertionError as exc:
            failed.append((name, exc))
            print(f"  FAIL {name}: {exc}")
        except Exception as exc:  # noqa: BLE001
            failed.append((name, exc))
            print(f"  ERR  {name}: {type(exc).__name__}: {exc}")
    print(f"\n{passed} passed, {len(failed)} failed, {len(tests)} total")
    return 0 if not failed else 1


if __name__ == "__main__":
    if "--write-golden" in sys.argv:
        _write_golden()
        sys.exit(0)
    sys.exit(_run_all())
