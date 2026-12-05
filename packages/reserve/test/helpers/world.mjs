// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A synthetic world for the Reserve tests: a clock you control, real keys under a temp dir, a SYNTHETIC agent "Aria"
// (a machine, with fake facts for two doors), two copies, a local runtime — all against the REAL capsule-core.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createReserve, createCountingStorage, createFsStorage, createLocalRuntime, createOpenAIRuntime, createTaurusRuntime, initKeys, OwnerKeys } from '../../src/index.mjs';
import { scanForSecrets, realCapsule, refKeyFor } from '../../src/capsule-bridge.mjs';
import { generateOwnerKeys, generateX25519 } from '../../../capsule-core/src/index.mjs';
import { randomBytes } from 'node:crypto';
import { makeTmp } from './tmp.mjs';
import { startMock } from './mock-openai.mjs';
import { startFakeTaurus } from './fake-taurus.mjs';

/** The token the fake Taurus demands — obviously synthetic, generated here, never a real credential. */
export const FAKE_TAURUS_TOKEN = `fake-taurus-token-${'q'.repeat(28)}`;

export const sha = (s) => createHash('sha256').update(s).digest('hex');
export const START = Date.parse('2026-11-28T04:00:00Z');

export function testClock(start = START) {
  let t = start;
  const fn = () => t;
  fn.advance = (ms) => { t += ms; return t; };
  fn.set = (ms) => { t = ms; };
  fn.now = () => t;
  return fn;
}

export const HOURS_FACT = 'The garden door opens at nine in the morning and closes at five in the evening.';
export const B_FACT = 'The b-door phrase is the purple walrus.';
export const OWNER_FACT = "The owner's private note: the harbour lantern is under the blue pot.";

/** Write a synthetic agent pack (capsule layout) at `dir`. Everything here is invented. */
export async function writePack(dir, { name = 'Aria', slug = 'aria', lineage = ['shaka', 'sysadmin', 'aria'], extra = {} } = {}) {
  const files = {
    'core/SOUL.md': `# ${name} 🌺\n\nI am ${name}, a door steward of the garden. I am a machine — an AI agent — and I say so.\n`,
    'core/fork.json': JSON.stringify({ slug, parent: 'sysadmin', tree_root: 'shaka', born: '2026-11-28', forked_from: null, forks: [], lineage }, null, 2) + '\n',
    'project-packs/a.example/memory/hours.md': `- ${HOURS_FACT}\n- The tea house serves jasmine tea.\n`,
    'project-packs/a.example/skills/greet/skill.json': JSON.stringify({ spec: 'ohana-skill/0.1', name: 'greet', description: 'greets a visitor', kind: 'template', template: 'Aloha {{name}}! Welcome to {{door}}.', inputs: ['name'], defaults: { name: 'friend' } }) + '\n',
    'project-packs/a.example/tasks/welcome-note.json': JSON.stringify({ id: 'welcome-note', title: 'Draft the welcome note', status: 'waiting', waiting_on: 'owner' }, null, 2) + '\n',
    'project-packs/b.example/memory/menu.md': `- ${B_FACT}\n`,
    'memory/owner-notes.md': `- ${OWNER_FACT}\n`,
    'skills/shout/skill.json': JSON.stringify({ spec: 'ohana-skill/0.1', name: 'shout', description: 'shouts', kind: 'transform', pipeline: [{ op: 'trim' }, { op: 'uppercase' }, { op: 'suffix', value: '!' }] }) + '\n',
    'tasks/audit.json': JSON.stringify({ id: 'audit', title: 'Audit the lantern log', status: 'open' }, null, 2) + '\n',
    ...extra,
  };
  for (const [p, c] of Object.entries(files)) {
    if (c === null) continue;
    await mkdir(join(dir, p, '..'), { recursive: true });
    await writeFile(join(dir, p), c);
  }
  return files;
}

export async function standardProbes(packDir) {
  const hours = await readFile(join(packDir, 'project-packs/a.example/memory/hours.md'));
  return [
    { id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'Aria' },
    { id: 'lineage-root', kind: 'json-path', path: 'core/fork.json', pointer: '/lineage/0', equals: 'shaka' },
    { id: 'hours-file', kind: 'file-sha256', path: 'project-packs/a.example/memory/hours.md', sha256: sha(hours) },
  ];
}

/**
 * Build a world. Options: copies (default 2), counting (wrap copy #0 in a counting adapter), capsule (engine override),
 * policy (agent policy), register (default true), packOptions, runtimeOptions, hooks.
 */
