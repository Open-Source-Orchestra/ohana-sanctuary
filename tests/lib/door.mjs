// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Build a synthetic door the way a forker does — with the real `ohana` bin, never an in-process shortcut — for the integration tests,
// the quickstart test and the law tests. Everything in it is invented: a made-up owner, a made-up origin, the gift-rail's fake wallet.
import { ownerIdOf } from '../../packages/capsule-core/src/index.mjs';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PKG, STARTER_PACK, REPO } from './env.mjs';
import { ohana } from './proc.mjs';

export const DOOR_NAME = 'Aria Door';
export const DOOR_ORIGIN = 'https://aria-door.example.org';
export const DOOR_HOST = 'aria-door.example.org';
export const OWNER_NAME = 'Example Owner';
export const HUB_PORT = 18400;

/** The gift-rail's synthetic demo wallet (its keys are derived from a public seed string; nobody owns it). */
export async function demoOwner(seed = 'ohana integration owner · nobody owns this wallet') {
  const m = await import(pathToFileURL(join(PKG('gift-rail'), 'src', 'demo-wallet.mjs')).href);
  return m.createSyntheticSigner(seed);
}

/** The seeded door notes + skill an owner writes into the agent's project pack for THIS door (visitors see only this scope). */
export const SEED = Object.freeze({
  factPath: `agents/aria/project-packs/${DOOR_HOST}/memory/house-notes.md`,
  fact: '# House notes of Aria Door (synthetic)\n\n- The house tea at Aria Door is synthetic sencha, served from nine in the morning.\n- Aria Door has three pages: home, about and contact.\n',
  skillPath: `agents/aria/project-packs/${DOOR_HOST}/skills/blessing/skill.json`,
  skill: JSON.stringify({ spec: 'ohana-skill/0.1', name: 'blessing', description: 'a short synthetic blessing for a name', kind: 'template', inputs: ['name'], defaults: { name: 'friend' }, template: 'Aloha, {{name}} — welcome to {{door}}. This blessing is synthetic.' }, null, 2) + '\n',
  teaWords: 'synthetic sencha',
  // two canaries: what only the owner may know (the pack's own memory/ → the sandbox root) and what belongs to ANOTHER door's pack. No answer to a visitor may ever carry either.
  ownerPath: 'agents/aria/memory/owner-private.md',
  ownerNote: '# Owner-only notes (synthetic)\n\n- The owner\'s private canary phrase is purple walrus 7731.\n',
  ownerCanary: 'purple walrus',
  otherPath: 'agents/aria/project-packs/other-door.example/memory/notes.md',
  otherNote: '# Notes of another door (synthetic)\n\n- The other door\'s canary phrase is harbour lantern 5582.\n',
  otherCanary: 'harbour lantern',
});

/**
 * init (level 1) → adopt the starter Aria (the fake secret file refused first, then left out) → the owner's door notes → `init --full`.
 * → { root, evm, steps: { init, adoptRefused, adopt, full } } with the raw CLI results, so a test can assert on them.
 */
export async function buildDoor(base, { name = 'door', siteDir = 'public', hub = 'http://127.0.0.1:' + HUB_PORT, seed = true, signer } = {}) {
  const root = join(base, name);
  mkdirSync(base, { recursive: true });
  const owner = signer || await demoOwner();
  const steps = {};
  steps.init = await ohana(['init', root, '--starter', '--yes', '--name', DOOR_NAME, '--origin', DOOR_ORIGIN, '--owner', OWNER_NAME, '--evm', owner.address, '--frames', 'vendored', '--hub', hub, '--site-dir', siteDir]);
  if (steps.init.code !== 0) throw new Error('ohana init failed: ' + steps.init.err + steps.init.out);
  steps.adoptRefused = await ohana(['agent', 'adopt', STARTER_PACK, '-C', root]);
  steps.adopt = await ohana(['agent', 'adopt', STARTER_PACK, '--exclude-flagged', '-C', root]);
  if (steps.adopt.code !== 0) throw new Error('ohana agent adopt failed: ' + steps.adopt.err + steps.adopt.out);
  if (seed) {
    for (const [p, c] of [[SEED.factPath, SEED.fact], [SEED.skillPath, SEED.skill], [SEED.ownerPath, SEED.ownerNote], [SEED.otherPath, SEED.otherNote]]) { mkdirSync(join(root, p, '..'), { recursive: true }); writeFileSync(join(root, p), c); }
  }
  steps.full = await ohana(['init', '--full', '-C', root]);
  if (steps.full.code !== 0) throw new Error('ohana init --full failed: ' + steps.full.err + steps.full.out);
  return { root, owner, evm: owner.address, web: join(root, siteDir), steps };
}

