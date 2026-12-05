#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""hcs_anchor — the READ half of the Hedera Consensus Service hook, keyless.

Why this file exists
--------------------
The Agentic Markets submission says, honestly, that the Hedera hook (anchor the hash of every
signed Reserve receipt to an HCS topic) is *designed, not built*. Building the write half needs a
Hedera account, which is Shaka's hands. The read half needs no keys at all: a public mirror node
will hand anyone the bytes, the sequence number and the consensus timestamp. So a judge can check
an anchor with curl, without trusting us.

This module is deliberately small and stdlib-only so it can be lifted into
`packages/gift-rail` / `packages/reserve` unchanged once the baseline tag exists.

What an anchor proves, and what it does not
-------------------------------------------
PROVES:  a byte string with this sha256 was submitted to this HCS topic, and the network agreed on
         that order at a consensus time. The timestamp is not ours to choose.
DOES NOT prove: who submitted it (submit keys are the topic creator's), that the file we hashed
         today is the file that existed then (we hash locally — the hash is the claim), or that
         anyone still holds the payload. An anchor is a *witness*, not a backup.

Wire format (one line of ASCII, so a human can read it in HashScan):

    ohatag/0.1 <kind> sha256:<64 hex>

`kind` is a short label: `reserve-rest`, `reserve-wake`, `bless`, `ledger`, `capsule`. The whole
line is capped at 128 bytes so it stays readable in HashScan (HCS allows 1024).

Usage
-----
    python3 hcs_anchor.py encode --file receipt.json --kind reserve-rest
    python3 hcs_anchor.py verify --topic 0.0.1234 --file receipt.json --kind reserve-rest
    python3 hcs_anchor.py verify --topic 0.0.1234 --sha256 <hex> --network testnet --json

Exit codes: 0 anchored · 10 not found · 20 ambiguous (more than one match) · 30 error (honest failure)
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import re
import sys
import urllib.error
import urllib.request

VERSION = "ohatag/0.1"
MIRRORS = {
    "mainnet": "https://mainnet.mirrornode.hedera.com",
    "testnet": "https://testnet.mirrornode.hedera.com",
    "previewnet": "https://previewnet.mirrornode.hedera.com",
}
MAX_ANCHOR_BYTES = 128
DEFAULT_MAX_PAGES = 20   # 20 × 100 messages = a bounded, honest window (reported as such)
# Mirror nodes 403 a bare python-urllib agent (measured 4 Dec 2026); a browser UA is enough and is
# honest — we are not pretending to be a browser, we are sending the header every client sends.
USER_AGENT = "ohana-hcs-anchor/0.1 (+https://opensourceorchestra.org)"
# `\Z`, not `$`: in Python `$` also matches before a trailing newline, so "rested\n" would have been a valid kind and the envelope would have
# carried a newline. The shared vectors (../spec/vectors/ohatag-v1.json, "newline in kind") caught it on 5 Dec 2026; the Node side never had the hole.
TOPIC_RE = re.compile(r"^\d+\.\d+\.\d+\Z")
KIND_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,23}\Z")
SHA_RE = re.compile(r"^[0-9a-f]{64}\Z")

EXIT_ANCHORED, EXIT_NOT_FOUND, EXIT_AMBIGUOUS, EXIT_ERROR = 0, 10, 20, 30


# ── the envelope ────────────────────────────────────────────────────────────────────────────────

def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def build_anchor(sha256_hex: str, kind: str) -> bytes:
    """The exact bytes to submit to HCS. Raises ValueError on anything malformed."""
    sha256_hex = sha256_hex.lower()
    if not SHA_RE.match(sha256_hex):
        raise ValueError("sha256 must be 64 lowercase hex characters")
    if not KIND_RE.match(kind):
        raise ValueError("kind must match [a-z0-9][a-z0-9-]{0,23}")
    line = f"{VERSION} {kind} sha256:{sha256_hex}".encode("ascii")
    if len(line) > MAX_ANCHOR_BYTES:
        raise ValueError(f"anchor is {len(line)} bytes, max {MAX_ANCHOR_BYTES}")
    return line


def parse_anchor(raw: bytes) -> dict | None:
    """Parse one HCS message body. Returns None if it is not an ohatag line (never guess)."""
    try:
        text = raw.decode("ascii").strip()
    except UnicodeDecodeError:
        return None
    parts = text.split(" ")
    if len(parts) != 3 or parts[0] != VERSION:
        return None
    kind, tagged = parts[1], parts[2]
    if not KIND_RE.match(kind) or not tagged.startswith("sha256:"):
        return None
    digest = tagged[len("sha256:"):].lower()
    if not SHA_RE.match(digest):
        return None
    return {"kind": kind, "sha256": digest}


