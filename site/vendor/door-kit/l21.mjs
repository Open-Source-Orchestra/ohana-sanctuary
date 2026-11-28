// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L21 — FORKS PAY THEMSELVES (docs/LAWS.md; builder F finding, 28 Nov 2026).
//   The frames `gift` card (v0.1.8 through v0.1.11) is hard-wired to the originator's wallet. A forker's door must therefore never carry a gift:true
//   door, never inherit the originator's payment rails, and never print the originator's wallet/ENS/rail URLs in any generated
//   file — unless the OWNER's own config lists them (the originator's own doors run this kit too).
// PURE: no node:, no fs, no process.
import { ORIGINATOR } from './constants.mjs';
import { mergeFrame, knownParent, FRAME_SLOTS } from './frames-merge.mjs';
import { webPath } from './config.mjs';
import { normalizeRel } from './path.mjs';

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

function allStrings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => allStrings(x, out));
  else if (isObj(v)) for (const k of Object.keys(v)) { out.push(k); allStrings(v[k], out); }
  return out;
}

/**
 * What the owner "lists" explicitly, lower-cased: the PAYABLE fields of their own configuration — wallets, ENS name, wallet manifest, the rails in gift.links and
 * the hrefs of their own first doors. A description, a tip or a name that merely MENTIONS an address lists nothing (PAʻA DOOR-15: the old rule took every string of
 * the config, so a description naming the originator's pool exempted the originator's pool).
 */
export function ownerListed(config) {
  const o = isObj(config.owner) ? config.owner : {};
  const g = isObj(config.gift) && isObj(config.gift.links) ? config.gift.links : {};
  const doors = isObj(config.frame) && Array.isArray(config.frame.doors) ? config.frame.doors.map((d) => (isObj(d) ? d.href : null)) : [];
  return allStrings([o.wallets, o.ens, o.wallet_manifest, g, doors]).map((s) => s.toLowerCase());
}

/** The payable addresses of the owner — every wallet family and the ENS name, lower-cased. */
export function ownerPayees(config) {
  const o = isObj(config.owner) ? config.owner : {};
  return new Set([...Object.values(isObj(o.wallets) ? o.wallets : {}), o.ens].filter((x) => typeof x === 'string' && x).map((x) => x.toLowerCase()));
}

const parseJson = (t) => { try { return JSON.parse(t); } catch (e) { return null; } };

/**
 * DOOR-4 — the payment files a door can INHERIT from the repo it was forked from. They are read BEFORE any fact is derived from them: a fact taken from a
 * foreign manifest would announce the originator's rail as this door's (llms.txt, ohana.json, the frame's rails). The rule is "a fork pays itself":
 *   x402-bless.json  every accepts[].payTo is one of the owner's own addresses (config.owner.wallets / ens), and there is at least one entry;
 *   the wallet manifest (artist.json)  was signed for THIS origin and lists only the owner's own wallets.
 * → [{ code, path, detail }] — any entry is a HARD FAIL (CLI exit 3). Details name the file, the network or the field — never a secret.
 */
export function l21Lane(config, existing) {
  const out = [];
  const W = (p) => webPath(config, p);
  const payees = ownerPayees(config);
  const bpath = W('x402-bless.json');
  const bless = existing.get(bpath);
  if (typeof bless === 'string') {
    const j = parseJson(bless);
    const acc = isObj(j) && Array.isArray(j.accepts) ? j.accepts : null;
    if (!acc || !acc.length) out.push({ code: 'x402-unreadable', path: bpath, detail: 'it has no accepts[] the kit can read, so it is not announced — fix or remove it' });
    else acc.slice(0, 200).forEach((a, i) => {
      const to = isObj(a) && typeof a.payTo === 'string' ? a.payTo.toLowerCase() : '';
      if (!to || !payees.has(to)) out.push({ code: 'foreign-payto', path: bpath, detail: 'accepts[' + i + '] (' + String(isObj(a) ? a.network : '').slice(0, 40) + ') pays an address that is not in owner.wallets — a fork pays itself' });
    });
  }
  const wm = normalizeRel(config.owner && config.owner.wallet_manifest);
  const mtext = wm ? existing.get(W(wm)) : undefined;
  if (typeof mtext === 'string') {
    const j = parseJson(mtext);
    const mpath = W(wm);
    if (!isObj(j)) out.push({ code: 'manifest-unreadable', path: mpath, detail: 'it is not a JSON object the kit can read' });
    else {
      const origin = typeof j.origin === 'string' ? j.origin.replace(/\/+$/, '').toLowerCase() : '';
      if (origin !== String(config.site.origin).replace(/\/+$/, '').toLowerCase()) out.push({ code: 'foreign-manifest', path: mpath, detail: 'its signature is for another origin than ' + config.site.origin + ' — a wallet manifest belongs to the door it was signed for' });
      const ws = isObj(j.wallets) ? Object.values(j.wallets) : [];
      for (const w of ws) if (typeof w === 'string' && w && !payees.has(w.toLowerCase())) { out.push({ code: 'foreign-wallet', path: mpath, detail: 'it lists a wallet that is not in owner.wallets' }); break; }
    }
  }
  return out;
}

