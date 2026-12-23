// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Reserve (ohana-reserve/0.1): the owner-side state machine that decides when an agent is awake, asleep or on its way,
// and produces signed evidence for every change. It does not think and never needs a model; it runs as a plain process.
//
// Invariants this file exists to keep:
//  · nothing is reclaimed unless the owner approved it, ≥ min_copies copies verified, and the clean-host drill passed (L5)
//  · `active` only after every probe passed; `last_restore_verified_at` only from a passing drill (L6)
//  · a registry write is atomic; every state change that has a receipt commits the signed receipt INSIDE the same registry
//    write (`pending_receipt`), so a crash at any point leaves a registry that recovery can finish — never one that lies
//  · visitor text never reaches a receipt, a log line, a path or a command (L11)
import { mkdir, readFile, readdir, realpath, rmdir, stat, unlink } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { Registry, readRegistrySync } from './registry.mjs';
import { acquireLock, lockHeld, pidAlive } from './lock.mjs';
import { TEMP_RE, appendLine, mkTemp } from './fsutil.mjs';
import { BEACON_WORD, assertTransition, canTransition } from './states.mjs';
import { buildPublicView } from './publicview.mjs';
import { RECEIPT_SPEC, buildReceipt, receiptLine, verifyReceiptLines } from './receipts.mjs';
import { DEFAULT_POLICY, WAKES_KEPT, agentCaps, decideWake, normalizePolicy, validateWakeRequest, WAKE_SPEC } from './policy.mjs';
import { addSpend, addTotals, bucketOf, readBuckets, windowTotals } from './spend.mjs';
import { ownerKeysFrom, refKeyFrom, createAgentShredKey, loadAgentShredKey, destroyAgentShredKey, hasAgentShredKey, keySecretStrings } from './keys.mjs';
import { FORGET_COOLING_DAYS, checkCancelShare, checkForgetShares, coolingUntil, normalizeHolders } from './forget.mjs';
import { runProbes, validateProbeSpecs, identityProbe } from './probes.mjs';
import { assertInside, copyTree, dirSize, listGraves, listTree, readFileSafe, removeGrave, removeTree, writeFileSafe } from './sandbox.mjs';
import { allTasks } from './scope.mjs';
import { GROWTH_TYPES, appendLedger, hasEvent, lastEvent, readLedger } from './ledger.mjs';
import { hydratedGroups, groupOfPath, holdsGroup, stageSandbox, RESTORE_REPORT } from './stage.mjs';
import { objectBase, replicate, restoreFromCopies, verifyCopy } from './copies.mjs';
import { runDrill } from './drill.mjs';
import { findSharedPlace, independentVerified } from './places.mjs';
import { DRILL_KINDS, canaryDrill, ciphertextDrill } from './drills.mjs';
import { assertEngine, parseCanonical, realCapsule, HybridRecipientKey, HYBRID_WRAP_TYPE } from './capsule-bridge.mjs';
import { assertStorageAdapter } from './adapters/path.mjs';
import { assertRuntimeAdapter, honestMarker } from './adapters/runtime-common.mjs';
import { ANCHOR_LEDGER_SPEC, ANCHOR_NETWORKS, ANCHOR_RETRIES_PER_TICK, ANCHOR_VERDICTS, CONSENSUS_TS_RE, DEFAULT_ANCHOR_POLICY, PENDING_GRACE_MS, TOPIC_RE as ANCHOR_TOPIC_RE, anchorTimeoutOf, dailyLanded, normalizeAnchorPolicy, owedAnchors, reduceAnchorLedger, shouldAnchorOnCommit, summarizeAnchors } from './anchors.mjs';
import {
  FACE_RE, DOOR_RE, KeyedMutex, PROJECT_RE, ReserveError, SLUG_RE, assertKeys, assertSlug, clone, deepEqual, hexId, isInt, isIsoSecond,
  isPlainObject, isoSecond, makeClock, makeRng, makeScrubber, sha256Hex, sleep, toMs,
} from './util.mjs';

const SANDBOX_GEN = (n) => `g${String(n).padStart(4, '0')}`;
const LINEAGE_RE = /^[A-Za-z0-9_.-]{1,48}$/;
const TEXT_CTRL = /[\u0000-\u001f\u007f-\u009f]/;
const BORN_RE = /^\d{4}-\d{2}-\d{2}$/;
const REMOVABLE_STATES = ['preparing_rest', 'verifying', 'waking'];
const REST_BACKOFF_MIN_S = 300;
const AGENT_KEYS = ['slug', 'name', 'emoji', 'role', 'born', 'srcDir', 'lineage', 'faces', 'doors', 'policy', 'runtime', 'probes', 'behavior_probes', 'capsule_policy', 'state', 'head', 'forgettable', 'holders'];
const REFUSAL = {
  budget_turns: 'I have reached the limit for this conversation, so I will stop here for now.',
  budget_time: 'I have used up the time this conversation is allowed, so I will stop here for now.',
  budget_cost: 'I have used up what this conversation is allowed to cost, so I will stop here for now.',
  runtime_error: 'I could not think that through just now. Please try again in a moment.',
};
// RES-5: the AGENT-wide caps refuse with the same codes (a bell relays them the same way) and an honest sentence — it is not this conversation that is spent, it is everyone's.
const SPEND_FLUSH_MS = 2000;
const REFUSAL_WINDOW = {
  hour: 'I have reached what I can do for everyone this hour, so I will stop here for now. Please come back a little later.',
  day: 'I have reached what I can do for everyone today, so I will stop here for now. Please come back tomorrow.',
};

const rankOf = { core: 0, project: 1, full: 2 };
const ymd = (ms) => isoSecond(ms).slice(0, 10);
const textOk = (s, max) => typeof s === 'string' && s.length <= max && !TEXT_CTRL.test(s);
/** The shape of an anchorer's answer, field by field (PAʻA L4-7): a known network, a topic id, a sequence ≥ 1, a consensus timestamp `<s>.<ns>` or null — an adapter (or a mirror) never puts free text into the entry or the public view. */
const ANCHOR_RESULT_OK = (r) => isPlainObject(r) && ANCHOR_NETWORKS.includes(r.network) && typeof r.topic === 'string' && ANCHOR_TOPIC_RE.test(r.topic) && isInt(r.sequence, 1)
  && (r.consensus_timestamp === null || r.consensus_timestamp === undefined || (typeof r.consensus_timestamp === 'string' && CONSENSUS_TS_RE.test(r.consensus_timestamp)));
const ANCHOR_SDK_OK = (x) => isPlainObject(x) && (x.package === null || (typeof x.package === 'string' && x.package.length <= 64)) && (x.version === null || (typeof x.version === 'string' && x.version.length <= 32)) && typeof x.legacy === 'boolean';
/** An `anchors` adapter is { name, anchor(receipt) → { network, topic, sequence, consensus_timestamp } } (packages/hcs-anchor/src/adapter.mjs); `network`/`topic` on the adapter are optional and shown while pending. */
function assertAnchorsAdapter(a) {
  if (!a || typeof a !== 'object' || typeof a.name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(a.name) || typeof a.anchor !== 'function') throw new ReserveError('bad_config', 'the anchors adapter is { name, anchor(receipt) → { network, topic, sequence, consensus_timestamp } }');
  return a;
}

export class Reserve {
  #dir; #paths; #keys; #refKey; #runtimes; #storage; #capsule; #now; #rng; #hooks; #tmpDir; #scrub; #secrets; #reg;
  #readyP = null;
  #wakes = new Map();
  /** Owner wake requests are minted HERE, in this process (makeWakeRequest with from.kind "owner"). A request that arrived as data — parsed JSON, a copy, a signed message — is never an owner request (RES-3). */
  #ownerReqs = new WeakSet();
  /** Request ids this process has accepted (or is accepting right now): an id is good once (RES-11), also while its wake is still in flight. */
  #claimed = new Set();
  #handles = new Map();
  #activity = new Map();
  #inflight = new Map();
  #usage = new Map();
  #grants = new Map();
  /** Spend not yet written to the registry (RES-5), per agent, one { t: bucket, turns, ms, cost } per 5-minute bucket: always counted against the agent-wide caps. */
  #unspent = new Map();
  #spendFlushing = new Map();
  /** Asks that passed the agent-wide check and have not yet been counted in `#unspent`: each holds one turn, so concurrent asks cannot all squeeze under the cap together. */
  #admitted = new Map();
  #spendFlushedAt = new Map();
  #spendTimers = new Map();
  #capLogged = new Map();
  #ledgerMutex = new KeyedMutex();
  #closed = false;
  /** Optional `anchors` adapter (packages/hcs-anchor): after every receipt commit its hash is handed over; the outcome is recorded, never a gate. */
  #anchors = null;
  /** per-agent SHRED keys loaded from the vault (memory in thirds v0.2: a forgettable agent's capsules are wrapped for this one key); dropped when the agent is forgotten */
  #shredKeys = new Map();