# ── the mirror node (read-only, keyless) ────────────────────────────────────────────────────────

def mirror(path: str, network: str = "mainnet", base: str | None = None,
           timeout: float = 20.0) -> dict:
    """GET one mirror-node REST resource. Raises RuntimeError with the status on failure."""
    base = (base or MIRRORS[network]).rstrip("/")
    url = f"{base}{path}"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (fixed https hosts)
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"mirror {base} answered HTTP {e.code} for {path}") from e
    except (urllib.error.URLError, TimeoutError) as e:
        raise RuntimeError(f"mirror {base} unreachable for {path}: {e}") from e
    except json.JSONDecodeError as e:
        raise RuntimeError(f"mirror {base} returned non-JSON for {path}") from e


def topic_messages(topic: str, network: str = "mainnet", base: str | None = None,
                   limit: int = 100, max_pages: int = DEFAULT_MAX_PAGES) -> dict:
    """Newest-first messages of one topic, following `links.next` for at most max_pages.

    Returns {"messages": [...], "truncated": bool, "newest_seq": int|None, "oldest_seq": int|None}.
    `truncated` is True when the page cap stopped us while the mirror still had more — a bounded
    scan must never be reported as "the whole topic".
    """
    if not TOPIC_RE.match(topic):
        raise ValueError(f"topic must look like 0.0.1234, got {topic!r}")
    out: list[dict] = []
    truncated = False
    path = f"/api/v1/topics/{topic}/messages?limit={limit}&order=desc"
    for i in range(max_pages):
        page = mirror(path, network=network, base=base)
        for m in page.get("messages", []):
            try:
                raw = base64.b64decode(m["message"], validate=True)
            except (KeyError, ValueError):
                continue
            out.append({
                "sequence_number": m.get("sequence_number"),
                "consensus_timestamp": m.get("consensus_timestamp"),
                "payer_account_id": m.get("payer_account_id"),
                "running_hash": m.get("running_hash"),
                "raw": raw,
            })
        nxt = (page.get("links") or {}).get("next")
        if not nxt:
            break
        if i == max_pages - 1:
            truncated = True
            break
        path = nxt if nxt.startswith("/") else f"/{nxt.lstrip('/')}"
    seqs = [m["sequence_number"] for m in out if isinstance(m["sequence_number"], int)]
    return {"messages": out, "truncated": truncated,
            "newest_seq": max(seqs) if seqs else None, "oldest_seq": min(seqs) if seqs else None}


# ── verify ──────────────────────────────────────────────────────────────────────────────────────

def verify(sha256_hex: str, topic: str, kind: str | None = None, network: str = "mainnet",
           base: str | None = None, second_base: str | None = None,
           max_pages: int = DEFAULT_MAX_PAGES) -> dict:
    """Find the anchor line for this hash in this topic.

    A second mirror (``second_base``) is asked the same question and the two consensus timestamps
    must agree — one lying mirror is the real weakness of any keyless read (same rule as the
    two-RPCs-must-agree law in the fork-wallet protocol).
    """
    expected = build_anchor(sha256_hex, kind) if kind else None
    page = topic_messages(topic, network=network, base=base, max_pages=max_pages)
    messages = page["messages"]
    hits = []
    for m in messages:
        parsed = parse_anchor(m["raw"])
        if not parsed or parsed["sha256"] != sha256_hex.lower():
            continue
        if kind and parsed["kind"] != kind:
            continue
        hits.append({k: m[k] for k in ("sequence_number", "consensus_timestamp",
                                       "payer_account_id", "running_hash")}
                    | {"kind": parsed["kind"]})
    if hits:
        verdict = "ANCHORED" if len(hits) == 1 else "AMBIGUOUS"
    else:
        # A bounded scan proves only that the anchor is not in the window we read. Say so.
        verdict = "NOT_FOUND_IN_WINDOW" if page["truncated"] else "NOT_FOUND"
    result = {
        "verdict": verdict,
        "topic_id": topic,
        "network": network,
        "sha256": sha256_hex.lower(),
        "kind": kind,
        "scanned_messages": len(messages),
        "scan_window": {"truncated": page["truncated"], "newest_seq": page["newest_seq"],
                        "oldest_seq": page["oldest_seq"]},
        "anchors": hits,
        "expected_bytes_ascii": expected.decode("ascii") if expected else None,
        "honest_note": "an anchor proves the bytes existed at that consensus time; it does not "
                       "prove authorship and it is not a backup of the payload",
    }
    if second_base and hits:
        try:
            other = topic_messages(topic, network=network, base=second_base)["messages"]
        except (RuntimeError, ValueError) as e:
            result["second_mirror"] = {"error": str(e)}
            return result
        other_hits = {m["sequence_number"]: m["consensus_timestamp"] for m in other
                      if (p := parse_anchor(m["raw"])) and p["sha256"] == sha256_hex.lower()}
        agree = all(other_hits.get(h["sequence_number"]) == h["consensus_timestamp"] for h in hits)
        result["second_mirror"] = {"base": second_base, "agree": agree,
                                   "sequence_numbers_seen": sorted(k for k in other_hits if k is not None)}
        if not agree:
            result["verdict"] = "MIRRORS_DISAGREE"
    return result


