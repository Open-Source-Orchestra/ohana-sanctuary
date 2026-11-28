# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Timestamps: second precision, UTC, ``Z`` suffix (RFC 3339) — the only form a capsule or a report ever holds."""

from __future__ import annotations

import datetime as _dt
from typing import Any

from .errors import CapsuleError
from .header import valid_timestamp


def format_now(now: Any = None) -> str:
    """Accepts ``None`` (the clock), a callable returning any accepted form, a ``datetime``, epoch seconds, or an
    RFC 3339 / ISO-8601 string. Fractions of a second are truncated."""
    if callable(now):
        now = now()
    if now is None:
        now = _dt.datetime.now(_dt.timezone.utc)
    if isinstance(now, (int, float)) and not isinstance(now, bool):
        try:
            now = _dt.datetime.fromtimestamp(now, _dt.timezone.utc)
        except (OverflowError, OSError, ValueError):
            raise CapsuleError("bad-options", "now is out of range") from None
    if isinstance(now, str):
        if valid_timestamp(now):
            return now
        try:
            now = _dt.datetime.fromisoformat(now.replace("Z", "+00:00"))
        except ValueError:
            raise CapsuleError("bad-options", "now is not a valid timestamp") from None
    if isinstance(now, _dt.datetime):
        if now.tzinfo is None:
            now = now.replace(tzinfo=_dt.timezone.utc)
        text = now.astimezone(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        if not valid_timestamp(text):
            raise CapsuleError("bad-options", "now is out of range")
        return text
    raise CapsuleError("bad-options", "now is not a valid timestamp")