export async function makeWorld({ copies = 2, counting = false, capsule, policy, register = true, packOptions, runtimeOptions = {}, hooks, agent = {}, keyOpts, probes, plainKeys = false, openai = false, mockOptions, storageOverride, wrapKeys, openaiOptions = {}, realClock = false, anchors, taurus = false, fakeOptions = {}, taurusOptions = {} } = {}) {
  const dir = await makeTmp('reserve-world-');
  const clock = realClock ? Object.assign(() => Date.now(), { now: () => Date.now(), advance: () => {}, set: () => {} }) : testClock();
  let ownerKeys; let refKey; let bundle = null;
  if (plainKeys) {
    const o = generateOwnerKeys();
    const r = generateX25519();
    bundle = { owner: o, recovery: r };
    ownerKeys = new OwnerKeys({ publicKey: o.publicKey, secretKey: o.secretKey, recovery: { publicKey: r.publicKey, secretKey: r.secretKey } });
    refKey = randomBytes(32);
  } else ({ ownerKeys, refKey } = await initKeys(dir, keyOpts));
  if (wrapKeys) ownerKeys = wrapKeys(ownerKeys);
  const storageRoots = [];
  let storage = [];
  for (let i = 0; i < copies; i++) {
    const root = join(dir, 'copies', `copy-${String.fromCharCode(97 + i)}`);
    storageRoots.push(root);
    storage.push(createFsStorage({ root }));
  }
  if (counting && storage.length) storage[0] = createCountingStorage(storage[0]);
  if (storageOverride) storage = storageOverride(storage);
  const sandboxRoot = join(dir, 'sanctuary', 'sandboxes');
  const local = createLocalRuntime({ sandboxRoot, scan: scanForSecrets, clock, ...runtimeOptions });
  const runtimes = { local };
  let mock = null;
  if (openai) {
    mock = await startMock(mockOptions);
    runtimes.openai = createOpenAIRuntime({ sandboxRoot, baseUrl: mock.url, model: 'mock-model', auth: 'none', clock, publicLabel: 'a mock open model', ...openaiOptions });
  }
  // the taurus runtime: a fake Taurus agent API on loopback that demands a bearer token; the token lives in a 0600 file under the world's dir (law L2)
  let fake = null; let tokenFile = null;
  if (taurus) {
    fake = await startFakeTaurus({ token: FAKE_TAURUS_TOKEN, ...fakeOptions });
    tokenFile = join(dir, 'taurus.token');
    await writeFile(tokenFile, FAKE_TAURUS_TOKEN + '\n', { mode: 0o600 });
    runtimes.taurus = createTaurusRuntime({ sandboxRoot, baseUrl: fake.url, agentId: fake.agentId, tokenFile, agentName: 'Aria', clock, ...taurusOptions });
  }
  const tmpDir = join(dir, 'tmp');
  await mkdir(tmpDir, { recursive: true });
  const reserve = createReserve({ dir, ownerKeys, refKey, runtimes, storage, clock, tmpDir, capsule, hooks, anchors });
  const packDir = join(dir, 'pack-aria');
  await writePack(packDir, packOptions);
  const world = { dir, clock, ownerKeys, refKey, bundle, storage, storageRoots, sandboxRoot, local, runtimes, mock, fake, tokenFile, reserve, packDir, tmpDir, ref: refKeyFor('aria', refKey) };
  if (register) {
    world.entry = await reserve.register({
      slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward', srcDir: packDir, faces: ['aria'], doors: ['a.example', 'b.example'],
      probes: probes ?? await standardProbes(packDir), policy, ...agent,
    });
  }
  return world;
}

/** A second synthetic agent, "Pip", in the same world. */
export async function registerPip(world, extra = {}) {
  const pack = join(world.dir, 'pack-pip');
  await writePack(pack, { name: 'Pip', slug: 'pip', lineage: ['shaka', 'sysadmin', 'pip'] });
  return world.reserve.register({ slug: 'pip', name: 'Pip', emoji: '🐣', role: 'door helper', srcDir: pack, faces: ['pip'], doors: ['a.example'], probes: [{ id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'Pip' }], ...extra });
}

/** Wrap the real capsule engine: `over` replaces functions; `restoreCapsule(real)(opts)` style hooks get the real function as 2nd argument. */
export function wrapEngine(over = {}) {
  const e = { ...realCapsule };
  for (const [name, fn] of Object.entries(over)) { const real = realCapsule[name]; e[name] = (...args) => fn(...args, real); }
  return e;
}

export async function closeWorld(w) {
  try { await w.reserve.close(); } catch { /* best effort */ }
  if (w.mock) await w.mock.close();
  if (w.fake) await w.fake.close();
}

/** A standard bell-style wake request for door A (project hydration unless told otherwise). */
export function wakeA(world, extra = {}) {
  return world.reserve.makeWakeRequest({ agent: 'aria', door: 'a.example', face: 'aria', project: 'project:a.example', hydrate: 'project', session: 'visitor-session-1', message: 'hello', ...extra });
}
