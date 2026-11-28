# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The glob dialect of ``policy.allow`` / ``policy.deny`` / the built-in deny list (spec §13.4).

Patterns match the NFC, ``/``-separated path of a **file**, case-sensitively, segment by segment. The segment ``**``
matches zero or more whole segments, except a **trailing** ``**``, which matches one or more (``core/**`` = everything
inside ``core/``). Within other segments ``*`` matches any run of characters (including none) except ``/``, ``?``
matches exactly one code point, everything else is literal; dot-files are not special.

Refused (never guessed): ``[ ] { } \\ !``, control characters, a leading or trailing ``/``, empty segments, ``.`` or
``..`` segments, ``**`` mixed with other characters in a segment, patterns longer than 512 characters.

Matching is linear in (pattern × path): no regular expressions, so a hostile pattern cannot cause catastrophic
backtracking.
"""

from __future__ import annotations

import re
from typing import Iterable

from .errors import CapsuleError

MAX_PATTERN = 512
DIR_PROBE = "\x01"  # the hypothetical file D/<U+0001> used to prune directories (§13.4)

# spec §7.1 — the built-in deny list always wins. It is matched against the FOLDED path (lower-cased, NFC — §13.4), so the patterns are written in
# lower case and a credential's spelling (`REF.KEY`, `.Env`, `Credentials.json`) never decides whether it enters a capsule (CAP-2). The directory
# forms (`**/.env*/**`, `**/credentials*/**`, `**/secrets/**`) and the key-file suffix forms (`**/*.key.*`, `**/*.pem.*`) close the gaps of the name-only patterns.
BUILTIN_DENY = (
    "**/.env*", "**/*.pem", "**/*.key", "**/id_rsa*", "**/.ssh/**", "**/.git/**", "**/node_modules/**",
    "**/*.sqlite-wal", "**/vault/**", "**/credentials*", "**/.netrc", "**/*.keystore",
    "**/.env*/**", "**/credentials*/**", "**/secrets/**", "**/*.key.*", "**/*.pem.*",
)
# the default allow list (spec §6 example)
DEFAULT_ALLOW = ("core/**", "memory/**", "skills/**", "tasks/**", "project-packs/**")

_FORBIDDEN = re.compile(r"[\[\]{}\\!\x00-\x1f\x7f-\x9f]")


def _seg_match(pat: str, seg: str) -> bool:
    """Wildcard match of one segment: ``*`` = any run, ``?`` = one code point. Iterative, O(len(pat)·len(seg))."""
    p = s = 0
    star = -1
    mark = 0
    lp, ls = len(pat), len(seg)
    while s < ls:
        if p < lp and (pat[p] == "?" or pat[p] == seg[s]) and pat[p] != "*":
            p += 1
            s += 1
        elif p < lp and pat[p] == "*":
            star = p
            mark = s
            p += 1
        elif star != -1:
            p = star + 1
            mark += 1
            s = mark
        else:
            return False
    while p < lp and pat[p] == "*":
        p += 1
    return p == lp


class Glob:
    """A compiled, validated pattern."""

    __slots__ = ("pattern", "_segs", "_trailing")

    def __init__(self, pattern: str):
        self.pattern = pattern
        self._segs = pattern.split("/")
        self._trailing = self._segs[-1] == "**"

    def match(self, path: str) -> bool:
        """Does the pattern match the file ``path`` (NFC, ``/``-separated)?"""
        segs = self._segs
        m = len(segs)
        parts = path.split("/")
        trailing = self._trailing

        def closure(states: set[int]) -> set[int]:
            out = set(states)
            todo = list(states)
            while todo:
                i = todo.pop()
                # a non-trailing ** may match zero segments
                if i < m and segs[i] == "**" and not (trailing and i == m - 1) and (i + 1) not in out:
                    out.add(i + 1)
                    todo.append(i + 1)
            return out

        cur = closure({0})
        for part in parts:
            nxt: set[int] = set()
            for i in cur:
                if i == m:
                    if trailing:  # after a trailing ** has consumed one segment it keeps consuming
                        nxt.add(m)
                    continue
                p = segs[i]
                if p == "**":
                    if trailing and i == m - 1:
                        nxt.add(m)
                    else:
                        nxt.add(i)
                elif _seg_match(p, part):
                    nxt.add(i + 1)
            cur = closure(nxt)
            if not cur:
                return False
        return m in cur

    def match_dir_probe(self, directory: str) -> bool:
        """Would the pattern match the hypothetical file ``<directory>/<U+0001>``? (directory pruning, §13.4)"""
        return self.match(directory + "/" + DIR_PROBE)


def compile_glob(pattern: object) -> Glob:
    """Validate and compile ``pattern`` (``CapsuleError('bad-glob')`` when the dialect refuses it)."""
    if not isinstance(pattern, str):
        raise CapsuleError("bad-glob", "pattern must be text")
    try:
        pattern.encode("utf-8")
    except UnicodeEncodeError:
        raise CapsuleError("bad-glob", "pattern is not valid Unicode text") from None
    if pattern == "":
        raise CapsuleError("bad-glob", "empty pattern")
    if len(pattern) > MAX_PATTERN:
        raise CapsuleError("bad-glob", "pattern longer than 512 characters")
    if _FORBIDDEN.search(pattern):
        raise CapsuleError("bad-glob", "pattern uses syntax this dialect refuses ([ ] { } \\ ! or control characters)")
    if pattern.startswith("/") or pattern.endswith("/"):
        raise CapsuleError("bad-glob", "pattern has a leading or trailing slash")
    for seg in pattern.split("/"):
        if seg == "":
            raise CapsuleError("bad-glob", "pattern has an empty segment")
        if seg in (".", ".."):
            raise CapsuleError("bad-glob", "pattern has a dot segment")
        if "**" in seg and seg != "**":
            raise CapsuleError("bad-glob", "** must be a whole segment")
    return Glob(pattern)


def compile_all(patterns: Iterable[object]) -> list[Glob]:
    return [compile_glob(p) for p in patterns]


def matches_any(globs: Iterable[Glob], path: str) -> bool:
    return any(g.match(path) for g in globs)


def match_glob(pattern: str, path: str) -> bool:
    """One-shot helper: ``compile_glob(pattern).match(path)``."""
    return compile_glob(pattern).match(path)
