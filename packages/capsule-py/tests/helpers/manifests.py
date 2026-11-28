# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Plain-dict manifests for the validator tests (no crypto, no files): a sound baseline, the one-file-per-group shape that made the
validator quadratic (PAʻA, CAP-5), and the table of count / size caps with the value that is still accepted and the first that is not."""

from __future__ import annotations

import copy
from typing import Any, Callable

from helpers import forge

H64 = "0" * 64
FLOWER = "\U0001F33A"  # one code point, two UTF-16 code units (spec §13.2: a "character" is a code point)


def baseline() -> tuple[dict, dict]:
    """A sound ``(manifest, header)`` pair (core + rest, two files, three chunks)."""
    built = forge.build()
    return copy.deepcopy(built.manifest), copy.deepcopy(built.header)


def many_projects(n: int, chunk_size: int = 16) -> tuple[dict, dict]:
    """``n`` project groups with one one-byte file each (the shape PAʻA used): only ``chunk_size`` and ``chunks.count`` of the header matter."""
    groups = [{"name": f"project:p{i:06d}", "kind": "project", "chunks": [i], "bytes": 1} for i in range(n)]
    files = [{"path": f"project-packs/p{i:06d}/f", "sha256": H64, "bytes": 1, "group": f"project:p{i:06d}", "offset": 0, "mode": 420} for i in range(n)]
    m = {
        "spec": "ohana-capsule/0.1", "agent": {"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": []}, "groups": groups, "files": files,
        "chunk_ct_sha256": [f"{i:064x}" for i in range(n)], "growth": [], "blocked": [], "probes": [], "policy": {"allow": ["**"], "deny": []},
    }
    return m, {"chunk_size": chunk_size, "chunks": {"count": n}}


def _edit(fn: Callable[[dict], Any]) -> Callable[[], tuple[dict, dict]]:
    def build() -> tuple[dict, dict]:
        m, h = baseline()
        fn(m)
        return m, h

    return build


_GROWTH = {"t": "2026-11-28T04:00:00Z", "type": "skill_added", "ref": "skills/x", "hash": None}
_BLOCKED = {"path": "a", "reason": "deny:builtin", "action": "excluded"}


def _probes(n: int) -> Callable[[dict], None]:
    return lambda m: m.update(probes=[{"id": f"p{i}", "kind": "file-sha256", "path": "core/SOUL.md", "sha256": H64} for i in range(n)])


def _pointer(ptr: str) -> Callable[[dict], None]:
    return lambda m: m.update(probes=[{"id": "j", "kind": "json-path", "path": "core/SOUL.md", "pointer": ptr, "equals": 1}])


# label → (builder, accepted?). The numbers are the reference's (packages/capsule-core/src/manifest.mjs); a character is a Unicode code point.
CAP_CASES: dict[str, tuple[Callable[[], tuple[dict, dict]], bool]] = {
    "policy.allow 256": (_edit(lambda m: m["policy"].update(allow=["core/**"] * 256)), True),
    "policy.allow 257": (_edit(lambda m: m["policy"].update(allow=["core/**"] * 257)), False),
    "policy.deny 256": (_edit(lambda m: m["policy"].update(deny=["**/x"] * 256)), True),
    "policy.deny 257": (_edit(lambda m: m["policy"].update(deny=["**/x"] * 257)), False),
    "growth 100000": (_edit(lambda m: m.update(growth=[_GROWTH] * 100_000)), True),
    "growth 100001": (_edit(lambda m: m.update(growth=[_GROWTH] * 100_001)), False),
    "blocked 200000": (_edit(lambda m: m.update(blocked=[_BLOCKED] * 200_000)), True),
    "blocked 200001": (_edit(lambda m: m.update(blocked=[_BLOCKED] * 200_001)), False),
    "blocked path 65536 characters": (_edit(lambda m: m.update(blocked=[{**_BLOCKED, "path": "a" * 65_536}])), True),
    "blocked path 65537 characters": (_edit(lambda m: m.update(blocked=[{**_BLOCKED, "path": "a" * 65_537}])), False),
    "blocked path 65536 flowers (131072 UTF-16 units)": (_edit(lambda m: m.update(blocked=[{**_BLOCKED, "path": FLOWER * 65_536}])), True),
    "blocked path 65537 flowers": (_edit(lambda m: m.update(blocked=[{**_BLOCKED, "path": FLOWER * 65_537}])), False),
    "probes 1000": (_edit(_probes(1000)), True),
    "probes 1001": (_edit(_probes(1001)), False),
    "pointer 1024 characters": (_edit(_pointer("/" + "x" * 1023)), True),
    "pointer 1025 characters": (_edit(_pointer("/" + "x" * 1024)), False),
    "pointer 1024 characters, flowers (2047 UTF-16 units)": (_edit(_pointer("/" + FLOWER * 1023)), True),
    "pointer 1025 characters, flowers": (_edit(_pointer("/" + FLOWER * 1024)), False),
    "groups 100000": (lambda: many_projects(100_000), True),
    "groups 100001": (lambda: many_projects(100_001), False),
}
