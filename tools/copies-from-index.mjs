#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// copies-from-index — the library's 🌊 network copies, from PROOF files only (lane library-copies, the night before the mainnet day, 5–6 Dec 2026).
// A tool written by machines of the ʻohana. It reads files on disk and writes one JSON file; it touches no network, no key and no wallet.
//
//   node tools/copies-from-index.mjs [--swarm-index F]… [--filecoin-index F]… [--anchors F]…
//                                    [--capsule-layer synthetic|private-ciphertext] [--swarm-chain mainnet|testnet] [--filecoin-chain mainnet|calibration]
//                                    (--out site/data/copies.json | --check site/data/copies.json) [--html site/index.html] [--json]
//   --html FILE   also writes (or, with --check, compares) the strip's STATIC block between <!-- ohana:copies:start --> and <!-- ohana:copies:end -->: the same
//                 list as static HTML (site/js/copies.mjs copiesHtml) — the first paint and the no-script fallback say what the list says, never a stale "no copy yet".
//
// INPUT 1 — the copy driver's index files (tools/sanctuary-copy.mjs writes one ONLY after a full proof; read its code for the shape):
//   swarm bundle   { written_at, network:'swarm', reference, sha256, cid, bytes, files, manifest_sha256, proof:{ reference, retrievable:true, gateway, … } }
//                  → the PUBLIC layer; the driver uploads the tar with POST /bytes, so the read link is GET /bytes/{ref} (raw bytes, the tar as stored)
//   swarm capsule  { written_at, network:'swarm', capsule_id, objects, bytes, copies:[{ path, reference, cid, bytes }], proofs, verified_from }
//                  → a sealed capsule (its layer is YOURS to name: --capsule-layer synthetic|private-ciphertext); the reference shown is its signed header's
//   filecoin       `sanctuary-copy filecoin` (merged 5–6 Dec 2026) writes { written_at, network:'filecoin', chain, chain_id, sdk, what:'bundle'|'capsule', … }:
//                  bundle  → pieceCid, sha256, bytes, files, manifest_sha256, proof:{ … }
//                  capsule → capsule_id, objects, bytes, pieces_proven, min_copies, copies:[{ path, pieceCid, cid, bytes }], proofs:[{ path, pieceCid, … }], index
//                  Every piece must carry the driver's OWN success proof (proveFilecoinPiece): piece_cid_recomputed true for the PieceCID named · sdk_download
//                  'exact' (a fresh download by PieceCID = our sha-256) · proven_copies ≥ min_copies ≥ 1 provider copies served:true on a plain https GET.
//                  A missing, empty or partial proof list is REFUSED (PAʻA round 2, L-H1: the first version compared the list with a number — backwards).
//                  The chain: `chain` (mainnet|calibration) and `chain_id` (314|314159) must agree (and --filecoin-chain, when given).
//   A `<index>.partial.json` / `.partial.<time>.json` (the driver's UNPROVEN leftovers: `pushed_references` | `pushed_pieces`, status UNPROVEN or IN PROGRESS)
//   is REFUSED, by name and by content: nothing unproven reaches the shelf.
// INPUT 2 — the hcs-anchor CLI's --json results (packages/hcs-anchor/bin/ohana-anchor.mjs), one object or an array per file:
//   `anchor --json` (dry_run:false, status SUCCESS, a sequence) or `verify --json` (verdict ANCHORED). A dry run, any other verdict or a network
//   other than mainnet/testnet is refused. An anchor belongs to the copy whose INDEX FILE it anchored (`ohana-anchor anchor --file <index.json> --kind copy`)
//   or, for a bundle, whose tar it anchored (the index's `sha256`); an anchor that matches no copy is refused (wrong file passed).
// OUTPUT — site/data/copies.json, spec ohana-copies/0.1, checked entry by entry with the page's OWN checker (site/js/copies.mjs checkCopy), sorted, with
//   no time of its own (proven_at is the index's written_at: the driver writes the index only after the proof) — the same inputs give the same bytes.
// Exit: 0 written/current · 1 --check: the file differs · 2 usage · 3 refused.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { SPEC, LIMITS, NETWORKS, SWARM_GATEWAY, HTML_START, HTML_END, checkCopy, copiesView, copiesHtml } from '../site/js/copies.mjs';
import { parsePieceCidV2 } from '../packages/reserve/src/piece-cid.mjs';
import { parseAnchor } from '../packages/hcs-anchor/src/envelope.mjs';

