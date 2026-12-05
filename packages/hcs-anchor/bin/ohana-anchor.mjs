#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana-anchor — anchor the hash of a signed Reserve receipt on a Hedera Consensus Service topic, and read it back from a public mirror node.
//
//   ohana-anchor dry-run       (--receipt <json|jsonl> | --file <bytes> --kind <k> | --sha256 <hex> --kind <k>) [--topic 0.0.x] [--network testnet] [--json]
//                              the exact bytes that WOULD be submitted; no network, no key
//   ohana-anchor topic-create  --operator-file </abs/0600 file> | --operator-fd <n>  [--network testnet] [--memo "…"] [--no-submit-key] [--dry-run] [--json]
//   ohana-anchor anchor        --topic 0.0.x (--receipt … | --file … --kind … | --sha256 … --kind …) --operator-file … | --operator-fd …  [--network testnet] [--dry-run] [--json]
//   ohana-anchor verify        --topic 0.0.x (--receipt … | --file … [--kind …] | --sha256 … [--kind …]) [--network testnet] [--base URL] [--second URL] [--max-pages 20] [--json]
//   ohana-anchor compare       --topic 0.0.x --receipts <jsonl> (--owner-pub <b64u> | --allow-untrusted) [--network testnet] [--base URL] [--max-pages 20] [--json]
//                              verify the signed chain (packages/reserve, law L22: against the owner key you NAME) and look every receipt up in one bounded read
//   ohana-anchor preflight     (--evm-address 0x… | --account 0.0.x) [--network mainnet] [--anchors 3] [--topic 0.0.x] [--base URL] [--json]
//                              KEYLESS: the account on the public mirror (not created yet · hollow · ECDSA · other key), the network's exchange rate, and what each write
//                              of the plan costs, in order, with the recommended --max-fee for each. Nothing is signed or sent. Default network here: mainnet.
//   mainnet: --network mainnet --i-mean-mainnet AND OHANA_MAINNET=1 in the environment, else refused (laws L16/L19), AND every mainnet write needs --max-fee <HBAR>.
//   operator file (mode 0600): ACCOUNT_ID=0.0.1234 / PRIVATE_KEY=<hex or DER> [/ KEY_TYPE=ecdsa|ed25519|der] [/ EVM_ADDRESS=0x… or EVM_ALIAS=0x…] [/ NETWORK=mainnet]. ACCOUNT_ID may be empty or left out for an
//   ECDSA key: the account is then resolved from the mirror by the EVM address the key derives to. Keys never travel in argv (law L2).
// Exit codes: 0 ok · 1 failed · 2 usage · 3 refused by a law (a key in argv, a loose key file, mainnet without the flags or without --max-fee) · verify/compare: 0 anchored ·
// 10 not found (in the window) · 20 ambiguous · 30 honest failure · preflight: 0 READY · 11 NOT_CREATED (no HBAR sent to the address yet) · 12 UNDERFUNDED · 13 REFUSED · 30 mirror failure
import { readFileSync } from 'node:fs';
import { AnchorError, buildAnchor, receiptAnchor, sha256Hex, parseAnchor, KIND_RE } from '../src/envelope.mjs';
import { DEFAULT_MAX_PAGES, EXIT, compareChain, hashscanTopicUrl, verifyAnchor, verdictExit } from '../src/readback.mjs';
import { assertArgvHygiene, readOperator } from '../src/operator.mjs';
import { DEFAULT_NETWORK, createTopic, submitAnchor } from '../src/anchor.mjs';
import { PREFLIGHT_EXIT, preflight } from '../src/mainnet.mjs';

const COMMANDS = ['dry-run', 'topic-create', 'anchor', 'verify', 'compare', 'preflight'];
const FLAGS = {
  'dry-run': ['receipt', 'file', 'kind', 'sha256', 'topic', 'network', 'json'],
  'topic-create': ['operator-file', 'operator-fd', 'network', 'memo', 'no-submit-key', 'dry-run', 'json', 'i-mean-mainnet', 'max-fee', 'base'],
  anchor: ['topic', 'receipt', 'file', 'kind', 'sha256', 'operator-file', 'operator-fd', 'network', 'dry-run', 'json', 'i-mean-mainnet', 'max-fee', 'base'],
  preflight: ['evm-address', 'account', 'network', 'anchors', 'topic', 'base', 'json'],
  verify: ['topic', 'receipt', 'file', 'kind', 'sha256', 'network', 'base', 'second', 'max-pages', 'json'],
  compare: ['topic', 'receipts', 'owner-pub', 'allow-untrusted', 'network', 'base', 'max-pages', 'json'],
};
const BOOL = new Set(['json', 'dry-run', 'no-submit-key', 'i-mean-mainnet', 'allow-untrusted']);
const USAGE = 'usage: ohana-anchor <dry-run|topic-create|anchor|verify|compare|preflight> [flags] — see the header of this file or README.md';
const LAW_EXIT = new Set(['key_in_argv', 'key_perms', 'mainnet_refused', 'max_fee_required', 'network_mismatch']);

