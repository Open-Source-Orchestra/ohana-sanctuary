#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""even-gift.py — the 0.01 % even gift, as an exact integer ledger.

Shaka's order (2026-12-03): the 0.01 % slice of the 96.30 / 3.69 / 0.01 split
is no longer a burn. It goes, every round, in equal shares, to every artist who
holds an <slug>.<parent>.eth subdomain (the parent name is the owner's input) — and to their first two agents'
compute.

This program takes a flow, a recipient list and a policy, and writes a ledger
you can hash. It never touches a chain, a key or a rail: it computes the
promise. Someone else (a human, holding keys) makes the promise true.

Usage
-----
  python3 even-gift.py --flow-cents 1000000 --recipients recipients.json
  python3 even-gift.py --flow-usdc 10000 --recipients census.json --membership all
  python3 even-gift.py --flow-micro 10000000000 --json SAMPLE-LEDGER.json --dry-run
  python3 even-gift.py --verify SAMPLE-LEDGER.json

Exit codes: 0 ok · 2 bad input/policy · 4 ledger does not verify.
GPL-3.0-or-later · Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from splitmath import (  # noqa: E402
    BPS as BPS_TOTAL,
    MICRO,
    format_micro,
    load_policy,
    parse_amount_to_micro,
    validate_policy,
    split_equal,
    split_weighted,
    usd,
)

HERE = os.path.dirname(os.path.abspath(__file__))
CREDIT = ("Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana "
          "(https://opensourceorchestra.org)")
ZERO_ADDR = "0x" + "0" * 40

MEMBERSHIP_FILTERS = {
    # policy name -> which census states count as a member
    "registered_slug_subdomain": ("holder",),
    "signed_consent": ("holder", "signed_offchain", "registered_no_addr"),
    "roster_preview": None,  # everyone we know of — a model, not a claim
}


# --------------------------------------------------------------------------- #
# input
# --------------------------------------------------------------------------- #

def file_fingerprint(path):
    """Pin an input file by name + content hash, never by absolute path.

    A ledger that carries an absolute path of one machine in it can only be reproduced on one
    machine. A ledger that carries the sha256 of its inputs can be reproduced
    anywhere the same bytes exist.
    """
    with open(path, "rb") as fh:
        raw = fh.read()
    return {"name": os.path.basename(path), "sha256": hashlib.sha256(raw).hexdigest(),
            "bytes": len(raw)}


def load_recipients(path, membership="registered_slug_subdomain", agents_present=None):
    """Read a recipients/census file and return the members, sorted by slug.

    Accepts either a bare list or {"artists": [...]}. Each row needs a `slug`;
    `ens`, `addr`, `state`, `agents`, `carry_in_micro` are optional.
    """
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    meta = {}
    if isinstance(data, dict):
        # a census file tells us which block it looked at, and what it called itself
        meta = {
            "declared_basis": data.get("membership_basis"),
            "chain": data.get("chain"),
            "counts": data.get("counts"),
            "parent": data.get("parent"),
        }
    rows = data["artists"] if isinstance(data, dict) and "artists" in data else data
    if not isinstance(rows, list):
        raise ValueError("recipients file must be a list or {\"artists\": [...]}")

    keep = MEMBERSHIP_FILTERS.get(membership, ("holder",))
    members, skipped = [], []
    for row in rows:
        if isinstance(row, str):
            row = {"slug": row}
        slug = (row.get("slug") or "").strip().lower()
        if not slug:
            raise ValueError(f"recipient without a slug: {row!r}")
        state = row.get("state")
        if keep is not None and state is not None and state not in keep:
            skipped.append({"slug": slug, "state": state})
            continue
        if keep is not None and state is None and membership != "roster_preview":
            # no census state at all: trust the file, but say so in the ledger
            row = dict(row, state="unstated")
        # an explicit CLI override wins over the file; the file wins over policy
        present = agents_present if agents_present is not None else row.get("agents")
        members.append(
            {
                "slug": slug,
                "name": row.get("name") or slug,
                "ens": row.get("ens") or f"{slug}.{parent}",
                "addr": row.get("addr") or row.get("owner") or None,
                "state": row.get("state"),
                "agents_present": int(present) if present is not None else None,
                "carry_in_micro": int(row.get("carry_in_micro") or 0),
            }
        )
    members.sort(key=lambda r: r["slug"])  # canonical, seeded, deterministic
    return members, skipped, meta


# --------------------------------------------------------------------------- #
# the allocation
# --------------------------------------------------------------------------- #

def compute_lanes(flow_micro, policy, rotation=0):
    bps = policy["split_bps"]
    names = ["artist_lane", "steward_compute_lane", "even_gift_lane"]
    weights = [bps[n] for n in names]
    parts = split_weighted(flow_micro, weights, rotate=rotation)
    return [
        {"name": n, "bps": w, "amount_micro": p, "amount": format_micro(p)}
        for n, w, p in zip(names, weights, parts, strict=True)
    ]


def allocate(flow_micro, members, policy, rotation=0):
    """Build the whole ledger body (everything except the hash)."""
    lanes = compute_lanes(flow_micro, policy, rotation)
    bucket = lanes[-1]["amount_micro"]
    n = len(members)

    slices = split_equal(bucket, n, rotate=rotation) if n else []
    # With no members the bucket is not destroyed and not silently burned: it
    # is carried in the circle's own pool until there is somebody to give it to.
    unallocated = bucket if n == 0 else 0

    # which artists got the +1 micro slip (nobody is structurally favoured:
    # `rotation` walks with each round)
    base = bucket // n if n else 0
    extra_idx = [i for i, s in enumerate(slices) if s != base] if n else []

    lines, paid_total, escrow_total, carry_total = [], 0, 0, 0

    for idx, member in enumerate(members):
        sl = slices[idx]
        artist_share, compute_share = split_weighted(
            sl, [policy["artist_share_bps"], policy["agent_compute_bps"]], rotate=rotation
        )

        slots = policy["agent_slots"]
        present = member["agents_present"]
        if present is None:
            present = policy["agents_present_default"]
        present = max(0, min(slots, present))
        slot_amounts = split_equal(compute_share, slots, rotate=rotation) if slots else []

        agents = []
        compute_paid, escrow = 0, 0
        for slot in range(1, slots + 1):
            amount = slot_amounts[slot - 1]
            born = slot <= present
            if born:
                compute_paid += amount
            else:
                if policy["unborn_agent_rule"] == "escrow_to_artist":
                    escrow += amount
                else:  # reallocate_to_artist
                    artist_share += amount
            agents.append(
                {
                    "slot": slot,
                    "id": f"{member['slug']}:agent:{slot}",
                    "ens_hint": f"agent{slot}.{member['ens']}",
                    "status": "born" if born else "unborn",
                    "credit_micro": amount,
                    "paid_micro": amount if born else 0,
                }
            )

        carry_in = member["carry_in_micro"]
        due = artist_share + compute_paid + carry_in
        if not member["addr"]:
            # money cannot move to an address we do not have. It accrues under
            # the artist's name and is released the round their wallet lands.
            pay_now, carry_out, reason = 0, due, "no_wallet"
        elif policy["carry_forward"] and due < policy["min_payout_micro"]:
            pay_now, carry_out, reason = 0, due, "below_min_payout"
        else:
            pay_now, carry_out, reason = due, 0, "paid"

        line = {
            "slug": member["slug"],
            "ens": member["ens"],
            "addr": member["addr"] or ZERO_ADDR,
            "payout_ready": bool(member["addr"]),
            "slice_micro": sl,
            "artist_micro": artist_share,
            "compute_micro": compute_share,
            "agents": agents,
            "agents_present": present,
            "escrow_micro": escrow,
            "carry_in_micro": carry_in,
            "pay_now_micro": pay_now,
            "carry_out_micro": carry_out,
            "pay_reason": reason,
            "state": member["state"],
        }
        lines.append(line)
        paid_total += pay_now
        escrow_total += escrow
        carry_total += carry_out

    totals = {
        "gift_bucket_micro": bucket,
        "recipients": n,
        "slices_sum_micro": sum(slices),
        "unallocated_micro": unallocated,
        "artist_wallet_micro": sum(l["artist_micro"] for l in lines),
        "agent_compute_micro": sum(l["compute_micro"] for l in lines),
        "agent_compute_paid_micro": sum(
            a["paid_micro"] for l in lines for a in l["agents"]
        ),
        "escrow_micro": escrow_total,
        "carry_in_micro": sum(l["carry_in_micro"] for l in lines),
        "pay_now_micro": paid_total,
        "carry_out_micro": carry_total,
        "payout_ready_recipients": sum(1 for l in lines if l["payout_ready"]),
        "accrued_no_wallet_micro": sum(
            l["carry_out_micro"] for l in lines if l["pay_reason"] == "no_wallet"
        ),
        "accrued_below_min_micro": sum(
            l["carry_out_micro"] for l in lines if l["pay_reason"] == "below_min_payout"
        ),
    }

    rounding = {
        "method": policy["rounding"],
        "bucket_micro": bucket,
        "recipients": n,
        "base_micro": bucket // n if n else 0,
        "remainder_micro": (bucket % n) if n else 0,
        "extra_micro_to": [lines[i]["slug"] for i in extra_idx],
        "rotation": rotation,
        "max_minus_min_slice_micro": (
            (max(slices) - min(slices)) if slices else 0
        ),
    }

    checks = {
        "lanes_sum_equals_flow": sum(l["amount_micro"] for l in lanes) == flow_micro,
        "slices_sum_equals_bucket": sum(slices) + unallocated == bucket,
        "no_members_holds_the_bucket": (n > 0) or (unallocated == bucket),
        "artist_plus_compute_equals_slices": (
            totals["artist_wallet_micro"] + totals["agent_compute_micro"] == sum(slices)
        ),
        "paid_plus_escrow_plus_carry_equals_bucket": (
            totals["pay_now_micro"] - totals["carry_in_micro"]
            + totals["escrow_micro"] + totals["carry_out_micro"] + unallocated == bucket
        ),
        "shares_equal_within_one_micro": rounding["max_minus_min_slice_micro"] <= 1,
    }
    return lanes, bucket, lines, totals, rounding, checks


# --------------------------------------------------------------------------- #
# ledger + hash
# --------------------------------------------------------------------------- #

def canonical_bytes(obj):
    """The one true serialisation. utf-8, sorted keys, no spaces.

    Any language can reproduce this: json.dumps(obj, sort_keys=True,
    separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    """
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def ledger_hash(ledger):
    body = {k: v for k, v in ledger.items() if k != "ledger_sha256"}
    return hashlib.sha256(canonical_bytes(body)).hexdigest()


def build_ledger(flow_micro, members, policy, round_label=None, round_seq=None,
                 rotation=None, membership_basis=None, source_files=None, skipped=None,
                 membership_meta=None):
    rotation = policy["rotation"] if rotation is None else rotation
    lanes, bucket, lines, totals, rounding, checks = allocate(flow_micro, members, policy, rotation)

    ledger = {
        "ledger_version": 1,
        "kind": "oso-even-gift-ledger",
        "policy": policy,
        "policy_sha256": hashlib.sha256(canonical_bytes(policy)).hexdigest(),
        "round": {"seq": round_seq, "label": round_label, "rotation": rotation},
        "flow": {
            "currency": policy["currency"],
            "decimals": policy["decimals"],
            "amount_micro": flow_micro,
            "amount": format_micro(flow_micro),
        },
        "lanes": lanes,
        "gift_bucket_micro": bucket,
        "gift_bucket": format_micro(bucket),
        "membership_basis": membership_basis or policy["membership"],
        "membership": {
            "basis": membership_basis or policy["membership"],
            "declared_in_source": (membership_meta or {}).get("declared_basis"),
            "parent": (membership_meta or {}).get("parent") or policy.get("parent_ens") or "artists.example.eth",
            "chain": (membership_meta or {}).get("chain"),
        },
        "skipped": skipped or [],
        "recipients_count": len(lines),
        "recipients": lines,
        "rounding": rounding,
        "totals": totals,
        "checks": checks,
        "sources": source_files or [],
        "credit": CREDIT,
        "license": "GPL-3.0-or-later",
    }
    ledger["checks"]["all_checks_pass"] = all(ledger["checks"].values())
    ledger["ledger_sha256"] = ledger_hash(ledger)
    return ledger


def verify_ledger(ledger):
    """Recompute the hash and every internal check on a parsed ledger."""
    problems = []
    body_hash = ledger_hash(ledger)
    if ledger.get("ledger_sha256") != body_hash:
        problems.append(f"sha256 mismatch: file says {ledger.get('ledger_sha256')}, recomputed {body_hash}")
    checks = ledger.get("checks") or {}
    for key, value in checks.items():
        if key == "all_checks_pass":
            continue
        if value is not True:
            problems.append(f"check failed: {key}")
    recips = ledger.get("recipients") or []
    bucket = ledger.get("gift_bucket_micro")
    unallocated = (ledger.get("totals") or {}).get("unallocated_micro") or 0
    if sum(r["slice_micro"] for r in recips) + unallocated != bucket:
        problems.append("recipient slices do not sum to the gift bucket")
    slices = [r["slice_micro"] for r in recips]
    if slices and max(slices) - min(slices) > 1:
        problems.append("shares differ by more than one micro-unit")
    return problems, body_hash


# --------------------------------------------------------------------------- #
# output
# --------------------------------------------------------------------------- #

def render_table(ledger):
    out = []
    rule = "─" * 78
    flow = ledger["flow"]["amount_micro"]
    out.append(rule)
    out.append(f" 0.01 % EVEN GIFT  ·  {ledger['policy']['currency']}  ·  policy "
               f"{ledger['policy']['policy_id']} v{ledger['policy']['version']}")
    out.append(rule)
    out.append(f" flow                  {usd(flow):>18}   {flow:,} µ")
    for lane in ledger["lanes"]:
        mark = "  <- this ledger" if lane["name"] == "even_gift_lane" else ""
        label = {"artist_lane": "artist lane", "steward_compute_lane": "compute lane",
                 "even_gift_lane": "even gift"}[lane["name"]]
        pct = f"{lane['bps'] // 100}.{lane['bps'] % 100:02d}"
        out.append(f"  {label:<12}{pct:>7} %   {usd(lane['amount_micro']):>18}"
                   f"   {lane['amount_micro']:>14,} µ{mark}")
    bucket = ledger["gift_bucket_micro"]
    r = ledger["rounding"]
    n = ledger["recipients_count"]
    out.append(rule)
    out.append(f" gift bucket           {usd(bucket):>18}   {bucket:,} µ   → {n} recipient(s)")
    if n:
        out.append(f" slice each            {usd(r['base_micro']):>18}   {r['base_micro']:,} µ"
                   f"   (+1 µ to {r['remainder_micro']} of {n})")
    out.append(rule)
    head = (f"{'artist':<22}{'slice':>12}{'wallet':>12}{'agt-slot-1':>13}"
            f"{'agt-slot-2':>13}{'escrow':>10}{'pay':>12}")
    out.append(head)
    for line in ledger["recipients"]:
        agents = {a["slot"]: a for a in line["agents"]}

        def cell(slot, _agents=agents):
            a = _agents.get(slot)
            if not a:
                return "-"
            val = f"{a['credit_micro']:,}"
            return val if a["status"] == "born" else "(" + val + ")"

        out.append(
            f"{line['slug'][:21]:<22}{line['slice_micro']:>12,}{line['artist_micro']:>12,}"
            f"{cell(1):>13}{cell(2):>13}{line['escrow_micro']:>10,}{line['pay_now_micro']:>12,}"
        )
    if any(not line["payout_ready"] for line in ledger["recipients"]):
        out.append(" ( ) = agent slot not born yet — the credit is escrowed, not lost")
        missing = [l["slug"] for l in ledger["recipients"] if not l["payout_ready"]]
        shown = ", ".join(missing[:8])
        out.append(f" no wallet yet: {len(missing)} artist(s) accrue until one lands — "
                   + (shown + (" …" if len(missing) > 8 else "")))
    out.append(rule)
    t = ledger["totals"]
    out.append(f" artist wallets        {t['artist_wallet_micro']:>14,} µ  ·  agent compute "
               f"{t['agent_compute_micro']:>14,} µ  ·  escrow {t['escrow_micro']:>12,} µ")
    out.append(f" pay now               {t['pay_now_micro']:>14,} µ  ·  carry out "
               f"{t['carry_out_micro']:>14,} µ   (min payout {ledger['policy']['min_payout_micro']:,} µ)")
    out.append(f" ledger sha256         {ledger['ledger_sha256']}")
    ok = "PASS" if ledger["checks"].get("all_checks_pass") else "FAIL"
    out.append(f" checks                {ok}   {json.dumps({k: v for k, v in ledger['checks'].items() if k != 'all_checks_pass'})}")
    out.append(rule)
    return "\n".join(out)


# --------------------------------------------------------------------------- #
# cli
# --------------------------------------------------------------------------- #

def main(argv=None):
    ap = argparse.ArgumentParser(
        description="0.01 % even gift: exact integer ledger for every OSOartist subdomain holder."
    )
    src = ap.add_mutually_exclusive_group()
    src.add_argument("--flow-cents", type=int, default=None,
                     help="flow in cents (USDC cents) — 1000000 = $10,000")
    src.add_argument("--flow-usdc", default=None,
                     help="flow in USDC, decimal string — '10000' or '0.024390'")
    src.add_argument("--flow-micro", type=int, default=None,
                     help="flow in USDC micro-units — 10000000000 = $10,000")
    src.add_argument("--verify", default=None, help="verify an existing ledger file and exit")

    ap.add_argument("--recipients", default=None, help="recipients or census JSON")
    ap.add_argument("--policy", default=None, help="policy JSON (defaults to policy.json beside this script)")
    ap.add_argument("--membership", default=None,
                    choices=sorted(MEMBERSHIP_FILTERS),
                    help="which census states count as members")
    ap.add_argument("--agents-present", type=int, default=None,
                    help="how many of each artist's first slots are born (illustrative override)")
    ap.add_argument("--dial", type=int, default=None, metavar="BPS",
                    help="turn the even-gift dial: 1 = 0.01 %%, 10 = 0.1 %%, 100 = 1 %%. "
                         "The artist lane is rebalanced so the split still sums to 100 %%.")
    ap.add_argument("--min-payout-micro", type=int, default=None)
    ap.add_argument("--no-carry", action="store_true", help="pay everything, even below min_payout")
    ap.add_argument("--rotation", type=int, default=None, help="who gets the odd micro-unit this round")
    ap.add_argument("--round-label", default=None)
    ap.add_argument("--round-seq", type=int, default=None)
    ap.add_argument("--json", default=None, help="write the ledger to this path")
    ap.add_argument("--print-json", action="store_true", help="print the ledger instead of the table")
    ap.add_argument("--dry-run", action="store_true", help="compute and print, write nothing")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args(argv)

    # -- verify --------------------------------------------------------- #
    if args.verify:
        with open(args.verify, "r", encoding="utf-8") as fh:
            ledger = json.load(fh)
        problems, body_hash = verify_ledger(ledger)
        if problems:
            print("FAIL " + args.verify)
            for p in problems:
                print("  - " + p)
            return 4
        print(f"OK   {args.verify}")
        print(f"     sha256 {body_hash}")
        print(f"     bucket {ledger['gift_bucket_micro']:,} µ across "
              f"{ledger['recipients_count']} recipient(s)")
        return 0

    # -- flow ----------------------------------------------------------- #
    if args.flow_cents is not None:
        flow_micro = args.flow_cents * (MICRO // 100)
    elif args.flow_usdc is not None:
        flow_micro = parse_amount_to_micro(args.flow_usdc)
    elif args.flow_micro is not None:
        flow_micro = int(args.flow_micro)
    else:
        ap.error("need a flow: --flow-cents, --flow-usdc or --flow-micro")
    if flow_micro < 0:
        ap.error("flow must be >= 0")

    policy_path = args.policy
    if policy_path is None:
        default_policy = os.path.join(HERE, "policy.json")
        policy_path = default_policy if os.path.exists(default_policy) else None
    policy = load_policy(policy_path)
    if args.dial is not None:
        if args.dial < 0 or args.dial > BPS_TOTAL - policy["split_bps"]["steward_compute_lane"]:
            ap.error(f"--dial must be between 0 and "
                     f"{BPS_TOTAL - policy['split_bps']['steward_compute_lane']} basis points")
        policy["split_bps"]["even_gift_lane"] = args.dial
        # the gift comes out of the artist lane, never out of the compute lane
        policy["split_bps"]["artist_lane"] = (
            BPS_TOTAL - policy["split_bps"]["steward_compute_lane"] - args.dial
        )
        policy = validate_policy(policy)
    if args.rotation is not None:
        policy["rotation"] = args.rotation
    if args.min_payout_micro is not None:
        policy["min_payout_micro"] = args.min_payout_micro
    if args.no_carry:
        policy["carry_forward"] = False
        policy["min_payout_micro"] = 0

    membership = args.membership or policy["membership"]
    if membership not in MEMBERSHIP_FILTERS:
        membership = "registered_slug_subdomain"

    if not args.recipients:
        ap.error("need --recipients (see recipients.py --json)")
    members, skipped, meta = load_recipients(args.recipients, membership, args.agents_present)
    if not args.quiet:
        print(f"membership: {membership} -> {len(members)} recipient(s)"
              f" ({len(skipped)} skipped, not a member)", file=sys.stderr)

    ledger = build_ledger(
        flow_micro,
        members,
        policy,
        round_label=args.round_label,
        round_seq=args.round_seq,
        rotation=policy["rotation"],
        membership_basis=membership,
        source_files=[file_fingerprint(args.recipients)] + (
            [file_fingerprint(policy_path)] if policy_path else []),
        skipped=skipped,
        membership_meta=meta,
    )

    if args.print_json:
        print(json.dumps(ledger, indent=1, ensure_ascii=False, sort_keys=False))
    elif not args.quiet:
        print(render_table(ledger))

    if args.json:
        if args.dry_run:
            print(f"(dry run: not writing {args.json})", file=sys.stderr)
        else:
            with open(args.json, "w", encoding="utf-8") as fh:
                fh.write(json.dumps(ledger, indent=1, ensure_ascii=False, sort_keys=False))
                fh.write("\n")
            if not args.quiet:
                print(f"wrote {args.json}", file=sys.stderr)

    if not ledger["checks"].get("all_checks_pass"):
        print("!! a ledger check failed — refusing to call this a valid ledger", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
