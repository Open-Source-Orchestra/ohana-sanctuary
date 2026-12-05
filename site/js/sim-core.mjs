// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// The rest-and-wake simulator's engine — no DOM, so Node tests drive exactly what the page drives. A miniature, in-memory ʻOhana Reserve around
// REAL cryptography (capsule-web: AES-256-GCM chunks, HKDF keys, an Ed25519-signed header, X25519 and raw-key wraps) and the Reserve's own
// deterministic brain (vendor/reserve/adapters/brain-local.mjs, a byte-for-byte copy). Everything is synthetic: Aria is a made-up machine.
//
// What it models (spec/reserve-0.1.md): secret scan that fails closed → snapshot → replicate to TWO copies (verified without a key) → clean-room
// restore drill with the recovery key alone → owner-approved reclaim → signed, hash-linked receipt → wake on a visitor's ring restoring ONLY the
// groups a door needs (selective fetch, counted) → probes → the brain answers from restored memory → rest again, carrying unrestored groups forward.
// What it is NOT: a deployment. No network, no storage outside this page, nothing persisted.
import * as cw from './capsule-web.mjs';
import { openCapsuleManifest } from './cw/engine.mjs';
import { createBrain } from '../vendor/reserve/adapters/brain-local.mjs';
import { sha256Hex as sha256HexSync } from '../vendor/door-kit/bytes.mjs';
import { loadScope, applyEffects } from './scope-web.mjs';
import { ARIA, CHUNK_SIZE, ariaFiles, groupOf, probesFor } from './aria-world.mjs';

export { ARIA, CHUNK_SIZE, groupOf };
const enc = new TextEncoder();
const dec = new TextDecoder();
export const iso = (d) => new Date(d).toISOString().replace(/\.\d+Z$/, 'Z');
const clone = (u8) => new Uint8Array(u8);
const sum = (m) => [...m.values()].reduce((a, b) => a + b.length, 0);

/** the made-up secret of the demo, assembled from fragments (no secret-lookalike is stored whole anywhere in this repository) */
export const DEMO_SECRET_LINE = `${['ARIA', 'DEMO', 'API', 'KEY'].join('_')}=${['aria', 'demo', 'key', '3f9a1c7e5b2d'].join('-')}`;

export const WHY = Object.freeze({
  'chunk-hash-mismatch': 'A chunk file no longer matches the fingerprint in its own name — it was changed, or swapped with another.',
  'chunk-decrypt-failed': 'A chunk failed its authentication tag: wrong key, wrong capsule, or tampered bytes.',
  'capsule-id-mismatch': 'The public header was edited: its fingerprint (capsule_id) no longer matches its contents.',
  'signature-invalid': 'The owner’s signature does not verify against the header, so the header cannot be trusted.',
  'manifest-hash-mismatch': 'manifest.enc differs from the fingerprint the signed header promises.',
  'manifest-decrypt-failed': 'The encrypted manifest does not authenticate under this key.',
  'wrong-key': 'None of the keys offered opens this capsule. One uniform message on purpose — it never hints whether a key was close.',
  'owner-untrusted': 'This capsule is valid, but it was signed by a key that is not yours. It is never restored as “ours”.',
  'secrets-found': 'The scan found something that looks like a credential. Credentials are not memory, so the capsule is refused (fail closed).',
  'chunk-missing': 'A chunk the capsule needs is not in any copy.',
  'header-missing': 'No copy holds this capsule’s header.',
});

// ── receipts (spec/reserve-0.1.md §3, ohana-receipt/0.1) — a browser port of packages/reserve/src/receipts.mjs ──
export const RECEIPT_SPEC = 'ohana-receipt/0.1';
const RFIELDS = ['spec', 'type', 'agent_ref', 'seq', 'ts', 'capsule_id', 'capsule_seq', 'prev', 'copies', 'drill', 'reclaim', 'wake', 'detail', 'signer', 'id', 'sig'];
const RSIG_PREFIX = enc.encode(`${RECEIPT_SPEC}/sig\n`);
const stripIdSig = (r) => { const { id: _i, sig: _s, ...rest } = r; return rest; };
const stripSig = (r) => { const { sig: _s, ...rest } = r; return rest; };
const HEX64 = /^[0-9a-f]{64}$/;

export async function signReceipt(body, owner) {
  const id = await cw.sha256Hex(cw.canonicalize(body));
  const withId = { ...body, id };
  const sig = cw.b64u.encode(await owner.sign(cw.concat(RSIG_PREFIX, cw.canonicalize(withId))));
  return { ...withId, sig };
}