export class Refusal extends Error { constructor(m) { super(m); this.exit = 3; } }
export class Usage extends Error { constructor(m) { super(m); this.exit = 2; } }

const HEX64 = /^[0-9a-f]{64}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const TOPIC = /^\d{1,6}\.\d{1,6}\.\d{1,12}$/;
const CONSENSUS = /^\d{9,11}\.\d{9}$/;
const MAX_INPUT = 1 << 20; // an index or anchor file over 1 MiB is not what our tools write
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const posInt = (n) => Number.isSafeInteger(n) && n >= 1;
const LAYERS_FOR_CAPSULES = ['synthetic', 'private-ciphertext'];
const FILECOIN_CHAIN_IDS = Object.freeze({ 314: 'mainnet', 314159: 'calibration' }); // storage-filecoin.mjs header: 314159 calibration · 314 mainnet

function readInput(path, what) {
  if (!existsSync(path)) throw new Usage(`${what}: no such file (${basename(path)})`);
  const buf = readFileSync(path);
  if (buf.length > MAX_INPUT) throw new Refusal(`refused: ${what} ${basename(path)} is larger than 1 MiB`);
  let json; try { json = JSON.parse(buf.toString('utf8')); } catch { throw new Refusal(`refused: ${what} ${basename(path)} is not JSON`); }
  return { buf, json, name: basename(path) };
}

/** the https origin of the node that proved the copy — a loopback or plain-http proof is a rehearsal, never a public copy */
function httpsOrigin(v, what) {
  let u; try { u = new URL(String(v)); } catch { throw new Refusal(`refused: ${what} is not a URL`); }
  if (u.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) throw new Refusal(`refused: ${what} (${u.origin}) is not a public https node — a loopback proof is a rehearsal, not a network copy`);
  return u.origin;
}

function swarmChainOf(checkedFrom, flag) {
  if (flag !== undefined && !NETWORKS.swarm.chains.includes(flag)) throw new Usage('--swarm-chain must be mainnet or testnet');
  if (checkedFrom === SWARM_GATEWAY) {
    if (flag === 'testnet') throw new Refusal(`refused: --swarm-chain testnet, but the proof came from ${SWARM_GATEWAY}, the public MAINNET gateway`);
    return 'mainnet';
  }
  if (!flag) throw new Refusal(`refused: the index does not name the Swarm chain and its proof did not come from ${SWARM_GATEWAY} — say --swarm-chain mainnet|testnet`);
  return flag;
}

function filecoinChainOf(idx, flag) {
  if (flag !== undefined && !NETWORKS.filecoin.chains.includes(flag)) throw new Usage('--filecoin-chain must be mainnet or calibration');
  const said = [];
  if (idx.chain !== undefined) { if (!NETWORKS.filecoin.chains.includes(idx.chain)) throw new Refusal(`refused: unknown Filecoin chain in the index (${String(idx.chain).slice(0, 20)})`); said.push(idx.chain); }
  if (idx.chain_id !== undefined) { const c = FILECOIN_CHAIN_IDS[idx.chain_id]; if (!c) throw new Refusal(`refused: unknown Filecoin chain id in the index (${String(idx.chain_id).slice(0, 12)})`); said.push(c); }
  if (flag) said.push(flag);
  if (!said.length) throw new Refusal('refused: the Filecoin index does not name its chain — say --filecoin-chain mainnet|calibration');
  if (new Set(said).size > 1) throw new Refusal(`refused: the Filecoin chain disagrees with itself (${said.join(' vs ')})`);
  return said[0];
}

function refuseUnproven(file, idx) {
  if (/\.partial(?:\.[^/]*)?\.json$/i.test(file.name)) throw new Refusal(`refused: ${file.name} is a .partial.json — the driver's UNPROVEN leftovers of a failed run; nothing unproven reaches the shelf`);
  if (!idx || typeof idx !== 'object' || Array.isArray(idx)) throw new Refusal(`refused: ${file.name} is not an index object`);
  if (/UNPROVEN|IN PROGRESS/i.test(String(idx.status ?? '')) || Object.hasOwn(idx, 'pushed_references') || Object.hasOwn(idx, 'pushed_pieces') || Object.hasOwn(idx, 'error')) throw new Refusal(`refused: ${file.name} is marked UNPROVEN (a failed run) — nothing unproven reaches the shelf`);
  if (!UTC.test(String(idx.written_at ?? ''))) throw new Refusal(`refused: ${file.name} has no written_at UTC time (the moment of its proof)`);
}

