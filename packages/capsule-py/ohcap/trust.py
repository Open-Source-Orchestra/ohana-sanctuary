# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The trust anchor (spec §4, §13.6; PAʻA finding CAP-1, hardening wave X; typed anchors PAʻA PQ-1/PQ-3, 21 Dec 2026).

*A signature authenticates a key, not a person.* An ``x25519`` wrap needs only the recipient's **public** key, and that key is
printed to be shared: anyone can build a perfectly valid, self-signed capsule addressed to you, holding any ``core/SOUL.md``.
Only the owner key you expect tells your capsules from theirs — so ``verify`` and ``restore`` **refuse** (``owner-untrusted``)
unless the caller names it (``expected_owner_pub``; CLI ``--owner-pub`` / ``--owner-bundle``) or says out loud that it accepts the risk
(``allow_untrusted=True``; CLI ``--allow-untrusted``; only the boolean ``True`` counts). An anchor, once given, always wins: a
different owner is refused even when the opt-out is set. ``trusted = sig_ok ∧ id_ok ∧ owner_matches`` — never true for a
capsule whose signature or id is wrong, even if the owner field equals the expected key (that key is public: anyone can copy it into
a header). A check of ``agent_ref`` against a ``ref_key`` is **not** an equivalent anchor: ``agent_ref`` is public too.

**The anchor is typed by its shape** (spec 0.2 §9): an Ed25519 ``owner_pub`` (43 base64url characters, or the 32 bytes) matches a 0.1
header only; an ``owner_id`` (``"oid1:"`` + 43 characters) matches a 0.2 header only — the hybrid signature is then checked against the
header's bundle, so the ML-DSA half is always consulted, and a classical artifact under a hybrid identity is ``owner-untrusted``, never a
classical-only pass; the owner **bundle** ``{ed25519_pub, mldsa65_pub}`` matches a 0.2 header by its owner_id and a 0.1 capsule of the SAME
owner, sealed before the upgrade, by its Ed25519 half — reported ``legacy`` — unless the caller closed that door (``accept_legacy=False``).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from . import b64u
from .errors import CapsuleError
from .header import is_owner_id, is_pq, owner_id_of, owner_identity
from .prims import ct_equal

NO_ANCHOR_MESSAGE = (
    "no trusted owner key was supplied (expected_owner_pub): anyone can sign a capsule addressed to your public recovery key, "
    "so an unanchored capsule is not treated as yours. Pass the owner public key, or allow_untrusted=True to accept the risk"
)
ANCHOR_MALFORMED = (
    "anchor malformed: expected_owner_pub must be an Ed25519 owner_pub (43 base64url characters or 32 bytes), an owner_id "
    '("oid1:" + 43 base64url characters), or the owner bundle {ed25519_pub, mldsa65_pub} — a mistyped anchor is refused, never read as "no anchor"'
)


@dataclass(frozen=True)
class Anchor:
    """A normalised trust anchor. ``kind`` ∈ {"ed25519", "owner_id", "bundle"}; ``ed25519_pub`` is None for an owner_id anchor."""

    kind: str
    id: str
    ed25519_pub: str | None
    bundle: dict | None


def normalize_anchor(expected: Any) -> Anchor | None:
    """The expected owner as a typed ``Anchor`` (or ``None`` = no anchor). Accepts the b64u Ed25519 key, its 32 raw bytes, an owner_id
    string, or the owner bundle dict. A value that is none of these is a ``bad-options`` error — a mistyped anchor must never silently
    become "no anchor"."""
    if expected is None:
        return None
    if isinstance(expected, Anchor):
        return expected
    if isinstance(expected, (bytes, bytearray, memoryview)):
        raw = bytes(expected)
        if len(raw) != 32:
            raise CapsuleError("bad-options", ANCHOR_MALFORMED)
        s = b64u.encode(raw)
        return Anchor("ed25519", s, s, None)
    if isinstance(expected, str):
        if is_owner_id(expected):
            return Anchor("owner_id", expected, None, None)
        if b64u.is_canonical(expected, 32):
            return Anchor("ed25519", expected, expected, None)
        raise CapsuleError("bad-options", ANCHOR_MALFORMED)
    if isinstance(expected, dict):
        if set(expected.keys()) == {"ed25519_pub", "mldsa65_pub"} and b64u.is_canonical(expected["ed25519_pub"], 32) and b64u.is_canonical(expected["mldsa65_pub"], 1952):
            bundle = {"ed25519_pub": expected["ed25519_pub"], "mldsa65_pub": expected["mldsa65_pub"]}
            return Anchor("bundle", owner_id_of(bundle), bundle["ed25519_pub"], bundle)
        raise CapsuleError("bad-options", ANCHOR_MALFORMED)
    raise CapsuleError("bad-options", ANCHOR_MALFORMED)


