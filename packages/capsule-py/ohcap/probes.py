# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Restore probes (spec §6, §13.2): the health checks the Reserve runs after a wake.

``file-contains {path,needle}`` · ``file-sha256 {path,sha256}`` · ``json-path {path,pointer,equals}`` (RFC 6901 pointer).
A restore is **not healthy** until every probe whose file was restored passes. Probe files are *data*: nothing is ever
imported or executed.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any, Callable

from .prims import ct_equal

_MISSING = object()
MAX_PROBE_FILE = 64 * 1024 * 1024  # a probe never loads more than this of a restored file (a hostile capsule may restore a file of any size): longer = the probe fails


def json_equal(a: Any, b: Any) -> bool:
    """Deep equality with JSON's type rules (``true`` is not ``1``; ``1`` equals ``1.0``)."""
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if isinstance(a, str) and isinstance(b, str):
        return a == b
    if a is None and b is None:
        return True
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(json_equal(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(json_equal(a[k], b[k]) for k in a)
    return False


def resolve_pointer(doc: Any, pointer: str) -> Any:
    """RFC 6901. Returns ``_MISSING`` when the pointer does not resolve."""
    if pointer == "":
        return doc
    if not pointer.startswith("/"):
        return _MISSING
    cur = doc
    for raw in pointer[1:].split("/"):
        token = raw.replace("~1", "/").replace("~0", "~")
        if isinstance(cur, dict):
            if token not in cur:
                return _MISSING
            cur = cur[token]
        elif isinstance(cur, list):
            if not token.isascii() or not token.isdigit() or (len(token) > 1 and token[0] == "0"):
                return _MISSING
            i = int(token)
            if i >= len(cur):
                return _MISSING
            cur = cur[i]
        else:
            return _MISSING
    return cur


def run_probe(probe: dict, read: Callable[[str], bytes]) -> bool:
    """Run one probe; ``read(path)`` returns the restored file's bytes. Never raises for a bad file — it just fails."""
    try:
        data = read(probe["path"])
        kind = probe["kind"]
        if kind == "file-contains":
            return probe["needle"].encode("utf-8") in data
        if kind == "file-sha256":
            return ct_equal(hashlib.sha256(data).hexdigest(), probe["sha256"])
        if kind == "json-path":
            value = resolve_pointer(json.loads(data.decode("utf-8")), probe["pointer"])
            return value is not _MISSING and json_equal(value, probe["equals"])
    except Exception:  # noqa: BLE001 — a probe that cannot run has not passed
        return False
    return False
