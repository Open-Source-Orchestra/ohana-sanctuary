// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Spec §8 — "every runtime/storage adapter must pass": the SAME suite runs against three runtime adapters (local brain · openai-compatible against a
// mock server · taurus against a fake Taurus agent API) and six storage adapters (filesystem · in-memory · filecoin against a fake Synapse client, behind its
// owner-signed consent gate, beside an in-memory copy · thirds: the memory-in-thirds composite over home ×2 + swarm + filecoin in-memory thirds (the 0.1 legacy roles), law L25 ·
// triangle: the 0.2 roles — three in-memory SIDES (swarm · filecoin · third) that vote and two in-memory MIRRORS that never do · s3 — the
// object storage adapter on the s3 driver against a fake S3 that verifies SigV4, behind the cloud consent gate, beside an in-memory copy). Law L13: any model, any
// server. (Restart safety is in crash.test.mjs.)
// The `thirds` column proves ONE thing: a thirds adapter whose thirds AGREE behaves like any single adapter under the Reserve — the damage helpers below hurt every
// member of every third identically, so no disagreement, quorum, anchor or repair is exercised here. Disagreement is thirds.test.mjs's job (and law L25's).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCountingStorage, createMemStorage, createFsStorage, verifyReceiptChain } from '../src/index.mjs';
import { createFilecoinStorage, signFilecoinConsent } from '../src/adapters/storage-filecoin.mjs';
import { createObjectStorage, signCloudConsent } from '../src/adapters/storage-object.mjs';
import { createS3Driver } from '../src/adapters/drivers/s3.mjs';
import { createThirdsStorage } from '../src/adapters/storage-thirds.mjs';
import { startFakeSynapse } from './helpers/fake-synapse.mjs';
import { startFakeS3 } from './helpers/fake-s3.mjs';
import { objectBase } from '../src/copies.mjs';
import { listTree } from '../src/sandbox.mjs';
import { sha256Hex } from '../src/util.mjs';
import { closeWorld, makeWorld, wakeA, HOURS_FACT, B_FACT, OWNER_FACT } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
after(async () => { for (const w of worlds) { await closeWorld(w); if (w.s3) await w.s3.close(); } });
const FREE = { prices: { in_per_mtok_cents: 0, out_per_mtok_cents: 0 } };
const FREE_TAURUS = { prices: { per_ask_cents: 0 } };
const S3_KEY = { accessKeyId: 'FAKEKEYID00000000001', secretAccessKey: 'fake-secret-access-key-' + 'q'.repeat(17) }; // what the fake S3 demands; obviously synthetic (not AWS's AKIA… shape, law L18)

