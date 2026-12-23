// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Mutation twins: break ONE enforcing line in a throwaway copy of the source and prove the matching safety property then FAILS. A test that cannot fail is not a test.
// Covers: the kind grammar (vectors) · NOT_FOUND over a bounded window · fail-closed on a non-200 · the mainnet gate · the 0600 rule · "only an ohatag line is submitted" ·
// the Reserve's "a failing adapter never blocks a receipt".
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, symlink, writeFile, rm, chmod } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { startMirror, page, mirrorMessage } from './helpers/mirror.mjs';
import { makeWorld, closeWorld } from '../../reserve/test/helpers/world.mjs';
import { cleanupAfterAll } from '../../reserve/test/helpers/tmp.mjs';

cleanupAfterAll();
const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(PKG, '..', '..');
const VECTORS = JSON.parse(await readFile(join(PKG, 'spec', 'vectors', 'ohatag-v1.json'), 'utf8'));
const scratch = mkdtempSync(join(tmpdir(), 'hcs-mutants-'));
const servers = []; const worlds = [];
after(async () => { for (const s of servers) await s.close(); for (const w of worlds) await closeWorld(w); await rm(scratch, { recursive: true, force: true }); });
let k = 0;

/** A copy of this package's src with one line changed; the mutation target must occur exactly once. */
async function mutant(file, from, to) {
  const root = join(scratch, `m${++k}`);
  await mkdir(join(root, 'packages', 'hcs-anchor'), { recursive: true });
  await cp(join(PKG, 'src'), join(root, 'packages', 'hcs-anchor', 'src'), { recursive: true });
  const p = join(root, 'packages', 'hcs-anchor', 'src', file);
  const src = await readFile(p, 'utf8');
  assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once in ${file}: ${from.slice(0, 80)}`);
  await writeFile(p, src.replace(from, () => to));
  return import(pathToFileURL(join(root, 'packages', 'hcs-anchor', 'src', 'index.mjs')).href);
}
/** The same for packages/reserve (its src imports ../../capsule-core relatively, so the layout is kept). */
async function reserveMutant(file, from, to) {
  const root = join(scratch, `r${++k}`);
  await mkdir(join(root, 'packages', 'reserve'), { recursive: true });
  await cp(join(REPO, 'packages', 'reserve', 'src'), join(root, 'packages', 'reserve', 'src'), { recursive: true });
  await symlink(join(REPO, 'packages', 'capsule-core'), join(root, 'packages', 'capsule-core'));
  const p = join(root, 'packages', 'reserve', 'src', file);
  const src = await readFile(p, 'utf8');
  assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once in ${file}: ${from.slice(0, 80)}`);
  await writeFile(p, src.replace(from, () => to));
  return import(pathToFileURL(join(root, 'packages', 'reserve', 'src', 'index.mjs')).href);
}
const SHA_A = randomBytes(32).toString('hex');

// the properties, written once, run against the real source AND the mutant
const P = {
  async invalidVectorsRefused(m) { for (const v of VECTORS.invalid) assert.throws(() => m.buildAnchor(v.sha256_in, v.kind), v.why); },
  async boundedWindowIsHonest(m) {
    const s = await startMirror([page([mirrorMessage(m.buildAnchor(SHA_A, 'bless'), 3, '3')], '/api/v1/topics/0.0.1/messages?page=2'), page([])]); servers.push(s);
    assert.equal((await m.verifyAnchor({ sha256: '0'.repeat(64), topic: '0.0.1', base: s.base, maxPages: 1 })).verdict, 'NOT_FOUND_IN_WINDOW');
  },
  async non200FailsClosed(m) {
    const s = await startMirror([page([])], { mode: 'forbidden' }); servers.push(s);
    await assert.rejects(m.verifyAnchor({ sha256: SHA_A, topic: '0.0.1', base: s.base }), (e) => e.code === 'mirror_http');
  },
  async mainnetRefused(m) { assert.throws(() => m.assertWriteAllowed({ network: 'mainnet', env: {} }), (e) => e.code === 'mainnet_refused'); },
  async looseFileRefused(m) {
    const p = join(scratch, `loose-${++k}.env`);
    await writeFile(p, `ACCOUNT_ID=0.0.1\nPRIVATE_KEY=${randomBytes(32).toString('hex')}\n`); await chmod(p, 0o644);
    assert.throws(() => m.readOperator({ file: p }), (e) => e.code === 'key_perms');
  },
  async onlyEnvelopesSubmitted(m) { await assert.rejects(m.submitAnchor({ dryRun: true, topic: '0.0.1', bytes: Buffer.from('hello'), env: {} }), (e) => e.code === 'bad_envelope'); },
  // after PAʻA's review of 23 Dec 2026
  async everyReceiptTypeAnchors(m) { const { RECEIPT_TYPES } = await import('../../reserve/src/receipts.mjs'); for (const t of RECEIPT_TYPES) m.receiptAnchor({ type: t, id: SHA_A }); },
  async ambiguousNeverUpgraded(m) {
    const h = (n) => ({ sequence_number: n, consensus_timestamp: `170000000${n}.000000001` });
    const v = await m.createHcsAnchors({ topic: '0.0.1', env: {}, submit: async () => ({ sequence: 1 }), verify: async () => ({ verdict: 'AMBIGUOUS', anchors: [h(1), h(2)] }) }).verify({ type: 'rested', id: SHA_A });
    assert.equal(v.verdict, 'AMBIGUOUS'); assert.equal(v.sequence, null); assert.equal(v.consensus_timestamp, null);
  },
};

