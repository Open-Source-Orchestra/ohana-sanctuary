# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Verdicts. The cases here are the ones that decide whether a monitor is useful.

Adversarial by design: exact cap, one micro-unit over, a rollover in the middle
of the scan window, a duplicated transaction, shuffled log order, a redeemer who
is not the delegate, an expired grant still spending, and a stranger's
redemption that must not be blamed on anyone we watch.
"""

from dataclasses import replace

from conftest import drill_grants, drill_transfers, drill_window, grant_record, redemptions

from monitor.grants import parse_grant
from monitor.reconcile import (BREACH, EXPIRED_BUT_SPENDING, NEAR_LIMIT, NO_DATA, OK,
                               UNEXPECTED_REDEEMER, reconcile)
from monitor.report import canonical
from monitor.watch import Window

HUMAN = "0x" + "11" * 20
AGENT = "0x" + "22" * 20
OTHER = "0x" + "33" * 20
USDC_ON_BASE = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"
HASH = "0x" + "ab" * 32
START = 1_000_000
DUR = 3600
WINDOW = Window(chain="base", chain_id=8453, from_block=100, to_block=200,
                from_ts=START, to_ts=START + DUR - 1, head=200)


def make_grant(**over):
    base = parse_grant(grant_record())
    fields = dict(label="g", cap=1_000_000, period_seconds=DUR, start=START,
                  delegation_hash=HASH, delegate=AGENT, delegator=HUMAN,
                  expiry=None, permission_type="erc20-token-periodic",
                  measurable=True, decimals=6, start_source="grant.startTime")
    fields["token"] = USDC_ON_BASE          # the token CONTRACT address (a public constant, not a secret)
    fields.update(over)
    return replace(base, **fields)


def transfer(tx="0xaa", block=150, ts=None, value=1, frm=HUMAN, to=OTHER, token=USDC_ON_BASE):
    return {"token": token, "from": frm, "to": to, "value": value, "tx_hash": tx,
            "block": block, "log_index": 0,
            "block_ts": START + 10 if ts is None else ts}


def redemption(tx="0xaa", block=150, redeemer=AGENT, dhash=HASH,
               delegator=HUMAN, delegate=AGENT, log_index=1):
    return {"delegation_hash": dhash, "tx_hash": tx, "block": block,
            "log_index": log_index, "redeemer": redeemer, "delegator": delegator,
            "delegate": delegate, "block_ts": None}


def run(grants, reds, trans, window=WINDOW):
    return reconcile(grants, window, reds, trans,
                     block_ts={d["block"]: d["block_ts"] for d in trans + reds
                               if d.get("block_ts") is not None})


def entry(report, label="g"):
    return next(e for e in report["grants"] if e["label"] == label)


def test_spend_under_cap_is_ok():
    r = run([make_grant()], [redemption()], [transfer(value=250_000)])
    assert entry(r)["verdict"] == OK
    assert entry(r)["spent"] == 250_000 and entry(r)["remaining"] == 750_000
    assert r["exit_code"] == 0


def test_exactly_the_cap_is_near_limit_not_breach():
    r = run([make_grant()], [redemption()], [transfer(value=1_000_000)])
    assert entry(r)["spent"] == 1_000_000
    assert entry(r)["verdict"] == NEAR_LIMIT        # 100 % — loud, but not a breach
    assert r["exit_code"] == 10


def test_one_micro_unit_over_is_a_breach():
    r = run([make_grant()], [redemption()], [transfer(value=1_000_001)])
    assert entry(r)["verdict"] == BREACH
    assert r["exit_code"] == 20


def test_the_eighty_percent_boundary():
    just_under = run([make_grant()], [redemption()], [transfer(value=799_999)])
    assert entry(just_under)["verdict"] == OK
    exactly = run([make_grant()], [redemption()], [transfer(value=800_000)])
    assert entry(exactly)["verdict"] == NEAR_LIMIT


def test_two_redemptions_in_one_transaction_count_the_money_once():
    reds = [redemption(log_index=1), redemption(log_index=2)]
    r = run([make_grant()], reds, [transfer(value=400_000)])
    assert entry(r)["spent"] == 400_000
    assert len(entry(r)["redemptions"]) == 2


def test_shuffled_log_order_gives_byte_identical_receipts():
    grants = [make_grant()]
    reds = [redemption(tx="0xaa", block=150), redemption(tx="0xbb", block=160)]
    trans = [transfer(tx="0xaa", block=150, value=100), transfer(tx="0xbb", block=160,
                                                                 value=200)]
    forward = run(grants, reds, trans)
    backward = run(grants, list(reversed(reds)), list(reversed(trans)))
    assert canonical(forward) == canonical(backward)
    assert entry(forward)["spent"] == 300


def test_rollover_mid_window_only_the_current_period_is_judged():
    """A big spend in the last period must not eat this period's allowance."""
    grants = [make_grant()]
    reds = [redemption(tx="0xaa", block=150), redemption(tx="0xbb", block=160)]
    trans = [transfer(tx="0xaa", block=150, ts=START + DUR - 1, value=900_000),
             transfer(tx="0xbb", block=160, ts=START + DUR + 1, value=10)]
    window = Window(chain="base", chain_id=8453, from_block=100, to_block=200,
                    from_ts=START, to_ts=START + DUR + 100, head=200)
    report = run(grants, reds, trans, window=window)
    e = entry(report)
    assert e["period_index"] == 1
    assert e["spent"] == 10                      # only the new period
    assert e["out_of_scope_transfers"] == 1
    assert e["verdict"] == OK


