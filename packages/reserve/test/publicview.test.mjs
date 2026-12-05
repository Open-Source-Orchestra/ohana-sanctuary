// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The public view (spec §2) leaks nothing private. Fuzzed against every private value of a fixture registry, and against 150 random registries
// whose every private field carries a unique token. The leak checker is itself proven able to fail.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createReserve, createMemStorage, createLocalRuntime, initKeys, PUBLIC_LABEL, STATES } from '../src/index.mjs';
import { scanForSecrets } from '../src/capsule-bridge.mjs';
import { normalizePolicy } from '../src/policy.mjs';
import { closeWorld, makeWorld, wakeA, START } from './helpers/world.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });
const PUBLIC_KEYS = ['anchor', 'anchor_ref', 'emoji', 'faces', 'last_restore_verified_at', 'lineage_root', 'name', 'role', 'state']; // anchor + anchor_ref: the hcs-anchor hook (public facts of a public topic)
const PUBLIC_FIELDS_OF_ENTRY = new Set(['name', 'emoji', 'role', 'faces', 'lineage', 'state', 'last_restore_verified_at', 'slug', 'anchor']);

/** Every string/number leaf of a value, with its path. */
function leaves(v, path = '', out = []) {
  if (v === null || v === undefined) return out;
  if (typeof v === 'string') out.push([path, v]);
  else if (typeof v === 'number') out.push([path, String(v)]);
  else if (Array.isArray(v)) v.forEach((x, i) => leaves(x, `${path}[${i}]`, out));
  else if (typeof v === 'object') for (const [k, x] of Object.entries(v)) leaves(x, `${path}.${k}`, out);
  return out;
}
const leaked = (json, tokens) => tokens.filter((t) => json.includes(t));

describe('the public view of a real, busy registry', () => {
  test('exactly the spec\'s fields, honest labels, and none of the private values of the registry, the receipts or the sandbox', async () => {
    const w = await makeWorld({
      agent: {
        doors: ['private-door-9zq.example'], policy: { wake: { allowed_doors: ['private-door-9zq.example', 'a.example'], max_per_hour: 197, budget: { max_turns: 997, max_ms: 123457, max_cost_cents: 8191 }, quiet_hours: { start: '02:17', end: '02:41' } } },
      },
    });
    worlds.push(w);
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w, { paid: { rail: 'private-rail-3kx', network: 'private-net-8cm', amount: '777333', receipt_hash: 'f'.repeat(64) } }));
    await w.reserve.ask('aria', { text: 'what are your tasks?', context: { door: 'a.example', session_ref: 'a'.repeat(64) } });
    const entry = w.reserve.get('aria');
    const view = w.reserve.publicView();
    const json = JSON.stringify(view);
    assert.deepEqual(Object.keys(view).sort(), ['agents', 'generated', 'spec']);
    assert.equal(view.spec, 'ohana-reserve/0.1');
    assert.deepEqual(Object.keys(view.agents[0]).sort(), PUBLIC_KEYS);
    assert.deepEqual(view.agents[0], { name: 'Aria', emoji: '🌺', role: 'door steward', state: 'awake', last_restore_verified_at: entry.last_restore_verified_at, lineage_root: 'shaka', faces: ['aria'], anchor: 'none', anchor_ref: null });
    // every private leaf of the registry entry (paths, ids, tokens, budgets, doors…) must be absent
    const registryTokens = leaves(Object.fromEntries(Object.entries(entry).filter(([k]) => !PUBLIC_FIELDS_OF_ENTRY.has(k)))).map(([, v]) => v).filter((v) => v.length >= 5 && !/^\d{4}-\d\d-\d\d/.test(v) && !entry.lineage.includes(v)); // dates and the public lineage root appear in the view by design
    assert.ok(registryTokens.length > 30, `a rich fixture: ${registryTokens.length} private values`);
    assert.deepEqual(leaked(json, [...new Set(registryTokens)]), []);
    // private values that never entered the registry but live in the sandbox, the receipts and the storage
    const receipts = JSON.stringify(await w.reserve.receipts('aria'));
    const extra = [w.dir, w.storageRoots[0], w.sandboxRoot, 'Draft the welcome note', 'welcome-note', 'jasmine', 'purple walrus', 'harbour lantern', 'private-rail-3kx', 'private-net-8cm', '777333', '997', '123457', '8191', '197', 'private-door-9zq', entry.agent_ref, entry.head.capsule_id, 'a.example', 'b.example', 'project:a.example', 'copy-a', 'fs:'];
    for (const t of extra) assert.ok(!json.includes(t), `public view must not contain "${t}"`);
    assert.ok(receipts.includes('private-rail-3kx'), 'sanity: the receipts do hold some of these (private) values, so the check is not vacuous');
  });

  test('each state has its honest public label; a quarantine shows no reason', async () => {
    const w = await makeWorld({ plainKeys: true });
    worlds.push(w);
    const label = () => w.reserve.publicView().agents[0].state;
    assert.equal(label(), 'awake');
    await w.reserve.rest('aria');
    assert.equal(label(), 'resting');
    await w.reserve.cool('aria');
    assert.equal(label(), 'asleep (cold)');
    await w.reserve.quarantine('aria', { reason: 'a very private reason: the lantern log looked wrong' });
    assert.equal(label(), 'paused for care');
    assert.ok(!JSON.stringify(w.reserve.publicView()).includes('lantern'));
    assert.deepEqual(new Set(Object.keys(PUBLIC_LABEL)), new Set(STATES));
    assert.deepEqual(w.reserve.list({ publicOnly: true }), w.reserve.publicView().agents);
    assert.equal(w.reserve.publicView().generated, new Date(START).toISOString().replace(/\.\d+Z$/, 'Z'));
  });
});

