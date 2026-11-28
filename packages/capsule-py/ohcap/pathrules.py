# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Manifest paths (spec §13.3): validity, case/Unicode folding and collision detection.

A path is valid iff all hold: non-empty · well-formed Unicode · ≤ 1024 UTF-8 bytes · already NFC · no leading ``/`` · no
``\\`` · no control characters (U+0000–U+001F, U+007F–U+009F) and no bidi override/isolate characters
(U+202A–U+202E, U+2066–U+2069) · does not start with a drive letter · every ``/``-separated segment is non-empty, is
not ``.`` or ``..`` and is ≤ 255 UTF-8 bytes · the path is not ``restore-report.json`` (reserved at the root).

Collisions: ``fold(p) = NFC(lowercase(p))``; two files with the same fold, two directories (any proper prefix of a path)
with the same fold but different spelling, and a file whose fold equals a directory's fold are all errors.

Known limit: Python 3.10 carries Unicode 13 tables; characters assigned later are treated as having no case mapping and
no decomposition by *this* implementation.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Iterable

RESERVED_NAME = "restore-report.json"
MAX_PATH_BYTES = 1024
MAX_SEGMENT_BYTES = 255

_CONTROL = re.compile("[\x00-\x1f\x7f-\x9f]")
_BIDI = re.compile("[\U0000202a-\U0000202e\U00002066-\U00002069]")
_DRIVE = re.compile("[A-Za-z]:")


def nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text)


def unsafe_why(path: object) -> str | None:
    """``None`` when ``path`` is a valid manifest path, else a short reason for ``unsafe-path:<why>``. The vocabulary and the
    order of the checks are the Node reference's (the spec fixes only ``invalid-utf8``; the rest is recorded in
    ``docs/SPEC-NOTES.md`` so two implementations write the same ``blocked`` bytes). The reserved report name is *not*
    judged here (see ``is_reserved``)."""
    if not isinstance(path, str) or path == "":
        return "empty-path"
    try:
        encoded = path.encode("utf-8")
    except UnicodeEncodeError:
        return "ill-formed-unicode"
    if len(encoded) > MAX_PATH_BYTES:
        return "path-too-long"
    if not unicodedata.is_normalized("NFC", path):
        return "not-nfc"
    if path.startswith("/"):
        return "absolute-path"
    if "\\" in path:
        return "backslash"
    if _CONTROL.search(path) or _BIDI.search(path):  # C0/C1 controls, DEL and bidi overrides/isolates (display spoofing)
        return "control-character"
    if _DRIVE.match(path):
        return "drive-letter"
    for seg in path.split("/"):
        if seg == "":
            return "empty-segment"
        if seg in (".", ".."):
            return "dot-segment"
        if len(seg.encode("utf-8")) > MAX_SEGMENT_BYTES:
            return "segment-too-long"
    return None


def is_reserved(path: str) -> bool:
    return path == RESERVED_NAME


def is_valid_path(path: object) -> bool:
    return unsafe_why(path) is None and not is_reserved(path)  # type: ignore[arg-type]


def is_safe_segment(seg: object) -> bool:
    """A single safe path segment (used for ``project:<name>``)."""
    return isinstance(seg, str) and "/" not in seg and unsafe_why(seg) is None


def fold(path: str) -> str:
    return nfc(path.lower())


def find_collision(paths: Iterable[str]) -> tuple[str, str] | None:
    """Return ``(a, b)`` — two spellings that collide — or ``None``. ``paths`` are file paths (already valid)."""
    files: dict[str, str] = {}
    dirs: dict[str, str] = {}
    seen_dirs: set[str] = set()
    for p in paths:
        f = fold(p)
        other = files.get(f)
        if other is not None:
            return (other, p)
        files[f] = p
        parts = p.split("/")
        for i in range(1, len(parts)):
            d = "/".join(parts[:i])
            if d in seen_dirs:
                continue
            seen_dirs.add(d)
            fd = fold(d)
            prev = dirs.get(fd)
            if prev is not None and prev != d:
                return (prev, d)
            dirs[fd] = d
    for f, p in files.items():
        d = dirs.get(f)
        if d is not None:
            return (p, d)
    return None


def utf8_key(text: str) -> bytes:
    """Sort key: UTF-8 byte order (not UTF-16 code-unit order)."""
    return text.encode("utf-8")


def group_of(path: str) -> str:
    """The group §7.2 assigns to ``path``: ``core/**`` → ``core``; ``project-packs/<name>/**`` → ``project:<name>``;
    anything else → ``rest``. ``**`` needs at least one more segment."""
    parts = path.split("/")
    if parts[0] == "core" and len(parts) >= 2:
        return "core"
    if parts[0] == "project-packs" and len(parts) >= 3:
        return "project:" + parts[1]
    return "rest"