def judge_owner(anchor: Anchor | str | None, allow_untrusted: Any, header_or_identity: Any, accept_legacy: bool = True) -> tuple[bool, CapsuleError | None]:
    """Step (4) of spec §4 (0.2 §9). Returns ``(owner_matches, refusal)``; ``refusal`` is ``owner-untrusted`` or ``None``.

    * an anchor was given: it matches the header BY KIND (a 0.2 header by owner_id — an owner_id anchor or a bundle; a 0.1 header by owner_pub —
      an Ed25519 anchor or a bundle's classical half) → ``(True, None)``; differs → refused, **whatever** ``allow_untrusted`` says;
      a 0.1 header matched by a bundle is *legacy*; with ``accept_legacy=False`` it is refused too;
    * no anchor, ``allow_untrusted is True`` → ``(False, None)``: accepted, and never ``trusted``;
    * no anchor, anything else → refused.
    ``header_or_identity`` is the parsed header (preferred) or, for callers that still pass it, the bare identity string of a 0.1 header."""
    if anchor is not None:
        if isinstance(anchor, str):
            anchor = normalize_anchor(anchor)
        matches, legacy = owner_matches(anchor, header_or_identity)
        if matches and legacy and accept_legacy is not True:
            return False, CapsuleError(
                "owner-untrusted",
                "a classical (0.1) capsule of an upgraded owner is refused: accept_legacy is off (every agent has been re-sealed post-quantum; the old Ed25519 key no longer vouches alone)",
            )
        if matches:
            return True, None
        return False, CapsuleError("owner-untrusted", _mismatch_message(anchor, header_or_identity))
    if allow_untrusted is not True:
        return False, CapsuleError("owner-untrusted", NO_ANCHOR_MESSAGE)
    return False, None


def owner_matches(anchor: Anchor, header_or_identity: Any) -> tuple[bool, bool]:
    """→ ``(matches, legacy)`` for a header (dict) or a bare 0.1 identity string."""
    if isinstance(header_or_identity, dict):
        pq = is_pq(header_or_identity)
        identity = owner_identity(header_or_identity)
    else:
        pq = is_owner_id(header_or_identity)
        identity = str(header_or_identity)
    if pq:
        return (anchor.kind != "ed25519" and ct_equal(anchor.id, identity)), False
    if anchor.ed25519_pub is None:
        return False, False
    m = ct_equal(anchor.ed25519_pub, identity)
    return m, (m and anchor.kind == "bundle")


def _mismatch_message(anchor: Anchor, header_or_identity: Any) -> str:
    pq = is_pq(header_or_identity) if isinstance(header_or_identity, dict) else is_owner_id(header_or_identity)
    if pq and anchor.kind == "ed25519":
        return "an Ed25519 key anchors no post-quantum (0.2) capsule: pass the owner_id or the owner bundle"
    if not pq and anchor.kind == "owner_id":
        return "a classical (0.1) capsule is not vouched for by a hybrid owner_id: the ML-DSA half cannot be checked on a classical artifact (pass the owner bundle for a pre-upgrade capsule)"
    return "the capsule is signed by a key other than the expected owner key"


def is_legacy(anchor: Anchor | None, header: dict) -> bool:
    """True when the header is a 0.1 capsule matched by a bundle anchor's Ed25519 half (an owner who upgraded after sealing it)."""
    if anchor is None:
        return False
    m, legacy = owner_matches(anchor, header)
    return m and legacy