class Usage extends Error {}

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  if (!COMMANDS.includes(cmd)) throw new Usage(USAGE);
  const allowed = FLAGS[cmd];
  const o = { cmd };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) throw new Usage(`unexpected argument "${a}"`);
    let name = a.slice(2); let value;
    const eq = name.indexOf('=');
    if (eq >= 0) { value = name.slice(eq + 1); name = name.slice(0, eq); }
    if (!allowed.includes(name)) throw new Usage(`unknown flag --${name} for ${cmd}`);
    if (BOOL.has(name)) { if (value !== undefined) throw new Usage(`--${name} takes no value`); o[name] = true; continue; }
    if (value === undefined) { value = rest[++i]; if (value === undefined || value.startsWith('--')) throw new Usage(`--${name} needs a value`); }
    if (name in o) throw new Usage(`--${name} given twice`);
    o[name] = value;
  }
  return o;
}

/** The last receipt of a .json / .jsonl file (the Reserve appends one canonical line per receipt). The receipt is DATA: `type` and `id` only are used. */
function readReceipt(path) {
  const lines = readFileSync(path, 'utf8').split('\n').filter((l) => l.trim());
  if (!lines.length) throw new AnchorError('bad_receipt', 'the receipt file is empty');
  let r;
  try { r = JSON.parse(lines[lines.length - 1]); } catch { throw new AnchorError('bad_receipt', 'the receipt file is not JSON'); }
  return r;
}

/** The envelope bytes named by the flags. `kind` is required when hashing bytes (a receipt carries its own); verify may leave it out. */
function envelopeOf(o, { needKind }) {
  const sources = ['receipt', 'file', 'sha256'].filter((k) => o[k] !== undefined);
  if (sources.length !== 1) throw new Usage('give exactly one of --receipt <file>, --file <bytes> --kind <k>, --sha256 <hex> --kind <k>');
  if (o.receipt !== undefined) {
    if (o.kind !== undefined) throw new Usage('--kind is taken from the receipt type; do not pass it with --receipt');
    const r = readReceipt(o.receipt);
    return { bytes: receiptAnchor(r), sha256: String(r.id).toLowerCase(), kind: r.type, receipt: r };
  }
  const digest = o.file !== undefined ? sha256Hex(readFileSync(o.file)) : String(o.sha256).toLowerCase();
  if (o.kind === undefined) {
    if (needKind) throw new Usage('--kind <k> is required with --file / --sha256');
    if (!/^[0-9a-f]{64}$/.test(digest)) throw new AnchorError('bad_sha256', 'sha256 must be 64 hex characters');
    return { bytes: null, sha256: digest, kind: null };
  }
  if (!KIND_RE.test(o.kind)) throw new AnchorError('bad_kind', 'kind must match [a-z0-9][a-z0-9-]{0,23}');
  return { bytes: buildAnchor(digest, o.kind), sha256: digest, kind: o.kind };
}

function operatorOf(o) {
  const fd = o['operator-fd'] !== undefined ? Number(o['operator-fd']) : undefined;
  if (fd !== undefined && !Number.isInteger(fd)) throw new Usage('--operator-fd needs an integer');
  return readOperator({ file: o['operator-file'], fd });
}

const pages = (o) => { if (o['max-pages'] === undefined) return DEFAULT_MAX_PAGES; const n = Number(o['max-pages']); if (!Number.isInteger(n) || n < 1) throw new Usage('--max-pages needs an integer ≥ 1'); return n; };
const out = (o, obj, human, scrub = (s) => s) => { process.stdout.write(scrub(o.json ? JSON.stringify(obj, null, 2) : human) + '\n'); };

