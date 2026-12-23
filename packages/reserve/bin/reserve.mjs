#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// reserve — a tiny CLI for scripts and demos: keys-init · status · rest · wake · ask · tick · drill · public · anchor
// `anchor` (lane hiero, 23 Dec 2026): the Reserve's OWN anchoring policy (registry `anchor`), and `--anchor-operator-file <0600 path>` on any command wires the hcs-anchor adapter
// (packages/hcs-anchor, loaded only then — the Reserve core stays zero-dependency) so the Reserve witnesses its receipts by itself; the operator key never enters argv or the registry.
// Exit codes: 0 ok · 1 the operation failed or was refused · 2 usage · 3 refused by a law (a secret in argv, loose key permissions, an unapproved reclaim).
// Secrets never travel in argv: key material comes from files under <dir>/sanctuary/keys/ (0600) and an optional --passphrase-file;
// visitor/owner text comes from --text-file (or stdin with "-"), never from a flag.
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { createReserve, createFsStorage, createLocalRuntime, initKeys, loadKeys, ReserveError, buildPublicView, readRegistrySync, Registry, DEFAULT_ANCHOR_POLICY, normalizeAnchorPolicy, reduceAnchorLedger, summarizeAnchors } from '../src/index.mjs';
import { scanForSecrets } from '../src/capsule-bridge.mjs';
import { sha256Hex } from '../src/util.mjs';

const SECRET_FLAGS = new Set(['passphrase', 'password', 'key', 'secret', 'token', 'api-key', 'apikey', 'seed', 'mnemonic', 'private-key', 'text']);
const VALUE_FLAGS = new Set(['dir', 'storage', 'agent', 'passphrase-file', 'approve-reclaim', 'door', 'face', 'project', 'hydrate', 'text-file', 'session', 'now', 'as', 'every', 'network', 'topic', 'timeout-ms', 'anchor-operator-file', 'max-fee']);
const BOOL_FLAGS = new Set(['json', 'help', 'done', 'reopen', 'enable', 'disable', 'i-mean-mainnet']);
const COMMANDS = ['keys-init', 'keys-upgrade', 'status', 'rest', 'wake', 'ask', 'tick', 'drill', 'public', 'anchor'];
const HELP = `usage: reserve <${COMMANDS.join('|')}> [--dir <project dir>] [--storage fs:<abs path>]… [--agent <slug>] [--json]
  keys-init                      create the owner key bundle under <dir>/sanctuary/keys/ (never overwrites; hybrid Ed25519+ML-DSA-65 / X25519+ML-KEM-768 by default)
  keys-upgrade [--done|--reopen] post-quantum upgrade state of a hybrid vault: --done closes the classical door (every 0.1 capsule, receipt and consent of
                                 the owner's old Ed25519 key becomes owner-untrusted — run it once every agent is re-sealed and every consent re-signed);
                                 --reopen accepts them as legacy again; neither flag = show
  status [--agent a]             state of every agent (or one)
  public                         the public view (safe to publish)
  rest   --agent a [--approve-reclaim synthetic-sandbox]
  wake   --agent a [--door d --face f --project project:x --hydrate core|project|full]
  ask    --agent a --text-file <path|-> [--as owner] [--door d] [--session s]
  tick   [--now <iso>]           rest idle agents (no model is ever called)
  drill  --agent a               clean-host restore drill of the latest capsule
  anchor [--enable|--disable] [--every receipt|rest|daily] [--network testnet|previewnet|mainnet] [--topic 0.0.x] [--timeout-ms 1000..600000|default] [--agent a]
                                 the Reserve's OWN anchoring policy (stored in the registry; the operator never is): no flag = show it (with --agent: that agent's anchor ledger)
  --anchor-operator-file <0600 path>   on rest/wake/tick/drill/anchor: wire the Hedera anchorer (packages/hcs-anchor) so every eligible receipt is witnessed by the Reserve
                                 itself — network/topic from the policy; mainnet also needs --i-mean-mainnet, OHANA_MAINNET=1 and --max-fee <HBAR> (laws L16/L19)
Secrets are never accepted in argv; use files (0600) and --passphrase-file.`;

class Usage extends Error {}
class Refused extends Error {}

function parse(argv) {
  const [cmd, ...rest] = argv;
  const opts = { storage: [] };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) throw new Usage(`unexpected argument #${i + 2} (its text is not echoed: a secret pasted here must not reach a log)`); // RES-16
    const eq = a.indexOf('=');
    const name = a.slice(2, eq === -1 ? undefined : eq);
    if (SECRET_FLAGS.has(name)) throw new Refused(`--${name} is refused: secrets and text never travel in argv. Use a 0600 file (--passphrase-file, --text-file) or stdin.`);
    if (BOOL_FLAGS.has(name)) { opts[name] = true; continue; }
    if (!VALUE_FLAGS.has(name)) throw new Usage(`unknown option --${name}`);
    const val = eq === -1 ? rest[++i] : a.slice(eq + 1);
    if (val === undefined) throw new Usage(`--${name} needs a value`);
    if (name === 'storage') opts.storage.push(val); else opts[name] = val;
  }
  return { cmd, opts };
}

