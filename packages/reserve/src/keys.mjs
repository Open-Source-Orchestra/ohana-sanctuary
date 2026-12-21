// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The owner's key bundle: an Ed25519 signing key (capsules + receipts), an X25519 recovery key, the agent_ref key, and an
// optional passphrase read from a file. Law L2: keys come from files (0600) or fds — never argv, never logs, never error text.
// initKeys never overwrites; loadKeys refuses anything looser than owner-only; nothing here prints a secret.
import { constants as C } from 'node:fs';
import { mkdir, open, readFile, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes, KeyObject } from 'node:crypto';
import { inspect } from 'node:util';
import { b64u, generateOwnerKeys, generateX25519, loadOwnerSecretKey, loadX25519SecretKey, publicKeyOf } from './capsule-bridge.mjs';
import { assertPrivate } from './fsutil.mjs';
import { ReserveError } from './util.mjs';

export const KEY_FILES = Object.freeze({
  owner: 'owner-ed25519.pkcs8', ownerPub: 'owner-ed25519.pub',
  recovery: 'recovery-x25519.pkcs8', recoveryPub: 'recovery-x25519.pub',
  ref: 'ref.key',
});
export const keysDir = (dir) => join(dir, 'sanctuary', 'keys');
/** per-agent SHRED keys (memory in thirds v0.2, spec/thirds-0.2.md §3): <dir>/sanctuary/keys/agents/<slug>.x25519.pkcs8 — the ONE recipient a forgettable agent's capsules are wrapped for */
export const agentKeysDir = (dir) => join(keysDir(dir), 'agents');
export const SHRED_KID = 'agent-shred-1';
const shredPath = (dir, slug) => join(agentKeysDir(dir), `${slug}.x25519.pkcs8`);

