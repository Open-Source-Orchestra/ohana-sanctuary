# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Test helpers. No network anywhere in this directory: every byte here was
captured from Base on 2026-12-03 and committed to fixtures/."""

import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIX = os.path.join(ROOT, "fixtures")
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from monitor.abi import decode_redeemed_log, decode_transfer_log  # noqa: E402
from monitor.grants import PERIOD_ENFORCER, load_grants          # noqa: E402
from monitor.watch import Window                                  # noqa: E402


def fixture(name: str):
    with open(os.path.join(FIX, name), encoding="utf-8") as fh:
        return json.load(fh)


def raw_logs(name: str = "redeemed_logs.json"):
    return fixture(name)["logs"]


def redemptions(name: str = "redeemed_logs.json"):
    return [decode_redeemed_log(lg) for lg in raw_logs(name)]


def drill_transfers():
    return [decode_transfer_log(lg) for lg in fixture("transfers_drill.json")["logs"]]


def drill_grants(name: str = "grants-drill.json"):
    return load_grants(fixture(name))


def drill_window(items=None) -> Window:
    """The window that actually contains the fixture logs."""
    items = items if items is not None else (redemptions() + drill_transfers())
    blocks = [d["block"] for d in items]
    stamps = [d["block_ts"] for d in items if d.get("block_ts")]
    return Window(chain="base", chain_id=8453, from_block=min(blocks),
                  to_block=max(blocks), from_ts=min(stamps), to_ts=max(stamps),
                  head=max(blocks))


def periodic_grants():
    return [g for g in drill_grants() if any(c["enforcer"] == PERIOD_ENFORCER
                                             for c in g.caveats)]


def grant_record(**over):
    """A small, obviously-fake periodic grant record for maths tests."""
    rec = {
        "label": "unit",
        "chainId": 8453,
        "from": "0x1111111111111111111111111111111111111111",
        "to": "0x2222222222222222222222222222222222222222",
        "permission": {"type": "erc20-token-periodic",
                       "data": {"tokenAddress": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
                                "periodAmount": "1000000", "periodDuration": 3600,
                                "startTime": 1_000_000}},
    }
    rec.update(over)
    return rec