// ── the trust anchor of a receipt (PAʻA RES-12 — the same contract as packages/reserve/src/receipts.mjs) ──────────────────────────────────────────────────────
// A receipt carries the key that signed it, and anyone can sign with a key of their own: a verifier that trusts that embedded `signer` accepts any forgery, and an
// attacker-built chain reads ok:true. So the owner key you TRUST is required; `{ allowSelfSigned: true }` is the one way without it and the verdict says so
// (`self_signed: true`: internal consistency only — one key signs the whole chain). A junk anchor (null, "", 0, {}, [], a malformed string) is a mistake, never "any signer".
export class ReceiptError extends Error {
  constructor(code, message) { super(message); this.name = 'ReceiptError'; this.code = code; }
}
const NEEDS_ANCHOR = 'a receipt is checked against the owner key you trust — pass it as the second argument — or, for a receipt that can only vouch for itself, { allowSelfSigned: true } as the third; anyone can sign a receipt with a key of their own, so a verifier that trusts the signer written in the receipt accepts a forgery';
const KEY_B64U = /^[A-Za-z0-9_-]{43}$/; // an Ed25519 public key (32 bytes) in base64url
function anchorOf(ownerPub, allowSelfSigned) {
  if (ownerPub === undefined) {
    if (allowSelfSigned !== true) throw new ReceiptError('no_trust_anchor', NEEDS_ANCHOR);
    return undefined;
  }
  if (typeof ownerPub !== 'string' || !KEY_B64U.test(ownerPub)) throw new ReceiptError('bad_trust_anchor', 'ownerPub must be an Ed25519 public key (43 base64url characters): a missing, empty or malformed value is a mistake, never "trust any signer"');
  return ownerPub;
}

/** The checks of one receipt against a signer `key` (a string) or none (undefined: the embedded signer vouches for itself). Internal: the exported verifiers decide the anchor first. */
async function checkReceipt(r, key) {
  const errors = [];
  const bad = (code, message) => errors.push({ code, message });
  if (!r || typeof r !== 'object' || Array.isArray(r)) return { ok: false, id_ok: false, sig_ok: false, errors: [{ code: 'malformed', message: 'not an object' }] };
  for (const k of Object.keys(r)) if (!RFIELDS.includes(k)) bad('unknown_field', `unknown field "${k}"`);
  for (const k of RFIELDS) if (!(k in r)) bad('missing_field', `missing field "${k}"`);
  if (errors.length) return { ok: false, id_ok: false, sig_ok: false, errors };
  let idOk = false;
  let sigOk = false;
  try {
    idOk = (await cw.sha256Hex(cw.canonicalize(stripIdSig(r)))) === r.id;
    if (!idOk) bad('id_mismatch', 'id does not match the receipt content (a field was edited)');
    if (key !== undefined && r.signer !== key) bad('signer_mismatch', 'receipt is signed by a key other than the owner key');
    sigOk = await cw.verifyDetached(r.signer, cw.concat(RSIG_PREFIX, cw.canonicalize(stripSig(r))), r.sig);
    if (!sigOk) bad('bad_signature', 'signature does not verify');
  } catch { bad('not_canonical', 'receipt is not restricted canonical JSON'); }
  return { ok: errors.length === 0, id_ok: idOk, sig_ok: sigOk, errors };
}

/** Verify one receipt against the owner key you trust (required — see above). Throws ReceiptError `no_trust_anchor` / `bad_trust_anchor`. */
export async function verifyReceipt(r, ownerPub, { allowSelfSigned = false } = {}) {
  const anchor = anchorOf(ownerPub, allowSelfSigned);
  const v = await checkReceipt(r, anchor);
  return anchor === undefined ? { ...v, self_signed: true } : v;
}

export async function verifyReceiptChain(receipts, ownerPub, { allowSelfSigned = false } = {}) {
  const anchor = anchorOf(ownerPub, allowSelfSigned);
  // a self-signed chain is consistent only if ONE key signs all of it: the first receipt's
  const key = anchor ?? (receipts[0] && typeof receipts[0] === 'object' && typeof receipts[0].signer === 'string' ? receipts[0].signer : undefined);
  const rows = [];
  const errors = [];
  let prev = null;
  for (let i = 0; i < receipts.length; i++) {
    const r = receipts[i];
    const v = await checkReceipt(r, key);
    const row = { index: i, seq: r && r.seq, type: r && r.type, id: r && r.id, id_ok: v.id_ok, sig_ok: v.sig_ok, link_ok: true, errors: [...v.errors] };
    if (!r || typeof r !== 'object') { rows.push(row); errors.push(...v.errors.map((e) => ({ index: i, ...e }))); continue; }
    if (i === 0) {
      if (r.seq !== 1 || r.prev !== null) { row.link_ok = false; row.errors.push({ code: 'bad_start', message: 'the chain must start at seq 1 with prev = null' }); }
    } else if (prev) {
      if (r.seq !== prev.seq + 1) { row.link_ok = false; row.errors.push({ code: r.seq > prev.seq + 1 ? 'gap' : 'reordered', message: `seq jumps from ${prev.seq} to ${r.seq}` }); }
      else if (r.prev !== prev.id) { row.link_ok = false; row.errors.push({ code: 'broken_link', message: 'prev does not point at the previous receipt' }); }
    }
    for (const e of row.errors) errors.push({ index: i, ...e });
    rows.push(row);
    prev = r;
  }
  return { ok: errors.length === 0, errors, rows, count: receipts.length, ...(anchor === undefined ? { self_signed: true } : {}) };
}

