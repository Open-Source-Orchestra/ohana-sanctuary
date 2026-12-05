#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""DEV ONLY — capture real Base fixtures. Needs network; the tests do not.

Run this once on a machine with internet, commit the JSON, then never again
unless you want fresh data:

    python3 capture_fixtures.py            # writes fixtures/*.json + proof/oracle.json

What it grabs, all from the live chain, all read-only:
  * RedeemedDelegation logs on Base's DelegationManager (a curated 8: the three
    ERC20PeriodTransferEnforcer redemptions used by the drill, two USDC
    allowance redemptions, and three with unusual caveat counts);
  * the ERC-20 Transfer logs those transactions made;
  * the DelegationManager's own getDelegationHash() answer for each log — the
    oracle our stdlib hash is tested against;
  * the ERC20PeriodTransferEnforcer's own accounting for the drill delegation.
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from monitor.abi import (DELEGATION_MANAGER, REDEEMED_DELEGATION_TOPIC, TRANSFER_TOPIC,
                         decode_redeemed_log, get_delegation_hash_calldata,
                         unhex, uint_word)
from monitor.chain import Chain
from monitor.keccak import selector

HERE = os.path.dirname(os.path.abspath(__file__))
FIX = os.path.join(HERE, "fixtures")
PROOF = os.path.join(HERE, "proof")

PERIOD_ENFORCER = "0x474e3ae7e169e940607cc624da8a15eb120139ab"
FROM_BLOCK, TO_BLOCK = 65_603_521, 65_633_521      # the drill window (fixed, reproducible)
DRILL_DELEGATOR = "0x3ced050f10f4568a005acf36cc7fc0ae80c7bc50"
DRILL_TOKEN_CONTRACT = "0x45589d40f193a175b60d7ae40835a5046f2a9bf0"


def get(rpc, method, params):
    return rpc.call(method, params)


