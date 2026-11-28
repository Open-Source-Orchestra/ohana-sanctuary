// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The OFFICIAL `reuse` tool (https://reuse.software, the FSFE) as a SECOND JUDGE of law L15. A checker that only agrees with itself is a mirror, not a teacher (LEFTY's audit, 28 Nov 2026):
// tools/reuse-check.mjs is the offline gate; this helper runs the real thing whenever it is installed and the law test compares the two verdicts file by file.
//   findReuse()            → { python, version } of the first interpreter that has `reuse` installed, or null  (OHANA_REUSE_PYTHON · <repo>/.venv-reuse · ~/.venvs/reuse · the build machine's private venv · python3)
//   reuseLint(root, found) → { status, json }  the exit status and the parsed `reuse lint --json` of a tree  (python -I: nothing from the tree's own folder is imported)
// Not a test file (the runner only picks up *.test.mjs). Install it privately:  python3 -m venv ~/.venvs/reuse && ~/.venvs/reuse/bin/pip install reuse   (see tools/reuse-lint.sh)
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { REPO } from './env.mjs';

/** The first python that can `import reuse` → { python, version } | null. */
export function findReuse() {
  const candidates = [process.env.OHANA_REUSE_PYTHON, join(REPO, '.venv-reuse', 'bin', 'python'), join(homedir(), '.venvs', 'reuse', 'bin', 'python'), '/workspace/tmp/reuse-venv/bin/python', 'python3'].filter(Boolean);
  for (const py of candidates) {
    if (py.includes('/') && !existsSync(py)) continue;
    const r = spawnSync(py, ['-I', '-m', 'reuse', '--version'], { encoding: 'utf8', timeout: 20000 });
    if (r.status === 0) return { python: py, version: (/version\s+([0-9][0-9.]*)/.exec(String(r.stdout) + String(r.stderr)) || [])[1] || 'unknown' };
  }
  return null;
}

/** Run `reuse lint --json` over a tree. → { status, json (or null), stderr } */
export function reuseLint(root, { python }) {
  const r = spawnSync(python, ['-I', '-m', 'reuse', '--root', root, 'lint', '--json'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 120000 });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { json = null; }
  return { status: r.status, json, stderr: String(r.stderr || '').slice(0, 400) };
}

/** The licence expression of every file the official tool judged, normalised ("A AND B" → sorted set): { path → 'A AND B' }, from the valid expressions it read. */
export function effectiveOf(json) {
  const out = {};
  for (const f of json.files || []) {
    const ids = new Set();
    for (const e of f.spdx_expressions || []) if (e.is_valid) for (const part of String(e.value).split(/\s+AND\s+/)) ids.add(part.trim());
    out[f.path] = [...ids].sort().join(' AND ');
  }
  return out;
}
