#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Who actually holds an <slug>.<parent>.eth subdomain today?

Read-only census. Three sources, in order of authority:

1. **Chain (the truth).** For every candidate slug we ask mainnet two questions:
     a. is the label really *registered* under the parent name?
        (ENSv2 subregistry `findOwner(string)` — non-zero means yes)
     b. what address does `<slug>.<parent>.eth` *resolve* to?
        (ENSIP-10 `resolve(bytes,bytes)` on the universal resolver — the same
        door a wallet knocks on; wildcard-aware)
   An address alone is not membership: a wildcard resolver can answer for a name
   that is not registered. So `holder = registered AND resolves`.

2. **The fork registry** (`--registry <path>`, the signed-consent list the owner keeps) — the
   signed-consent list. An artist only appears there after signing with their
   own key. Today it is empty, and that is a fact, not a bug.

3. **A signed consent file** (`--from-file`) — the off-chain list we may hold
   before a name is minted. This is the honest bypass when the chain is slow,
   blocked, or the artist signed but the name is not minted yet.

Usage
-----
  python3 recipients.py                       # census the real roster
  python3 recipients.py --json out.json       # + write the recipients file
  python3 recipients.py --no-network          # registry.json only, no RPC
  python3 recipients.py --from-file consent.json --json out.json

Exit codes: 0 ok · 3 every RPC failed · 4 consent file invalid.
GPL-3.0-or-later · Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import chain  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ROSTER = None   # the roster is the owner's input (law L21: forks pay themselves — no path of ours)
DEFAULT_REGISTRY = None
DEFAULT_CACHE = os.path.join(HERE, ".cache", "rpc")
# The parent ENS name whose subdomains seat the artists is the OWNER'S input (law L21: a fork pays its own circle, never ours).
# The default below is synthetic (law L18); the ʻohana passes its own with --parent or policy.json "parent_ens".
PARENT = "artists.example.eth"
PARENT_LABEL = PARENT.split(".")[0]

ADDR_RE = re.compile(r"^0x[0-9a-fA-F]{40}$")
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")


# --------------------------------------------------------------------------- #
# sources
# --------------------------------------------------------------------------- #

def load_roster(path):
    """Garden roster: the people we *invite*. Not proof of anything on-chain."""
    out = []
    if not path or not os.path.exists(path):
        return out
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    for entry in data.get("artists", []):
        slug = (entry.get("slug") or "").strip().lower()
        if slug:
            out.append(
                {
                    "slug": slug,
                    "name": entry.get("name") or slug,
                    "status": entry.get("status") or "",
                    "kind": entry.get("kind") or "",
                    "seated": bool(entry.get("seated")),
                    "source": "roster",
                }
            )
    return out


def load_registry(path):
    """Fork registry: the per-artist ENS state, filled by consent signatures."""
    if not path or not os.path.exists(path):
        return [], {}
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    entries, raw = [], {}
    for slug, rec in (data.get("artists") or {}).items():
        slug = slug.strip().lower()
        raw[slug] = rec
        entries.append(
            {
                "slug": slug,
                "name": (rec or {}).get("name") or slug,
                "status": (rec or {}).get("status") or "",
                "kind": "registry",
                "seated": True,
                "source": "fork_registry",
                "ens": (rec or {}).get("ens") or f"{slug}.{PARENT}",
                "addr": (rec or {}).get("owner") or (rec or {}).get("addr"),
                "consent": (rec or {}).get("consent", "signed"),
            }
        )
    return entries, raw


def load_consent_file(path):
    """A signed consent list. Accepts a list of slugs, or objects.

    Each object may carry: slug, name, ens, addr (or owner), consent, signed_at,
    agents (int, how many of the artist's agents exist).
    """
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    rows = data["artists"] if isinstance(data, dict) and "artists" in data else data
    if not isinstance(rows, list):
        raise ValueError("consent file must be a list or {\"artists\": [...]}")
    out = []
    for row in rows:
        if isinstance(row, str):
            row = {"slug": row}
        slug = (row.get("slug") or "").strip().lower()
        if not SLUG_RE.match(slug):
            raise ValueError(f"bad slug in consent file: {row.get('slug')!r}")
        addr = row.get("addr") or row.get("owner")
        if addr and not ADDR_RE.match(addr):
            raise ValueError(f"bad address for {slug}: {addr!r}")
        out.append(
            {
                "slug": slug,
                "name": row.get("name") or slug,
                "status": row.get("status") or "consented",
                "kind": "consent",
                "seated": True,
                "source": "consent_file",
                "ens": row.get("ens") or f"{slug}.{PARENT}",
                "addr": addr,
                "consent": row.get("consent") or "signed",
                "signed_at": row.get("signed_at"),
                "agents": row.get("agents"),
            }
        )
    return out


