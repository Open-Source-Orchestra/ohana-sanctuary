# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Shared helpers for the ohcap tests: synthetic trees, default keys and one-call create / restore."""

from __future__ import annotations

import hashlib
import os
import stat
from pathlib import Path
from typing import Any

import ohcap
from ohcap import RawKey, RawRecipient

OWNER_SEED = hashlib.sha256(b"ohcap-tests/common/owner").digest()
REF_KEY = hashlib.sha256(b"ohcap-tests/common/ref").digest()
RAW_KEY = hashlib.sha256(b"ohcap-tests/common/raw-kek").digest()
AGENT = {"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": ["shaka", "sysadmin", "aria"]}
POLICY = {"allow": list(ohcap.DEFAULT_ALLOW), "deny": []}


def owner_pub() -> str:
    from ohcap.prims import ed25519_public_raw, load_ed25519_private

    return ohcap.b64u.encode(ed25519_public_raw(load_ed25519_private(OWNER_SEED)))


def make_tree(root: Path, files: dict[str, bytes | str], modes: dict[str, int] | None = None) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    for rel, content in files.items():
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(content.encode("utf-8") if isinstance(content, str) else content)
        if modes and rel in modes:
            os.chmod(p, modes[rel])
    return root


def basic_files() -> dict[str, bytes | str]:
    return {
        "core/SOUL.md": "I am Aria, a machine.\n",
        "core/agent.yaml": "name: aria\n",
        "memory/notes.md": "the garden gate opens at dawn\n" * 20,
        "skills/haiku/SKILL.md": "# haiku\nfive seven five\n",
        "project-packs/example.org/facts.md": "example.org opens at nine.\n",
        "project-packs/other.net/tasks.md": "other.net: water the plants\n",
    }


def create(src: Path, out: Path, **over: Any) -> ohcap.CreateResult:
    kw: dict[str, Any] = dict(
        src_dir=src, out_dir=out, agent=dict(AGENT), policy={"allow": list(ohcap.DEFAULT_ALLOW), "deny": []},
        recipients=[RawRecipient("device-1", RAW_KEY)], owner_secret_key=OWNER_SEED, ref_key=REF_KEY, now="2026-11-28T04:00:00Z",
        chunk_size=64,
    )
    kw.update(over)
    return ohcap.create_capsule(**kw)


def restore(cap: str | Path, dest: Path, **over: Any) -> ohcap.RestoreResult:
    """Restore with the trust anchor (the owner key of ``create``'s default owner) unless the test says otherwise."""
    kw: dict[str, Any] = dict(dir=cap, dest_dir=dest, recipient=RawKey(RAW_KEY), hydrate="full", now="2026-11-28T04:05:06Z", expected_owner_pub=owner_pub())
    kw.update(over)
    return ohcap.restore_capsule(**kw)


def verify(cap: str | Path, **over: Any) -> ohcap.VerifyResult:
    """Verify with the trust anchor unless the test says otherwise."""
    kw: dict[str, Any] = dict(dir=cap, expected_owner_pub=owner_pub())
    kw.update(over)
    return ohcap.verify_capsule(**kw)


def tree_of(root: Path, *, skip_report: bool = True) -> dict[str, tuple[str, int]]:
    """``{relative path: (sha256, mode & 0o777)}`` of the regular files under ``root``."""
    out: dict[str, tuple[str, int]] = {}
    for p in sorted(root.rglob("*")):
        if p.is_file() and not p.is_symlink() and not (skip_report and p.relative_to(root).as_posix() == "restore-report.json"):
            out[p.relative_to(root).as_posix()] = (hashlib.sha256(p.read_bytes()).hexdigest(), stat.S_IMODE(p.stat().st_mode))
    return out


def only_dir(out: Path) -> Path:
    kids = [p for p in out.iterdir() if not p.name.startswith(".")]
    assert len(kids) == 1, kids
    return kids[0]


def staging_leftovers(parent: Path) -> list[str]:
    return sorted(p.name for p in parent.iterdir() if ".ohcap-restore-" in p.name or p.name.startswith(".capsule-tmp"))
