# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Forge correctly *signed* capsules whose contents are hostile or unusual.

A real attacker needs the owner's signing key and the data key to make a capsule that authenticates but lies; the tests
have them (they are derived from public labels, protect nothing), so they can build capsules at the byte level with any
manifest, any header edit and any chunk edit — and prove restore / verify refuse them. Only library primitives and the
canonical-JSON encoder are used; nothing here goes through ``create_capsule`` (so its validators cannot hide a bug).
"""

from __future__ import annotations

import copy
import hashlib
from pathlib import Path
from typing import Any, Callable

from ohcap import b64u
from ohcap.canon import canonicalize
from ohcap.header import capsule_aad, signature_message
from ohcap.prims import aead_seal, agent_ref_bytes, be64, ed25519_public_raw, ed25519_sign, hkdf, load_ed25519_private

OWNER_SEED = hashlib.sha256(b"ohcap-tests/forge/owner").digest()
CDK = hashlib.sha256(b"ohcap-tests/forge/cdk").digest()
KEK = hashlib.sha256(b"ohcap-tests/forge/kek").digest()
REF_KEY = hashlib.sha256(b"ohcap-tests/forge/ref").digest()
SALT = hashlib.sha256(b"ohcap-tests/forge/salt").digest()[:16]
M_NONCE = hashlib.sha256(b"ohcap-tests/forge/manifest-nonce").digest()[:12]
W_NONCE = hashlib.sha256(b"ohcap-tests/forge/wrap-nonce").digest()[:12]
KID = "forge-1"


def pub_of(seed: bytes) -> str:
    """The b64u public key of an Ed25519 seed: the trust anchor for a capsule signed with it."""
    return b64u.encode(ed25519_public_raw(load_ed25519_private(seed)))


OWNER_PUB = pub_of(OWNER_SEED)  # the trust anchor of every forged capsule that uses OWNER_SEED


def sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


class Forged:
    """The result: ``files`` maps object names to bytes; ``manifest`` / ``header`` are the dicts that were encoded."""

    def __init__(self, files: dict[str, bytes], manifest: dict, header: dict):
        self.files, self.manifest, self.header = files, manifest, header

    def write(self, root: Path) -> Path:
        root.mkdir(parents=True, exist_ok=True)
        for name, data in self.files.items():
            p = root / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(data)
        if not (root / "chunks").exists():
            (root / "chunks").mkdir()
        return root

    def source(self) -> Callable[[str], bytes | None]:
        return lambda name: self.files.get(name)

    @property
    def chunk_names(self) -> list[str]:
        return list(self.manifest["chunk_ct_sha256"])


def default_groups() -> list[tuple[str, list[tuple[str, bytes, int]]]]:
    return [
        ("core", [("core/SOUL.md", b"I am a forged-test machine.\n", 0o644)]),
        ("rest", [("memory/notes.md", b"remember the dawn\n" * 10, 0o644)]),
    ]


def build(
    groups: list[tuple[str, list[tuple[str, bytes, int]]]] | None = None,
    *,
    chunk_size: int = 64,
    seq: int = 1,
    previous: str | None = None,
    cdk: bytes = CDK,
    kek: bytes = KEK,
    kid: str = KID,
    owner_seed: bytes = OWNER_SEED,
    salt: bytes = SALT,
    agent: dict | None = None,
    probes: list | None = None,
    growth: list | None = None,
    blocked: list | None = None,
    policy: dict | None = None,
    manifest_edit: Callable[[dict], Any] | None = None,
    header_edit: Callable[[dict], Any] | None = None,
    chunk_edit: Callable[[int, bytes], bytes] | None = None,
    plaintext_edit: Callable[[int, bytes], bytes] | None = None,
    created: str = "2026-11-28T04:00:00Z",
) -> Forged:
    """Build a capsule. ``groups`` = ``[(group_name, [(path, content, mode), …]), …]`` in group order; files are used in the
    order given (so a test can break the ordering rules on purpose)."""
    groups = groups if groups is not None else default_groups()
    owner = load_ed25519_private(owner_seed)
    owner_pub = ed25519_public_raw(owner)
    stub = {"salt": b64u.encode(salt), "owner_pub": b64u.encode(owner_pub), "seq": seq}
    aad = capsule_aad(stub)

    # streams → chunk plaintexts, global numbering
    group_entries: list[dict] = []
    file_entries: list[dict] = []
    plain_chunks: list[bytes] = []
    for name, files in groups:
        stream = b""
        for path, content, mode in files:
            file_entries.append(
                {"path": path, "sha256": sha(content), "bytes": len(content), "group": name, "offset": len(stream), "mode": mode}
            )
            stream += content
        n = -(-len(stream) // chunk_size)
        first = len(plain_chunks)
        for k in range(n):
            plain_chunks.append(stream[k * chunk_size : (k + 1) * chunk_size])
        group_entries.append(
            {"name": name, "kind": "core" if name == "core" else ("rest" if name == "rest" else "project"),
             "chunks": list(range(first, first + n)), "bytes": len(stream)}
        )
    total = len(plain_chunks)

    files_out: dict[str, bytes] = {}
    names: list[str] = []
    for i, plain in enumerate(plain_chunks):
        if plaintext_edit:
            plain = plaintext_edit(i, plain)
        key = hkdf(cdk, b"ohana-capsule/0.1/chunk/" + str(i).encode(), 32)
        ct = aead_seal(key, b"\0\0\0\0" + be64(i), aad + be64(i) + be64(total), plain)
        if chunk_edit:
            ct = chunk_edit(i, ct)
        name = sha(ct)
        names.append(name)
        files_out[f"chunks/{name}.chunk"] = ct

    manifest = {
        "spec": "ohana-capsule/0.1",
        # deep copies: an edit hook may mutate nested values, and one forged capsule must never leak into the next
        "agent": copy.deepcopy(agent) if agent else {"slug": "forge", "name": "Forge", "born": "2026-11-28", "lineage": ["tests", "forge"]},
        "groups": group_entries,
        "files": file_entries,
        "chunk_ct_sha256": names,
        "growth": copy.deepcopy(growth) if growth else [],
        "blocked": copy.deepcopy(blocked) if blocked else [],
        "probes": copy.deepcopy(probes) if probes else [],
        "policy": copy.deepcopy(policy) if policy else {"allow": ["core/**", "memory/**"], "deny": []},
    }
    if manifest_edit:
        manifest_edit(manifest)
    manifest_ct = aead_seal(hkdf(cdk, b"ohana-capsule/0.1/manifest", 32), M_NONCE, aad + b"manifest", canonicalize(manifest))

    wrap_aad = b"ohana-capsule/0.1/wrap" + kid.encode()
    wrap = {"kid": kid, "type": "raw", "nonce": b64u.encode(W_NONCE), "ct": b64u.encode(aead_seal(kek, W_NONCE, wrap_aad, cdk))}
    slug = manifest["agent"].get("slug") if isinstance(manifest.get("agent"), dict) else None
    header: dict[str, Any] = {
        "spec": "ohana-capsule/0.1", "suite": "oc1", "created": created, "seq": seq, "previous": previous,
        "agent_ref": b64u.encode(agent_ref_bytes(REF_KEY, slug if isinstance(slug, str) else "forge")),
        "owner_pub": b64u.encode(owner_pub), "salt": b64u.encode(salt),
        "chunk_size": chunk_size, "chunks": {"count": total},
        "manifest": {"nonce": b64u.encode(M_NONCE), "bytes": len(manifest_ct), "ct_sha256": sha(manifest_ct)},
        "wrapped_keys": [wrap], "hydration": ["core", "project", "full"],
    }
    if header_edit:
        header_edit(header)
    header["capsule_id"] = sha(canonicalize({k: v for k, v in header.items() if k != "capsule_id"}))
    text = canonicalize(header)
    sig = b64u.encode(ed25519_sign(owner, signature_message(text)))
    files_out["capsule.json"] = text
    files_out["capsule.sig"] = sig.encode()
    files_out["manifest.enc"] = manifest_ct
    return Forged(files_out, manifest, header)