// ── fuzz ──
const hex = (n) => randomBytes(n).toString('hex');
const b64u = (n) => randomBytes(n).toString('base64url');
const tok = () => `tk${hex(5)}`;
function randomEntry(i, privateTokens) {
  const t = (v) => { privateTokens.push(v); return v; };
  const slug = `ag${i}-${hex(2)}`;
  const state = STATES[Math.floor(Math.random() * STATES.length)];
  const pol = normalizePolicy({});
  pol.wake.allowed_doors = [t(`${tok()}.example`), t(`${tok()}.example`)];
  pol.wake.allowed_projects = [`project:${t(tok())}`];
  pol.wake.allowed_from_keys = [t(b64u(32))];
  pol.wake.allowed_agents = [t(`${tok()}`)];
  pol.wake.max_per_hour = 40000 + i;
  pol.wake.budget = { max_turns: 50000 + i, max_ms: 700000 + i, max_cost_cents: 90000 + i };
  pol.rest.idle_s = 1000000 + i;
  privateTokens.push(String(40000 + i), String(50000 + i), String(700000 + i), String(90000 + i), String(1000000 + i)); // 5+ digits: cannot collide with a random 4-hex name
  const ref = t(b64u(16));
  return {
    slug, name: `Name ${hex(2)}`, emoji: '🌺', role: `role ${hex(2)}`, born: '2026-11-28', agent_ref: ref, state, state_since: '2026-11-28T04:00:00Z',
    faces: [`f${hex(2)}`], doors: [t(`${tok()}.example`)], lineage: ['shaka', slug],
    head: { capsule_id: t(hex(32)), seq: 1 + i }, storage: [{ adapter: 'fs', root: t(`/private/${tok()}/copy`) }, { adapter: 'mem', id: t(tok()) }],
    runtime: { adapter: t(`rt${hex(3)}`), handle: null }, last_restore_verified_at: i % 2 ? '2026-11-28T05:00:00Z' : null, policy: pol,
    probes: [{ id: 'identity', kind: 'file-contains', path: `core/${t(tok())}.md`, needle: t(`needle ${tok()}`) }],
    behavior_probes: [{ id: 'p', text: t(`question ${tok()}`), expect: [t(`answer ${tok()}`)], scope: 'core' }],
    capsule_policy: { allow: [`${t(tok())}/**`], deny: [], on_secret: 'fail' }, sandbox_gen: 3, sandbox: { gen: 3, hydrate: 'project', projects: [`project:${t(tok())}`], door_projects: { [t(`${tok()}.example`)]: 'project:x' } },
    known_projects: [`project:${t(tok())}`], last_activity: '2026-11-28T04:00:00Z', receipt_head: { seq: 3, id: t(hex(32)) }, growth: { committed_seq: 4, tip: t(hex(32)) },
    wakes: [{ id: t(hex(8)), t: 1764300000000 + i }], quarantine: { reason: t(`reason ${tok()}`), since: '2026-11-28T04:00:00Z', from: 'active' },
    orphans: [{ seq: 2, capsule_id: t(hex(32)), ts: '2026-11-28T04:00:00Z' }], pending_receipt: { note: t(`pending ${tok()}`) }, rest_op: { id: t(hex(6)), pid: 99999 },
  };
}