/**
 * The driver's success rule for ONE Filecoin piece, read back from its own proof record (tools/sanctuary-copy.mjs proveFilecoinPiece returns it only on success):
 * the PieceCID recomputed from our bytes is the one named · the SDK's download by PieceCID gave our sha-256 · at least min_copies (≥ 1) provider copies served our
 * bytes on a plain https GET. Anything missing or less → refused.
 */
export function checkFilecoinProof(p, pieceCid, where, minCopies) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Refusal(`refused: ${where}: no proof for this piece`);
  if (p.pieceCid !== pieceCid) throw new Refusal(`refused: ${where}: the proof names another PieceCID`);
  if (p.piece_cid_recomputed !== true) throw new Refusal(`refused: ${where}: the PieceCID was not recomputed from our bytes`);
  if (p.sdk_download !== 'exact' || !HEX64.test(String(p.sha256))) throw new Refusal(`refused: ${where}: no exact download by PieceCID`);
  if (!posInt(p.min_copies) || (minCopies !== undefined && p.min_copies !== minCopies)) throw new Refusal(`refused: ${where}: min_copies not understood`);
  const served = (Array.isArray(p.copies) ? p.copies : []).filter((c) => c && c.served === true && /^https:\/\//.test(String(c.retrievalUrl ?? '')));
  if (!posInt(p.proven_copies) || p.proven_copies < p.min_copies || served.length !== p.proven_copies) throw new Refusal(`refused: ${where}: fewer than ${p.min_copies} provider copies served our bytes on a plain https GET`);
  // 23 Dec 2026 (the deal state): a proof written since then names how many copies it REQUIRED (min_copies, or every requested copy when the service said
  // complete:false) and the state it saw; an older proof has neither and is judged on min_copies alone, as before
  if (p.required_copies !== undefined && (!posInt(p.required_copies) || p.required_copies < p.min_copies || p.proven_copies < p.required_copies)) throw new Refusal(`refused: ${where}: the proof required ${p.required_copies} copies and proved ${p.proven_copies}`);
  if (p.deal_state !== undefined && !['complete', 'incomplete-but-every-copy-served', 'unreported'].includes(p.deal_state)) throw new Refusal(`refused: ${where}: deal_state not understood`);
  return p;
}