const objectBase = (agentRef, seq, id) => `capsules/${agentRef}/${seq}-${id}`;

export class Sim {
  /** @param {{now?:()=>number, today?:string, character?:object}} [opts] — `character` (aria-world characterFrom) runs the same story with another synthetic agent */
  static async create(opts = {}) {
    const s = new Sim(opts);
    await s.#init();
    return s;
  }

  constructor({ now = () => Date.now(), today, character = null } = {}) {
    this.agent = character && typeof character === 'object' && character.slug && character.name ? character : ARIA;
    this.clock = now;
    this.today = today || iso(now()).slice(0, 10);
    this.t0 = now();
    this.state = 'awake';
    this.sandbox = null;
    this.capsules = [];
    this.receipts = [];
    this.growth = [];
    this.events = [];
    this.copies = [{ name: 'copy 1', objects: new Map(), lost: false }, { name: 'copy 2', objects: new Map(), lost: false }];
    this.pending = null;
    this.onEvent = null;
    this.brain = createBrain({ scan: (t, o) => cw.scanForSecrets(t, o) });
    this.sessions = 0;
  }

  async #init() {
    this.owner = await cw.generateOwnerKeys();               // signs headers and receipts; the secret half never leaves this object
    this.reserveKey = await cw.generateX25519();              // the Reserve's own key (lives on the owner's machine)
    this.recovery = cw.newRecoveryKey();                      // raw 32-byte key + the text a person writes on paper
    this.refKey = cw.randomBytes(32);
    this.agentRef = await cw.agentRefFor(this.agent.slug, this.refKey);
    this.sandbox = ariaFiles(this.today, this.agent);
    this.freshPaths = new Set();
    this.emit('reserve', `${this.agent.name} is awake. Her memory is the files in her runtime — all of them made up.`);
  }

  // ── small helpers ──
  nowIso() { return iso(this.clock()); }
  emit(kind, text, data) {
    const e = { t: this.clock() - this.t0, kind, text, data: data ?? null };
    this.events.push(e);
    if (typeof this.onEvent === 'function') this.onEvent(e);
    return e;
  }
  get head() { return this.capsules.at(-1) ?? null; }
  agentInfo() { return { name: this.agent.name, emoji: this.agent.emoji, role: this.agent.role }; }
  lineage() { try { return JSON.parse(dec.decode(this.sandbox.get('core/fork.json'))).lineage; } catch { return ['alex', 'aria']; } }

  /** the runtime's files for display: [{path, bytes, group, fresh}] in capsule order */
  sandboxList() {
    if (!this.sandbox) return [];
    const rank = (g) => (g === 'core' ? 0 : g === 'rest' ? 2 : 1);
    return [...this.sandbox].map(([path, b]) => ({ path, bytes: b.length, group: groupOf(path), fresh: this.freshPaths.has(path) }))
      .sort((a, b) => rank(a.group) - rank(b.group) || (a.group < b.group ? -1 : a.group > b.group ? 1 : 0) || (a.path < b.path ? -1 : 1));
  }

  /** what would the scanner say about this text? never returns the text itself */
  scanText(text) { return cw.scanForSecrets(String(text), { path: 'note.md' }).map((f) => ({ rule: f.rule, line: f.line })); }

  // ── ② teach ──
  /** The owner teaches Aria one thing. The brain (owner actor) writes a note into the door's pack — or refuses a credential. */
  async teach(text) {
    if (this.state !== 'awake' || !this.sandbox) throw new Error(`${this.agent.name} must be awake to learn`);
    const t = String(text).trim().replace(/\s+/g, ' ').slice(0, 300);
    const scope = loadScope(this.sandbox, { project: this.agent.project, actor: 'owner', agent: this.agentInfo() });
    const out = this.brain.answer({
      soul: scope.soul, facts: scope.facts, skills: scope.skills, tasks: scope.tasks, message: `remember that ${t}`,
      context: { actor: 'owner', project: this.agent.project, door: this.agent.door, face: this.agent.slug, known_projects: scope.present, now_iso: this.nowIso() },
    });
    const findings = this.scanText(t);
    if (out.refused) {
      this.emit('brain', `${this.agent.name} refused to remember that (${out.refused}${findings.length ? `: ${findings[0].rule}` : ''}).`, { findings });
      return { ok: false, reply: out.text, refused: out.refused, findings };
    }
    const { applied } = applyEffects(this.sandbox, out.effects ?? []);
    const added = (out.effects ?? []).filter((_e, i) => applied.includes(i)).map((e) => e.path);
    for (const p of added) this.freshPaths.add(p);
    for (const ev of out.events ?? []) this.growth.push({ t: this.nowIso(), type: ev.type, ref: ev.ref, hash: ev.hash });
    this.emit('brain', `${this.agent.name} wrote ${added.join(', ') || 'nothing'} (a growth event was recorded: ${(out.events ?? []).map((e) => e.type).join(', ') || 'none'}).`);
    return { ok: true, reply: out.text, added };
  }

  // ── ③ put to rest ──
  /** Seal the sandbox into a capsule (nothing is stored yet). onSecret 'fail' refuses and lists path · rule · line (never text). */
  async seal({ onSecret = 'fail', onProgress } = {}) {
    if (!this.sandbox) throw new Error('there is no runtime to seal');
    this.state = 'going-to-rest';
    const seq = this.capsules.length + 1;
    const previous = this.head ? this.head.capsuleId : null;
    const files = new Map([...this.sandbox].map(([p, b]) => [p, { bytes: b, mode: 0o644 }]));
    let made;
    try {
      made = await cw.createCapsule({
        files, agent: { slug: this.agent.slug, name: this.agent.name, born: this.today, lineage: this.lineage() }, policy: { allow: cw.DEFAULT_ALLOW, deny: [] }, onSecret,
        recipients: [{ type: 'x25519', kid: 'reserve-1', publicKey: this.reserveKey.publicKey }, { type: 'raw', kid: this.recovery.kid, key: this.recovery.key }], requireRecovery: true,
        owner: this.owner, refKey: this.refKey, seq, previous, growth: this.growth.map((g) => ({ ...g })), probes: probesFor(this.agent).map((p) => ({ ...p })), now: () => this.clock(), chunkSize: CHUNK_SIZE, onProgress,
      });
    } catch (e) {
      this.state = 'awake';
      if (e && e.class === 'secrets-found') {
        const findings = (e.findings || []).map((f) => ({ path: f.path, rule: f.rule, line: f.line }));
        this.emit('scan', `The scan refused the capsule: ${findings.length} finding(s) — ${findings.map((f) => `${f.path} (${f.rule}, line ${f.line})`).join('; ')}. No text is ever shown.`, { findings });
        return { ok: false, class: 'secrets-found', findings };
      }
      throw e;
    }
    this.pending = { made, seq, previous, base: objectBase(this.agentRef, seq, made.capsuleId), sandboxSnapshot: new Map([...this.sandbox].map(([p, b]) => [p, clone(b)])) };
    this.emit('seal', `Sealed capsule #${seq}: ${made.header.chunks.count} encrypted chunks (AES-256-GCM), header signed with Ed25519.`, { capsule_id: made.capsuleId });
    if (made.report.blocked.length) this.emit('scan', `${made.report.blocked.length} path(s) left out and recorded as blocked: ${made.report.blocked.map((b) => `${b.path} (${b.reason})`).join('; ')}.`);
    return { ok: true, seq, capsuleId: made.capsuleId, header: made.header, report: made.report, objects: this.#objectList(made.files) };
  }

  #objectList(files) {
    return [...files].map(([name, b]) => ({ name, bytes: b.length })).sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  copySource(copy, base) {
    const prefix = `${base}/`;
    const src = async (rel) => copy.objects.get(prefix + rel) ?? null;
    src.list = async () => [...copy.objects.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
    return src;
  }

  /** a source over the copies in order: the first copy that holds an object serves it; every fetch is logged */
  vaultSource(base, { log = true, onFetch = null } = {}) {
    const fetched = [];
    const prefix = `${base}/`;
    const src = async (rel) => {
      for (const copy of this.copies) {
        const b = copy.objects.get(prefix + rel);
        if (b) { const info = { rel, copy: copy.name, bytes: b.length }; fetched.push(info); if (onFetch) await onFetch(info); return b; }
      }
      fetched.push({ rel, copy: null, bytes: 0 });
      if (onFetch) await onFetch({ rel, copy: null, bytes: 0 });
      if (log) this.emit('vault', `${rel.startsWith('chunks/') ? 'chunk ' + rel.slice(7, 15) + '…' : rel}: not found in any copy`);
      return null;
    };
    src.list = async () => [...new Set(this.copies.flatMap((c) => [...c.objects.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length))))];
    return { source: src, fetched };
  }

  /** write the sealed capsule to BOTH copies, re-read each and verify it WITHOUT a key (hashes + signature) */
  async replicate() {
    const p = this.pending;
    if (!p) throw new Error('nothing sealed yet');
    const results = [];
    for (const copy of this.copies) {
      for (const [rel, bytes] of p.made.files) copy.objects.set(`${p.base}/${rel}`, clone(bytes));
      copy.lost = false;
      const v = await cw.verifyCapsule({ source: this.copySource(copy, p.base), expectedOwnerPub: this.owner.publicKey });
      const header = copy.objects.get(`${p.base}/capsule.json`);
      results.push({ adapter: copy.name, ok: v.ok, uri: `mem://${copy.name.replace(' ', '-')}/${p.base}`, verified_sha256: v.ok ? await cw.sha256Hex(header) : undefined, classes: [...new Set(v.errors.map((e) => e.class))] });
      this.emit('vault', `${copy.name}: ${v.ok ? 'every object is there and verifies — without any key' : 'FAILED (' + v.errors.map((e) => e.class).join(', ') + ')'}.`);
    }
    p.copies = results.map((r) => (r.ok ? { adapter: r.adapter, ok: true, uri: r.uri, verified_sha256: r.verified_sha256 } : { adapter: r.adapter, ok: false, uri: r.uri }));
    return results;
  }

  /** the clean-room restore drill: open the capsule with the RECOVERY key alone (the paper copy) and run every probe */
  async drill() {
    const p = this.pending;
    if (!p) throw new Error('nothing sealed yet');
    const t0 = performance.now();
    const { source } = this.vaultSource(p.base, { log: false });
    const r = await cw.restoreCapsule({ source, recipient: { type: 'raw', key: this.recovery.key, kid: this.recovery.kid }, hydrate: 'full', expectedOwnerPub: this.owner.publicKey, now: () => this.clock() });
    let same = r.ok && r.files !== null;
    if (same) for (const f of p.made.report.included) { const a = r.files.get(f.path); const b = p.sandboxSnapshot.get(f.path); if (!a || !b || a.length !== b.length || a.some((x, i) => x !== b[i])) { same = false; break; } }
    const probes = (r.report.probes || []).map((x) => ({ id: x.id, ok: x.ok }));
    const ok = r.ok && same && probes.every((x) => x.ok);
    p.drill = { ok, kind: 'restore', clean_host: 'in-memory', files_total: r.report.files_total, files_restored: r.report.files_restored, probes, ms: Math.round(performance.now() - t0) };
    this.emit('drill', `Drill: restored ${r.report.files_restored} of ${r.report.files_total} files into a clean place with the recovery key only — ${probes.filter((x) => x.ok).length} of ${probes.length} probes pass.`);
    return { ...p.drill, same };
  }

  /** the owner approves emptying the sandbox. Nothing is reclaimed unless every copy verified and the drill passed. */
  async reclaim({ approved = false } = {}) {
    const p = this.pending;
    if (!approved) throw new Error('reclaim needs the owner’s explicit approval — no AI decides deletion');
    if (!p || !p.drill || !p.drill.ok || (p.copies || []).filter((c) => c.ok).length < 2) throw new Error('refused: two verified copies and a passing drill come first');
    const bytes = sum(this.sandbox);
    const body = {
      spec: RECEIPT_SPEC, type: 'rested', agent_ref: this.agentRef, seq: this.receipts.length + 1, ts: this.nowIso(), capsule_id: p.made.capsuleId, capsule_seq: p.seq,
      prev: this.receipts.length ? this.receipts.at(-1).id : null, copies: p.copies, drill: p.drill, reclaim: { approved_by: 'owner', scope: 'synthetic-sandbox', bytes }, wake: null, detail: null, signer: this.owner.publicKey,
    };
    const receipt = await signReceipt(body, this.owner);
    this.receipts.push(receipt);
    this.capsules.push({ seq: p.seq, capsuleId: p.made.capsuleId, base: p.base, header: p.made.header, report: p.made.report, drill: p.drill });
    this.growth = [];
    this.sandbox = null;
    this.freshPaths = new Set();
    this.pending = null;
    this.state = 'resting';
    this.emit('reserve', `Owner approved: the runtime was emptied (${bytes} bytes). ${this.agent.name} now exists only as two copies of ciphertext and your keys. Receipt #${receipt.seq} signed.`);
    return receipt;
  }

  /** a chaos button: lose a whole copy (a disk dies, a folder is deleted) */
  deleteCopy(i) {
    const c = this.copies[i];
    c.objects.clear();
    c.lost = true;
    this.emit('vault', `${c.name} was deleted.`);
  }

  // ── ⑤ a visitor rings ──
  makeWakeRequest(text) {
    this.sessions += 1;
    return {
      spec: 'ohana-wake/0.1', id: [...cw.randomBytes(8)].map((b) => b.toString(16).padStart(2, '0')).join(''), ts: this.nowIso(), agent: this.agent.slug, from: { kind: 'bell', id: 'bell-main' },
      door: this.agent.door, face: this.agent.slug, session_ref: sha256HexSync(`sim-session-${this.sessions}`), project: this.agent.project, hydrate: 'project', budget: { max_turns: 6, max_ms: 60000, max_cost_cents: 50 },
      message_ref: sha256HexSync(String(text)), paid: null,
    };
  }

  /** the bell wakes Aria for a visitor: fetch ONLY what Core + this door's Project need, restore, run the probes → awake */
  async wake(text, { onStage, onFetch } = {}) {
    if (this.state !== 'resting') throw new Error(`${this.agent.name} is not resting`);
    const head = this.head;
    const total = head.header.chunks.count;
    const req = this.makeWakeRequest(text);
    this.state = 'waking';
    onStage && onStage('request', req);
    this.emit('bell', `A visitor rang. The bell is plain HTTP — no model — and asks the Reserve to wake ${this.agent.name}.`, req);
    const { source, fetched } = this.vaultSource(head.base, { onFetch });
    const t0 = performance.now();
    const r = await cw.restoreCapsule({
      source, recipient: { type: 'x25519', secret: this.reserveKey.secret, kid: 'reserve-1' }, hydrate: 'project', project: this.agent.project,
      expectedOwnerPub: this.owner.publicKey, now: () => this.clock(), onProgress: (f, phase) => onStage && onStage('progress', { f, phase }),
    });
    const chunks = fetched.filter((x) => x.rel.startsWith('chunks/') && x.copy);
    const out = { request: req, ok: r.ok, report: r.report, fetched: chunks.map((x) => ({ name: x.rel.slice(7, -6), copy: x.copy, bytes: x.bytes })), chunkTotal: total, objects: fetched.map((x) => ({ rel: x.rel, copy: x.copy })), ms: Math.round(performance.now() - t0) };
    if (!r.ok || !r.files) {
      this.state = 'resting';
      const cls = r.report.failures?.[0]?.class || 'restore-failed';
      this.emit('reserve', `The wake failed (${cls}). ${this.agent.name} stays asleep; nothing was half-restored.`);
      return { ...out, ok: false, class: cls, message: r.report.failures?.[0]?.message };
    }
    this.sandbox = r.files;
    this.freshPaths = new Set(r.files.keys());
    this.heldGroups = new Set(['core', this.agent.project]);
    this.state = 'awake';
    const probes = (r.report.probes || []).map((x) => ({ id: x.id, ok: x.ok }));
    const body = {
      spec: RECEIPT_SPEC, type: 'woke', agent_ref: this.agentRef, seq: this.receipts.length + 1, ts: this.nowIso(), capsule_id: head.capsuleId, capsule_seq: head.seq,
      prev: this.receipts.length ? this.receipts.at(-1).id : null, copies: [], drill: null, reclaim: null,
      wake: { request_id: req.id, door: req.door, face: req.face, hydrate: 'project', project: this.agent.project, runtime: 'local', session_ref: req.session_ref }, detail: null, signer: this.owner.publicKey,
    };
    const receipt = await signReceipt(body, this.owner);
    this.receipts.push(receipt);
    this.emit('reserve', `Awake: fetched ${out.fetched.length} of ${total} chunks (Core + ${this.agent.door}'s pack); ${total - out.fetched.length} stayed asleep. ${probes.filter((x) => x.ok).length} of ${probes.length} probes pass. Receipt #${receipt.seq} signed (no visitor text inside).`);
    return { ...out, probes, skipped: r.report.probes_skipped || [], receipt };
  }

  /** the brain answers a visitor from what was restored — never from the other door, never from the rest */
  async ask(text) {
    if (this.state !== 'awake' || !this.sandbox) throw new Error(`${this.agent.name} is not awake`);
    const scope = loadScope(this.sandbox, { project: this.agent.project, actor: 'visitor', agent: this.agentInfo() });
    const out = this.brain.answer({
      soul: scope.soul, facts: scope.facts, skills: scope.skills, tasks: scope.tasks, message: String(text),
      context: { actor: 'visitor', project: this.agent.project, door: this.agent.door, face: this.agent.slug, known_projects: [...scope.present, this.agent.other], session_ref: sha256HexSync(`sim-session-${this.sessions}`), now_iso: this.nowIso() },
    });
    const { applied } = applyEffects(this.sandbox, out.effects ?? []);
    for (const i of applied) this.freshPaths.add(out.effects[i].path);
    for (const ev of out.events ?? []) this.growth.push({ t: this.nowIso(), type: ev.type, ref: ev.ref, hash: ev.hash });
    const marker = `— ${this.agent.name} · a machine (AI agent), answering from restored memory`;
    this.emit('brain', `${this.agent.name} answered from ${scope.facts.length} restored fact(s), ${scope.skills.length} skill(s), ${scope.tasks.length} task(s) — only Core and ${this.agent.door}.`);
    return { text: out.text, marker, refused: out.refused ?? null, recalled: out.recalled ?? null, events: out.events ?? [] };
  }

  // ── ⑥ rest again ──
  /** the Reserve carries forward every group that was not restored (capsules are full snapshots), then seals, replicates, drills, reclaims */
  async restAgain({ approved = false, onProgress } = {}) {
    if (this.state !== 'awake' || !this.sandbox) throw new Error(`${this.agent.name} must be awake to rest`);
    if (!approved) throw new Error('resting empties the runtime: the owner must approve');
    const head = this.head;
    const { source } = this.vaultSource(head.base, { log: false });
    const full = await cw.restoreCapsule({ source, recipient: { type: 'x25519', secret: this.reserveKey.secret, kid: 'reserve-1' }, hydrate: 'full', expectedOwnerPub: this.owner.publicKey, now: () => this.clock() });
    if (!full.ok || !full.files) throw new Error('the previous capsule cannot be restored to carry the unrestored groups forward');
    let carried = 0;
    for (const [p, b] of full.files) {
      if (this.heldGroups.has(groupOf(p))) continue;
      if (!this.sandbox.has(p)) { this.sandbox.set(p, b); carried += 1; }
    }
    this.emit('reserve', `Carried forward ${carried} file(s) from the groups that stayed asleep (opened on your side with your key) — a capsule is a full snapshot, so nothing is dropped.`);
    const sealed = await this.seal({ onSecret: 'fail', onProgress });
    if (!sealed.ok) return { ok: false, sealed };
    const copies = await this.replicate();
    const drill = await this.drill();
    const receipt = await this.reclaim({ approved: true });
    return { ok: true, carried, sealed, copies, drill, receipt };
  }

  // ── receipts ──
  async verifyReceipts() { return verifyReceiptChain(this.receipts, this.owner.publicKey); }
  /** tamper with a COPY of the chain (one second off receipt i) and verify again — what an edited log looks like */
  async tamperedChain(i = 1) {
    const copy = this.receipts.map((r) => structuredClone(r));
    const t = new Date(Date.parse(copy[i].ts) + 1000);
    copy[i].ts = iso(t);
    return verifyReceiptChain(copy, this.owner.publicKey);
  }

  // ── what the service sees vs what only the owner can read ──
  /** the decrypted manifest of a capsule (needs a key: here the Reserve's own) */
  async ownerView(capsule = this.head) {
    // a capsule that is sealed but not yet copied anywhere is read straight from the sealed objects
    const source = capsule.files ? cw.mapSource(capsule.files) : this.vaultSource(capsule.base, { log: false }).source;
    const hdr = JSON.parse(dec.decode(await source('capsule.json')));
    const opened = await openCapsuleManifest(source, hdr, { type: 'x25519', secret: this.reserveKey.secret, kid: 'reserve-1' });
    opened.cdk.fill(0);
    return opened.manifest;
  }
  serviceView(capsule = this.head) {
    const copy = this.copies.find((c) => c.objects.has(`${capsule.base}/capsule.json`)) || null;
    const prefix = `${capsule.base}/`;
    const objects = copy ? [...copy.objects].filter(([k]) => k.startsWith(prefix)).map(([k, b]) => ({ name: k.slice(prefix.length), bytes: b.length })).sort((a, b) => (a.name < b.name ? -1 : 1)) : [];
    return { header: capsule.header, objects, copy: copy && copy.name };
  }

  // ── ⑦ break it ──
  /** every object of the head capsule as a fresh, mutable Map (from the first copy that still has it) */
  headObjects() {
    const head = this.head;
    const prefix = `${head.base}/`;
    const copy = this.copies.find((c) => c.objects.has(prefix + 'capsule.json'));
    if (!copy) return null;
    const out = new Map();
    for (const [k, b] of copy.objects) if (k.startsWith(prefix)) out.set(k.slice(prefix.length), clone(b));
    return out;
  }

  /** @param {'flip-chunk'|'flip-header'|'swap-chunks'|'flip-manifest'|'wrong-key'|'stranger'} kind */
  async breakIt(kind) {
    const files = this.headObjects();
    if (!files) return { kind, ok: false, unavailable: true, message: 'No copy holds the capsule any more — there is nothing left to tamper with.' };
    const chunks = [...files.keys()].filter((k) => k.startsWith('chunks/')).sort();
    let what = '';
    let recipient = { type: 'x25519', secret: this.reserveKey.secret, kid: 'reserve-1' };
    let expectedOwnerPub = this.owner.publicKey;
    if (kind === 'flip-chunk') { const b = files.get(chunks[0]); b[0] ^= 1; what = `Flipped one bit in one encrypted chunk (${chunks[0].slice(7, 15)}…).`; }
    else if (kind === 'swap-chunks') { const a = files.get(chunks[0]); files.set(chunks[0], files.get(chunks[1])); files.set(chunks[1], a); what = 'Swapped the contents of two chunk files (their names stayed).'; }
    else if (kind === 'flip-manifest') { files.get('manifest.enc')[0] ^= 1; what = 'Flipped one bit in the encrypted manifest.'; }
    else if (kind === 'flip-header') {
      const t = dec.decode(files.get('capsule.json'));
      files.set('capsule.json', enc.encode(t.replace('"created":"20', '"created":"21')));
      what = 'Changed one digit of the date in the public header.';
    } else if (kind === 'wrong-key') { recipient = { type: 'raw', key: cw.randomBytes(32), kid: this.recovery.kid }; what = 'Offered a random key instead of yours.'; }
    else if (kind === 'stranger') {
      const stranger = await cw.generateOwnerKeys();
      const made = await cw.createCapsule({ files: new Map([['core/SOUL.md', enc.encode(`I am not ${this.agent.name}.\n`)]]), agent: { slug: 'stranger', name: 'Stranger', born: this.today, lineage: ['stranger'] }, policy: { allow: ['core/**'] }, recipients: [{ type: 'raw', kid: 'recovery-1', key: this.recovery.key }], requireRecovery: true, owner: stranger, refKey: cw.randomBytes(32), now: () => this.clock() });
      files.clear();
      for (const [k, b] of made.files) files.set(k, b);
      recipient = { type: 'raw', key: this.recovery.key, kid: this.recovery.kid };
      what = 'Presented a perfectly valid capsule that was signed by someone else’s key (it even opens with your recovery key).';
    } else throw new Error('unknown break');
    const verify = await cw.verifyCapsule({ files, expectedOwnerPub });
    const res = await cw.restoreCapsule({ files, recipient, hydrate: 'full', expectedOwnerPub, now: () => this.clock() });
    const failure = res.report.failures && res.report.failures[0];
    const verifyClasses = [...new Set(verify.errors.map((e) => e.class))];
    return {
      kind, what, ok: res.ok, verifyOk: verify.ok, verifyClasses, class: failure ? failure.class : null, message: failure ? failure.message : null,
      why: failure ? WHY[failure.class] || null : null, restoredFiles: res.files ? res.files.size : 0, partial: res.files !== null && !res.ok,
    };
  }

  // ── ⑧ take it home ──
  /** the latest capsule as zip entries (capsule.json, capsule.sig, manifest.enc, chunks/…), from the first copy that has it */
  exportCapsule(copyIndex = null) {
    const head = this.head;
    const copies = copyIndex === null ? this.copies : [this.copies[copyIndex]];
    const prefix = `${head.base}/`;
    const copy = copies.find((c) => c.objects.has(prefix + 'capsule.json'));
    if (!copy) return null;
    const dir = `${this.agent.slug}-capsule-${head.seq}-${head.capsuleId.slice(0, 12)}`;
    return [...copy.objects].filter(([k]) => k.startsWith(prefix)).map(([k, b]) => ({ name: `${dir}/${k.slice(prefix.length)}`, data: b })).sort((a, b) => (a.name < b.name ? -1 : 1));
  }
  recoveryKeyFile() {
    return [
      `ʻOhana Sanctuary — recovery key for the SYNTHETIC agent ${this.agent.name} (a demo: this key opens nothing real)`,
      '',
      this.recovery.text,
      '',
      'Whoever holds this line can open the capsule it belongs to. Keep it on paper or in a password manager, in a place only you can reach.',
      'If you lose every key, the memory is gone — no one, including the people who made this, can recover it.',
      '',
      'Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)',
      '',
    ].join('\n');
  }
}