describe('fuzz: 150 random registries, every private field carries a unique token', () => {
  test('no token ever reaches the public view; the public fields are exactly the allowed keys', async () => {
    const dir = await makeTmp('pv-fuzz-');
    const { ownerKeys, refKey } = await initKeys(dir);
    const reserve = createReserve({ dir, ownerKeys, refKey, storage: [createMemStorage()], runtimes: { local: createLocalRuntime({ sandboxRoot: join(dir, 'sanctuary', 'sandboxes'), scan: scanForSecrets }) } });
    await reserve.verifyChain.call(reserve, 'nobody').catch(() => {}); // opens the registry
    const regPath = join(dir, 'sanctuary/reserve/registry.json');
    const base = JSON.parse(await readFile(regPath, 'utf8'));
    for (let round = 0; round < 150; round++) {
      const tokens = [];
      const agents = {};
      const n = 1 + (round % 5);
      for (let i = 0; i < n; i++) { const e = randomEntry(i, tokens); agents[e.slug] = e; }
      await writeFile(regPath, JSON.stringify({ ...base, agents }));
      const view = reserve.publicView();
      const json = JSON.stringify(view);
      assert.deepEqual(leaked(json, tokens), [], `round ${round}`);
      assert.equal(view.agents.length, n);
      for (const a of view.agents) {
        assert.deepEqual(Object.keys(a).sort(), PUBLIC_KEYS);
        assert.ok(Object.values(PUBLIC_LABEL).includes(a.state));
      }
      assert.deepEqual(reserve.list({ publicOnly: true }), view.agents);
    }
  });

  test('MUTATION CHECK: the leak checker is not a rubber stamp — a leaky view (a spread of the entry, or one extra field) is caught by the very same assertions', async () => {
    const tokens = [];
    const entry = randomEntry(1, tokens);
    const leaky1 = JSON.stringify({ agents: [{ ...entry }] });
    const leaky2 = JSON.stringify({ agents: [{ name: entry.name, state: 'awake', agent_ref: entry.agent_ref }] });
    const leaky3 = JSON.stringify({ agents: [{ name: entry.name, doors: entry.doors }] });
    const leaky4 = JSON.stringify({ agents: [{ name: entry.name, budget: entry.policy.wake.budget }] });
    for (const bad of [leaky1, leaky2, leaky3, leaky4]) assert.ok(leaked(bad, tokens).length > 0);
    const clean = JSON.stringify({ agents: [{ name: entry.name, state: 'awake' }] });
    assert.deepEqual(leaked(clean, tokens), []);
    assert.notDeepEqual(Object.keys({ ...entry }).sort(), PUBLIC_KEYS, 'and the key-set check would catch the first one anyway');
  });
});

void mkdir;