async function readText(spec) {
  if (spec === '-') { const chunks = []; for await (const c of process.stdin) chunks.push(c); return Buffer.concat(chunks).toString('utf8'); }
  return readFile(spec, 'utf8');
}

async function open(opts) {
  const dir = resolve(opts.dir ?? process.cwd());
  const { ownerKeys, refKey } = await loadKeys(dir, { passphraseFile: opts['passphrase-file'] });
  const roots = opts.storage.map((s) => {
    if (!s.startsWith('fs:') || !isAbsolute(s.slice(3))) throw new Usage('--storage must look like fs:/absolute/path');
    return s.slice(3);
  });
  if (roots.length === 0) throw new Usage('at least one --storage fs:<path> is needed (a capsule is written to every copy)');
  const sandboxRoot = `${dir}/sanctuary/sandboxes`;
  const anchors = await anchorerFor(dir, opts);
  const reserve = createReserve({ dir, ownerKeys, refKey, runtimes: { local: createLocalRuntime({ sandboxRoot, scan: scanForSecrets }) }, storage: roots.map((root, i) => createFsStorage({ root, name: `fs-${i + 1}` })), anchors });
  return { reserve, dir };
}

/**
 * The anchorer (lane hiero): built only when --anchor-operator-file is given, from the registry's anchor policy (network, topic) — the hcs-anchor package is imported here and
 * nowhere else in the Reserve, so the core stays zero-dependency. The operator file is read by hcs-anchor's readOperator (0600, no symlink, never argv — law L2), lazily.
 */
async function anchorerFor(dir, opts) {
  const file = opts['anchor-operator-file'];
  if (file === undefined) return undefined;
  if (!isAbsolute(file)) throw new Usage('--anchor-operator-file must be an absolute path to a 0600 file');
  const pol = readRegistrySync(`${dir}/sanctuary/reserve/registry.json`)?.anchor ?? null;
  const network = opts.network ?? pol?.network ?? 'testnet';
  const topic = opts.topic ?? pol?.topic ?? null;
  if (!topic) throw new Usage('the anchorer needs a topic: `reserve anchor --topic 0.0.<n>` once (created with `ohana-anchor topic-create`), or --topic here');
  const { createHcsAnchors } = await import('../../hcs-anchor/src/adapter.mjs');
  // readBack attempts: 1 — one immediate mirror look for the consensus timestamp; the tick fills it keyless later, so a rest() is never behind 4 × 2.5 s of mirror lag (PAʻA L4-2)
  return createHcsAnchors({ network, topic, operatorFile: file, iMeanMainnet: opts['i-mean-mainnet'] === true, readBack: { attempts: 1 }, ...(opts['max-fee'] === undefined ? {} : { maxFee: opts['max-fee'] }) });
}

const out = (opts, human, data) => process.stdout.write(opts.json ? `${JSON.stringify(data)}\n` : `${human}\n`);

