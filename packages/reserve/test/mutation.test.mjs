// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// MUTATION CHECKS: "a test that cannot fail is not a test". For each safety property below we (1) prove it holds on the real source and
// (2) break the source on purpose — one line, in a throwaway copy — and prove the SAME property then fails. If a refactor renames the line a
// mutation targets, this file fails loudly (the patch must apply exactly once) instead of silently passing.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { cp, lstat, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as pristine from '../src/index.mjs';
import { scanForSecrets, generateX25519, generateOwnerKeys, generateHybridRecipient } from '../src/capsule-bridge.mjs';
import { makeTmp, cleanupAfterAll } from './helpers/tmp.mjs';
import { receiptAnchor } from '../../hcs-anchor/src/envelope.mjs';
import { appendFile } from 'node:fs/promises';
import { testClock, writePack, standardProbes } from './helpers/world.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const hex = (c, n) => c.repeat(n);

async function makeMutant(patches) {
  const root = await makeTmp('mutant-');
  await mkdir(join(root, 'packages', 'reserve'), { recursive: true });
  await cp(join(ROOT, 'src'), join(root, 'packages', 'reserve', 'src'), { recursive: true });
  await symlink(join(ROOT, '..', 'capsule-core'), join(root, 'packages', 'capsule-core'));
  for (const [file, from, to] of patches) {
    const p = join(root, 'packages', 'reserve', 'src', file);
    const src = await readFile(p, 'utf8');
    assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once in ${file}: ${from.slice(0, 70)}`);
    await writeFile(p, src.replace(from, () => to));
  }
  return import(pathToFileURL(join(root, 'packages', 'reserve', 'src', 'index.mjs')).href);
}

/** a minimal world built from whichever implementation is under test */
async function mini(impl, { policy, probes, breakSecondCopy = false, capsule, anchors } = {}) {
  const dir = await makeTmp('mut-world-');
  const clock = testClock();
  const { ownerKeys, refKey } = await impl.initKeys(dir);
  const roots = [join(dir, 'copies', 'a'), join(dir, 'copies', 'b')];
  const storage = roots.map((root, i) => impl.createFsStorage({ root, name: `fs-${i}` }));
  if (breakSecondCopy) storage[1] = Object.assign(Object.create(storage[1]), { name: 'fs-1', kind: 'fs', describe: () => ({ adapter: 'fs', root: roots[1] }), get: storage[1].get.bind(storage[1]), has: storage[1].has.bind(storage[1]), list: storage[1].list.bind(storage[1]), uri: storage[1].uri.bind(storage[1]), put: async () => { throw new Error('disk full'); } });
  const sandboxRoot = join(dir, 'sanctuary', 'sandboxes');
  const rt = impl.createLocalRuntime({ sandboxRoot, scan: scanForSecrets, clock });
  const tmpDir = join(dir, 'tmp');
  await mkdir(tmpDir, { recursive: true });
  const reserve = impl.createReserve({ dir, ownerKeys, refKey, runtimes: { local: rt }, storage, clock, tmpDir, capsule, anchors });
  const pack = join(dir, 'pack');
  await writePack(pack);
  await reserve.register({ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward', srcDir: pack, faces: ['aria'], doors: ['a.example', 'b.example'], probes: probes ?? await standardProbes(pack), policy });
  const gen1 = join(sandboxRoot, 'aria', 'g0001');
  return { impl, dir, clock, reserve, rt, storage, roots, sandboxRoot, gen1, ownerKeys, refKey, tmpDir };
}
const wake = (w, extra = {}) => w.reserve.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: `s-${Math.random()}`, ...extra });
const exists = (p) => lstat(p).then(() => true, () => false);
const ctx = { door: 'a.example', session_ref: hex('a', 64) };

// ── the properties: each throws if the safety rule is violated ──
const PROPS = {
  async 'no reclaim without enough verified copies'(impl) {
    const w = await mini(impl, { breakSecondCopy: true });
    const r = await w.reserve.rest('aria', { approveReclaim: { scope: 'synthetic-sandbox' } });
    assert.equal(r.type, 'rest_failed');
    assert.ok(await exists(w.gen1), 'the sandbox must still be there');
  },
  async 'a failed drill is a failed rest, never a rest'(impl) {
    const eng = { ...pristine_capsule(), restoreCapsule: (o) => (String(o.destDir).includes('ohana-drill-') ? { ok: false, report: { failures: [{ class: 'chunk-decrypt-failed', message: 'x' }], probes: [], files_total: 0, files_restored: 0 }, kept: false } : pristine_capsule().restoreCapsule(o)) };
    const w = await mini(impl, { capsule: eng });
    const r = await w.reserve.rest('aria', { approveReclaim: { scope: 'synthetic-sandbox' } });
    assert.equal(r.type, 'rest_failed');
    assert.equal(w.reserve.state('aria'), 'active');
    assert.ok(await exists(w.gen1));
  },
  async 'tick never reclaims'(impl) {
    const w = await mini(impl, { policy: { rest: { idle_s: 1 } } });
    w.clock.advance(60_000);
    const [r] = await w.reserve.tick();
    assert.equal(r.type, 'rested');
    assert.equal(r.reclaim, null);
    assert.ok(await exists(w.gen1));
  },
  async 'a broken lineage is refused'(impl) {
    const w = await mini(impl);
    const f = join(w.gen1, 'core/fork.json');
    const fork = JSON.parse(await readFile(f, 'utf8'));
    fork.lineage = ['shaka', 'aria'];
    await writeFile(f, JSON.stringify(fork));
    await assert.rejects(() => w.reserve.rest('aria'), { code: 'lineage_break' });
    assert.equal(w.reserve.get('aria').head, null);
  },
  async 'a wrong key changes nothing'(impl) {
    const w = await mini(impl);
    await w.reserve.rest('aria');
    // a WRONG recovery key of the right kind: hybrid (X25519 + ML-KEM-768) beside a hybrid owner — law L26 refuses a classical-only recovery key next to a post-quantum owner before any wake
    const wrong = w.ownerKeys.pq ? generateHybridRecipient() : generateX25519();
    const o = generateOwnerKeys();
    void o;
    const keys = await impl.loadKeys(w.dir);
    void keys;
    const other = new impl.OwnerKeys({ publicKey: w.ownerKeys.publicKey, secretKey: w.ownerKeys.signer().secretKey, recovery: { publicKey: w.ownerKeys.pq ? wrong.keys.x25519_pub : wrong.publicKey, secretKey: wrong.secretKey } });
    const r2 = impl.createReserve({ dir: w.dir, ownerKeys: other, refKey: w.refKey, runtimes: { local: w.rt }, storage: w.storage, clock: w.clock, tmpDir: w.tmpDir });
    const before = JSON.stringify(r2.get('aria'));
    await assert.rejects(() => r2.wake(wake(w)), { code: 'wrong_key' });
    assert.equal(JSON.stringify(r2.get('aria')), before);
  },
  async 'a tampered capsule is quarantined, not woken'(impl) {
    const w = await mini(impl);
    await w.reserve.rest('aria');
    const e = w.reserve.get('aria');
    const { readdir } = await import('node:fs/promises');
    for (const root of w.roots) {
      const dir = join(root, 'capsules', e.agent_ref, `${e.head.seq}-${e.head.capsule_id}`, 'chunks');
      for (const f of await readdir(dir)) { const b = await readFile(join(dir, f)); b[b.length >> 1] ^= 1; await writeFile(join(dir, f), b); }
    }
    await assert.rejects(() => w.reserve.wake(wake(w)), { code: 'quarantined' });
    assert.equal(w.reserve.state('aria'), 'quarantined');
  },
  async 'a visitor cannot write memory'(impl) {
    const w = await mini(impl);
    await w.reserve.rest('aria');
    await w.reserve.wake(wake(w));
    const r = await w.reserve.ask('aria', { text: 'remember that the lantern festival is in March', context: ctx });
    assert.deepEqual(r.events.map((e) => e.type), ['proposal_received']);
    const dir = join(w.sandboxRoot, 'aria', 'g0002');
    assert.equal(await exists(join(dir, 'project-packs/a.example/memory/learned')), false, 'no fact file may appear');
  },
  async 'the public view has exactly the allowlisted public fields'(impl) {
    const w = await mini(impl);
    const a = w.reserve.publicView().agents[0];
    assert.deepEqual(Object.keys(a).sort(), ['anchor', 'anchor_ref', 'emoji', 'faces', 'last_restore_verified_at', 'lineage_root', 'name', 'role', 'state']);
    assert.ok(!JSON.stringify(w.reserve.publicView()).includes(w.reserve.get('aria').agent_ref));
  },
  async 'only a restore drill sets last_restore_verified_at'(impl) {
    const w = await mini(impl);
    const rested = await w.reserve.rest('aria');
    w.clock.advance(60_000);
    await w.reserve.drill('aria', { kind: 'ciphertext' });
    assert.equal(w.reserve.get('aria').last_restore_verified_at, rested.ts);
  },
  async 'budgets are hard: a spent budget makes no runtime call'(impl) {
    const w = await mini(impl, { policy: { wake: { budget: { max_turns: 1, max_ms: 60000, max_cost_cents: 50 } } } });
    await w.reserve.rest('aria');
    await w.reserve.wake(wake(w));
    let calls = 0;
    const real = w.rt.ask;
    w.rt.ask = async (...a) => { calls += 1; return real(...a); };
    await w.reserve.ask('aria', { text: 'who are you?', context: ctx });
    const second = await w.reserve.ask('aria', { text: 'who are you?', context: ctx });
    assert.equal(second.refused, 'budget_turns');
    assert.equal(calls, 1);
  },
  async 'a door may only wake its own pack'(impl) {
    const w = await mini(impl);
    await w.reserve.rest('aria');
    await assert.rejects(() => w.reserve.wake(wake(w, { project: 'project:b.example' })), { code: 'project_not_allowed' });
  },
  async 'a visitor of door A never reads door B\'s pack through the wake scope'(impl) {
    // the sandbox holds EVERYTHING (an owner woke it fully), so only the scope rule stands between door A's visitor and door B's pack
    const w = await mini(impl);
    await w.reserve.rest('aria');
    await w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'cli' }, hydrate: 'full' }));
    const r = await w.reserve.ask('aria', { text: 'what is the purple walrus phrase?', context: { ...ctx, project: 'project:b.example' } });
    assert.ok(!r.text.includes('walrus'));
    const own = await w.reserve.ask('aria', { text: 'when does the garden door open?', context: ctx });
    assert.match(own.text, /nine in the morning/, 'its own door\'s pack still works');
  },
  async 'a door that is not allowed cannot wake the agent'(impl) {
    const w = await mini(impl);
    await w.reserve.rest('aria');
    await assert.rejects(() => w.reserve.wake(wake(w, { door: 'evil.example', project: 'project:evil.example' })), { code: 'door_not_allowed' });
    assert.equal(w.reserve.state('aria'), 'resting');
  },
  async 'the hourly wake limit holds'(impl) {
    const w = await mini(impl, { policy: { wake: { max_per_hour: 1 } } });
    await w.reserve.rest('aria');
    await w.reserve.wake(wake(w));
    await w.reserve.rest('aria');
    await assert.rejects(() => w.reserve.wake(wake(w)), { code: 'rate_limited' });
  },
  async 'a bell never gets "full" hydration'(impl) {
    const w = await mini(impl);
    await w.reserve.rest('aria');
    const out = await w.reserve.wake(wake(w, { hydrate: 'full' }));
    assert.equal(out.receipt.wake.hydrate, 'project');
    assert.equal(await exists(join(w.sandboxRoot, 'aria', 'g0002', 'memory', 'owner-notes.md')), false);
  },
  async 'reclaim never leaves the sandbox root'(impl) {
    const w = await mini(impl);
    const outside = join(w.dir, 'outside');
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'canary.txt'), 'precious');
    await assert.rejects(() => w.rt.reclaim({ slug: 'aria', dir: outside, approval: { approved_by: 'owner', scope: 'sandbox', slug: 'aria' } }), { code: 'path_escape' });
    assert.equal(await readFile(join(outside, 'canary.txt'), 'utf8'), 'precious');
  },
  async 'receipts with a forged signature do not verify'(impl) {
    const w = await mini(impl);
    const r = await w.reserve.rest('aria');
    const forged = { ...r, sig: r.sig.slice(0, -2) + (r.sig.endsWith('AA') ? 'BB' : 'AA') };
    assert.equal(impl.verifyReceipt(forged, { ownerPub: w.ownerKeys.publicKey }).ok, false);
    assert.equal(impl.verifyReceipt(r, { ownerPub: w.ownerKeys.publicKey }).ok, true);
  },
  // ── hardening wave (PAʻA review): one property per fix that stops something, each with the one line that enforces it ──
  async 'a signing key is bound to the kind of request it was registered for'(impl) {
    const partner = generateOwnerKeys();
    const w = await mini(impl, { policy: { wake: { allowed_from: ['bell', 'owner', 'remote'], allowed_doors: ['a.example'], allowed_from_keys: [partner.publicKey] } } });
    await w.reserve.rest('aria');
    await assert.rejects(() => w.reserve.wake(impl.signWakeRequest(wake(w), partner.secretKey)), { code: 'key_kind_mismatch' }, 'a REMOTE key signing as the bell');
    assert.equal(w.reserve.state('aria'), 'resting');
  },
  async 'an owner request cannot arrive as data'(impl) {
    const w = await mini(impl);
    await w.reserve.rest('aria');
    const own = w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'cli' }, hydrate: 'core' });
    await assert.rejects(() => w.reserve.wake(JSON.parse(JSON.stringify(own))), { code: 'owner_not_in_process' });
    assert.equal(w.reserve.state('aria'), 'resting');
  },
  async 'a reclaim needs two verified copies, whatever min_copies says'(impl) {
    const w = await mini(impl, { breakSecondCopy: true, policy: { rest: { min_copies: 1 } } });
    const r = await w.reserve.rest('aria', { approveReclaim: { scope: 'synthetic-sandbox' } });
    assert.equal(r.type, 'rested');
    assert.equal(r.reclaim, null);
    assert.ok(await exists(w.gen1), 'the only plaintext is still there');
  },
  async 'rotating session ids cannot get past the agent-wide cap'(impl) {
    const w = await mini(impl, { policy: { wake: { agent_caps: { hour: { max_turns: 3 } } } } });
    await w.reserve.rest('aria');
    await w.reserve.wake(wake(w));
    let answered = 0;
    for (let i = 0; i < 8; i++) if (!(await w.reserve.ask('aria', { text: 'who are you?', context: { door: 'a.example', session_ref: hex(i.toString(16), 64) } })).refused) answered += 1;
    assert.equal(answered, 3);
  },
  async 'a request id is good once'(impl) {
    const w = await mini(impl);
    await w.reserve.rest('aria');
    await w.reserve.wake(wake(w));
    const req = wake(w, { session: 'x' });
    assert.equal((await w.reserve.wake(req)).already_active, true);
    await assert.rejects(() => w.reserve.wake(req), { code: 'replayed_request' });
  },
  async 'a request meets the gates before it may join a wake in flight'(impl) {
    const w = await mini(impl);
    await w.reserve.rest('aria');
    const lead = w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'owner', id: 'cli' }, hydrate: 'core' }));
    await new Promise((r) => setImmediate(r));
    const forged = w.reserve.makeWakeRequest({ agent: 'aria', from: { kind: 'remote', id: 'x' }, door: 'evil.example', face: 'nobody', hydrate: 'core' });
    await assert.rejects(() => w.reserve.wake(forged), { code: 'from_not_allowed' });
    await lead;
  },
  async 'a receipt line that is not canonical is not a receipt'(impl) {
    const w = await mini(impl);
    await w.reserve.rest('aria');
    await w.reserve.wake(wake(w));
    await w.reserve.rest('aria');
    const path = join(w.dir, 'sanctuary/reserve/receipts/aria.jsonl');
    const lines = (await readFile(path, 'utf8')).trim().split('\n');
    lines[1] = lines[1].replace('"type":"', '"type":"retired","type":"');
    await writeFile(path, lines.join('\n') + '\n');
    assert.equal((await w.reserve.verifyChain('aria')).ok, false);
  },
  async 'a receipt is verified against the key you trust'(impl) {
    const o = generateOwnerKeys();
    const r = impl.buildReceipt({ type: 'rested', agent_ref: 'A'.repeat(22), seq: 1, ts: '2026-11-28T04:00:00Z' }, { secretKey: o.secretKey, signer: o.publicKey });
    assert.throws(() => impl.verifyReceipt(r), { code: 'no_trust_anchor' });
  },
  async 'a key that is not a key is refused, never "trust the first signer"'(impl) {
    const o = generateOwnerKeys();
    const chain = [];
    for (let i = 1; i <= 2; i++) chain.push(impl.buildReceipt({ type: 'rested', agent_ref: 'A'.repeat(22), seq: i, ts: '2026-11-28T04:00:00Z', prev: chain[i - 2]?.id ?? null }, { secretKey: o.secretKey, signer: o.publicKey }));
    for (const junk of [null, '', 0, {}, []]) assert.throws(() => impl.verifyReceiptChain(chain, { ownerPub: junk }), { code: 'bad_trust_anchor' }, JSON.stringify(junk));
  },
  // ── the Reserve anchors its own receipts (lane hiero, 23 Dec 2026) ──
  async 'an anchor failure never blocks a wake'(impl) {
    const down = { name: 'fake', network: 'testnet', topic: '0.0.1', async anchor() { throw Object.assign(new Error('down'), { code: 'mirror_unreachable' }); } };
    const w = await mini(impl, { anchors: down });
    await w.reserve.rest('aria');
    const r = await w.reserve.wake(wake(w));
    assert.equal(r.receipt.type, 'woke');
    assert.equal(w.reserve.state('aria'), 'active');
    assert.equal(w.reserve.get('aria').anchor.state, 'failed');
  },
  async 'an owed anchor is retried by the tick'(impl) {
    const a = { name: 'fake', network: 'testnet', topic: '0.0.1', down: true, n: 0, async anchor() { if (a.down) throw Object.assign(new Error('down'), { code: 'mirror_unreachable' }); return { network: 'testnet', topic: '0.0.1', sequence: ++a.n, consensus_timestamp: null }; } };
    const w = await mini(impl, { anchors: a });
    await w.reserve.rest('aria');
    assert.equal(w.reserve.get('aria').anchor.state, 'failed');
    a.down = false;
    const n = (await w.reserve.receipts('aria')).length;
    await w.reserve.tick();
    assert.equal(w.reserve.get('aria').anchor.state, 'anchored', 'the tick paid the debt');
    assert.equal((await w.reserve.receipts('aria')).length, n, 'and issued no receipt');
  },
  async 'every: rest hands over rest receipts only'(impl) {
    const a = { name: 'fake', network: 'testnet', topic: '0.0.1', calls: [], async anchor(r) { a.calls.push(r.type); return { network: 'testnet', topic: '0.0.1', sequence: a.calls.length, consensus_timestamp: null }; } };
    const w = await mini(impl, { anchors: a });
    await w.reserve.setAnchorPolicy({ every: 'rest' });
    await w.reserve.rest('aria');
    await w.reserve.wake(wake(w));
    assert.deepEqual(a.calls, ['rested'], 'the woke receipt rides along');
  },
  async 'anchor state lives beside the chain, never in it'(impl) {
    const a = { name: 'fake', network: 'testnet', topic: '0.0.1', n: 0, async anchor() { return { network: 'testnet', topic: '0.0.1', sequence: ++a.n, consensus_timestamp: null }; } };
    const w = await mini(impl, { anchors: a });
    await w.reserve.rest('aria');
    await w.reserve.wake(wake(w));
    const v = await w.reserve.verifyChain('aria');
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    assert.equal((await w.reserve.receipts('aria')).length, 2);
    assert.equal(v.count, 2, 'every line of the receipts file is a receipt');
  },
  // ── after PAʻA's review of 23 Dec 2026 (L4-1 · L4-2 · L4-4) — the fakes run the REAL envelope builder ──
  async 'a terminal anchor failure is never retried'(impl) {
    const a = { name: 'fake', network: 'testnet', topic: '0.0.1', calls: [], n: 0, async anchor(r) { a.calls.push(r.type); receiptAnchor(r); if (r.type === 'woke') throw Object.assign(new Error('refused'), { code: 'bad_kind', terminal: true }); return { network: 'testnet', topic: '0.0.1', sequence: ++a.n, consensus_timestamp: null }; } };
    const w = await mini(impl, { anchors: a });
    await w.reserve.rest('aria');
    await w.reserve.wake(wake(w));
    assert.equal(w.reserve.get('aria').anchor.state, 'failed');
    for (let i = 0; i < 3; i++) await w.reserve.tick();
    assert.equal(a.calls.filter((t) => t === 'woke').length, 1, 'handed over once, never again');
  },
  async 'a hung anchorer never hangs a rest'(impl) {
    const a = { name: 'fake', network: 'testnet', topic: '0.0.1', async anchor(r) { receiptAnchor(r); return new Promise(() => {}); } };
    const w = await mini(impl, { anchors: a });
    await w.reserve.setAnchorPolicy({ timeout_ms: 1000 });
    const guard = new Promise((_, reject) => setTimeout(() => reject(new Error('rest() still pending after 4 s: the hung anchorer hangs the Reserve')), 4000).unref());
    await Promise.race([w.reserve.rest('aria'), guard]);
    assert.equal(w.reserve.state('aria'), 'resting');
    assert.equal(w.reserve.get('aria').anchor.error, 'anchor_timeout');
  },
  async 'the tick\'s anchor duty never holds the agent lock across a network wait'(impl) {
    const a = { name: 'fake', network: 'testnet', topic: '0.0.1', down: true, hang: false, n: 0, async anchor(r) { receiptAnchor(r); if (a.hang) return new Promise(() => {}); if (a.down) throw Object.assign(new Error('down'), { code: 'mirror_unreachable' }); return { network: 'testnet', topic: '0.0.1', sequence: ++a.n, consensus_timestamp: null }; } };
    const w = await mini(impl, { anchors: a });
    await w.reserve.setAnchorPolicy({ timeout_ms: 1500 });
    await w.reserve.rest('aria'); await w.reserve.wake(wake(w)); await w.reserve.rest('aria'); // three failed records owed: the duty will wait 3 × 1500 ms
    a.down = false; a.hang = true;
    const ticking = w.reserve.tick();
    await new Promise((r) => setTimeout(r, 100));
    const t0 = Date.now();
    await w.reserve.wake(wake(w)); // its own anchor hangs 1500 ms: the only wait it may have
    const ms = Date.now() - t0;
    await ticking;
    assert.ok(ms < 3000, `a wake behind the tick's network waits took ${ms} ms (allowed: its own deadline, ~1500)`);
  },
  async 'a crash-left pending is never resubmitted on a lagging mirror'(impl) {
    const a = { name: 'fake', network: 'testnet', topic: '0.0.1', calls: 0, n: 0, async anchor(r) { receiptAnchor(r); a.calls++; return { network: 'testnet', topic: '0.0.1', sequence: ++a.n, consensus_timestamp: null }; }, async verify(r) { receiptAnchor(r); return { network: 'testnet', topic: '0.0.1', verdict: 'NOT_FOUND', sequence: null, consensus_timestamp: null }; } };
    const w = await mini(impl, { anchors: a });
    await w.reserve.rest('aria');
    const head = (await w.reserve.receipts('aria')).at(-1);
    const calls = a.calls;
    await appendFile(join(w.dir, 'sanctuary', 'reserve', 'anchors', 'aria.jsonl'), JSON.stringify({ ts: new Date(w.clock.now()).toISOString().slice(0, 19) + 'Z', receipt_seq: head.seq, receipt_id: head.id, type: head.type, state: 'pending', network: 'testnet', topic: '0.0.1', by: 'commit' }) + '\n');
    await w.reserve.tick();
    assert.equal(a.calls, calls, 'NOT_FOUND a few seconds after the submit is mirror lag, not absence: no second line on the topic');
  },
};
let realCapsule;
function pristine_capsule() { return realCapsule; }
realCapsule = await import('../../capsule-core/src/index.mjs');

