#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""honest-math.py — what 0.01 % actually yields. Generated, never hand-typed.

Prints the tables that go into GIFT-0.01-SPEC.md, computed with the same
integer arithmetic the ledger uses. If a number in the spec ever disagrees with
this output, the spec is wrong.

GPL-3.0-or-later · Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from splitmath import MICRO, format_micro, split_equal, split_weighted  # noqa: E402

FLOWS = [("$1k", 1_000), ("$10k", 10_000), ("$100k", 100_000),
         ("$1M", 1_000_000), ("$10M", 10_000_000)]
COUNTS = [1, 10, 41, 100]
BPS_CASES = [("0.01 %", 1), ("0.1 %", 10), ("1 %", 100), ("3.69 %", 369)]


def bucket_of(monthly_usdc, bps=1):
    """Monthly flow in whole USDC -> the slice, in micro-units. Integer only."""
    return (monthly_usdc * MICRO) * bps // 10_000


def nice(micro):
    """Exact money, trailing zeros trimmed, never rounded, never a float."""
    if micro == 0:
        return "$0"
    text = format_micro(micro)
    whole, _, frac = text.partition(".")
    frac = frac.rstrip("0")
    while len(frac) < 2:
        frac += "0"
    if len(whole) > 3:
        sign = "-" if whole.startswith("-") else ""
        digits = whole.lstrip("-")
        groups = []
        while len(digits) > 3:
            groups.insert(0, digits[-3:])
            digits = digits[:-3]
        groups.insert(0, digits)
        whole = sign + ",".join(groups)
    return f"${whole}.{frac}"


def table_gift():
    print("\n### A. The 0.01 % bucket, and what one artist receives per month\n")
    head = "| monthly flow | 0.01 % bucket | 1 artist | 10 artists | 41 artists | 100 artists |"
    sep = "|---|---|---|---|---|---|"
    print(head)
    print(sep)
    for label, usd_month in FLOWS:
        bucket = bucket_of(usd_month)
        cells = []
        for n in COUNTS:
            parts = split_equal(bucket, n)
            lo, hi = min(parts), max(parts)
            cells.append(nice(lo) if lo == hi else f"{nice(lo)}–{nice(hi)}")
        print(f"| {label}/month | {nice(bucket)} | " + " | ".join(cells) + " |")


def table_percentages():
    print("\n### B. What the dial would have to be, at today's 41 artists\n")
    print("| monthly flow | 0.01 % (1 bp) | 0.1 % (10 bp) | 1 % (100 bp) | 3.69 % (369 bp) |")
    print("|---|---|---|---|---|")
    for label, usd_month in FLOWS:
        cells = []
        for _, bps in BPS_CASES:
            parts = split_equal(bucket_of(usd_month, bps), 41)
            lo, hi = min(parts), max(parts)
            cells.append(nice(lo) if lo == hi else f"{nice(lo)}–{nice(hi)}")
        print(f"| {label}/month | " + " | ".join(cells) + " |")


def table_thresholds():
    print("\n### C. What flow would be needed for a target monthly gift per artist\n")
    print("| target per artist/month | flow needed at 0.01 % | at 0.1 % | at 1 % |")
    print("|---|---|---|---|")
    for target_usd in (0.01, 0.10, 1, 5, 10, 50, 100):
        cells = []
        target_micro = int(round(target_usd * MICRO))
        for _, bps in (("0.01 %", 1), ("0.1 %", 10), ("1 %", 100)):
            flow_micro = target_micro * 41 * 10_000 // bps
            flow_usd = flow_micro // MICRO
            cells.append(f"${flow_usd:,}/month")
        print(f"| ${target_usd:,.2f} | " + " | ".join(cells) + " |")


def table_compute():
    print("\n### D. The agent-compute half (30 % of each slice, split over 2 agents)\n")
    print("| monthly flow | compute per artist | per agent slot | per agent, per day |")
    print("|---|---|---|---|")
    for label, usd_month in FLOWS:
        bucket = bucket_of(usd_month)
        _, compute = split_weighted(bucket, [7000, 3000])
        per_artist = compute // 41
        per_slot = per_artist // 2
        per_day = per_slot * 12 // 365  # 12 rounds a year
        print(f"| {label}/month | {nice(per_artist)} | {nice(per_slot)} | {nice(per_day)} |")
    print("\nWhat two small agents actually cost (82 slots), and the flow that would fund it:")
    print("| cost per agent/month | compute budget | flow at 0.01 % | flow at 0.1 % | flow at 1 % |")
    print("|---|---|---|---|---|")
    for cost_micro in (50_000, 500_000, 2_000_000):
        budget = 82 * cost_micro                     # 41 artists x 2 agents
        # compute is 30 % of the bucket: bucket = budget * 10 / 3
        bucket = budget * 10 // 3
        cells = []
        for _, bps in (("0.01 %", 1), ("0.1 %", 10), ("1 %", 100)):
            flow_micro = bucket * 10_000 // bps
            cells.append(f"${flow_micro // MICRO:,}/month")
        print(f"| {nice(cost_micro)} | {nice(budget)}/month | " + " | ".join(cells) + " |")


def main():
    print("0.01 % even gift — honest math")
    print("=" * 60)
    print("All figures are integer micro-unit arithmetic from splitmath.py;")
    print("\"–\" means the odd micro-unit makes shares differ by 1 µ ($0.000001).")
    table_gift()
    table_percentages()
    table_thresholds()
    table_compute()


if __name__ == "__main__":
    main()
