// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The owner's key bundle: a signing key (capsules + receipts + consent), a recovery key (the private wrap of every capsule), the agent_ref key,
// and an optional passphrase read from a file. Law L2: keys come from files (0600) or fds — never argv, never logs, never error text.
// initKeys never overwrites; loadKeys refuses anything looser than owner-only; nothing here prints a secret.
//
// POST-QUANTUM READY (law L26, spec/capsule-0.2.md): a NEW key set is hybrid by default — owner = Ed25519 + ML-DSA-65 (FIPS 204), recovery =
// X25519 + ML-KEM-768 (FIPS 203) — nine files instead of five; `publicKey` is then the owner_id ("oid1:" + sha-256 of the owner bundle, 48 chars), `anchor` the public
// bundle, and every capsule the Reserve seals is a 0.2 capsule with a HYBRID wrap (never x25519 alone) and a hybrid signature. A classical
// five-file set made before this change still loads and keeps working (0.1); `ohana keys upgrade` is the documented path (docs/PQ.md §6):
// generate the two post-quantum halves BESIDE the existing Ed25519/X25519 keys, so the new bundle's classical half IS the old key and old
// capsules verify under the new anchor (`legacy: true`), then re-seal (rest) each agent once. Rotation of a half = a new bundle = re-seal.
import { constants as C } from 'node:fs';
import { mkdir, open, readFile, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes, KeyObject } from 'node:crypto';
import { inspect } from 'node:util';
import {
  b64u, generateOwnerKeys, generateX25519, generateHybridRecipient, loadOwnerSecretKey, loadX25519SecretKey, loadHybridOwnerKey, loadHybridRecipientKey,
  publicKeyOf, HybridSigningKey, HybridRecipientKey, HYBRID_WRAP_TYPE, HYBRID_SIG_ALG, pqAvailable,
} from './capsule-bridge.mjs';
import { assertPrivate } from './fsutil.mjs';
import { ReserveError } from './util.mjs';

export const KEY_FILES = Object.freeze({
  owner: 'owner-ed25519.pkcs8', ownerPub: 'owner-ed25519.pub', // the Ed25519 half (a hybrid owner's identity, the owner_id, is derived: OwnerKeys.publicKey)
  recovery: 'recovery-x25519.pkcs8', recoveryPub: 'recovery-x25519.pub',
  ref: 'ref.key',
  // the post-quantum halves (0.2); present together or not at all
  ownerMldsa: 'owner-mldsa65.pkcs8', ownerMldsaPub: 'owner-mldsa65.pub',
  recoveryMlkem: 'recovery-mlkem768.pkcs8', recoveryMlkemPub: 'recovery-mlkem768.pub',
});
export const CLASSICAL_FILES = Object.freeze([KEY_FILES.owner, KEY_FILES.ownerPub, KEY_FILES.recovery, KEY_FILES.recoveryPub, KEY_FILES.ref]);
export const PQ_FILES = Object.freeze([KEY_FILES.ownerMldsa, KEY_FILES.ownerMldsaPub, KEY_FILES.recoveryMlkem, KEY_FILES.recoveryMlkemPub]);
export const keysDir = (dir) => join(dir, 'sanctuary', 'keys');
/** per-agent SHRED keys (memory in thirds v0.2, spec/thirds-0.2.md §3): <dir>/sanctuary/keys/agents/<slug>.x25519.pkcs8 — the ONE recipient a forgettable agent's capsules are wrapped for */
export const agentKeysDir = (dir) => join(keysDir(dir), 'agents');
export const SHRED_KID = 'agent-shred-1';
const shredPath = (dir, slug) => join(agentKeysDir(dir), `${slug}.x25519.pkcs8`);

const isEd = (k) => k instanceof KeyObject && k.asymmetricKeyType === 'ed25519';
const isX = (k) => k instanceof KeyObject && k.asymmetricKeyType === 'x25519';

