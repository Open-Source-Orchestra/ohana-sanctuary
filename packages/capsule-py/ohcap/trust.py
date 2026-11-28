# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The trust anchor (spec §4, §13.6; PAʻA finding CAP-1, hardening wave X).

*A signature authenticates a key, not a person.* An ``x25519`` wrap needs only the recipient's **public** key, and that key is
printed to be shared: anyone can build a perfectly valid, self-signed capsule addressed to you, holding any ``core/SOUL.md``.
Only the owner key you expect tells your capsules from theirs — so ``verify`` and ``restore`` **refuse** (``owner-untrusted``)
unless the caller names it (``expected_owner_pub``; CLI ``--owner-pub``) or says out loud that it accepts the risk
(``allow_untrusted=True``; CLI ``--allow-untrusted``; only the boolean ``True`` counts). An anchor, once given, always wins: a
different ``owner_pub`` is refused even when the opt-out is set. ``trusted = sig_ok ∧ id_ok ∧ owner_matches`` — never true for a
capsule whose signature or id is wrong, even if ``owner_pub`` equals the expected key (that key is public: anyone can copy it into
a header). A check of ``agent_ref`` against a ``ref_key`` is **not** an equivalent anchor: ``agent_ref`` is public too.
"""

from __future__ import annotations

from typing import Any

from . import b64u
from .errors import CapsuleError
from .prims import ct_equal

NO_ANCHOR_MESSAGE = (
    "no trusted owner key was supplied (expected_owner_pub): anyone can sign a capsule addressed to your public recovery key, "
    "so an unanchored capsule is not treated as yours. Pass the owner public key, or allow_untrusted=True to accept the risk"
)


def normalize_anchor(expected: Any) -> str | None:
    """The expected owner key as canonical b64u (or ``None`` = no anchor). Accepts the b64u text or the 32 raw bytes. A value that is
    neither is a ``bad-options`` error — a mistyped anchor must never silently become "no anchor"."""
    if expected is None:
        return None
    if isinstance(expected, (bytes, bytearray, memoryview)):
        raw = bytes(expected)
        if len(raw) != 32:
            raise CapsuleError("bad-options", "expected_owner_pub must be 32 bytes (or their base64url text)")
        return b64u.encode(raw)
    if isinstance(expected, str) and b64u.is_canonical(expected, 32):
        return expected
    raise CapsuleError("bad-options", "expected_owner_pub must be 32 bytes of base64url (the owner public key)")


def judge_owner(anchor: str | None, allow_untrusted: Any, owner_pub: str) -> tuple[bool, CapsuleError | None]:
    """Step (4) of spec §4. Returns ``(owner_matches, refusal)``; ``refusal`` is ``owner-untrusted`` or ``None``.

    * an anchor was given: matches → ``(True, None)``; differs → refused, **whatever** ``allow_untrusted`` says;
    * no anchor, ``allow_untrusted is True`` → ``(False, None)``: accepted, and never ``trusted``;
    * no anchor, anything else → refused."""
    if anchor is not None:
        if ct_equal(anchor, owner_pub):
            return True, None
        return False, CapsuleError("owner-untrusted", "the capsule is signed by a key other than the expected owner key")
    if allow_untrusted is not True:
        return False, CapsuleError("owner-untrusted", NO_ANCHOR_MESSAGE)
    return False, None
