# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""pytest wiring for ohcap.

``python3 -I -m pytest`` (what ``tests/run-all.mjs`` runs) ignores PYTHONPATH and the current directory, so the package
directory is added here, explicitly, from this file's own location. Temporary files go under ``/workspace/tmp`` (the
container's root disk is small) when it exists, and are removed when the session ends.
"""

from __future__ import annotations

import os
import shutil
import sys
import uuid
from pathlib import Path

import pytest

PKG = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PKG))
sys.path.insert(0, str(Path(__file__).resolve().parent))

_BASE: Path | None = None


def pytest_configure(config):
    global _BASE
    root = Path(os.environ.get("OHCAP_TEST_TMP") or ("/workspace/tmp" if Path("/workspace/tmp").is_dir() else ""))
    if str(root):
        _BASE = root / f"ohcap-pytest-{os.getpid()}-{uuid.uuid4().hex[:6]}"
        _BASE.mkdir(parents=True, exist_ok=True)
        if not config.option.basetemp:
            config.option.basetemp = _BASE / "tmp"


def pytest_unconfigure(config):
    if _BASE is not None:
        shutil.rmtree(_BASE, ignore_errors=True)


@pytest.fixture(scope="session")
def vectors():
    from helpers.vectors import load_vectors

    return load_vectors()


@pytest.fixture()
def work(tmp_path) -> Path:
    """A private scratch directory for one test."""
    p = tmp_path / "w"
    p.mkdir()
    return p
