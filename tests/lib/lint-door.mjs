// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A "lived-in" synthetic door for the lint laws (L6, L17, L19, L20): everything a forker's door ends up holding and every line the command lines print.
// Built with the REAL bins only (never an in-process shortcut), synthetic data only, loopback only. Not a test file.
//   livedDoor(t)      buildDoor + makeRooms (the e2e helpers) + the rest of an owner's life: doctor, door add, agent new, gift/pit checks, sanctuary init → status (FRESH) → rest → drill → wake → status,
//                     hub deploy, bell once, a failover to a mock model on loopback, dev --once. → { root, owner, runs, fresh, doorFiles() , … }
//   helpRuns()        `--help` of every `ohana` command and of the other five command lines (reserve, bell, capsule, ohcap, pit-kit) + the refusals a person can provoke
//   lifeSteps(...)    the commands of an owner's life against ANY runner (L19 passes a runner that puts shims on PATH and a network guard on node)
import { writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { REPO, RESERVE_BIN, BELL_BIN, CAPSULE_BIN, OHCAP_BIN, PITKIT_BIN, STARTER_PACK, PKG, tmp, listFiles, freePort } from './env.mjs';
import { ohana, run, node } from './proc.mjs';
import { buildDoor, demoOwner, readJson, DOOR_NAME, DOOR_ORIGIN, OWNER_NAME } from './door.mjs';
import { makeRooms } from './rooms.mjs';
import { startMockModel } from './mock-model.mjs';
import { readText, isBinaryPath } from './walk.mjs';

export const KIT_COMMANDS = ['init', 'door', 'agent', 'doctor', 'gift', 'pit', 'theater', 'radio', 'sanctuary', 'bell', 'hub', 'failover', 'dev'];
export const NET_GUARD = join(REPO, 'tests', 'lib', 'net-guard.mjs');

const rec = (runs, label, r) => { runs.push({ label, code: r.code, out: r.out, err: r.err }); return r; };

/** `--help` of every command line the kit ships, plus the refusals a person can provoke by typing the wrong thing. → [{ label, code, out, err }] */
export async function helpRuns() {
  const runs = [];
  rec(runs, 'ohana --help', await ohana(['--help']));
  rec(runs, 'ohana --version', await ohana(['--version']));
  for (const c of KIT_COMMANDS) rec(runs, `ohana ${c} --help`, await ohana([c, '--help']));
  for (const [label, args] of [['an unknown command', ['nonsense']], ['an unknown option', ['doctor', '--bogus']], ['a secret in argv', ['init', '--passphrase=x']], ['no agent', ['sanctuary', 'wake']]]) rec(runs, `ohana (${label})`, await ohana(args));
  for (const [label, cmd, args] of [
    ['reserve --help', process.execPath, [RESERVE_BIN, '--help']],
    ['bell --help', process.execPath, [BELL_BIN, '--help']],
    ['capsule --help', process.execPath, [CAPSULE_BIN, '--help']],
    ['ohcap --help', 'python3', ['-I', OHCAP_BIN, '--help']],
    ['pit-kit --help', process.execPath, [PITKIT_BIN, '--help']],
    ['capsule (a secret in argv)', process.execPath, [CAPSULE_BIN, 'create', '--passphrase=x']],
    ['reserve (no command)', process.execPath, [RESERVE_BIN]],
  ]) rec(runs, label, await run(cmd, args));
  return runs;
}

/** The owner's own tuning of ohana.config.json, the way the e2e keystone does it: one more runtime to fail over to (a mock model on 127.0.0.1). */
export function addMockRuntime(root, port) {
  const p = join(root, 'ohana.config.json');
  const cfg = readJson(p);
  cfg.sanctuary.runtimes = [{ name: 'rack', adapter: 'openai-compatible', base_url: `http://127.0.0.1:${port}/v1`, model: 'mock-model-1', label: 'a mock model on this machine' }];
  writeFileSync(p, JSON.stringify(cfg, null, 2) + '\n');
}

/**
 * An owner's life AFTER the door exists, against any runner `ohana(args, opts)` (so L19 can run the same commands under PATH shims and a network guard).
 * `runs` collects every result; `snap` records the facts the L6 test asserts on. Never throws on a non-zero exit (a refusal is output too).
 */
export async function lifeSteps(root, ohanaFn, { runs = [], snap = {}, mockPort = null, devOnce = true, timeoutMs = 120000 } = {}) {
  const o = (label, args, opts = {}) => ohanaFn(args, { cwd: root, timeoutMs, ...opts }).then((r) => rec(runs, 'ohana ' + label, r));
  await o('doctor', ['doctor', '-C', root]);
  await o('doctor --json', ['doctor', '-C', root, '--json']);
  await o('door add', ['door', 'add', '-C', root]);
  await o('door add --check', ['door', 'add', '-C', root, '--check']);
  await o('agent new', ['agent', 'new', 'bobby', '--name', 'Bobby', '-C', root]);
  await o('agent adopt (again: refused, history is never rewritten)', ['agent', 'adopt', STARTER_PACK, '-C', root]);
  await o('gift verify', ['gift', 'verify', '-C', root]);
  await o('gift config --check', ['gift', 'config', '-C', root, '--check']);
  await o('pit check', ['pit', 'check', '-C', root]);
  await o('hub deploy', ['hub', 'deploy', '-C', root]);
  // the Reserve: a FRESH registration first (status must say "never"), then a rest (with its clean-host restore drill), a drill, a wake
  snap.init = await o('sanctuary init', ['sanctuary', 'init', '-C', root]);
  snap.statusFresh = await o('sanctuary status (fresh)', ['sanctuary', 'status', '-C', root]);
  snap.statusFreshJson = await o('sanctuary status --json (fresh)', ['sanctuary', 'status', '-C', root, '--json']);
  const pv = join(root, 'public', '.well-known', 'ohana-reserve.json');
  snap.publicViewFresh = existsSync(pv) ? readFileSync(pv, 'utf8') : null;
  await o('sanctuary register', ['sanctuary', 'register', '-C', root]);
  await o('sanctuary keys', ['sanctuary', 'keys', '-C', root]);
  snap.rest = await o('sanctuary rest', ['sanctuary', 'rest', '--agent', 'aria', '-C', root]);
  snap.statusRested = await o('sanctuary status (rested)', ['sanctuary', 'status', '-C', root]);
  snap.publicViewRested = existsSync(pv) ? readFileSync(pv, 'utf8') : null;
  await o('sanctuary drill', ['sanctuary', 'drill', '--agent', 'aria', '-C', root]);
  await o('sanctuary wake', ['sanctuary', 'wake', '--agent', 'aria', '-C', root]);
  await o('sanctuary status (woke)', ['sanctuary', 'status', '-C', root]);
  await o('bell once (no hub key yet: refused)', ['bell', 'once', '-C', root]);
  if (mockPort) {
    addMockRuntime(root, mockPort);
    await o('init --full (keeps the owner\'s runtime)', ['init', '--full', '-C', root]);
    await o('sanctuary register (the new runtime)', ['sanctuary', 'register', '-C', root]);
    await o('failover --to rack', ['failover', '--to', 'rack', '--agent', 'aria', '-C', root]);
  }
  if (devOnce) {
    // the container is shared: two `dev` runs may pick the same free port in the same millisecond — a lost race (EADDRINUSE) is retried, nothing else is
    for (let attempt = 1; attempt <= 3; attempt++) {
      const r = await o('dev --once', ['dev', '--once', '-C', root]);
      if (r.code === 0 || !/EADDRINUSE|address already in use|no free port/i.test(r.out + r.err)) break;
      runs.pop();
    }
  }
  return { runs, snap };
}

/**
 * The first hours of a door's life — init, adopt (refused, then without the fake secret), init --full, gift sign → config → verify, PIT, a theater and a radio with one cleared item each —
 * against ANY runner (the same commands as buildDoor + makeRooms, but the runner decides the environment: L19 puts publish-tool shims on PATH and a network guard on node).
 * → { root, owner, runs }.  Never throws on a non-zero exit; the caller judges.
 */
export async function buildUnder(base, ohanaFn, { hub = 'http://127.0.0.1:18400', timeoutMs = 120000 } = {}) {
  const root = join(base, 'door');
  mkdirSync(base, { recursive: true });
  const owner = await demoOwner();
  const runs = [];
  const o = (label, args, opts = {}) => ohanaFn(args, { timeoutMs, ...opts }).then((r) => rec(runs, 'ohana ' + label, r));
  await o('init --starter', ['init', root, '--starter', '--yes', '--name', DOOR_NAME, '--origin', DOOR_ORIGIN, '--owner', OWNER_NAME, '--evm', owner.address, '--frames', 'vendored', '--hub', hub, '--site-dir', 'public']);
  await o('agent adopt (refused)', ['agent', 'adopt', STARTER_PACK, '-C', root]);
  await o('agent adopt --exclude-flagged', ['agent', 'adopt', STARTER_PACK, '--exclude-flagged', '-C', root]);
  await o('init --full', ['init', '--full', '-C', root]);
  const SIGNED_AT = '2026-11-28T08:00:00Z';
  const st = await o('gift sign (statement)', ['gift', 'sign', '--signed-at', SIGNED_AT, '-C', root]);
  const lines = st.out.split('\n'); const k = lines.findIndex((l) => l === 'Fork Wallet Protocol v0.1');
  if (k >= 0) {
    const sig = join(base, 'signature.txt');
    writeFileSync(sig, owner.personalSign(lines.slice(k, k + 5).join('\n')) + '\n');
    await o('gift sign (signed)', ['gift', 'sign', '--signed-at', SIGNED_AT, '--signature-file', sig, '-C', root]);
  }
  await o('gift config', ['gift', 'config', '-C', root]);
  await o('gift verify', ['gift', 'verify', '-C', root]);
  const media = join(base, 'media');
  await node(join(PKG('pit-kit'), 'tools', 'make-sample-media.mjs'), [media]);
  await o('pit init', ['pit', 'init', '--contact', 'takedown@' + DOOR_ORIGIN.replace('https://', ''), '-C', root]);
  await o('theater init', ['theater', 'init', '-C', root]);
  await o('radio init', ['radio', 'init', '-C', root]);
  const yes = ['--confirmed-by', 'Everyone in the room', '--confirmed-at', '2026-11-27', '--line', 'We all said yes'];
  await o('theater add', ['theater', 'add', join(media, 'theater', 'welcome-tone.wav'), '--title', 'Welcome tone (synthetic)', '--consent', 'published_with_consent', ...yes, '--captions', join(media, 'theater', 'welcome-tone.vtt'), '-C', root]);
  await o('radio add', ['radio', 'add', join(media, 'radio', 'sunrise-tone.wav'), '--title', 'Sunrise tone (synthetic)', '--artist', 'Example Owner', '--license', 'CC-BY-SA-4.0', '--consent', 'published_with_consent', ...yes, '-C', root]);
  await o('pit check', ['pit', 'check', '-C', root]);
  return { root, owner, runs };
}

/** Every text file of a door as [{ rel, text }] — the owner's secret key files are never read; binary files and the encrypted copies are skipped. */
export function doorTextFiles(root) {
  const out = [];
  for (const rel of listFiles(root, (d) => /^(?:sanctuary\/keys|sanctuary\/copies|sanctuary\/staging|sanctuary\/reserve\/staging|sanctuary\/reserve\/locks)(?:\/|$)/.test(d))) {
    if (/^sanctuary\/keys\//.test(rel) || isBinaryPath(rel)) continue;
    const text = readText(rel, { root });
    if (text !== null) out.push({ rel, text });
  }
  return out;
}

/**
 * The lived-in door. buildDoor + makeRooms (the e2e helpers) → lifeSteps.  → { root, owner, runs, snap, rooms, base, cleanup }
 * The temp folder is removed by `cleanup()` (and with `t`, when a test context is given). A mock model on loopback lets `failover` run for real.
 */
export async function livedDoor(t, { devOnce = true } = {}) {
  const base = tmp(t, 'ohana-lint-');
  const cleanup = () => rmSync(base, { recursive: true, force: true });
  const d = await buildDoor(base);
  const runs = [];
  for (const [k, r] of Object.entries(d.steps)) rec(runs, 'ohana ' + ({ init: 'init --starter', adoptRefused: 'agent adopt (refused: a secret-lookalike)', adopt: 'agent adopt --exclude-flagged', full: 'init --full' })[k], r);
  const rooms = await makeRooms(d.root, d.owner, join(base, 'scratch'));
  runs.push({ label: 'ohana gift sign (statement)', code: 0, out: rooms.statement + '\n', err: '' });
  runs.push({ label: 'ohana pit check', code: 0, out: rooms.pitCheck + '\n', err: '' });
  if (rooms.refused) rec(runs, 'ohana radio add (not cleared: refused)', rooms.refused);
  const model = await startMockModel({ port: await freePort(18440, 18449) });
  try {
    const life = await lifeSteps(d.root, ohana, { runs, mockPort: model.port, devOnce });
    return { root: d.root, owner: d.owner, runs, snap: life.snap, rooms, base, cleanup };
  } finally { await model.close(); }
}