async function run(argv) {
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === 'help') { process.stdout.write(`${HELP}\n`); return 0; }
  const { cmd, opts } = parse(argv);
  if (opts.help) { process.stdout.write(`${HELP}\n`); return 0; }
  if (!COMMANDS.includes(cmd)) throw new Usage(`unknown command "${cmd}"`);
  if (cmd === 'keys-init') {
    const dir = resolve(opts.dir ?? process.cwd());
    const r = await initKeys(dir, { passphraseFile: opts['passphrase-file'] });
    out(opts, `${r.created ? 'created' : 'already there'}: owner ${r.ownerKeys.pq ? 'identity (owner_id)' : 'public key'} ${r.ownerKeys.publicKey}`, { created: r.created, owner_public_key: r.ownerKeys.publicKey, recovery_public_key: r.ownerKeys.recoveryPublicKey, pq: r.ownerKeys.pq });
    return 0;
  }
  if (cmd === 'keys-upgrade') {
    if (opts.done && opts.reopen) throw new Usage('--done or --reopen, not both');
    const dir = resolve(opts.dir ?? process.cwd());
    const { ownerKeys } = await loadKeys(dir, { passphraseFile: opts['passphrase-file'] });
    if (!ownerKeys.pq) throw new ReserveError('not_hybrid', 'this vault holds a classical key set: there is no post-quantum upgrade to complete (docs/PQ.md §6 — generate the ML-DSA-65 / ML-KEM-768 halves beside it first)');
    const reg = new Registry({ path: `${dir}/sanctuary/reserve/registry.json`, lockPath: `${dir}/sanctuary/reserve/registry.lock` });
    let accept;
    if (opts.done || opts.reopen) {
      await reg.update((d) => {
        if (d.owner_pub !== ownerKeys.publicKey) throw new ReserveError('owner_mismatch', 'this registry belongs to a different owner key');
        if (opts.done) d.accept_legacy = false; else delete d.accept_legacy;
      });
    }
    accept = (await reg.read())?.accept_legacy !== false;
    out(opts, accept ? 'legacy ACCEPTED: pre-upgrade (0.1, Ed25519-only) capsules, receipts and consents of this owner still verify as legacy — run `keys-upgrade --done` once every agent is re-sealed' : 'legacy CLOSED: only post-quantum (0.2, hybrid) capsules, receipts and consents of this owner are trusted', { owner_id: ownerKeys.publicKey, accept_legacy: accept });
    return 0;
  }
  if (cmd === 'anchor') {
    if (opts.enable && opts.disable) throw new Usage('--enable or --disable, not both');
    const dir = resolve(opts.dir ?? process.cwd());
    const { ownerKeys } = await loadKeys(dir, { passphraseFile: opts['passphrase-file'] });
    const reg = new Registry({ path: `${dir}/sanctuary/reserve/registry.json`, lockPath: `${dir}/sanctuary/reserve/registry.lock` });
    const patch = {};
    if (opts.enable) patch.enabled = true;
    if (opts.disable) patch.enabled = false;
    if (opts.every !== undefined) patch.every = opts.every;
    if (opts.network !== undefined) patch.network = opts.network;
    if (opts.topic !== undefined) patch.topic = opts.topic;
    if (opts['timeout-ms'] !== undefined) patch.timeout_ms = opts['timeout-ms'] === 'default' ? null : (/^\d+$/.test(opts['timeout-ms']) ? Number(opts['timeout-ms']) : opts['timeout-ms']); // a non-number is refused by the policy's own rule (bad_options)
    if (Object.keys(patch).length) {
      await reg.update((d) => {
        if (d.owner_pub !== ownerKeys.publicKey) throw new ReserveError('owner_mismatch', 'this registry belongs to a different owner key');
        d.anchor = normalizeAnchorPolicy(patch, d.anchor ?? { ...DEFAULT_ANCHOR_POLICY, enabled: false });
      });
    }
    const data = await reg.read();
    const pol = data?.anchor ?? null;
    if (opts.agent) {
      // the agent's ledger: read-only, from the file beside its chain
      const ledgerPath = `${dir}/sanctuary/reserve/anchors/${opts.agent}.jsonl`;
      if (!data?.agents?.[opts.agent]) throw new ReserveError('unknown_agent', `no agent "${opts.agent}" in this Reserve`);
      const raw = await readFile(ledgerPath, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; });
      const records = reduceAnchorLedger(raw.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }));
      const sum = summarizeAnchors(records);
      out(opts, [`policy: ${pol ? `${pol.enabled ? 'enabled' : 'disabled'} · every ${pol.every} · ${pol.network ?? '(anchorer\'s network)'} · topic ${pol.topic ?? '(anchorer\'s topic)'} · timeout ${pol.timeout_ms ?? 20000} ms` : '(none stored: every receipt when an anchorer is wired)'}`,
        `${opts.agent}: ${sum.total} handed to the anchorer · ${sum.anchored} anchored (${sum.verified} verified keyless) · ${sum.failed} failed (${sum.failed_terminal} terminal, never retried) · ${sum.pending} pending`,
        ...records.map((r) => `  #${r.receipt_seq} ${r.type} ${r.state}${r.sequence ? ` · seq ${r.sequence}` : ''}${r.consensus_timestamp ? ` · ${r.consensus_timestamp}` : ''}${r.verdict ? ` · ${r.verdict}` : ''}${r.error ? ` · ${r.error}` : ''}${r.terminal ? ' · terminal' : ''}`)].join('\n'),
      { policy: pol, agent: opts.agent, summary: sum, records });
      return 0;
    }
    out(opts, pol ? `anchoring ${pol.enabled ? 'ENABLED' : 'DISABLED'} · every ${pol.every} · network ${pol.network ?? '(the anchorer\'s)'} · topic ${pol.topic ?? '(the anchorer\'s)'} — the operator is never stored; wire it with --anchor-operator-file` : 'no anchoring policy stored: with an anchorer wired every receipt is anchored (the default); `reserve anchor --enable --every receipt|rest|daily --network testnet --topic 0.0.<n>` stores one', { policy: pol });
    return 0;
  }
  const agent = opts.agent;
  const need = () => { if (!agent) throw new Usage('--agent <slug> is required'); return agent; };
  // read-only commands read the registry file and need no key at all
  if (cmd === 'public' || cmd === 'status') {
    const data = readRegistrySync(`${resolve(opts.dir ?? process.cwd())}/sanctuary/reserve/registry.json`);
    if (cmd === 'public') { process.stdout.write(`${JSON.stringify(buildPublicView(data, Date.now()), null, opts.json ? 0 : 2)}\n`); return 0; }
    const list = Object.values(data?.agents ?? {}).sort((a, b) => (a.slug < b.slug ? -1 : 1)).filter((e) => !agent || e.slug === agent);
    if (agent && list.length === 0) throw new ReserveError('unknown_agent', `no agent "${agent}" in this Reserve`);
    out(opts, list.map((e) => `${e.slug}\t${e.state}\tlast verified restore: ${e.last_restore_verified_at ?? 'never'}`).join('\n') || '(no agents)', list.map((e) => ({ slug: e.slug, state: e.state, last_restore_verified_at: e.last_restore_verified_at })));
    return 0;
  }
  if (cmd !== 'tick') need();
  if (opts.storage.length === 0) throw new Usage('at least one --storage fs:<path> is needed (a capsule is written to every copy)');
  const { reserve } = await open(opts);
  if (cmd === 'rest') {
    const approve = opts['approve-reclaim'] ? { scope: opts['approve-reclaim'] } : undefined;
    const r = await reserve.rest(need(), { approveReclaim: approve });
    out(opts, `${r.type} #${r.seq} copies ok ${r.copies.filter((c) => c.ok).length}/${r.copies.length}${r.reclaim ? ` · reclaimed ${r.reclaim.bytes} bytes` : ''}`, { type: r.type, seq: r.seq, id: r.id, copies_ok: r.copies.filter((c) => c.ok).length, reclaim: r.reclaim });
    return r.type === 'rested' ? 0 : 1;
  }
  if (cmd === 'wake') {
    const hydrate = opts.hydrate ?? 'full';
    const req = reserve.makeWakeRequest({ agent: need(), from: { kind: 'owner', id: 'cli' }, door: opts.door ?? null, face: opts.face ?? null, project: opts.project ?? null, hydrate, session: opts.session ?? null });
    const r = await reserve.wake(req);
    out(opts, `${r.already_active ? 'already awake' : 'woke'} (${hydrate})${r.receipt ? ` · receipt #${r.receipt.seq}` : ''}`, { already_active: Boolean(r.already_active), receipt: r.receipt ? { seq: r.receipt.seq, id: r.receipt.id } : null });
    return 0;
  }
  if (cmd === 'ask') {
    if (!opts['text-file']) throw new Usage('--text-file <path|-> is required (text never travels in argv)');
    const text = await readText(opts['text-file']);
    const r = await reserve.ask(need(), { text, context: { actor: opts.as === 'owner' ? 'owner' : 'visitor', door: opts.door ?? null, session_ref: opts.session ? sha256Hex(opts.session) : null } });
    out(opts, r.text, { text: r.text, events: r.events, refused: r.refused });
    return 0;
  }
  if (cmd === 'tick') {
    const receipts = await reserve.tick(opts.now);
    out(opts, receipts.length ? receipts.map((r) => `${r.type} #${r.seq}`).join('\n') : 'nothing idle', receipts.map((r) => ({ type: r.type, seq: r.seq, id: r.id })));
    return receipts.some((r) => r.type === 'rest_failed') ? 1 : 0;
  }
  if (cmd === 'drill') {
    const r = await reserve.drill(need());
    out(opts, `drill ${r.drill?.ok ? 'passed' : 'FAILED'} (#${r.seq})`, { type: r.type, seq: r.seq, ok: r.drill?.ok === true });
    return r.drill?.ok ? 0 : 1;
  }
  throw new Usage(`unknown command "${cmd}"`);
}

run(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
  if (e instanceof Refused) { process.stderr.write(`reserve: refused: ${e.message}\n`); process.exit(3); }
  if (e instanceof Usage) { process.stderr.write(`reserve: ${e.message}\n\n${HELP}\n`); process.exit(2); }
  const coded = e instanceof ReserveError || e?.name === 'AnchorError'; // hcs-anchor's errors (the anchorer built by --anchor-operator-file) carry a code and a message that never holds a key
  const code = coded ? e.code : 'error';
  const law = ['key_perms', 'keys_exist', 'keys_incomplete', 'reclaim_not_approved', 'reclaim_not_allowed', 'bad_approval', 'reclaim_refused', 'path_escape', 'owner_mismatch', 'not_hybrid'].includes(code) || e?.name === 'AnchorError';
  process.stderr.write(`reserve: ${code}: ${coded ? e.message : 'unexpected failure'}\n`);
  if (process.env.OHANA_DEBUG === '1' && e?.stack) process.stderr.write(`${e.stack}\n`); // a stack only when asked (it may name host paths)
  process.exit(law ? 3 : 1);
});
