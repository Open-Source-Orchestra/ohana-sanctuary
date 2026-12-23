// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The private registry (spec §2): one JSON file, atomic writes, a short cross-process lock around every
// read-modify-write. Nothing here is ever served: the public view is generated from it (publicview.mjs).
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { B64U_RE, HEX_RE, KeyedMutex, ReserveError, clone, isInt, isIsoSecond, isPlainObject, isSlug } from './util.mjs';
import { atomicWrite } from './fsutil.mjs';
import { withLock } from './lock.mjs';
import { isState } from './states.mjs';
import { agentCapsAreValid } from './policy.mjs';
import { isOwnerId } from './capsule-bridge.mjs';
import { anchorPolicyProblems } from './anchors.mjs';

export const REGISTRY_SPEC = 'ohana-reserve/0.1';
// owner_pub: the owner IDENTITY — an Ed25519 public key (43 b64u chars, a classical set) or an owner_id ("oid1:" + 43, a hybrid set; spec capsule-0.2 §2).
// accept_legacy (optional, default true): while an upgraded owner still holds pre-upgrade 0.1 capsules/receipts/consents, the Reserve anchors by its bundle
// and accepts them as `legacy`; `reserve keys-upgrade --done` writes false and every classical artifact is owner-untrusted from then on (PAʻA PQ-2).
export const emptyRegistry = (ownerPub) => ({ spec: REGISTRY_SPEC, owner_pub: ownerPub, agents: {} });
export const isOwnerIdentity = (s) => (typeof s === 'string' && B64U_RE.test(s) && s.length === 43) || isOwnerId(s);

const bad = (m) => { throw new ReserveError('bad_registry', `registry is not valid: ${m}`); };

export function validateRegistry(data) {
  if (!isPlainObject(data)) bad('not an object');
  if (data.spec !== REGISTRY_SPEC) bad('unknown spec');
  if (!isOwnerIdentity(data.owner_pub)) bad('owner_pub');
  if (data.accept_legacy !== undefined && typeof data.accept_legacy !== 'boolean') bad('accept_legacy');
  // anchor (optional): the Reserve's own anchoring policy { enabled, network, topic, every } — anchors.mjs; the operator is NEVER here (injected, law L2)
  if (data.anchor !== undefined) { const p = anchorPolicyProblems(data.anchor); if (p.length) bad(p[0]); }
  if (!isPlainObject(data.agents)) bad('agents');
  for (const [slug, e] of Object.entries(data.agents)) {
    if (!isSlug(slug) || !isPlainObject(e) || e.slug !== slug) bad(`entry ${slug}`);
    if (typeof e.name !== 'string' || e.name.length === 0 || e.name.length > 80) bad(`${slug}.name`);
    if (typeof e.emoji !== 'string' || e.emoji.length > 16) bad(`${slug}.emoji`);
    if (typeof e.role !== 'string' || e.role.length > 120) bad(`${slug}.role`);
    if (typeof e.agent_ref !== 'string' || !B64U_RE.test(e.agent_ref) || e.agent_ref.length !== 22) bad(`${slug}.agent_ref`);
    if (!isState(e.state)) bad(`${slug}.state`);
    if (!isIsoSecond(e.state_since)) bad(`${slug}.state_since`);
    if (!Array.isArray(e.faces) || !Array.isArray(e.doors) || !Array.isArray(e.lineage)) bad(`${slug} lists`);
    if (e.head !== null && !(isPlainObject(e.head) && HEX_RE(64).test(e.head.capsule_id) && isInt(e.head.seq, 1))) bad(`${slug}.head`);
    if (!Array.isArray(e.storage)) bad(`${slug}.storage`);
    if (!isPlainObject(e.runtime) || typeof e.runtime.adapter !== 'string') bad(`${slug}.runtime`);
    if (e.last_restore_verified_at !== null && !isIsoSecond(e.last_restore_verified_at)) bad(`${slug}.last_restore_verified_at`);
    if (!isPlainObject(e.policy) || !isPlainObject(e.policy.rest) || !isPlainObject(e.policy.wake)) bad(`${slug}.policy`);
    if (e.policy.wake.agent_caps !== undefined && !agentCapsAreValid(e.policy.wake.agent_caps)) bad(`${slug}.policy.wake.agent_caps`);   // RES-5b: a cap block that is not a block is a refusal, never "no cap"
    if (e.seen !== undefined && !(Array.isArray(e.seen) && e.seen.length <= 400 && e.seen.every((s) => typeof s === 'string' && /^[0-9a-f]{16}:\d{1,16}$/.test(s)))) bad(`${slug}.seen`);
    if (e.spend !== undefined && !(isPlainObject(e.spend) && Array.isArray(e.spend.b) && e.spend.b.length <= 400 && e.spend.b.every((s) => typeof s === 'string' && s.length <= 64))) bad(`${slug}.spend`);
    if (e.receipt_head !== null && e.receipt_head !== undefined && !(isPlainObject(e.receipt_head) && isInt(e.receipt_head.seq, 1) && HEX_RE(64).test(e.receipt_head.id))) bad(`${slug}.receipt_head`);
    if (e.holders !== undefined && !(isPlainObject(e.holders) && ['agent', 'witness'].every((r) => typeof e.holders[r] === 'string' && e.holders[r].length === 43 && B64U_RE.test(e.holders[r])))) bad(`${slug}.holders`);
    if (e.shred_key !== undefined && !(isPlainObject(e.shred_key) && (e.shred_key.kid === null || typeof e.shred_key.kid === 'string'))) bad(`${slug}.shred_key`);
    if (e.forget !== undefined && !(isPlainObject(e.forget) && isIsoSecond(e.forget.cooling_until) && typeof e.forget.request_id === 'string' && ['resting', 'cold'].includes(e.forget.from))) bad(`${slug}.forget`);
  }
  return data;
}

