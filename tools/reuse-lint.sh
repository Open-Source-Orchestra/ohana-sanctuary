#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
#
# tools/reuse-lint.sh — the OFFICIAL `reuse lint` (https://reuse.software, the FSFE) over this repository: the second judge of law L15.
# `node tools/reuse-check.mjs` is the offline gate and needs nothing; this script runs the real tool when it is installed, and says how to install it when it is not.
#
#   tools/reuse-lint.sh              exit 0 compliant · 1 not compliant (the tool's own report) · 3 the tool is not installed (nothing was checked)
#   OHANA_REUSE_PYTHON=/path/to/python tools/reuse-lint.sh      use a particular interpreter that has `reuse` installed
#
# Install it privately, in a virtual environment (nothing system-wide):
#   python3 -m venv ~/.venvs/reuse && ~/.venvs/reuse/bin/pip install reuse
#   OHANA_REUSE_PYTHON=~/.venvs/reuse/bin/python tools/reuse-lint.sh
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CANDIDATES=("${OHANA_REUSE_PYTHON:-}" "$ROOT/.venv-reuse/bin/python" "$HOME/.venvs/reuse/bin/python" "python3")
for py in "${CANDIDATES[@]}"; do
  [ -n "$py" ] || continue
  if [ "${py#*/}" != "$py" ] && [ ! -x "$py" ]; then continue; fi
  if "$py" -I -m reuse --version >/dev/null 2>&1; then
    echo "reuse-lint: $("$py" -I -m reuse --version 2>&1 | head -1) (via $py)"
    exec "$py" -I -m reuse --root "$ROOT" lint
  fi
done
echo "reuse-lint: the official 'reuse' tool is not installed — nothing was checked (exit 3)." >&2
echo "  install it privately:  python3 -m venv ~/.venvs/reuse && ~/.venvs/reuse/bin/pip install reuse" >&2
echo "  then run:              OHANA_REUSE_PYTHON=~/.venvs/reuse/bin/python tools/reuse-lint.sh" >&2
echo "  (the offline gate  node tools/reuse-check.mjs  needs no installation and runs in the test suite)" >&2
exit 3
