# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Read-only Ethereum mainnet helpers for the 0.01 even-gift census.

Stdlib only (urllib, json, hashlib, time). No keys, no transactions, no writes
to any chain: every call here is `eth_call` / `eth_getCode` / `eth_blockNumber`.

What it does
------------
* keccak-256 (pure Python, see keccak.py) and the ENS namehash.
* DNS wire encoding of a name (what ENSIP-10 `resolve(bytes,bytes)` expects).
* `UniversalResolver.resolve(name, call)` -> (resolver_address, returndata).
  This is the wildcard-aware, ENSv2-aware path: it is what a wallet does.
* `Subregistry.findOwner(label)` / `.getResolver(label)` -> is the label really
  registered under the parent name, or is the address we saw a wildcard echo?

Endpoints are tried in order, with exponential backoff on 4xx/5xx/timeouts.
Public RPCs rate-limit; the client sleeps between calls and caches results.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from keccak import keccak256  # noqa: E402

# --------------------------------------------------------------------------- #
# chain constants (Ethereum mainnet, read-only)
# --------------------------------------------------------------------------- #

RPCS = [
    "https://ethereum-rpc.publicnode.com",
    "https://eth.drpc.org",
    "https://1rpc.io/eth",
    "https://gateway.tenderly.co/public/mainnet",
    "https://eth-mainnet.public.blastapi.io",
    "https://rpc.flashbots.net",
]

# ENSIP-10 universal resolver (mainnet)
UNIVERSAL_RESOLVER = "0xE4Acdd618deED4e6d2f03b9bf62dc6118FC9A4da"
# legacy ENS registry — kept for the sanity check (it does NOT know v2 names)
LEGACY_REGISTRY = "0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e"
# ENSv2 ETHRegistry — address as the ʻohana recorded it on 8 Nov 2026 (live on mainnet since 27 Oct 2026); verify against the ENS documentation (https://docs.ens.domains/) before relying on it
ENSV2_ETH_REGISTRY = "0xf60aba43e1f7f3dab1186ff03b561401c9df85e2"

SEL_RESOLVE = keccak256(b"resolve(bytes,bytes)")[:4]
SEL_ADDR = keccak256(b"addr(bytes32)")[:4]
SEL_RESOLVER = keccak256(b"resolver(bytes32)")[:4]
SEL_FIND_OWNER = keccak256(b"findOwner(string)")[:4]
SEL_FIND_EXPIRY = keccak256(b"findExpiry(string)")[:4]
SEL_GET_SUBREGISTRY = keccak256(b"getSubregistry(string)")[:4]
SEL_GET_RESOLVER = keccak256(b"getResolver(string)")[:4]


# --------------------------------------------------------------------------- #
# RPC client
# --------------------------------------------------------------------------- #

class RPCError(RuntimeError):
    pass


class RPC:
    """Tiny JSON-RPC client with endpoint fallback, backoff and a disk cache."""

    def __init__(self, urls=None, cache_dir=None, pause=0.12, attempts=2, verbose=False):
        self.urls = list(urls or RPCS)
        self.cache_dir = cache_dir
        self.pause = pause
        self.attempts = attempts
        self.verbose = verbose
        self.calls = 0
        self.cache_hits = 0
        if cache_dir:
            os.makedirs(cache_dir, exist_ok=True)

    # -- cache ------------------------------------------------------------- #
    def _cache_path(self, method, params):
        key = json.dumps([method, params], sort_keys=True, separators=(",", ":"))
        return os.path.join(self.cache_dir, hashlib.sha256(key.encode()).hexdigest() + ".json")

    def _cache_get(self, method, params):
        if not self.cache_dir:
            return None
        p = self._cache_path(method, params)
        if os.path.exists(p):
            try:
                with open(p, "r", encoding="utf-8") as fh:
                    self.cache_hits += 1
                    return json.load(fh)["result"]
            except Exception:
                return None
        return None

    def _cache_put(self, method, params, result):
        if not self.cache_dir:
            return
        tmp = self._cache_path(method, params) + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump({"method": method, "params": params, "result": result}, fh)
        os.replace(tmp, self._cache_path(method, params))

    # -- call -------------------------------------------------------------- #
    def call(self, method, params, allow_error=False):
        if os.environ.get("OHANA_LIVE") != "1":   # live reads are OFF by default (keyless, read-only, still a network call): the tests never set it
            raise RPCError("live RPC reads are off by default: set OHANA_LIVE=1 to read a public endpoint")
        cached = self._cache_get(method, params)
        if cached is not None:
            if isinstance(cached, dict) and "__error__" in cached:
                if allow_error:
                    return cached["__error__"]
                raise RPCError(cached["__error__"])
            return cached

        last = None
        for url in self.urls:
            for attempt in range(self.attempts):
                try:
                    body = json.dumps(
                        {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
                    ).encode()
                    req = urllib.request.Request(
                        url,
                        data=body,
                        headers={
                            "Content-Type": "application/json",
                            "User-Agent": "oso-even-gift-census/1.0 (read-only)",
                        },
                    )
                    with urllib.request.urlopen(req, timeout=30) as resp:
                        payload = json.load(resp)
                    self.calls += 1
                    if "error" in payload:
                        err = payload["error"]
                        msg = json.dumps(err)[:300]
                        # a revert is a legitimate answer for ENS lookups
                        if allow_error:
                            self._cache_put(method, params, {"__error__": msg})
                            return msg
                        last = RPCError(msg)
                        break  # try the next endpoint
                    result = payload.get("result")
                    self._cache_put(method, params, result)
                    if self.pause:
                        time.sleep(self.pause)
                    return result
                except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError) as exc:
                    last = exc
                    time.sleep(min(2.0, 0.4 * (attempt + 1) * (attempt + 1)))
        raise RPCError(f"{method} failed on every endpoint: {last}")

    # -- helpers ----------------------------------------------------------- #
    def eth_call(self, to, data: bytes, allow_error=False):
        return self.call(
            "eth_call", [{"to": to, "data": "0x" + data.hex()}, "latest"], allow_error=allow_error
        )

    def block_number(self):
        return int(self.call("eth_blockNumber", []), 16)

    def code(self, address, block="latest"):
        return self.call("eth_getCode", [address, block])


