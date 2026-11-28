# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""ohcap — an independent Python implementation of ``ohana-capsule/0.1`` (verify · restore · create).

Written from the specification (``spec/capsule-0.1.md`` including §13) and the vectors, not ported from the Node
reference. Standard library + ``cryptography`` only.

*Client-side encrypted; we cannot read it.* Whoever stores a capsule sees chunk sizes, how many chunks, timing, an opaque
``agent_ref``, the owner's **public** key and which kinds of key wrap exist. Lose every key and the capsule is gone.
"""

from __future__ import annotations

from .canon import canonicalize, parse_canonical, parse_strict
from .create import BUILTIN_DENY, DEFAULT_ALLOW, CreateResult, create_capsule, is_builtin_denied
from .errors import CLASSES as ERROR_CLASSES
from .errors import CapsuleError
from .globs import match_glob
from .header import DEFAULT_CHUNK_SIZE
from .prims import SPEC, SUITE
from .restore import RestoreResult, restore_capsule
from .scanner import EXTRA_RULE_IDS, RULE_IDS, scan_for_secrets
from .source import FsSource, chunk_object_name, fs_source, list_capsule_files
from .verify import VerifyResult, inspect_capsule_header, verify_capsule
from .wraps import Passphrase, PassphraseRecipient, RawKey, RawRecipient, X25519Key, X25519Recipient

__version__ = "0.1.0a0"

__all__ = [
    "BUILTIN_DENY", "DEFAULT_ALLOW", "is_builtin_denied", "DEFAULT_CHUNK_SIZE", "ERROR_CLASSES", "EXTRA_RULE_IDS", "RULE_IDS", "SPEC", "SUITE",
    "CapsuleError", "CreateResult", "FsSource", "Passphrase", "PassphraseRecipient", "RawKey", "RawRecipient",
    "RestoreResult", "VerifyResult", "X25519Key", "X25519Recipient", "canonicalize", "chunk_object_name",
    "create_capsule", "fs_source", "inspect_capsule_header", "list_capsule_files", "match_glob", "parse_canonical",
    "parse_strict", "restore_capsule", "scan_for_secrets", "verify_capsule",
]