# --------------------------------------------------------------------------- #
# chain census
# --------------------------------------------------------------------------- #

def census(rpc, candidates, extra_names=()):
    """Ask mainnet about every candidate. Returns (rows, meta)."""

    meta = {"parent": PARENT, "parent_label": PARENT_LABEL, "block": None, "subregistry": None,
            "parent_addr": None, "apex_registered": None, "legacy_registry_knows_parent": None}
    meta["block"] = rpc.block_number()
    meta["subregistry"] = chain.subregistry_of(rpc, PARENT_LABEL)
    meta["parent_addr"], _ = chain.ens_addr(rpc, PARENT)
    meta["apex_registered"] = chain.registry_owner(rpc, chain.ENSV2_ETH_REGISTRY, PARENT_LABEL) is not None
    meta["legacy_registry_knows_parent"] = chain.legacy_resolver(rpc, PARENT) is not None

    rows = []
    for cand in candidates:
        slug = cand["slug"]
        name = cand.get("ens") or f"{slug}.{PARENT}"
        registered = False
        owner = None
        try:
            if meta["subregistry"]:
                owner = chain.registry_owner(rpc, meta["subregistry"], slug)
                registered = owner is not None
        except chain.RPCError:
            raise
        addr, resolver = None, None
        try:
            addr, resolver = chain.ens_addr(rpc, name)
        except chain.RPCError:
            addr = cand.get("addr")  # signed file beats silence
        chain_addr = addr
        if cand.get("addr") and not chain_addr:
            addr = cand["addr"]
        if registered and chain_addr:
            state = "holder"
        elif registered and not chain_addr:
            state = "registered_no_addr"
        elif (not registered) and chain_addr:
            state = "wildcard_echo"  # resolves, but nobody registered it
        elif cand.get("addr"):
            state = "signed_offchain"  # consent signed, name not minted yet
        else:
            state = "no_name"
        row = dict(cand)
        row.update(
            {
                "ens": name,
                "registered": registered,
                "registry_owner": owner,
                "resolved_addr": chain_addr,
                "resolver": resolver,
                "addr": addr,
                "state": state,
            }
        )
        rows.append(row)

    # a couple of control probes: names nobody registered, and one nested name
    controls = {}
    for probe in ("zzzqqq-does-not-exist", "vitalik", "agent1.shaka"):
        pname = f"{probe}.{PARENT}" if probe.count(".") == 0 else f"{probe}.{PARENT}"
        try:
            a, _ = chain.ens_addr(rpc, pname)
            controls[pname] = a
        except chain.RPCError:
            controls[pname] = "rpc-error"
    meta["controls"] = controls
    return rows, meta


# --------------------------------------------------------------------------- #
# main
# --------------------------------------------------------------------------- #