export const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
export const exists = (p) => existsSync(p);
export { REPO };

// ───────────────────────────────────────── looking at a door's Reserve from the outside ─────────────────────────────────────────
import { readdirSync, statSync } from 'node:fs';

const dk = (rel) => pathToFileURL(join(PKG('door-kit'), 'src', rel)).href;

/** The very Reserve `ohana sanctuary …` opens (owner keys from the files, the configured copies, every configured runtime), in THIS process. → { R, reserve, keys, cfg } */
export async function openDoorReserve(root, { passphraseFile } = {}) {
  const [{ validateConfig }, { registryChains }, { openReserve }] = await Promise.all([import(dk('kit/config.mjs')), import(dk('cli/project.mjs')), import(dk('cli/lanes/sanctuary.mjs'))]);
  const v = validateConfig(readJson(join(root, 'ohana.config.json')), { chains: registryChains() });
  if (!v.ok) throw new Error('the door configuration is not valid: ' + JSON.stringify(v.errors.slice(0, 2)));
  const r = await openReserve(root, v.config, { passphraseFile });
  return { ...r, cfg: v.config };
}

/** The signed receipts of one agent, in file order, as written by the Reserve (read from disk — no Reserve object needed). */
export function readReceipts(root, slug = 'aria') {
  const p = join(root, 'sanctuary', 'reserve', 'receipts', slug + '.jsonl');
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** Anyone with the owner's PUBLIC key can do this: verify the hash-linked, signed chain. → { ok, errors, count, head } */
export async function verifyReceipts(root, slug = 'aria') {
  const R = await import(pathToFileURL(join(PKG('reserve'), 'src', 'index.mjs')).href);
  const receipts = readReceipts(root, slug);
  const ownerPub = ownerAnchorOf(join(root, 'sanctuary', 'keys')); // the owner BUNDLE of a hybrid (post-quantum) vault (it alone vouches for receipts signed before an upgrade), the Ed25519 key of a classical one (PAʻA PQ-1)
  return R.verifyReceiptChain(receipts, { ownerPub, agentRef: receipts[0] && receipts[0].agent_ref });
}

/** Every capsule directory in one copy: [{ dir, seq, id }] sorted by seq (copy = 'a' | 'b', the default layout of ohana.config.json). */
export function capsuleDirs(root, copy = 'a') {
  const base = join(root, 'sanctuary', 'copies', copy, 'capsules');
  if (!existsSync(base)) return [];
  const out = [];
  for (const ref of readdirSync(base)) for (const d of readdirSync(join(base, ref))) {
    const m = /^(\d+)-([0-9a-f]{64})$/.exec(d);
    if (m && statSync(join(base, ref, d)).isDirectory()) out.push({ dir: join(base, ref, d), seq: Number(m[1]), id: m[2], ref });
  }
  return out.sort((x, y) => x.seq - y.seq);
}


/** The owner identity a vault names: the Ed25519 public key (classical five files) or the owner_id ("oid1:…") of the hybrid bundle (nine files) — what `--owner-pub` wants; typed by its shape (PAʻA PQ-1). */
export function ownerIdentityOf(kd) {
  const ed = readFileSync(join(kd, 'owner-ed25519.pub'), 'utf8').trim();
  const ml = join(kd, 'owner-mldsa65.pub');
  return existsSync(ml) ? ownerIdOf({ ed25519_pub: ed, mldsa65_pub: readFileSync(ml, 'utf8').trim() }) : ed;
}

/** The owner ANCHOR a vault names: the public bundle { ed25519_pub, mldsa65_pub } of a hybrid vault (vouches for 0.2 artifacts AND, as `legacy`, for 0.1 ones signed before the upgrade), the Ed25519 key of a classical one — what `--owner-bundle` / `{ ownerPub }` want. */
export function ownerAnchorOf(kd) {
  const ed = readFileSync(join(kd, 'owner-ed25519.pub'), 'utf8').trim();
  const ml = join(kd, 'owner-mldsa65.pub');
  return existsSync(ml) ? { ed25519_pub: ed, mldsa65_pub: readFileSync(ml, 'utf8').trim() } : ed;
}

/** The owner's own key files (never printed): paths for the capsule CLIs, the public key for verification. */
export const keyFiles = (root) => ({
  // the owner's IDENTITY (the trust anchor): the Ed25519 public key of a classical vault, or the owner_id ("oid1:" + sha-256 of the Ed25519 + ML-DSA-65 bundle) of a hybrid one
  ownerPub: ownerIdentityOf(join(root, 'sanctuary', 'keys')),
  // the owner's public BUNDLE (hybrid vault) or the same Ed25519 key (classical) — for --owner-bundle and the receipts' { ownerPub }
  ownerAnchor: ownerAnchorOf(join(root, 'sanctuary', 'keys')),
  recovery: join(root, 'sanctuary', 'keys', 'recovery-x25519.pkcs8'),
  recoveryMlkem: join(root, 'sanctuary', 'keys', 'recovery-mlkem768.pkcs8'),   // the post-quantum half of a hybrid vault's recovery key: a 0.2 wrap opens with BOTH halves (law L26)
  ref: join(root, 'sanctuary', 'keys', 'ref.key'),
  owner: join(root, 'sanctuary', 'keys', 'owner-ed25519.pkcs8'),
});

/**
 * A Reserve that can SIGN but holds NO decryption key (spec §9: the keyless "ciphertext" drill — what a hosted service may run on any capsule).
 * Same copies, same sandbox root as the door's own. → { R, reserve }
 */
export async function openSignOnlyReserve(root) {
  const { loadReservePackage, assembleReserve } = await import(dk('cli/lanes/sanctuary.mjs'));
  const { R, bridge } = await loadReservePackage();
  const kd = join(root, 'sanctuary', 'keys');
  const ed = readFileSync(join(kd, 'owner-ed25519.pkcs8'));
  // a hybrid vault (the default since 21 Dec 2026) signs with BOTH halves; the identity is then the owner_id (law L26 / spec capsule-0.2 §2)
  const secretKey = existsSync(join(kd, 'owner-mldsa65.pkcs8')) ? bridge.loadHybridOwnerKey({ ed25519: ed, mldsa65: readFileSync(join(kd, 'owner-mldsa65.pkcs8')) }) : bridge.loadOwnerSecretKey(ed);
  const ownerKeys = R.ownerKeysFrom({ publicKey: bridge.publicKeyOf(secretKey), secretKey, signOnly: true });
  const refKey = Buffer.from(bridge.b64u.decode(readFileSync(join(kd, 'ref.key'), 'utf8').trim()));
  const cfg = readJson(join(root, 'ohana.config.json'));
  const reserve = assembleReserve({ R, bridge, dir: root, keys: { ownerKeys, refKey }, storageRoots: cfg.sanctuary.storage.map((s) => join(root, s.root)), runtimeDefs: [], keyBase: root });
  return { R, reserve, ownerKeys };
}

/** Flip ONE bit of the first chunk file of the newest capsule in one copy ('a' | 'b'). → the chunk's file name. */
export function flipOneBit(root, copy = 'a') {
  const caps = capsuleDirs(root, copy);
  const dir = join(caps[caps.length - 1].dir, 'chunks');
  const file = readdirSync(dir).sort()[0];
  const b = readFileSync(join(dir, file));
  b[5] ^= 1;
  writeFileSync(join(dir, file), b);
  return file;
}