def test_transfer_in_the_period_but_from_someone_else_is_ignored():
    r = run([make_grant()], [redemption()], [transfer(value=999_999, frm=OTHER)])
    assert entry(r)["spent"] == 0


def test_transfer_of_another_token_in_the_same_tx_is_ignored():
    r = run([make_grant()], [redemption()], [transfer(value=999_999, token="0x" + "44" * 20)])
    assert entry(r)["spent"] == 0


def test_money_outside_a_redeeming_transaction_is_ignored():
    """The human's own shopping is not the agent's spending."""
    r = run([make_grant()], [redemption(tx="0xaa")], [transfer(tx="0xbb", value=999_999)])
    assert entry(r)["spent"] == 0


def test_a_named_redeemer_is_consent_not_an_anomaly():
    r = run([make_grant(redeemers=(OTHER,))], [redemption(redeemer=OTHER)], [transfer()])
    e = entry(r)
    assert UNEXPECTED_REDEEMER not in e["flags"]
    assert e["verdict"] == OK
    assert any("consented" in x for x in e["reasons"])


def test_an_unnamed_redeemer_is_still_loud():
    unnamed = "0x" + "55" * 20
    r = run([make_grant(redeemers=(OTHER,))], [redemption(redeemer=unnamed)], [transfer()])
    assert entry(r)["verdict"] == UNEXPECTED_REDEEMER
    assert r["exit_code"] == 20


def test_unexpected_redeemer():
    r = run([make_grant()], [redemption(redeemer=OTHER)], [transfer(value=1)])
    assert entry(r)["verdict"] == UNEXPECTED_REDEEMER
    assert r["exit_code"] == 20


def test_expired_but_still_spending():
    r = run([make_grant(expiry=START + 100)], [redemption()],
            [transfer(value=1, ts=START + 500)])
    assert entry(r)["verdict"] == EXPIRED_BUT_SPENDING
    assert any("after expiry" in x for x in entry(r)["reasons"])


def test_unmatched_delegation_is_loud_but_not_blamed_on_a_grant():
    stranger = "0x" + "cd" * 32
    r = run([make_grant()], [redemption(dhash=stranger, tx="0xff")],
            [transfer(tx="0xff", value=5)])
    assert entry(r)["verdict"] == NO_DATA
    assert len(r["unmatched_delegations"]) == 1
    assert r["exit_code"] == 20


def test_a_shared_delegate_is_reported_not_judged():
    """One EOA delegates for hundreds of people on Base; that is not a breach."""
    stranger = "0x" + "cd" * 32
    r = run([make_grant()], [redemption(dhash=stranger, delegator=OTHER, delegate=AGENT)], [])
    assert r["unmatched_delegations"] == []
    assert r["shared_delegate_redemptions"]["count"] == 1
    assert r["shared_delegate_redemptions"]["delegates"] == [AGENT]
    assert r["exit_code"] == 0


def test_a_passing_stranger_is_not_our_business():
    r = run([make_grant()], [redemption(dhash="0x" + "cd" * 32, delegator=OTHER,
                                        delegate=OTHER)], [])
    assert r["unmatched_delegations"] == []
    assert r["exit_code"] == 0


def test_nothing_seen_is_no_data_and_quiet():
    r = run([make_grant()], [], [])
    assert entry(r)["verdict"] == NO_DATA
    assert r["exit_code"] == 0


def test_unmeasurable_grant_cannot_be_configured_into_silence():
    """A native-token grant is watched but genuinely unmeasurable — say both."""
    native = parse_grant(grant_record(permission={
        "type": "native-token-periodic",
        "data": {"periodAmount": "1000000000000000", "periodDuration": 86400}}))
    native = replace(native, label="native", delegation_hash=HASH)
    r = run([native], [redemption()], [])
    e = entry(r, "native")
    assert e["verdict"] == NO_DATA and e["spent"] is None
    assert e["reasons"]                         # says why, always
    assert any("native" in b for b in r["blind_spots"])


def test_drill_fixture_reconciles_to_the_chain_numbers():
    """Real Base data, offline: 3 redemptions, 3 transfers, 0.3 of 20 3URO."""
    grants = drill_grants()
    trans = drill_transfers()
    reds = redemptions()
    report = run(grants, reds, trans, window=drill_window())
    e = entry(report, "drill-3URO-periodic")
    assert e["spent"] == 300_000_000_000_000_000
    assert e["cap"] == 20 * 10 ** 18
    assert e["utilisation_ppm"] == 15_000          # 1.5 %
    assert e["verdict"] == OK
    assert report["exit_code"] == 0
