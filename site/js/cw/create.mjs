// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · createCapsule (spec §7): plan → scan → seal, all in memory. Keys and plaintext never reach a log, a
// report or an error message; `secrets-found` lists only path, rule id and line.
import { CapsuleError } from './errors.mjs';
import { b64u, HEX64_RE, fromUtf8 } from './bytes.mjs';
import { canonicalize } from './canonical.mjs';
import { planSource, orderIntoGroups, normalizeFilesInput, DEFAULT_MAX_FILE_BYTES } from './plan.mjs';
import { sealCapsule } from './seal.mjs';
import { normalizeCreateRecipient } from './wrap.mjs';
import { validateAgent, validateGrowthEntry, validateProbe, validatePolicy } from './manifest.mjs';
import { DEFAULT_CHUNK_SIZE, MIN_CHUNK_SIZE, MAX_CHUNK_SIZE, formatCreated } from './header.mjs';
import { createYielder } from './yield.mjs';
import { makeProgress } from './progress.mjs';

const bad = (m) => new CapsuleError('bad-options', m);

/**
 * @param {object} o
 * @param {Map<string,Uint8Array|{bytes:Uint8Array,mode?:number}>|{path:string,bytes?:Uint8Array,mode?:number,symlink?:string}[]} o.files
 *        the agent's files, by capsule-relative path (a dropped folder, a zip, a test tree)
 * @param {{slug:string,name:string,born:string,lineage:string[]}} o.agent
 * @param {{allow:string[],deny?:string[]}} o.policy   default deny: only `allow` globs enter the capsule
 * @param {'fail'|'exclude'} [o.onSecret='fail']
 * @param {object[]} o.recipients  [{type:'passphrase',kid,passphrase}|{type:'x25519',kid,publicKey:b64u}|{type:'raw',kid,key:Uint8Array(32)}] (≥ 1)
 * @param {{publicKey:string,sign:Function}} o.owner  from ownerKeyFromSeed() / generateOwnerKeys()
 * @param {Uint8Array} o.refKey 32-byte secret that only the owner holds (agent_ref)
 * @param {boolean} [o.requireRecovery=false] when true, refuse unless a recovery key is among the recipients: a `raw`
 *        32-byte recipient whose kid starts with "recovery" (the site's pages always pass true; see cw/recovery.mjs)
 * @param {number} [o.seq=1] @param {string|null} [o.previous=null]
 * @param {object[]} [o.growth] @param {object[]} [o.probes]
 * @param {Date|string|number|(()=>any)} [o.now] @param {number} [o.chunkSize]
 * @param {(n:number)=>Uint8Array} [o.rng] test-vector mode ONLY (production never passes it; the default is crypto.getRandomValues)
 * @param {(fraction:number, phase:string)=>void} [o.onProgress] phases: scan → wrap → seal → finish
 * @param {number} [o.maxFileBytes=1 GiB]
 */