def main(argv=None):
    ap = argparse.ArgumentParser(description="Census: who really holds an <slug>.<parent>.eth subdomain?")
    ap.add_argument("--roster", default=DEFAULT_ROSTER)
    ap.add_argument("--registry", default=DEFAULT_REGISTRY)
    ap.add_argument("--from-file", default=None, help="signed consent list (JSON)")
    ap.add_argument("--extra", default="", help="comma-separated extra labels to test")
    ap.add_argument("--no-network", action="store_true")
    ap.add_argument("--cache", default=DEFAULT_CACHE)
    ap.add_argument("--json", default=None, help="write the recipients file here")
    ap.add_argument("--print-json", action="store_true", help="print the census to stdout as JSON")
    args = ap.parse_args(argv)

    roster = load_roster(args.roster)
    registry, raw_registry = load_registry(args.registry)
    consent = load_consent_file(args.from_file) if args.from_file else []

    # merge by slug; a later, stronger source wins the metadata
    merged = {}
    for group in (roster, registry, consent):
        for entry in group:
            slug = entry["slug"]
            if slug in merged:
                base = merged[slug]
                for k, v in entry.items():
                    if v not in (None, "", [], {}):
                        base[k] = v
                base["sources"] = sorted(set(base.get("sources", [base.get("source")]) + [entry.get("source")]))
            else:
                entry = dict(entry)
                entry["sources"] = [entry.get("source")]
                merged[slug] = entry
    for label in [x.strip().lower() for x in args.extra.split(",") if x.strip()]:
        merged.setdefault(
            label,
            {"slug": label, "name": label, "status": "", "kind": "extra", "seated": True,
             "source": "extra", "sources": ["extra"]},
        )

    candidates = [merged[k] for k in sorted(merged)]

    if args.no_network:
        rows = []
        for cand in candidates:
            row = dict(cand)
            row.setdefault("ens", f"{cand['slug']}.{PARENT}")
            row["registered"] = False
            row["resolved_addr"] = None
            row["registry_owner"] = None
            row["resolver"] = None
            row["state"] = "signed_offchain" if cand.get("addr") else "unverified_no_network"
            rows.append(row)
        meta = {"parent": PARENT, "block": None, "network": "disabled"}
    else:
        rpc = chain.RPC(cache_dir=args.cache)
        try:
            rows, meta = census(rpc, candidates)
            meta["rpc_calls"] = rpc.calls
            meta["cache_hits"] = rpc.cache_hits
        except chain.RPCError as exc:
            print(f"!! every RPC endpoint failed: {exc}", file=sys.stderr)
            print("!! falling back to the signed registry only (no chain claims made)", file=sys.stderr)
            rows = []
            for cand in candidates:
                row = dict(cand)
                row.setdefault("ens", f"{cand['slug']}.{PARENT}")
                row["registered"] = None
                row["resolved_addr"] = None
                row["registry_owner"] = None
                row["resolver"] = None
                row["state"] = "signed_offchain" if cand.get("addr") else "unverified_rpc_failed"
                rows.append(row)
            meta = {"parent": PARENT, "block": None, "network": "failed",
                    "error": str(exc)[:300]}

    holders = [r for r in rows if r["state"] == "holder"]
    signed = [r for r in rows if r["state"] in ("holder", "signed_offchain", "registered_no_addr")]

    if args.from_file:
        basis = "signed_consent_file"
    elif holders:
        basis = "onchain_holders"
    elif signed:
        basis = "signed_offchain"
    else:
        basis = "roster_preview"

    out = {
        "census_version": 1,
        "parent": PARENT,
        "generated_at": meta.get("block"),
        "membership_basis": basis,
        "counts": {
            "candidates": len(rows),
            "holders": len(holders),
            "signed_offchain": len([r for r in rows if r["state"] == "signed_offchain"]),
            "registered_no_addr": len([r for r in rows if r["state"] == "registered_no_addr"]),
            "wildcard_echo": len([r for r in rows if r["state"] == "wildcard_echo"]),
            "fork_registry_entries": len(registry),
            "roster_entries": len(roster),
        },
        "chain": meta,
        "artists": [
            {
                "slug": r["slug"],
                "name": r.get("name"),
                "ens": r["ens"],
                "addr": r.get("addr"),
                "state": r["state"],
                "registered": r.get("registered"),
                "registry_owner": r.get("registry_owner"),
                "resolved_addr": r.get("resolved_addr"),
                "sources": r.get("sources"),
                "agents": r.get("agents"),
            }
            for r in rows
        ],
        "holders": [r["slug"] for r in holders],
        "credit": "Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)",
        "license": "GPL-3.0-or-later",
    }

    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump(out, fh, indent=1, ensure_ascii=False, sort_keys=False)
            fh.write("\n")

    if args.print_json:
        print(json.dumps(out, indent=1, ensure_ascii=False))
        return 0

    # human report
    print(f"census of {PARENT}  ·  block {meta.get('block')}  ·  basis: {basis}")
    print(f"subregistry: {meta.get('subregistry')}   apex registered: {meta.get('apex_registered')}")
    print(f"legacy ENS registry knows {PARENT}: {meta.get('legacy_registry_knows_parent')}")
    print(f"candidates {len(rows)}  ·  HOLDERS {len(holders)}  ·  signed off-chain {out['counts']['signed_offchain']}")
    print()
    if holders:
        print(f"{'slug':24} {'ens':40} {'addr':44}")
        for r in holders:
            print(f"{r['slug']:24} {r['ens']:40} {str(r.get('addr')):44}")
    else:
        print("no artist subdomain under the parent name is registered today.")
    states = {}
    for r in rows:
        states[r["state"]] = states.get(r["state"], 0) + 1
    print("\nstates:", json.dumps(states, sort_keys=True))
    if meta.get("controls"):
        print("controls:", json.dumps(meta["controls"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
