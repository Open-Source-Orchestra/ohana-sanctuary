# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""``python3 -I -m ohcap …`` (needs ``ohcap`` importable: ``pip install ./packages/capsule-py``) or, without installing,
``python3 -I packages/capsule-py/bin/ohcap …``."""

import sys

from .cli import main

if __name__ == "__main__":
    sys.exit(main())
