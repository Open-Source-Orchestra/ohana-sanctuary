// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The COUNT AND SIZE CAPS of spec §13.2 ("Counts and sizes"): the reference enforces exactly the documented numbers, at the boundary (the limit passes, one more is
// `manifest-malformed`), and the numbers in the spec text are the numbers in the code — lane B (capsule-py) enforces the same table (tests/test_manifest_caps.py).
// And the probe read limit (64 MiB): a longer restored file fails its probe WITHOUT being read; a link or anything but a regular file fails it too.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile, symlink, open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest } from '../src/manifest.mjs';
import { runProbes, MAX_PROBE_FILE } from '../src/probes.mjs';
import { sha256hex } from '../src/crypto.mjs';
import { tmp, cleanup, openerFor, cc, writeTree, newKeys, recipientsFor, AGENT as CAPSULE_AGENT } from './helpers/fixtures.mjs';

after(cleanup);
const here = dirname(fileURLToPath(import.meta.url));
const SPEC = readFileSync(join(here, '../../../spec/capsule-0.1.md'), 'utf8');

const EMPTY = sha256hex(Buffer.alloc(0));
const AGENT = { slug: 'aria', name: 'Aria', born: '2026-11-28', lineage: [] };
const HEADER = { chunk_size: 64, chunks: { count: 0 } };
const file = (group, path) => ({ bytes: 0, group, mode: 0o644, offset: 0, path, sha256: EMPTY });

/** A valid manifest of empty files (so no chunk is needed) with the knob under test turned. */
function manifest({ projects = 0, probes = [], growth = [], blocked = [], allow = [], deny = [] } = {}) {
  const groups = [{ bytes: 0, chunks: [], kind: 'core', name: 'core' }];
  const files = [file('core', 'core/SOUL.md')];
  for (let i = 0; i < projects; i++) {
    const name = `p${String(i).padStart(6, '0')}`;
    groups.push({ bytes: 0, chunks: [], kind: 'project', name: `project:${name}` });
    files.push(file(`project:${name}`, `project-packs/${name}/f.md`));
  }
  return { spec: 'ohana-capsule/0.1', agent: AGENT, policy: { allow, deny }, groups, files, chunk_ct_sha256: [], growth, blocked, probes };
}
const verdict = (m) => { try { validateManifest(m, HEADER); return 'ok'; } catch (e) { return e.class; } };
const probe = (extra) => ({ id: 'p', kind: 'json-path', path: 'core/SOUL.md', pointer: '', equals: 0, ...extra });
const nested = (containers, innermost = 1) => { let v = innermost; for (let i = 0; i < containers; i++) v = [v]; return v; };

// [what, limit, builder(n), the words of spec §13.2 that state it]
const CAPS = [
  ['groups', 100000, (n) => manifest({ projects: n - 1 }), /`100000` groups/],
  ['growth entries', 100000, (n) => manifest({ growth: Array.from({ length: n }, () => ({ t: '2026-11-28T04:00:00Z', type: 'skill_added', ref: 'x', hash: null })) }), /`100000` `growth` entries/],
  ['blocked entries', 200000, (n) => manifest({ blocked: Array.from({ length: n }, (_, i) => ({ action: 'excluded', path: `x/${i}`, reason: 'secret:jwt' })) }), /`200000` `blocked` entries/],
  ['probes', 1000, (n) => manifest({ probes: Array.from({ length: n }, (_, i) => probe({ id: `p${i}` })) }), /`1000` probes/],
  ['policy.allow globs', 256, (n) => manifest({ allow: Array(n).fill('core/**') }), /`policy\.allow` and `policy\.deny` at most `256` globs/],
  ['policy.deny globs', 256, (n) => manifest({ deny: Array(n).fill('**/*.tmp') }), /`256` globs each/],
  ['blocked.path characters', 65536, (n) => manifest({ blocked: [{ action: 'excluded', path: 'a'.repeat(n), reason: 'not-allowed' }] }), /`blocked\.path` is at most `65536` characters/],
  ['json-path pointer characters', 1024, (n) => manifest({ probes: [probe({ pointer: `/${'a'.repeat(n - 1)}` })] }), /pointer at most `1024`/],
  ['probe `equals` nesting (containers)', 16, (n) => manifest({ probes: [probe({ equals: nested(n) })] }), /nest at most `16` containers deep/],
  ['`equals` array items', 10000, (n) => manifest({ probes: [probe({ equals: Array(n).fill(0) })] }), /`10000` items per array/],
  ['`equals` object keys', 1000, (n) => manifest({ probes: [probe({ equals: Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, 0])) })] }), /`1000` keys per object/],
];

for (const [what, limit, build, words] of CAPS) {
  test(`§13.2 caps: ${what} — ${limit} are accepted, ${limit + 1} are \`manifest-malformed\`; the spec says so`, () => {
    assert.equal(verdict(build(limit)), 'ok', `${limit} ${what}`);
    assert.equal(verdict(build(limit + 1)), 'manifest-malformed', `${limit + 1} ${what}`);
    assert.match(SPEC, words, `spec §13.2 must state the cap on ${what}`);
  });
}