export function readRegistrySync(path) {
  let raw;
  try { raw = readFileSync(path, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  let data;
  try { data = JSON.parse(raw); } catch { throw new ReserveError('bad_registry', 'registry is not valid JSON'); }
  return validateRegistry(data);
}

export class Registry {
  #mutex = new KeyedMutex();
  constructor({ path, lockPath, hooks, log } = {}) {
    this.path = path;
    this.lockPath = lockPath;
    this.hooks = hooks;
    this.log = log;
  }

  readSync() { return readRegistrySync(this.path); }

  async read() {
    let raw;
    try { raw = await readFile(this.path, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    let data;
    try { data = JSON.parse(raw); } catch { throw new ReserveError('bad_registry', 'registry is not valid JSON'); }
    return validateRegistry(data);
  }

  /** Create the registry if it does not exist yet; refuse if it exists for a different owner. */
  async open(ownerPub) {
    return this.update((data) => {
      if (data === null) return { create: emptyRegistry(ownerPub) };
      if (data.owner_pub !== ownerPub) throw new ReserveError('owner_mismatch', 'this registry belongs to a different owner key');
      return undefined;
    }, { allowMissing: true });
  }

  /**
   * Read-modify-write under the registry lock. `fn(data)` mutates `data` in place and may return a value; throwing aborts
   * without writing. With `allowMissing`, `data` is null when no file exists and fn may return `{ create: <registry> }`.
   */
  async update(fn, { allowMissing = false } = {}) {
    return this.#mutex.run('registry', () => withLock(this.lockPath, { waitMs: 15000, retryMs: 8 }, async () => {
      let data = await this.read();
      if (data === null && !allowMissing) throw new ReserveError('no_registry', 'the registry has not been created yet');
      const before = data === null ? null : JSON.stringify(data);
      let result = await fn(data);
      if (result && typeof result === 'object' && result.create && data === null) { data = result.create; result = undefined; }
      if (data === null) return result;
      validateRegistry(data);
      const after = JSON.stringify(data);
      if (after !== before) {
        await atomicWrite(this.path, JSON.stringify(data, null, 2) + '\n', { failpoint: this.hooks?.at ? (p) => this.hooks.at(`registry:${p}`) : undefined });
      }
      return result;
    }));
  }

  /** Convenience: mutate one agent entry. */
  async updateAgent(slug, fn) {
    if (!isSlug(slug)) throw new ReserveError('bad_slug', 'agent slug must match [a-z0-9][a-z0-9_-]{0,47}');
    return this.update((data) => {
      const e = data.agents[slug];
      if (!e) throw new ReserveError('unknown_agent', `no agent "${slug}" in this Reserve`);
      return fn(e, data);
    });
  }

  snapshotAgent(slug) {
    const data = this.readSync();
    const e = data?.agents[slug];
    return e ? clone(e) : null;
  }
}
