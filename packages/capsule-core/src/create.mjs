// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// createCapsule (spec §7): plan → scan → seal. Keys and plaintext never reach a log, a report or an error message.
// The owner key chooses the format: an Ed25519 KeyObject → ohana-capsule/0.1; a HybridSigningKey → ohana-capsule/0.2 (post-quantum ready).
// LAW L26 (post-quantum ready, honestly): a hybrid owner never writes a classical-only private wrap — an `x25519` recipient beside a
// HybridSigningKey is refused (`bad-recipient`); the hybrid wrap type needs the 0.2 header a hybrid owner produces (`bad-options` otherwise).
// Symmetric wraps (passphrase, raw) are not weakened by a quantum computer (Grover halves 256 to 128 bits) and stay allowed in both.
import { KeyObject } from 'node:crypto';
import { CapsuleError } from './errors.mjs';
import { asBuffer } from './bytes.mjs';
import { canonicalize } from './canonical.mjs';
import { planSource, orderIntoGroups, DEFAULT_MAX_FILE_BYTES } from './plan.mjs';
import { sealCapsule } from './seal.mjs';
import { normalizeCreateRecipient, HYBRID_WRAP_TYPE } from './wrap.mjs';
import { HybridSigningKey } from './keys.mjs';
import { validateAgent, validateGrowthEntry, validateProbe, validatePolicy } from './manifest.mjs';
import { DEFAULT_CHUNK_SIZE, MIN_CHUNK_SIZE, MAX_CHUNK_SIZE, formatCreated } from './header.mjs';
import { HEX64_RE } from './bytes.mjs';

const bad = (m) => new CapsuleError('bad-options', m);

/**
 * @param {object} o
 * @param {string} o.srcDir           agent state directory (never modified)
 * @param {string} o.outDir           parent directory; the capsule is written to <outDir>/<capsule_id>/
 * @param {{slug:string,name:string,born:string,lineage:string[]}} o.agent
 * @param {{allow:string[],deny?:string[]}} o.policy   default deny: only `allow` globs enter the capsule
 * @param {'fail'|'exclude'} [o.onSecret='fail']
 * @param {object[]} o.recipients     [{type:'passphrase',kid,passphrase}|{type:'x25519',kid,publicKey}|{type:'raw',kid,key}|{type:'hybrid-x25519-mlkem768',kid,x25519_pub,mlkem768_pub}] (≥ 1)
 * @param {KeyObject|HybridSigningKey} o.ownerSecretKey Ed25519 private key (0.1) or the hybrid owner bundle (0.2)
 * @param {Buffer} o.refKey           32-byte secret that only the owner holds (agent_ref)
 * @param {number} [o.seq=1] @param {string|null} [o.previous=null]
 * @param {object[]} [o.growth] @param {object[]} [o.probes]
 * @param {Date|string|number|(()=>any)} [o.now] @param {number} [o.chunkSize] @param {(n:number)=>Buffer} [o.rng] test-vector mode only
 */
export async function createCapsule(o) {
  if (!o || typeof o !== 'object') throw bad('createCapsule needs an options object');
  const {
    srcDir, outDir, agent, policy, onSecret = 'fail', recipients, ownerSecretKey, refKey,
    seq = 1, previous = null, growth = [], probes = [], now, chunkSize = DEFAULT_CHUNK_SIZE, rng,
  } = o;
  if (typeof srcDir !== 'string' || typeof outDir !== 'string') throw bad('srcDir and outDir are required');
  const pq = ownerSecretKey instanceof HybridSigningKey;
  if (!pq && !((ownerSecretKey instanceof KeyObject) && ownerSecretKey.type === 'private' && ownerSecretKey.asymmetricKeyType === 'ed25519')) throw bad('ownerSecretKey must be an Ed25519 private KeyObject or a HybridSigningKey');
  const refKeyBuf = asBuffer(refKey, 'refKey');
  if (refKeyBuf.length !== 32) throw bad('refKey must be 32 bytes');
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
  // law L26 (i): a post-quantum owner's private wraps are hybrid — never x25519 alone; and a hybrid wrap needs the 0.2 header
  if (pq) {
    const classical = normalized.filter((r) => r.type === 'x25519');
    if (classical.length) throw new CapsuleError('bad-recipient', `a post-quantum owner wraps for ${HYBRID_WRAP_TYPE} recipients, never x25519 alone (law L26): ${classical.map((r) => r.kid).join(', ')}`);
  } else if (normalized.some((r) => r.type === HYBRID_WRAP_TYPE)) {
    throw bad(`a ${HYBRID_WRAP_TYPE} recipient needs a hybrid owner key (ohana-capsule/0.2): generateOwnerKeys({ pq: true })`);
  }

  const plan = await planSource({ srcDir, policy: policyRecord, onSecret, maxFileBytes: DEFAULT_MAX_FILE_BYTES, excludeDirs: [outDir] });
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
    outDir, ownerSecretKey, refKey: refKeyBuf, agent: agentRecord, seq, previous, created, chunkSize, groups,
    growth: growth.map((g) => JSON.parse(canonicalize(g).toString('utf8'))), probes, blocked: plan.blocked, policy: policyRecord,
    recipients: normalized, rng,
  });

  const report = {
    included: groups.flatMap((g) => g.files.map((f) => ({ path: f.path, bytes: f.bytes, group: g.name }))),
    blocked: plan.blocked.map(({ path, reason, action }) => ({ path, reason, action })),
    chunks: sealed.chunks,
    warnings,
  };
  return { capsuleId: sealed.capsuleId, dir: sealed.dir, header: sealed.header, report };
}
