# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Keyless read-only JSON-RPC: browser-ish User-Agent, failover, chunking, backoff.

Base's public endpoints answer 403 to Python's default User-Agent; a browser-ish
UA is what several public gateways check first, not a way around a missing key.

Reads only: eth_chainId, eth_blockNumber, eth_getBlockByNumber, eth_getCode,
eth_getLogs, eth_getTransactionReceipt, eth_call.
"""

import json
import os
import time
import urllib.error
import urllib.request

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

CHAINS = {
    "base": {
        "chain_id": 8453,
        "rpcs": ["https://base-rpc.publicnode.com", "https://mainnet.base.org",
                 "https://base.drpc.org", "https://1rpc.io/base",
                 "https://base.gateway.tenderly.co"],
    },
    "mainnet": {
        "chain_id": 1,
        "rpcs": ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org",
                 "https://1rpc.io/eth", "https://rpc.flashbots.net"],
    },
    "optimism": {"chain_id": 10, "rpcs": ["https://mainnet.optimism.io",
                                          "https://optimism-rpc.publicnode.com"]},
    "arbitrum": {"chain_id": 42161, "rpcs": ["https://arb1.arbitrum.io/rpc",
                                             "https://arbitrum-one-rpc.publicnode.com"]},
    "polygon": {"chain_id": 137, "rpcs": ["https://polygon-rpc.com",
                                          "https://polygon-bor-rpc.publicnode.com"]},
}


class MonitorError(RuntimeError):
    """Honest failure: the monitor could not see what it was asked to watch."""


class Chain:
    """One chain, several endpoints, one very small client."""

    def __init__(self, name: str, rpcs=None, max_span: int = 5_000,
                 pause: float = 0.05, retries: int = 3, timeout: int = 45):
        key = name.lower()
        if key not in CHAINS:
            raise MonitorError(f"unknown chain {name!r}; known: {', '.join(sorted(CHAINS))}")
        self.name = key
        self.chain_id = CHAINS[key]["chain_id"]
        self.rpcs = list(rpcs or CHAINS[key]["rpcs"])
        if not self.rpcs:
            raise MonitorError("no RPC endpoints")
        self.max_span = max(1, int(max_span))
        self.pause = pause
        self.retries = max(1, int(retries))
        self.timeout = timeout
        self._url_i = 0
        self._ts_cache = {}
        self.endpoints_used = []      # receipts record who answered
        self.calls = 0

    # -- plumbing ------------------------------------------------------------
    def _post(self, url: str, payload: dict):
        if os.environ.get("OHANA_LIVE") != "1":   # live reads are OFF by default (keyless, read-only, still a network call): the tests never set it
            raise MonitorError("live RPC reads are off by default: set OHANA_LIVE=1 to read a public endpoint")
        req = urllib.request.Request(
            url, data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json", "User-Agent": UA,
                     "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=self.timeout) as resp:
            body = json.loads(resp.read())
        if "error" in body:
            raise MonitorError(f"RPC error from {url}: {body['error']}")
        return body.get("result")

    def call(self, method: str, params=None, _id: int = 1):
        """Try each endpoint in turn; rotate on failure; back off between rounds."""
        last = None
        for attempt in range(self.retries):
            for _ in range(len(self.rpcs)):
                url = self.rpcs[self._url_i % len(self.rpcs)]
                self._url_i += 1
                try:
                    out = self._post(url, {"jsonrpc": "2.0", "id": _id,
                                           "method": method, "params": params or []})
                    self.calls += 1
                    if url not in self.endpoints_used:
                        self.endpoints_used.append(url)
                    return out
                except (urllib.error.HTTPError, urllib.error.URLError, OSError,
                        ValueError, MonitorError) as exc:
                    last = exc
                    time.sleep(self.pause)
            time.sleep(min(8.0, 0.4 * 2 ** attempt))
        raise MonitorError(f"{method} failed on every endpoint: {last}")

    # -- reads ---------------------------------------------------------------
    def block_number(self) -> int:
        return int(self.call("eth_blockNumber"), 16)

    def block_timestamp(self, block: int) -> int:
        if block not in self._ts_cache:
            blk = self.call("eth_getBlockByNumber", [hex(block), False])
            if not blk:
                raise MonitorError(f"block {block} not found")
            self._ts_cache[block] = int(blk["timestamp"], 16)
        return self._ts_cache[block]

    def get_logs(self, address: str, topics, from_block: int, to_block: int) -> list:
        """eth_getLogs in spans of at most `max_span`, sorted and de-duplicated.

        Order matters to the reconciler (an out-of-order log list must not
        change a verdict), so the sort happens here, once, on real chain data.
        """
        if to_block < from_block:
            raise MonitorError(f"empty range {from_block}..{to_block}")
        out, seen = [], set()
        start = from_block
        while start <= to_block:
            end = min(start + self.max_span - 1, to_block)
            chunk = self.call("eth_getLogs", [{
                "address": address, "topics": topics,
                "fromBlock": hex(start), "toBlock": hex(end),
            }]) or []
            for log in chunk:
                key = (log.get("transactionHash"), log.get("logIndex"))
                if key in seen:
                    continue
                seen.add(key)
                out.append(log)
            start = end + 1
        out.sort(key=lambda lg: (int(lg["blockNumber"], 16), int(lg["logIndex"], 16)))
        return out

    def eth_call(self, to: str, data: str, block: str = "latest") -> str:
        return self.call("eth_call", [{"to": to, "data": data}, block])