describe('the properties hold on the real source', () => {
  for (const [name, fn] of Object.entries(P)) test(name, async () => { await fn(await import('../src/index.mjs')); });
});

describe('each mutant makes its property fail', () => {
  const M = [
    ['invalidVectorsRefused', 'envelope.mjs', 'export const KIND_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;', 'export const KIND_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;'],
    ['boundedWindowIsHonest', 'readback.mjs', "(page.truncated ? 'NOT_FOUND_IN_WINDOW' : 'NOT_FOUND');\n  const result = {", "'NOT_FOUND';\n  const result = {"],
    ['non200FailsClosed', 'readback.mjs', 'if (res.status !== 200) throw', 'if (false) throw'],
    ['mainnetRefused', 'anchor.mjs', "if (network === 'mainnet' && (iMeanMainnet !== true || env?.OHANA_MAINNET !== '1'))", 'if (false)'],
    ['looseFileRefused', 'operator.mjs', 'if ((st.mode & 0o077) !== 0) throw', 'if (false) throw'],
    ['onlyEnvelopesSubmitted', 'anchor.mjs', 'parseAnchor(bytes) === null ||', ''],
    ['everyReceiptTypeAnchors', 'envelope.mjs', 'return buildAnchor(receipt.id, anchorKindOf(receipt.type));', 'return buildAnchor(receipt.id, receipt.type);'],
    ['ambiguousNeverUpgraded', 'adapter.mjs', "const hit = r.verdict === 'ANCHORED' && Array.isArray(r.anchors) && r.anchors.length === 1 ? r.anchors[0] : null;", 'const hit = Array.isArray(r.anchors) && r.anchors.length >= 1 ? r.anchors[0] : null;'],
  ];
  for (const [prop, file, from, to] of M) {
    test(`${prop} ← ${file}: ${from.slice(0, 60)}…`, async () => {
      const m = await mutant(file, from, to);
      await assert.rejects(P[prop](m), undefined, `the mutant of ${file} was not caught by ${prop}`);
    });
  }
});

describe('the Reserve twin: a failing adapter never blocks a receipt', () => {
  const FROM = '/* anchoring is evidence, not a gate: the receipt stands, the failure is recorded */';
  const adapter = () => ({ name: 'fake', async anchor() { throw Object.assign(new Error('down'), { code: 'mirror_unreachable' }); } });
  test('real source: rest() succeeds and records `failed`', async () => {
    const w = await makeWorld({ anchors: adapter() }); worlds.push(w);
    await w.reserve.rest('aria');
    assert.equal(w.reserve.state('aria'), 'resting');
    assert.equal(w.reserve.publicView().agents[0].anchor, 'failed');
  });
  test('mutant (the catch rethrows): the same rest() now throws — so the property can fail', async () => {
    const impl = await reserveMutant('reserve.mjs', FROM, 'throw err;');
    // a minimal Reserve on the mutant implementation, with the world's pack
    const { writePack, standardProbes } = await import('../../reserve/test/helpers/world.mjs');
    const { createFsStorage, createLocalRuntime, initKeys } = impl;
    const dir = join(scratch, `rw-${++k}`); await mkdir(dir, { recursive: true });
    const { ownerKeys, refKey } = await initKeys(dir);
    const sandboxRoot = join(dir, 'sanctuary', 'sandboxes');
    const { scanForSecrets } = await import('../../reserve/src/capsule-bridge.mjs'); // a pure scanner; the real one is fine for the mutant's runtime
    const reserve = impl.createReserve({ dir, ownerKeys, refKey, storage: [createFsStorage({ root: join(dir, 'copy-a') }), createFsStorage({ root: join(dir, 'copy-b') })], runtimes: { local: createLocalRuntime({ sandboxRoot, scan: scanForSecrets }) }, anchors: adapter() });
    const packDir = join(dir, 'pack'); await writePack(packDir);
    await reserve.register({ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward', srcDir: packDir, faces: ['aria'], doors: ['a.example'], probes: await standardProbes(packDir) });
    await assert.rejects(reserve.rest('aria'), (e) => e.code === 'mirror_unreachable');
    await reserve.close();
  });
});
