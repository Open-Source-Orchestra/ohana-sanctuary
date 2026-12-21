# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Stable error classes of ``ohana-capsule/0.1`` (spec §13.8).

Messages never contain passphrases, keys, plaintext, or the text that matched a secret rule:
only paths, rule ids, counts and line numbers.
"""

from __future__ import annotations

# spec §13.8 — the identifiers are the contract; messages are for humans.
CLASSES = (
    "bad-options", "bad-json", "bad-encoding", "bad-glob", "bad-key", "bad-recipient", "bad-agent", "bad-rng",
    "capsule-missing", "header-missing", "header-malformed", "unsupported-spec", "unsupported-suite", "unsupported-kdf",
    "capsule-id-mismatch", "signature-missing", "signature-malformed", "signature-invalid", "owner-untrusted",
    "manifest-missing", "manifest-hash-mismatch", "manifest-decrypt-failed", "manifest-malformed",
    "chunk-missing", "chunk-hash-mismatch", "chunk-count-mismatch", "chunk-unexpected", "chunk-decrypt-failed",
    "chunk-length-mismatch", "file-hash-mismatch", "stream-length-mismatch", "unexpected-entry",
    "previous-mismatch", "previous-invalid", "wrong-key", "project-not-found",
    "dest-not-empty", "dest-is-symlink", "dest-not-directory", "dest-unusable",
    "secrets-found", "nothing-to-capsule", "path-collision", "file-changed", "exists", "source-unreadable",
    "probe-failed", "internal-error",
    "pq-unsupported",  # 0.2: a post-quantum capsule on a runtime without ML-KEM-768 / ML-DSA-65 — refused, never judged by its classical half
)
CLASS_SET = frozenset(CLASSES)


class CapsuleError(Exception):
    """A refusal with a stable class (``err.cls``). ``findings`` is set for ``secrets-found``
    (``[{path, rule, line}]`` — never the matched text)."""

    def __init__(self, cls: str, message: str | None = None, *, findings: list | None = None):
        if cls not in CLASS_SET:  # a programming error, not user data
            raise ValueError("unknown capsule error class")
        self.cls = cls
        self.message = message or cls
        self.findings = findings
        super().__init__(f"{cls}: {self.message}")

    def to_dict(self) -> dict:
        return {"class": self.cls, "message": self.message}


def internal_error(exc: BaseException) -> CapsuleError:
    """Wrap a non-capsule exception: the message carries only the exception *type*, never user data."""
    return CapsuleError("internal-error", f"unexpected {type(exc).__name__}")