async function build(rtKind, stKind, extra = {}) {
  const synapse = stKind === 'filecoin' ? startFakeSynapse() : null;
  const s3 = stKind === 's3' ? await startFakeS3({ accounts: { [S3_KEY.accessKeyId]: S3_KEY.secretAccessKey } }) : null;
  const gate = { choice: 'ciphertext-copy' };
  let s3driver = null;
  const storageOverride = stKind === 'mem' ? () => [createCountingStorage(createMemStorage({ id: 'mem-copy-alpha-7f3' })), createMemStorage({ id: 'mem-copy-beta-9c1' })]
    : stKind === 'filecoin' ? () => [createCountingStorage(createFilecoinStorage({ client: synapse.client, gate })), createMemStorage({ id: 'mem-beside-filecoin-2c4' })]
      : stKind === 'thirds' ? () => [createCountingStorage(createThirdsStorage({ thirds: { home: [createMemStorage({ id: 'thirds-home-pg-1' }), createMemStorage({ id: 'thirds-home-pg-2' })], swarm: createMemStorage({ id: 'thirds-swarm' }), filecoin: createMemStorage({ id: 'thirds-filecoin' }) } })), createMemStorage({ id: 'mem-beside-thirds-5e1' })]
      : stKind === 'triangle' ? () => [createCountingStorage(createThirdsStorage({ triangle: { swarm: createMemStorage({ id: 'tri-swarm' }), filecoin: createMemStorage({ id: 'tri-filecoin' }), third: createMemStorage({ id: 'tri-arweave' }) }, mirrors: [createMemStorage({ id: 'tri-disk', name: 'disk' }), createMemStorage({ id: 'tri-drive', name: 'drive' })] })), createMemStorage({ id: 'mem-beside-triangle-7a2' })]
        : stKind === 's3' ? () => { s3driver = createS3Driver({ endpoint: s3.url, bucket: s3.bucket, region: s3.region, credentials: S3_KEY }); return [createCountingStorage(createObjectStorage({ driver: s3driver, gate })), createMemStorage({ id: 'mem-beside-s3-5e8' })]; }
          : (s) => [createCountingStorage(s[0]), s[1]];
  const w = await makeWorld({ plainKeys: true, openai: rtKind === 'openai', openaiOptions: FREE, taurus: rtKind === 'taurus', taurusOptions: FREE_TAURUS, storageOverride, ...extra, agent: { runtime: rtKind, ...(extra.agent ?? {}) } });
  if (synapse) { gate.agentRef = w.ref; gate.ownerPub = w.ownerKeys.publicKey; gate.consent = signFilecoinConsent({ agentRef: w.ref, chain: 'calibration', ownerKeys: w.bundle.owner }); w.synapse = synapse; }
  if (s3) { gate.agentRef = w.ref; gate.ownerPub = w.ownerKeys.publicKey; gate.consent = signCloudConsent({ agentRef: w.ref, provider: 's3', account: s3driver.place(), ownerKeys: w.bundle.owner }); w.s3 = s3; }
  worlds.push(w);
  w.rt = w.runtimes[rtKind];
  w.kind = { rtKind, stKind };
  return w;
}
const headBase = (w) => { const e = w.reserve.get('aria'); return objectBase(e.agent_ref, e.head.seq, e.head.capsule_id); };
// storage-agnostic damage helpers (work on the files of a copy, whatever the adapter: fs files, mem entries, or the pieces a fake Filecoin service holds)
async function chunkPaths(w, i) { const base = headBase(w); return (await w.storage[i].list(base)).filter((p) => p.includes('/chunks/')); }
const innerOf = (w, i) => w.storage[i].inner ?? w.storage[i];
const thirdsMembers = (inner) => [...inner._thirds.flatMap((t) => t.members), ...(inner._mirrors ?? [])]; // every side member AND every mirror: the damage helpers hurt every copy identically
async function flipChunks(w, i) {
  for (const p of await chunkPaths(w, i)) {
    const inner = innerOf(w, i);
    const raw = inner._files ?? null;
    if (inner.kind === 'filecoin') w.synapse.flip(inner.index[p].pieceCid);
    else if (inner.kind === 's3') w.s3.flip(inner.index[p].ref);
    else if (inner.kind === 'thirds') { for (const m of thirdsMembers(inner)) { const f = m._files; if (f.has(p)) { const b = Buffer.from(f.get(p)); b[b.length >> 1] ^= 1; f.set(p, b); } } }
    else if (raw) { const b = Buffer.from(raw.get(p)); b[b.length >> 1] ^= 1; raw.set(p, b); } else {
      const root = w.storageRoots[i]; const b = await readFile(join(root, p)); b[b.length >> 1] ^= 1; await writeFile(join(root, p), b);
    }
  }
}
async function dropCopy(w, i) {
  const base = headBase(w);
  const inner = innerOf(w, i);
  if (inner.kind === 'filecoin') { for (const p of await inner.list(base)) w.synapse.drop(inner.index[p].pieceCid); } else if (inner.kind === 'thirds') { for (const m of thirdsMembers(inner)) for (const p of [...m._files.keys()]) if (p.startsWith(base)) m._files.delete(p); } else if (inner.kind === 's3') { for (const p of await inner.list(base)) w.s3.drop(inner.index[p].ref); } else if (inner._files) { const raw = inner._files; for (const p of [...raw.keys()]) if (p.startsWith(base)) raw.delete(p); } else {
    const { rm } = await import('node:fs/promises'); await rm(join(w.storageRoots[i], base), { recursive: true });
  }
}
const sandboxGen = (w) => join(w.sandboxRoot, 'aria', `g${String(w.reserve.get('aria').sandbox.gen).padStart(4, '0')}`);
const ask = (w, text, extra = {}) => w.reserve.ask('aria', { text, context: { door: 'a.example', face: 'aria', session_ref: 'a'.repeat(64), ...extra } });
/** what the remote mind was last given: the system prompt (openai) · the whole wake message (taurus: header + system prompt + visitor block) */
const lastSystem = (w) => (w.kind.rtKind === 'taurus' ? w.fake.requests.at(-1).body.message : w.mock.requests.at(-1).body.messages[0].content);
const remoteCalls = (w) => (w.kind.rtKind === 'taurus' ? w.fake : w.mock).requests.length;

