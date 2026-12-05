# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The arithmetic of the 0.01 % even gift — integers only, exact, deterministic.

Every amount in this module is a whole number of USDC **micro-units**
(1 USDC = 1_000_000 micro, because USDC has 6 decimals). There is not one
float in here, and there never will be: 0.1 + 0.2 != 0.3 is not a bug you can
ship into a payment ledger.

Two primitives do all the work:

    split_equal(total, n, rotate)         equal shares that differ by at most
                                          one micro-unit and sum to `total`
    split_weighted(total, weights, rot)   basis-point splits by largest
                                          remainder, summing to `total` exactly

Everything else — lanes, artist share, compute share, per-agent credit — is
those two applied in a row, so every level of the ledger is exact and the
whole ledger reconciles to the bucket.

GPL-3.0-or-later · Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana
"""

from __future__ import annotations

MICRO = 1_000_000        # micro-units per USDC
BPS = 10_000             # basis points per 100 %
PPM = 1_000_000          # parts per million (not used, kept for readers)


# --------------------------------------------------------------------------- #
# amounts <-> text  (never via float)
# --------------------------------------------------------------------------- #

def parse_amount_to_micro(text, decimals=6):
    """'10000' / '10000.00' / '0.024390' -> integer micro-units.

    Raises ValueError rather than rounding silently: a ledger that rounds its
    own inputs cannot be audited.
    """
    if isinstance(text, bool):
        raise ValueError("bool is not an amount")
    if isinstance(text, int):
        return text * (10 ** decimals)
    s = str(text).strip().replace("_", "").replace(",", "")
    if not s:
        raise ValueError("empty amount")
    neg = s.startswith("-")
    if neg:
        s = s[1:]
    if not s or s.count(".") > 1:
        raise ValueError(f"not an amount: {text!r}")
    whole, _, frac = s.partition(".")
    if whole == "" and frac == "":
        raise ValueError(f"not an amount: {text!r}")
    if not (whole or "").isdigit() and whole != "":
        raise ValueError(f"not an amount: {text!r}")
    if not (frac or "").isdigit() and frac != "":
        raise ValueError(f"not an amount: {text!r}")
    if len(frac) > decimals:
        if int(frac[decimals:] or 0) != 0:
            raise ValueError(
                f"amount {text!r} has more than {decimals} decimals; "
                "USDC cannot express it — refuse rather than round"
            )
        frac = frac[:decimals]
    micro = int(whole or 0) * (10 ** decimals) + int((frac or "").ljust(decimals, "0") or 0)
    return -micro if neg else micro


def format_micro(micro, decimals=6, group=False):
    """Integer micro-units -> '10000.000000'. Exact, no float, no rounding."""
    micro = int(micro)
    sign = "-" if micro < 0 else ""
    micro = abs(micro)
    whole, frac = divmod(micro, 10 ** decimals)
    w = f"{whole:,}" if group else str(whole)
    return f"{sign}{w}.{str(frac).rjust(decimals, '0')}"


def usd(micro, decimals=6):
    return "$" + format_micro(micro, decimals, group=True)


# --------------------------------------------------------------------------- #
# the two primitives
# --------------------------------------------------------------------------- #

def split_equal(total, n, rotate=0):
    """Split `total` micro into `n` whole-micro shares.

    Guarantees:
      * sum(shares) == total                     (exactly, always)
      * max(shares) - min(shares) <= 1           (as equal as integers allow)
      * deterministic: the +1 micro "slips" go to n consecutive indices
        starting at `rotate % n`, so no slug is structurally favoured.
    """
    total = int(total)
    n = int(n)
    if n < 0:
        raise ValueError("n must be >= 0")
    if n == 0:
        if total != 0:
            raise ValueError("cannot split an amount among zero recipients")
        return []
    if total < 0:
        # debts are split the same way; the sign is carried on every share
        return [-x for x in split_equal(-total, n, rotate)]
    base, rem = divmod(total, n)
    shares = [base] * n
    if rem:
        start = int(rotate) % n
        for i in range(rem):
            shares[(start + i) % n] += 1
    assert sum(shares) == total
    assert max(shares) - min(shares) <= 1
    return shares


def split_weighted(total, weights, rotate=0):
    """Split `total` micro by integer `weights` (basis points, slots, anything).

    Largest-remainder method with an exact integer remainder — no floats.
      * sum(parts) == total
      * |part_i - total*w_i/W| < 1 micro
      * ties broken by index, rotated by `rotate` so the same party does not
        always collect the odd micro-unit
    """
    total = int(total)
    weights = [int(w) for w in weights]
    if any(w < 0 for w in weights):
        raise ValueError("weights must be >= 0")
    W = sum(weights)
    if not weights:
        raise ValueError("no weights")
    if W == 0:
        if total != 0:
            raise ValueError("cannot split an amount by zero total weight")
        return [0] * len(weights)
    if total < 0:
        return [-x for x in split_weighted(-total, weights, rotate)]

    parts = [total * w // W for w in weights]
    rem = total - sum(parts)
    if rem:
        # fractional part of each share, scaled by W: (total*w_i) mod W
        order = sorted(
            range(len(weights)),
            key=lambda i: (-(total * weights[i] % W), (i - int(rotate)) % len(weights)),
        )
        for i in order[:rem]:
            parts[i] += 1
    assert sum(parts) == total
    return parts


# --------------------------------------------------------------------------- #
# policy
# --------------------------------------------------------------------------- #

DEFAULT_POLICY = {
    "policy_id": "oso-even-gift-001",
    "version": 1,
    "currency": "USDC",
    "decimals": 6,
    # the 96.30 / 3.69 / 0.01 split, in basis points. Sums to 10 000.
    "split_bps": {"artist_lane": 9630, "steward_compute_lane": 369, "even_gift_lane": 1},
    # how one artist's equal slice is divided
    "artist_share_bps": 7000,      # to the artist's own wallet
    "agent_compute_bps": 3000,     # to the compute meter of their first agents
    "agent_slots": 2,              # "their first 2 agents"
    "agents_present_default": 0,   # no agent is assumed to exist until it does
    "unborn_agent_rule": "escrow_to_artist",
    # membership
    "membership": "registered_slug_subdomain",
    # payout hygiene
    "min_payout_micro": 1000,      # $0.001 — below this, accrue instead of send
    "carry_forward": True,
    "rail": "base_usdc_transfer",
    "rounding": "largest_remainder",
    "rotation": 0,
}

_POLICY_INT_KEYS = (
    "version", "decimals", "artist_share_bps", "agent_compute_bps",
    "agent_slots", "agents_present_default", "min_payout_micro", "rotation",
)


def load_policy(path=None):
    import json
    import os

    policy = json.loads(json.dumps(DEFAULT_POLICY))  # deep copy, no shared state
    if path:
        if not os.path.exists(path):
            raise FileNotFoundError(path)
        with open(path, "r", encoding="utf-8") as fh:
            user = json.load(fh)
        for key, value in user.items():
            if key == "split_bps":
                policy["split_bps"].update(value)
            else:
                policy[key] = value
    return validate_policy(policy)


def validate_policy(policy):
    for key in _POLICY_INT_KEYS:
        if key in policy and not isinstance(policy[key], int):
            raise ValueError(f"policy.{key} must be an integer, got {policy[key]!r}")
    for key in list(policy["split_bps"]):
        policy["split_bps"][key] = int(policy["split_bps"][key])
        if policy["split_bps"][key] < 0:
            raise ValueError(f"policy.split_bps.{key} must be >= 0")
    total = sum(policy["split_bps"].values())
    if total != BPS:
        raise ValueError(f"policy.split_bps must sum to {BPS}, got {total}")
    sub = policy["artist_share_bps"] + policy["agent_compute_bps"]
    if sub != BPS:
        raise ValueError(f"artist_share_bps + agent_compute_bps must be {BPS}, got {sub}")
    if policy["agent_slots"] < 0:
        raise ValueError("agent_slots must be >= 0")
    if policy["agents_present_default"] < 0:
        raise ValueError("agents_present_default must be >= 0")
    if policy["decimals"] != 6:
        raise ValueError("this ledger is USDC-only: decimals must be 6")
    if policy["rounding"] != "largest_remainder":
        raise ValueError("only largest_remainder is implemented (deliberately)")
    if policy["unborn_agent_rule"] not in ("escrow_to_artist", "reallocate_to_artist"):
        raise ValueError("unborn_agent_rule must be escrow_to_artist or reallocate_to_artist")
    return policy
