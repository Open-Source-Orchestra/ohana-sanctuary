#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Turn a REAL observed Base delegation into ERC-7715 grant records.

DRILL — synthetic grants, real chain data.

We have no live grant of our own (nobody has granted us an execution permission),
so the drill borrows a stranger's *public* delegation: the exact `context` bytes
the DelegationManager emitted in a real redemption, rebuilt as an ERC-7715 record.
Nothing is signed, nothing is sent, no key exists here — the delegation already
exists on Base and we are only allowed to look at it.

Three records are written, and the difference between them matters:

  grants-drill.json         faithful: every field taken from chain. This is the
                            drill's finding. It should read OK if the agent
                            behaved, and that is a real statement about a real
                            delegation.
  grants-drill-tight.json   SELF-TEST ONLY: the same real chain data judged
                            against a cap we invented (0.25 token instead of 20).
                            It exists to prove the BREACH path fires on real
                            numbers. It is NOT a finding about the stranger.
  grants-drill-odd.json     A second REAL delegation — one that was redeemed by
                            a contract, not by its own delegate — restated
                            faithfully. It proves the UNEXPECTED_REDEEMER rule
                            fires on real chain data. Whether that particular
                            redemption is a risk or just a bundler doing its job
                            is a question for a human; the monitor only says
                            "this is not the delegate, look".
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from monitor.abi import DELEGATION_MANAGER, decode_redeemed_log
from monitor.grants import PERIOD_ENFORCER

HERE = os.path.dirname(os.path.abspath(__file__))
FIX = os.path.join(HERE, "fixtures")
DRILL_TAG = "DRILL — synthetic grant, real chain data"


def main() -> int:
    fixtures = json.load(open(os.path.join(FIX, "redeemed_logs.json"), encoding="utf-8"))
    meta = json.load(open(os.path.join(FIX, "drill_token_meta.json"), encoding="utf-8"))
    recs = [decode_redeemed_log(lg) for lg in fixtures["logs"]]
    periodic = [r for r in recs if any(c["enforcer"].lower() == PERIOD_ENFORCER
                                       for c in r["caveats"])]
    if not periodic:
        print("no ERC20PeriodTransferEnforcer redemption in the fixtures", file=sys.stderr)
        return 1
    r = periodic[0]
    terms = next(c["terms"] for c in r["caveats"] if c["enforcer"].lower() == PERIOD_ENFORCER)
    raw = bytes.fromhex(terms[2:])
    token = "0x" + raw[0:20].hex()
    period_amount = int.from_bytes(raw[20:52], "big")
    period_duration = int.from_bytes(raw[52:84], "big")
    start_date = int.from_bytes(raw[84:116], "big")

    base = {
        "chainId": fixtures["chain_id"],
        "from": r["delegator"],
        "to": r["delegate"],
        "delegationManager": DELEGATION_MANAGER,
        "context": r["payload"],
        "permission": {
            "type": "erc20-token-periodic",
            "isAdjustmentAllowed": False,
            "data": {
                "tokenAddress": token,
                "periodAmount": str(period_amount),
                "periodDuration": period_duration,
                "startTime": start_date,
                "justification": (
                    f"{DRILL_TAG}. Restated from the delegation redeemed at block "
                    f"{r['block']} (tx {r['tx_hash']}). The human who signed it did "
                    "not sign this file; the chain did."),
            },
        },
        "decimals": meta.get("decimals"),
        "symbol": meta.get("symbol"),
        "label": "drill-3URO-periodic",
    }
    plain = dict(base)

    tight = json.loads(json.dumps(base))
    tight["label"] = "drill-tight-cap"
    tight["permission"]["data"]["periodAmount"] = str(period_amount * 5 // 400)  # 0.25 token
    tight["permission"]["data"]["justification"] = (
        "SELF-TEST, NOT A FINDING: cap deliberately set to 0.25 token (1/80th of the "
        "real 20) to prove BREACH fires on real transfers.")

    # second real delegation: redeemed by a contract, not by its own delegate
    odd_rec = next((x for x in recs if x["redeemer"].lower() != x["delegate"].lower()), None)
    odd = None
    if odd_rec is not None:
        odd = {
            "chainId": fixtures["chain_id"],
            "from": odd_rec["delegator"],
            "to": odd_rec["delegate"],
            "delegationManager": DELEGATION_MANAGER,
            "context": odd_rec["payload"],
            "label": "drill-call-scope",
            "permission": {
                "type": "unmapped-call-permission",
                "isAdjustmentAllowed": False,
                "data": {
                    "justification": (
                        f"{DRILL_TAG}. This delegation's caveats bound calldata, "
                        f"targets, methods, value and ERC-20 balance changes rather "
                        f"than a periodic allowance, so this monitor cannot put a "
                        f"number on it and says so. Real chain fact: it was redeemed "
                        f"by {odd_rec['redeemer']}, not by its delegate "
                        f"{odd_rec['delegate']} (block {odd_rec['block']})."),
                },
            },
            "decimals": None,
            "symbol": None,
        }

    records = [("grants-drill.json", plain), ("grants-drill-tight.json", tight)]
    if odd is not None:
        records.append(("grants-drill-odd.json", odd))
    for name, rec in records:
        doc = {"network": fixtures["chain"],
               "note": DRILL_TAG,
               "grants": [rec]}
        with open(os.path.join(FIX, name), "w", encoding="utf-8") as fh:
            json.dump(doc, fh, indent=2, sort_keys=True)
            fh.write("\n")
        print(f"wrote fixtures/{name}")
    print(f"delegation {r['delegation_hash']}")
    print(f"cap {period_amount} {meta.get('symbol')} per {period_duration} s, "
          f"start {start_date}, delegate {r['delegate']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
