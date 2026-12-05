# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""DEV ONLY — check our stdlib ABI against `eth_abi`, field by field.

The shipped decoder is stdlib-only on purpose. This file is allowed a dependency
because it never ships: it is the second opinion. If `eth_abi` is not installed
it skips, and the rest of the suite still means something.

    python3 tests/dev_crosscheck_ethabi.py        # human report, exit 0/1

Two independent things are compared on every real fixture log:

  1. the decode  — our field-by-field read vs eth_abi's tuple;
  2. the hash    — our hash vs a hash built with eth_abi's *encoder*, which is a
                   different code path from ours in both directions.
"""

import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

try:
    from eth_abi import decode as abi_decode, encode as abi_encode
except ImportError:                                    # pragma: no cover
    abi_decode = abi_encode = None

from monitor.abi import (CAVEAT_TYPEHASH_STR, DELEGATION_TUPLE,  # noqa: E402
                         DELEGATION_TYPEHASH_STR, decode_redeemed_log, unhex)
from monitor.keccak import keccak256, text_hash  # noqa: E402

FIX = os.path.join(os.path.dirname(HERE), "fixtures")


def _fixture(name):
    with open(os.path.join(FIX, name), encoding="utf-8") as fh:
        return json.load(fh)


def crosscheck(verbose: bool = True) -> int:
    if abi_decode is None:
        print("SKIP: eth_abi is not installed here (this is a dev-only script)")
        return 0
    logs = _fixture("redeemed_logs.json")["logs"]
    bad = 0
    for log in logs:
        ours = decode_redeemed_log(log)
        ref = abi_decode([DELEGATION_TUPLE], unhex(log["data"]))[0]
        checks = {
            "delegate": ours["delegate"] == ref[0].lower(),
            "delegator": ours["delegator"] == ref[1].lower(),
            "authority": ours["authority"] == "0x" + bytes(ref[2]).hex(),
            "salt": ours["salt"] == ref[4],
            "caveat_count": len(ours["caveats"]) == len(ref[3]),
            "signature": ours["signature"] == "0x" + bytes(ref[5]).hex(),
        }
        for (enforcer, terms, args), mine in zip(ref[3], ours["caveats"]):
            checks["enforcer"] = checks.get("enforcer", True) and \
                mine["enforcer"] == enforcer.lower()
            checks["terms"] = checks.get("terms", True) and \
                mine["terms"] == "0x" + bytes(terms).hex()
            checks["args"] = checks.get("args", True) and \
                mine["args"] == "0x" + bytes(args).hex()

        # independent hash: eth_abi's encoder, keccak, nothing of ours but the keccak
        caveat_hashes = b"".join(
            keccak256(abi_encode(["bytes32", "address", "bytes32"],
                                 [text_hash(CAVEAT_TYPEHASH_STR),
                                  str(enforcer), keccak256(bytes(terms))]))
            for enforcer, terms, _ in ref[3])
        encoded = abi_encode(["bytes32", "address", "address", "bytes32", "bytes32",
                              "uint256"],
                             [text_hash(DELEGATION_TYPEHASH_STR), str(ref[0]),
                              str(ref[1]), bytes(ref[2]), keccak256(caveat_hashes),
                              ref[4]])
        independent = "0x" + keccak256(encoded).hex()
        checks["hash"] = independent == ours["delegation_hash"]
        # and the encoder agrees with the chain's bytes
        checks["encoding"] = abi_encode([DELEGATION_TUPLE], [ref]).hex() == \
            unhex(log["data"]).hex()

        failed = [k for k, ok in checks.items() if not ok]
        bad += len(failed)
        if verbose or failed:
            print(f"{ours['tx_hash'][:14]}… blk {ours['block']:>10}  "
                  f"{'OK ' if not failed else 'FAIL ' + ','.join(failed)}")
    print(f"\n{len(logs)} real logs cross-checked against eth_abi; "
          f"{'all agree' if not bad else f'{bad} disagreements'}")
    return 0 if not bad else 1


def test_crosscheck_against_eth_abi():
    """Under pytest this is one more guard; standalone it is a report."""
    try:
        import eth_abi  # noqa: F401
    except ImportError:                                # pragma: no cover
        import pytest
        pytest.skip("eth_abi not installed")
    assert crosscheck(verbose=False) == 0


if __name__ == "__main__":
    raise SystemExit(crosscheck())