  constructor({ dir, ownerKeys, refKey, runtimes, storage, clock, rng, capsule, tmpDir, sandboxRoot, hooks, anchors }) {
    if (typeof dir !== 'string' || !dir.startsWith('/')) throw new ReserveError('bad_config', 'createReserve needs an absolute dir');
    this.#dir = dir;
    const root = join(dir, 'sanctuary');
    this.#paths = {
      root, reserve: join(root, 'reserve'), registry: join(root, 'reserve', 'registry.json'), registryLock: join(root, 'reserve', 'registry.lock'),
      receipts: join(root, 'reserve', 'receipts'), anchors: join(root, 'reserve', 'anchors'), log: join(root, 'reserve', 'log', 'reserve.log.jsonl'), locks: join(root, 'reserve', 'locks'),
      staging: join(root, 'reserve', 'staging'), tmp: join(root, 'reserve', 'tmp'), sandboxes: sandboxRoot ?? join(root, 'sandboxes'),
    };
    this.#keys = ownerKeysFrom(ownerKeys);
    this.#refKey = refKeyFrom(refKey);
    if (!this.#refKey && this.#keys.canDecrypt !== false) throw new ReserveError('bad_config', 'createReserve needs the refKey (only a sign-only Reserve may go without it)');
    this.#capsule = assertEngine(capsule ?? realCapsule);
    this.#now = makeClock(clock);
    this.#rng = makeRng(rng);
    this.#hooks = hooks ?? null;
    this.#tmpDir = tmpDir ?? this.#paths.tmp; // decrypted drill/additive restores live under the Reserve's own private folder by default (RES-9), not in the shared system temp
    if (!Array.isArray(storage) || storage.length === 0) throw new ReserveError('bad_config', 'createReserve needs at least one storage adapter');
    this.#storage = storage.map(assertStorageAdapter);
    if (new Set(this.#storage.map((a) => JSON.stringify(a.describe()))).size !== this.#storage.length) throw new ReserveError('bad_config', 'two storage adapters describe the same place; every copy must be somewhere different');
    if (!isPlainObject(runtimes) || Object.keys(runtimes).length === 0) throw new ReserveError('bad_config', 'createReserve needs at least one runtime adapter');
    this.#runtimes = new Map();
    for (const [name, rt] of Object.entries(runtimes)) {
      if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)) throw new ReserveError('bad_config', `runtime name "${name}" is not valid`);
      assertRuntimeAdapter(rt);
      if (rt.sandboxRoot && rt.sandboxRoot !== this.#paths.sandboxes) throw new ReserveError('bad_config', `runtime "${name}" uses a different sandboxRoot than the Reserve`);
      this.#runtimes.set(name, rt);
    }
    this.#anchors = anchors === undefined || anchors === null ? null : assertAnchorsAdapter(anchors);
    this.#secrets = [...this.#keys.secretStrings(), ...(this.#refKey ? [this.#refKey.toString('hex'), this.#refKey.toString('base64url')] : [])];
    this.#scrub = makeScrubber(this.#secrets);
    this.#reg = new Registry({ path: this.#paths.registry, lockPath: this.#paths.registryLock, hooks: this.#hooks });
  }
  /** the scrubber's list grows when a per-agent shred key is loaded (PAʻA TRI-11): every form of it joins the owner keys' forms; the scrubber is rebuilt, never bypassed */
  #addSecrets(strings) { this.#secrets.push(...strings.filter((s) => !this.#secrets.includes(s))); this.#scrub = makeScrubber(this.#secrets); }

  // ═══════════════════════════════════════════════ plumbing ═══════════════════════════════════════════════
  get ownerPublicKey() { return this.#keys.publicKey; }
  get paths() { return { ...this.#paths }; }
  get sandboxRoot() { return this.#paths.sandboxes; }

  async #hook(name, info) { if (this.#hooks?.at) await this.#hooks.at(name, info); }

  async #log(event, data = {}) {
    try {
      const line = this.#scrub(JSON.stringify({ ts: isoSecond(this.#now()), event, ...data }));
      await appendLine(this.#paths.log, line);
    } catch { /* logging must never break an operation */ }
  }

  async #ready() {
    if (this.#closed) throw new ReserveError('closed', 'this Reserve has been closed');
    if (!this.#readyP) {
      this.#readyP = (async () => {
        for (const d of [this.#paths.reserve, this.#paths.receipts, this.#paths.anchors, this.#paths.locks, this.#paths.staging, this.#paths.tmp, this.#paths.sandboxes]) await mkdir(d, { recursive: true, mode: 0o700 });
        // RES-4 (law L5): "two copies" must be two PLACES. Two adapters on one directory (a symlink, a bind mount), one root inside another, or a root that overlaps the sandboxes
        // are one failure domain — a reclaim would delete the only plaintext while the receipt counts a second copy that is the same bytes.
        const clash = await findSharedPlace(this.#storage, [{ label: 'the sandbox root', path: await realpath(this.#paths.sandboxes) }]);
        if (clash) throw new ReserveError('bad_config', `storage "${clash.a}" and ${clash.why === 'overlaps_sandboxes' ? clash.b : `"${clash.b}"`} are not separate places (${clash.why === 'overlaps_sandboxes' ? 'a copy inside the sandboxes dies with a reclaim' : 'the same directory, or one inside the other'}); every copy must live somewhere of its own`);
        await this.#reg.open(this.#keys.publicKey);
        await this.recover();
      })().catch((e) => { this.#readyP = null; throw e; });
    }
    return this.#readyP;
  }

  async #run(fn) {
    try { return await fn(); } catch (e) {
      if (e instanceof Error) {
        const clean = this.#scrub(e.message);
        if (clean !== e.message) e.message = clean;
      }
      throw e;
    }
  }

  #entry(slug) {
    assertSlug(slug);
    const data = this.#reg.readSync();
    const e = data?.agents[slug];
    if (!e) throw new ReserveError('unknown_agent', `no agent "${slug}" in this Reserve`);
    return clone(e);
  }

  #runtime(name) {
    const rt = this.#runtimes.get(name);
    if (!rt) throw new ReserveError('unknown_runtime', `no runtime adapter named "${name}"`);
    return rt;
  }

  // every path built from a slug validates the slug FIRST (RES-10: a lock file creates its parent directories, so `../` in a slug used to make folders outside the Reserve)
  #agentRoot(slug) { return join(this.#paths.sandboxes, assertSlug(slug)); }
  #sandboxDir(slug, gen) { return join(this.#agentRoot(slug), SANDBOX_GEN(gen)); }
  #lockPath(slug) { return join(this.#paths.locks, `${assertSlug(slug)}.lock`); }
  /** the tick's anchor duty holds THIS lock, never the agent's: a wake or a rest is never behind a network wait (PAʻA L4-2); two ticks still never anchor the same record twice */
  #anchorLockPath(slug) { return join(this.#paths.locks, `${assertSlug(slug)}.anchor.lock`); }
  #receiptsPath(slug) { return join(this.#paths.receipts, `${assertSlug(slug)}.jsonl`); }
  #anchorLedgerPath(slug) { return join(this.#paths.anchors, `${assertSlug(slug)}.jsonl`); }
  #openers() { return this.#keys.openers(); }
  /**
   * PQ-2 (PAʻA): while an upgraded owner still holds pre-upgrade (0.1) capsules, receipts or consents, the Reserve anchors by its BUNDLE and the engine
   * reports them `legacy`; `reserve keys-upgrade --done` (setAcceptLegacy(false), stored in the registry) closes that door — from then on the anchor is the
   * owner_id string alone, which by its shape vouches for NO classical artifact anywhere (header drills, receipt chains, consent gates).
   */
  #acceptLegacy() { const d = this.#reg.readSync(); return d?.accept_legacy !== false; }
  /** The trust anchor every engine call carries (law L22): the hybrid public bundle of a post-quantum owner while legacy is accepted (so a 0.1 capsule sealed before the upgrade still verifies, spec 0.2 §9), else the owner identity (owner_id, or the Ed25519 key of a classical set). */
  #trustedOwnerPub() { return (this.#acceptLegacy() ? this.#keys.anchor : null) ?? this.#keys.publicKey; }
  /** the recipients a NEW capsule of this agent is wrapped for: a forgettable agent's ONE shred key (so destroying that key forgets every capsule) — hybrid X25519 + ML-KEM-768 under a hybrid owner (law L26 i: never x25519 alone), else the owner's bundle */
  #recipientsFor(entry) {
    if (!entry.shred_key) return this.#keys.createRecipients();
    if (entry.shred_key.mlkem768_pub) return [{ type: HYBRID_WRAP_TYPE, kid: entry.shred_key.kid, x25519_pub: entry.shred_key.publicKey, mlkem768_pub: entry.shred_key.mlkem768_pub }];
    return [{ type: 'x25519', kid: entry.shred_key.kid, publicKey: entry.shred_key.publicKey }];
  }
  /**
   * the credentials that open this agent's capsules: the shred key from the vault (loaded once per process, but the FILE is the truth — every call stats it first, so a key
   * destroyed or lost since is `no_shred_key`, never a cached ghost that outlives its file: PAʻA TRI-3/TRI-4), else the owner's openers
   */
  async #openersFor(entry) {
    if (!entry.shred_key) return this.#keys.openers();
    if (!(await hasAgentShredKey(this.#dir, entry.slug))) { this.#shredKeys.delete(entry.slug); throw new ReserveError('no_shred_key', 'this agent\'s shred key is gone: its capsules cannot be opened by anyone (forgotten, or never made)'); }
    let k = this.#shredKeys.get(entry.slug);
    if (!k) { k = await loadAgentShredKey(this.#dir, entry.slug); this.#shredKeys.set(entry.slug, k); this.#addSecrets(keySecretStrings(k)); }
    return [{ type: k instanceof HybridRecipientKey ? HYBRID_WRAP_TYPE : 'x25519', secretKey: k }];
  }
  /** the three key-holders of an agent (spec/thirds-0.1.md §2): the steward is always the owner key the Reserve trusts; agent and witness are registered with the agent */
  #holdersOf(entry) { return entry.holders ? { steward: this.#keys.publicKey, agent: entry.holders.agent, witness: entry.holders.witness } : null; }
  #agentRefFor(slug) {
    if (!this.#refKey) throw new ReserveError('no_decryption_key', 'this Reserve was opened sign-only: it has no agent_ref key');
    return this.#capsule.refKeyFor(slug, this.#refKey);
  }

  /** Operations that decrypt (rest, wake, restore drills, adopt, failover, reclaim) need the owner's decryption credential. */
  #needDecrypt(what) {
    if (this.#keys.canDecrypt === false) throw new ReserveError('no_decryption_key', `${what} needs the owner's key; this Reserve was opened sign-only (ciphertext and canary drills still work)`);
  }
  #identity(e) { return { slug: e.slug, name: e.name, emoji: e.emoji, role: e.role }; }

  async #lock(slug, waitMs = 30000) {
    return acquireLock(this.#lockPath(slug), { waitMs, staleMs: 300000, host: hostname() });
  }

  async #anchorLock(slug) {
    return acquireLock(this.#anchorLockPath(slug), { waitMs: 0, staleMs: 3_600_000, host: hostname() });
  }

  /** One anchorer call under the policy's deadline: a hung SDK or mirror becomes a coded failure (`code`), the late promise is let go quietly — never an unhandled rejection, never a rest() that hangs. */
  #withDeadline(promise, ms, code) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new ReserveError(code, `the anchorer did not answer within ${ms} ms`)), ms);
      if (typeof timer.unref === 'function') timer.unref();
      Promise.resolve(promise).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
    });
  }
  #anchorSdkLogged = false;

  async #transition(slug, to, mutate) {
    let illegal = null;
    try {
      await this.#reg.updateAgent(slug, (e) => {
        if (!canTransition(e.state, to)) { illegal = { slug, from: e.state, to }; assertTransition(e.state, to); }
        e.state = to;
        e.state_since = isoSecond(this.#now());
        if (mutate) mutate(e);
      });
    } catch (err) {
      if (illegal) await this.#log('illegal_transition', illegal);
      throw err;
    }
  }

  /** Atomic commit: apply `mutate`, sign the receipt and store it as `pending_receipt` in ONE registry write; then append it to the
   *  receipts file and clear the pending marker. Recovery finishes the last two steps after a crash. */
  async #commit(slug, mutate, fieldsOrFn, { nowMs } = {}) {
    let receipt = null;
    await this.#reg.updateAgent(slug, (e) => {
      const seq = (e.receipt_head?.seq ?? 0) + 1;
      const prev = e.receipt_head?.id ?? null;
      mutate(e);
      const fields = typeof fieldsOrFn === 'function' ? fieldsOrFn(e) : fieldsOrFn;
      receipt = buildReceipt({ ...fields, agent_ref: e.agent_ref, seq, prev, ts: isoSecond(nowMs ?? this.#now()) }, this.#keys.signer());
      e.pending_receipt = receipt;
    });
    await this.#hook('commit:registered', { type: receipt.type });
    await this.#finishReceipt(slug, receipt);
    await this.#anchor(slug, receipt);
    return receipt;
  }

  // ═══════════════════════════════════════════════ anchors — the Reserve witnesses its own receipts (lane hiero, 23 Dec 2026) ═══════════════════════════════════════════════
  /** The stored policy (registry `anchor`), or the default — `every: 'receipt'`, enabled — which is exactly the event-week behaviour when an anchorer is wired and nothing is stored. */
  #anchorPolicy() { const d = this.#reg.readSync(); return d?.anchor ? { ...d.anchor } : { ...DEFAULT_ANCHOR_POLICY, network: this.#anchors?.network ?? null, topic: this.#anchors?.topic ?? null }; }
  get anchorPolicy() { return this.#anchorPolicy(); }
  /** Is an anchorer wired (injected at createReserve)? Its name/network/topic, never its operator. */
  get anchorer() { return this.#anchors ? { name: this.#anchors.name, network: this.#anchors.network ?? null, topic: this.#anchors.topic ?? null, can_verify: typeof this.#anchors.verify === 'function' } : null; }

  /**
   * Set the anchoring policy — `{ enabled, network, topic, every: 'receipt' | 'rest' | 'daily' }` (partial, merged over the current one; anchors.mjs). Stored in the registry;
   * the OPERATOR is never stored — it is injected. With an anchorer wired, the policy's network/topic must be its own (`bad_config`), so a mismatch is caught at the owner's
   * hand and never at the next receipt. Changing the policy issues no receipt and touches no chain.
   */
  async setAnchorPolicy(patch) {
    await this.#ready();
    const next = normalizeAnchorPolicy(patch, this.#anchorPolicy());
    if (this.#anchors && next.enabled) {
      if (next.network !== null && typeof this.#anchors.network === 'string' && next.network !== this.#anchors.network) throw new ReserveError('bad_config', `the policy says network ${next.network}; the wired anchorer writes on ${this.#anchors.network}`);
      if (next.topic !== null && typeof this.#anchors.topic === 'string' && next.topic !== this.#anchors.topic) throw new ReserveError('bad_config', `the policy says topic ${next.topic}; the wired anchorer writes into ${this.#anchors.topic}`);
    }
    await this.#reg.update((d) => { d.anchor = next; });
    await this.#log('anchor_policy', { ...next });
    return next;
  }

  /** The anchor ledger of one agent, reduced: one current record per receipt ever handed to the anchorer, plus the summary. Private (the public view shows the head's state only). */
  async anchorStatus(slug) {
    await this.#ready();
    this.#entry(slug);
    const records = await this.#readAnchorLedger(slug);
    return { spec: ANCHOR_LEDGER_SPEC, policy: this.#anchorPolicy(), anchorer: this.anchorer, summary: summarizeAnchors(records), records };
  }

  async #readAnchorLedger(slug) {
    let raw = '';
    try { raw = await readFile(this.#anchorLedgerPath(slug), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const lines = [];
    for (const l of raw.split('\n')) { if (!l.trim()) continue; try { lines.push(JSON.parse(l)); } catch { /* a torn last line after a crash: the next line supersedes it */ } }
    return reduceAnchorLedger(lines);
  }

  /** one ledger line, beside the chain — the receipts file is never touched by anything in the anchor path */
  async #anchorLine(slug, receipt, state, fields) {
    const line = { ts: isoSecond(this.#now()), receipt_seq: receipt.seq, receipt_id: receipt.id, type: receipt.type, state, ...fields };
    await appendLine(this.#anchorLedgerPath(slug), this.#scrub(JSON.stringify(line)));
    return line;
  }

  /** the entry's `anchor` (public view: anchor + anchor_ref) mirrors the HEAD receipt's record only; an older receipt's retry never rewrites what the head says */
  async #setEntryAnchor(slug, receipt, value) {
    try { await this.#reg.updateAgent(slug, (e) => { if (e.receipt_head && e.receipt_head.id === receipt.id) e.anchor = value; }); } catch { /* the registry refused; the ledger and the log still say so */ }
  }

  /**
   * Anchoring is evidence, not a gate: once a receipt is committed its hash goes to the `anchors` adapter (a Hedera Consensus Service topic, packages/hcs-anchor); every attempt is a
   * line in the agent's anchor ledger (sanctuary/reserve/anchors/<slug>.jsonl — BESIDE the chain: a receipt's bytes and hash never change) and the head's outcome is mirrored in the
   * entry — `anchor: { state: pending | anchored | failed, network, topic, sequence, consensus_timestamp, receipt_seq, receipt_id }` (public view: `anchor`, `anchor_ref`).
   * NOTHING in here may throw into the operation that produced the receipt: a mirror down, a missing key file, a refused network — the receipt stands and the failure is written down.
   * Only an error CODE is ever recorded (never a message: an adapter's error text could carry what it was given). `by` says who asked: 'commit' or 'tick' (a retry).
   * The policy decides at commit (`every`); the tick retries what is owed. Enabled with no anchorer wired → `failed · no_anchorer` (honest), retried by the tick once one is.
   */
  async #anchor(slug, receipt, { by = 'commit' } = {}) {
    const policy = this.#anchorPolicy();
    if (by === 'commit') {
      if (!this.#anchors && !(this.#reg.readSync()?.anchor?.enabled === true)) return; // nothing wired, nothing asked: the baseline (anchor none)
      const decision = shouldAnchorOnCommit({ policy, receipt, records: await this.#readAnchorLedger(slug), nowMs: this.#now() });
      if (!decision.anchor) return;
    }
    const ref = { receipt_seq: receipt.seq, receipt_id: receipt.id, network: policy.network ?? (typeof this.#anchors?.network === 'string' ? this.#anchors.network : null), topic: policy.topic ?? (typeof this.#anchors?.topic === 'string' ? this.#anchors.topic : null) };
    try {
      await this.#anchorLine(slug, receipt, 'pending', { network: ref.network, topic: ref.topic, by });
      await this.#setEntryAnchor(slug, receipt, { state: 'pending', ...ref, sequence: null, consensus_timestamp: null });
      if (!this.#anchors) throw new ReserveError('no_anchorer', 'the policy asks for anchors and no anchorer is wired');
      if (policy.network !== null && typeof this.#anchors.network === 'string' && policy.network !== this.#anchors.network) throw new ReserveError('anchor_network_mismatch', 'the policy and the anchorer name different networks');
      if (policy.topic !== null && typeof this.#anchors.topic === 'string' && policy.topic !== this.#anchors.topic) throw new ReserveError('anchor_topic_mismatch', 'the policy and the anchorer name different topics');
      const r = await this.#withDeadline(this.#anchors.anchor(receipt), anchorTimeoutOf(policy), 'anchor_timeout');
      if (!ANCHOR_RESULT_OK(r)) throw new ReserveError('bad_anchor', 'the anchors adapter returned a malformed result');
      if (!this.#anchorSdkLogged && r.sdk !== undefined) { this.#anchorSdkLogged = true; if (ANCHOR_SDK_OK(r.sdk)) await this.#log('anchor_sdk', { package: r.sdk.package, version: r.sdk.version, legacy: r.sdk.legacy }); } // which package answered, said once (PAʻA L4-9)
      await this.#anchorLine(slug, receipt, 'anchored', { network: r.network, topic: r.topic, sequence: r.sequence, consensus_timestamp: r.consensus_timestamp ?? null, verdict: null, by });
      await this.#setEntryAnchor(slug, receipt, { state: 'anchored', ...ref, network: r.network, topic: r.topic, sequence: r.sequence, consensus_timestamp: r.consensus_timestamp ?? null });
      await this.#log('anchored', { slug, seq: receipt.seq, network: r.network, topic: r.topic, sequence: r.sequence, by });
      return true;
    } catch (err) {
      /* anchoring is evidence, not a gate: the receipt stands, the failure is recorded */
      const code = typeof err?.code === 'string' && err.code ? err.code.slice(0, 64) : 'anchor_error';
      const terminal = err?.terminal === true; // the envelope refused the receipt's shape: the same bytes fail tomorrow — terminal, never retried (PAʻA L4-1)
      try { await this.#anchorLine(slug, receipt, 'failed', { network: ref.network, topic: ref.topic, error: code, ...(terminal ? { terminal: true } : {}), by }); } catch { /* the ledger refused as well; the log line below still says so */ }
      await this.#setEntryAnchor(slug, receipt, { state: 'failed', ...ref, sequence: null, consensus_timestamp: null, error: code, ...(terminal ? { terminal: true } : {}) });
      await this.#log('anchor_failed', { slug, seq: receipt.seq, error: code, terminal, by });
      return false;
    }
  }

  /**
   * Keyless read-back of one anchored receipt through the anchorer's `verify` (a bounded read of the public mirror; no operator, no spend): the verdict is written to the ledger;
   * ANCHORED also carries the network's sequence and consensus timestamp (and fills them into the entry when the head's were still null). Never throws.
   * → 'ANCHORED' | 'AMBIGUOUS' | 'NOT_FOUND' | 'NOT_FOUND_IN_WINDOW' | 'MIRRORS_DISAGREE' | null (no verify on the anchorer, or an honest failure — logged, not a verdict)
   */
  async #verifyAnchor(slug, receipt, record) {
    if (!this.#anchors || typeof this.#anchors.verify !== 'function') return null;
    try {
      const v = await this.#withDeadline(this.#anchors.verify(receipt), anchorTimeoutOf(this.#anchorPolicy()), 'anchor_timeout');
      const verdict = typeof v?.verdict === 'string' && ANCHOR_VERDICTS.includes(v.verdict) ? v.verdict : null;
      if (verdict === null) throw new ReserveError('bad_verdict', 'the anchorer returned no verdict it is allowed to');
      const seq = isInt(v.sequence, 1) ? v.sequence : record?.sequence ?? null;
      const ts = typeof v.consensus_timestamp === 'string' && CONSENSUS_TS_RE.test(v.consensus_timestamp) ? v.consensus_timestamp : record?.consensus_timestamp ?? null;
      if (verdict === 'ANCHORED') {
        await this.#anchorLine(slug, receipt, 'anchored', { network: v.network ?? record?.network ?? null, topic: v.topic ?? record?.topic ?? null, sequence: seq, consensus_timestamp: ts, verdict, by: 'tick' });
        await this.#setEntryAnchor(slug, receipt, { state: 'anchored', receipt_seq: receipt.seq, receipt_id: receipt.id, network: v.network ?? record?.network ?? null, topic: v.topic ?? record?.topic ?? null, sequence: seq, consensus_timestamp: ts });
      } else if (record?.state === 'anchored') {
        await this.#anchorLine(slug, receipt, 'anchored', { network: record.network, topic: record.topic, sequence: record.sequence, consensus_timestamp: record.consensus_timestamp, verdict, by: 'tick' }); // the submit said yes, the mirror does not (yet): recorded as what it is
      }
      await this.#log('anchor_verified', { slug, seq: receipt.seq, verdict });
      return verdict;
    } catch (err) {
      await this.#log('anchor_verify_failed', { slug, seq: receipt.seq, error: typeof err?.code === 'string' && err.code ? err.code.slice(0, 64) : 'verify_error' });
      return null;
    }
  }

  /**
   * The tick's anchor duty for one agent — under the agent's ANCHOR lock only (never its operation lock: a wake is never behind a network wait), bounded and fair
   * (anchors.mjs owedAnchors: failed → crash-left pending → unverified; least-tried first; terminal failures skipped; at most ANCHOR_RETRIES_PER_TICK):
   *   failed      → resubmit (by: 'tick')
   *   pending     → a crash leftover: keyless verify FIRST (the bytes may have landed); ANCHORED settles it without a second submit; an exact NOT_FOUND on a pending older than
   *                 PENDING_GRACE_MS → resubmit; anything else (mirror lag, a bounded window, AMBIGUOUS, a verify that failed, too young) → it stays pending, said in the log — never a duplicate line
   *   anchored, no verdict yet → keyless verify (the mirror's word beside the submit's); NOT_FOUND / NOT_FOUND_IN_WINDOW → re-read when due (anchors.mjs reReadDue: three at once, then a doubling backoff up to a day)
   * A ledger line for a receipt the chain does not hold is said (anchor_orphan) and takes no slot. Then, under `every: 'daily'`, the head is anchored when nothing landed today.
   * No receipt is ever issued here; the receipts file is never opened for writing.
   */
  async #retryAnchors(slug, entry) {
    const policy = this.#anchorPolicy();
    if (!policy.enabled) return;
    const records = await this.#readAnchorLedger(slug);
    if (!records.length && !this.#anchors) return;
    const canVerify = Boolean(this.#anchors && typeof this.#anchors.verify === 'function');
    const dailyOwed = policy.every === 'daily' && this.#anchors && entry.receipt_head && !records.some((r) => r.receipt_id === entry.receipt_head.id && r.state === 'anchored') && !dailyLanded(records, this.#now());
    const owedAll = owedAnchors(records, { verifyAnchored: canVerify, nowMs: this.#now() });
    if (!owedAll.length && !dailyOwed) return;
    const { receipts } = await this.#readReceiptLines(slug);
    const byId = new Map(receipts.map((r) => [r.id, r]));
    const owed = [];
    for (const rec of owedAll) {
      if (byId.has(rec.receipt_id)) { if (owed.length < ANCHOR_RETRIES_PER_TICK) owed.push(rec); } else await this.#log('anchor_orphan', { slug, seq: rec.receipt_seq }); // said, never "fixed", never a slot
    }
    for (const rec of owed) {
      const receipt = byId.get(rec.receipt_id);
      if (rec.state === 'anchored') { await this.#verifyAnchor(slug, receipt, rec); continue; }
      if (rec.state === 'pending') {
        const verdict = canVerify ? await this.#verifyAnchor(slug, receipt, rec) : 'NOT_FOUND';
        if (verdict === 'ANCHORED') continue;
        const ageMs = this.#now() - Date.parse(rec.ts ?? '');
        if (verdict !== 'NOT_FOUND' || !(ageMs >= PENDING_GRACE_MS)) { await this.#log('anchor_pending_wait', { slug, seq: receipt.seq, verdict, age_s: Number.isFinite(ageMs) ? Math.max(0, Math.round(ageMs / 1000)) : null }); continue; }
      }
      await this.#anchor(slug, receipt, { by: 'tick' });
    }
    if (dailyOwed) { const head = byId.get(entry.receipt_head.id); if (head && !owed.some((r) => r.receipt_id === head.id)) await this.#anchor(slug, head, { by: 'tick' }); }
  }

  async #finishReceipt(slug, receipt) {
    const path = this.#receiptsPath(slug);
    const { receipts } = await this.#readReceiptLines(slug);
    const last = receipts[receipts.length - 1];
    if (!last && receipt.seq !== 1) throw new ReserveError('receipt_chain_error', 'the receipts file is missing its start; refusing to append');
    if (last && last.seq === receipt.seq && last.id === receipt.id) { /* already appended before a crash */ } else {
      if (last && (last.seq !== receipt.seq - 1 || last.id !== receipt.prev)) throw new ReserveError('receipt_chain_error', 'the receipts file does not end where the registry expects; refusing to append');
      await appendLine(path, receiptLine(receipt));
    }
    await this.#reg.updateAgent(slug, (e) => {
      if (e.pending_receipt?.id === receipt.id) { e.receipt_head = { seq: receipt.seq, id: receipt.id }; delete e.pending_receipt; }
    });
  }

  async #readReceiptText(slug) {
    try { return await readFile(this.#receiptsPath(slug), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; return ''; }
  }

  /** The receipts of a file, parsed strictly: a line that is not the canonical encoding of what it parses to (RES-13) is not a receipt, and `verifyChain` says so. */
  async #readReceiptLines(slug) {
    const raw = await this.#readReceiptText(slug);
    const receipts = [];
    const bad = [];
    raw.split('\n').forEach((l, i) => {
      if (!l.trim()) return;
      try { receipts.push(parseCanonical(l, 'receipt line')); } catch { bad.push(i + 1); }
    });
    return { receipts, bad };
  }

  // ═══════════════════════════════════════════════ read-only views ═══════════════════════════════════════════════
  /** The state of one agent (a string: active · preparing_rest · verifying · resting · waking · cold · retired · quarantined). */
  state(slug) { return this.#entry(slug).state; }

  /** The owner's full private entry for one agent (never serve this). */
  get(slug) { return this.#entry(slug); }

  /** All agents. `{ publicOnly: true }` returns the public view's agent list. */
  list({ publicOnly = false } = {}) {
    if (publicOnly) return this.publicView().agents;
    const data = this.#reg.readSync();
    return data ? Object.keys(data.agents).sort().map((s) => clone(data.agents[s])) : [];
  }

  /** The public view (spec §2): safe to publish, generated from the registry, never hand-edited. */
  publicView() {
    return buildPublicView(this.#reg.readSync(), this.#now());
  }

  /** What a door chip says (spec §7): honest state words, and WHICH runtime is thinking — only while the agent is awake. */
  beacon() {
    const data = this.#reg.readSync();
    const out = [];
    for (const s of data ? Object.keys(data.agents).sort() : []) {
      const e = data.agents[s];
      const rt = this.#runtimes.get(e.runtime.adapter);
      for (const face of e.faces) {
        out.push({ face, name: e.name, emoji: e.emoji, state: BEACON_WORD[e.state], thinking_on: e.state === 'active' ? (rt?.publicLabel ?? rt?.name ?? null) : null });
      }
    }
    return { agents: out, updated: isoSecond(this.#now()) };
  }

  /** Verify the signed, hash-linked receipt chain of one agent. */
  async verifyChain(slug) {
    await this.#ready();
    const e = this.#entry(slug);
    // the BUNDLE anchors the chain (a 0.1 receipt signed before the owner's upgrade is `legacy`, PQ-1/PQ-2) — until keys-upgrade --done, when the owner_id alone does and refuses every classical receipt
    const r = verifyReceiptLines(await this.#readReceiptText(slug), { ownerPub: this.#trustedOwnerPub(), acceptLegacy: this.#acceptLegacy(), agentRef: e.agent_ref, head: e.receipt_head ?? null });
    return { ok: r.ok, trusted: r.trusted, errors: r.errors, warnings: r.warnings, count: r.count, head: r.head, ...(r.pq !== undefined ? { pq: r.pq } : {}) };
  }

  /** PQ-2: does this Reserve still accept pre-upgrade (classical, 0.1) artifacts of its hybrid owner as `legacy`? (true until `setAcceptLegacy(false)` / `reserve keys-upgrade --done`) */
  get acceptLegacy() { return this.#acceptLegacy(); }

  /**
   * PQ-2: close (false) or reopen (true) the classical door of an upgraded owner. Stored in the registry (`accept_legacy`); with false every 0.1 capsule, receipt
   * or consent record is `owner-untrusted` everywhere — run it once every agent has been re-sealed and every consent re-signed. A classical key set has no door to close.
   */
  async setAcceptLegacy(flag) {
    await this.#ready();
    if (flag !== true && flag !== false) throw new ReserveError('bad_options', 'setAcceptLegacy takes a boolean');
    if (!this.#keys.pq) throw new ReserveError('not_hybrid', 'this Reserve runs on a classical key set: there is no post-quantum upgrade to complete (initKeys writes a hybrid set; docs/PQ.md §6)');
    await this.#reg.update((d) => { if (flag) delete d.accept_legacy; else d.accept_legacy = false; });
    await this.#log(flag ? 'legacy_reopened' : 'keys_upgrade_done', { accept_legacy: flag });
    return { accept_legacy: flag };
  }

  /** The receipts of one agent (private; never contain plaintext memory, keys or visitor text). */
  async receipts(slug) {
    await this.#ready();
    this.#entry(slug);
    return (await this.#readReceiptLines(slug)).receipts;
  }

  /** Build a wake request (spec §4). Raw session/message strings are hashed and dropped: a request never carries visitor content. */
  makeWakeRequest({ agent, from = { kind: 'bell', id: 'bell-main' }, door = null, face = null, project = null, hydrate = 'project', session = null, message = null, budget = null, paid = null } = {}) {
    const req = {
      spec: WAKE_SPEC, id: hexId(this.#rng, 8), ts: isoSecond(this.#now()), agent, from, door, face, session_ref: session === null ? null : sha256Hex(String(session)),
      project, hydrate, budget, message_ref: message === null ? null : sha256Hex(String(message)), paid,
    };
    if (from?.kind === 'owner') this.#ownerReqs.add(req);
    return req;
  }

  // ═══════════════════════════════════════════════ register ═══════════════════════════════════════════════
  /**
   * Register an agent. Two forms:
   *  · `{ slug, name, srcDir, … }` — a new agent: its pack is provisioned into a clean sandbox, its probes must pass, then it is `active`.
   *  · `{ slug, name, state: 'resting', head: { capsule_id, seq }, … }` — adopt an agent whose capsule is already in storage; a clean-host
   *    drill must pass before it is accepted.
   */
  async register(spec) {
    await this.#ready();
    return this.#run(async () => {
      this.#needDecrypt('registering an agent');
      if (!isPlainObject(spec)) throw new ReserveError('bad_agent', 'agent spec must be an object');
      assertKeys(spec, AGENT_KEYS, 'agent spec');
      const slug = assertSlug(spec.slug);
      if (this.#reg.readSync()?.agents[slug]) throw new ReserveError('agent_exists', `agent "${slug}" is already registered`);
      if (!textOk(spec.name, 80) || spec.name.length === 0) throw new ReserveError('bad_agent', 'name must be 1..80 characters without control characters');
      const emoji = spec.emoji ?? '';
      const role = spec.role ?? '';
      if (!textOk(emoji, 16) || !textOk(role, 120)) throw new ReserveError('bad_agent', 'emoji/role are malformed');
      const born = spec.born ?? ymd(this.#now());
      if (!BORN_RE.test(born)) throw new ReserveError('bad_agent', 'born must be YYYY-MM-DD');
      const lineage = spec.lineage ?? [slug];
      if (!Array.isArray(lineage) || lineage.length === 0 || lineage.length > 24 || !lineage.every((x) => typeof x === 'string' && LINEAGE_RE.test(x))) throw new ReserveError('bad_agent', 'lineage must be 1..24 short names');
      const faces = spec.faces ?? [slug];
      if (!Array.isArray(faces) || faces.length > 16 || !faces.every((f) => typeof f === 'string' && FACE_RE.test(f))) throw new ReserveError('bad_agent', 'faces are malformed');
      const doors = spec.doors ?? [];
      if (!Array.isArray(doors) || doors.length > 64 || !doors.every((d) => typeof d === 'string' && DOOR_RE.test(d))) throw new ReserveError('bad_agent', 'doors are malformed');
      const policyIn = clone(spec.policy ?? {});
      const policy = normalizePolicy(policyIn);
      if (!spec.policy?.wake?.allowed_doors) policy.wake.allowed_doors = [...new Set(doors)];
      const runtimeName = spec.runtime ?? [...this.#runtimes.keys()][0];
      const rt = this.#runtime(runtimeName);
      const probes = validateProbeSpecs(spec.probes ?? [identityProbe(spec.name)]);
      const behavior = this.#validateBehaviorProbes(spec.behavior_probes ?? []);
      const cap = this.#normalizeCapsulePolicy(spec.capsule_policy);
      // memory in thirds v0.2 (spec/thirds-0.2.md §3): the key-holders for a forget (steward = the owner key; agent + witness given here) and the per-agent shred key
      const holders = normalizeHolders(spec.holders, { steward: this.#keys.publicKey }); // three different keys: neither holder may be the owner's own (holder_is_owner)
      if (spec.forgettable !== undefined && typeof spec.forgettable !== 'boolean') throw new ReserveError('bad_agent', 'forgettable must be true or false');
      const forgettable = spec.forgettable === true;
      if (forgettable && (spec.state === 'resting' || spec.head)) throw new ReserveError('bad_agent', 'an adopted capsule was wrapped for other keys: a forgettable agent is registered new (its capsules are wrapped for its own shred key from the first rest)');
      const agent_ref = this.#agentRefFor(slug);
      const nowMs = this.#now();
      const base = {
        slug, name: spec.name, emoji, role, born, agent_ref, state: 'active', state_since: isoSecond(nowMs), faces: [...new Set(faces)], doors: [...new Set(doors)],
        head: null, storage: this.#storage.map((a) => a.describe()), runtime: { adapter: runtimeName, handle: null }, last_restore_verified_at: null,
        lineage: [...lineage], policy, probes, behavior_probes: behavior, capsule_policy: cap, sandbox_gen: 0, sandbox: null, known_projects: [],
        last_activity: isoSecond(nowMs), receipt_head: null, growth: { committed_seq: 0, tip: null }, wakes: [],
        ...(holders ? { holders } : {}),
      };
      if (spec.state === 'resting' || spec.head) return this.#adopt(base, spec.head);
      if (typeof spec.srcDir !== 'string' || !spec.srcDir.startsWith('/')) throw new ReserveError('bad_agent', 'a new agent needs an absolute srcDir (its pack)');
      if (!forgettable) return this.#provisionNew(base, spec.srcDir, rt);
      // the shred key is born with the agent (vault file 0600, public half in the registry); a registration that fails afterwards takes its fresh key with it
      const k = await createAgentShredKey(this.#dir, slug, { pq: this.#keys.pq === true }); // a hybrid owner's shred key is hybrid (X25519 + ML-KEM-768): law L26 (i) refuses x25519 alone
      base.shred_key = { kid: k.kid, publicKey: k.publicKey, ...(k.mlkem768_pub ? { mlkem768_pub: k.mlkem768_pub } : {}) };
      try { return await this.#provisionNew(base, spec.srcDir, rt); } catch (err) { await destroyAgentShredKey(this.#dir, slug).catch(() => {}); throw err; }
    });
  }

  #validateBehaviorProbes(list) {
    if (!Array.isArray(list) || list.length > 16) throw new ReserveError('bad_probes', 'behavior_probes must be an array of at most 16');
    const seen = new Set();
    for (const p of list) {
      if (!isPlainObject(p)) throw new ReserveError('bad_probes', 'a behavior probe must be an object');
      assertKeys(p, ['id', 'text', 'expect', 'scope'], 'behavior probe');
      if (typeof p.id !== 'string' || !/^[a-z0-9][a-z0-9_.:-]{0,47}$/.test(p.id) || seen.has(p.id)) throw new ReserveError('bad_probes', 'behavior probe ids must be unique');
      seen.add(p.id);
      if (!textOk(p.text, 200) || p.text.length === 0) throw new ReserveError('bad_probes', 'behavior probe text is malformed');
      if (!Array.isArray(p.expect) || p.expect.length === 0 || p.expect.length > 5 || !p.expect.every((x) => textOk(x, 80) && x.length > 0)) throw new ReserveError('bad_probes', 'behavior probe expectations are malformed');
      if (!['core', 'project', 'full'].includes(p.scope)) throw new ReserveError('bad_probes', 'behavior probe scope must be core, project or full');
    }
    return clone(list);
  }

  #normalizeCapsulePolicy(cp) {
    const base = { allow: [...this.#capsule.DEFAULT_ALLOW ?? realCapsule.DEFAULT_ALLOW, 'inbox/**'], deny: [], on_secret: 'fail' };
    if (cp === undefined) return base;
    if (!isPlainObject(cp)) throw new ReserveError('bad_policy', 'capsule_policy must be an object');
    assertKeys(cp, ['allow', 'deny', 'on_secret'], 'capsule_policy');
    const out = { allow: cp.allow ?? base.allow, deny: cp.deny ?? [], on_secret: cp.on_secret ?? 'fail' };
    if (!Array.isArray(out.allow) || out.allow.length === 0 || !Array.isArray(out.deny) || !['fail', 'exclude'].includes(out.on_secret)) throw new ReserveError('bad_policy', 'capsule_policy is malformed');
    for (const g of [...out.allow, ...out.deny]) {
      try { this.#capsule.matchGlob(g, 'x'); } catch { throw new ReserveError('bad_policy', 'capsule_policy holds an unsupported glob'); }
    }
    return clone(out);
  }

  async #provisionNew(base, srcDir, rt) {
    const slug = base.slug;
    const lock = await this.#lock(slug);
    try {
      const gen = 1;
      const dir = this.#sandboxDir(slug, gen);
      await rt.provision({ slug, dir });
      try {
        const allowed = (p) => this.#pathAllowed(base.capsule_policy, p);
        const { copied, skipped } = await copyTree(srcDir, dir, { include: allowed });
        if (copied.length === 0) throw new ReserveError('bad_agent', 'the pack held no files the capsule policy allows');
        // credentials are not memory (L3): look NOW, not at the first rest weeks from now. "fail" refuses the pack; "exclude" drops the flagged files from the sandbox.
        const findings = [];
        for (const f of await listTree(dir, { hash: false })) {
          const buf = await readFileSafe(dir, f.path, { maxBytes: 16 * 1024 * 1024 }).catch(() => null);
          const hits = buf ? this.#capsule.scanForSecrets(buf, { path: f.path }) : [];
          if (hits.length) findings.push({ path: f.path, rules: [...new Set(hits.map((h) => h.rule))], line: hits[0].line });
        }
        if (findings.length && base.capsule_policy.on_secret === 'fail') {
          throw new ReserveError('secrets_found', `${findings.length} file(s) of the pack look like credentials; credentials are not memory (use capsule_policy.on_secret "exclude" to leave them out)`, { findings });
        }
        for (const f of findings) await unlink(join(dir, f.path));
        const probeRes = await runProbes(dir, base.probes);
        const failed = probeRes.filter((p) => !p.ok).map((p) => p.id);
        if (failed.length) throw new ReserveError('probes_failed', `the agent's own probes do not pass before registration: ${failed.join(', ')}`);
        const fork = await readFileSafe(dir, 'core/fork.json');
        if (fork) {
          let l = null;
          try { l = JSON.parse(fork.toString('utf8')).lineage; } catch { /* checked below */ }
          if (!Array.isArray(l) || !l.every((x) => typeof x === 'string' && LINEAGE_RE.test(x))) throw new ReserveError('bad_agent', 'core/fork.json has no valid lineage array');
          if (!deepEqual(l, base.lineage) && !(base.lineage.length === 1 && base.lineage[0] === slug)) throw new ReserveError('lineage_break', 'the lineage given at registration differs from core/fork.json');
          base.lineage = l;
        }
        const handle = await rt.start({ slug, dir, hydrate: 'full', project: null, agent: this.#identity(base) });
        let behaviorOk = true;
        try { behaviorOk = await this.#behaviorProbesPass(base, rt, handle, 'full'); } catch { behaviorOk = false; }
        if (!behaviorOk) { await rt.stop(handle).catch(() => {}); throw new ReserveError('probes_failed', 'the agent did not answer its behaviour probes'); }
        base.sandbox_gen = gen;
        base.sandbox = { gen, hydrate: 'full', projects: [], door_projects: {} };
        base.known_projects = (await this.#projectNamesIn(dir)).map((n) => `project:${n}`);
        await this.#reg.update((data) => { if (data.agents[slug]) throw new ReserveError('agent_exists', `agent "${slug}" is already registered`); data.agents[slug] = base; });
        this.#handles.set(slug, { handle, runtime: base.runtime.adapter, gen });
        await this.#log('registered', { slug, files: copied.length - findings.length, skipped: skipped.length, excluded_secret_like: findings.length });
        return clone(base);
      } catch (err) {
        await removeTree(dir).catch(() => {});
        await rmdir(this.#agentRoot(slug)).catch(() => {}); // only an EMPTY folder is removed
        throw err;
      }
    } finally { await lock.release(); }
  }

  #pathAllowed(cap, p) {
    if (p === RESTORE_REPORT) return false;
    const m = (g) => { try { return this.#capsule.matchGlob(g, p); } catch { return false; } };
    // the capsule engine's own built-in deny check (case-insensitive, directory forms included) — never a copy of its list
    if ((this.#capsule.isBuiltinDenied ?? realCapsule.isBuiltinDenied)(p)) return false;
    if (cap.deny.some(m)) return false;
    return cap.allow.some(m);
  }

  async #projectNamesIn(dir) {
    try { return (await readdir(join(dir, 'project-packs'), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch { return []; }
  }

  async #adopt(base, head) {
    const slug = base.slug;
    if (!isPlainObject(head) || !/^[0-9a-f]{64}$/.test(head.capsule_id ?? '') || !isInt(head.seq, 1)) throw new ReserveError('bad_agent', 'adopting needs head: { capsule_id, seq }');
    const lock = await this.#lock(slug);
    try {
      base.head = { capsule_id: head.capsule_id, seq: head.seq };
      base.state = 'resting';
      const drill = await runDrill({
        capsule: this.#capsule, adapters: this.#storage, agentRef: base.agent_ref, head: base.head, expectedOwnerPub: this.#trustedOwnerPub(), openers: await this.#openersFor(base),
        tmpRoot: this.#tmpDir, sandboxRoot: this.#paths.sandboxes, probes: base.probes, minCopies: base.policy.rest.min_copies,
      });
      if (!drill.ok) throw new ReserveError('adopt_failed', `the capsule did not pass a clean-host drill (${drill.reasons.join(', ')})`, { reasons: drill.reasons });
      const nowMs = this.#now();
      base.last_restore_verified_at = isoSecond(nowMs);
      base.state_since = isoSecond(nowMs);
      base.sandbox = null;
      await this.#reg.update((data) => { if (data.agents[slug]) throw new ReserveError('agent_exists', `agent "${slug}" is already registered`); data.agents[slug] = base; });
      await this.#commit(slug, () => {}, () => ({ type: 'drill', capsule_id: head.capsule_id, capsule_seq: head.seq, copies: drill.copies, drill: drill.drill, detail: { adopted: true } }), { nowMs });
      await this.#log('adopted', { slug, seq: head.seq });
      return this.#entry(slug);
    } finally { await lock.release(); }
  }

  // ═══════════════════════════════════════════════ rest ═══════════════════════════════════════════════
  /**
   * Rest an active agent: preparing_rest → snapshot → replicate to every copy → verify each copy → clean-host drill →
   * (reclaim, only if approved) → resting, with a signed `rested` receipt. A drill that fails returns the agent to `active`
   * with a `rest_failed` receipt and reclaims NOTHING. Returns the receipt.
   * @param {{approveReclaim?:{scope:string, by?:string}, now?:number|string|Date}} [opts]
   */
  async rest(slug, opts = {}) {
    await this.#ready();
    return this.#run(async () => {
      this.#needDecrypt('resting an agent');
      assertSlug(slug);
      const lock = await this.#lock(slug, opts.waitMs ?? 30000);
      try { return await this.#restLocked(slug, opts); } finally { await lock.release(); }
    });
  }

  #normalizeApproval(slug, entry, approveReclaim) {
    if (approveReclaim === undefined || approveReclaim === null || approveReclaim === false) return null;
    if (!isPlainObject(approveReclaim)) throw new ReserveError('bad_approval', 'approveReclaim must be an object like { scope }');
    if (Object.keys(approveReclaim).some((k) => !['scope', 'by'].includes(k))) throw new ReserveError('bad_approval', 'approveReclaim has unknown fields');
    if (!['sandbox', 'synthetic-sandbox'].includes(approveReclaim.scope)) throw new ReserveError('bad_approval', 'approveReclaim.scope must be "sandbox" or "synthetic-sandbox"');
    if (approveReclaim.by !== undefined && approveReclaim.by !== 'owner') throw new ReserveError('bad_approval', 'only the owner can approve a reclaim');
    if (entry.policy.rest.reclaim !== 'owner-approved') throw new ReserveError('reclaim_not_allowed', 'this agent\'s policy does not allow reclamation');
    return { approved_by: 'owner', scope: approveReclaim.scope, slug };
  }

  async #restLocked(slug, { approveReclaim, now } = {}) {
    this.#needDecrypt('resting an agent');
    let entry = this.#entry(slug);
    const nowMs = now === undefined ? this.#now() : toMs(now);
    if (entry.state !== 'active') throw new ReserveError('not_active', `cannot rest an agent that is ${entry.state}`, { state: entry.state });
    if (entry.policy.rest.min_copies > this.#storage.length) throw new ReserveError('copies_unavailable', 'the policy asks for more copies than there are storage adapters');
    const approval = this.#normalizeApproval(slug, entry, approveReclaim);
    const gen = entry.sandbox?.gen;
    if (!gen) throw new ReserveError('no_sandbox', 'this agent has no live sandbox to snapshot');
    const sdir = this.#sandboxDir(slug, gen);
    await assertInside(this.#paths.sandboxes, sdir);
    const stageId = hexId(this.#rng, 6);
    const rt = this.#runtime(entry.runtime.adapter);
    const staging = join(this.#paths.staging, `${slug}-${stageId}`);
    const nowIso = isoSecond(nowMs);

    await this.#transition(slug, 'preparing_rest', (e) => { e.rest_op = { id: stageId, started: nowIso, pid: process.pid }; });
    await this.#hook('rest:preparing');
    const toActive = (mut) => this.#transition(slug, 'active', (e) => { delete e.rest_op; if (mut) mut(e); });
    let created = null;
    let copies = [];
    let drill = null;
    try {
      // new asks are already refused (state != active); let the ones in flight finish
      if (!(await this.#drain(slug, 8000))) { await toActive(); throw new ReserveError('busy', 'an ask is still running; try the rest again in a moment'); }
      const handle = typeof rt.handoff === 'function' ? await this.#ensureHandle(entry) : (this.#handles.get(slug)?.handle ?? null);
      if (handle && typeof rt.handoff === 'function') await rt.handoff(handle);
      const open = (await allTasks(sdir)).filter((t) => t.status === 'in_progress' && !t.handoff);
      if (open.length) { await toActive(); throw new ReserveError('tasks_open', `${open.length} task(s) are in progress with no handoff; hold or hand them off before resting`, { count: open.length }); }

      const lin = await this.#checkLineage(sdir, entry);
      await this.#deriveGrowth(sdir, entry, lin, nowIso);
      const ledger = await readLedger(sdir);
      if (!ledger.ok) throw new ReserveError('ledger_broken', `the growth ledger is broken at line ${ledger.at}`);
      const growth = ledger.events.filter((ev) => ev.seq > (entry.growth?.committed_seq ?? 0)).map((ev) => ({ t: ev.t, type: ev.type, ref: ev.ref, hash: ev.hash, seq: ev.seq, prev: ev.prev }));

      // stage: live sandbox ⊕ the previous capsule's unrestored groups
      const src = join(staging, 'src');
      const out = join(staging, 'out');
      await mkdir(src, { recursive: true, mode: 0o700 });
      await mkdir(out, { recursive: true, mode: 0o700 });
      const held = hydratedGroups(entry.sandbox);
      let headDir = null;
      if (entry.head && !(entry.sandbox.hydrate === 'full')) {
        headDir = join(staging, 'head');
        const r = await restoreFromCopies({ capsule: this.#capsule, adapters: this.#storage, agentRef: entry.agent_ref, head: entry.head, destDir: headDir, hydrate: 'full', expectedOwnerPub: this.#trustedOwnerPub(), openers: await this.#openersFor(entry) });
        if (!r.ok) throw new ReserveError('head_unrestorable', `the previous capsule cannot be restored to carry the unrestored groups forward (${r.kind})`);
      }
      const staged = await stageSandbox({ sandboxDir: sdir, src, headDir, hydrated: held });
      await this.#hook('rest:staged');

      // snapshot
      const seq = (entry.head?.seq ?? 0) + 1;
      created = await this.#capsule.createCapsule({
        srcDir: src, outDir: out,
        agent: { slug, name: entry.name, born: entry.born, lineage: lin.lineage },
        policy: { allow: entry.capsule_policy.allow, deny: entry.capsule_policy.deny }, onSecret: entry.capsule_policy.on_secret,
        recipients: this.#recipientsFor(entry), ownerSecretKey: this.#keys.signer().secretKey, refKey: this.#refKey, seq, previous: entry.head?.capsule_id ?? null,
        growth, probes: entry.probes, now: new Date(nowMs),
      });
      await this.#hook('rest:capsule_created');
      await this.#transition(slug, 'verifying', (e) => { e.pending = { seq, capsule_id: created.capsuleId, started: nowIso }; });
      await this.#hook('rest:verifying_marked');

      // replicate to every copy (the header goes in last), then re-read and deep-verify each one
      const base = objectBase(entry.agent_ref, seq, created.capsuleId);
      const rels = await this.#capsule.listCapsuleFiles(created.dir);
      const puts = [];
      for (let i = 0; i < this.#storage.length; i++) {
        puts.push(await replicate({ adapter: this.#storage[i], base, dir: created.dir, rels, failpoint: (rel) => this.#hook(`rest:put:${i}:${rel.startsWith('chunks/') ? 'chunk' : rel}`) }));
        await this.#hook(`rest:replicated:${i}`);
      }
      await this.#hook('rest:replicated');
      const prevDir = await this.#fetchPreviousHeader(entry, join(staging, 'prev'));
      for (let i = 0; i < this.#storage.length; i++) {
        const a = this.#storage[i];
        const uri = a.uri(`${base}/capsule.json`);
        if (!puts[i].ok) { copies.push({ adapter: a.name, ok: false, uri, class: puts[i].class }); continue; }
        const v = await verifyCopy({ capsule: this.#capsule, adapter: a, base, rels, tmpDir: join(staging, `verify-${i}`), expectedOwnerPub: this.#trustedOwnerPub(), openers: await this.#openersFor(entry), previousDir: prevDir });
        copies.push(v.ok ? { adapter: a.name, ok: true, uri, verified_sha256: v.verified_sha256 } : { adapter: a.name, ok: false, uri, class: v.class });
      }
      await this.#hook('rest:copies_verified');

      // the clean-host drill: restore from the copies that verified, compare with the snapshot, run every probe
      drill = await runDrill({
        capsule: this.#capsule, adapters: this.#storage, agentRef: entry.agent_ref, head: { capsule_id: created.capsuleId, seq }, expectedOwnerPub: this.#trustedOwnerPub(),
        openers: await this.#openersFor(entry), tmpRoot: this.#tmpDir, sandboxRoot: this.#paths.sandboxes, probes: entry.probes, minCopies: entry.policy.rest.min_copies,
        compare: { dir: src, paths: created.report.included.map((f) => f.path) }, verified: copies,
      });
      await this.#hook('rest:drilled');
      const copiesOk = await independentVerified(this.#storage, copies); // INDEPENDENT places, not adapters (RES-4)
      if (!drill.ok || copiesOk < entry.policy.rest.min_copies) {
        const reasons = [...new Set([...drill.reasons, ...(copiesOk < entry.policy.rest.min_copies ? ['copies_insufficient'] : [])])];
        return await this.#restFailed(slug, entry, { created, copies, drill: drill.drill, reasons, nowMs });
      }

      // ready to commit: everything the receipt needs is now durable, so a crash from here on can be finished by recovery
      // L5: the only plaintext may be deleted only while at least TWO independent places hold a verified copy, whatever min_copies says (min_copies 1 may rest, never reclaim)
      const reclaimOk = Boolean(approval) && copiesOk >= Math.max(2, entry.policy.rest.min_copies);
      const planned = reclaimOk ? (await dirSize(this.#agentRoot(slug))).bytes : 0;
      await this.#reg.updateAgent(slug, (e) => {
        e.pending = { ...e.pending, ready: { copies, drill: drill.drill, approval: reclaimOk ? approval : null, planned_bytes: planned, drill_at: nowIso, included: created.report.included.length, blocked: this.#blockedSummary(created.report.blocked), growth: this.#growthSummary(growth, ledger.tip), carried: staged.carried, lineage: lin.lineage, known: [...new Set(created.report.included.map((f) => groupOfPath(f.path)).filter((g) => g.startsWith('project:')))] } };
      });
      await this.#hook('rest:ready_marked');

      // stop the runtime, then (only if approved, drilled and backed by enough copies) reclaim the sandbox
      const live = this.#handles.get(slug)?.handle ?? handle;
      if (live) await rt.stop(live).catch(() => {});
      this.#handles.delete(slug);
      let reclaim = null;
      let reclaimRefused = null;
      if (approval && !reclaimOk) {
        reclaimRefused = 'copies_insufficient';
        await this.#log('reclaim_refused', { slug, code: reclaimRefused, copies_ok: copiesOk });
      } else if (approval) {
        await this.#hook('rest:before_reclaim');
        try {
          const r = await rt.reclaim({ slug, dir: this.#agentRoot(slug), approval });
          reclaim = { approved_by: 'owner', scope: approval.scope, bytes: r.bytes };
        } catch (err) { reclaimRefused = err?.code ?? 'reclaim_failed'; await this.#log('reclaim_refused', { slug, code: reclaimRefused }); }
        await this.#hook('rest:after_reclaim');
      }
      return await this.#finishRest(slug, { nowMs, reclaim, reclaimRefused });
    } catch (err) {
      const converted = await this.#abortRest(slug, err);
      if (converted) return converted;
      throw err;
    } finally {
      await removeTree(staging).catch(() => {});
    }
  }

  #blockedSummary(blocked) {
    const reasons = Object.create(null);
    for (const b of blocked ?? []) reasons[b.reason] = (reasons[b.reason] ?? 0) + 1;
    return { count: (blocked ?? []).length, reasons: { ...reasons } };
  }

  #growthSummary(growth, tip) {
    return { tip, count: growth.length, from_seq: growth[0]?.seq ?? null, to_seq: growth[growth.length - 1]?.seq ?? null, events: growth.slice(0, 50).map((g) => ({ seq: g.seq, type: g.type, hash: g.hash })) };
  }

  async #fetchPreviousHeader(entry, dir) {
    if (!entry.head) return null;
    const base = objectBase(entry.agent_ref, entry.head.seq, entry.head.capsule_id);
    for (const a of this.#storage) {
      try {
        const h = await a.get(`${base}/capsule.json`);
        const s = await a.get(`${base}/capsule.sig`);
        if (h && s) {
          await mkdir(dir, { recursive: true, mode: 0o700 });
          await writeFileSafe(dir, 'capsule.json', h);
          await writeFileSafe(dir, 'capsule.sig', s);
          return dir;
        }
      } catch { /* try the next copy */ }
    }
    return null;
  }

  /** The agent is going back to `active` because the drill (or a copy) failed. Nothing is reclaimed. */
  async #restFailed(slug, entry, { created, copies, drill, reasons, nowMs, extra = {} }) {
    const receipt = await this.#commit(slug, (e) => {
      assertTransition(e.state, 'active');
      e.state = 'active';
      e.state_since = isoSecond(nowMs);
      delete e.rest_op;
      if (e.pending?.capsule_id) e.orphans = [...(e.orphans ?? []), { seq: e.pending.seq, capsule_id: e.pending.capsule_id, ts: isoSecond(nowMs) }].slice(-20);
      delete e.pending;
      e.rest_failed_at = isoSecond(nowMs);
    }, { type: 'rest_failed', capsule_id: created?.capsuleId ?? null, capsule_seq: created?.header?.seq ?? null, copies, drill, detail: { reasons, ...extra } }, { nowMs });
    await this.#log('rest_failed', { slug, reasons });
    return receipt;
  }

  /** Something threw during a rest: put the agent back where it can serve, and say what happened. Returns the rest_failed receipt, or null if the error should propagate. */
  async #abortRest(slug, err) {
    try {
      const e = this.#entry(slug);
      if (!['preparing_rest', 'verifying'].includes(e.state)) return null;
      const code = err?.code ?? err?.class ?? 'error';
      const nowMs = this.#now();
      if (code === 'lineage_break' || code === 'ledger_broken') {
        await this.#quarantineLocked(slug, code, { from: e.state });
        return null;
      }
      const capsuleRefusal = typeof err?.class === 'string';
      const reasons = [capsuleRefusal ? `capsule:${err.class}` : code];
      const extra = {};
      if (err?.class === 'secrets-found' && Array.isArray(err.findings)) extra.findings = err.findings.slice(0, 50).map((f) => ({ path: f.path, rule: f.rule, line: f.line }));
      if (err?.code === 'busy' || err?.code === 'tasks_open') return null;
      return await this.#restFailed(slug, e, { created: null, copies: [], drill: null, reasons, nowMs, extra });
    } catch (inner) { await this.#log('rest_abort_error', { slug, code: inner?.code ?? 'error' }); return null; }
  }

  async #finishRest(slug, { nowMs, reclaim, reclaimRefused }) {
    const e0 = this.#entry(slug);
    const ready = e0.pending?.ready;
    if (!ready) throw new ReserveError('rest_incomplete', 'the rest has no verified evidence to commit');
    const pending = e0.pending;
    const receipt = await this.#commit(slug, (e) => {
      assertTransition(e.state, 'resting');
      e.state = 'resting';
      e.state_since = isoSecond(nowMs);
      e.head = { capsule_id: pending.capsule_id, seq: pending.seq };
      e.last_restore_verified_at = ready.drill_at;
      e.lineage = ready.lineage;
      e.storage = this.#storage.map((a) => a.describe());
      e.sandbox = null;
      e.known_projects = [...new Set([...(e.known_projects ?? []), ...ready.known])].sort();
      e.growth = { committed_seq: ready.growth.to_seq ?? e.growth?.committed_seq ?? 0, tip: ready.growth.tip ?? e.growth?.tip ?? null };
      delete e.rest_op;
      delete e.pending;
      delete e.rest_failed_at;
    }, () => ({
      type: 'rested', capsule_id: pending.capsule_id, capsule_seq: pending.seq, copies: ready.copies, drill: ready.drill, reclaim,
      detail: { included: ready.included, carried: ready.carried, blocked: ready.blocked, growth: ready.growth, ...(reclaimRefused ? { reclaim_refused: reclaimRefused } : {}) },
    }), { nowMs });
    await this.#log('rested', { slug, seq: pending.seq, reclaimed: Boolean(reclaim) });
    return receipt;
  }

  async #drain(slug, timeoutMs) {
    const until = Date.now() + timeoutMs;
    while ((this.#inflight.get(slug) ?? 0) > 0) {
      if (Date.now() > until) return false;
      await sleep(8);
    }
    return true;
  }

  async #checkLineage(sdir, entry) {
    const buf = await readFileSafe(sdir, 'core/fork.json');
    if (!buf) return { lineage: [...entry.lineage], grew: false, hash: null };
    let fork;
    try { fork = JSON.parse(buf.toString('utf8')); } catch { throw new ReserveError('lineage_break', 'core/fork.json is not valid JSON; lineage must only ever append'); }
    const l = fork?.lineage;
    if (!Array.isArray(l) || !l.every((x) => typeof x === 'string' && LINEAGE_RE.test(x))) throw new ReserveError('lineage_break', 'core/fork.json has no valid lineage array');
    const old = entry.lineage;
    if (l.length < old.length || old.some((x, i) => l[i] !== x)) throw new ReserveError('lineage_break', 'the lineage was shortened or changed; lineage only ever appends (law L14)');
    return { lineage: l, grew: l.length > old.length, hash: sha256Hex(buf) };
  }

  /** Growth the runtime could not report itself: new skill files, a grown lineage, a changed consent file. Idempotent per (type, ref, hash). */
  async #deriveGrowth(sdir, entry, lin, nowIso) {
    const cur = await readLedger(sdir);
    if (!cur.ok) throw new ReserveError('ledger_broken', `the growth ledger is broken at line ${cur.at}`);
    const events = cur.events;
    const items = [];
    for (const f of await listTree(sdir)) {
      if (!/(^|\/)skills\/[^/]+\/skill\.json$/.test(f.path)) continue;
      if (!hasEvent(events, 'skill_added', f.path, f.sha256)) items.push({ type: 'skill_added', ref: f.path, hash: f.sha256 });
    }
    if (lin.grew && lin.hash && !hasEvent(events, 'fork', 'core/fork.json', lin.hash)) items.push({ type: 'fork', ref: 'core/fork.json', hash: lin.hash });
    const consent = await readFileSafe(sdir, 'core/consent.json');
    if (consent) {
      const h = sha256Hex(consent);
      const last = lastEvent(events, 'consent_change', 'core/consent.json');
      if (!last || last.hash !== h) items.push({ type: 'consent_change', ref: 'core/consent.json', hash: h });
    }
    if (items.length) await appendLedger(sdir, items, nowIso);
  }

  // ═══════════════════════════════════════════════ wake ═══════════════════════════════════════════════
  /**
   * Wake an agent for a request (spec §4). Gates → lock/join → `waking` → fetch ONLY the chunk files the hydration level needs from
   * the first copy that works → restore into a clean sandbox → probes → `active` (or `quarantined`) → signed `woke` receipt.
   * Two concurrent wakes of one agent perform ONE restore. Returns { handle, receipt, restoreReport, joined?, already_active? }.
   */
  async wake(reqIn, opts = {}) {
    await this.#ready();
    return this.#run(async () => {
      this.#needDecrypt('waking an agent');
      let req;
      try { req = validateWakeRequest(reqIn); } catch (e) { await this.#log('wake_refused', { code: e.code ?? 'malformed_request' }); throw e; }
      const slug = req.agent;
      if (req.from.kind === 'owner' && !req.sig && !this.#ownerReqs.has(reqIn)) { // (a SIGNED owner request is refused by the gates: owner_not_signable)
        await this.#log('wake_refused', { slug, code: 'owner_not_in_process', kind: 'owner' });
        throw new ReserveError('owner_not_in_process', 'an owner wake request is made in this process (makeWakeRequest); one that arrived as data is never an owner request');
      }
      // RES-6 / RES-11: every request meets the gates BEFORE it may join a wake already in flight (a forged or unsigned request used to be told "woken" because it
      // arrived second), and every accepted request id — a join, an already-awake agent — is single-use, not only the ones that caused a restore.
      const now0 = this.#now();
      const entry0 = this.#entry(slug);
      const pre = decideWake({ req, entry: entry0, nowMs: now0 });
      if (!pre.ok) { await this.#log('wake_refused', { slug, code: pre.code, kind: req.from.kind }); throw new ReserveError(pre.code, pre.message); }
      if (this.#seenBefore(entry0, req.id, now0)) { await this.#log('wake_refused', { slug, code: 'replayed_request' }); throw new ReserveError('replayed_request', 'this wake request id has already been used'); }
      this.#claim(req.id);
      try {
        for (;;) {
          const cur = this.#wakes.get(slug);
          if (!cur) break;
          const settled = await cur.promise.then((v) => ({ ok: true, v }), () => ({ ok: false }));
          if (this.#wakes.get(slug) === cur) this.#wakes.delete(slug);
          if (settled.ok && this.#covers(this.#entry(slug).sandbox, { hydrate: pre.hydrate, project: pre.project })) {
            // the joiner's own result: the awake agent — never the leader's receipt or restore report (those name another visitor's request and list what was restored)
            const t = this.#now();
            this.#bumpActivity(slug, t);
            this.#grantBudget(slug, req.session_ref, pre.budget);
            await this.#recordSeen(slug, req.id, t);
            return { handle: settled.v.handle, receipt: null, restoreReport: null, joined: true };
          }
        }
        const rec = { promise: null };
        rec.promise = this.#wakeOnce(req, opts.runtime);
        this.#wakes.set(slug, rec);
        try { return await rec.promise; } finally { if (this.#wakes.get(slug) === rec) this.#wakes.delete(slug); }
      } catch (e) { this.#claimed.delete(req.id); throw e; } // a request that was not accepted may be tried again
    });
  }

  #claim(id) {
    this.#claimed.add(id);
    if (this.#claimed.size > 5000) for (const k of this.#claimed) { this.#claimed.delete(k); if (this.#claimed.size <= 4000) break; }
  }

  /** Has this request id been accepted before (this process, a restore/additive wake, or a join/already-awake wake)? */
  #seenBefore(entry, id, nowMs) {
    if (this.#claimed.has(id)) return true;
    if ((entry.wakes ?? []).some((w) => w.id === id)) return true;
    return (entry.seen ?? []).some((s) => s.startsWith(`${id}:`) && nowMs - Number(s.slice(17)) < 86_400_000);
  }

  /** Remember an accepted request id that did not cause a restore (a join, an already-awake agent): compact "<id>:<ms>" lines, 24 h, the newest 300. */
  async #recordSeen(slug, id, nowMs) {
    try {
      await this.#reg.updateAgent(slug, (e) => { e.seen = [...(e.seen ?? []).filter((s) => nowMs - Number(s.slice(17)) < 86_400_000), `${id}:${nowMs}`].slice(-300); });
    } catch (err) { await this.#log('seen_record_failed', { slug, code: err?.code ?? 'error' }); }
  }

  #covers(sandbox, req) {
    if (!sandbox) return false;
    if (sandbox.hydrate === 'full') return true;
    if (req.hydrate === 'core') return true;
    if (req.hydrate === 'project') return (sandbox.projects ?? []).includes(req.project);
    return false;
  }

  async #wakeOnce(req, runtimeOverride) {
    const slug = req.agent;
    this.#entry(slug);
    const lock = await this.#lock(slug, 30000);
    const t0 = Date.now();
    try {
      let entry = this.#entry(slug);
      const nowMs = this.#now();
      const dec = decideWake({ req, entry, nowMs });
      if (!dec.ok) {
        await this.#log('wake_refused', { slug, code: dec.code, kind: req.from.kind });
        throw new ReserveError(dec.code, dec.message);
      }
      if ((entry.wakes ?? []).some((w) => w.id === req.id)) { await this.#log('wake_refused', { slug, code: 'replayed_request' }); throw new ReserveError('replayed_request', 'this wake request id has already been used'); }
      if (entry.state === 'waking') { await this.#recoverAgent(slug); entry = this.#entry(slug); }
      if (['preparing_rest', 'verifying'].includes(entry.state)) throw new ReserveError('resting_in_progress', 'this agent is going to rest and is not accepting new wakes');
      const want = { hydrate: dec.hydrate, project: dec.project };
      if (entry.state === 'active' && runtimeOverride) throw new ReserveError('use_failover', 'an awake agent changes runtime through failover()');
      if (entry.state === 'active') {
        if (this.#covers(entry.sandbox, want)) {
          const handle = await this.#ensureHandle(entry);
          this.#bumpActivity(slug, nowMs);
          this.#grantBudget(slug, req.session_ref, dec.budget);
          await this.#recordSeen(slug, req.id, nowMs);
          return { handle, receipt: null, restoreReport: null, already_active: true };
        }
        return await this.#additive(slug, entry, req, dec, nowMs, t0);
      }
      return await this.#restoreWake(slug, entry, req, dec, nowMs, t0, runtimeOverride);
    } finally { await lock.release(); }
  }

  #bumpActivity(slug, ms) { this.#activity.set(slug, ms); }
  #grantBudget(slug, sessionRef, budget) { this.#grants.set(`${slug}:${sessionRef ?? '_'}`, budget); this.#cap(this.#grants); }

  /** Per-session maps must not grow without bound in a long-running bell: drop the oldest fifth past 10 000 entries. */
  #cap(map, max = 10000) {
    if (map.size <= max) return;
    let n = Math.ceil(map.size / 5);
    for (const k of map.keys()) { map.delete(k); if (--n <= 0) break; }
  }

  async #ensureHandle(entry) {
    const h = this.#handles.get(entry.slug);
    // A cached handle is good only for the runtime AND the sandbox generation the registry still names. Another process — `ohana failover`, `ohana sanctuary wake`, a second
    // bell — may have moved the agent since (integration finding I-6): answering through the old handle would ask a runtime that no longer holds her, or read an old generation's memory.
    if (h && h.runtime === entry.runtime.adapter && (h.gen === undefined || h.gen === entry.sandbox?.gen)) return h.handle;
    if (h) { await this.#runtime(h.runtime).stop(h.handle).catch(() => {}); this.#handles.delete(entry.slug); }
    if (!entry.sandbox) throw new ReserveError('no_sandbox', 'this agent has no live sandbox');
    const rt = this.#runtime(entry.runtime.adapter);
    const dir = this.#sandboxDir(entry.slug, entry.sandbox.gen);
    await assertInside(this.#paths.sandboxes, dir);
    const handle = await rt.start({ slug: entry.slug, dir, hydrate: entry.sandbox.hydrate, project: entry.sandbox.projects?.[0] ?? null, agent: this.#identity(entry) });
    this.#handles.set(entry.slug, { handle, runtime: entry.runtime.adapter, gen: entry.sandbox.gen });
    return handle;
  }

  async #restoreWake(slug, entry, req, dec, nowMs, t0, runtimeOverride, failover = null) {
    if (!entry.head) throw new ReserveError('no_capsule', 'this agent has no capsule to wake from');
    const from = entry.state;
    const rtName = runtimeOverride ?? entry.runtime.adapter;
    const rt = this.#runtime(rtName);
    const snapshot = { state: entry.state, state_since: entry.state_since };
    const gen = (entry.sandbox_gen ?? 0) + 1;
    const dir = this.#sandboxDir(slug, gen);
    // the openers BEFORE the transition (PAʻA TRI-4): a forgettable agent whose shred key file is gone says `no_shred_key` here and never enters `waking`
    const openers = await this.#openersFor(entry);

    await this.#transition(slug, 'waking', (e) => { e.waking = { from, request_id: req.id, pid: process.pid, started: isoSecond(nowMs), gen }; });
    await this.#hook('wake:waking_marked');
    let handle = null;
    const cleanup = async () => {
      if (handle) await rt.stop(handle).catch(() => {});
      await removeTree(dir).catch(() => {});
    };
    const revert = async () => {
      await cleanup();
      await this.#reg.updateAgent(slug, (e) => { e.state = snapshot.state; e.state_since = snapshot.state_since; delete e.waking; });
    };
    try {
      await rt.provision({ slug, dir });
      const r = await restoreFromCopies({
        capsule: this.#capsule, adapters: this.#storage, agentRef: entry.agent_ref, head: entry.head, destDir: dir, hydrate: dec.hydrate, project: dec.project,
        expectedOwnerPub: this.#trustedOwnerPub(), openers, now: new Date(nowMs),
      });
      await this.#hook('wake:restored');
      if (!r.ok) {
        if (r.kind === 'wrong_key') { await revert(); await this.#log('wake_failed', { slug, code: 'wrong_key' }); throw new ReserveError('wrong_key', 'the owner keys in use do not open this agent\'s capsule; nothing was changed'); }
        if (r.kind === 'unknown_project') { await revert(); throw new ReserveError('unknown_project', 'this agent has no such project pack'); }
        if (r.kind === 'unsupported') { await revert(); throw new ReserveError('unsupported_capsule', 'this capsule uses a format this Reserve does not support'); }
        if (r.kind === 'tamper' || r.kind === 'probes') {
          await cleanup();
          const rec = await this.#quarantineLocked(slug, r.kind === 'tamper' ? 'tamper' : 'probes_failed', { from, attempts: r.attempts, wasWaking: true }, { snapshot });
          throw new ReserveError('quarantined', r.kind === 'tamper' ? 'a copy failed its integrity checks and no copy was good; the agent is paused for care' : 'the restored agent failed its probes; the agent is paused for care', { receipt: rec });
        }
        await revert();
        await this.#log('wake_failed', { slug, code: r.kind });
        throw new ReserveError(r.kind === 'unavailable' ? 'capsule_unavailable' : 'restore_failed', r.kind === 'unavailable' ? 'no copy of the capsule could be found' : 'the capsule could not be restored');
      }
      const report = r.report;
      if (!report.ok || report.probes.length === 0 || report.probes.some((p) => !p.ok)) {
        await cleanup();
        const rec = await this.#quarantineLocked(slug, 'probes_failed', { from, attempts: r.attempts, wasWaking: true }, { snapshot });
        throw new ReserveError('quarantined', 'the restored agent failed its probes; the agent is paused for care', { receipt: rec });
      }
      handle = await rt.start({ slug, dir, hydrate: dec.hydrate, project: dec.project, agent: this.#identity(entry) });
      const behavior = await this.#behaviorProbes(entry, rt, handle, dec.hydrate, dec.project);
      if (behavior.some((p) => !p.ok)) {
        await cleanup();
        const rec = await this.#quarantineLocked(slug, 'probes_failed', { from, attempts: r.attempts, wasWaking: true }, { snapshot });
        throw new ReserveError('quarantined', 'the restored agent failed its behaviour probes; the agent is paused for care', { receipt: rec });
      }
      await this.#hook('wake:before_commit');
      const known = [...new Set([...this.#knownFromReport(report, entry), ...(await this.#projectNamesIn(dir)).map((n) => `project:${n}`)])].sort();
      const probes = [...report.probes.map((p) => ({ id: p.id, ok: p.ok })), ...behavior];
      const projects = dec.project ? [dec.project] : [];
      const doorProjects = req.door && dec.project ? { [req.door]: dec.project } : {};
      const degraded = r.attempts.filter((a) => !a.ok);
      const receipt = await this.#commit(slug, (e) => {
        assertTransition(e.state, 'active');
        e.state = 'active';
        e.state_since = isoSecond(nowMs);
        delete e.waking;
        e.sandbox_gen = gen;
        e.sandbox = { gen, hydrate: dec.hydrate, projects, door_projects: doorProjects };
        e.known_projects = known;
        e.runtime = { adapter: rtName, handle: null };
        e.last_activity = isoSecond(nowMs);
        e.wakes = [...(e.wakes ?? []), { id: req.id, t: nowMs }].filter((w) => w.t > nowMs - 86_400_000).slice(-WAKES_KEPT);
      }, () => ({
        type: failover ? 'failover' : 'woke', capsule_id: entry.head.capsule_id, capsule_seq: entry.head.seq, copies: r.attempts,
        wake: {
          request_id: req.id, door: req.door, face: req.face, hydrate: dec.hydrate, ...(dec.hydrate !== dec.hydrate_requested ? { hydrate_requested: dec.hydrate_requested } : {}),
          project: dec.project, runtime: rtName, session_ref: req.session_ref, message_ref: req.message_ref, budget: dec.budget, from: req.from.kind, ...(req.paid ? { paid: req.paid } : {}),
        },
        detail: { restore: { files_total: report.files_total, files_restored: report.files_restored, bytes_restored: report.bytes_restored, skipped: report.skipped_by_hydration.length, probes, ms: Date.now() - t0 }, ...(failover ? { failover } : {}), ...(degraded.length ? { degraded_copies: degraded.length } : {}) },
      }), { nowMs });
      this.#handles.set(slug, { handle, runtime: rtName, gen });
      this.#bumpActivity(slug, nowMs);
      this.#grantBudget(slug, req.session_ref, dec.budget);
      if (degraded.length) await this.#log('copy_degraded', { slug, copies: degraded.map((d) => ({ adapter: d.adapter, class: d.class })) });
      await this.#log('woke', { slug, hydrate: dec.hydrate, runtime: rtName, degraded: degraded.length });
      return { handle, receipt, restoreReport: report };
    } catch (err) {
      // a crash of our own code, or a key that is missing / loose / gone: the agent never stays `waking` for it (recovery would clear it later; the door sees the truth now)
      if (!(err instanceof ReserveError) || ['no_shred_key', 'key_missing', 'key_perms'].includes(err.code)) {
        try { const cur = this.#entry(slug); if (cur.state === 'waking') await revert(); } catch { /* recovery will finish it */ }
      }
      throw err;
    }
  }

  #knownFromReport(report, entry) {
    const names = new Set(entry.known_projects ?? []);
    for (const p of [...(report.skipped_by_hydration ?? [])]) { const g = groupOfPath(p); if (g.startsWith('project:')) names.add(g); }
    if (report.project) names.add(report.project);
    return [...names].sort();
  }

  async #additive(slug, entry, req, dec, nowMs, t0) {
    // the agent is awake but holds less than this request needs (another door, or more depth): restore the missing groups
    // into a temp directory and add ONLY files the live sandbox does not have — live state is never overwritten
    const rtName = entry.runtime.adapter;
    const sdir = this.#sandboxDir(slug, entry.sandbox.gen);
    await assertInside(this.#paths.sandboxes, sdir);
    const tmp = await realpath(await mkTemp(this.#tmpDir, 'ohana-add-'));
    try {
      const dest = join(tmp, 'restored');
      const r = await restoreFromCopies({
        capsule: this.#capsule, adapters: this.#storage, agentRef: entry.agent_ref, head: entry.head, destDir: dest, hydrate: dec.hydrate, project: dec.project,
        expectedOwnerPub: this.#trustedOwnerPub(), openers: await this.#openersFor(entry), now: new Date(nowMs),
      });
      if (!r.ok || !r.report.ok) {
        if (r.kind === 'wrong_key') throw new ReserveError('wrong_key', 'the owner keys in use do not open this agent\'s capsule; nothing was changed');
        if (r.kind === 'unknown_project') throw new ReserveError('unknown_project', 'this agent has no such project pack');
        if (r.kind === 'tamper' || r.kind === 'probes') {
          const rec = await this.#quarantineLocked(slug, r.kind === 'tamper' ? 'tamper' : 'probes_failed', { from: 'active', attempts: r.attempts });
          throw new ReserveError('quarantined', 'a copy failed its integrity checks; the agent is paused for care', { receipt: rec });
        }
        throw new ReserveError(r.kind === 'unavailable' ? 'capsule_unavailable' : 'restore_failed', 'the missing part of the agent could not be restored');
      }
      const held = hydratedGroups(entry.sandbox);
      let added = 0;
      for (const f of await listTree(dest)) {
        if (f.path === RESTORE_REPORT || holdsGroup(held, groupOfPath(f.path))) continue;
        if (await readFileSafe(sdir, f.path, { maxBytes: 2 ** 31 - 1 })) continue;
        await writeFileSafe(sdir, f.path, await readFileSafe(dest, f.path, { maxBytes: 2 ** 31 - 1 }), { mode: f.mode & 0o100 ? 0o700 : 0o600 });
        added += 1;
      }
      const projects = [...new Set([...(entry.sandbox.projects ?? []), ...(dec.project ? [dec.project] : [])])];
      const hydrate = rankOf[dec.hydrate] > rankOf[entry.sandbox.hydrate] ? dec.hydrate : entry.sandbox.hydrate;
      const doorProjects = { ...(entry.sandbox.door_projects ?? {}), ...(req.door && dec.project ? { [req.door]: dec.project } : {}) };
      const known = this.#knownFromReport(r.report, entry);
      const receipt = await this.#commit(slug, (e) => {
        e.sandbox = { ...e.sandbox, hydrate, projects, door_projects: doorProjects };
        e.known_projects = known;
        e.last_activity = isoSecond(nowMs);
        e.wakes = [...(e.wakes ?? []), { id: req.id, t: nowMs }].filter((w) => w.t > nowMs - 86_400_000).slice(-WAKES_KEPT);
      }, () => ({
        type: 'woke', capsule_id: entry.head.capsule_id, capsule_seq: entry.head.seq, copies: r.attempts,
        wake: { request_id: req.id, door: req.door, face: req.face, hydrate: dec.hydrate, project: dec.project, runtime: rtName, session_ref: req.session_ref, message_ref: req.message_ref, budget: dec.budget, from: req.from.kind, additive: true, ...(req.paid ? { paid: req.paid } : {}) },
        detail: { restore: { files_total: r.report.files_total, files_restored: r.report.files_restored, bytes_restored: r.report.bytes_restored, skipped: r.report.skipped_by_hydration.length, probes: r.report.probes.map((p) => ({ id: p.id, ok: p.ok })), ms: Date.now() - t0 }, added_files: added },
      }), { nowMs });
      const handle = await this.#ensureHandle(entry);
      this.#bumpActivity(slug, nowMs);
      this.#grantBudget(slug, req.session_ref, dec.budget);
      return { handle, receipt, restoreReport: r.report, additive: true };
    } finally { await removeTree(tmp).catch(() => {}); }
  }

  async #behaviorProbesPass(entry, rt, handle, hydrate) {
    const res = await this.#behaviorProbes(entry, rt, handle, hydrate, null);
    return res.every((p) => p.ok);
  }

  async #behaviorProbes(entry, rt, handle, hydrate, project) {
    const out = [];
    for (const p of entry.behavior_probes ?? []) {
      if (rankOf[p.scope] > rankOf[hydrate]) continue;
      let ok = false;
      try {
        const res = await rt.ask(handle, { text: p.text, context: { actor: 'owner', door: null, face: null, project, session_ref: null, known_projects: entry.known_projects ?? [], probe: true }, budget: { max_turns: 1, max_ms: 20000, max_cost_cents: entry.policy.wake.budget.max_cost_cents } });
        const low = String(res?.text ?? '').toLowerCase();
        ok = p.expect.every((x) => low.includes(x.toLowerCase()));
      } catch { ok = false; }
      out.push({ id: `behavior:${p.id}`, ok });
    }
    return out;
  }

  // ═══════════════════════════════════════════════ ask / touch ═══════════════════════════════════════════════
  /**
   * Ask an awake agent. Visitor text is untrusted DATA: it is handed to the runtime as a separate value, never into a path, a
   * command or an instruction. Only `context.actor === 'owner'` (set by this process's caller, never read from the text) may
   * add facts or complete tasks. Budgets are hard: a spent budget gets a deterministic refusal and no runtime call.
   * @returns {{text:string, events:object[], refused:string|null, declined:string|null}}
   */
  async ask(slug, { text, context = {}, budget, signal } = {}) {
    await this.#ready();
    return this.#run(async () => {
      const entry = this.#entry(slug);
      if (entry.state !== 'active') throw new ReserveError('not_active', `${slug} is ${entry.state}; wake it first`, { state: entry.state });
      if (typeof text !== 'string' || text.length === 0 || text.length > 8000) throw new ReserveError('bad_ask', 'text must be a non-empty string of at most 8000 characters');
      if (!isPlainObject(context)) throw new ReserveError('bad_ask', 'context must be an object');
      const asked = this.#askBudget(budget);
      const ctx = this.#askContext(entry, context);
      this.#inflight.set(slug, (this.#inflight.get(slug) ?? 0) + 1);
      let letGo = () => {};
      try {
        const rt = this.#runtime(entry.runtime.adapter);
        const handle = await this.#ensureHandle(entry);
        const sess = `${slug}:${ctx.session_ref ?? '_'}`;
        const pol = entry.policy.wake.budget;
        const granted = this.#grants.get(sess) ?? pol;
        const eff = {};
        for (const k of ['max_turns', 'max_ms', 'max_cost_cents']) eff[k] = Math.min(asked[k] ?? granted[k], granted[k], pol[k]);
        const u = this.#usage.get(sess) ?? { turns: 0, ms: 0, cost: 0 };
        const refuse = (code, window = null) => ({ text: this.#withMarker(window ? REFUSAL_WINDOW[window] : REFUSAL[code], entry), events: [], refused: code, declined: null, usage: null, ...(window ? { window } : {}) });
        if (u.turns >= eff.max_turns) return refuse('budget_turns');
        if (u.ms >= eff.max_ms) return refuse('budget_time');
        if (eff.max_cost_cents > 0 && u.cost >= eff.max_cost_cents) return refuse('budget_cost');
        // RES-5: and then the agent-wide caps — a session id is the visitor's to choose, so the per-session budget alone caps nothing
        const caps = agentCaps(entry.policy.wake);
        const spent = this.#windowSpend(entry, this.#now());
        let room = { ms: Infinity, cost: Infinity };
        for (const w of ['hour', 'day']) {
          const c = caps[w];
          const s = spent[w];
          const hit = s.turns >= c.max_turns ? 'budget_turns' : s.ms >= c.max_ms ? 'budget_time' : (c.max_cost_cents > 0 && s.cost >= c.max_cost_cents) ? 'budget_cost' : null;
          if (hit) { await this.#logCapOnce(slug, hit, w); return refuse(hit, w); }
          room = { ms: Math.min(room.ms, c.max_ms - s.ms), cost: Math.min(room.cost, c.max_cost_cents - s.cost) };
        }
        // admitted: hold one turn from here (the check and this line share one tick) until the spend is counted
        this.#admitted.set(slug, (this.#admitted.get(slug) ?? 0) + 1);
        let held = true;
        letGo = () => { if (held) { held = false; this.#admitted.set(slug, Math.max(0, (this.#admitted.get(slug) ?? 1) - 1)); } };
        const count = async (d) => { letGo(); await this.#recordSpend(slug, d); }; // (recordSpend puts the spend in `#unspent` before its first await)
        const remainingMs = Math.max(1, Math.min(eff.max_ms - u.ms, room.ms));
        const t0 = Date.now();
        let res;
        try {
          const signals = [AbortSignal.timeout(remainingMs), ...(signal instanceof AbortSignal ? [signal] : [])];
          res = await this.#withTimeout(rt.ask(handle, { text, context: ctx, budget: { max_turns: 1, max_ms: remainingMs, max_cost_cents: Math.min(eff.max_cost_cents - u.cost, room.cost) }, signal: AbortSignal.any(signals) }), remainingMs);
        } catch (err) {
          // every model call that was attempted is a turn against the agent-wide caps, answered or not
          if (err?.code === 'timeout') { this.#usage.set(sess, { ...u, turns: u.turns + 1, ms: u.ms + remainingMs }); await count({ turns: 1, ms: remainingMs, cost: 0 }); return refuse('budget_time'); }
          await this.#log('ask_failed', { slug, code: err?.code ?? 'runtime_error' });
          await count({ turns: 1, ms: Date.now() - t0, cost: 0 });
          if (err?.code === 'budget_too_small' || err?.code === 'budget_unpriced') return refuse('budget_cost');
          return refuse('runtime_error');
        }
        const usage = res?.usage ?? {};
        const spentMs = Math.min(86_400_000, isInt(usage.ms, 0) ? usage.ms : Date.now() - t0);
        const spentCost = Number.isFinite(usage.cost_cents) && usage.cost_cents > 0 ? Math.min(usage.cost_cents, 1_000_000) : 0; // a runtime's report can raise the spend, never lower it (RES-8)
        this.#usage.set(sess, { turns: u.turns + 1, ms: u.ms + spentMs, cost: u.cost + spentCost });
        this.#cap(this.#usage);
        await count({ turns: 1, ms: spentMs, cost: spentCost });
        const events = (Array.isArray(res?.events) ? res.events : []).filter((e) => e && typeof e.type === 'string').map((e) => ({ type: e.type, ref: String(e.ref ?? '').slice(0, 1024), hash: e.hash ?? null }));
        await this.#recordGrowth(entry, events);
        const nowMs = this.#now();
        this.#bumpActivity(slug, nowMs);
        // `refused` is ONLY the Reserve's own deterministic refusal (budget_*, runtime_error): a bell relays it as a note, never as an answer.
        // `declined` is the agent politely not answering (unknown · owner_only · other_door …): that text IS the answer.
        return { text: this.#withMarker(String(res?.text ?? ''), entry), events, refused: null, declined: res?.refused ?? null, usage: { turns: 1, ms: spentMs, cost_cents: spentCost } };
      } finally { letGo(); this.#inflight.set(slug, Math.max(0, (this.#inflight.get(slug) ?? 1) - 1)); }
    });
  }

  /** What this agent has spent in the rolling hour and day: the registry's persisted buckets + spend not yet written + the asks admitted and still running in this process (one turn each). */
  #windowSpend(entry, nowMs) {
    const t = windowTotals([...readBuckets(entry.spend), ...(this.#spendFlushing.get(entry.slug) ?? []), ...(this.#unspent.get(entry.slug) ?? [])], nowMs);
    const others = { turns: this.#admitted.get(entry.slug) ?? 0, ms: 0, cost: 0 };
    return { hour: addTotals(t.hour, others), day: addTotals(t.day, others) };
  }

  /**
   * Count one ask's spend (RES-5): in memory at once (the very next ask sees it), in the registry right away when nothing was written for 2 s and otherwise at most
   * every 2 s (a burst of asks is not a burst of fsyncs); `close()` writes what is left. A failed write stays in memory and keeps counting — the cap does not open
   * because a disk write failed. A crash loses at most the last 2 s of the count.
   */
  async #recordSpend(slug, d) {
    const list = this.#unspent.get(slug) ?? [];
    const t = bucketOf(this.#now());
    const cur = list.find((b) => b.t === t);
    if (cur) Object.assign(cur, { turns: cur.turns + d.turns, ms: cur.ms + d.ms, cost: cur.cost + d.cost }); else list.push({ t, ...d });
    this.#unspent.set(slug, list);
    if (Date.now() - (this.#spendFlushedAt.get(slug) ?? 0) >= SPEND_FLUSH_MS) await this.#flushSpend(slug);
    else if (!this.#spendTimers.has(slug)) {
      const timer = setTimeout(() => { this.#spendTimers.delete(slug); this.#flushSpend(slug).catch(() => {}); }, SPEND_FLUSH_MS);
      timer.unref?.();
      this.#spendTimers.set(slug, timer);
    }
  }

  async #flushSpend(slug) {
    const list = this.#unspent.get(slug);
    if (!list?.length) return;
    this.#unspent.delete(slug);
    this.#spendFlushing.set(slug, list); // still counted while the write is under way
    this.#spendFlushedAt.set(slug, Date.now());
    try {
      await this.#reg.updateAgent(slug, (e) => { for (const b of list) e.spend = addSpend(e.spend, b.t * 300_000, b); });
      this.#spendFlushing.delete(slug);
    } catch (err) {
      this.#spendFlushing.delete(slug);
      const now = this.#unspent.get(slug) ?? [];
      for (const b of list) { const cur = now.find((x) => x.t === b.t); if (cur) Object.assign(cur, { turns: cur.turns + b.turns, ms: cur.ms + b.ms, cost: cur.cost + b.cost }); else now.push(b); }
      this.#unspent.set(slug, now);
      await this.#log('spend_record_failed', { slug, code: err?.code ?? 'error' });
    }
  }

  /** One log line per agent, cap and window per five minutes: a flood of refused asks must not become a flood of log lines. */
  async #logCapOnce(slug, code, window) {
    const key = `${slug}:${code}:${window}`;
    const bucket = Math.floor(this.#now() / 300_000);
    if (this.#capLogged.get(key) === bucket) return;
    this.#capLogged.set(key, bucket);
    this.#cap(this.#capLogged, 1000);
    await this.#log('ask_refused', { slug, code, window });
  }

  /** RES-7: only finite, non-negative numbers lower a budget. NaN, strings, objects and negatives used to turn the caps off (Math.min(NaN, …) is NaN). */
  #askBudget(b) {
    if (b === undefined || b === null) return {};
    if (!isPlainObject(b)) throw new ReserveError('bad_ask', 'budget must be an object');
    const out = {};
    for (const k of ['max_turns', 'max_ms', 'max_cost_cents']) {
      if (b[k] === undefined) continue;
      if (typeof b[k] !== 'number' || !Number.isFinite(b[k]) || b[k] < 0) throw new ReserveError('bad_ask', `budget.${k} must be a finite, non-negative number`);
      out[k] = b[k];
    }
    return out;
  }

  #askContext(entry, c) {
    const door = typeof c.door === 'string' && DOOR_RE.test(c.door) ? c.door : null;
    const face = typeof c.face === 'string' && FACE_RE.test(c.face) ? c.face : null;
    const session_ref = typeof c.session_ref === 'string' && /^[0-9a-f]{64}$/.test(c.session_ref) ? c.session_ref : null;
    // a visitor's scope is the pack of the door it came through — never another door's, whatever the caller passes
    let project = typeof c.project === 'string' && PROJECT_RE.test(c.project) ? c.project : null;
    const known = entry.known_projects ?? [];
    const dp = entry.sandbox?.door_projects;
    if (!project && door) project = (dp && Object.hasOwn(dp, door) ? dp[door] : null) ?? (known.includes(`project:${door}`) ? `project:${door}` : null);
    if (c.actor !== 'owner' && project && !(door && (project === `project:${door}` || entry.policy.wake.allowed_projects.includes(project)))) project = null;
    return { actor: c.actor === 'owner' ? 'owner' : 'visitor', door, face, project, session_ref, known_projects: entry.known_projects ?? [], probe: c.probe === true };
  }

  #withMarker(text, entry) {
    const m = honestMarker(entry.name);
    return text.includes(m) ? text : `${text.replace(/\s+$/, '')}\n${m}`;
  }

  #withTimeout(p, ms) {
    let t;
    const timeout = new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'timeout' })), ms); });
    p.catch(() => {});
    return Promise.race([p, timeout]).finally(() => clearTimeout(t));
  }

  async #recordGrowth(entry, events) {
    const items = events.filter((e) => GROWTH_TYPES.includes(e.type));
    if (!items.length) return;
    const gen = entry.sandbox?.gen;
    const dir = this.#sandboxDir(entry.slug, gen);
    await this.#ledgerMutex.run(entry.slug, () => appendLedger(dir, items, isoSecond(this.#now())));
  }

  /** Mark an agent as just used (the idle timer for `tick`). Fire-and-forget safe: persistence failures are logged, never thrown. */
  touch(slug, { now } = {}) {
    const ms = now === undefined ? this.#now() : toMs(now);
    this.#entry(slug);
    this.#activity.set(slug, ms);
    return this.#reg.updateAgent(slug, (e) => { if (e.state === 'active') e.last_activity = isoSecond(ms); }).catch(async (err) => { await this.#log('touch_failed', { slug, code: err?.code ?? 'error' }); });
  }

  // ═══════════════════════════════════════════════ tick ═══════════════════════════════════════════════
  /**
   * The idle timer. A plain function of the registry and the clock: it never calls a model, never reclaims (no approval is ever
   * passed from here), and skips an agent whose last rest failed until a back-off has passed. Returns the receipts it wrote.
   */
  async tick(now) {
    await this.#ready();
    return this.#run(async () => {
      const nowMs = now === undefined ? this.#now() : toMs(now);
      await this.recover();
      // memory in thirds v0.2: a put that reached a quorum but not every side of the triangle is finished here (storage-thirds.mjs completePending) — a write, never a removal; the outcome is logged
      for (const a of this.#storage) {
        if (typeof a.completePending !== 'function') continue;
        try { const r = await a.completePending(); if (r.completed.length || r.still_pending.length || r.superseded.length) await this.#log('pending_completed', { adapter: a.name, completed: r.completed.length, still_pending: r.still_pending.length, superseded: r.superseded.length }); } catch (err) { await this.#log('pending_complete_failed', { adapter: a.name, code: err?.code ?? 'error' }); }
      }
      const receipts = [];
      const data = this.#reg.readSync();
      for (const slug of Object.keys(data?.agents ?? {}).sort()) {
        const e = data.agents[slug];
        // the anchor duty (lane hiero): owed anchors of ANY agent in ANY state are retried / verified here, under the agent's ANCHOR lock (never its operation lock — a wake or a rest
        // is never behind the tick's network waits, PAʻA L4-2), never blocking the rest of the tick and never issuing a receipt
        if (this.#anchors || e.anchor) {
          let alock = null;
          try { alock = await this.#anchorLock(slug); } catch { alock = null; }
          if (alock) { try { await this.#retryAnchors(slug, e); } catch (err) { await this.#log('anchor_retry_skip', { slug, code: err?.code ?? 'error' }); } finally { await alock.release(); } }
        }
        if (e.state === 'resting' && e.policy.rest.cold_after_s !== null && nowMs - Date.parse(e.state_since) > e.policy.rest.cold_after_s * 1000) {
          try { await this.cool(slug); } catch (err) { await this.#log('tick_skip', { slug, code: err?.code ?? 'error' }); }
          continue;
        }
        // FORGET (spec/thirds-0.2.md §3): the cooling clock is the Reserve's OWN (`this.#now()`), never tick's `now` — that argument drives the idle timer only (PAʻA TRI-1)
        if (e.state === 'forgetting' && e.forget && this.#now() >= Date.parse(e.forget.cooling_until)) {
          try { receipts.push(await this.#completeForget(slug, 'tick')); } catch (err) { await this.#log('tick_skip', { slug, code: err?.code ?? 'error' }); }
          continue;
        }
        // a forgotten agent whose second phase is owed (the key still in the vault after a crash between phases, or its `forgotten` receipt not yet anchored) is finished here, every tick, until done
        if (e.state === 'forgotten') {
          try { await this.#finishForgotten(slug); } catch (err) { await this.#log('tick_skip', { slug, code: err?.code ?? 'error' }); }
          continue;
        }
        if (e.state !== 'active') continue;
        const last = Math.max(this.#activity.get(slug) ?? 0, Date.parse(e.last_activity ?? e.state_since));
        if (!(nowMs - last > e.policy.rest.idle_s * 1000)) continue;
        if (e.rest_failed_at && nowMs - Date.parse(e.rest_failed_at) < Math.max(e.policy.rest.idle_s, REST_BACKOFF_MIN_S) * 1000) continue;
        let lock;
        try { lock = await this.#lock(slug, 0); } catch { await this.#log('tick_skip', { slug, code: 'busy' }); continue; }
        try { receipts.push(await this.#restLocked(slug, { now: nowMs })); } catch (err) { await this.#log('tick_skip', { slug, code: err?.code ?? 'error' }); } finally { await lock.release(); }
      }
      return receipts;
    });
  }

  // ═══════════════════════════════════════════════ drill / failover / lifecycle ops ═══════════════════════════════════════════════
  /**
   * Drills (spec §9). `kind`:
   *  · "restore" (default) — restore the latest capsule into a clean temp dir, compare, run every probe. Needs the owner's key. ONLY a passing
   *    restore drill sets last_restore_verified_at.
   *  · "ciphertext" — signed header, every chunk hash, retrieval from each copy, provider proof/runway. Needs no decryption key. Never sets last_restore_verified_at.
   *  · "canary" — the whole pipeline on a synthetic capsule made with throwaway keys, on every storage adapter; pass `null` as the slug. Never touches
   *    any registered agent's key and never sets last_restore_verified_at.
   * Every drill receipt says which kind it was: receipt.drill.kind.
   */
  async drill(slug, { kind = 'restore', now } = {}) {
    if (!DRILL_KINDS.includes(kind)) throw new ReserveError('bad_drill', `drill kind must be one of ${DRILL_KINDS.join(', ')}`);
    await this.#ready();
    return this.#run(async () => {
      if (kind === 'canary') return this.#canary(slug, now);
      if (kind === 'restore') this.#needDecrypt('a restore drill');
      assertSlug(slug);
      const lock = await this.#lock(slug);
      try {
        const entry = this.#entry(slug);
        if (!entry.head) throw new ReserveError('no_capsule', 'there is no capsule to drill yet; rest the agent first');
        if (['retired', 'forgotten', 'preparing_rest', 'verifying', 'waking'].includes(entry.state)) throw new ReserveError('not_drillable', `cannot drill an agent that is ${entry.state}`, { state: entry.state });
        const nowMs = now === undefined ? this.#now() : toMs(now);
        const d = kind === 'restore'
          ? await runDrill({
            capsule: this.#capsule, adapters: this.#storage, agentRef: entry.agent_ref, head: entry.head, expectedOwnerPub: this.#trustedOwnerPub(), openers: await this.#openersFor(entry),
            tmpRoot: this.#tmpDir, sandboxRoot: this.#paths.sandboxes, probes: entry.probes, minCopies: entry.policy.rest.min_copies,
          })
          : await ciphertextDrill({
            capsule: this.#capsule, adapters: this.#storage, agentRef: entry.agent_ref, head: entry.head, expectedOwnerPub: this.#trustedOwnerPub(), tmpRoot: this.#tmpDir, minCopies: entry.policy.rest.min_copies,
          });
        // an agent that is asleep and cannot be restored safely is paused for care; an awake agent keeps serving (its live sandbox is fine)
        const asleep = ['resting', 'cold'].includes(entry.state);
        const noIntactCopy = d.copies.length > 0 && d.copies.every((c) => !c.ok) && d.copies.some((c) => c.class === 'integrity');
        const alarm = !d.ok && asleep && (kind === 'restore' ? (d.reasons.some((r) => r === 'restore_failed:tamper') || d.reasons.includes('probes_failed') || noIntactCopy) : noIntactCopy);
        const reason = d.reasons.includes('probes_failed') ? 'probes_failed' : 'tamper';
        const receipt = await this.#commit(slug, (e) => {
          if (kind === 'restore' && d.ok) e.last_restore_verified_at = isoSecond(nowMs); // the ONLY place this field is ever set by a drill
          if (alarm) { e.quarantine = { reason, since: isoSecond(nowMs), from: e.state }; e.state = 'quarantined'; e.state_since = isoSecond(nowMs); }
        }, { type: 'drill', capsule_id: entry.head.capsule_id, capsule_seq: entry.head.seq, copies: d.copies, drill: d.drill, detail: d.ok ? null : { reasons: d.reasons } }, { nowMs });
        await this.#log('drill', { slug, kind, ok: d.ok, reasons: d.reasons });
        return receipt;
      } finally { await lock.release(); }
    });
  }

  async #canary(slug, now) {
    if (slug !== undefined && slug !== null) throw new ReserveError('bad_drill', 'a canary drill is not about any agent: pass null as the slug');
    const lock = await acquireLock(join(this.#paths.locks, '_canary.lock'), { waitMs: 30000 });
    try {
      const nowMs = now === undefined ? this.#now() : toMs(now);
      const r = await canaryDrill({ capsule: this.#capsule, adapters: this.#storage, tmpRoot: this.#tmpDir, nowMs, minCopies: this.#storage.length });
      await appendLine(join(this.#paths.receipts, '_canary.jsonl'), receiptLine(r.receipt));
      await this.#log('canary', { ok: r.ok, reasons: r.reasons });
      return r.receipt;
    } finally { await lock.release(); }
  }

  /**
   * The blackout button: restore the agent (core/project) onto another runtime adapter and say so. If the current runtime is
   * still healthy and the agent is awake, it rests first (graceful: nothing is lost); otherwise it restores from the last capsule and
   * the receipt reports how many growth events were not in it. The old sandbox is kept, never reclaimed.
   */
  async failover(slug, { toRuntime, hydrate = 'project', project = null, graceful = true } = {}) {
    await this.#ready();
    return this.#run(async () => {
      this.#needDecrypt('failover');
      assertSlug(slug);
      this.#runtime(toRuntime);
      const lock = await this.#lock(slug);
      try {
        let entry = this.#entry(slug);
        if (['retired', 'quarantined', 'forgetting', 'forgotten', 'preparing_rest', 'verifying', 'waking'].includes(entry.state)) throw new ReserveError('not_failoverable', `cannot fail over an agent that is ${entry.state}`, { state: entry.state });
        const fromRuntime = entry.runtime.adapter;
        let mode = 'wake';
        let unsnapshotted = 0;
        if (entry.state === 'active') {
          const handle = this.#handles.get(slug)?.handle ?? null;
          let healthy = false;
          if (graceful && handle) { try { healthy = (await this.#runtime(fromRuntime).health(handle))?.ok === true; } catch { healthy = false; } }
          if (healthy) {
            const r = await this.#restLocked(slug, {});
            if (r.type !== 'rested') throw new ReserveError('failover_rest_failed', 'the agent could not rest cleanly before the switch; nothing was changed');
            mode = 'graceful';
          } else {
            mode = 'blackout';
            const sdir = this.#sandboxDir(slug, entry.sandbox.gen);
            try { const l = await readLedger(sdir); unsnapshotted = l.ok ? l.events.filter((ev) => ev.seq > (entry.growth?.committed_seq ?? 0)).length : 0; } catch { unsnapshotted = 0; }
            if (handle) { await this.#runtime(fromRuntime).stop(handle).catch(() => {}); this.#handles.delete(slug); }
          }
          entry = this.#entry(slug);
        }
        if (!entry.head) throw new ReserveError('no_capsule', 'this agent has no capsule to fail over from');
        const req = validateWakeRequest({
          spec: WAKE_SPEC, id: hexId(this.#rng, 8), ts: isoSecond(this.#now()), agent: slug, from: { kind: 'owner', id: 'failover' }, door: null, face: null, session_ref: null,
          project: hydrate === 'project' ? project : null, hydrate, budget: null, message_ref: null, paid: null,
        });
        const nowMs = this.#now();
        const dec = decideWake({ req, entry, nowMs });
        if (!dec.ok) throw new ReserveError(dec.code, dec.message);
        const out = await this.#restoreWake(slug, entry, req, dec, nowMs, Date.now(), toRuntime, { from_runtime: fromRuntime, mode, unsnapshotted_growth_events: unsnapshotted });
        await this.#log('failover', { slug, from: fromRuntime, to: toRuntime, mode });
        return { handle: out.handle, receipt: out.receipt, restoreReport: out.restoreReport };
      } finally { await lock.release(); }
    });
  }

  /** Owner/alarm: pause an agent for care. No wake, no rest, until the owner clears it. */
  async quarantine(slug, { reason = 'owner' } = {}) {
    await this.#ready();
    return this.#run(async () => {
      assertSlug(slug);
      const lock = await this.#lock(slug);
      try { return await this.#quarantineLocked(slug, String(reason).slice(0, 60), {}); } finally { await lock.release(); }
    });
  }

  async #quarantineLocked(slug, reason, extra = {}, { snapshot } = {}) {
    const entry = this.#entry(slug);
    const nowMs = this.#now();
    const from = extra.from ?? entry.state;
    const h = this.#handles.get(slug);
    if (h) { await this.#runtime(entry.runtime.adapter).stop(h.handle).catch(() => {}); this.#handles.delete(slug); }
    const receipt = await this.#commit(slug, (e) => {
      assertTransition(e.state, 'quarantined');
      e.state = 'quarantined';
      e.state_since = isoSecond(nowMs);
      e.quarantine = { reason, since: isoSecond(nowMs), from: extra.wasWaking && snapshot ? snapshot.state : from };
      delete e.waking;
      delete e.rest_op;
      if (e.pending?.capsule_id) e.orphans = [...(e.orphans ?? []), { seq: e.pending.seq, capsule_id: e.pending.capsule_id, ts: isoSecond(nowMs) }].slice(-20);
      delete e.pending;
    }, { type: 'quarantined', capsule_id: entry.head?.capsule_id ?? null, capsule_seq: entry.head?.seq ?? null, copies: (extra.attempts ?? []).map((a) => ({ adapter: a.adapter, ok: a.ok, ...(a.class ? { class: a.class } : {}) })), detail: { reason, from } }, { nowMs });
    await this.#log('quarantined', { slug, reason });
    return receipt;
  }

  /** The owner clears a quarantine: back to `resting` (needs a capsule) or `active` (needs a live sandbox whose probes pass now). */
  async clear(slug, { to = 'resting', note } = {}) {
    await this.#ready();
    return this.#run(async () => {
      assertSlug(slug);
      const lock = await this.#lock(slug);
      try {
        const entry = this.#entry(slug);
        if (entry.state !== 'quarantined') throw new ReserveError('not_quarantined', 'only a quarantined agent can be cleared');
        if (!['resting', 'active'].includes(to)) throw new ReserveError('bad_clear', 'clear() goes to "resting" or "active"');
        const nowMs = this.#now();
        let sandbox = null;
        if (to === 'resting') {
          if (!entry.head) throw new ReserveError('no_capsule', 'there is no verified capsule to rest on; clear to "active" instead');
        } else {
          const gen = entry.sandbox_gen;
          const dir = this.#sandboxDir(slug, gen);
          const pr = gen ? await runProbes(dir, entry.probes).catch(() => []) : [];
          if (!gen || pr.length === 0 || pr.some((p) => !p.ok)) throw new ReserveError('probes_failed', 'the live sandbox does not pass its probes, so the agent cannot be marked active');
          sandbox = { gen, hydrate: entry.sandbox?.hydrate ?? 'full', projects: entry.sandbox?.projects ?? [], door_projects: entry.sandbox?.door_projects ?? {} };
        }
        const receipt = await this.#commit(slug, (e) => {
          assertTransition(e.state, to);
          e.state = to; e.state_since = isoSecond(nowMs); delete e.quarantine; e.sandbox = to === 'active' ? sandbox : null;
          if (to === 'active') e.last_activity = isoSecond(nowMs);
        }, { type: 'cleared', capsule_id: entry.head?.capsule_id ?? null, capsule_seq: entry.head?.seq ?? null, detail: { to, ...(note ? { note: String(note).slice(0, 200) } : {}) } }, { nowMs });
        return receipt;
      } finally { await lock.release(); }
    });
  }

  /** resting → cold (only archival copies are expected to remain; a wake will take longer). A state label, not a deletion. */
  async cool(slug) {
    await this.#ready();
    return this.#run(async () => {
      assertSlug(slug);
      await this.#transition(slug, 'cold', null);
      await this.#log('cooled', { slug });
      return this.state(slug);
    });
  }

  /** Retire an agent for good (terminal). Lineage and receipts remain. Needs the owner's approval object. */
  async retire(slug, { approval } = {}) {
    await this.#ready();
    return this.#run(async () => {
      assertSlug(slug);
      if (!isPlainObject(approval) || approval.by !== 'owner') throw new ReserveError('bad_approval', 'retire needs { approval: { by: "owner" } }');
      const lock = await this.#lock(slug);
      try {
        const entry = this.#entry(slug);
        const nowMs = this.#now();
        const receipt = await this.#commit(slug, (e) => { assertTransition(e.state, 'retired'); e.state = 'retired'; e.state_since = isoSecond(nowMs); }, { type: 'retired', capsule_id: entry.head?.capsule_id ?? null, capsule_seq: entry.head?.seq ?? null, detail: { by: 'owner' } }, { nowMs });
        return receipt;
      } finally { await lock.release(); }
    });
  }

  // ═══════════════════════════════════════════════ forget (memory in thirds v0.2 · spec/thirds-0.2.md §3) ═══════════════════════════════════════════════
  /**
   * FORGET by crypto-shredding — the one irreversible act, so ALL THREE key-holders (steward · agent · witness, spec/thirds-0.1.md §2) sign it and a cooling period runs.
   * `shares` are the three holders' signed shares (forget.mjs signForgetShare) for one fresh request id, each FRESH: its `ts` within ±300 s of the Reserve's own clock
   * (`share_stale` otherwise). The agent must be at rest and registered `forgettable` (its capsules are wrapped for its own shred key alone). → the `forget_pending`
   * receipt; the agent is `forgetting` (no wake) until completeForget() or cancelForget(). THE CLOCK IS THE RESERVE'S: no caller names the time (PAʻA review TRI-1,
   * 21 Dec 2026 — a `now` argument let the steward skip the cooling period); the cooling period is measured by `createReserve({ clock })` and nothing else.
   * `forget_seen` keeps the last 200 request ids (a cancelled or completed request is never replayed; with the ±300 s freshness rule an old set is unusable anyway — the list is the belt).
   * Nothing on any network is touched, now or later: Swarm cannot delete; Filecoin and Storj only lapse when unpaid — forgetting destroys the KEY, never a byte of a copy.
   */
  async forget(slug, { shares } = {}) {
    await this.#ready();
    return this.#run(async () => {
      assertSlug(slug);
      const lock = await this.#lock(slug);
      try {
        const entry = this.#entry(slug);
        if (!['resting', 'cold'].includes(entry.state)) throw new ReserveError('not_resting', `only a resting agent can be forgotten (it is ${entry.state}); rest it first — or, if a forget is already running, cancel or let it complete`, { state: entry.state });
        if (!entry.shred_key) throw new ReserveError('not_forgettable', 'this agent was not registered forgettable: its capsules are wrapped for the owner\'s recovery key (and passphrase), which the Reserve cannot destroy for one agent alone — a forgettable agent is registered with forgettable: true and gets its own shred key');
        const holders = this.#holdersOf(entry);
        if (!holders) throw new ReserveError('holders_missing', 'forgetting needs the three key-holders: the steward (the owner key) and, registered with the agent, the agent\'s key and a witness\'s key (holders: { agent, witness })');
        const nowMs = this.#now(); // the cooling clock is the Reserve's — never a caller's (PAʻA TRI-1)
        const v = checkForgetShares({ shares, holders, agentRef: entry.agent_ref, nowMs });
        if (!v.ok) throw new ReserveError('forget_refused', `the forget is refused (${v.reason}${v.missing ? ': missing ' + v.missing.join(', ') : ''}) — forgetting needs ALL THREE key-holders: steward, agent, witness, each a different key, each share signed within 300 s of now`, { reason: v.reason, ...(v.missing ? { missing: v.missing } : {}), ...(v.role ? { role: v.role } : {}) });
        if ((entry.forget_seen ?? []).includes(v.request_id)) throw new ReserveError('replayed_request', 'this forget request id has already been used: a cancelled or completed forget cannot be replayed — the holders sign a new request');
        const until = coolingUntil(nowMs, FORGET_COOLING_DAYS);
        const receipt = await this.#commit(slug, (e) => {
          assertTransition(e.state, 'forgetting');
          e.forget = { request_id: v.request_id, requested_at: isoSecond(nowMs), cooling_until: until, cooling_days: FORGET_COOLING_DAYS, from: e.state, by: v.by, shares: shares.map((x) => ({ role: x.role, signer: x.signer, ts: x.ts, id: sha256Hex(JSON.stringify(x)) })) };
          e.forget_seen = [...(e.forget_seen ?? []), v.request_id].slice(-200);
          e.state = 'forgetting';
          e.state_since = isoSecond(nowMs);
        }, { type: 'forget_pending', capsule_id: entry.head?.capsule_id ?? null, capsule_seq: entry.head?.seq ?? null, detail: { request_id: v.request_id, by: v.by, holders, cooling_days: FORGET_COOLING_DAYS, cooling_until: until, what_happens: 'at cooling_until every wrap of this agent\'s data key is destroyed (the vault file, the registry\'s public half); the sealed bytes stay on the networks as noise; any ONE holder may cancel until then and nothing is lost' } }, { nowMs });
        this.#shredKeys.delete(slug); // no cached key outlives the decision: the file is the truth from here on
        await this.#log('forget_pending', { slug, request_id: v.request_id, cooling_until: until });
        return receipt;
      } finally { await lock.release(); }
    });
  }

  /**
   * ANY ONE holder cancels a forget during its cooling period with a signed `cancel` share for the same request → `forget_cancelled`; the agent goes back where it was
   * (resting or cold). Nothing was lost — and that is checked, not assumed: a cancel while the shred key file is already GONE is refused `key_gone` (PAʻA TRI-3: a keyless
   * agent must never come back as a living one); such an agent can only be completed. The clock is the Reserve's.
   */
  async cancelForget(slug, { share } = {}) {
    await this.#ready();
    return this.#run(async () => {
      assertSlug(slug);
      const lock = await this.#lock(slug);
      try {
        const entry = this.#entry(slug);
        if (entry.state !== 'forgetting' || !entry.forget) throw new ReserveError('not_forgetting', `no forget is running for this agent (it is ${entry.state})`, { state: entry.state });
        const holders = this.#holdersOf(entry);
        const nowMs = this.#now();
        const v = checkCancelShare({ share, holders, agentRef: entry.agent_ref, requestId: entry.forget.request_id, nowMs });
        if (!v.ok) throw new ReserveError('cancel_refused', `the cancel is refused (${v.reason}) — one signed cancel share by any of the three holders, for this request, signed within 300 s of now`, { reason: v.reason });
        if (!(await hasAgentShredKey(this.#dir, slug))) throw new ReserveError('key_gone', 'this agent\'s shred key file is already gone: there is nothing to go back to — a keyless agent is never returned to rest; the forget can only complete', { request_id: entry.forget.request_id });
        const back = entry.forget.from;
        const receipt = await this.#commit(slug, (e) => {
          assertTransition(e.state, back);
          e.state = back;
          e.state_since = isoSecond(nowMs);
          delete e.forget;
        }, { type: 'forget_cancelled', capsule_id: entry.head?.capsule_id ?? null, capsule_seq: entry.head?.seq ?? null, detail: { request_id: entry.forget.request_id, cancelled_by: v.role, back_to: back, nothing_lost: true } }, { nowMs });
        await this.#log('forget_cancelled', { slug, request_id: entry.forget.request_id, by: v.role });
        return receipt;
      } finally { await lock.release(); }
    });
  }

  /**
   * The end of the cooling period — the owner's hand (tick() takes the same road with `completed_by: 'tick'`). TWO PHASES (PAʻA TRI-3 + TRI-7):
   *   1. the `forgotten` receipt is COMMITTED first (state `forgotten`, `shred_key.destruction: 'pending'`) and anchored like every receipt — the anchor is evidence, not a
   *      gate: a failure is recorded in the entry and retried by tick() until it stands;
   *   2. THEN the shred key is destroyed (the 0600 vault file overwritten with random bytes and unlinked; the registry keeps only the kid) — idempotently, and again on
   *      every tick() while the file is still there, so a crash between the phases leaves a forgotten agent with an owed destruction, never a destroyed key with no record.
   * Every wrap of every data key of this agent dies with the file; the agent is `forgotten` (no wake). The networks are never touched: the receipt lists what each copy
   * still holds — noise now — and names the owner's own mirrors as the owner's to wipe by hand (law L5: the kit deletes no stored object). Before the cooling period has
   * passed → `cooling`; the clock is the Reserve's own, no caller names the time (TRI-1).
   */
  async completeForget(slug) {
    await this.#ready();
    return this.#run(() => this.#completeForget(slug, 'owner'));
  }

  async #completeForget(slug, completedBy) {
    assertSlug(slug);
    const lock = await this.#lock(slug);
    try {
      const entry = this.#entry(slug);
      if (entry.state !== 'forgetting' || !entry.forget) throw new ReserveError('not_forgetting', `no forget is running for this agent (it is ${entry.state})`, { state: entry.state });
      const nowMs = this.#now(); // the cooling clock is the Reserve's — never the caller's (PAʻA TRI-1)
      if (nowMs < Date.parse(entry.forget.cooling_until)) throw new ReserveError('cooling', `the cooling period runs until ${entry.forget.cooling_until}; any holder may still cancel`, { cooling_until: entry.forget.cooling_until });
      // what every copy still holds (read-only): the triangle's sides stay as they are, the owner's places are named for the owner's hands
      const prefix = `capsules/${entry.agent_ref}`;
      const copies = [];
      for (const a of this.#storage) {
        if (typeof a.mirrorsHolding === 'function') { copies.push({ adapter: a.name, kind: a.kind, triangle: 'untouched', mirrors: await a.mirrorsHolding(prefix).catch(() => []) }); continue; }
        let n = null;
        try { n = (await a.list(prefix)).length; } catch { n = null; }
        copies.push({ adapter: a.name, kind: a.kind, objects: n, note: 'the owner\'s copy: noise now — wipe it by hand to save space; the kit holds no deletion verb (law L5)' });
      }
      const h = this.#handles.get(slug);
      if (h) { await this.#runtime(entry.runtime.adapter).stop(h.handle).catch(() => {}); this.#handles.delete(slug); }
      const kid = entry.shred_key?.kid ?? null;
      const present = await hasAgentShredKey(this.#dir, slug);
      // PHASE 1 — the record: the receipt is written (and anchored, evidence not gate) while the key still exists; the registry says the destruction is owed
      const receipt = await this.#commit(slug, (e) => {
        assertTransition(e.state, 'forgotten');
        e.state = 'forgotten';
        e.state_since = isoSecond(nowMs);
        e.shred_key = { kid, destruction: 'pending' };
        e.forgotten = { at: isoSecond(nowMs), request_id: e.forget.request_id, by: e.forget.by, completed_by: completedBy, key_destruction: 'pending' };
        delete e.forget;
        e.sandbox = null;
      }, { type: 'forgotten', capsule_id: entry.head?.capsule_id ?? null, capsule_seq: entry.head?.seq ?? null, detail: {
        request_id: entry.forget.request_id, requested_at: entry.forget.requested_at, completed_at: isoSecond(nowMs), completed_by: completedBy, by: entry.forget.by, cooling_days: entry.forget.cooling_days,
        key: { kid, destruction: 'pending', wraps_destroyed: present ? 'the vault file is overwritten with random bytes and unlinked right after this receipt (and on every tick until it is gone); the registry keeps only the kid' : 'the vault file was already gone before completion; the registry keeps only the kid' },
        networks: 'untouched — forgotten by key destruction: the sealed bytes remain on public networks and are unreadable by anyone, including us',
        copies,
      } }, { nowMs });
      await this.#log('forgotten', { slug, request_id: entry.forget.request_id, completed_by: completedBy });
      await this.#hook('forget:committed');
      // PHASE 2 — the act: idempotent; a failure here leaves `destruction: 'pending'` for the next tick
      await this.#destroyShredKey(slug);
      return receipt;
    } finally { await lock.release(); }
  }

  /** the second phase of a forget, idempotent: destroy the vault file if it is still there, drop the cached key, mark the registry; called by completion and by every tick while owed */
  async #destroyShredKey(slug) {
    const entry = this.#entry(slug);
    const had = await hasAgentShredKey(this.#dir, slug);
    const key = had ? await destroyAgentShredKey(this.#dir, slug) : { kid: entry.shred_key?.kid ?? null, destroyed: false, already_gone: true };
    this.#shredKeys.delete(slug);
    const nowMs = this.#now();
    await this.#reg.updateAgent(slug, (e) => {
      e.shred_key = { kid: e.shred_key?.kid ?? null, destroyed_at: isoSecond(nowMs) };
      if (e.forgotten) e.forgotten.key_destruction = 'destroyed';
    });
    await this.#log('key_destroyed', { slug, kid: key.kid, ...(key.already_gone ? { already_gone: true } : {}) });
    return key;
  }

  /** a forgotten agent's owed second phase (tick): the key destroyed if the file is still there; the `forgotten` receipt re-anchored if its anchoring failed */
  async #finishForgotten(slug) {
    const entry = this.#entry(slug);
    if (entry.state !== 'forgotten') return;
    let lock;
    try { lock = await this.#lock(slug, 0); } catch { return; }
    try {
      if (entry.shred_key?.destruction === 'pending' || await hasAgentShredKey(this.#dir, slug)) await this.#destroyShredKey(slug);
      // the `forgotten` receipt's anchor, when it failed, is retried by the tick's general anchor duty (#retryAnchors, every agent, every state — lane hiero); nothing anchor-specific is left here
    } finally { await lock.release(); }
  }

  /** Reclaim the sandboxes of a RESTING agent: needs the owner's approval, a fresh passing drill with enough copies, and a path inside the sandbox root. */
  async reclaim(slug, { approval } = {}) {
    await this.#ready();
    return this.#run(async () => {
      assertSlug(slug);
      this.#needDecrypt('reclaiming a sandbox');
      const lock = await this.#lock(slug);
      try {
        const entry = this.#entry(slug);
        if (!['resting', 'cold'].includes(entry.state)) throw new ReserveError('not_resting', 'only a resting agent can be reclaimed', { state: entry.state });
        const ap = this.#normalizeApproval(slug, entry, approval);
        if (!ap) throw new ReserveError('reclaim_not_approved', 'reclaim needs an explicit owner approval');
        const nowMs = this.#now();
        const d = await runDrill({
          capsule: this.#capsule, adapters: this.#storage, agentRef: entry.agent_ref, head: entry.head, expectedOwnerPub: this.#trustedOwnerPub(), openers: await this.#openersFor(entry),
          tmpRoot: this.#tmpDir, sandboxRoot: this.#paths.sandboxes, probes: entry.probes, minCopies: Math.max(2, entry.policy.rest.min_copies), // L5: never reclaim on one copy (RES-4)
        });
        if (!d.ok) throw new ReserveError('reclaim_refused', `a fresh drill did not pass (${d.reasons.join(', ')}); nothing was deleted`, { reasons: d.reasons });
        await assertInside(this.#paths.sandboxes, this.#agentRoot(slug));
        const rt = this.#runtime(entry.runtime.adapter);
        const r = await rt.reclaim({ slug, dir: this.#agentRoot(slug), approval: ap });
        return await this.#commit(slug, (e) => { e.last_restore_verified_at = isoSecond(nowMs); }, { type: 'drill', capsule_id: entry.head.capsule_id, capsule_seq: entry.head.seq, copies: d.copies, drill: d.drill, reclaim: { approved_by: 'owner', scope: ap.scope, bytes: r.bytes } }, { nowMs });
      } finally { await lock.release(); }
    });
  }

  // ═══════════════════════════════════════════════ recovery ═══════════════════════════════════════════════
  /**
   * Make the registry consistent after a crash. It FINISHES what was durable (a pending receipt, a verified rest) and ABORTS what was not;
   * it never STARTS a deletion and never touches a sandbox that is still there; it only finishes what an approved, committed reclaim began (the half-removed ".reclaim-…" grave)
   * and removes the temp folders of processes that no longer exist (RES-9). Locks held by a live process are respected.
   */
  async recover() {
    const data = this.#reg.readSync();
    const done = [];
    for (const slug of Object.keys(data?.agents ?? {})) {
      const e = data.agents[slug];
      if (!e.pending_receipt && !REMOVABLE_STATES.includes(e.state)) continue;
      if (await lockHeld(this.#lockPath(slug))) continue;
      let lock;
      try { lock = await acquireLock(this.#lockPath(slug), { waitMs: 0 }); } catch { continue; }
      try { done.push(await this.#recoverAgent(slug)); } finally { await lock.release(); }
    }
    try { // half-written temp files of processes that no longer exist
      for (const f of await readdir(this.#paths.reserve)) {
        const m = /\.tmp-(\d+)-[0-9a-f]{8}$/.exec(f);
        if (m && !pidAlive(Number(m[1]))) await unlink(join(this.#paths.reserve, f)).catch(() => {});
      }
    } catch { /* nothing to clean */ }
    try {
      for (const d of await readdir(this.#paths.staging)) {
        const m = /^(.+)-[0-9a-f]{12}$/.exec(d);
        if (m && !(await lockHeld(this.#lockPath(m[1])))) await removeTree(join(this.#paths.staging, d)).catch(() => {});
      }
    } catch { /* no staging directory yet */ }
    await this.#sweepGraves();
    await this.#sweepTemps();
    return done.filter(Boolean);
  }

  /**
   * RES-9 · finish what an interrupted reclaim started. The owner approved it and the registry committed to it before the first byte was touched, so removing the
   * rest of the half-deleted sandbox (".reclaim-<slug>-<hex>") is not a new decision. A grave whose agent is locked by a live process is left alone.
   */
  async #sweepGraves() {
    for (const g of await listGraves(this.#paths.sandboxes)) {
      // (a grave without a slug is only ever swept while NO agent lock is held anywhere: a reclaim holds its agent's lock from the rename to the last unlink)
      if (g.slug ? await lockHeld(this.#lockPath(g.slug)).catch(() => true) : await this.#otherLockHeld(null)) continue;
      try { await removeGrave(this.#paths.sandboxes, g.name); await this.#log('grave_swept', { slug: g.slug }); } catch (e) { await this.#log('grave_sweep_failed', { slug: g.slug, code: e?.code ?? 'error' }); }
    }
  }

  /** Is an agent lock other than `except`'s held by a live process? */
  async #otherLockHeld(except) {
    let names;
    try { names = await readdir(this.#paths.locks); } catch { return false; }
    for (const n of names) {
      const m = /^(.+)\.lock$/.exec(n);
      if (!m || m[1] === except) continue;
      if (await lockHeld(join(this.#paths.locks, n)).catch(() => true)) return true;
    }
    return false;
  }

  /** The graves of one agent (the caller holds its lock), removed; returns how many could NOT be removed. */
  async #finishGraves(slug) {
    let left = 0;
    const other = await this.#otherLockHeld(slug);
    for (const g of (await listGraves(this.#paths.sandboxes)).filter((x) => x.slug === slug || (x.slug === null && !other))) {
      try { await removeGrave(this.#paths.sandboxes, g.name); } catch (e) { left += 1; await this.#log('grave_sweep_failed', { slug, code: e?.code ?? 'error' }); }
    }
    return left;
  }

  /** RES-9 · plaintext of a drill or an additive restore whose process died (the pid in its name is gone). Directories of live processes — this one included — are never touched. */
  async #sweepTemps() {
    let names;
    try { names = await readdir(this.#tmpDir); } catch { return; }
    for (const name of names) {
      const m = TEMP_RE.exec(name);
      if (!m || pidAlive(Number(m[2]))) continue;
      try { await removeTree(join(this.#tmpDir, name)); await this.#log('temp_swept', { kind: m[1] }); } catch (e) { await this.#log('temp_sweep_failed', { kind: m[1], code: e?.code ?? 'error' }); }
    }
  }

  async #recoverAgent(slug) {
    let e = this.#entry(slug);
    const did = [];
    if (e.pending_receipt) { await this.#finishReceipt(slug, e.pending_receipt); did.push('receipt_finished'); e = this.#entry(slug); }
    const nowMs = this.#now();
    if (e.state === 'preparing_rest') {
      await this.#reg.updateAgent(slug, (x) => { x.state = 'active'; x.state_since = isoSecond(nowMs); delete x.rest_op; });
      did.push('rest_aborted');
    } else if (e.state === 'verifying') {
      if (e.pending?.ready) {
        const ready = e.pending.ready;
        // a crash inside the reclaim leaves the sandbox renamed to a grave, half removed: finish removing it BEFORE the receipt says the bytes were reclaimed
        let gone = false;
        if (ready.approval) {
          const left = await this.#finishGraves(slug);
          gone = left === 0 && !(await stat(this.#agentRoot(slug)).then(() => true, () => false));
        }
        await this.#finishRest(slug, { nowMs, reclaim: gone ? { approved_by: 'owner', scope: ready.approval.scope, bytes: ready.planned_bytes } : null, reclaimRefused: ready.approval && !gone ? 'reclaim_interrupted' : null });
        did.push('rest_finished');
      } else {
        await this.#reg.updateAgent(slug, (x) => {
          if (x.pending?.capsule_id) x.orphans = [...(x.orphans ?? []), { seq: x.pending.seq, capsule_id: x.pending.capsule_id, ts: isoSecond(nowMs) }].slice(-20);
          x.state = 'active'; x.state_since = isoSecond(nowMs); delete x.rest_op; delete x.pending;
        });
        did.push('rest_aborted');
      }
    } else if (e.state === 'waking') {
      const w = e.waking ?? {};
      const back = ['resting', 'cold', 'active'].includes(w.from) ? w.from : 'resting';
      if (w.gen) { const dir = this.#sandboxDir(slug, w.gen); try { await assertInside(this.#paths.sandboxes, dir); await removeTree(dir); } catch { /* nothing to clean */ } }
      await this.#reg.updateAgent(slug, (x) => { x.state = back; x.state_since = isoSecond(nowMs); delete x.waking; });
      did.push('wake_aborted');
    }
    if (did.length) await this.#log('recovered', { slug, did });
    return did.length ? { slug, did } : null;
  }

  /** Stop every running handle. The registry and receipts need no closing. */
  async close() {
    for (const [slug, timer] of this.#spendTimers) { clearTimeout(timer); this.#spendTimers.delete(slug); }
    for (const slug of [...this.#unspent.keys()]) { try { await this.#flushSpend(slug); } catch { /* best effort */ } }
    for (const [slug, h] of this.#handles) { try { await this.#runtime(h.runtime).stop(h.handle); } catch { /* best effort */ } this.#handles.delete(slug); }
    this.#closed = true;
  }
}

export { DEFAULT_POLICY, RECEIPT_SPEC, readRegistrySync };