# --------------------------------------------------------------------------- #
# ABI helpers (just enough: strings, bytes32, address)
# --------------------------------------------------------------------------- #

def abi_encode_string_call(selector: bytes, text: str) -> bytes:
    raw = text.encode()
    padded = raw + b"\x00" * ((-len(raw)) % 32)
    return selector + (32).to_bytes(32, "big") + len(raw).to_bytes(32, "big") + padded


def abi_word_to_address(word: bytes) -> str:
    return "0x" + word[12:32].hex()


def abi_decode_address(ret: str):
    """Decode a single address word. The zero address means "no answer"."""
    if not ret or ret in ("0x", "0x0"):
        return None
    raw = bytes.fromhex(ret[2:])
    if len(raw) < 32:
        return None
    addr = abi_word_to_address(raw[:32])
    if int(addr, 16) == 0:
        return None
    return addr


# --------------------------------------------------------------------------- #
# ENS: namehash, DNS encoding, resolution
# --------------------------------------------------------------------------- #

def namehash(name: str) -> bytes:
    """EIP-137 namehash. `namehash('')` is 32 zero bytes."""
    node = b"\x00" * 32
    labels = [lab for lab in (name or "").lower().split(".") if lab]
    for label in reversed(labels):
        node = keccak256(node + keccak256(label.encode()))
    return node


def dns_encode(name: str) -> bytes:
    out = b""
    for label in (name or "").lower().split("."):
        if not label:
            continue
        raw = label.encode()
        if len(raw) > 63:
            raise ValueError(f"label too long: {label!r}")
        out += bytes([len(raw)]) + raw
    return out + b"\x00"


def universal_resolve(rpc: RPC, name: str, call: bytes):
    """ENSIP-10 resolve(name, call) -> (resolver_address, returndata bytes).

    Works for legacy names, ENSv2 names and wildcard resolvers alike — this is
    the same door a wallet knocks on.
    """
    name_enc = dns_encode(name)
    name_padded = name_enc + b"\x00" * ((-len(name_enc)) % 32)
    call_padded = call + b"\x00" * ((-len(call)) % 32)
    tail1 = len(name_enc).to_bytes(32, "big") + name_padded
    tail2 = len(call).to_bytes(32, "big") + call_padded
    data = (
        SEL_RESOLVE
        + (64).to_bytes(32, "big")
        + (64 + len(tail1)).to_bytes(32, "big")
        + tail1
        + tail2
    )
    ret = rpc.eth_call(UNIVERSAL_RESOLVER, data, allow_error=True)
    if isinstance(ret, str) and not ret.startswith("0x"):
        return None, None
    raw = bytes.fromhex(ret[2:])
    if len(raw) < 64:
        return None, None
    offset = int.from_bytes(raw[0:32], "big")
    resolver = abi_word_to_address(raw[32:64])
    length = int.from_bytes(raw[offset:offset + 32], "big")
    payload = raw[offset + 32:offset + 32 + length]
    return resolver, payload


def ens_addr(rpc: RPC, name: str):
    """Resolved address for `name`, or None. Empty/zero answer -> None."""
    resolver, payload = universal_resolve(rpc, name, SEL_ADDR + namehash(name))
    if payload is None or len(payload) < 32:
        return None, resolver
    addr = abi_word_to_address(payload[:32])
    if int(addr, 16) == 0:
        return None, resolver
    return addr, resolver


def subregistry_of(rpc: RPC, parent_label: str, parent_tld: str = "eth"):
    """Ask the ENSv2 ETHRegistry which registry holds a name's children."""
    ret = rpc.eth_call(
        ENSV2_ETH_REGISTRY, abi_encode_string_call(SEL_GET_SUBREGISTRY, parent_label),
        allow_error=True,
    )
    addr = abi_decode_address(ret)
    if addr and int(addr, 16) == 0:
        return None
    return addr


def registry_owner(rpc: RPC, registry: str, label: str):
    ret = rpc.eth_call(registry, abi_encode_string_call(SEL_FIND_OWNER, label), allow_error=True)
    return abi_decode_address(ret)


def registry_resolver(rpc: RPC, registry: str, label: str):
    ret = rpc.eth_call(registry, abi_encode_string_call(SEL_GET_RESOLVER, label), allow_error=True)
    return abi_decode_address(ret)


def legacy_resolver(rpc: RPC, name: str):
    """Legacy registry path — included only as evidence that v2 names are
    invisible to it (an ENSv2 parent answers 0x00…00 there)."""
    ret = rpc.eth_call(LEGACY_REGISTRY, SEL_RESOLVER + namehash(name), allow_error=True)
    return abi_decode_address(ret)


if __name__ == "__main__":  # tiny live self-check
    rpc = RPC(pause=0.2)
    print("block", rpc.block_number())
    for name in sys.argv[1:] or ("vitalik.eth",):   # pass the names you want to look at; none of ours is wired in (L21)
        addr, resolver = ens_addr(rpc, name)
        print(f"{name:32} -> {addr}  (resolver {resolver})")