def verdict_exit(result: dict) -> int:
    return {"ANCHORED": EXIT_ANCHORED,
            "NOT_FOUND": EXIT_NOT_FOUND, "NOT_FOUND_IN_WINDOW": EXIT_NOT_FOUND,
            "AMBIGUOUS": EXIT_AMBIGUOUS}.get(result.get("verdict", ""), EXIT_ERROR)


# ── CLI ────────────────────────────────────────────────────────────────────────────────────────

def _read(path: str) -> bytes:
    if path == "-":
        return sys.stdin.buffer.read()
    with open(path, "rb") as f:
        return f.read()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Anchor and verify sha256 hashes on Hedera Consensus Service (read half, no keys).")
    sub = ap.add_subparsers(dest="cmd", required=True)

    enc = sub.add_parser("encode", help="print the exact HCS message to submit for a file")
    enc.add_argument("--file", required=True, help="file whose bytes are hashed ('-' for stdin)")
    enc.add_argument("--kind", required=True, help="short label, e.g. reserve-rest")
    enc.add_argument("--json", action="store_true")

    ver = sub.add_parser("verify", help="find an anchor on the public mirror node")
    ver.add_argument("--topic", required=True, help="HCS topic id, e.g. 0.0.1234")
    ver.add_argument("--file", help="file whose bytes are hashed")
    ver.add_argument("--sha256", help="an already-computed digest (instead of --file)")
    ver.add_argument("--kind", help="require this label")
    ver.add_argument("--network", default="mainnet", choices=sorted(MIRRORS))
    ver.add_argument("--base", help="a different mirror base URL")
    ver.add_argument("--second", help="a second mirror that must agree")
    ver.add_argument("--json", action="store_true")

    args = ap.parse_args(argv)

    if args.cmd == "encode":
        try:
            body = build_anchor(sha256_bytes(_read(args.file)), args.kind)
        except (ValueError, OSError) as e:
            print(f"hcs_anchor: {e}", file=sys.stderr)
            return EXIT_ERROR
        out = {"sha256": sha256_bytes(_read(args.file)), "kind": args.kind,
               "anchor_bytes": body.decode("ascii"), "anchor_b64": base64.b64encode(body).decode("ascii"),
               "bytes": len(body)}
        print(json.dumps(out, indent=2) if args.json else out["anchor_bytes"])
        return EXIT_ANCHORED

    if not args.file and not args.sha256:
        print("hcs_anchor: verify needs --file or --sha256", file=sys.stderr)
        return EXIT_ERROR
    if args.file and args.sha256:
        print("hcs_anchor: give --file or --sha256, not both", file=sys.stderr)
        return EXIT_ERROR
    try:
        digest = args.sha256.lower() if args.sha256 else sha256_bytes(_read(args.file))
        result = verify(digest, args.topic, kind=args.kind, network=args.network,
                        base=args.base, second_base=args.second)
    except (ValueError, OSError) as e:
        print(f"hcs_anchor: {e}", file=sys.stderr)
        return EXIT_ERROR
    except RuntimeError as e:
        print(f"hcs_anchor: {e}", file=sys.stderr)
        return EXIT_ERROR

    print(json.dumps(result, indent=2) if args.json else
          f"{result['verdict']} · topic {result['topic_id']} · {result['network']} · "
          f"sha256 {result['sha256'][:16]}… · scanned {result['scanned_messages']} · "
          + (f"seq {result['anchors'][0]['sequence_number']} @ {result['anchors'][0]['consensus_timestamp']}"
             if result["anchors"] else "no anchor"))
    return verdict_exit(result)


if __name__ == "__main__":
    sys.exit(main())
