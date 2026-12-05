# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Scanning a window: two log queries, joined by transaction hash.

    RedeemedDelegation on the DelegationManager   -> what was authorised
    ERC-20 Transfer for each (token, delegator)   -> what actually moved

The redemption event carries no amount. A monitor that reads a number out of the
first query is measuring the wrong thing; the money is in the second, and the
transaction hash is the only join key the two share.

Nothing here decides anything — reconcile.py does that.
"""

from dataclasses import dataclass

from .abi import (DELEGATION_MANAGER, REDEEMED_DELEGATION_TOPIC, TRANSFER_TOPIC,
                  decode_redeemed_log, decode_transfer_log)
from .chain import MonitorError

MAX_BLOCKS_HARD_CAP = 50_000     # one run never scans more than this
DEFAULT_MAX_BLOCKS = 20_000


@dataclass(frozen=True)
class Window:
    chain: str
    chain_id: int
    from_block: int
    to_block: int
    from_ts: int
    to_ts: int
    head: int

    @property
    def blocks(self) -> int:
        return self.to_block - self.from_block + 1


def resolve_window(chain, blocks=None, from_block=None, to_block=None,
                   max_blocks=MAX_BLOCKS_HARD_CAP) -> Window:
    """Turn "last N blocks" or an explicit range into a Window. Never truncates silently."""
    head = chain.block_number()
    if from_block is not None or to_block is not None:
        end = head if to_block is None else int(to_block)
        start = end - 4_999 if from_block is None else int(from_block)
    else:
        n = DEFAULT_MAX_BLOCKS if blocks is None else int(blocks)
        if n <= 0:
            raise MonitorError(f"--blocks must be positive, got {n}")
        end = head
        start = end - n + 1
    if start < 0:
        start = 0
    if end > head:
        end = head
    if end < start:
        raise MonitorError(f"empty block range {start}..{end}")
    span = end - start + 1
    if span > max_blocks:
        raise MonitorError(
            f"refusing to scan {span:,} blocks in one run (hard cap {max_blocks:,}). "
            "Lower --blocks or raise --max-blocks deliberately.")
    return Window(chain=chain.name, chain_id=chain.chain_id, from_block=start,
                  to_block=end, from_ts=chain.block_timestamp(start),
                  to_ts=chain.block_timestamp(end), head=head)


def scan_redemptions(chain, window: Window, manager=DELEGATION_MANAGER) -> list:
    """Every RedeemedDelegation on `manager` inside the window, decoded."""
    logs = chain.get_logs(manager, [REDEEMED_DELEGATION_TOPIC],
                          window.from_block, window.to_block)
    out = []
    for log in logs:
        try:
            out.append(decode_redeemed_log(log))
        except ValueError as exc:
            raise MonitorError(f"could not decode redemption log "
                               f"{log.get('transactionHash')}: {exc}") from exc
    return out


def scan_transfers(chain, window: Window, token: str, delegator: str) -> list:
    """ERC-20 Transfers *out of* `delegator` for `token` inside the window."""
    topic_from = "0x" + "00" * 12 + delegator.lower()[2:]
    logs = chain.get_logs(token, [TRANSFER_TOPIC, topic_from],
                          window.from_block, window.to_block)
    out = []
    for log in logs:
        try:
            t = decode_transfer_log(log)
        except ValueError as exc:
            raise MonitorError(f"could not decode Transfer log "
                               f"{log.get('transactionHash')}: {exc}") from exc
        if t["from"] == delegator.lower():
            out.append(t)
    return out


def collect(chain, window: Window, grants) -> dict:
    """Everything the reconciler needs, plus a note of what was asked for."""
    redemptions = scan_redemptions(chain, window)
    pairs, transfers, errors = {}, [], []
    for g in grants:
        if g.token is None:
            continue
        key = (g.token, g.delegator)
        if key in pairs:
            continue
        pairs[key] = True
        try:
            transfers.extend(scan_transfers(chain, window, g.token, g.delegator))
        except MonitorError as exc:      # a token whose logs we cannot read
            errors.append({"token": g.token, "delegator": g.delegator, "error": str(exc)})
    return {"redemptions": redemptions, "transfers": transfers,
            "transfer_errors": errors,
            "queried_pairs": sorted([list(k) for k in pairs])}
