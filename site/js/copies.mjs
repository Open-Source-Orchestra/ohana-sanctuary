// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// 🌊 The library's network copies (lane library-copies, the night before the mainnet day, 5–6 Dec 2026).
// data/copies.json lists the copies of the Sanctuary that machines of the ʻohana PROVED on a real network. It is written by
// tools/copies-from-index.mjs from the copy driver's index files (tools/sanctuary-copy.mjs) and the hcs-anchor CLI's --json results —
// never by hand. This module is pure (no DOM of its own, no network): it checks every entry and turns it into what the shelf shows.
//   * a copy is shown only when its state is `proven` and it carries a `proven_at` UTC time — anything else is left out and counted, never shown;
//   * links only: the page never fetches a gateway, a mirror or an explorer — a visitor's tap opens them (law L10, 0 external requests on load);
//   * every link is BUILT here from checked parts (a hex Swarm reference, a Hedera topic id) — no URL is ever taken from the data file;
//   * mainnet and testnet anchors look different and say so; a testnet anchor is a rehearsal and is labelled one;
//   * honest words (law L6): a Swarm copy stays while its postage stamp is paid, a Filecoin copy while its data set is paid — the shelf never claims a copy outlives its payment.
// Link patterns, from files on disk: Swarm gateway GET /bzz/{ref}/ (a manifest) and GET /bytes/{ref} (raw bytes) — tools/sanctuary-copy.mjs header and the
// Swarm smoke receipt of 5 Dec 2026 (https://api.gateway.ethswarm.org, the Swarm Foundation's public gateway on mainnet) · HashScan
// https://hashscan.io/{network}/topic/{id} — packages/hcs-anchor/src/readback.mjs hashscanTopicUrl().

export const COPIES = 'data/copies.json';
export const SPEC = 'ohana-copies/0.1';
/** size caps — the file (bytes of its text) and the number of copies the shelf shows; the tool refuses more, the page clips and says so */
export const LIMITS = Object.freeze({ bytes: 65536, copies: 12 });
export const SWARM_GATEWAY = 'https://api.gateway.ethswarm.org';
export const HASHSCAN = 'https://hashscan.io';

export const NETWORKS = Object.freeze({
  swarm: Object.freeze({ label: 'Swarm', emoji: '🐝', chains: Object.freeze(['mainnet', 'testnet']), refLabel: 'reference', kept: 'while its postage stamp is paid' }),
  filecoin: Object.freeze({ label: 'Filecoin', emoji: '🗄️', chains: Object.freeze(['mainnet', 'calibration']), refLabel: 'PieceCID', kept: 'while its data set is paid' }),
});
export const LAYERS = Object.freeze({
  public: Object.freeze({ label: 'public layer', emoji: '🌐', note: null }),
  'private-ciphertext': Object.freeze({ label: 'private · ciphertext', emoji: '🔒', note: 'ciphertext only — readable only with its owner’s key' }),
  synthetic: Object.freeze({ label: 'synthetic agent', emoji: '🧪', note: 'sealed ciphertext — readable only with its owner’s key (a synthetic agent: made-up memory, no person)' }),
});
export const ANCHOR_NETWORKS = Object.freeze(['mainnet', 'testnet']);

export const EMPTY_LINE = 'No network copy yet — the shelf is synthetic. A copy appears here only after machines of the ʻohana have read it back, byte for byte, from the network.';
export const MACHINE_LINE = 'Listed by machines of the ʻohana from the copy tool’s own proof files. This page fetches nothing from any network: every link opens only when you tap it.';
export const KEPT_LINE = 'A network copy is kept only while it is paid for: a Swarm copy while its postage stamp is paid, a Filecoin copy while its data set is paid.';

const HEX_REF = /^(?:[0-9a-f]{64}|[0-9a-f]{128})$/;
const PIECE_CID = /^bafkzcib[a-z2-7]{48,64}$/;
const TOPIC = /^\d{1,6}\.\d{1,6}\.\d{1,12}$/;
const UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?Z$/;
const CONSENSUS = /^(\d{9,11})\.(\d{9})$/;
const HTTPS_ORIGIN = /^https:\/\/[a-z0-9.-]+(?::\d{2,5})?$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const own = (o, k) => o !== null && typeof o === 'object' && Object.hasOwn(o, k);
const posInt = (n) => Number.isSafeInteger(n) && n >= 1;

