# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The table of text / nesting limits of the manifest (spec §13.2), one row per boundary: ``id → (agent changes, growth, probes, expected)``,
``expected`` being ``"ok"`` (a capsule is made) or ``"manifest-malformed"`` (``create`` refuses before it writes anything). Used by the Python-only
tests and — the same table — by the differential against the Node reference, so a limit one of them has and the other lacks shows up at once.
A character is a Unicode code point; the entries are built from the right-hand column of the rules of §13.2, not from either implementation."""

from __future__ import annotations

from typing import Any

from ohcap.canon import canonicalize

FLOWER = "\U0001F33A"  # one code point (two UTF-16 units)
OK, BAD = "ok", "manifest-malformed"
GROWTH_BASE = {"t": "2026-11-28T04:00:00Z", "type": "skill_added", "ref": "skills/x", "hash": None}
PATH = "core/SOUL.md"


def nest(k: int, inner: Any = 1) -> Any:
    """``inner`` wrapped in ``k`` single-element arrays."""
    v = inner
    for _ in range(k):
        v = [v]
    return v


def nest_empty(k: int) -> Any:
    """``k`` nested arrays, the innermost one empty."""
    return nest(k - 1, [])


def nest_obj(k: int, inner: Any = 1) -> Any:
    v = inner
    for _ in range(k):
        v = {"a": v}
    return v


def probe_contains(needle: str) -> dict:
    return {"id": "p", "kind": "file-contains", "path": PATH, "needle": needle}


def probe_json(pointer: str = "", equals: Any = 1) -> dict:
    return {"id": "j", "kind": "json-path", "path": PATH, "pointer": pointer, "equals": equals}


def growth(**extra: Any) -> list[dict]:
    return [{**GROWTH_BASE, **extra}]


def _padded_entry(total: int) -> dict:
    """A growth entry whose canonical form is exactly ``total`` bytes."""
    e = {**GROWTH_BASE, "x": ""}
    pad = total - len(canonicalize(e))
    return {**GROWTH_BASE, "x": "a" * pad}


def _size_of(entry: dict) -> int:
    return len(canonicalize(entry))


CASES: dict[str, tuple[dict, list, list, str]] = {}


def _add(case_id: str, expected: str, *, agent: dict | None = None, growth_: list | None = None, probes: list | None = None) -> None:
    CASES[case_id] = (agent or {}, growth_ or [], probes or [], expected)


# agent.name: 1..200 code points, well-formed, no control character (C0, DEL, C1)
_add("name-150-emoji", OK, agent={"name": FLOWER * 150})
_add("name-200-emoji", OK, agent={"name": FLOWER * 200})
_add("name-201-emoji", BAD, agent={"name": FLOWER * 201})
_add("name-200-ascii", OK, agent={"name": "n" * 200})
_add("name-201-ascii", BAD, agent={"name": "n" * 201})
_add("name-empty", BAD, agent={"name": ""})
_add("name-newline", BAD, agent={"name": "bad\nname"})
_add("name-del", BAD, agent={"name": "bad\x7fname"})
_add("name-c1-control", BAD, agent={"name": "bad\x85name"})
_add("name-lone-surrogate", BAD, agent={"name": "bad\ud800name"})
_add("name-line-separator-is-not-a-control", OK, agent={"name": "a" + chr(0x2028) + "b"})
# agent.lineage: at most 64 entries of 1..200 code points — no control character either (CAP-6)
_add("lineage-64-entries", OK, agent={"lineage": ["shaka"] * 64})
_add("lineage-65-entries", BAD, agent={"lineage": ["shaka"] * 65})
_add("lineage-entry-200-emoji", OK, agent={"lineage": [FLOWER * 200]})
_add("lineage-entry-201-emoji", BAD, agent={"lineage": [FLOWER * 201]})
_add("lineage-entry-newline", BAD, agent={"lineage": ["shaka\nsysadmin"]})
_add("lineage-entry-tab", BAD, agent={"lineage": ["shaka\tsysadmin"]})
_add("lineage-entry-del", BAD, agent={"lineage": ["shaka\x7f"]})
_add("lineage-entry-c1-control", BAD, agent={"lineage": ["shaka\x9f"]})
_add("lineage-entry-empty", BAD, agent={"lineage": [""]})
_add("lineage-entry-lone-surrogate", BAD, agent={"lineage": ["a\udfffb"]})
_add("lineage-entry-bidi-mark-is-not-a-control", OK, agent={"lineage": ["a" + chr(0x200E) + "b"]})
# probes: needle 1..4096 code points, pointer ≤ 1024 code points, `equals` restricted JSON nested at most 16 deep
_add("needle-4096-emoji", OK, probes=[probe_contains(FLOWER * 4096)])
_add("needle-4097-emoji", BAD, probes=[probe_contains(FLOWER * 4097)])
_add("needle-empty", BAD, probes=[probe_contains("")])
_add("needle-lone-surrogate", BAD, probes=[probe_contains("a\ud800")])
_add("pointer-1024-emoji", OK, probes=[probe_json("/" + FLOWER * 1023)])
_add("pointer-1025-emoji", BAD, probes=[probe_json("/" + FLOWER * 1024)])
_add("equals-nested-16", OK, probes=[probe_json(equals=nest(16))])
_add("equals-nested-17", BAD, probes=[probe_json(equals=nest(17))])
_add("equals-nested-20", BAD, probes=[probe_json(equals=nest(20))])
_add("equals-empty-arrays-17-deep", OK, probes=[probe_json(equals=nest_empty(17))])  # the reference tests the depth of every value: an empty innermost array may sit at depth 16
_add("equals-empty-arrays-18-deep", BAD, probes=[probe_json(equals=nest_empty(18))])
_add("equals-objects-nested-16", OK, probes=[probe_json(equals=nest_obj(16))])
_add("equals-objects-nested-17", BAD, probes=[probe_json(equals=nest_obj(17))])
_add("equals-array-10000", OK, probes=[probe_json(equals=[0] * 10_000)])
_add("equals-array-10001", BAD, probes=[probe_json(equals=[0] * 10_001)])
_add("equals-object-1000-keys", OK, probes=[probe_json(equals={f"k{i}": 0 for i in range(1000)})])
_add("equals-object-1001-keys", BAD, probes=[probe_json(equals={f"k{i}": 0 for i in range(1001)})])
_add("equals-lone-surrogate", BAD, probes=[probe_json(equals="a\ud800")])
_add("equals-float", BAD, probes=[probe_json(equals=1.5)])
# growth entries: ref 1..1024 code points without controls, at most 16 containers deep counting the entry itself, canonical form ≤ 4096 bytes
_add("growth-ref-1024-ascii", OK, growth_=growth(ref="r" * 1024))
_add("growth-ref-1025-ascii", BAD, growth_=growth(ref="r" * 1025))
_add("growth-ref-900-emoji", OK, growth_=growth(ref=FLOWER * 900))  # 3 600 bytes: the limit is in code points, the entry may be 4096 BYTES
_add("growth-ref-1024-emoji-is-too-big-in-bytes", BAD, growth_=growth(ref=FLOWER * 1024))  # 4 096 bytes of ref alone + the other fields
_add("growth-ref-newline", BAD, growth_=growth(ref="a\nb"))
_add("growth-extra-key-nested-15", OK, growth_=growth(x=nest(15)))
_add("growth-extra-key-nested-16", BAD, growth_=growth(x=nest(16)))
_add("growth-extra-key-empty-arrays-16-deep", OK, growth_=growth(x=nest_empty(16)))
_add("growth-extra-key-empty-arrays-17-deep", BAD, growth_=growth(x=nest_empty(17)))
_add("growth-entry-4096-bytes", OK, growth_=[_padded_entry(4096)])
_add("growth-entry-4097-bytes", BAD, growth_=[_padded_entry(4097)])

assert _size_of(_padded_entry(4096)) == 4096 and _size_of(_padded_entry(4097)) == 4097

# values a signed manifest can never carry (canonical JSON refuses them before any validator runs): only the CREATOR can be handed them
NOT_FORGEABLE = frozenset({"name-lone-surrogate", "lineage-entry-lone-surrogate", "needle-lone-surrogate", "equals-lone-surrogate", "equals-float"})