async function main(argv) {
  assertArgvHygiene(argv); // before anything is parsed: a key in argv is refused and never echoed
  const o = parseArgs(argv);
  const network = o.network ?? DEFAULT_NETWORK;
  const iMeanMainnet = o['i-mean-mainnet'] === true;
  let scrub = (s) => s;

  if (o.cmd === 'dry-run') {
    const env = envelopeOf(o, { needKind: true });
    const r = { dry_run: true, network, topic: o.topic ?? null, bytes_ascii: env.bytes.toString('ascii'), bytes_base64: env.bytes.toString('base64'), bytes_length: env.bytes.length, kind: env.kind, sha256: env.sha256, hashscan: o.topic ? hashscanTopicUrl(network, o.topic) : null };
    out(o, r, r.bytes_ascii);
    return 0;
  }

  if (o.cmd === 'topic-create') {
    const dryRun = o['dry-run'] === true;
    const hasOp = o['operator-file'] !== undefined || o['operator-fd'] !== undefined;
    if (!dryRun && !hasOp) throw new Usage('topic-create needs --operator-file </abs/0600 file> or --operator-fd <n> (or --dry-run)');
    const operator = hasOp ? operatorOf(o) : null; // a given operator file is checked even in a dry run: a loose key file is refused whatever else happens
    if (operator) scrub = operator.scrub;
    const r = await createTopic({ network, operator, memo: o.memo, submitKey: o['no-submit-key'] !== true, iMeanMainnet, dryRun, maxFee: o['max-fee'] ?? null, mirrorBase: o.base ?? null });
    out(o, r, dryRun ? `DRY RUN · would create a topic on ${network} with memo "${r.memo}" and ${r.submit_key ? 'a submit key' : 'no submit key'}; paid by ${r.operator_account ?? '(operator not given, or resolved from the mirror at write time)'} · fee cap ${r.max_fee_hbar ?? (network === 'mainnet' ? '(required: --max-fee)' : 'SDK default')}` : `topic ${r.topic} created on ${network} · ${r.status} · paid by ${r.operator_account}${r.completes_hollow_account ? ' (this transaction completed the hollow account)' : ''} · tx ${r.transaction_id} · ${r.hashscan}`, scrub);
    return 0;
  }

  if (o.cmd === 'anchor') {
    if (o.topic === undefined) throw new Usage('anchor needs --topic 0.0.x');
    const dryRun = o['dry-run'] === true;
    const env = envelopeOf(o, { needKind: true });
    const hasOp = o['operator-file'] !== undefined || o['operator-fd'] !== undefined;
    if (!dryRun && !hasOp) throw new Usage('anchor needs --operator-file </abs/0600 file> or --operator-fd <n> (or --dry-run)');
    const operator = hasOp ? operatorOf(o) : null;
    if (operator) scrub = operator.scrub;
    const r = await submitAnchor({ network, topic: o.topic, bytes: env.bytes, operator, iMeanMainnet, dryRun, maxFee: o['max-fee'] ?? null, mirrorBase: o.base ?? null });
    out(o, r, dryRun ? `DRY RUN · would submit ${r.bytes_length} bytes to ${o.topic} on ${network}: ${r.bytes_ascii}` : `anchored · ${network} · topic ${o.topic} · seq ${r.sequence} · consensus ${r.consensus_timestamp ?? '(mirror not caught up yet)'} · tx ${r.transaction_id} · ${r.hashscan}`, scrub);
    return 0;
  }

  if (o.cmd === 'preflight') {
    const anchors = o.anchors === undefined ? 3 : Number(o.anchors);
    if (!Number.isInteger(anchors)) throw new Usage('--anchors needs an integer');
    const r = await preflight({ network: o.network ?? 'mainnet', evmAddress: o['evm-address'] ?? null, account: o.account ?? null, anchors, topic: o.topic ?? null, base: o.base ?? null });
    const lines = [
      `${r.verdict} · ${r.network} · ${r.why}`,
      `account: ${r.account.state}${r.account.id ? ` · ${r.account.id}` : ''}${r.account.evm_address ? ` · ${r.account.evm_address}` : ''}${r.account.key_type ? ` · key ${r.account.key_type}` : ''}${r.account.balance_hbar !== null ? ` · balance ${r.account.balance_hbar} HBAR (mirror ${r.account.balance_timestamp})` : ''}${r.account.hashscan ? ` · ${r.account.hashscan}` : ''}`,
      `exchange rate (mirror ${r.exchange_rate.mirror_timestamp}): 1 HBAR = $${r.exchange_rate.usd_per_hbar_current} now, $${r.exchange_rate.usd_per_hbar_next} next — fees below use the worse of the two`,
      ...r.steps.map((s, i) => s.step === 'fund'
        ? `${i + 1}. fund (HIS HANDS): send HBAR to ${s.to} — the sender pays about ${s.sender_fee.hbar} HBAR (${s.sender_fee.usd}) for the transfer + the account creation; the result is ${s.result}`
        : s.step === 'topic-create'
          ? `${i + 1}. topic-create: ${s.fee.hbar} HBAR (${s.fee.usd}) · --max-fee ${s.max_fee_hbar}${s.completes_hollow_account ? ' · this first transaction completes the hollow account' : ''}`
          : `${i + 1}. anchor × ${s.count}: ${s.fee_each.hbar} HBAR (${s.fee_each.usd}) each · --max-fee ${s.max_fee_hbar}`),
      `total paid by our account: ${r.total.hbar} HBAR · fees: ${r.fee_source}`,
    ];
    out(o, r, lines.join('\n'));
    return PREFLIGHT_EXIT[r.verdict];
  }

  if (o.cmd === 'verify') {
    if (o.topic === undefined) throw new Usage('verify needs --topic 0.0.x');
    const env = envelopeOf(o, { needKind: false });
    const r = await verifyAnchor({ sha256: env.sha256, topic: o.topic, kind: env.kind, network, base: o.base ?? null, secondBase: o.second ?? null, maxPages: pages(o) });
    const a = r.anchors[0];
    out(o, r, `${r.verdict} · topic ${r.topic_id} · ${r.network} · sha256 ${r.sha256.slice(0, 16)}… · scanned ${r.scanned_messages}${r.scan_window.truncated ? ` (window ${r.scan_window.oldest_seq}→${r.scan_window.newest_seq}, truncated)` : ''} · ${a ? `seq ${a.sequence_number} @ ${a.consensus_timestamp}` : 'no anchor'}`);
    return verdictExit(r);
  }

  if (o.cmd === 'compare') {
    if (o.topic === undefined || o.receipts === undefined) throw new Usage('compare needs --topic 0.0.x and --receipts <jsonl>');
    if ((o['owner-pub'] === undefined) === (o['allow-untrusted'] !== true)) throw new Usage('compare needs the owner key you trust (--owner-pub <b64u>) or the explicit --allow-untrusted (then nothing is "trusted")');
    const { verifyReceiptLines } = await import('../../reserve/src/receipts.mjs');
    const text = readFileSync(o.receipts, 'utf8');
    const chain = verifyReceiptLines(text, o['owner-pub'] !== undefined ? { ownerPub: o['owner-pub'] } : { allowSelfSigned: true });
    if (!chain.ok) { out(o, { chain, receipts: null }, `CHAIN INVALID · ${chain.errors.length} error(s): ${chain.errors.slice(0, 3).map((e) => e.code).join(', ')} — nothing was looked up`); return 1; }
    const receipts = text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
    const r = await compareChain(receipts, { topic: o.topic, network, base: o.base ?? null, maxPages: pages(o) });
    const verdict = r.receipts.every((x) => x.verdict === 'ANCHORED') ? 'ANCHORED' : r.receipts.some((x) => x.verdict === 'AMBIGUOUS') ? 'AMBIGUOUS' : r.window_truncated ? 'NOT_FOUND_IN_WINDOW' : 'NOT_FOUND';
    out(o, { chain: { ok: chain.ok, trusted: chain.trusted, count: chain.count, self_signed: chain.self_signed === true }, verdict, ...r }, `${verdict} · chain ${chain.trusted ? 'trusted' : 'consistent, NOT trusted (no owner key named)'} · ${r.anchored}/${r.receipts.length} receipts anchored on ${r.topic_id} (${r.network}) · scanned ${r.scanned_messages}${r.window_truncated ? ' (window truncated)' : ''}`);
    return verdictExit({ verdict });
  }
  throw new Usage(USAGE);
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
  if (e instanceof Usage) { process.stderr.write(`ohana-anchor: ${e.message}\n`); process.exitCode = 2; return; }
  const code = e instanceof AnchorError ? e.code : (e?.code ?? 'error');
  // never a key: the message of an AnchorError is this package's own text; anything else is reduced to its code and name
  const text = e instanceof AnchorError ? e.message : `${e?.name ?? 'Error'}${typeof e?.message === 'string' && !/[0-9a-f]{32,}/i.test(e.message) ? `: ${e.message.slice(0, 200)}` : ''}`;
  process.stderr.write(`ohana-anchor: ${code}: ${text}\n`);
  process.exitCode = LAW_EXIT.has(code) ? 3 : (e instanceof AnchorError && ['mirror_unreachable', 'mirror_http', 'mirror_bad_json', 'mirror_bad_shape', 'account_not_found'].includes(code) ? EXIT.ERROR : 1);
});