/** one driver index file → one copy entry (without its anchor) + the digests an anchor may name */
export function copyFromIndex(file, network, opts = {}) {
  const idx = file.json;
  refuseUnproven(file, idx);
  if (!Object.hasOwn(NETWORKS, String(idx.network))) throw new Refusal(`refused: ${file.name} names an unknown network (${String(idx.network).slice(0, 20)})`);
  if (idx.network !== network) throw new Refusal(`refused: ${file.name} is a ${idx.network} index, passed as --${network}-index`);
  const isCapsule = Object.hasOwn(idx, 'capsule_id');
  const digests = [sha256(file.buf)];
  const entry = { network, chain: null, layer: null, ref: null, read_via: null, objects: null, files: null, bytes: null, state: 'proven', proven_at: idx.written_at, checked_from: null, index_sha256: digests[0], anchor: null };
  const refKey = network === 'swarm' ? 'reference' : 'pieceCid';
  const checkRef = (r, where) => {
    if (network === 'swarm') { if (!HEX64.test(String(r))) throw new Refusal(`refused: ${where} is not a 64-hex Swarm reference`); return String(r); }
    try { return parsePieceCidV2(String(r)) && String(r); } catch { throw new Refusal(`refused: ${where} is not a PieceCID v2`); }
  };
  if (isCapsule) {
    if (!opts.capsuleLayer) throw new Usage(`${file.name} is a capsule copy: say what it holds with --capsule-layer synthetic|private-ciphertext`);
    if (!LAYERS_FOR_CAPSULES.includes(opts.capsuleLayer)) throw new Usage('--capsule-layer must be synthetic or private-ciphertext');
    const copies = Array.isArray(idx.copies) ? idx.copies : [];
    if (!posInt(idx.objects) || copies.length !== idx.objects || !posInt(idx.bytes)) throw new Refusal(`refused: ${file.name}: objects, bytes and the list of copies disagree`);
    for (const c of copies) checkRef(c && c[refKey], `${file.name}: ${String(c && c.path).slice(0, 80)}`);
    if (network === 'swarm') {
      // the swarm driver counts its proofs (one confirmRetrievable per object, each an independent read)
      if (typeof idx.proofs !== 'number' || idx.proofs !== idx.objects) throw new Refusal(`refused: ${file.name}: ${String(idx.proofs).slice(0, 12)} proofs for ${idx.objects} objects — every object must be proven`);
    } else {
      // the filecoin driver lists them: one proof record per piece, each meeting the success rule; nothing missing, nothing extra
      if (idx.what !== 'capsule') throw new Refusal(`refused: ${file.name}: not a capsule index written by \`sanctuary-copy filecoin --capsule\``);
      if (!posInt(idx.min_copies)) throw new Refusal(`refused: ${file.name}: no min_copies — the driver names how many provider copies had to serve each piece`);
      const proofs = Array.isArray(idx.proofs) ? idx.proofs : [];
      if (!proofs.length || proofs.length !== idx.objects || idx.pieces_proven !== idx.objects) throw new Refusal(`refused: ${file.name}: ${proofs.length} piece proofs for ${idx.objects} objects — every piece must be proven`);
      const used = new Set();
      for (const c of copies) {
        const mine = proofs.filter((q) => q && typeof q.path === 'string' && q.path && c.path.endsWith(`/${q.path}`));
        if (mine.length !== 1 || used.has(mine[0].path)) throw new Refusal(`refused: ${file.name}: not exactly one proof for ${String(c.path).slice(-60)}`);
        used.add(mine[0].path);
        checkFilecoinProof(mine[0], c.pieceCid, `${file.name}: ${mine[0].path}`, idx.min_copies);
      }
    }
    const header = copies.filter((c) => typeof c.path === 'string' && c.path.endsWith('/capsule.json'));
    if (header.length !== 1) throw new Refusal(`refused: ${file.name}: not exactly one signed header (capsule.json) among the copies`);
    entry.layer = opts.capsuleLayer; entry.ref = String(header[0][refKey]); entry.objects = idx.objects; entry.bytes = idx.bytes;
    if (network === 'swarm') entry.checked_from = httpsOrigin(idx.verified_from, `${file.name}: verified_from`);
  } else {
    entry.ref = checkRef(idx[refKey], `${file.name}: ${refKey}`);
    if (!HEX64.test(String(idx.sha256)) || !HEX64.test(String(idx.manifest_sha256)) || !posInt(idx.bytes) || !posInt(idx.files)) throw new Refusal(`refused: ${file.name} is neither a capsule nor a bundle index (sha256, manifest_sha256, bytes, files)`);
    entry.layer = 'public'; entry.objects = 1; entry.files = idx.files; entry.bytes = idx.bytes;
    digests.push(String(idx.sha256));
    if (network === 'swarm') {
      const p = idx.proof;
      if (!p || p.retrievable !== true || p.reference !== entry.ref) throw new Refusal(`refused: ${file.name}: no independent read proof for this reference`);
      entry.checked_from = httpsOrigin(p.gateway, `${file.name}: proof.gateway`);
    } else {
      if (idx.what !== 'bundle') throw new Refusal(`refused: ${file.name}: not a bundle index written by \`sanctuary-copy filecoin --bundle\``);
      const p = checkFilecoinProof(idx.proof, entry.ref, `${file.name}: proof`);
      if (p.sha256 !== idx.sha256 || p.bytes !== idx.bytes) throw new Refusal(`refused: ${file.name}: the proof read back other bytes than the tar`);
    }
  }
  if (network === 'swarm') { entry.chain = swarmChainOf(entry.checked_from, opts.swarmChain); entry.read_via = 'bytes'; } // the driver uploads with POST /bytes (raw data, no manifest)
  else entry.chain = filecoinChainOf(idx, opts.filecoinChain);
  return { entry, digests };
}