/** 41233 → "41,233" (no locale: the same on every device) */
export const grouped = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** a reference for the eye — the full one goes to the copy button */
export const shortRef = (s) => (s.length > 22 ? `${s.slice(0, 10)}…${s.slice(-8)}` : s);

/** "2026-12-06T03:12:09.120Z" → "6 Dec 2026 · 03:12 UTC" — or null when it is not a real UTC time */
export function utcLabel(iso) {
  const m = UTC.exec(String(iso));
  if (!m) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 19) !== String(iso).slice(0, 19)) return null; // 2026-02-31 parses in some engines — refuse it
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]} · ${m[4]}:${m[5]} UTC`;
}

/** The read link of a Swarm copy, built from the checked reference only. `bzz` = a manifest (a folder or a file the gateway names); `bytes` = the raw bytes. */
export function swarmReadUrl(ref, via) {
  if (!HEX_REF.test(String(ref))) throw new Error('copies: not a Swarm reference');
  if (via === 'bzz') return `${SWARM_GATEWAY}/bzz/${ref}/`;
  if (via === 'bytes') return `${SWARM_GATEWAY}/bytes/${ref}`;
  throw new Error('copies: read_via must be bzz or bytes');
}

/** The page a judge clicks for an anchor: HashScan's topic page on the anchor's OWN network. */
export function hashscanUrl(network, topic) {
  if (!ANCHOR_NETWORKS.includes(network)) throw new Error('copies: an anchor network is mainnet or testnet');
  if (!TOPIC.test(String(topic))) throw new Error('copies: not a topic id');
  return `${HASHSCAN}/${network}/topic/${topic}`;
}

function anchorOf(a) {
  if (a === null || a === undefined) return { ok: true, anchor: null };
  if (typeof a !== 'object' || !ANCHOR_NETWORKS.includes(a.network) || !TOPIC.test(String(a.topic)) || !posInt(a.sequence)) return { ok: false, why: 'anchor not understood' };
  let at = null;
  if (a.consensus_timestamp !== null && a.consensus_timestamp !== undefined) {
    const m = CONSENSUS.exec(String(a.consensus_timestamp));
    if (!m) return { ok: false, why: 'anchor consensus time not understood' };
    at = utcLabel(new Date(Number(m[1]) * 1000).toISOString());
  }
  const main = a.network === 'mainnet';
  return { ok: true, anchor: {
    network: a.network, topic: String(a.topic), sequence: a.sequence, at, href: hashscanUrl(a.network, a.topic),
    label: main ? `⛓️ anchored on Hedera mainnet · topic ${a.topic} · message #${a.sequence}` : `🧪 anchored on Hedera testnet — a rehearsal network · topic ${a.topic} · message #${a.sequence}`,
  } };
}

