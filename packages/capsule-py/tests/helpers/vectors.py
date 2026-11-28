# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Test support for ``spec/vectors/capsule-v1.json``: the deterministic random stream (tests/vectors ONLY — the library
never contains one), tree materialization, capsule-directory materialization, and the recipients of the vector."""

from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path

REPO = Path(__file__).resolve().parents[4]
VECTORS_PATH = REPO / "spec" / "vectors" / "capsule-v1.json"
SECRETS_PATH = REPO / "spec" / "vectors" / "secrets.json"


def load_vectors() -> dict:
    return json.loads(VECTORS_PATH.read_text(encoding="utf-8"))


class Sha256CtrRng:
    """``block_j = SHA256(seed ‖ be64(j))``; the stream is the concatenation; ``rng(n)`` returns the next ``n`` bytes."""

    def __init__(self, seed_hex: str):
        self.seed = bytes.fromhex(seed_hex)
        self.j = 0
        self.buf = b""
        self.draws: list[int] = []

    def __call__(self, n: int) -> bytes:
        while len(self.buf) < n:
            self.buf += hashlib.sha256(self.seed + self.j.to_bytes(8, "big")).digest()
            self.j += 1
        out, self.buf = self.buf[:n], self.buf[n:]
        self.draws.append(n)
        return out


def _content_bytes(c: dict) -> bytes:
    if "utf8" in c:
        return c["utf8"].encode("utf-8")
    if "hex" in c:
        return bytes.fromhex(c["hex"])
    if "repeat" in c:
        return (c["repeat"] * c["times"]).encode("utf-8")
    if "parts" in c:
        out = b""
        for p in c["parts"]:
            out += (p if isinstance(p, str) else p["repeat"] * p["times"]).encode("utf-8")
        return out
    raise AssertionError(f"unknown content kind {sorted(c)}")


def materialize_tree(tree: list[dict], root: Path) -> None:
    for e in tree:
        p = root / e["path"]
        p.parent.mkdir(parents=True, exist_ok=True)
        if "symlink" in e:
            os.symlink(e["symlink"], p)
        else:
            p.write_bytes(_content_bytes(e["content"]))
            os.chmod(p, e.get("mode", 0o644))


def materialize_capsule(files: dict, root: Path) -> Path:
    """Write ``capsule_files`` (the exact bytes of a capsule) to ``root`` and return it."""
    root.mkdir(parents=True, exist_ok=True)
    (root / "capsule.json").write_bytes(files["capsule.json"].encode("utf-8"))
    (root / "capsule.sig").write_bytes(files["capsule.sig"].encode("ascii"))
    (root / "manifest.enc").write_bytes(base64.b64decode(files["manifest.enc"]))
    (root / "chunks").mkdir(exist_ok=True)
    for name, b64 in files["chunks"].items():
        (root / "chunks" / f"{name}.chunk").write_bytes(base64.b64decode(b64))
    return root


def vector_recipients(v: dict):
    """The three recipients of the vector as ohcap recipients (create) and credentials (restore), by kid."""
    from ohcap import PassphraseRecipient, RawRecipient, X25519Recipient
    from ohcap.wraps import Passphrase, RawKey, X25519Key

    rec, cred = [], {}
    for r in v["recipients"]:
        if r["type"] == "passphrase":
            rec.append(PassphraseRecipient(r["kid"], r["passphrase"]))
            cred[r["kid"]] = Passphrase(r["passphrase"])
        elif r["type"] == "x25519":
            rec.append(X25519Recipient(r["kid"], r["recipient_public"]))
            cred[r["kid"]] = X25519Key(bytes.fromhex(r["recipient_secret_hex"]))
        else:
            rec.append(RawRecipient(r["kid"], bytes.fromhex(r["key_hex"])))
            cred[r["kid"]] = RawKey(bytes.fromhex(r["key_hex"]))
    return rec, cred
