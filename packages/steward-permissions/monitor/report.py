# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The receipt: deterministic JSON, a sha256 of the exact bytes, and a short table.

`receipt` is the hashed part and contains nothing that changes between runs on
the same inputs — no wall clock, no endpoint list. Those live in `meta`, beside
the digest rather than inside it, so `python3 -m monitor verify` can settle an
argument months later.
"""

import hashlib
import json
from datetime import datetime, timezone

from .grants import human
from .reconcile import (BREACH, EXPIRED_BUT_SPENDING, NEAR_LIMIT, UNEXPECTED_REDEEMER,
                        UNMATCHED_DELEGATION)


def utc_iso(ts=None) -> str:
    dt = datetime.fromtimestamp(ts, timezone.utc) if ts is not None else \
        datetime.now(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def canonical(obj) -> bytes:
    """The exact bytes that get hashed: sorted keys, no spaces, UTF-8, integers."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=False).encode()


def build_document(receipt: dict, meta: dict) -> dict:
    """receipt (deterministic, hashed) + meta (who/when/where) + the digest."""
    return {
        "monitor": "ohana-spend-limit-monitor",
        "receipt_version": receipt["receipt_version"],
        "receipt_sha256": hashlib.sha256(canonical(receipt)).hexdigest(),
        "meta": meta,
        "receipt": receipt,
    }


def verify_document(doc: dict) -> tuple:
    got = hashlib.sha256(canonical(doc["receipt"])).hexdigest()
    return got == doc.get("receipt_sha256"), got


def dumps(doc: dict) -> str:
    return json.dumps(doc, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def _short(entry, value) -> str:
    """Compact display. Verdicts are computed on integers; this is only for eyes."""
    if value is None:
        return "?"
    d = entry.get("decimals")
    if d in (None, ""):
        return f"{value:,}"
    text = human(value, d)
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text


def _amount(entry, value) -> str:
    if value is None:
        return "?"
    sym = entry.get("symbol")
    return f"{_short(entry, value)} {sym}" if sym else _short(entry, value)


def format_table(receipt: dict, explain: bool = False) -> str:
    c = receipt["chain"]
    head = (f"MONITOR  {c['name']} (chain {c['chain_id']})  blocks "
            f"{c['from_block']:,}..{c['to_block']:,} ({c['blocks']:,})  "
            f"as of {utc_iso(receipt['as_of_ts'])}")
    rows = [head, ""]
    widths = (24, 21, 24, 8, 26)
    rows.append("  ".join(s.ljust(w) for s, w in zip(
        ("GRANT", "TYPE", "SPENT / CAP", "UTIL", "VERDICT"), widths)).rstrip())
    rows.append("  ".join("-" * w for w in widths))
    for e in receipt["grants"]:
        spent = (f"{_short(e, e['spent'])} / {_short(e, e['cap'])}"
                 + (f" {e['symbol']}" if e.get("symbol") else "")
                 if e["spent"] is not None else "not measured")
        ppm = e["utilisation_ppm"]
        util = "—" if ppm is None else f"{ppm // 10_000}.{ppm % 10_000 // 100:02d}%"
        rows.append("  ".join(s.ljust(w) for s, w in zip(
            (e["label"][:24], e["permission_type"][:21], spent[:24], util, e["verdict"]),
            widths)).rstrip())
    unmatched = receipt["unmatched_delegations"]
    for u in unmatched[:5]:
        rows.append("  ".join(s.ljust(w) for s, w in zip(
            ("(unmatched)", "delegation", u["delegation_hash"][:24], "—",
             UNMATCHED_DELEGATION), widths)).rstrip())
    if len(unmatched) > 5:
        rows.append(f"… and {len(unmatched) - 5} more unmatched (see the receipt)")
    rows.append("")
    shared = receipt.get("shared_delegate_redemptions") or {}
    if shared.get("count"):
        rows.append(f"shared delegate: {shared['count']} redemption(s) by an agent we watch "
                    f"for people we were not told about ({shared['distinct_delegations']} "
                    "delegation(s)) — reported, not judged")
    counts = ", ".join(f"{k} {v}" for k, v in sorted(receipt["counts"].items()) if v)
    rows.append(f"verdicts: {counts or 'none'}   exit {receipt['exit_code']}")
    if receipt["blind_spots"]:
        rows.append("blind spots: " + "; ".join(receipt["blind_spots"]))
    if explain:
        rows.append("")
        rows.append("WHY (one block per grant)")
        for e in receipt["grants"]:
            rows.append(f"* {e['label']}  ->  {e['verdict']}")
            rows.append(f"    delegation hash : {e['delegation_hash'] or '(none — cannot match)'}")
            rows.append(f"    money moved     : {len(e['transfers'])} transfer(s), "
                        f"{_amount(e, e['spent'])} of {_amount(e, e['cap'])}")
            if e.get("out_of_scope_transfers"):
                rows.append(f"    outside period  : {e['out_of_scope_transfers']} transfer(s)")
            rows.append(f"    period          : {e['scope']}  index {e['period_index']}"
                        f"  start from {e['start_source']}")
            rows.append(f"    redemptions     : {len(e['redemptions'])}")
            for reason in e["reasons"]:
                rows.append(f"    - {reason}")
            for note in e["notes"]:
                rows.append(f"    ! {note}")
        for u in receipt["unmatched_delegations"]:
            rows.append(f"* unmatched {u['delegation_hash']} tx {u['tx_hash']} "
                        f"block {u['block']}: {u['why']}")
    return "\n".join(rows)


def one_line(receipt: dict) -> str:
    loud = [v for v in (BREACH, EXPIRED_BUT_SPENDING, UNEXPECTED_REDEEMER,
                        UNMATCHED_DELEGATION, NEAR_LIMIT) if receipt["counts"].get(v)]
    head = "BREACH" if receipt["exit_code"] == 20 else (
        "NEAR LIMIT" if receipt["exit_code"] == 10 else "OK")
    return (f"spend-limit monitor: {head} on {receipt['chain']['name']} "
            f"({receipt['chain']['from_block']}..{receipt['chain']['to_block']}) "
            f"{' '.join(loud) or 'nothing over 80%'}")
