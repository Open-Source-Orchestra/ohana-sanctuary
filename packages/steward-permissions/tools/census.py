#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""DEV ONLY — what real ERC-7710 traffic on Base actually looks like.

This is not the monitor. It is the evidence behind the monitor's blind spots:
it walks every redemption in the drill window and asks, of each one, "could a
Transfer-log monitor have seen money move here?" The answer is a number, and it
is in proof/chain-census.json.

    python3 census.py [--from-block N --to-block N]
"""

import argparse
import collections
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from monitor.abi import (DELEGATION_MANAGER, REDEEMED_DELEGATION_TOPIC, TRANSFER_TOPIC,
                         decode_redeemed_log)
from monitor.chain import Chain
from monitor.grants import ENFORCER_NAMES

HERE = os.path.dirname(os.path.abspath(__file__))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--from-block", type=int, default=65_603_521)
    ap.add_argument("--to-block", type=int, default=65_633_521)
    ap.add_argument("--out", default=os.path.join(HERE, "proof", "chain-census.json"))
    args = ap.parse_args()

    chain = Chain("base")
    logs = chain.get_logs(DELEGATION_MANAGER, [REDEEMED_DELEGATION_TOPIC],
                          args.from_block, args.to_block)
    recs = [decode_redeemed_log(lg) for lg in logs]
    enforcers = collections.Counter()
    caveat_counts = collections.Counter()
    for r in recs:
        for c in r["caveats"]:
            enforcers[ENFORCER_NAMES.get(c["enforcer"].lower(), c["enforcer"])] += 1
        caveat_counts[len(r["caveats"])] += 1

    per_tx = {}
    for r in recs:
        per_tx.setdefault(r["tx_hash"], r)
    observable, with_transfer, tokens = 0, 0, collections.Counter()
    for tx, rec in per_tx.items():
        got = chain.call("eth_getTransactionReceipt", [tx])
        moved = []
        for log in got["logs"]:
            topics = [t.lower() for t in log["topics"]]
            if not topics or topics[0] != TRANSFER_TOPIC:
                continue
            frm = "0x" + topics[1][-40:]
            to = "0x" + topics[2][-40:]
            value = int(topics[3], 16) if len(topics) > 3 else int(log["data"], 16)
            if frm == rec["delegator"].lower():
                moved.append({"token": log["address"].lower(), "to": to, "value": value})
                tokens[log["address"].lower()] += 1
        with_transfer += bool(moved)
        observable += 1

    # is the redeemer a contract (bundler/relayer) or a plain EOA? An EOA that is
    # not the delegate is the interesting case; a bundler is ordinary plumbing.
    redeemer_code = {}
    for addr in {r["redeemer"] for r in recs}:
        redeemer_code[addr.lower()] = chain.call("eth_getCode", [addr, "latest"]) not in ("0x", "0x0")
    odd = [r for r in recs if r["delegate"].lower() != r["redeemer"].lower()]
    odd_eoa = [r for r in odd if not redeemer_code.get(r["redeemer"].lower(), True)]

    census = {
        "chain": "base", "chain_id": 8453,
        "delegation_manager": DELEGATION_MANAGER,
        "from_block": args.from_block, "to_block": args.to_block,
        "redemptions": len(recs),
        "distinct_transactions": len(per_tx),
        "distinct_delegators": len({r["delegator"] for r in recs}),
        "distinct_delegates": len({r["delegate"] for r in recs}),
        "distinct_redeemers": len({r["redeemer"] for r in recs}),
        "delegate_equals_redeemer": sum(
            1 for r in recs if r["delegate"].lower() == r["redeemer"].lower()),
        "caveat_counts": {str(k): v for k, v in sorted(caveat_counts.items())},
        "enforcer_usage": dict(enforcers.most_common()),
        "transactions_with_a_transfer_from_the_delegator": with_transfer,
        "transactions_where_money_is_invisible_to_a_log_monitor": len(per_tx) - with_transfer,
        "top_tokens_moved": dict(tokens.most_common(8)),
        "redeemer_is_a_contract": {a: v for a, v in sorted(redeemer_code.items())},
        "redeemer_ne_delegate": {
            "total": len(odd),
            "redeemer_was_a_contract": len(odd) - len(odd_eoa),
            "redeemer_was_an_eoa": len(odd_eoa),
            "note": "redeemer=an EOA which is not the delegate is the case worth a human "
                    "look; a redeemer that is a contract is usually a bundler doing its job.",
        },
        "note": ("Counted from the chain, not from documentation. `transactions_where_"
                 "money_is_invisible...` are redemptions whose value moved as native ETH, "
                 "as an internal call, or not at all (a call-only permission)."),
    }
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(census, fh, indent=2, sort_keys=True)
        fh.write("\n")
    print(json.dumps({k: v for k, v in census.items() if k != "enforcer_usage"}, indent=2))
    print("enforcers:", json.dumps(census["enforcer_usage"], indent=2))
    print(f"\nwrote {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