/** One entry → { ok:true, item } or { ok:false, why }. Fail closed: anything not understood is left out. */
export function checkCopy(c) {
  if (c === null || typeof c !== 'object' || Array.isArray(c)) return { ok: false, why: 'not an object' };
  const net = own(NETWORKS, c.network) ? NETWORKS[c.network] : null;
  if (!net) return { ok: false, why: 'unknown network' };
  if (!net.chains.includes(c.chain)) return { ok: false, why: `unknown ${net.label} chain` };
  const layer = own(LAYERS, c.layer) ? LAYERS[c.layer] : null;
  if (!layer) return { ok: false, why: 'unknown layer' };
  if (c.state !== 'proven') return { ok: false, why: 'not proven' };
  const provenAt = utcLabel(c.proven_at);
  if (!provenAt) return { ok: false, why: 'no proven_at UTC time' };
  const ref = String(c.ref ?? '');
  if (c.network === 'swarm' ? !HEX_REF.test(ref) : !PIECE_CID.test(ref)) return { ok: false, why: `not a ${net.refLabel}` };
  if (!posInt(c.bytes) || !posInt(c.objects) || (c.files !== undefined && c.files !== null && !posInt(c.files))) return { ok: false, why: 'sizes not understood' };
  if (c.checked_from !== null && c.checked_from !== undefined && !HTTPS_ORIGIN.test(String(c.checked_from))) return { ok: false, why: 'checked_from is not an https origin' };
  let read = null;
  if (c.network === 'swarm') {
    if (c.read_via !== 'bzz' && c.read_via !== 'bytes') return { ok: false, why: 'read_via must be bzz or bytes' };
    if (c.layer === 'public') read = { href: swarmReadUrl(ref, c.read_via), label: '📖 read it on the public Swarm gateway ↗' };
    else if (c.layer === 'synthetic') read = { href: swarmReadUrl(ref, c.read_via), label: '🔎 see its signed header on the public Swarm gateway ↗' };
  } else if (c.read_via !== null && c.read_via !== undefined) return { ok: false, why: 'a Filecoin copy has no gateway link here' };
  const an = anchorOf(c.anchor);
  if (!an.ok) return { ok: false, why: an.why };
  const host = c.checked_from ? String(c.checked_from).replace(/^https:\/\//, '') : null;
  const proof = c.network === 'swarm'
    ? `read back byte-exact from ${host || 'another Swarm node'}, a different node than the one that uploaded it`
    : `read back byte-exact by its PieceCID${host ? ` from ${host}` : ''}`;
  const what = c.layer === 'public'
    ? `one tar of public files${c.files ? ` · ${grouped(c.files)} file${c.files === 1 ? '' : 's'}` : ''} · ${grouped(c.bytes)} bytes`
    : `${grouped(c.objects)} sealed object${c.objects === 1 ? '' : 's'} · ${grouped(c.bytes)} bytes`;
  return { ok: true, item: {
    key: `${c.network}:${ref}`, network: c.network, chain: c.chain, layer: c.layer,
    netLabel: `${net.emoji} ${net.label}`, chainLabel: c.chain, layerLabel: `${layer.emoji} ${layer.label}`,
    ref, refShort: shortRef(ref), refLabel: net.refLabel, what, read, readNote: layer.note,
    provenAt, proof, kept: `kept ${net.kept}`, anchor: an.anchor,
  } };
}

/**
 * The whole file → what the shelf shows: { items, hidden, clipped, refused, line }.
 * `text` is the file as text (so the size cap is checked BEFORE parsing); a parsed object is accepted too (tests, the tool).
 */
export function copiesView(input) {
  const out = { items: [], hidden: 0, clipped: 0, refused: null, line: EMPTY_LINE };
  let doc = input;
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).length > LIMITS.bytes) return { ...out, refused: `data/copies.json is larger than ${grouped(LIMITS.bytes)} bytes` };
    try { doc = JSON.parse(input); } catch { return { ...out, refused: 'data/copies.json is not JSON' }; }
  }
  if (!doc || typeof doc !== 'object' || doc.spec !== SPEC || !Array.isArray(doc.copies)) return { ...out, refused: `data/copies.json is not ${SPEC}` };
  const seen = new Set();
  for (const c of doc.copies) {
    const r = checkCopy(c);
    if (!r.ok || seen.has(r.item.key)) { out.hidden++; continue; }
    seen.add(r.item.key);
    if (out.items.length >= LIMITS.copies) { out.clipped++; continue; }
    out.items.push(r.item);
  }
  if (out.items.length) {
    const nets = [...new Set(out.items.map((i) => NETWORKS[i.network].label))].join(' and ');
    out.line = `${out.items.length === 1 ? 'One network copy' : `${grouped(out.items.length)} network copies`}, proven on ${nets} — tap a link to see for yourself.`;
  }
  return out;
}

// The global stylesheet paints `strong`, `a` and `code` near-white/gold for the dark page; the strip sits on cream. Its inks ride INLINE as well as in site.css, so a
// visitor whose browser still holds an older site.css (the hosts cache it for minutes after a deploy) never sees white words on cream (live, 5 Dec 2026).
export const INK = Object.freeze({ state: 'color:#1b7a3a', link: 'color:#0b5d55', test: 'color:#8a4b00', code: 'color:#2a1f1a;background:#fff1dc;border-color:#f2c49b' });

/**
 * Draw a view with the page's own `h` (site/js/util.js: text only, never innerHTML). `onCopy(ref, button)` is the copy button's tap.
 * Pure over `h`, so Node tests draw it with a tiny tree builder — 0, 1 and 3 copies, the links and the buttons — without a browser.
 * `still: true` draws the no-script version (copiesHtml): the whole reference in the code, no button (a button without a script would do nothing).
 */