/** one hcs-anchor --json result → { network, topic, sequence, consensus_timestamp, digest } — or a refusal */
export function anchorFrom(r, where) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Refusal(`refused: ${where} is not an anchor result`);
  if (r.dry_run === true) throw new Refusal(`refused: ${where} is a DRY RUN — it anchored nothing`);
  let a;
  if (Object.hasOwn(r, 'verdict')) {
    if (r.verdict !== 'ANCHORED') throw new Refusal(`refused: ${where} says ${String(r.verdict).slice(0, 24)}, not ANCHORED`);
    const hit = Array.isArray(r.anchors) ? r.anchors[0] : null;
    a = { network: r.network, topic: r.topic_id, sequence: hit?.sequence_number, consensus_timestamp: hit?.consensus_timestamp ?? null, digest: String(r.sha256 ?? '').toLowerCase() };
  } else {
    if (r.action !== 'anchor' || r.dry_run !== false || r.status !== 'SUCCESS') throw new Refusal(`refused: ${where} is not a successful \`ohana-anchor anchor --json\` result (status ${String(r.status).slice(0, 24)})`);
    const env = parseAnchor(String(r.bytes_ascii ?? ''));
    if (!env) throw new Refusal(`refused: ${where}: its bytes are not an ohatag/0.1 line`);
    a = { network: r.network, topic: r.topic, sequence: r.sequence, consensus_timestamp: r.consensus_timestamp ?? null, digest: env.sha256 };
  }
  if (a.network !== 'mainnet' && a.network !== 'testnet') throw new Refusal(`refused: ${where}: unknown anchor network (${String(a.network).slice(0, 20)}) — mainnet or testnet only`);
  if (!TOPIC.test(String(a.topic)) || !posInt(a.sequence) || !HEX64.test(a.digest)) throw new Refusal(`refused: ${where}: topic, sequence or digest not understood`);
  if (a.consensus_timestamp !== null && !CONSENSUS.test(String(a.consensus_timestamp))) throw new Refusal(`refused: ${where}: consensus timestamp not understood`);
  return a;
}

/** index.html with its static strip block set to `doc` (the same list as static HTML); refuses a page without exactly one pair of markers */
export function withStaticBlock(html, doc) {
  const a = html.split(HTML_START).length - 1; const b = html.split(HTML_END).length - 1;
  if (a !== 1 || b !== 1 || html.indexOf(HTML_START) > html.indexOf(HTML_END)) throw new Refusal(`refused: the page has no single ${HTML_START} … ${HTML_END} block for the strip`);
  return html.slice(0, html.indexOf(HTML_START) + HTML_START.length) + copiesHtml(copiesView(doc)) + html.slice(html.indexOf(HTML_END));
}

