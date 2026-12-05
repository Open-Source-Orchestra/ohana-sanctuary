# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""python3 -m monitor — check, decode, verify.

Exit codes are the whole point of a monitor:
    0   everything we could measure is under its cap
    10  something is at or over 80 % of its cap (NEAR_LIMIT)
    20  something is wrong: BREACH / EXPIRED_BUT_SPENDING / UNEXPECTED_REDEEMER /
        UNMATCHED_DELEGATION
    30  the monitor could not do its job. Never silently a pass.
"""

import argparse
import hashlib
import json
import os
import sys

from . import __version__
from .abi import (DELEGATION_MANAGER, REDEEMED_DELEGATION_TOPIC, decode_redeemed_log,
                  decode_transfer_log, get_delegation_hash_calldata)
from .chain import CHAINS, Chain, MonitorError
from .grants import GrantError, load_grants
from .notify import NotifyError, send
from .reconcile import reconcile
from .report import build_document, canonical, dumps, format_table, one_line, utc_iso, verify_document
from .watch import DEFAULT_MAX_BLOCKS, MAX_BLOCKS_HARD_CAP, collect, resolve_window

def _die(message: str, code: int = 30) -> int:
    print(f"monitor: {message}", file=sys.stderr)
    return code


def _grants_sha(path: str) -> str:
    try:
        with open(path, "rb") as fh:
            return hashlib.sha256(fh.read()).hexdigest()
    except OSError:
        return "unavailable"


def cmd_check(args) -> int:
    try:
        with open(args.grants, "r", encoding="utf-8") as fh:
            document = json.load(fh)
    except (OSError, ValueError) as exc:
        return _die(f"cannot read grants file {args.grants!r}: {exc}")
    try:
        grants = load_grants(document)
    except GrantError as exc:
        return _die(f"grant rejected: {exc}")

    if args.chain:
        chain_name = args.chain
    else:                       # pick the chain most of the grants live on
        groups = {}
        for g in grants:
            groups.setdefault(g.chain_id, []).append(g)
        chain_name = "base"
        if groups:
            widest = max(groups, key=lambda cid: len(groups[cid]))
            for name, spec in CHAINS.items():
                if spec["chain_id"] == widest:
                    chain_name = name
                    break
            else:
                return _die(f"no built-in RPC list for chain id {widest} "
                            "(pass --chain and --rpc)")
    try:
        chain = Chain(chain_name, rpcs=args.rpc, max_span=args.max_span)
    except MonitorError as exc:
        return _die(str(exc))

    skipped = [g for g in grants if g.chain_id != chain.chain_id]
    watched = [g for g in grants if g.chain_id == chain.chain_id]
    if not watched:
        return _die(f"no grants for chain {chain_name} (chain id {chain.chain_id}); "
                    f"grants on: {sorted({g.chain_id for g in grants}) or 'none'}")

    try:
        window = resolve_window(chain, blocks=args.blocks, from_block=args.from_block,
                                to_block=args.to_block, max_blocks=args.max_blocks)
        found = collect(chain, window, watched)
        block_ts = {d["block"]: d["block_ts"] for d in
                    found["redemptions"] + found["transfers"] if d.get("block_ts") is not None}
        receipt = reconcile(watched, window, found["redemptions"], found["transfers"],
                            block_ts=block_ts, resolve_ts=chain.block_timestamp)
    except MonitorError as exc:
        return _die(str(exc))

    meta = {
        "generated_at": utc_iso(),
        "tool_version": __version__,
        "grants_file": os.path.basename(args.grants),
        "grants_sha256": _grants_sha(args.grants),
        "rpc_endpoints": chain.endpoints_used,
        "rpc_calls": chain.calls,
        "requested_blocks": args.blocks,
        "chain_head_at_run": window.head,
        "transfer_errors": found["transfer_errors"],
        "skipped_grants_other_chain": [g.label for g in skipped],
        "timestamp_source": "log blockTimestamp when the node supplies it, "
                            "else eth_getBlockByNumber",
    }
    doc = build_document(receipt, meta)

    print(format_table(receipt, explain=args.explain))
    if receipt.get("nothing_measurable") and receipt["exit_code"] == 30:
        print("monitor: nothing on this watchlist is measurable by this monitor — "
              "exit 30, not a pass (see blind spots)", file=sys.stderr)
    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            fh.write(dumps(doc))
        print(f"\nreceipt: {args.json}  sha256 {doc['receipt_sha256']}")
    else:
        print(f"\nreceipt sha256 {doc['receipt_sha256']}")

    if args.notify:
        result = send(one_line(receipt) + "\n\n" + format_table(receipt),
                      token_file=args.token_file, chat_id=args.chat_id,
                      api=args.api, dry_run=args.dry_run)
        if result.get("dry_run"):
            print("\n--- webhook dry run ---\n" + result["preview"])
        elif result.get("sent"):
            print("notification sent")
        else:
            print(f"monitor: notification NOT sent ({result.get('error')})", file=sys.stderr)
    return receipt["exit_code"]


def _load_logs(source: str):
    """A tx hash (needs RPC) or a file of logs, into a list of raw log dicts."""
    with open(source, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    if isinstance(data, dict) and "logs" in data:
        data = data["logs"]
    return data if isinstance(data, list) else [data]


def cmd_decode(args) -> int:
    try:
        if args.source[:2].lower() == "0x" and len(args.source) == 66:
            chain = Chain(args.chain, rpcs=args.rpc)
            tx = chain.call("eth_getTransactionReceipt", [args.source])
            if not tx:
                return _die(f"transaction {args.source} not found on {chain.name}")
            logs = tx["logs"]
            print(f"tx {args.source}  block {int(tx['blockNumber'], 16)}  "
                  f"status {tx['status']}  {len(logs)} logs")
        else:
            chain, logs = None, _load_logs(args.source)
    except (MonitorError, OSError, ValueError) as exc:
        return _die(f"cannot load {args.source}: {exc}")

    out, bad = [], 0
    for log in logs:
        topics = [t.lower() for t in (log.get("topics") or [])]
        try:
            if topics and topics[0] == REDEEMED_DELEGATION_TOPIC:
                rec = decode_redeemed_log(log)
                if chain is not None:      # ask the manager itself, live
                    try:
                        live = chain.eth_call(
                            DELEGATION_MANAGER, get_delegation_hash_calldata(rec))
                        rec["chain_delegation_hash"] = live.lower()
                        rec["hash_agrees_with_chain"] = live.lower() == rec["delegation_hash"].lower()
                    except MonitorError as exc:
                        rec["hash_agrees_with_chain"] = f"not verified ({exc})"
                out.append({"kind": "RedeemedDelegation", **rec})
            elif topics and topics[0] == (
                    "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"):
                out.append({"kind": "Transfer", **decode_transfer_log(log)})
        except ValueError as exc:
            bad += 1
            out.append({"kind": "undecodable", "why": str(exc),
                        "tx_hash": log.get("transactionHash")})
    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(out, indent=2, sort_keys=True) + "\n")
        print(f"wrote {len(out)} record(s) to {args.json}")
    else:
        print(json.dumps(out, indent=2, sort_keys=True))
    return 0 if not bad else 30


def cmd_verify(args) -> int:
    try:
        with open(args.receipt, "r", encoding="utf-8") as fh:
            doc = json.load(fh)
    except (OSError, ValueError) as exc:
        return _die(f"cannot read {args.receipt}: {exc}")
    if "receipt" not in doc or "receipt_sha256" not in doc:
        return _die("not a monitor receipt (no receipt/receipt_sha256)")
    ok, got = verify_document(doc)
    print(f"file       {args.receipt}")
    print(f"declared   {doc['receipt_sha256']}")
    print(f"recomputed {got}")
    print(f"bytes      {len(canonical(doc['receipt']))} canonical JSON bytes")
    print("VERIFIED" if ok else "MISMATCH — the receipt body was altered")
    return 0 if ok else 30


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="python3 -m monitor",
        description="Read-only spend-limit monitor for MetaMask Advanced Permissions "
                    "(ERC-7715 / ERC-7710). Keyless. No custody. No writes.")
    p.add_argument("--version", action="version", version=f"monitor {__version__}")
    sub = p.add_subparsers(dest="command", required=True)

    c = sub.add_parser("check", help="scan a window and reconcile grants")
    c.add_argument("--grants", required=True, help="ERC-7715 grants JSON")
    c.add_argument("--chain", default="base", help=f"one of {', '.join(sorted(CHAINS))}")
    c.add_argument("--blocks", type=int, default=None,
                   help=f"blocks back from the head (default {DEFAULT_MAX_BLOCKS})")
    c.add_argument("--from-block", type=int, default=None)
    c.add_argument("--to-block", type=int, default=None)
    c.add_argument("--max-blocks", type=int, default=MAX_BLOCKS_HARD_CAP,
                   help=f"hard cap on blocks per run (default {MAX_BLOCKS_HARD_CAP:,})")
    c.add_argument("--max-span", type=int, default=5_000, help="eth_getLogs span per call")
    c.add_argument("--rpc", action="append", default=None, help="RPC endpoint (repeatable)")
    c.add_argument("--json", dest="json", default=None, help="write the receipt here")
    c.add_argument("--explain", action="store_true", help="say why each verdict was reached")
    c.add_argument("--notify", action="store_true", help="shout on the verdict")
    c.add_argument("--dry-run", action="store_true", help="print the webhook instead of sending")
    c.add_argument("--token-file", default=None, help="file holding the bot token")
    c.add_argument("--chat-id", default=None)
    c.add_argument("--api", default="https://api.telegram.org")
    c.set_defaults(func=cmd_check)

    d = sub.add_parser("decode", help="decode a redemption: tx hash or log file")
    d.add_argument("source", help="transaction hash (0x + 64) or a JSON log file")
    d.add_argument("--chain", default="base")
    d.add_argument("--rpc", action="append", default=None)
    d.add_argument("--json", dest="json", default=None)
    d.set_defaults(func=cmd_decode)

    v = sub.add_parser("verify", help="recompute a receipt's sha256")
    v.add_argument("receipt")
    v.set_defaults(func=cmd_verify)
    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except KeyboardInterrupt:
        return _die("interrupted", 30)
    except MonitorError as exc:
        return _die(str(exc))
    except NotifyError as exc:
        return _die(str(exc))
    except GrantError as exc:
        return _die(f"grant rejected: {exc}")