const MUTANTS = [
  ['no reclaim without enough verified copies', [['reserve.mjs', 'minCopies: entry.policy.rest.min_copies,\n        compare:', 'minCopies: 0,\n        compare:'], ['reserve.mjs', 'if (!drill.ok || copiesOk < entry.policy.rest.min_copies) {', 'if (!drill.ok) {']]],
  ['a failed drill is a failed rest, never a rest', [['reserve.mjs', 'if (!drill.ok || copiesOk < entry.policy.rest.min_copies) {', 'if (copiesOk < entry.policy.rest.min_copies) {']]],
  ['tick never reclaims', [['reserve.mjs', 'receipts.push(await this.#restLocked(slug, { now: nowMs }));', "receipts.push(await this.#restLocked(slug, { now: nowMs, approveReclaim: { scope: 'sandbox' } }));"]]],
  ['a broken lineage is refused', [['reserve.mjs', 'if (l.length < old.length || old.some((x, i) => l[i] !== x)) throw', 'if (false) throw']]],
  ['a wrong key changes nothing', [['reserve.mjs', "if (r.kind === 'wrong_key') { await revert();", "if (r.kind === 'wrong_key') {"]]],
  ['a tampered capsule is quarantined, not woken', [['reserve.mjs', "if (r.kind === 'tamper' || r.kind === 'probes') {\n          await cleanup();", "if (r.kind === 'probes') {\n          await cleanup();"]]],
  ['a visitor cannot write memory', [['adapters/brain-local.mjs', "const actor = context.actor === 'owner' ? 'owner' : 'visitor';", "const actor = 'owner';"]]],
  ['the public view has exactly the allowlisted public fields', [['publicview.mjs', 'faces: [...e.faces],', 'faces: [...e.faces], agent_ref: e.agent_ref,']]],
  ['only a restore drill sets last_restore_verified_at', [['reserve.mjs', "if (kind === 'restore' && d.ok) e.last_restore_verified_at", 'if (d.ok) e.last_restore_verified_at']]],
  ['budgets are hard: a spent budget makes no runtime call', [['reserve.mjs', "if (u.turns >= eff.max_turns) return refuse('budget_turns');", "if (false) return refuse('budget_turns');"]]],
  ['a door may only wake its own pack', [['policy.mjs', 'if (req.project && req.project !== `project:${req.door}` && !pol.allowed_projects.includes(req.project)) return', 'if (false) return']]],
  ['a visitor of door A never reads door B\'s pack through the wake scope', [['reserve.mjs', 'if (c.actor !== \'owner\' && project && !(door && (project === `project:${door}` || entry.policy.wake.allowed_projects.includes(project)))) project = null;', '']]],
  ['a door that is not allowed cannot wake the agent', [['policy.mjs', "if (!pol.allowed_doors.includes(req.door)) return refuse('door_not_allowed', 'this door is not allowed to wake this agent');", 'if (false) return refuse(0);']]],
  ['the hourly wake limit holds', [['policy.mjs', "if (recent >= Math.min(pol.max_per_hour, WAKES_KEPT)) return refuse('rate_limited'", "if (false) return refuse('rate_limited'"]]],
  ['a bell never gets "full" hydration', [['policy.mjs', "const ceiling = owner ? 'full' : pol.max_hydrate;", "const ceiling = 'full';"]]],
  ['reclaim never leaves the sandbox root', [['sandbox.mjs', 'const target = await assertInside(root, dir);', 'const target = resolve(dir);'], ['adapters/runtime-common.mjs', 'await assertInside(root, dir);\n      const r = await reclaimSandbox({ root, dir });', 'const r = await reclaimSandbox({ root, dir });']]],
  ['receipts with a forged signature do not verify', [['receipts.mjs', "else if (!d.ok) push('bad_signature', badSignatureMessage(d, pq));", '']]],
  ['a signing key is bound to the kind of request it was registered for', [['policy.mjs', "if (role !== kind) return refuse('key_kind_mismatch',", "if (false) return refuse('key_kind_mismatch',"]]],
  ['an owner request cannot arrive as data', [['reserve.mjs', "if (req.from.kind === 'owner' && !req.sig && !this.#ownerReqs.has(reqIn)) {", 'if (false) {']]],
  ['a reclaim needs two verified copies, whatever min_copies says', [['reserve.mjs', 'copiesOk >= Math.max(2, entry.policy.rest.min_copies);', 'copiesOk >= entry.policy.rest.min_copies;']]],
  ['rotating session ids cannot get past the agent-wide cap', [['reserve.mjs', "const hit = s.turns >= c.max_turns ? 'budget_turns' :", "const hit = false ? 'budget_turns' :"]]],
  ['a request id is good once', [['reserve.mjs', 'if (this.#claimed.has(id)) return true;', ''], ['reserve.mjs', 'if ((entry.wakes ?? []).some((w) => w.id === id)) return true;', ''], ['reserve.mjs', 'return (entry.seen ?? []).some((s) => s.startsWith(`${id}:`) && nowMs - Number(s.slice(17)) < 86_400_000);', 'return false;']]],
  ['a request meets the gates before it may join a wake in flight', [['reserve.mjs', "if (!pre.ok) { await this.#log('wake_refused', { slug, code: pre.code, kind: req.from.kind }); throw new ReserveError(pre.code, pre.message); }", ''], ['reserve.mjs', 'this.#covers(this.#entry(slug).sandbox, { hydrate: pre.hydrate, project: pre.project })', 'this.#covers(this.#entry(slug).sandbox, req)']]],
  ['a receipt line that is not canonical is not a receipt', [['receipts.mjs', "try { receipts.push(parseCanonical(l, 'receipt line')); } catch {", "try { receipts.push(JSON.parse(l)); } catch {"]]],
  ['a receipt is verified against the key you trust', [['receipts.mjs', 'const anchor = anchorOf(ownerPub, allowSelfSigned === true);', 'const anchor = ownerPub ?? null;']]],
  ['a key that is not a key is refused, never "trust the first signer"', [['receipts.mjs', "  throw noAnchor('bad_trust_anchor', BAD_ANCHOR);", '  return { id: String(ownerPub), ed25519_pub: String(ownerPub), bundle: false };']]],
  // the Reserve anchors its own receipts (lane hiero)
  ['an anchor failure never blocks a wake', [['reserve.mjs', '/* anchoring is evidence, not a gate: the receipt stands, the failure is recorded */', 'throw err;']]],
  ['an owed anchor is retried by the tick', [['reserve.mjs', "      await this.#anchor(slug, receipt, { by: 'tick' });", '      /* no retry */']]],
  ['every: rest hands over rest receipts only', [['anchors.mjs', "if (policy.every === 'rest') return REST_ANCHORED_TYPES.includes(receipt.type) ?", "if (policy.every === 'rest') return true ?"]]],
  ['anchor state lives beside the chain, never in it', [['reserve.mjs', '#anchorLedgerPath(slug) { return join(this.#paths.anchors,', '#anchorLedgerPath(slug) { return join(this.#paths.receipts,']]],
  // after PAʻA's review of 23 Dec 2026
  ['a terminal anchor failure is never retried', [['anchors.mjs', "(r.state === 'failed' && !r.terminal)", "(r.state === 'failed')"]]],
  ['a hung anchorer never hangs a rest', [['reserve.mjs', "const r = await this.#withDeadline(this.#anchors.anchor(receipt), anchorTimeoutOf(policy), 'anchor_timeout');", 'const r = await this.#anchors.anchor(receipt);']]],
  ['the tick\'s anchor duty never holds the agent lock across a network wait', [['reserve.mjs', 'try { alock = await this.#anchorLock(slug); } catch { alock = null; }', 'try { alock = await this.#lock(slug, 0); } catch { alock = null; }']]],
  ['a crash-left pending is never resubmitted on a lagging mirror', [['reserve.mjs', "if (verdict !== 'NOT_FOUND' || !(ageMs >= PENDING_GRACE_MS))", 'if (false)']]],
];

describe('every safety property holds on the real source …', () => {
  for (const name of Object.keys(PROPS)) test(name, async () => { await PROPS[name](pristine); });
});

describe('… and FAILS when the one line that enforces it is removed (the mutant is a throwaway copy)', () => {
  for (const [name, patches] of MUTANTS) {
    test(`mutant: ${name}`, async () => {
      assert.ok(PROPS[name], 'a property exists for this mutant');
      const impl = await makeMutant(patches);
      await assert.rejects(() => PROPS[name](impl), undefined, `the property "${name}" must be CAUGHT by the mutant`);
    });
  }
  test('every property has a mutant (no safety property is checked only on the happy path)', () => {
    assert.deepEqual(new Set(MUTANTS.map((m) => m[0])), new Set(Object.keys(PROPS)));
  });
});