/** everything → the copies.json document (an object) + human lines. Pure over the files it is given. */
export function buildCopies({ swarm = [], filecoin = [], anchors = [], capsuleLayer, swarmChain, filecoinChain } = {}) {
  const made = [];
  for (const f of swarm) made.push(copyFromIndex(f, 'swarm', { capsuleLayer, swarmChain }));
  for (const f of filecoin) made.push(copyFromIndex(f, 'filecoin', { capsuleLayer, filecoinChain }));
  if (!made.length) throw new Usage('nothing to list: pass at least one --swarm-index or --filecoin-index (the committed default with no copies is {"spec":"ohana-copies/0.1","copies":[]})');
  const keys = new Set();
  for (const { entry } of made) { const k = `${entry.network}:${entry.ref}`; if (keys.has(k)) throw new Refusal(`refused: the same copy twice (${k.slice(0, 40)}…)`); keys.add(k); }
  const found = [];
  for (const file of anchors) {
    const list = Array.isArray(file.json) ? file.json : [file.json];
    list.forEach((r, i) => found.push(anchorFrom(r, `${file.name}${list.length > 1 ? `[${i}]` : ''}`)));
  }
  for (const a of found) {
    const owners = made.filter((m) => m.digests.includes(a.digest));
    if (!owners.length) throw new Refusal(`refused: an anchor (sha256 ${a.digest.slice(0, 16)}…, ${a.network} ${a.topic} #${a.sequence}) matches no copy — it must anchor an index file (or a bundle's tar) passed here`);
    for (const m of owners) {
      const cur = m.entry.anchor;
      const better = !cur || (a.network === 'mainnet' && cur.network !== 'mainnet') || (a.network === cur.network && (a.topic < cur.topic || (a.topic === cur.topic && a.sequence < cur.sequence)));
      if (better) m.entry.anchor = { network: a.network, topic: a.topic, sequence: a.sequence, consensus_timestamp: a.consensus_timestamp };
    }
  }
  const copies = made.map((m) => m.entry).sort((x, y) => (x.proven_at < y.proven_at ? -1 : x.proven_at > y.proven_at ? 1 : x.network < y.network ? -1 : x.network > y.network ? 1 : x.ref < y.ref ? -1 : 1));
  if (copies.length > LIMITS.copies) throw new Refusal(`refused: ${copies.length} copies — the shelf shows at most ${LIMITS.copies}`);
  for (const c of copies) { const v = checkCopy(c); if (!v.ok) throw new Refusal(`refused: the page would not show ${c.network}:${c.ref.slice(0, 16)}… (${v.why})`); }
  const doc = { spec: SPEC, copies };
  const text = JSON.stringify(doc, null, 1) + '\n';
  if (Buffer.byteLength(text) > LIMITS.bytes) throw new Refusal(`refused: copies.json would be larger than ${LIMITS.bytes} bytes`);
  const lines = copies.map((c) => `${c.network} ${c.chain} · ${c.layer} · ${c.ref.slice(0, 12)}… · proven ${c.proven_at}${c.anchor ? ` · anchored on Hedera ${c.anchor.network} ${c.anchor.topic} #${c.anchor.sequence}` : ' · no anchor'}`);
  return { doc, text, lines };
}

export function main(argv = process.argv.slice(2), out = (s) => process.stdout.write(s + '\n')) {
  let v;
  try {
    ({ values: v } = parseArgs({ args: argv, strict: true, options: {
      'swarm-index': { type: 'string', multiple: true }, 'filecoin-index': { type: 'string', multiple: true }, anchors: { type: 'string', multiple: true },
      'capsule-layer': { type: 'string' }, 'swarm-chain': { type: 'string' }, 'filecoin-chain': { type: 'string' }, out: { type: 'string' }, check: { type: 'string' }, html: { type: 'string' }, json: { type: 'boolean' } } }));
  } catch (e) { throw new Usage(e.message); }
  if (!v.out === !v.check) throw new Usage('say exactly one of --out FILE (write) or --check FILE (compare)');
  const r = buildCopies({
    swarm: (v['swarm-index'] ?? []).map((p) => readInput(p, '--swarm-index')), filecoin: (v['filecoin-index'] ?? []).map((p) => readInput(p, '--filecoin-index')),
    anchors: (v.anchors ?? []).map((p) => readInput(p, '--anchors')), capsuleLayer: v['capsule-layer'], swarmChain: v['swarm-chain'], filecoinChain: v['filecoin-chain'],
  });
  const page = v.html ? (existsSync(v.html) ? readFileSync(v.html, 'utf8') : (() => { throw new Usage(`--html: no such file (${basename(v.html)})`); })()) : null;
  const pageNext = page === null ? null : withStaticBlock(page, r.doc);
  if (v.check) {
    const same = existsSync(v.check) && readFileSync(v.check, 'utf8') === r.text && (page === null || page === pageNext);
    out(v.json ? JSON.stringify({ current: same, copies: r.doc.copies.length }) : `copies-from-index --check: ${basename(v.check)}${page === null ? '' : ` + ${basename(v.html)}`} ${page === null ? 'is' : 'are'} ${same ? 'current' : 'STALE (run with --out)'}`);
    return same ? 0 : 1;
  }
  writeFileSync(v.out, r.text);
  if (pageNext !== null) writeFileSync(v.html, pageNext);
  out(v.json ? JSON.stringify({ written: basename(v.out), copies: r.doc.copies.length }) : [`copies-from-index (a tool written by machines of the ʻohana): ${basename(v.out)} · ${r.doc.copies.length} proven ${r.doc.copies.length === 1 ? 'copy' : 'copies'}`, ...r.lines.map((l) => `  ${l}`)].join('\n'));
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try { process.exitCode = main(); } catch (e) { process.stderr.write(`copies-from-index: ${e.message}\n`); process.exitCode = e.exit ?? 1; }
}