def main() -> int:
    os.makedirs(FIX, exist_ok=True)
    os.makedirs(PROOF, exist_ok=True)
    chain = Chain("base")
    head = chain.block_number()
    print(f"head {head:,}  window {FROM_BLOCK:,}..{TO_BLOCK:,}")

    logs = chain.get_logs(DELEGATION_MANAGER, [REDEEMED_DELEGATION_TOPIC],
                          FROM_BLOCK, TO_BLOCK)
    print(f"{len(logs)} RedeemedDelegation logs in window")
    decoded = [decode_redeemed_log(log) for log in logs]

    XAMT = "0xf100b0819427117ecf76ed94b358b1a5b5c6d2fc"
    chosen, drill = {}, []
    for log, rec in zip(logs, decoded):
        if any(c["enforcer"].lower() == PERIOD_ENFORCER for c in rec["caveats"]):
            drill.append(log)
            chosen[(log["transactionHash"], log["logIndex"])] = log
    others = 0
    for log, rec in zip(logs, decoded):          # never drop a drill (periodic) log
        key = (log["transactionHash"], log["logIndex"])
        if key in chosen or others >= 7:
            continue
        enf = {c["enforcer"].lower() for c in rec["caveats"]}
        if XAMT in enf or len(rec["caveats"]) >= 6:
            chosen[key] = log
            others += 1
    fixture_logs = [chosen[k] for k in sorted(
        chosen, key=lambda k: (int(chosen[k]["blockNumber"], 16), int(chosen[k]["logIndex"], 16)))]
    print(f"keeping {len(fixture_logs)} logs ({len(drill)} periodic, drill) for fixtures")

    # oracle: the manager's own hash for each fixture log
    oracle = {}
    for log in fixture_logs:
        rec = decode_redeemed_log(log)
        live = chain.eth_call(DELEGATION_MANAGER, get_delegation_hash_calldata(rec))
        oracle[rec["tx_hash"] + ":" + str(rec["log_index"])] = live.lower()
    with open(os.path.join(FIX, "redeemed_logs.json"), "w", encoding="utf-8") as fh:
        json.dump({"chain": "base", "chain_id": 8453,
                   "delegation_manager": DELEGATION_MANAGER,
                   "from_block": FROM_BLOCK, "to_block": TO_BLOCK,
                   "captured_head": head,
                   "logs": fixture_logs}, fh, indent=1, sort_keys=True)
    with open(os.path.join(FIX, "chain_hashes.json"), "w", encoding="utf-8") as fh:
        json.dump(oracle, fh, indent=1, sort_keys=True)
    print(f"oracle: {len(oracle)} live hashes captured")

    # transfers of the drill token out of the drill delegator
    topic_from = "0x" + "00" * 12 + DRILL_DELEGATOR[2:]
    tlogs = chain.get_logs(DRILL_TOKEN_CONTRACT, [TRANSFER_TOPIC, topic_from], FROM_BLOCK, TO_BLOCK)
    with open(os.path.join(FIX, "transfers_drill.json"), "w", encoding="utf-8") as fh:
        json.dump({"chain": "base", "token": DRILL_TOKEN_CONTRACT, "delegator": DRILL_DELEGATOR,
                   "from_block": FROM_BLOCK, "to_block": TO_BLOCK,
                   "logs": tlogs}, fh, indent=1, sort_keys=True)
    print(f"{len(tlogs)} Transfer logs for the drill token/delegator")

    # the enforcer's own accounting: what does IT think was spent this period?
    drill_rec = [decode_redeemed_log(lg) for lg in drill]
    if drill_rec:
        rec = drill_rec[0]
        sel_periodic = selector("periodicAllowances(address,bytes32)")
        # the deployed signature is (bytes32,address,bytes) — three args, terms included
        sel_avail = selector("getAvailableAmount(bytes32,address,bytes)")
        args = DELEGATION_MANAGER[2:].rjust(64, "0")
        h = rec["delegation_hash"][2:]
        raw = chain.eth_call(PERIOD_ENFORCER, sel_periodic + args + h)
        words = [raw[2 + i * 64: 2 + (i + 1) * 64] for i in range((len(raw) - 2) // 64)]
        terms = unhex(next(c["terms"] for c in rec["caveats"]
                           if c["enforcer"].lower() == PERIOD_ENFORCER))
        tp = terms + b"\x00" * ((32 - len(terms) % 32) % 32)
        avail_data = (sel_avail + h + args + uint_word(0x60).hex()
                      + uint_word(len(terms)).hex() + tp.hex())
        avail = chain.eth_call(PERIOD_ENFORCER, avail_data)
        oracle2 = {
            "captured_at": chain.block_number(),
            "delegation_hash": rec["delegation_hash"],
            "enforcer": PERIOD_ENFORCER,
            "periodicAllowances_raw": raw,
            "periodicAllowances_words": {
                "periodAmount": int(words[0], 16) if len(words) > 0 else None,
                "periodDuration": int(words[1], 16) if len(words) > 1 else None,
                "startDate": int(words[2], 16) if len(words) > 2 else None,
                "lastTransferPeriod": int(words[3], 16) if len(words) > 3 else None,
                # the enforcer counts periods from 1; this monitor counts from 0
                "lastTransferPeriod_0based": (int(words[3], 16) - 1) if len(words) > 3 else None,
                "transferredInCurrentPeriod": int(words[4], 16) if len(words) > 4 else None,
            },
            "getAvailableAmount_raw": avail,
            "getAvailableAmount": {
                "available": int(avail[2:66], 16),
                "isNewPeriod": int(avail[66:130], 16) == 1,
                "currentPeriod": int(avail[130:194], 16),
            },
            "note": "This is the enforcer's own ledger. Ours is built independently, "
                    "from event logs, and must agree with it (see proof/DRILL.md).",
        }
        with open(os.path.join(PROOF, "enforcer-crosscheck.json"), "w", encoding="utf-8") as fh:
            json.dump(oracle2, fh, indent=1, sort_keys=True)
        print("enforcer accounting:", oracle2["periodicAllowances_words"])

    # token metadata (display only)
    meta = {}
    for name, sig in (("decimals", "decimals()"), ("symbol", "symbol()")):
        try:
            raw = chain.eth_call(DRILL_TOKEN_CONTRACT, selector(sig))
            meta[name] = int(raw[:66], 16) if name == "decimals" else bytes.fromhex(
                raw[130:130 + int(raw[66:130], 16) * 2]).decode()
        except Exception as exc:                       # noqa: BLE001 - metadata is a nicety
            meta[name] = f"unavailable ({exc})"
    print("drill token metadata:", meta)
    with open(os.path.join(FIX, "drill_token_meta.json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh, indent=1, sort_keys=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