export async function createCapsule(o) {
  if (!o || typeof o !== 'object') throw bad('createCapsule needs an options object');
  const {
    files, agent, policy, onSecret = 'fail', recipients, owner, refKey,
    seq = 1, previous = null, growth = [], probes = [], now, chunkSize = DEFAULT_CHUNK_SIZE, rng, onProgress,
    maxFileBytes = DEFAULT_MAX_FILE_BYTES, requireRecovery = false,
  } = o;
  const entries = normalizeFilesInput(files);
  if (!owner || typeof owner.sign !== 'function' || typeof owner.publicKey !== 'string') throw bad('owner must come from ownerKeyFromSeed() or generateOwnerKeys()');
  try {
    b64u.decodeFixed(owner.publicKey, 32, 'owner public key');
  } catch {
    throw bad('owner.publicKey must be base64url of 32 bytes');
  }
  if (!(refKey instanceof Uint8Array) || refKey.length !== 32) throw bad('refKey must be 32 bytes');
  if (!Number.isInteger(seq) || seq < 1) throw bad('seq must be an integer >= 1');
  if (seq === 1 ? previous !== null : (typeof previous !== 'string' || !HEX64_RE.test(previous))) throw bad('previous must be null iff seq is 1, otherwise the previous capsule_id');
  if (!Number.isInteger(chunkSize) || chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) throw bad(`chunkSize must be an integer in [${MIN_CHUNK_SIZE}, ${MAX_CHUNK_SIZE}]`);
  if (!policy || !Array.isArray(policy.allow)) throw bad('policy.allow (an array of globs) is required: the default is deny');
  if (rng !== undefined && typeof rng !== 'function') throw bad('rng must be a function');
  if (!Array.isArray(recipients) || recipients.length < 1) throw bad('at least one recipient is required');
  if (!Array.isArray(growth) || !Array.isArray(probes)) throw bad('growth and probes must be arrays');

  const agentRecord = { slug: agent?.slug, name: agent?.name, born: agent?.born, lineage: agent?.lineage ?? [] };
  validateAgent(agentRecord);
  const policyRecord = { allow: [...policy.allow], deny: [...(policy.deny ?? [])] };
  validatePolicy(policyRecord);
  growth.forEach(validateGrowthEntry);
  const created = formatCreated(now);
  const normalized = recipients.map((r, i) => normalizeCreateRecipient(r, i));
  if (new Set(normalized.map((r) => r.kid)).size !== normalized.length) throw bad('recipient kids must be unique');
  if (typeof requireRecovery !== 'boolean') throw bad('requireRecovery must be true or false');
  if (requireRecovery && !normalized.some((r) => r.type === 'raw' && r.kid.startsWith('recovery'))) {
    throw new CapsuleError('bad-recipient', 'a capsule made here needs a recovery key: a raw 32-byte recipient whose kid starts with "recovery"');
  }

  const nPass = normalized.filter((r) => r.type === 'passphrase').length;
  const progress = makeProgress(onProgress, [['scan', 0.2], ['wrap', nPass ? 0.3 : 0], ['seal', 0.45], ['finish', 0.05]]);
  const yielder = createYielder();

  progress('scan')(0);
  const plan = await planSource({
    entries, policy: policyRecord, onSecret, maxFileBytes, yielder,
    onFile: (done, total) => progress('scan')(done / Math.max(1, total)),
  });
  progress('scan')(1);
  if (plan.findings.length > 0 && onSecret === 'fail') {
    const byPath = new Map();
    for (const f of plan.findings) {
      if (!byPath.has(f.path)) byPath.set(f.path, []);
      byPath.get(f.path).push(`${f.rule}@${f.line}`);
    }
    const lines = [...byPath].map(([p, rs]) => `${p}: ${rs.join(', ')}`);
    throw new CapsuleError('secrets-found', `refusing to create a capsule: ${byPath.size} file(s) look like they contain secrets (rule@line, never the text):\n  ${lines.join('\n  ')}`, { findings: plan.findings });
  }
  if (plan.files.length === 0) {
    throw new CapsuleError('nothing-to-capsule', `no file qualified for the capsule (policy allowed nothing, or everything was blocked: ${plan.blocked.length} entries)`, { blocked: plan.blocked });
  }

  const groups = orderIntoGroups(plan.files);
  const warnings = [];
  if (!groups.some((g) => g.kind === 'core')) warnings.push('no-core-files');

  for (const p of probes) validateProbe(p);
  const probePaths = new Set(plan.files.map((f) => f.path));
  for (const p of probes) if (!probePaths.has(p.path)) throw bad(`probe "${p.id}" refers to a path that is not in the capsule`);

  const sealed = await sealCapsule({
    owner, refKey, agent: agentRecord, seq, previous, created, chunkSize, groups,
    growth: growth.map((g) => JSON.parse(fromUtf8(canonicalize(g)))), probes, blocked: plan.blocked, policy: policyRecord,
    recipients: normalized, rng, yielder,
    onWrapProgress: progress('wrap'),
    onChunk: (done, total) => progress('seal')(done / Math.max(1, total)),
  });
  progress('seal')(1);
  progress('finish')(1);

  const report = {
    included: groups.flatMap((g) => g.files.map((f) => ({ path: f.path, bytes: f.bytes, group: g.name }))),
    blocked: plan.blocked.map(({ path, reason, action }) => ({ path, reason, action })),
    chunks: sealed.chunks,
    warnings,
  };
  return { capsuleId: sealed.capsuleId, files: sealed.files, header: sealed.header, report };
}
