#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""render-sample-md.py — turn the sample ledgers into SAMPLE-LEDGER.md.

The markdown must never disagree with the JSON, so it is generated from it.
Re-run after regenerating any sample ledger.

GPL-3.0-or-later · Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana
"""

from __future__ import annotations

import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
FILES = [
    ("SAMPLE-LEDGER-LIVE.json", "the truth today", "`--membership registered_slug_subdomain`"),
    ("SAMPLE-LEDGER.json", "the seated circle, the day it signs", "`--membership roster_preview`"),
    ("SAMPLE-LEDGER-AGENTS-BORN.json", "the same, with both agent slots born",
     "`--membership roster_preview --agents-present 2`"),
]


def money(micro):
    whole, frac = divmod(int(micro), 1_000_000)
    return f"${whole:,}.{frac:06d}"


def cell(agent):
    if agent is None:
        return "—"
    tag = "" if agent["status"] == "born" else " *(escrow)*"
    return f"{agent['credit_micro']:,}{tag}"


def table(ledger):
    rows = [
        "| artist | ens | slice µ | wallet µ | slot 1 µ | slot 2 µ | escrow µ | pay now µ |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for line in ledger["recipients"]:
        agents = {a["slot"]: a for a in line["agents"]}
        rows.append(
            f"| `{line['slug']}` | `{line['ens']}` | {line['slice_micro']:,} | "
            f"{line['artist_micro']:,} | {cell(agents.get(1))} | {cell(agents.get(2))} | "
            f"{line['escrow_micro']:,} | {line['pay_now_micro']:,} |"
        )
    return "\n".join(rows)


def main():
    docs = {}
    for name, _label, _cmd in FILES:
        with open(os.path.join(HERE, name), encoding="utf-8") as fh:
            docs[name] = json.load(fh)
    out = []
    add = out.append

    add("# SAMPLE-LEDGER — the 0.01 % even gift, run for real")
    add("")
    add("*Generated from the JSON by `render-sample-md.py`. If this page and the JSON ever")
    add("disagree, the JSON wins and this page is stale.*")
    add("")
    add("Licence CC BY-SA 4.0 · Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana")
    add("(https://opensourceorchestra.org) · code GPL-3.0-or-later")
    add("")
    add("**Flow: $10,000.00 for the month. Policy `oso-even-gift-001` v1. Round 2026-12, seq 1.**")
    add("Every number below is integer micro-units (1 µ = $0.000001). No floats, no rounding of")
    add("inputs, no keys, no transactions.")
    add("")
    add("---")
    add("")
    add("## The three runs")
    add("")
    add("| file | what it is | command | recipients | gift bucket | sha256 |")
    add("|---|---|---|---|---|---|")
    for name, label, cmd in FILES:
        d = docs[name]
        add(f"| [`{name}`]({name}) | {label} | {cmd} | {d['recipients_count']} | "
            f"{money(d['gift_bucket_micro'])} | `{d['ledger_sha256']}` |")
    add("")
    add("Verify any of them from anywhere:")
    add("")
    main_hash = docs["SAMPLE-LEDGER.json"]["ledger_sha256"]
    add("```bash")
    add("python3 even-gift.py --verify SAMPLE-LEDGER.json")
    add("# -> OK   SAMPLE-LEDGER.json")
    add(f"#    sha256 {main_hash}")
    add("```")
    add("")
    add("The hash is over the canonical body (sorted keys, no spaces, UTF-8) **excluding** the")
    add("`ledger_sha256` field itself, so the file can be pretty-printed, copied or embedded and")
    add("still verify. Recipe: see §3.5 of [GIFT-0.01-SPEC.md](GIFT-0.01-SPEC.md).")
    add("")

    # ---- live -----------------------------------------------------------
    live = docs["SAMPLE-LEDGER-LIVE.json"]
    add("---")
    add("")
    add("## 1. The truth today — one artist holds a name")
    add("")
    ch = (live.get("membership") or {}).get("chain") or {}
    add(f"Census of `{ch.get('parent', 'artists.example.eth')}` on Ethereum mainnet, **block "
        f"{ch.get('block')}**, ENSv2 subregistry `{ch.get('subregistry')}`:")
    add(f"**{live['recipients_count']} subdomain registered** (41 roster artists were checked), and the")
    add("fork registry — which only fills after an artist signs consent with their own key —")
    add("contains **zero** artists. The block, the subregistry and the sha256 of the census file")
    add("are all inside the ledger, so the membership claim is auditable, not asserted.")
    add("")
    t = live["totals"]
    add(f"* bucket **{money(t['gift_bucket_micro'])}**, one recipient, the whole slice.")
    add(f"* artist wallet **{t['artist_wallet_micro']:,} µ** · agent compute **{t['agent_compute_micro']:,} µ** "
        "(escrowed: neither agent slot is born).")
    add("* the ledger resolves one dollar into cents and micro-units and refuses to lose one.")
    add("")
    add(table(live))
    add("")

    # ---- roster preview --------------------------------------------------
    d = docs["SAMPLE-LEDGER.json"]
    t = d["totals"]
    r = d["rounding"]
    add("---")
    add("")
    add("## 2. The seated circle — 41 artists, when they sign")
    add("")
    add("**This is a model, not a claim.** The file says so itself: `membership_basis:")
    add("\"roster_preview\"`. It answers the question \"what will the ledger look like the month")
    add("all 41 hold a name?\" — nothing more. No artist has consented, and no wallet address")
    add("was invented: where no address is known the field is the zero address and")
    add("`payout_ready` is `false`, so the money accrues instead of being sent nowhere.")
    add("")
    add(f"* bucket **{money(t['gift_bucket_micro'])}** = 1,000,000 µ")
    add(f"* slice each **{r['base_micro']:,} µ** ({money(r['base_micro'])}) — and "
        f"**{r['remainder_micro']} artists get one extra micro-unit**, because "
        f"1,000,000 = 41 × {r['base_micro']:,} + {r['remainder_micro']}")
    add(f"* artist wallets **{t['artist_wallet_micro']:,} µ** · agent compute "
        f"**{t['agent_compute_micro']:,} µ** (all escrowed today: no agent slot is born)")
    add(f"* payout: **{t['pay_now_micro']:,} µ paid now** (the one artist with a wallet and a")
    add(f"  name) · **{t['carry_out_micro']:,} µ accrued** · **{t['escrow_micro']:,} µ escrowed**")
    add(f"* check: {t['pay_now_micro']:,} + {t['carry_out_micro']:,} + {t['escrow_micro']:,} = "
        f"{t['pay_now_micro'] + t['carry_out_micro'] + t['escrow_micro']:,} = the bucket, to the micro")
    add("")
    add(table(d))
    add("")
    add("*(escrow)* marks a credit for an agent slot that does not exist yet. The money is the")
    add("artist's, labelled and held — not reassigned, not burned.")
    add("")

    # ---- agents born -----------------------------------------------------
    d = docs["SAMPLE-LEDGER-AGENTS-BORN.json"]
    t = d["totals"]
    add("---")
    add("")
    add("## 3. The same round with both agent slots born")
    add("")
    add("Same flow, same 41 artists, same bucket — only `agents_present` changes from 0 to 2,")
    add("which is what happens the day each artist's first two agents exist. Compute stops")
    add("being escrowed and becomes a meter credit:")
    add("")
    add(f"* agent compute paid **{t['agent_compute_paid_micro']:,} µ** · escrow "
        f"**{t['escrow_micro']:,} µ** (was {docs['SAMPLE-LEDGER.json']['totals']['escrow_micro']:,})")
    add(f"* pay now **{t['pay_now_micro']:,} µ** · accrued **{t['carry_out_micro']:,} µ** (still waiting on")
    add("  wallets, not on arithmetic)")
    add("")
    add("First rows:")
    add("")
    add("\n".join(table(d).split("\n")[:8]))
    add("")
    add("---")
    add("")
    add("## What these files do *not* say")
    add("")
    add("* Not that anyone was paid. This ledger computes a promise; paying is a human act with")
    add("  keys, and no transaction was built, signed or sent here.")
    add("* Not that the roster consented. 40 of 41 hold no name, which is exactly the same as")
    add("  saying 40 of 41 have not signed.")
    add("* Not that 0.01 % matters. At $10,000/month it is $1.00 for the whole circle. See the")
    add("  honest-math tables in [GIFT-0.01-SPEC.md](GIFT-0.01-SPEC.md) §4.")
    add("")

    body = "\n".join(out) + "\n"
    path = os.path.join(HERE, "SAMPLE-LEDGER.md")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(body)
    print(f"wrote {path} ({len(body)} chars)")


if __name__ == "__main__":
    main()
