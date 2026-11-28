# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""base64url (RFC 4648 §5), no padding, **strict** decoding (spec §13.1).

Decoding rejects ``=`` padding, characters outside ``A–Z a–z 0–9 - _``, lengths ≡ 1 (mod 4) and non-zero trailing bits
(i.e. only the canonical encoding of a byte string is accepted).
"""

from __future__ import annotations

import base64
import binascii
import re

from .errors import CapsuleError

_RE = re.compile(r"[A-Za-z0-9_-]*")


def encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(bytes(data)).rstrip(b"=").decode("ascii")


def decode(text: str) -> bytes:
    if not isinstance(text, str) or _RE.fullmatch(text) is None or len(text) % 4 == 1:
        raise CapsuleError("bad-encoding", "not canonical base64url")
    try:
        raw = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    except (binascii.Error, ValueError):  # unreachable after the checks above, kept fail-closed
        raise CapsuleError("bad-encoding", "not canonical base64url") from None
    if encode(raw) != text:  # non-zero trailing bits
        raise CapsuleError("bad-encoding", "not canonical base64url")
    return raw


def decode_fixed(text: str, n: int) -> bytes:
    raw = decode(text)
    if len(raw) != n:
        raise CapsuleError("bad-encoding", f"expected {n} bytes")
    return raw


def is_canonical(text: object, n: int | None = None) -> bool:
    """True iff ``text`` is canonical b64u (of exactly ``n`` bytes when given). Never raises."""
    try:
        raw = decode(text)  # type: ignore[arg-type]
    except CapsuleError:
        return False
    return n is None or len(raw) == n