/** The owner's credentials. Secrets live in private fields; printing, JSON and inspection show public keys only. */
export class OwnerKeys {
  #secretKey;
  #recovery;
  #passphrase;
  #signOnly;
  /**
   * @param {object} o
   * @param {string} o.publicKey                 the owner's identifying string: the Ed25519 public key (b64u) or, for a hybrid bundle, its owner_id
   * @param {KeyObject|HybridSigningKey} o.secretKey  Ed25519 private key, or the hybrid owner (Ed25519 + ML-DSA-65)
   * @param {{publicKey:string, secretKey:KeyObject|HybridRecipientKey}|null} [o.recovery]  X25519 (publicKey = b64u) or hybrid (publicKey = the x25519 half, b64u; the bundle is read from the key)
   */
  constructor({ publicKey, secretKey, recovery = null, passphrase = null, signOnly = false }) {
    const pq = secretKey instanceof HybridSigningKey;
    if (!pq && !isEd(secretKey)) throw new ReserveError('bad_keys', 'ownerKeys.secretKey must be an Ed25519 private KeyObject or a HybridSigningKey');
    if (publicKeyOf(secretKey) !== publicKey) throw new ReserveError('bad_keys', 'ownerKeys.publicKey does not match its secret key');
    if (recovery) {
      const hybridRec = recovery.secretKey instanceof HybridRecipientKey;
      if (!hybridRec && !isX(recovery.secretKey)) throw new ReserveError('bad_keys', 'recovery.secretKey must be an X25519 private KeyObject or a HybridRecipientKey');
      const xPub = hybridRec ? recovery.secretKey.publicKeys.x25519_pub : publicKeyOf(recovery.secretKey);
      if (xPub !== recovery.publicKey) throw new ReserveError('bad_keys', 'recovery.publicKey does not match its secret key');
      // law L26 (i): a post-quantum owner never holds a classical-only private wrap key — the two halves travel together
      if (pq && !hybridRec) throw new ReserveError('bad_keys', 'a hybrid owner needs a hybrid recovery key (X25519 + ML-KEM-768): a classical-only private wrap is refused (law L26)');
      if (!pq && hybridRec) throw new ReserveError('bad_keys', 'a hybrid recovery key needs a hybrid owner key (ohana-capsule/0.2)');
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
  /** true when the owner is the hybrid bundle (post-quantum ready); every capsule it seals is ohana-capsule/0.2 */
  get pq() { return this.#secretKey instanceof HybridSigningKey; }
  get sigAlg() { return this.pq ? HYBRID_SIG_ALG : 'ed25519'; }
  /** the public owner bundle { ed25519_pub, mldsa65_pub } of a hybrid owner, else null */
  get ownerKeys() { return this.pq ? this.#secretKey.publicKeys : null; }
  /** the trust anchor to hand the capsule engine: the public bundle (hybrid) or the public key string (classical) */
  get anchor() { return this.pq ? this.#secretKey.publicKeys : this.publicKey; }
  /** the X25519 half of the recovery key (b64u), hybrid or not — the string older callers printed */
  get recoveryPublicKey() { return this.#recovery?.publicKey ?? null; }
  /** the public recovery bundle { x25519_pub, mlkem768_pub } of a hybrid recovery key, else null */
  get recoveryKeys() { return this.#recovery?.secretKey instanceof HybridRecipientKey ? this.#recovery.secretKey.publicKeys : null; }
  get hasPassphrase() { return this.#passphrase !== null; }
  /** true when this bundle can sign receipts but holds NO decryption credential (it can run ciphertext and canary drills only) */
  get canDecrypt() { return this.#recovery !== null || this.#passphrase !== null; }
  /** For receipts and consent: { secretKey, signer, signerKeys? }. Internal use. */
  signer() { return this.pq ? { secretKey: this.#secretKey, signer: this.publicKey, signerKeys: this.#secretKey.publicKeys } : { secretKey: this.#secretKey, signer: this.publicKey }; }
  /** Recipients new capsules are wrapped for. A hybrid owner's private wrap is the hybrid type — never x25519 alone (law L26). */
  createRecipients() {
    const out = [];
    if (this.#recovery) {
      if (this.#recovery.secretKey instanceof HybridRecipientKey) out.push({ type: HYBRID_WRAP_TYPE, kid: 'owner-hybrid-1', ...this.#recovery.secretKey.publicKeys });
      else out.push({ type: 'x25519', kid: 'owner-x25519-1', publicKey: this.#recovery.publicKey });
    }
    if (this.#passphrase) out.push({ type: 'passphrase', kid: 'owner-pass-1', passphrase: this.#passphrase });
    return out;
  }
  /** Credentials to try, in order, when opening a capsule. */
  openers() {
    const out = [];
    if (this.#recovery) {
      if (this.#recovery.secretKey instanceof HybridRecipientKey) out.push({ type: HYBRID_WRAP_TYPE, secretKey: this.#recovery.secretKey });
      else out.push({ type: 'x25519', secretKey: this.#recovery.secretKey });
    }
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
  toJSON() { return { publicKey: this.publicKey, recoveryPublicKey: this.recoveryPublicKey, hasPassphrase: this.hasPassphrase, pq: this.pq, sig_alg: this.sigAlg, ...(this.pq ? { ownerKeys: this.ownerKeys, recoveryKeys: this.recoveryKeys } : {}) }; }
  [inspect.custom]() { return `OwnerKeys { publicKey: '${this.publicKey}', pq: ${this.pq}, secrets: [hidden] }`; }
  toString() { return `OwnerKeys(${this.publicKey})`; }
}

/**
 * The forms of one private key that must never appear in a log or an error (the scrubber's list; the shred keys join it when loaded — PAʻA TRI-11): for every half of a
 * KeyObject, HybridSigningKey or HybridRecipientKey, the PKCS#8 DER and its raw 32-byte tail, base64url and hex — and a post-quantum half's SEED (as secret as the whole
 * key; a key loaded from a seedless, expanded-only PKCS#8 has none to export, and the scrubber never throws over that: PAʻA PQ-10).
 */
export function keySecretStrings(k) {
  const halves = k instanceof HybridSigningKey ? [k.ed25519, k.mldsa65] : k instanceof HybridRecipientKey ? [k.x25519, k.mlkem768] : [k];
  const s = [];
  for (const h of halves) {
    const der = h.export({ format: 'der', type: 'pkcs8' });
    s.push(b64u.encode(der), der.toString('hex'), b64u.encode(der.subarray(-32)), der.subarray(-32).toString('hex'));
    if (h.asymmetricKeyType === 'ml-dsa-65' || h.asymmetricKeyType === 'ml-kem-768') { let seed = null; try { seed = h.export({ format: 'raw-seed' }); } catch { seed = null; } if (seed) s.push(b64u.encode(seed), seed.toString('hex')); }
  }
  return s;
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
 * FORGETTABLE AGENTS (memory in thirds v0.2): a per-agent "shred key" is the ONLY recipient such an agent's capsules are wrapped for — not the owner's recovery key, not a
 * passphrase — so destroying this one key is destroying every wrap of every data key of that agent, everywhere: the ciphertext on the public networks becomes noise.
 * POST-QUANTUM (law L26 i, where the two lanes met on 21 Dec 2026): a HYBRID owner never writes an x25519-only wrap, so under a hybrid vault the shred key is hybrid too —
 * X25519 + ML-KEM-768, TWO 0600 files (`<slug>.x25519.pkcs8` + `<slug>.mlkem768.pkcs8`), one wrap of type `hybrid-x25519-mlkem768`; a classical owner keeps the one X25519 file.
 * Forgetting destroys every file of the key. The x25519 file is the key's presence (`hasAgentShredKey`): it is written last and destroyed… together with the other.
 *   createAgentShredKey(dir, slug, { pq }) → { kid, publicKey, type, mlkem768_pub? }   never overwrites (keys_exist); the directory is made 0700; `pq` defaults to what this Node can do
 *   loadAgentShredKey(dir, slug)   → X25519 private KeyObject, or a HybridRecipientKey when the ML-KEM half is beside it  refuses a missing file (`no_shred_key`) or a loose mode
 *   destroyAgentShredKey(dir, slug) → { kid, destroyed: true } overwrites each file with random bytes, syncs, then unlinks it — the ONE deletion verb of this module, allowed
 *                                   only at the end of a FORGET three key-holders signed and a cooling period let stand (the Reserve's forget flow; law L5's allowlist names it)
 */
const shredMlkemPath = (dir, slug) => join(agentKeysDir(dir), `${slug}.mlkem768.pkcs8`);
const okSlug = (slug) => typeof slug === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(slug);
export async function createAgentShredKey(dir, slug, { pq } = {}) {
  if (!okSlug(slug)) throw new ReserveError('bad_keys', 'a shred key is made for a valid slug');
  const hybrid = pq === undefined ? pqAvailable() : pq === true;
  if (hybrid && !pqAvailable()) throw new ReserveError('pq_unsupported', 'this Node/OpenSSL has no ML-KEM-768: a hybrid owner\'s shred key cannot be made here (Node ≥ 24.7 on OpenSSL ≥ 3.5)');
  await mkdir(agentKeysDir(dir), { recursive: true, mode: 0o700 });
  await assertPrivate(agentKeysDir(dir), { dir: true });
  if (!hybrid) {
    const k = generateX25519();
    await writeNew(shredPath(dir, slug), k.exportSecretPkcs8());
    return { kid: SHRED_KID, publicKey: k.publicKey, type: 'x25519' };
  }
  const k = generateHybridRecipient();
  const pkcs8 = k.exportSecretPkcs8();
  await writeNew(shredMlkemPath(dir, slug), pkcs8.mlkem768);
  await writeNew(shredPath(dir, slug), pkcs8.x25519); // the presence file, written last: a crash between the two leaves no "present" key with a missing half
  return { kid: SHRED_KID, publicKey: k.keys.x25519_pub, type: HYBRID_WRAP_TYPE, mlkem768_pub: k.keys.mlkem768_pub };
}
export async function loadAgentShredKey(dir, slug) {
  if (!okSlug(slug)) throw new ReserveError('bad_keys', 'a shred key is loaded for a valid slug');
  // the honest word FIRST (PAʻA TRI-4): a missing file is `no_shred_key`, never the generic `key_missing` assertPrivate would say on the way to reading it
  const gone = () => new ReserveError('no_shred_key', 'this agent\'s shred key is gone: its capsules cannot be opened by anyone (forgotten, or never made)');
  if (!(await hasAgentShredKey(dir, slug))) throw gone();
  let raw;
  try { raw = await readSecretFile(shredPath(dir, slug)); } catch (e) { if (e?.code === 'ENOENT' || e?.code === 'key_missing') throw gone(); throw e; }
  const x = loadX25519SecretKey(raw);
  let hasMl = false;
  try { await stat(shredMlkemPath(dir, slug)); hasMl = true; } catch (e) { if (e?.code !== 'ENOENT') throw e; }
  if (!hasMl) return x;
  let mlRaw;
  try { mlRaw = await readSecretFile(shredMlkemPath(dir, slug)); } catch (e) { if (e?.code === 'ENOENT' || e?.code === 'key_missing') throw gone(); throw e; }
  return loadHybridRecipientKey({ x25519: x.export({ format: 'der', type: 'pkcs8' }), mlkem768: mlRaw });
}
export async function hasAgentShredKey(dir, slug) {
  try { await stat(shredPath(dir, slug)); return true; } catch (e) { if (e?.code === 'ENOENT') return false; throw e; }
}
export async function destroyAgentShredKey(dir, slug) {
  if (!okSlug(slug)) throw new ReserveError('bad_keys', 'a shred key is destroyed for a valid slug');
  const paths = [shredPath(dir, slug)];
  try { await stat(shredMlkemPath(dir, slug)); paths.push(shredMlkemPath(dir, slug)); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
  for (const p of paths.reverse()) { // the ML-KEM half first, the presence file last: a crash in between never leaves a "present" key whose other half is already gone… and openable
    await assertPrivate(p);
    const st = await stat(p);
    const fh = await open(p, C.O_WRONLY);
    try { await fh.write(randomBytes(Math.max(st.size, 64)), 0, Math.max(st.size, 64), 0); await fh.sync(); } finally { await fh.close(); }
    await unlink(p);
  }
  return { kid: SHRED_KID, destroyed: true };
}

async function presentFiles(kd) {
  const present = [];
  for (const name of Object.values(KEY_FILES)) { try { await stat(join(kd, name)); present.push(name); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  return present;
}
const hasAll = (present, names) => names.every((n) => present.includes(n));
const hasNone = (present, names) => names.every((n) => !present.includes(n));

/** Load an existing bundle from <dir>/sanctuary/keys/. Refuses missing files and permissions looser than owner-only. Classical (5 files) or hybrid (9 files). */
export async function loadKeys(dir, { passphraseFile } = {}) {
  const kd = keysDir(dir);
  await assertPrivate(kd, { dir: true });
  const present = await presentFiles(kd);
  const pq = hasAll(present, PQ_FILES);
  if (!pq && !hasNone(present, PQ_FILES)) throw new ReserveError('keys_incomplete', 'the key directory holds only some of the post-quantum key files; inspect it and remove the leftovers (never completed silently)');
  // a missing classical file surfaces as key_missing from the read below (unchanged behaviour)
  const ed = loadOwnerSecretKey(await readSecretFile(join(kd, KEY_FILES.owner)));
  const x = loadX25519SecretKey(await readSecretFile(join(kd, KEY_FILES.recovery)));
  const refKey = refKeyFrom((await readSecretFile(join(kd, KEY_FILES.ref))).toString('utf8').trim());
  const passphrase = passphraseFile ? await readPassphraseFile(passphraseFile) : null;
  let owner = ed;
  let rec = { publicKey: publicKeyOf(x), secretKey: x };
  if (pq) {
    owner = loadHybridOwnerKey({ ed25519: ed.export({ format: 'der', type: 'pkcs8' }), mldsa65: await readSecretFile(join(kd, KEY_FILES.ownerMldsa)) });
    const hr = loadHybridRecipientKey({ x25519: x.export({ format: 'der', type: 'pkcs8' }), mlkem768: await readSecretFile(join(kd, KEY_FILES.recoveryMlkem)) });
    rec = { publicKey: hr.publicKeys.x25519_pub, secretKey: hr };
  }
  const ownerKeys = new OwnerKeys({ publicKey: publicKeyOf(owner), secretKey: owner, recovery: rec, passphrase });
  return { ownerKeys, refKey };
}

/**
 * Create the owner's key bundle under <dir>/sanctuary/keys/ (dir 0700, files 0600) if it does not exist; otherwise load it.
 * Never overwrites. A half-written set is refused (the owner decides), never completed silently.
 * `pq` (default true where this Node has ML-KEM/ML-DSA): write the hybrid set — nine files; `pq: false` writes the classical five.
 * Returns { ownerKeys, refKey, created, files, pq } — `files` are names only.
 */
export async function initKeys(dir, { passphraseFile, pq } = {}) {
  const kd = keysDir(dir);
  await mkdir(kd, { recursive: true, mode: 0o700 });
  await assertPrivate(kd, { dir: true });
  const present = await presentFiles(kd);
  if (hasAll(present, CLASSICAL_FILES) && (hasAll(present, PQ_FILES) || hasNone(present, PQ_FILES))) {
    const loaded = await loadKeys(dir, { passphraseFile });
    return { ...loaded, created: false, files: present, pq: loaded.ownerKeys.pq };
  }
  if (present.length > 0) throw new ReserveError('keys_incomplete', 'the key directory holds only some of the key files; inspect it and remove the leftovers before running init again');
  const wantPq = pq === undefined ? pqAvailable() : pq === true;
  if (wantPq && !pqAvailable()) throw new ReserveError('pq_unsupported', 'this Node/OpenSSL has no ML-KEM-768 / ML-DSA-65 (Node ≥ 24.7 on OpenSSL ≥ 3.5); pass pq: false for a classical key set, said out loud');
  const owner = generateOwnerKeys({ pq: wantPq });
  const rec = wantPq ? generateHybridRecipient() : generateX25519();
  const refKey = randomBytes(32);
  const ownerPkcs8 = owner.exportSecretPkcs8();
  const recPkcs8 = rec.exportSecretPkcs8();
  await writeNew(join(kd, KEY_FILES.owner), wantPq ? ownerPkcs8.ed25519 : ownerPkcs8);
  await writeNew(join(kd, KEY_FILES.ownerPub), (wantPq ? owner.keys.ed25519_pub : owner.publicKey) + '\n'); // the Ed25519 public key, as the file name says; a hybrid owner's identity (owner_id) is the sha-256 of the two .pub halves (OwnerKeys.publicKey)
  await writeNew(join(kd, KEY_FILES.recovery), wantPq ? recPkcs8.x25519 : recPkcs8);
  await writeNew(join(kd, KEY_FILES.recoveryPub), (wantPq ? rec.keys.x25519_pub : rec.publicKey) + '\n');
  await writeNew(join(kd, KEY_FILES.ref), b64u.encode(refKey) + '\n');
  if (wantPq) {
    await writeNew(join(kd, KEY_FILES.ownerMldsa), ownerPkcs8.mldsa65);
    await writeNew(join(kd, KEY_FILES.ownerMldsaPub), owner.keys.mldsa65_pub + '\n');
    await writeNew(join(kd, KEY_FILES.recoveryMlkem), recPkcs8.mlkem768);
    await writeNew(join(kd, KEY_FILES.recoveryMlkemPub), rec.keys.mlkem768_pub + '\n');
  }
  const passphrase = passphraseFile ? await readPassphraseFile(passphraseFile) : null;
  const recovery = wantPq ? { publicKey: rec.keys.x25519_pub, secretKey: rec.secretKey } : { publicKey: rec.publicKey, secretKey: rec.secretKey };
  const ownerKeys = new OwnerKeys({ publicKey: owner.publicKey, secretKey: owner.secretKey, recovery, passphrase });
  return { ownerKeys, refKey, created: true, files: wantPq ? [...CLASSICAL_FILES, ...PQ_FILES] : [...CLASSICAL_FILES], pq: wantPq };
}
