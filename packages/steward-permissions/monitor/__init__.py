# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Read-only spend-limit monitor for MetaMask Advanced Permissions (ERC-7715/7710).

A watcher, not a wallet: it reads public chain data, decodes the delegations a
human actually signed, measures what moved, and says whether it added up.
Stdlib only. Keyless. No custody. No writes, ever.

Idea credit: Renat Kamartdinov, who proposed exactly this prototype on
2026-10-07 — see CREDIT.md. This implementation is ours.
"""

__version__ = "1.0.0"
