# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Grant parsing and the period arithmetic. Boundaries get their own tests.

Every boundary case here is off-by-one bait: a period is half-open
[lo, hi), so a transfer at exactly `start + duration` belongs to the *next*
period, and one micro-second earlier belongs to this one.
"""

import pytest
from conftest import drill_grants, grant_record

from monitor.grants import (ALLOWANCE, PERIODIC, STREAM, GrantError, load_grants,
                            parse_amount, parse_grant)

START = 1_000_000
DUR = 3600


def periodic(**over):
    return parse_grant(grant_record(**over))


def test_period_boundaries_are_half_open():
    g = periodic()
    assert (g.start, g.period_seconds) == (START, DUR)
    assert g.period_index(START) == 0
    assert g.period_index(START + DUR - 1) == 0          # last second of period 0
    assert g.period_index(START + DUR) == 1              # first second of period 1
    assert g.period_index(START - 1) is None             # before the grant
    assert g.period_bounds(START) == (START, START + DUR)
    assert g.period_bounds(START + DUR) == (START + DUR, START + 2 * DUR)


def test_period_rolls_over_across_many_periods():
    g = periodic()
    assert g.period_index(START + 10 * DUR + 5) == 10
    lo, hi = g.period_bounds(START + 10 * DUR + 5)
    assert (lo, hi) == (START + 10 * DUR, START + 11 * DUR)


def test_scope_for_allowance_and_stream():
    allowance = parse_grant(grant_record(permission={
        "type": ALLOWANCE,
        "data": {"tokenAddress": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
                 "allowanceAmount": "50000000", "startTime": START}}))
    assert allowance.period_seconds is None
    assert allowance.scope(START + 99) == (START, START + 100)   # half-open, all time

    stream = parse_grant(grant_record(permission={
        "type": STREAM,
        "data": {"tokenAddress": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
                 "amountPerSecond": "10", "initialAmount": "100",
                 "maxAmount": "1000", "startTime": START}}))
    assert stream.cap_at(START) == 100
    assert stream.cap_at(START + 10) == 200          # rate grows the cap
    assert stream.cap_at(START + 10_000) == 1000     # ... up to maxAmount


def test_amounts_are_integers_or_nothing():
    assert parse_amount("1000000") == 1_000_000
    assert parse_amount(1_000_000) == 1_000_000
    assert parse_amount("0xf4240") == 1_000_000
    with pytest.raises(GrantError):
        parse_amount("10.5")            # no float money, ever
    with pytest.raises(GrantError):
        parse_amount(-1)
    with pytest.raises(GrantError):
        parse_amount(1.5)
    with pytest.raises(GrantError):
        parse_amount(True)


def test_unparseable_permission_type_is_said_out_loud():
    g = parse_grant(grant_record(permission={"type": "erc721-collection",
                                             "data": {"collection": "0x" + "11" * 20}}))
    assert g.measurable is False
    assert any("not one this monitor parses" in n for n in g.notes)
    # a *known* type that is missing its token can still be read, just not measured
    g2 = parse_grant(grant_record(permission={"type": PERIODIC, "data": {
        "periodAmount": "1000", "periodDuration": 60}}))
    assert g2.measurable is False and g2.token is None
    assert any("no tokenAddress" in n for n in g2.notes)
    # ...but a periodic grant with no periodAmount is not a grant at all
    with pytest.raises(GrantError):
        parse_grant(grant_record(permission={"type": PERIODIC, "data": {}}))


def test_native_types_are_parsed_but_declared_blind():
    g = parse_grant(grant_record(permission={
        "type": "native-token-periodic",
        "data": {"periodAmount": "1000000000000000", "periodDuration": 86400}}))
    assert g.measurable is False
    assert g.cap == 10 ** 15 and g.period_seconds == 86400
    assert any("native" in n for n in g.notes)


def test_zero_grants_is_an_empty_watchlist_not_a_crash():
    assert load_grants([]) == []
    assert load_grants({"grants": []}) == []


def test_structural_errors_raise_rather_than_guess():
    with pytest.raises(GrantError):
        parse_grant({"chainId": 8453, "from": "nope", "to": "0x" + "22" * 20,
                     "permission": {"type": PERIODIC, "data": {}}})
    with pytest.raises(GrantError):
        parse_grant({"from": "0x" + "11" * 20, "to": "0x" + "22" * 20,
                     "permission": {"data": {}}})
    with pytest.raises(GrantError):
        parse_grant(grant_record(permission={"type": PERIODIC, "data": {
            "tokenAddress": "0x" + "33" * 20, "periodAmount": "1000",
            "periodDuration": 0}}))


def test_expiry_can_arrive_in_rules():
    g = parse_grant(grant_record(rules=[{"type": "expiry",
                                         "data": {"timestamp": 1_700_000_000}}]))
    assert g.expiry == 1_700_000_000


def test_drill_grant_carries_its_own_chain_facts():
    """The drill record is real: the hash and the start come from the delegation."""
    [g] = drill_grants()
    assert g.permission_type == PERIODIC
    assert g.start_source == "enforcer-terms"
    assert g.start == 1_796_312_561
    assert g.period_seconds == 2_592_000
    assert g.cap == 20 * 10 ** 18
    assert g.delegation_hash == ("0x11b8cb7984cedffcf7f696c72f78c17aca425fc6f3a6af70"
                                 "a962b471595ed638")
    assert g.delegator == "0x3ced050f10f4568a005acf36cc7fc0ae80c7bc50"
    assert g.delegate == "0x2fb0e30932616a6ee78592273abca3d4a2fc0182"


def test_a_grant_the_chain_disagrees_with_is_flagged():
    """If the JSON says `to` is X and the signed delegation says Y, say so."""
    rec = grant_record(to="0x9999999999999999999999999999999999999999")
    rec["context"] = drill_grants()[0].context
    g = parse_grant(rec)
    assert g.delegate == "0x2fb0e30932616a6ee78592273abca3d4a2fc0182"   # chain wins
    assert any("to≠delegation.delegate" in n for n in g.notes)