for (const rtKind of ['local', 'openai', 'taurus']) {
  for (const stKind of ['fs', 'mem', 'filecoin', 'thirds', 'triangle', 's3']) {
    describe(`conformance · runtime=${rtKind} · storage=${stKind}`, () => {
      test('rest → wake round trip at core, project and full: the right files come back and the agent can show it', async () => {
        const w = await build(rtKind, stKind);
        await w.reserve.rest('aria');
        const levels = [['core', { hydrate: 'core', project: null }], ['project', {}], ['full', { from: { kind: 'owner', id: 'cli' }, hydrate: 'full', project: null, door: null, face: null }]];
        const want = { core: 3, project: 6, full: 10 };
        for (const [level, req] of levels) {
          const out = await w.reserve.wake(wakeA(w, { ...req, session: `s-${level}` }));
          assert.equal(out.receipt.wake.hydrate, level);
          assert.equal(out.receipt.detail.restore.files_restored, want[level]);
          assert.ok(out.receipt.detail.restore.probes.every((p) => p.ok));
          const r = await ask(w, 'when does the garden door open?', level === 'full' ? { actor: 'owner', project: null, door: null } : {});
          if (rtKind === 'local') assert.equal(r.text.includes('nine in the morning'), level !== 'core', level);
          else {
            const sys = lastSystem(w);
            assert.ok(sys.includes('I am Aria, a door steward'), 'the SOUL came back');
            assert.equal(sys.includes(HOURS_FACT), level !== 'core', `door memory only from "project" up (${level})`);
            assert.equal(sys.includes(OWNER_FACT), level === 'full', 'the owner\'s private notes only at "full"');
            assert.ok(!sys.includes(B_FACT) || level === 'full', 'another door\'s pack only at "full" for the owner');
          }
          assert.match(r.text, /a machine \(AI agent\)/);
          await w.reserve.rest('aria');
        }
        assert.equal((await w.reserve.verifyChain('aria')).ok, true);
      });

      test('wrong key → refusal, state unchanged', async () => {
        const w = await build(rtKind, stKind);
        await w.reserve.rest('aria');
        const { generateX25519 } = await import('../../capsule-core/src/index.mjs');
        const { OwnerKeys, createReserve } = await import('../src/index.mjs');
        const wrong = generateX25519();
        const keys = new OwnerKeys({ publicKey: w.bundle.owner.publicKey, secretKey: w.bundle.owner.secretKey, recovery: { publicKey: wrong.publicKey, secretKey: wrong.secretKey } });
        const r2 = createReserve({ dir: w.dir, ownerKeys: keys, refKey: w.refKey, storage: w.storage, runtimes: w.runtimes, clock: w.clock, tmpDir: w.tmpDir });
        const before = JSON.stringify(r2.get('aria'));
        await assert.rejects(() => r2.wake(r2.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'x' })), { code: 'wrong_key' });
        assert.equal(JSON.stringify(r2.get('aria')), before);
      });

      test('tampered chunk (every copy) → quarantined + alarm receipt, no wake', async () => {
        const w = await build(rtKind, stKind);
        await w.reserve.rest('aria');
        await flipChunks(w, 0); await flipChunks(w, 1);
        await assert.rejects(() => w.reserve.wake(wakeA(w)), (e) => e.code === 'quarantined' && e.details.receipt.type === 'quarantined');
        assert.equal(w.reserve.state('aria'), 'quarantined');
        assert.equal((await w.reserve.receipts('aria')).filter((r) => r.type === 'woke').length, 0);
        assert.deepEqual(await readdir(join(w.sandboxRoot, 'aria')), ['g0001'], 'no restored plaintext remains');
        if (rtKind !== 'local') assert.equal(remoteCalls(w), 0, 'the remote mind was never given anything from a tampered capsule');
      });

      test('missing copy → falls through to the next copy', async () => {
        const w = await build(rtKind, stKind);
        await w.reserve.rest('aria');
        await dropCopy(w, 0);
        const out = await w.reserve.wake(wakeA(w));
        assert.deepEqual(out.receipt.copies.map((c) => c.ok), [false, true]);
        assert.equal(w.reserve.state('aria'), 'active');
      });

      test('only the chunk files the hydration level needs are fetched', async () => {
        const w = await build(rtKind, stKind);
        await w.reserve.rest('aria');
        const base = headBase(w);
        const total = (await chunkPaths(w, 0)).length;
        assert.equal(total, 4);
        const need = { core: 1, project: 2, full: 4 };
        for (const [level, req] of [['core', { hydrate: 'core', project: null }], ['project', {}], ['full', { from: { kind: 'owner', id: 'cli' }, hydrate: 'full', project: null, door: null, face: null }]]) {
          const e = w.reserve.get('aria');
          const b = objectBase(e.agent_ref, e.head.seq, e.head.capsule_id);
          w.storage[0].reset();
          await w.reserve.wake(wakeA(w, { ...req, session: `n-${level}` }));
          const chunks = w.storage[0].gets().filter((p) => p.startsWith(b) && p.includes('/chunks/'));
          assert.equal(chunks.length, need[level], `${level}: ${chunks.length} chunk files`);
          assert.equal(new Set(chunks).size, chunks.length);
          await w.reserve.rest('aria');
        }
        void base;
      });

      test('two concurrent wakes are one restore', async () => {
        const w = await build(rtKind, stKind);
        await w.reserve.rest('aria');
        let n = 0;
        const real = w.rt.provision;
        w.rt.provision = async (a) => { n += 1; return real(a); };
        const [a, b] = await Promise.all([w.reserve.wake(wakeA(w, { session: 'one' })), w.reserve.wake(wakeA(w, { session: 'two' }))]);
        assert.equal(n, 1);
        assert.equal((await w.reserve.receipts('aria')).filter((r) => r.type === 'woke').length, 1);
        assert.equal([a, b].filter((x) => x.joined).length, 1);
      });

      test('rate-limit and budget refusals make no runtime call', async () => {
        const w = await build(rtKind, stKind, { agent: { policy: { wake: { max_per_hour: 1, budget: { max_turns: 1, max_ms: 60000, max_cost_cents: 50 } } } } });
        await w.reserve.rest('aria');
        await w.reserve.wake(wakeA(w, { session: 'first-visit', budget: { max_turns: 1 } }));
        await w.reserve.rest('aria');
        await assert.rejects(() => w.reserve.wake(wakeA(w, { session: 'second-visit' })), { code: 'rate_limited' });
        w.clock.advance(3_700_000);
        await w.reserve.wake(wakeA(w, { session: 'third-visit' }));
        let calls = 0;
        const real = w.rt.ask;
        w.rt.ask = async (...a) => { calls += 1; return real(...a); };
        assert.equal((await ask(w, 'who are you?')).refused, null);
        const second = await ask(w, 'who are you?');
        assert.equal(second.refused, 'budget_turns');
        assert.equal(calls, 1);
      });

      test('reclaim refused without approval; the adapter itself never touches anything outside the sandbox root', async () => {
        const w = await build(rtKind, stKind);
        const kept = await w.reserve.rest('aria');
        assert.equal(kept.reclaim, null);
        assert.equal((await listTree(join(w.sandboxRoot, 'aria', 'g0001'))).length > 5, true, 'no approval, no deletion');
        const ap = { approved_by: 'owner', scope: 'synthetic-sandbox', slug: 'aria' };
        await assert.rejects(() => w.rt.reclaim({ slug: 'aria', dir: join(w.sandboxRoot, 'aria') }), { code: 'reclaim_not_approved' });
        for (const dir of [join(w.sandboxRoot, '..', 'sanctuary-evil'), w.sandboxRoot, join(w.sandboxRoot, 'aria', '..', '..'), '/tmp', join(w.dir, 'copies')]) {
          await assert.rejects(() => w.rt.reclaim({ slug: 'aria', dir, approval: ap }), { code: 'path_escape' }, dir);
        }
        assert.ok((await readdir(w.sandboxRoot)).includes('aria'));
        const done = await w.reserve.reclaim('aria', { approval: { scope: 'synthetic-sandbox' } });
        assert.ok(done.reclaim.bytes > 0);
        assert.ok(!(await readdir(w.sandboxRoot)).includes('aria'));
      });

      test('receipts verify and chain; the public view leaks no private field', async () => {
        const w = await build(rtKind, stKind);
        await w.reserve.rest('aria');
        await w.reserve.wake(wakeA(w, { paid: { rail: 'x402', network: 'eip155:8453', amount: '4200', receipt_hash: sha256Hex('paid') } }));
        await w.reserve.drill('aria');
        await w.reserve.drill('aria', { kind: 'ciphertext' });
        await w.reserve.rest('aria');
        const rs = await w.reserve.receipts('aria');
        const e = w.reserve.get('aria');
        const v = verifyReceiptChain(rs, { ownerPub: w.bundle.owner.publicKey, agentRef: e.agent_ref, head: e.receipt_head });
        assert.equal(v.ok, true, JSON.stringify(v.errors));
        assert.deepEqual(rs.map((r) => r.seq), rs.map((_, i) => i + 1));
        const json = JSON.stringify(w.reserve.publicView());
        for (const t of [e.agent_ref, e.head.capsule_id, w.dir, 'a.example', 'b.example', 'eip155', 'x402', ...e.storage.map((s) => s.root ?? s.id)]) assert.ok(!json.includes(t), `leaked ${t}`);
      });
    });
  }
}
