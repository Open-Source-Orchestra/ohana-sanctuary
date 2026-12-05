# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Just enough ABI for one event, in stdlib Python.

    decode the `RedeemedDelegation` payload = abi.encode(Delegation)
    encode a Delegation again (round-trip proof, and the eth_call cross-check)
    hash a Delegation the way the framework hashes it

The trap this module exists for: because Delegation has dynamic members, the
payload begins with an *offset word* (0x20) pointing at the tuple head, so a
naive decoder reads delegate = 0x…0020. Offsets inside the caveats array are
relative to the array's data area, not to the start of the payload.

Types: src/utils/Types.sol. `signature` and `Caveat.args` are excluded from the
hash, deliberately, as the framework excludes them.
"""

from .keccak import keccak256, selector, text_hash

# --- fixed, verified-on-chain constants -------------------------------------
DELEGATION_MANAGER = "0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3"  # same address on every chain
REDEEMED_DELEGATION_TOPIC = (
    "0x40dadaa36c6c2e3d7317e24757451ffb2d603d875f0ad5e92c5dd156573b1873")
TRANSFER_TOPIC = (
    "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef")

DELEGATION_TYPEHASH_STR = (
    "Delegation(address delegate,address delegator,bytes32 authority,"
    "Caveat[] caveats,uint256 salt)Caveat(address enforcer,bytes terms)")
CAVEAT_TYPEHASH_STR = "Caveat(address enforcer,bytes terms)"

GET_DELEGATION_HASH_SIG = (
    "getDelegationHash((address,address,bytes32,(address,bytes,bytes)[],uint256,bytes))")

DELEGATION_TUPLE = "(address,address,bytes32,(address,bytes,bytes)[],uint256,bytes)"


class DecodeError(ValueError):
    """Raised when bytes are not a Delegation we understand. Never guessed past."""


def _hex(b: bytes) -> str:
    return "0x" + b.hex()


def unhex(value) -> bytes:
    if isinstance(value, bytes):
        return value
    if not isinstance(value, str):
        raise DecodeError(f"expected hex string, got {type(value).__name__}")
    v = value.strip()
    if v[:2].lower() == "0x":
        v = v[2:]
    if len(v) % 2:
        v = "0" + v
    try:
        return bytes.fromhex(v)
    except ValueError as exc:
        raise DecodeError(f"bad hex: {value!r}") from exc


def _uint(word: bytes) -> int:
    return int.from_bytes(word, "big")


def _word(data: bytes, i: int) -> bytes:
    if i < 0 or len(data) < (i + 1) * 32:
        raise DecodeError(f"data too short: word {i} of {len(data) // 32}")
    return data[i * 32:(i + 1) * 32]


def _addr(word: bytes) -> str:
    # high 12 bytes must be zero for a well-formed address word
    if int.from_bytes(word[:12], "big") != 0:
        raise DecodeError("dirty address word (high bytes set)")
    return _hex(word[12:])


def _dyn(data: bytes, offset: int) -> bytes:
    """`bytes`/array whose length word sits at absolute `offset`."""
    n = _uint(_word(data, offset // 32))
    start = offset + 32
    end = start + n
    if end > len(data):
        raise DecodeError(f"dynamic member at {offset} claims {n} bytes, past end")
    return data[start:end]


def address_word(addr: str) -> bytes:
    b = unhex(addr)
    if len(b) != 20:
        raise DecodeError(f"not a 20-byte address: {addr!r}")
    return b"\x00" * 12 + b


def uint_word(value: int) -> bytes:
    if not 0 <= value < 1 << 256:
        raise DecodeError(f"uint256 out of range: {value}")
    return value.to_bytes(32, "big")


# --- decode -----------------------------------------------------------------

def decode_delegation(payload) -> dict:
    """Decode abi.encode(Delegation) (or the head, without the leading 0x20)."""
    data = unhex(payload)
    if len(data) < 32:
        raise DecodeError("payload shorter than one word")
    base = _uint(_word(data, 0))
    if base % 32 or base + 6 * 32 > len(data):
        raise DecodeError(f"implausible top-level offset {base} — not a Delegation")
    head = data[base:]
    delegate, delegator = _addr(_word(head, 0)), _addr(_word(head, 1))
    authority = _word(head, 2)
    caveats_off, salt, sig_off = _uint(_word(head, 3)), _uint(_word(head, 4)), _uint(_word(head, 5))
    arr = head[caveats_off:]
    n = _uint(_word(arr, 0))
    if n > 64:
        raise DecodeError(f"implausible caveat count {n}")
    items = []
    for i in range(n):
        # element offsets are relative to the array's data area (after the length)
        body = arr[32 + _uint(_word(arr, 1 + i)):]
        enforcer = _addr(_word(body, 0))
        terms = _dyn(body, _uint(_word(body, 1)))
        args = _dyn(body, _uint(_word(body, 2)))
        items.append({"enforcer": enforcer, "terms": _hex(terms), "args": _hex(args)})
    return {
        "delegate": delegate,
        "delegator": delegator,
        "authority": _hex(authority),
        "caveats": items,
        "salt": salt,
        "signature": _hex(_dyn(head, sig_off)),
    }


def encode_delegation(dec: dict) -> bytes:
    """abi.encode(Delegation) — the exact bytes the manager would be handed."""
    cav = dec["caveats"]
    blobs = []
    for c in cav:
        terms, args = unhex(c["terms"]), unhex(c["args"])
        tp = terms + b"\x00" * ((32 - len(terms) % 32) % 32)
        ap = args + b"\x00" * ((32 - len(args) % 32) % 32)
        blobs.append(
            address_word(c["enforcer"])
            + uint_word(0x60)                 # terms sit at +96 (three head words)
            + uint_word(0x60 + 32 + len(tp))  # args sit after the terms
            + uint_word(len(terms)) + tp
            + uint_word(len(args)) + ap
        )
    arr = uint_word(len(cav)) + b"".join(
        uint_word(32 * len(cav) + sum(len(b) for b in blobs[:i])) for i in range(len(cav))
    ) + b"".join(blobs)
    sig = unhex(dec["signature"])
    sigp = sig + b"\x00" * ((32 - len(sig) % 32) % 32)
    head = (
        address_word(dec["delegate"])
        + address_word(dec["delegator"])
        + unhex(dec["authority"]).rjust(32, b"\x00")
        + uint_word(6 * 32)                 # caveats array starts right after the head
        + uint_word(dec["salt"])
        + uint_word(6 * 32 + len(arr))      # signature after the caveats array
        + arr
        + uint_word(len(sig)) + sigp
    )
    return uint_word(32) + head             # top-level offset to the tuple


# --- hash -------------------------------------------------------------------

def caveat_hash(enforcer: str, terms) -> bytes:
    return keccak256(text_hash(CAVEAT_TYPEHASH_STR) + address_word(enforcer)
                     + keccak256(unhex(terms)))


def delegation_hash(dec: dict) -> str:
    """keccak256(abi.encode(DELEGATION_TYPEHASH, delegate, delegator, authority,
    caveatsHash, salt)) — `Caveat.args` is deliberately excluded, as the
    framework excludes it. Cross-checked against the live DelegationManager's
    own getDelegationHash() in tests/ and in proof/DRILL.md.
    """
    caveats_hash = keccak256(b"".join(caveat_hash(c["enforcer"], c["terms"])
                                      for c in dec["caveats"]))
    return _hex(keccak256(
        text_hash(DELEGATION_TYPEHASH_STR)
        + address_word(dec["delegate"])
        + address_word(dec["delegator"])
        + unhex(dec["authority"]).rjust(32, b"\x00")
        + caveats_hash
        + uint_word(dec["salt"])
    ))


def get_delegation_hash_calldata(payload) -> str:
    """eth_call data for the manager's own getDelegationHash(Delegation).

    Accepts a decoded record (re-encoded here) or the raw hex payload. Note the
    calldata is selector ‖ abi.encode(Delegation) — byte-identical to the event
    payload, because a single dynamic struct argument is encoded the same way.
    """
    raw = encode_delegation(payload) if isinstance(payload, dict) else unhex(payload)
    return selector(GET_DELEGATION_HASH_SIG) + raw.hex()


# --- events -----------------------------------------------------------------

def topic_address(topic: str) -> str:
    raw = unhex(topic)
    if len(raw) != 32:
        raise DecodeError("topic is not 32 bytes")
    return _hex(raw[12:])


def _log_ts(log: dict):
    """Base's public nodes attach `blockTimestamp`; most nodes do not.

    Used as a free hint so the reconciler does not need one eth_getBlockByNumber
    per transfer. When absent, the caller resolves the block the honest way and
    the receipt records which happened (see cli.py).
    """
    raw = log.get("blockTimestamp")
    return int(raw, 16) if isinstance(raw, str) else None


def decode_redeemed_log(log: dict) -> dict:
    """One RedeemedDelegation log -> a flat, JSON-friendly record."""
    topics = log.get("topics") or []
    if len(topics) < 3:
        raise DecodeError(f"RedeemedDelegation needs 3 topics, got {len(topics)}")
    if topics[0].lower() != REDEEMED_DELEGATION_TOPIC:
        raise DecodeError(f"not a RedeemedDelegation log: topic0={topics[0]}")
    dec = decode_delegation(log["data"])
    return {
        "root_delegator": topic_address(topics[1]),
        "redeemer": topic_address(topics[2]),
        "delegation_hash": delegation_hash(dec),
        "delegate": dec["delegate"],
        "delegator": dec["delegator"],
        "authority": dec["authority"],
        "caveats": dec["caveats"],
        "salt": dec["salt"],
        "signature": dec["signature"],
        "tx_hash": log["transactionHash"].lower(),
        "block": int(log["blockNumber"], 16),
        "log_index": int(log["logIndex"], 16),
        "block_ts": _log_ts(log),
        "address": log["address"].lower(),
        "payload": _hex(unhex(log["data"])),
    }


def decode_transfer_log(log: dict) -> dict:
    """One ERC-20 Transfer log -> {token, from, to, value, tx, block, log_index}."""
    topics = log.get("topics") or []
    if len(topics) < 3 or topics[0].lower() != TRANSFER_TOPIC:
        raise DecodeError("not an ERC-20 Transfer log")
    data = unhex(log["data"])
    if len(topics) >= 4:                      # value indexed (some tokens)
        value = int(topics[3], 16)
    else:
        if len(data) < 32:
            raise DecodeError("Transfer without a value")
        value = _uint(data[:32])
    return {
        "token": log["address"].lower(),
        "from": topic_address(topics[1]),
        "to": topic_address(topics[2]),
        "value": value,
        "tx_hash": log["transactionHash"].lower(),
        "block": int(log["blockNumber"], 16),
        "log_index": int(log["logIndex"], 16),
        "block_ts": _log_ts(log),
    }