/** The files whose content can route a payment: what a fork inherits from the lanes, and the agent-facing surfaces generated from it. */
export function payablePaths(config) {
  const W = (p) => webPath(config, p);
  const wm = normalizeRel(config.owner && config.owner.wallet_manifest);
  return [W('x402-bless.json'), ...(wm ? [W(wm)] : []), W('gift/chains.json'), W('gift/index.html'), W('llms.txt'), W('.well-known/ohana.json')];
}

const FORBIDDEN = () => [
  { code: 'originator-wallet', needle: ORIGINATOR.wallet.toLowerCase() },
  { code: 'originator-ens', needle: ORIGINATOR.ens.toLowerCase() },
  ...ORIGINATOR.rails.map((r) => ({ code: 'originator-rail', needle: r.toLowerCase() })),
];

/** Scan arbitrary text for the originator's payment surfaces. → [{code}] (never the surrounding text). */
export function l21ScanText(text, listed) {
  const lower = String(text).toLowerCase();
  const out = [];
  for (const f of FORBIDDEN()) {
    if (!lower.includes(f.needle)) continue;
    if (listed.some((s) => s.includes(f.needle))) continue; // the owner's config lists it: their choice
    out.push({ code: f.code });
  }
  return out;
}

/** gift:true doors anywhere in a (merged or raw) dataset. → [slot/id] */
export function giftTrueDoors(dataset) {
  const hits = [];
  if (!isObj(dataset) || !isObj(dataset.slots)) return hits;
  for (const sl of Object.keys(dataset.slots)) {
    const v = dataset.slots[sl];
    const lists = Array.isArray(v) ? [v] : isObj(v) ? [v.replace, v.prepend, v.append].filter(Array.isArray) : [];
    for (const list of lists) for (const it of list) if (isObj(it) && it.gift === true) hits.push(sl + '/' + (it.id || it.label || it.kind));
    if (isObj(v) && isObj(v.set)) for (const id of Object.keys(v.set)) if (isObj(v.set[id]) && v.set[id].gift === true) hits.push(sl + '/' + id);
  }
  return hits;
}

/**
 * Check one door dataset (as written to disk) against L21, merged onto its parent exactly as the browser will.
 * `parent` = { name, data } (default: resolved from `dataset.extends`). `config` = the owner's configuration.
 * → [{ code, detail }]  — any entry is a HARD FAIL (CLI exit 3).
 */
export function l21Dataset(dataset, config, parent) {
  const out = [];
  const listed = ownerListed(config);
  const par = parent || knownParent(dataset && dataset.extends);
  if (!par) return [{ code: 'unknown-parent', detail: 'cannot resolve the base dataset offline, so inherited payment rails cannot be ruled out' }];
  const merged = mergeFrame(par.data, dataset);
  for (const h of giftTrueDoors(merged)) out.push({ code: 'gift-true-door', detail: h });
  for (const h of giftTrueDoors(dataset)) if (!out.some((o) => o.detail === h)) out.push({ code: 'gift-true-door', detail: h });
  // rails inherited from the parent that the door did not set itself (a child cannot remove a key)
  const own = isObj(dataset.gift) ? Object.keys(dataset.gift) : [];
  const mg = isObj(merged.gift) ? Object.keys(merged.gift) : [];
  for (const k of mg) if (!own.includes(k)) out.push({ code: 'inherited-rail', detail: 'gift.' + k + ' comes from the base dataset' });
  // a spoken ceremony in the originator's voice cannot be overridden by a child dataset
  if (isObj(merged.ceremony) && !isObj(dataset.ceremony)) out.push({ code: 'inherited-ceremony', detail: 'the base dataset carries a ceremony (the originator\'s voice twin)' });
  // anything of the originator's anywhere in the merged result
  const text = JSON.stringify(merged);
  for (const f of l21ScanText(text, listed)) out.push({ code: f.code, detail: 'in the merged dataset' });
  // every slot present and a list
  for (const sl of FRAME_SLOTS) if (!Array.isArray(merged.slots[sl])) out.push({ code: 'slot-missing', detail: sl });
  return out;
}

/** Scan generated text files (llms.txt, .well-known/ohana.json, x402-bless.json, artist.json, …). `skip(path)` excludes vendored third-party code. */
export function l21Files(files, config, skip) {
  const listed = ownerListed(config);
  const out = [];
  for (const [path, content] of files) {
    if (typeof content !== 'string' || (skip && skip(path))) continue;
    for (const f of l21ScanText(content, listed)) out.push({ code: f.code, path });
  }
  return out;
}