test('§13.2 caps: restricted JSON — the value is at depth 0, no value may sit deeper than 16 (a scalar inside 17 arrays is refused, an empty array may be the 17th container); integers lie within ±2^53', () => {
  const emptyIn = (containers) => { let v = []; for (let i = 1; i < containers; i++) v = [v]; return v; }; // `containers` arrays, the innermost empty
  assert.equal(verdict(manifest({ probes: [probe({ equals: emptyIn(17) })] })), 'ok', 'the 17th container (an empty array) sits at depth 16');
  assert.equal(verdict(manifest({ probes: [probe({ equals: emptyIn(18) })] })), 'manifest-malformed');
  assert.equal(verdict(manifest({ probes: [probe({ equals: nested(16) })] })), 'ok', 'a scalar inside 16 arrays sits at depth 16');
  assert.equal(verdict(manifest({ probes: [probe({ equals: nested(17) })] })), 'manifest-malformed');
  assert.equal(verdict(manifest({ probes: [probe({ equals: 2 ** 53 })] })), 'ok');
  assert.equal(verdict(manifest({ probes: [probe({ equals: -(2 ** 53) })] })), 'ok');
  assert.equal(verdict(manifest({ probes: [probe({ equals: 2 ** 53 + 2 })] })), 'manifest-malformed');
  assert.equal(verdict(manifest({ probes: [probe({ equals: 1.5 })] })), 'manifest-malformed', 'no floats');
});

test('§13.2 caps: the probe file limit is 64 MiB — the same number in the code and in the spec', () => {
  assert.equal(MAX_PROBE_FILE, 64 * 1024 * 1024);
  assert.match(SPEC, new RegExp(`\`${MAX_PROBE_FILE}\` bytes \\(64 MiB\\)`));
});

// ─────────────── the probe reads a restored file as DATA: within the limit, a regular file, never followed ───────────────

test('probes: a file above the limit fails its probe without being read; a file at the limit passes; a link fails (a probe never follows one)', async () => {
  const root = await tmp('probe-lim-');
  await mkdir(join(root, 'core'), { recursive: true });
  await writeFile(join(root, 'core', 'exact.txt'), 'x'.repeat(10));
  await writeFile(join(root, 'core', 'over.txt'), 'x'.repeat(11));
  await writeFile(join(root, 'core', 'real.txt'), 'x'.repeat(5));
  await symlink(join(root, 'core', 'real.txt'), join(root, 'core', 'link.txt'));
  const p = (id, path) => ({ id, kind: 'file-contains', path, needle: 'x' });
  const probes = [p('exact', 'core/exact.txt'), p('over', 'core/over.txt'), p('link', 'core/link.txt'), p('missing', 'core/missing.txt')];
  const restored = new Set(probes.map((q) => q.path));
  const { results } = await runProbes(probes, restored, root, { maxBytes: 10 });
  assert.deepEqual(results, [{ id: 'exact', ok: true }, { id: 'over', ok: false }, { id: 'link', ok: false }, { id: 'missing', ok: false }]);
  // and with the real limit the same files all pass but the link and the missing one
  const real = await runProbes(probes, restored, root);
  assert.deepEqual(real.results.map((r) => r.ok), [true, true, false, false]);
});

test('probes (end to end): a restored file of exactly 64 MiB can be probed, one byte more fails its probe — and the capsule itself restores either way', async () => {
  for (const [size, ok] of [[MAX_PROBE_FILE, true], [MAX_PROBE_FILE + 1, false]]) {
    const root = await tmp('probe-big-');
    const src = join(root, 'src');
    await writeTree(src, { 'core/SOUL.md': 'I am Aria.\n' });
    await mkdir(join(src, 'memory'), { recursive: true });
    const fh = await open(join(src, 'memory', 'big.bin'), 'w'); // a sparse file of NULs
    await fh.truncate(size);
    await fh.close();
    const k = newKeys();
    const made = await cc.createCapsule({
      srcDir: src, outDir: join(root, 'out'), agent: CAPSULE_AGENT, policy: { allow: ['core/**', 'memory/**'] }, recipients: recipientsFor(k), ownerSecretKey: k.owner.secretKey, refKey: k.refKey,
      chunkSize: 4 * 1024 * 1024, probes: [{ id: 'size', kind: 'file-sha256', path: 'memory/big.bin', sha256: sha256hex(Buffer.alloc(size)) }],
    });
    const r = await cc.restoreCapsule({ dir: made.dir, destDir: join(root, 'dest'), recipient: openerFor(k), hydrate: 'full', expectedOwnerPub: k.owner.publicKey });
    assert.equal(r.report.files_restored, r.report.files_total, `${size} bytes: every file was restored`);
    assert.equal(r.report.probes[0].ok, ok, `${size} bytes: the probe ${ok ? 'passes' : 'fails'}`);
    assert.equal(r.ok, ok, `${size} bytes`);
  }
});
