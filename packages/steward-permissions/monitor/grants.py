# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The grant side: what a human signed, and what "this period" means.

Input is the ERC-7715 permission response (what `getGrantedExecutionPermissions()`
returns), plus optional `expiry` / `createdAt`. Money is an integer in the
token's smallest unit: `parse_amount` rejects fractions rather than rounding.

Where the signed delegation (`context`) is present it is the source of truth for
delegator, delegate, caveats and the period start; disagreements between the
JSON and the chain are reported as notes, never silently resolved.
"""

import re
from dataclasses import dataclass, field

from .abi import DELEGATION_MANAGER, DecodeError, decode_delegation, delegation_hash, unhex

PERIODIC = "erc20-token-periodic"
ALLOWANCE = "erc20-token-allowance"
STREAM = "erc20-token-stream"

# Caveat enforcers on Base that carry a *money* limit. Addresses come from the
# MetaMask/delegation-framework deployment broadcasts (chain 8453), 2026-12-03.
ENFORCER_NAMES = {
    "0x474e3ae7e169e940607cc624da8a15eb120139ab": "ERC20PeriodTransferEnforcer",
    "0xf100b0819427117ecf76ed94b358b1a5b5c6d2fc": "ERC20TransferAmountEnforcer",
    "0x56c97ae02f233b29fa03502ecc0457266d9be00e": "ERC20StreamingEnforcer",
    "0xcdf6ab796408598cea671d79506d7d48e97a5437": "ERC20BalanceChangeEnforcer",
    "0xeaa1be91f0ea417820a765df9c5be542286bffdc": "ERC20MultiOperationIncreaseBalanceEnforcer",
    "0x9bc0faf4aca5ae429f4c06aeeac517520cb16bd9": "NativeTokenPeriodTransferEnforcer",
    "0xd10b97905a320b13a0608f7e9cc506b56747df19": "NativeTokenStreamingEnforcer",
    "0xf71af580b9c3078fbc2bbf16fbb8eed82b330320": "NativeTokenTransferAmountEnforcer",
    "0x4803a326dded6ddbc60e659e5ed12d85c7582811": "NativeTokenPaymentEnforcer",
    "0xe144b0b2618071b4e56f746313528a669c7e65c5": "RedeemerEnforcer",
    "0x1046bb45c8d673d4ea75321280db34899413c069": "TimestampEnforcer",
    "0x04658b29f6b82ed55274221a06fc97d318e25416": "LimitedCallsEnforcer",
}
PERIOD_ENFORCER = "0x474e3ae7e169e940607cc624da8a15eb120139ab"
REDEEMER_ENFORCER = "0xe144b0b2618071b4e56f746313528a669c7e65c5"

_ADDR = re.compile(r"^0x[0-9a-fA-F]{40}$")
_UINT = re.compile(r"^(0x[0-9a-fA-F]+|[0-9]+)$")


class GrantError(ValueError):
    """The grant record is structurally unusable — the monitor must stop, not guess."""


def parse_amount(value, what="amount") -> int:
    """Integer micro-units only. Accepts int, decimal string, or 0x-hex string."""
    if isinstance(value, bool):
        raise GrantError(f"{what}: expected an integer, got a boolean")
    if isinstance(value, int):
        if value < 0:
            raise GrantError(f"{what}: negative ({value})")
        return value
    if isinstance(value, str):
        v = value.strip()
        if not _UINT.match(v):
            raise GrantError(
                f"{what}: {value!r} is not an integer amount — this monitor never "
                "falls back to float money")
        return int(v, 16) if v[:2].lower() == "0x" else int(v)
    raise GrantError(f"{what}: expected int or numeric string, got {type(value).__name__}")


def _addr(value, what) -> str:
    if not isinstance(value, str) or not _ADDR.match(value):
        raise GrantError(f"{what}: not an address: {value!r}")
    return value.lower()


def _chain_id(value) -> int:
    if isinstance(value, str) and value[:2].lower() == "0x":
        return int(value, 16)
    if isinstance(value, int):
        return value
    raise GrantError(f"chainId: expected int or hex string, got {value!r}")


def _expiry_from(rec: dict):
    """expiry may sit at the top level or inside rules:[{type:'expiry',data:{...}}]."""
    if rec.get("expiry") is not None:
        return parse_amount(rec["expiry"], "expiry")
    for rule in rec.get("rules") or []:
        if str(rule.get("type", "")).lower() != "expiry":
            continue
        data = rule.get("data") or {}
        for key in ("timestamp", "expiry", "expiresAt", "expiryTimestamp"):
            if data.get(key) is not None:
                return parse_amount(data[key], f"rules.expiry.{key}")
    return None


@dataclass(frozen=True)
class Grant:
    label: str
    chain_id: int
    delegator: str                 # the human whose money this is (`from`)
    delegate: str                  # the agent that may spend it (`to`)
    permission_type: str
    token: str | None              # ERC-20 contract, None for native
    cap: int | None                # micro-units per period / total / per second
    period_seconds: int | None
    start: int | None              # unix seconds, period 0 begins here
    expiry: int | None
    delegation_manager: str
    context: str | None            # the signed delegation, hex
    start_source: str              # enforcer-terms | grant.startTime | window-start
    caveats: tuple = ()
    delegation_hash: str | None = None
    redeemers: tuple = ()          # addresses the human allowed to redeem (RedeemerEnforcer)
    max_total: int | None = None   # streaming: maxAmount
    initial: int | None = None     # streaming: initialAmount
    decimals: int | None = None
    symbol: str | None = None
    justification: str | None = None
    measurable: bool = True
    notes: tuple = field(default_factory=tuple)

    # -- period maths --------------------------------------------------------
    @property
    def periodic(self) -> bool:
        return self.period_seconds is not None and self.period_seconds > 0

    def period_index(self, ts: int):
        """Which period a timestamp falls in. None before the grant starts."""
        if not self.periodic or self.start is None or ts < self.start:
            return None
        return (ts - self.start) // self.period_seconds

    def period_bounds(self, ts: int):
        """Half-open [lo, hi) in unix seconds for the period containing `ts`.

        Convention: a transfer at exactly `start + k*periodDuration` belongs to
        period k, not k-1 — the boundary is inclusive at the left, exclusive at
        the right, which is what the enforcer's `(timestamp - startDate) / periodDuration`
        arithmetic does.
        """
        idx = self.period_index(ts)
        if idx is None:
            return None
        lo = self.start + idx * self.period_seconds
        return lo, lo + self.period_seconds

    def cap_at(self, ts: int):
        """The cap that applies at `ts` (streams grow), or None if unknown."""
        if self.permission_type == STREAM and self.cap is not None and self.start is not None:
            elapsed = max(0, ts - self.start)
            available = (self.initial or 0) + self.cap * elapsed
            return min(available, self.max_total) if self.max_total is not None else available
        return self.cap

    def scope(self, ts: int):
        """Which slice of time a verdict at `ts` judges: (lo, hi) in seconds.

        periodic -> the current period; allowance -> the whole life so far;
        stream -> the whole life (its cap already grows with `ts`).
        """
        if self.periodic and self.start is not None:
            return self.period_bounds(ts)
        if self.periodic:
            return (0, ts + 1)               # start unknown: judge all we can see
        return (self.start or 0, ts + 1)     # all time so far, as a half-open range

    def describe_period(self, ts: int) -> str:
        b = self.scope(ts)
        if b is None:
            return "not started"
        return f"[{b[0]}, {b[1]})" if self.periodic else f"[{b[0]}, {b[1]}] (all time)"


def parse_grant(rec: dict, index: int = 0) -> Grant:
    """One ERC-7715 permission response record -> Grant. Raises GrantError."""
    if not isinstance(rec, dict):
        raise GrantError(f"grant #{index}: expected an object, got {type(rec).__name__}")
    label = str(rec.get("label") or rec.get("id") or f"grant-{index}")
    notes = []
    perm = rec.get("permission") or {}
    ptype = str(perm.get("type") or rec.get("type") or "").strip()
    if not ptype:
        raise GrantError(f"{label}: no permission.type — cannot know what was signed")
    data = perm.get("data") or rec.get("data") or {}
    delegator = _addr(rec.get("from"), f"{label}.from")
    delegate = _addr(rec.get("to"), f"{label}.to")
    chain_id = _chain_id(rec.get("chainId", rec.get("chain_id")))
    dm = _addr(rec.get("delegationManager") or DELEGATION_MANAGER, f"{label}.delegationManager")

    # the signed delegation, when we have it, is the source of truth
    cav, dhash, context = (), None, None
    if rec.get("context"):
        context = rec["context"]
        try:
            dec = decode_delegation(context)
            cav = tuple({"enforcer": c["enforcer"].lower(), "terms": c["terms"],
                         "args": c["args"]} for c in dec["caveats"])
            dhash = delegation_hash(dec)
            if dec["delegator"].lower() != delegator:
                notes.append("from≠delegation.delegator — measuring the chain's delegator "
                             f"{dec['delegator']}, not the record's {delegator}")
                delegator = dec["delegator"].lower()
            if dec["delegate"].lower() != delegate:
                notes.append("to≠delegation.delegate — the chain says the delegate is "
                             f"{dec['delegate']}, not {delegate}")
                delegate = dec["delegate"].lower()
        except DecodeError as exc:
            notes.append(f"context is not a decodable Delegation ({exc}) — "
                         "redemptions cannot be matched by hash")
            context = None

    native = ptype.startswith("native-")
    token = None
    cap = period = start = None
    initial = max_total = None
    measurable = True

    if ptype in (PERIODIC, STREAM, ALLOWANCE) or native:
        raw_token = data.get("tokenAddress") or data.get("token")
        if raw_token and not native:
            token = _addr(raw_token, f"{label}.tokenAddress")
        elif not native:
            notes.append("no tokenAddress in permission.data — cannot measure transfers")
            measurable = False

    if ptype == PERIODIC or ptype == "native-token-periodic":
        cap = parse_amount(data.get("periodAmount"), f"{label}.periodAmount")
        period = parse_amount(data.get("periodDuration"), f"{label}.periodDuration")
        if period <= 0:
            raise GrantError(f"{label}: periodDuration must be > 0 seconds")
    elif ptype == ALLOWANCE or ptype == "native-token-allowance":
        cap = parse_amount(data.get("allowanceAmount"), f"{label}.allowanceAmount")
    elif ptype == STREAM or ptype == "native-token-stream":
        cap = parse_amount(data.get("amountPerSecond"), f"{label}.amountPerSecond")
        initial = parse_amount(data.get("initialAmount", 0), f"{label}.initialAmount")
        max_total = (parse_amount(data["maxAmount"], f"{label}.maxAmount")
                     if data.get("maxAmount") is not None else None)
    else:
        measurable = False
        notes.append(f"permission type {ptype!r} is not one this monitor parses; "
                     "spend will not be guessed — verdict NO_DATA")
    if native:
        measurable = False
        notes.append("native-token grant: native value moves are invisible in logs "
                     "(they need traces) — spend cannot be measured, only redemptions seen")

    # who may redeem: the RedeemerEnforcer names them, 20 packed bytes each, and a
    # third party doing the redeeming is then a consent, not an anomaly. Measured
    # on Base 2026-12-03: 184 of 212 non-delegate redemptions were named this way.
    redeemers = set()
    for caveat in cav:
        if caveat["enforcer"] != REDEEMER_ENFORCER:
            continue
        raw = unhex(caveat["terms"])
        for i in range(0, len(raw) - 19, 20):
            chunk = raw[i:i + 20]
            if any(chunk):
                redeemers.add("0x" + chunk.hex())
    if redeemers:
        notes.append(f"the signed delegation names {len(redeemers)} allowed redeemer(s); "
                     "a redemption by one of them is consented, not flagged")

    start_source = "unknown"
    for enforcer, terms in [(c["enforcer"], c["terms"]) for c in cav]:
        if enforcer == PERIOD_ENFORCER:
            raw = unhex(terms)
            if len(raw) >= 116:
                start = int.from_bytes(raw[96:128], "big")
                start_source = "enforcer-terms"
    if start is None and data.get("startTime") is not None:
        start = parse_amount(data["startTime"], f"{label}.startTime")
        start_source = "grant.startTime"
    if start is None and ptype in (PERIODIC, "native-token-periodic"):
        notes.append("period start unknown (no enforcer terms, no startTime): the "
                     "whole scanned window is judged as one period, which is the "
                     "harshest honest reading")
        start_source = "window-start"

    if not measurable:
        notes.append("grant is not measurable by this monitor — see above")

    return Grant(
        label=label, chain_id=chain_id, delegator=delegator, delegate=delegate,
        permission_type=ptype, token=token, cap=cap, period_seconds=period or None,
        start=start, expiry=_expiry_from(rec), delegation_manager=dm, start_source=start_source,
        context=context, caveats=cav, delegation_hash=dhash,
        redeemers=tuple(sorted(redeemers)),
        max_total=max_total, initial=initial,
        decimals=rec.get("decimals"), symbol=rec.get("symbol"),
        justification=data.get("justification") or rec.get("justification"),
        measurable=measurable, notes=tuple(notes),
    )


def load_grants(document) -> list:
    """Accepts {'grants': [...]}, a bare list, or a single record."""
    if isinstance(document, dict) and "grants" in document:
        recs = document["grants"]
    elif isinstance(document, list):
        recs = document
    elif isinstance(document, dict):
        recs = [document]
    else:
        raise GrantError("grants file must be an object, a list, or {'grants': [...]}")
    if not isinstance(recs, list):
        raise GrantError("'grants' must be a list")
    return [parse_grant(r, i) for i, r in enumerate(recs)]


def human(amount, decimals) -> str:
    """Display only. The ledger keeps integers; this never feeds a verdict."""
    if amount is None:
        return "?"
    if decimals in (None, ""):
        return f"{amount} (raw units)"
    d = int(decimals)
    if d == 0:
        return str(amount)
    sign = "-" if amount < 0 else ""
    q, r = divmod(abs(amount), 10 ** d)
    return f"{sign}{q}.{str(r).zfill(d)}"
