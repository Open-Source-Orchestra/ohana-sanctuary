# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""End-to-end through the real CLI, with the network replaced by fixtures.

`monitor.cli.Chain` is patched for the happy paths. The failure path does not
patch anything: it points a real Chain at a dead port and insists the monitor
says 30 out loud rather than 0 quietly.
"""

import json

import conftest
import pytest

import monitor.cli as cli
from monitor.chain import MonitorError

FIXTURES = conftest.FIX
ALL_LOGS = conftest.raw_logs() + conftest.fixture("transfers_drill.json")["logs"]
KNOWN_TS = {int(lg["blockNumber"], 16): int(lg["blockTimestamp"], 16) for lg in ALL_LOGS}
TOP = max(KNOWN_TS)
TOP_TS = KNOWN_TS[TOP]


class FakeChain:
    """Serves the committed fixtures; no sockets involved."""

    def __init__(self, name="base", rpcs=None, max_span=5_000, **_):
        self.name = name
        self.chain_id = 8453
        self.endpoints_used = ["fixture://local"]
        self.calls = 0

    def block_number(self):
        return TOP

    def block_timestamp(self, block):
        if block in KNOWN_TS:
            return KNOWN_TS[block]
        return TOP_TS + 12 * (block - TOP)          # Base's ~2 s blocks, near enough

    def get_logs(self, address, topics, from_block, to_block):
        want = [t.lower() if isinstance(t, str) else None for t in topics]
        out = []
        for log in ALL_LOGS:
            if log["address"].lower() != address.lower():
                continue
            if not (from_block <= int(log["blockNumber"], 16) <= to_block):
                continue
            got = [t.lower() for t in log["topics"]]
            if any(w is not None and (len(got) <= i or got[i] != w)
                   for i, w in enumerate(want)):
                continue
            out.append(log)
        self.calls += 1
        return out

    def eth_call(self, to, data, block="latest"):
        raise MonitorError("eth_call not needed in these tests")


class DeadChain(FakeChain):
    def get_logs(self, *a, **k):
        raise MonitorError("every endpoint refused the connection")


def _check(monkeypatch, tmp_path, grants="grants-drill.json", chain=FakeChain, extra=()):
    monkeypatch.setattr(cli, "Chain", chain)
    out = tmp_path / "receipt.json"
    code = cli.main(["check", "--grants", f"{FIXTURES}/{grants}", "--chain", "base",
                     "--blocks", "40000", "--json", str(out), *extra])
    doc = json.loads(out.read_text()) if out.exists() else None
    return code, doc


def test_faithful_drill_reads_ok(monkeypatch, tmp_path):
    code, doc = _check(monkeypatch, tmp_path)
    assert code == 0
    receipt = doc["receipt"]
    assert receipt["grants"][0]["spent"] == 300_000_000_000_000_000
    assert receipt["grants"][0]["verdict"] == "OK"


def test_tight_cap_breaches(monkeypatch, tmp_path):
    code, doc = _check(monkeypatch, tmp_path, grants="grants-drill-tight.json")
    assert code == 20
    assert doc["receipt"]["counts"]["BREACH"] == 1
    assert doc["receipt"]["grants"][0]["verdict"] == "BREACH"


def test_a_consented_redeemer_is_not_an_alarm(monkeypatch, tmp_path):
    """Real Base delegation, redeemed by 0xb42f… — which the human had named as a
    redeemer in a caveat. Firing on that was our first implementation's mistake."""
    code, doc = _check(monkeypatch, tmp_path, grants="grants-drill-odd.json")
    grant = doc["receipt"]["grants"][0]
    assert "UNEXPECTED_REDEEMER" not in grant["flags"]
    assert len(grant["consented_redeemers"]) == 3
    assert grant["verdict"] == "NO_DATA" and grant["spent"] is None   # unmeasurable, said so
    # and 30, not 0: nothing on this watchlist can be measured, so the run is a
    # failed run and says so out loud instead of reporting a calm zero.
    assert code == 30
    assert doc["receipt"]["nothing_measurable"] is True
    # (against the live chain the same grant also surfaces the two other
    #  delegations from that human, which is a finding — see proof/drill-odd.json)


def test_receipt_hash_survives_a_round_trip(monkeypatch, tmp_path):
    from monitor.report import verify_document
    code, doc = _check(monkeypatch, tmp_path)
    ok, got = verify_document(doc)
    assert ok and got == doc["receipt_sha256"]
    tampered = json.loads(json.dumps(doc))
    tampered["receipt"]["grants"][0]["spent"] += 1
    assert verify_document(tampered)[0] is False


def test_the_same_inputs_give_the_same_receipt_bytes(monkeypatch, tmp_path):
    _, first = _check(monkeypatch, tmp_path)
    _, second = _check(monkeypatch, tmp_path)
    assert first["receipt_sha256"] == second["receipt_sha256"]


def test_rpc_failure_exits_30_and_never_0(monkeypatch, tmp_path):
    code, _ = _check(monkeypatch, tmp_path, chain=DeadChain)
    assert code == 30


def test_a_dead_endpoint_is_reported_by_the_real_client(tmp_path):
    """No patch: a real Chain against 127.0.0.1:1 must fail, not pass quietly."""
    from monitor.chain import Chain
    chain = Chain("base", rpcs=["http://127.0.0.1:1"], retries=1, pause=0.0)
    with pytest.raises(MonitorError):
        chain.call("eth_blockNumber")


def test_no_grants_for_this_chain_is_an_error_not_a_pass(monkeypatch, tmp_path):
    monkeypatch.setattr(cli, "Chain", FakeChain)
    empty = tmp_path / "empty.json"
    empty.write_text('{"grants": []}')
    assert cli.main(["check", "--grants", str(empty), "--chain", "base"]) == 30


def test_broken_grants_file_is_an_error(tmp_path):
    bad = tmp_path / "bad.json"
    bad.write_text("{not json")
    assert cli.main(["check", "--grants", str(bad)]) == 30
    missing = tmp_path / "nope.json"
    assert cli.main(["check", "--grants", str(missing)]) == 30


def test_refuses_an_oversized_scan_instead_of_truncating():
    assert cli.main(["check", "--grants", f"{FIXTURES}/grants-drill.json",
                     "--blocks", "40000", "--max-blocks", "1000"]) == 30


def test_explain_prints_the_reasoning(monkeypatch, tmp_path, capsys):
    _check(monkeypatch, tmp_path, extra=("--explain",))
    out = capsys.readouterr().out
    assert "delegation hash" in out and "period" in out and "money moved" in out


def test_the_committed_proof_receipts_still_verify():
    """The artefacts in proof/ must keep checking out without any network."""
    import glob
    import os
    from monitor.report import verify_document

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    receipts = sorted(glob.glob(os.path.join(root, "proof", "drill*.json")))
    assert receipts, "no proof receipts found"
    for path in receipts:
        with open(path, encoding="utf-8") as fh:
            doc = json.load(fh)
        ok, got = verify_document(doc)
        assert ok, f"{os.path.basename(path)} does not verify ({got})"