export function renderCopies(view, { h, onCopy = () => {}, still = false }) {
  const kids = [];
  if (!view.items.length) kids.push(h('p', { class: 'copies-empty', text: `🌊 ${EMPTY_LINE}` }));
  else {
    kids.push(h('p', { class: 'copies-line', text: view.line }));
    kids.push(h('ul', { class: 'copies-list', 'aria-label': 'Network copies, proven' }, view.items.map((i) => h('li', { class: `copy copy-${i.network} chain-${i.chain}`, 'data-network': i.network, 'data-chain': i.chain, 'data-layer': i.layer },
      h('p', { class: 'copy-badges' },
        h('span', { class: `copy-net net-${i.network}`, text: i.netLabel }), ' ',
        h('span', { class: `copy-chain chain-${i.chain}`, text: i.chainLabel }), ' ',
        h('span', { class: 'copy-layer', text: i.layerLabel })),
      h('p', { class: 'copy-what', text: i.what }),
      h('p', { class: 'copy-ref' },
        h('span', { class: 'copy-ref-k', text: `${i.refLabel} ` }),
        h('code', { class: 'copy-ref-v', title: i.ref, style: INK.code, text: still ? i.ref : i.refShort }), ' ',
        still ? null : h('button', { type: 'button', class: 'copy-btn', 'data-ref': i.ref, 'aria-label': `Copy the full ${i.refLabel} (${i.refShort})`, onclick: (e) => onCopy(i.ref, e.currentTarget), text: '⧉ copy' })),
      i.read ? h('p', { class: 'copy-read' }, h('a', { href: i.read.href, rel: 'noopener noreferrer', referrerpolicy: 'no-referrer', style: INK.link, text: i.read.label })) : null,
      i.readNote ? h('p', { class: 'copy-note', text: `🔒 ${i.readNote}` }) : null,
      h('p', { class: 'copy-proof' }, h('strong', { class: 'copy-state', style: INK.state, text: '✅ proven ' }), `${i.provenAt} — ${i.proof}; ${i.kept}.`),
      i.anchor
        ? h('p', { class: `copy-anchor anchor-${i.anchor.network}` }, h('a', { href: i.anchor.href, rel: 'noopener noreferrer', referrerpolicy: 'no-referrer', style: i.anchor.network === 'mainnet' ? INK.link : INK.test, text: `${i.anchor.label}${i.anchor.at ? ` · ${i.anchor.at}` : ''} ↗` }))
        : h('p', { class: 'copy-anchor anchor-none', text: '⏳ no Hedera anchor yet for this copy' })))));
  }
  if (view.hidden || view.clipped || view.refused) {
    const bits = [];
    if (view.refused) bits.push(`the list could not be read (${view.refused}), so nothing is shown`);
    if (view.hidden) bits.push(`${grouped(view.hidden)} entr${view.hidden === 1 ? 'y was' : 'ies were'} left out: not proven or not understood`);
    if (view.clipped) bits.push(`${grouped(view.clipped)} more ${view.clipped === 1 ? 'copy is' : 'copies are'} in data/copies.json`);
    kids.push(h('p', { class: 'copies-left-out', text: `Honest note: ${bits.join('; ')}.` }));
  }
  kids.push(h('p', { class: 'copies-machine', text: `🤖 ${MACHINE_LINE} ${KEPT_LINE}` }));
  return kids;
}

export const HTML_START = '<!-- ohana:copies:start -->';
export const HTML_END = '<!-- ohana:copies:end -->';
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/**
 * The same strip as static HTML — the first paint and the no-script fallback, written between HTML_START and HTML_END in index.html by
 * tools/copies-from-index.mjs --html (so a slow phone or a visitor without scripts reads the SAME proven list, never a stale "no copy yet").
 * Every text and attribute escaped; no handler, no script, no button.
 */
export function copiesHtml(view) {
  const t = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false) });
  const out = (n) => {
    if (typeof n === 'string') return esc(n);
    const a = Object.entries(n.attrs).filter(([k, v]) => k !== 'text' && typeof v !== 'function' && v !== null && v !== undefined && v !== false).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
    return `<${n.tag}${a}>${n.attrs.text !== undefined ? esc(n.attrs.text) : ''}${n.kids.map(out).join('')}</${n.tag}>`;
  };
  return renderCopies(view, { h: t, still: true }).map(out).join('');
}