/** The owner's credentials. Secrets live in private fields; printing, JSON and inspection show public keys only. */
export class OwnerKeys {
  #secretKey;
  #recovery;
  #passphrase;
  #signOnly;
  constructor({ publicKey, secretKey, recovery = null, passphrase = null, signOnly = false }) {
    if (!(secretKey instanceof KeyObject) || secretKey.asymmetricKeyType !== 'ed25519') throw new ReserveError('bad_keys', 'ownerKeys.secretKey must be an Ed25519 private KeyObject');
    if (publicKeyOf(secretKey) !== publicKey) throw new ReserveError('bad_keys', 'ownerKeys.publicKey does not match its secret key');
    if (recovery) {
      if (!(recovery.secretKey instanceof KeyObject) || recovery.secretKey.asymmetricKeyType !== 'x25519') throw new ReserveError('bad_keys', 'recovery.secretKey must be an X25519 private KeyObject');
      if (publicKeyOf(recovery.secretKey) !== recovery.publicKey) throw new ReserveError('bad_keys', 'recovery.publicKey does not match its secret key');
    }
    if (passphrase !== null && (typeof passphrase !== 'string' || passphrase.length === 0)) throw new ReserveError('bad_keys', 'passphrase must be a non-empty string');
    if (!recovery && !passphrase && !signOnly) throw new ReserveError('bad_keys', 'ownerKeys needs a recovery key or a passphrase so capsules can be opened again (or signOnly: true for a Reserve that only runs key-free drills)');
    this.#signOnly = Boolean(signOnly);
    this.publicKey = publicKey;
    this.#secretKey = secretKey;
    this.#recovery = recovery ? { publicKey: recovery.publicKey, secretKey: recovery.secretKey } : null;
    this.#passphrase = passphrase;
    Object.freeze(this);
  }
  get recoveryPublicKey() { return this.#recovery?.publicKey ?? null; }
  get hasPassphrase() { return this.#passphrase !== null; }
  /** true when this bundle can sign receipts but holds NO decryption credential (it can run ciphertext and canary drills only) */
  get canDecrypt() { return this.#recovery !== null || this.#passphrase !== null; }
  /** For receipts: { secretKey, signer }. Internal use. */
  signer() { return { secretKey: this.#secretKey, signer: this.publicKey }; }
  /** Recipients new capsules are wrapped for. */
  createRecipients() {
    const out = [];
    if (this.#recovery) out.push({ type: 'x25519', kid: 'owner-x25519-1', publicKey: this.#recovery.publicKey });
    if (this.#passphrase) out.push({ type: 'passphrase', kid: 'owner-pass-1', passphrase: this.#passphrase });
    return out;
  }
  /** Credentials to try, in order, when opening a capsule. */
  openers() {
    const out = [];
    if (this.#recovery) out.push({ type: 'x25519', secretKey: this.#recovery.secretKey });
    if (this.#passphrase) out.push({ type: 'passphrase', passphrase: this.#passphrase });
    return out;
  }
  /** Strings that must never appear in a log or an error (for the scrubber). */
  secretStrings() {
    const s = [];
    if (this.#passphrase) s.push(this.#passphrase);
    for (const k of [this.#secretKey, this.#recovery?.secretKey]) if (k) s.push(...keySecretStrings(k));
    return s;
  }
  toJSON() { return { publicKey: this.publicKey, recoveryPublicKey: this.recoveryPublicKey, hasPassphrase: this.hasPassphrase }; }
  [inspect.custom]() { return `OwnerKeys { publicKey: '${this.publicKey}', secrets: [hidden] }`; }
  toString() { return `OwnerKeys(${this.publicKey})`; }
}

/** the forms of one private KeyObject that must never appear in a log or an error: the PKCS#8 DER and its raw 32-byte tail, base64url and hex (the scrubber's list; the shred keys join it when loaded — PAʻA TRI-11) */
export function keySecretStrings(k) {
  const der = k.export({ format: 'der', type: 'pkcs8' });
  return [b64u.encode(der), der.toString('hex'), b64u.encode(der.subarray(-32)), der.subarray(-32).toString('hex')];
}

/** Accept an OwnerKeys or a plain bundle { publicKey, secretKey, recovery?, passphrase? } (e.g. straight from capsule-core). */
export function ownerKeysFrom(x) {
  if (x instanceof OwnerKeys) return x;
  if (!x || typeof x !== 'object') throw new ReserveError('bad_keys', 'ownerKeys is required');
  // a key provider with the same methods (a test can wrap one to count accesses; a keystore can serve keys without handing them over)
  if (typeof x.signer === 'function' && typeof x.openers === 'function' && typeof x.createRecipients === 'function' && typeof x.secretStrings === 'function' && typeof x.publicKey === 'string') return x;
  return new OwnerKeys({ publicKey: x.publicKey, secretKey: x.secretKey, recovery: x.recovery ?? null, passphrase: x.passphrase ?? null, signOnly: x.signOnly === true });
}

export function refKeyFrom(x) {
  if (x === null || x === undefined) return null; // only a sign-only Reserve may go without (checked by the Reserve)
  const b = Buffer.isBuffer(x) ? x : typeof x === 'string' ? Buffer.from(b64u.decode(x)) : null;
  if (!b || b.length !== 32) throw new ReserveError('bad_keys', 'refKey must be 32 bytes');
  return Buffer.from(b);
}

async function writeNew(path, data) {
  let fh;
  try { fh = await open(path, C.O_WRONLY | C.O_CREAT | C.O_EXCL, 0o600); } catch (e) {
    if (e.code === 'EEXIST') throw new ReserveError('keys_exist', 'a key file already exists; refusing to overwrite it');
    throw e;
  }
  try { await fh.writeFile(data); await fh.sync(); } finally { await fh.close(); }
}

async function readSecretFile(path) {
  await assertPrivate(path);
  return readFile(path);
}

export async function readPassphraseFile(path) {
  if (typeof path !== 'string' || path.length === 0) throw new ReserveError('bad_keys', 'passphraseFile must be a path');
  const raw = (await readSecretFile(path)).toString('utf8').replace(/\r?\n$/, '');
  if (raw.length === 0) throw new ReserveError('bad_keys', 'the passphrase file is empty');
  return raw;
}

/**
 * FORGETTABLE AGENTS (memory in thirds v0.2): a per-agent X25519 "shred key" is the ONLY recipient such an agent's capsules are wrapped for — not the owner's recovery key, not a
 * passphrase — so destroying this one 0600 file is destroying every wrap of every data key of that agent, everywhere: the ciphertext on the public networks becomes noise.
 *   createAgentShredKey(dir, slug) → { kid, publicKey }     never overwrites (keys_exist); the directory is made 0700
 *   loadAgentShredKey(dir, slug)   → X25519 private KeyObject  refuses a missing file (`no_shred_key`) or a loose mode
 *   destroyAgentShredKey(dir, slug) → { kid, destroyed: true } overwrites the file with random bytes, syncs, then unlinks it — the ONE deletion verb of this module, allowed
 *                                   only at the end of a FORGET three key-holders signed and a cooling period let stand (the Reserve's forget flow; law L5's allowlist names it)
 */
export async function createAgentShredKey(dir, slug) {
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(slug)) throw new ReserveError('bad_keys', 'a shred key is made for a valid slug');
  await mkdir(agentKeysDir(dir), { recursive: true, mode: 0o700 });
  await assertPrivate(agentKeysDir(dir), { dir: true });
  const k = generateX25519();
  await writeNew(shredPath(dir, slug), k.exportSecretPkcs8());
  return { kid: SHRED_KID, publicKey: k.publicKey };
}
export async function loadAgentShredKey(dir, slug) {
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(slug)) throw new ReserveError('bad_keys', 'a shred key is loaded for a valid slug');
  // the honest word FIRST (PAʻA TRI-4): a missing file is `no_shred_key`, never the generic `key_missing` assertPrivate would say on the way to reading it
  if (!(await hasAgentShredKey(dir, slug))) throw new ReserveError('no_shred_key', 'this agent\'s shred key is gone: its capsules cannot be opened by anyone (forgotten, or never made)');
  let raw;
  try { raw = await readSecretFile(shredPath(dir, slug)); } catch (e) { if (e?.code === 'ENOENT' || e?.code === 'key_missing') throw new ReserveError('no_shred_key', 'this agent\'s shred key is gone: its capsules cannot be opened by anyone (forgotten, or never made)'); throw e; }
  return loadX25519SecretKey(raw);
}
export async function hasAgentShredKey(dir, slug) {
  try { await stat(shredPath(dir, slug)); return true; } catch (e) { if (e?.code === 'ENOENT') return false; throw e; }
}
export async function destroyAgentShredKey(dir, slug) {
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(slug)) throw new ReserveError('bad_keys', 'a shred key is destroyed for a valid slug');
  const p = shredPath(dir, slug);
  await assertPrivate(p);
  const st = await stat(p);
  const fh = await open(p, C.O_WRONLY);
  try { await fh.write(randomBytes(Math.max(st.size, 64)), 0, Math.max(st.size, 64), 0); await fh.sync(); } finally { await fh.close(); }
  await unlink(p);
  return { kid: SHRED_KID, destroyed: true };
}

/** Load an existing bundle from <dir>/sanctuary/keys/. Refuses missing files and permissions looser than owner-only. */
export async function loadKeys(dir, { passphraseFile } = {}) {
  const kd = keysDir(dir);
  await assertPrivate(kd, { dir: true });
  const owner = loadOwnerSecretKey(await readSecretFile(join(kd, KEY_FILES.owner)));
  const rec = loadX25519SecretKey(await readSecretFile(join(kd, KEY_FILES.recovery)));
  const refKey = refKeyFrom((await readSecretFile(join(kd, KEY_FILES.ref))).toString('utf8').trim());
  const passphrase = passphraseFile ? await readPassphraseFile(passphraseFile) : null;
  const ownerKeys = new OwnerKeys({
    publicKey: publicKeyOf(owner), secretKey: owner, recovery: { publicKey: publicKeyOf(rec), secretKey: rec }, passphrase,
  });
  return { ownerKeys, refKey };
}

/**
 * Create the owner's key bundle under <dir>/sanctuary/keys/ (dir 0700, files 0600) if it does not exist; otherwise load it.
 * Never overwrites. A half-written set is refused (the owner decides), never completed silently.
 * Returns { ownerKeys, refKey, created, files } — `files` are names only.
 */
export async function initKeys(dir, { passphraseFile } = {}) {
  const kd = keysDir(dir);
  await mkdir(kd, { recursive: true, mode: 0o700 });
  await assertPrivate(kd, { dir: true });
  const present = [];
  for (const name of Object.values(KEY_FILES)) { try { await stat(join(kd, name)); present.push(name); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  if (present.length === Object.keys(KEY_FILES).length) return { ...(await loadKeys(dir, { passphraseFile })), created: false, files: present };
  if (present.length > 0) throw new ReserveError('keys_incomplete', 'the key directory holds only some of the key files; inspect it and remove the leftovers before running init again');
  const owner = generateOwnerKeys();
  const rec = generateX25519();
  const refKey = randomBytes(32);
  await writeNew(join(kd, KEY_FILES.owner), owner.exportSecretPkcs8());
  await writeNew(join(kd, KEY_FILES.ownerPub), owner.publicKey + '\n');
  await writeNew(join(kd, KEY_FILES.recovery), rec.exportSecretPkcs8());
  await writeNew(join(kd, KEY_FILES.recoveryPub), rec.publicKey + '\n');
  await writeNew(join(kd, KEY_FILES.ref), b64u.encode(refKey) + '\n');
  const passphrase = passphraseFile ? await readPassphraseFile(passphraseFile) : null;
  const ownerKeys = new OwnerKeys({ publicKey: owner.publicKey, secretKey: owner.secretKey, recovery: { publicKey: rec.publicKey, secretKey: rec.secretKey }, passphrase });
  return { ownerKeys, refKey, created: true, files: Object.values(KEY_FILES) };
}
