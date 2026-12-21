// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// `ohana doctor` — everything checkable offline, as PURE functions over a project snapshot (Map<path, text>).
//   buildDoctorChecks(files, opts) → [{ id, title, status: 'pass'|'fail'|'warn'|'skip', exit, message, details[] }]
//   summarize(results)             → { ok, exit, pass, fail, warn, skip }       exit: 0 · 1 a check failed · 3 refused by a law
// opts: { today?, chains?, allPaths?: Iterable<string> (every file name, text or not — for the links check and the vendored-frame check), releases? (tests: the pinned frames releases) }
// PURE: no node:, no fs, no process.
import { CREDIT_LINE, FRAMES_CREDIT_LINE, FORBIDDEN_CLAIMS } from './constants.mjs';
import { validateConfig, webPath, hostOf } from './config.mjs';
import { buildKit, applyFiles, pendingChanges, isPagePath } from './build.mjs';
import { framePaths } from './dataset.mjs';
import { validateDataset, knownParent } from './frames-merge.mjs';
import { l21Dataset, l21Files, giftTrueDoors } from './l21.mjs';
import { findFrameTags, readMarkerBlock, scanHtml } from './html.mjs';
import { CSP_PIECE, classifyCspBlock, checkCspPolicy, wantsLangBridge } from './csp.mjs';
import { scanText } from './secrets.mjs';
import { validateForkJson, checkSoul } from './agents.mjs';
import { FRAMES_RELEASES } from './frames-data.mjs';
import { LLMS_MAX_BYTES } from './surfaces.mjs';
import { scanText as scanSecretsText } from './secrets.mjs';
import { sha256Hex } from './bytes.mjs';
import { normalizeRel, isWithin, dirname } from './path.mjs';

/** sha256 of Shaka Lei Kaumaka's personal signature.svg — a signature is a person's own mark (frames LICENSES/LicenseRef-Shaka-Signature.txt). */
export const ORIGINATOR_SIGNATURE_SHA256 = '904600557d72637c119c102ed15d64a083141a71f8fdbd32deec12037fcee378';

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const R = (id, title, status, message, extra = {}) => ({ id, title, status, exit: status === 'fail' ? (extra.exit || 1) : 0, message, details: extra.details || [] });

export function summarize(results) {
  const c = { pass: 0, fail: 0, warn: 0, skip: 0 };
  let exit = 0;
  for (const r of results) { c[r.status]++; if (r.status === 'fail') exit = Math.max(exit === 3 ? 3 : 0, r.exit === 3 ? 3 : Math.max(exit, r.exit)); }
  return { ok: c.fail === 0, exit, ...c };
}

function managedPaths(files, config) {
  const W = (p) => webPath(config, p);
  const out = [];
  for (const p of files.keys()) {
    if (isWithin(W('vendor'), p)) continue;
    if (p === 'ohana.config.json' || p === 'NOTICE-ohana-sanctuary' || p === '.gitignore' || p === W('llms.txt') || isWithin(W('.well-known'), p)
      || p === W('x402-bless.json') || p === W('artist.json') || isWithin(W('frames'), p) || isWithin(W('gift'), p) || isWithin('agents', p)
      || p === 'bell/bell.config.json' || isWithin('hub', p) || (isWithin(W('pit'), p) && p.endsWith('.json')) || (/\.json$/.test(p) && (isWithin(W('theater'), p) || isWithin(W('radio'), p)))) out.push(p);
  }
  return out;
}

// the agent surfaces are part of the project when they exist (level 1); agent packs are never "pending" (the owner's souls are theirs)
// the bell's configuration is part of the project once it exists (level 2); like the surfaces, it is refreshed, never created unasked
function hasBell(files, config) { return files.has(normalizeRel(config.chat.bell) || 'bell/bell.config.json'); }
function hasSurfaces(files, config) {
  const W = (p) => webPath(config, p);
  return files.has(W('llms.txt')) || files.has(W('.well-known/ohana.json'));
}

function urlToPath(config, url) {
  const prefix = config.site.origin + config.site.base;
  let rest = null;
  if (typeof url !== 'string') return null;
  if (url.startsWith(prefix)) rest = url.slice(prefix.length);
  else if (url.startsWith('/') && !url.startsWith('//')) rest = url.slice(config.site.base.length).replace(/^\/+/, '');
  else return null;
  rest = rest.split(/[?#]/)[0];
  return rest;
}

export function buildDoctorChecks(files, opts = {}) {
  const results = [];
  const push = (r) => { results.push(r); return r; };
  const allPaths = new Set(opts.allPaths ? [...opts.allPaths] : files.keys());

  // 1 · the configuration
  const cfgText = files.get('ohana.config.json');
  if (typeof cfgText !== 'string') {
    push(R('config.present', 'ohana.config.json is present', 'fail', 'there is no ohana.config.json here — run `ohana init`', { exit: 2 }));
    return results;
  }
  let raw;
  try { raw = JSON.parse(cfgText); } catch (e) { push(R('config.present', 'ohana.config.json is present', 'fail', 'ohana.config.json is not valid JSON', { exit: 2 })); return results; }
  push(R('config.present', 'ohana.config.json is present', 'pass', 'found and parsed'));

  const v = validateConfig(raw, { chains: opts.chains });
  if (!v.ok) {
    push(R('config.valid', 'the configuration is valid', 'fail', v.errors.length + ' problem(s) in ohana.config.json', { exit: v.refused ? 3 : 1, details: v.errors.map((e) => (e.law ? '[refused: ' + e.law + '] ' : '') + e.path + ' — ' + e.message) }));
    return results;
  }
  const config = v.config;
  push(R('config.valid', 'the configuration is valid', 'pass', 'schema and safety rules hold'));
  if (v.warnings.length) push(R('config.warnings', 'configuration notes', 'warn', v.warnings.length + ' note(s)', { details: v.warnings.map((w) => w.path + ' — ' + w.message) }));

  const W = (p) => webPath(config, p);
  const mode = config.frame.host;
  const fp = framePaths(config);
  const surfaces = hasSurfaces(files, config);
  const bell = hasBell(files, config);

  // 2 · no secrets in anything the kit manages (laws L2/L3)
  const mp = managedPaths(files, config);
  const findings = [];
  for (const p of mp) { const t = files.get(p); if (typeof t === 'string') for (const f of scanText(t)) findings.push(p + ' — ' + f.rule + ' (line ' + f.line + ')'); }
  push(findings.length ? R('secrets.none', 'no secrets in managed files', 'fail', findings.length + ' secret-lookalike(s) — reasons only, never the text', { exit: 3, details: findings.slice(0, 20) })
    : R('secrets.none', 'no secrets in managed files', 'pass', mp.length + ' managed file(s) scanned'));
  const pageFind = [];
  for (const [p, t] of files) if (typeof t === 'string' && isPagePath(config, p)) for (const f of scanText(t)) pageFind.push(p + ' — ' + f.rule + ' (line ' + f.line + ')');
  if (pageFind.length) push(R('secrets.pages', 'no secrets in pages', 'warn', pageFind.length + ' secret-lookalike(s) in your own pages', { details: pageFind.slice(0, 20) }));

  // 3 · the frame dataset: schema, merge, L21
  const dsText = files.get(W(fp.datasetRel));
  let dataset = null;
  if (!config.frame.enabled) push(R('frame.dataset', 'the frame dataset', 'skip', 'frame.enabled is false'));
  else if (typeof dsText !== 'string') push(R('frame.dataset', 'the frame dataset', 'fail', W(fp.datasetRel) + ' is missing — run `ohana door add`'));
  else {
    try { dataset = JSON.parse(dsText); } catch (e) { dataset = null; }
    if (!dataset) push(R('frame.dataset', 'the frame dataset', 'fail', W(fp.datasetRel) + ' is not valid JSON'));
    else {
      const errs = validateDataset(dataset, { host: hostOf(config.site.origin) });
      if (dataset.extends !== fp.parentUrl) errs.push({ path: '/extends', message: 'extends ' + dataset.extends + ' but the configuration expects ' + fp.parentUrl });
      push(errs.length ? R('frame.dataset', 'the frame dataset', 'fail', errs.length + ' problem(s) (schema osoframes/0.1, merged onto its base)', { details: errs.slice(0, 12).map((e) => e.path + ' — ' + e.message) })
        : R('frame.dataset', 'the frame dataset', 'pass', 'valid against the frames schema, alone and merged onto ' + (knownParent(dataset.extends) || { name: 'its base' }).name));
    }
  }
  // L21 on every dataset under frames/, every generated file, and the merged result of ours
  {
    const bad = [];
    for (const [p, t] of files) {
      if (!isWithin(W('frames'), p) || !p.endsWith('.json') || isWithin(W('vendor'), p)) continue;
      let d; try { d = JSON.parse(t); } catch (e) { continue; }
      if (isObj(d) && isObj(d.slots)) {
        const g = giftTrueDoors(d); for (const h of g) bad.push(p + ' — gift:true door (' + h + ')');
        if (d.extends && p === W(fp.datasetRel)) for (const f of l21Dataset(d, config)) bad.push(p + ' — ' + f.code + ': ' + f.detail);
      }
    }
    for (const f of l21Files(files, config, (p) => isWithin(W('vendor'), p) || isWithin(W('frames'), p) || p === 'ohana.config.json')) bad.push(f.path + ' — ' + f.code);
    push(bad.length ? R('l21.forks-pay-themselves', 'law L21 · forks pay themselves', 'fail', 'a visitor\'s gift could reach the originator, or the originator\'s payment surface is on your door', { exit: 3, details: bad.slice(0, 20) })
      : R('l21.forks-pay-themselves', 'law L21 · forks pay themselves', 'pass', 'no gift:true door, no inherited rail, no originator wallet/ENS/rail in any generated file'));
  }

  // 4 · the tag, once per page
  const pageIssues = []; let pages = 0;
  for (const [p, t] of files) {
    if (typeof t !== 'string' || !isPagePath(config, p)) continue;
    const r = findFrameTags(t);
    if (!r.ok) { pageIssues.push(p + ' — cannot be parsed safely (' + r.reason + ')'); continue; }
    pages++;
    if (r.malformed) { pageIssues.push(p + ' — the kit\'s marker comments are malformed (an orphan or doubled marker); fix or remove them by hand'); continue; }
    if (!config.frame.enabled) { if (r.managed) pageIssues.push(p + ' — still carries the kit\'s tag although frame.enabled is false'); continue; }
    if (r.total === 0) pageIssues.push(p + ' — has no frame tag');
    else if (r.total > 1) pageIssues.push(p + ' — carries the frame tag ' + r.total + ' times');
    else if (r.unmanaged === 1) pageIssues.push('note: ' + p + ' — wears a hand-written frame tag (left alone)');
  }
  const hardIssues = pageIssues.filter((x) => !x.startsWith('note:'));
  if (config.frame.enabled || pageIssues.length) push(hardIssues.length ? R('frame.tags', 'the frame tag, once per page', 'fail', hardIssues.length + ' page(s) need attention — run `ohana door add`', { details: pageIssues.slice(0, 20) })
    : R('frame.tags', 'the frame tag, once per page', pages ? 'pass' : 'warn', pages ? pages + ' page(s), one tag each' : 'no HTML pages found', { details: pageIssues.filter((x) => x.startsWith('note:')) }));

  // 5 · vendored frames stay unmodified, with their notices — compared with the hashes PINNED IN THE KIT (frames-data.mjs), never with the project's own
  // VENDORED.json: whoever can change frames.js (a contributor PR, a build step) can rewrite its manifest too (finding DOOR-2). A file next to frames.js
  // that is not part of the release is refused as well: it would run with every page.
  if (mode === 'vendored') {
    const releases = opts.releases || FRAMES_RELEASES;
    const dir = W('vendor/frames') + '/';
    const here = new Map();
    for (const p of allPaths) if (p.startsWith(dir)) here.set(p.slice(dir.length), files.get(p));
    const fj = here.get('frames.js');
    const known = typeof fj === 'string' ? releases.find((r) => r.files['frames.js'] === sha256Hex(fj)) : null;
    const rel = known || releases[0];
    const bad = [];
    for (const [name, h] of Object.entries(rel.files)) {
      const t = here.get(name);
      if (!here.has(name)) bad.push('vendor/frames/' + name + ' is missing');
      else if (typeof t !== 'string') bad.push('vendor/frames/' + name + ' cannot be read as text here');
      else if (sha256Hex(t) !== h) bad.push('vendor/frames/' + name + ' was modified (the credit inside frames.js is the licence\'s section 7(b) term)');
    }
    for (const name of here.keys()) if (!(name in rel.files)) bad.push('vendor/frames/' + name + ' is not part of the frames release — a file beside frames.js runs with every page');
    const notice = files.get(W('vendor/frames/NOTICE'));
    // the licence text wraps the credit over two lines: compare with whitespace collapsed
    const flat = (x) => String(x).replace(/\s+/g, ' ');
    if (typeof notice === 'string' && !flat(notice).includes(flat(FRAMES_CREDIT_LINE))) bad.push('vendor/frames/NOTICE lost the section 7(b) credit line');
    const stale = known && known !== releases[0];
    if (bad.length) push(R('frame.vendored', 'the vendored frame is intact', 'fail', bad.length + ' problem(s) against the hashes pinned in this kit' + (known ? '' : ' (frames.js is not a release this kit knows)'), { exit: 3, details: bad.slice(0, 20).concat(['if you did not change these files yourself, `ohana door add` puts the kit\'s copy back']) }));
    else if (stale) push(R('frame.vendored', 'the vendored frame is intact', 'fail', 'the vendored frame is the older release v' + known.version + ' (an unmodified copy); this kit carries v' + releases[0].version + ' — run `ohana door add` to refresh it', { exit: 1 }));
    else push(R('frame.vendored', 'the vendored frame is intact', 'pass', 'frames.js, NOTICE, the licences and VENDORED.json match the hashes pinned in this kit (v' + rel.version + (rel.source_commit ? ' @ ' + rel.source_commit.slice(0, 7) : '') + ')'));
  }

  // 5b · DOOR-6 · a CDN door runs whatever the CDN serves: unpinned it is an open door for the day the CDN is compromised (a warning, never a failure)
  if (mode === 'cdn') {
    const pin = config.frame.pin;
    if (!pin) push(R('frame.cdn-pin', 'the CDN frame is pinned', 'warn', 'your pages load whatever frames.js the CDN serves today, with no Subresource Integrity — the CDN deploys new versions in place', { details: ['safest: `--frames vendored` (a hash-checked copy served from your own site; no third-party code at page load)', 'or pin a versioned file you have checked: frame.pin {version, integrity} — `curl -s <versioned frames.js> | openssl dgst -sha256 -binary | openssl base64 -A` gives the value after "sha256-"'] }));
    else {
      const known = FRAMES_RELEASES.find((r) => r.version === pin.version && 'sha256-' + hexToBase64(r.files['frames.js']) === pin.integrity);
      push(known ? R('frame.cdn-pin', 'the CDN frame is pinned', 'pass', 'frames v' + pin.version + ' is pinned with its Subresource Integrity hash, and the hash matches a release this kit knows')
        : R('frame.cdn-pin', 'the CDN frame is pinned', 'warn', 'frames v' + pin.version + ' is pinned with an integrity hash this kit cannot check — you vouch for this hash (a wrong one makes the browser refuse the file, and the frame does not load)'));
    }
  }

  // 5c · the Content-Security-Policy of the pages the kit manages (src/kit/csp.mjs): present only where expected, the frame can run under it, nothing in it loosens it
  {
    const cmode = config.frame.csp || 'pit';
    const pitDirs = [normalizeRel(config.theater.dir), normalizeRel(config.radio.dir)].filter((d) => d !== null && d !== '').map((d) => W(d));
    const bad = []; const notes = []; let blocks = 0;
    for (const [p, t] of files) {
      if (typeof t !== 'string' || !isPagePath(config, p)) continue;
      const inner = readMarkerBlock(t, CSP_PIECE);
      if (inner === null) continue;
      blocks++;
      const wears = config.frame.enabled && findFrameTags(t).total >= 1;
      if (!(cmode === 'all' || pitDirs.some((d) => isWithin(d, p)))) notes.push('note: ' + p + ' — carries a Content-Security-Policy block although it is not a theater or radio page and frame.csp is "' + cmode + '" (the kit leaves it as it is)');
      if (cmode === 'off') { notes.push('note: ' + p + ' — frame.csp is "off": the kit leaves its Content-Security-Policy as it is'); continue; }
      const cls = classifyCspBlock(inner);
      if (cls.kind === 'empty') { if (wears) bad.push(p + ' — the Content-Security-Policy block is empty — run `ohana door add`'); continue; }
      if (cls.kind === 'pit') { if (wears) bad.push(p + ' — wears the frame but carries the stand-alone policy of the page (style-src \'self\', connect-src \'self\' …): the browser blocks what the frame injects — run `ohana door add`'); continue; }
      if (cls.kind === 'foreign' && !cls.policy) { notes.push('note: ' + p + ' — its Content-Security-Policy block holds something the kit does not recognise (left as it is; the frame may not run under it)'); continue; }
      // an inline <script> (not a JSON data block) is exactly what the policy refuses: say so, so a page of yours does not silently lose a feature
      if (cls.kind === 'ours') { const sc = scanHtml(t); const inline = sc.ok ? sc.scripts.filter((x) => !x.src && !x.inTemplate && !x.attrs.some((a) => a[0] === 'type' && /json/i.test(String(a[1])))).length : 0; if (inline) notes.push('note: ' + p + ' — has ' + inline + ' inline <script> element(s) the policy blocks (inline script is never allowed): move the code to a file, or set frame.csp to "off" for this door'); }
      for (const f of checkCspPolicy(cls.policy, config)) {
        if (!wears && f.code === 'frame-blocked') continue;
        if (f.level === 'fail') bad.push(p + ' — ' + f.message + (cls.kind === 'foreign' ? ' (a policy of your own: the kit does not edit it)' : ' — run `ohana door add`'));
        else notes.push('note: ' + p + ' — ' + f.message);
      }
    }
    if (blocks === 0 && !bad.length) push(R('csp.pages', 'the Content-Security-Policy of the pages the kit manages', 'skip', 'no page carries a Content-Security-Policy block (the theater and radio pages ship one; `--csp` adds one to every page)'));
    else push(bad.length ? R('csp.pages', 'the Content-Security-Policy of the pages the kit manages', 'fail', bad.length + ' problem(s): the policy is unsafe or the frame cannot run under it', { details: [...bad, ...notes].slice(0, 20) })
      : R('csp.pages', 'the Content-Security-Policy of the pages the kit manages', notes.some((x) => !/^note: .* — frame\.csp is "off"/.test(x)) ? 'warn' : 'pass', blocks + ' page(s): no \'unsafe-eval\', no inline script, no wildcard, the frame\'s origin and the hub allowed', { details: notes.slice(0, 20) }));
  }

  // 5d · a door that says "no third-party code" must not load any: the language globe fetches lang.js from another site (a warning — the owner may want it)
  if (mode === 'vendored' && config.frame.enabled && wantsLangBridge(config)) push(R('frame.third-party', 'no third-party code at page load', 'warn', 'the "globe" piece loads a script from another site (lang.opensourceorchestra.org) on every page of this vendored door', { details: ['leave "globe" out of frame.pieces for a door that loads nothing from anyone else; a Content-Security-Policy block written by the kit allows exactly that one origin while the piece is on'] }));

  // 6 · idempotency: nothing pending, and a second run changes nothing
  {
    const assets = new Map();
    if (mode === 'vendored') for (const [p, t] of files) if (isWithin(W('vendor/frames'), p)) assets.set(p.slice(W('vendor/frames').length + 1), t);
    let fv = null; try { fv = JSON.parse(files.get(W('vendor/frames/VENDORED.json'))).version; } catch (e) { fv = null; }
    const b1 = buildKit(raw, { surfaces, packs: false, bell, existing: files, assets, today: opts.today || '2026-01-01', chains: opts.chains, framesVersion: fv || undefined });
    if (!b1.ok) push(R('idempotency', 'second run is byte-identical', 'fail', 'the kit refuses to rebuild this project', { exit: b1.refused ? 3 : 1, details: b1.errors.map((e) => e.code + ': ' + e.message) }));
    else {
      const pend = pendingChanges(files, b1.files);
      if (pend.length) push(R('idempotency', 'second run is byte-identical', 'fail', pend.length + ' file(s) differ from what the kit would write — run `ohana door add`', { details: pend.slice(0, 20).map((c) => c.kind + ' ' + c.path) }));
      else {
        const b2 = buildKit(raw, { surfaces, packs: false, bell, existing: applyFiles(files, b1.files), assets, today: opts.today || '2026-01-01', chains: opts.chains, framesVersion: fv || undefined });
        const again = b2.ok ? pendingChanges(applyFiles(files, b1.files), b2.files) : [{ kind: 'error', path: '(rebuild)' }];
        push(again.length ? R('idempotency', 'second run is byte-identical', 'fail', 'running the kit twice changed ' + again.length + ' file(s)', { details: again.map((c) => c.path) }) : R('idempotency', 'second run is byte-identical', 'pass', 'the project is exactly what the kit writes, and a second run changes nothing'));
      }
    }
  }

  // 7 · links the kit wrote must exist
  {
    const miss = [];
    const exists = (rel) => {
      if (rel === '' || rel === undefined || rel === null) return true;
      const p = normalizeRel(W(rel.replace(/\/$/, '')));
      if (p === null) return false;
      return allPaths.has(p) || allPaths.has(p + '.html') || allPaths.has(p + '/index.html') || [...allPaths].some((k) => k.startsWith(p + '/'));
    };
    const check = (url, from) => { const rel = urlToPath(config, url); if (rel !== null && !exists(rel)) miss.push(from + ' → ' + url); };
    if (dataset) {
      for (const list of Object.values(dataset.slots || {})) for (const it of list || []) {
        if (isObj(it)) { for (const k of ['href', 'channels']) if (typeof it[k] === 'string') check(it[k], 'dataset ' + (it.id || it.kind)); if (it.kind === 'signature' && typeof it.src === 'string') {
          const sp = normalizeRel(dirname(fp.datasetRel) ? dirname(fp.datasetRel) + '/' + it.src : it.src);
          if (sp !== null && !allPaths.has(W(sp))) miss.push('dataset signature → ' + it.src);
        } }
      }
    }
    for (const f of ['.well-known/ohana.json']) {
      const t = files.get(W(f)); if (typeof t !== 'string') continue;
      try { const j = JSON.parse(t); for (const u of [j.frame && j.frame.dataset, j.door && j.door.owner && j.door.owner.wallet_manifest, j.pit && j.pit.manifest]) if (u) check(u, f); } catch (e) { /* reported by the surfaces check */ }
    }
    push(miss.length ? R('links', 'links the kit wrote exist', 'fail', miss.length + ' link(s) point at nothing', { details: miss.slice(0, 20) }) : R('links', 'links the kit wrote exist', 'pass', 'every site link in the dataset and manifests resolves'));
  }

  // 8 · notices and the credit
  {
    const bad = [];
    const n = files.get('NOTICE-ohana-sanctuary');
    if (typeof n !== 'string' || !n.includes(CREDIT_LINE)) bad.push('NOTICE-ohana-sanctuary is missing or lost the credit line');
    for (const a of config.agents) { const p = normalizeRel(a.pack) + '/NOTICE'; if ([...files.keys()].some((k) => k.startsWith(normalizeRel(a.pack) + '/')) && !(files.get(p) || '').includes(CREDIT_LINE)) bad.push(p + ' is missing or lost the credit line'); }
    push(bad.length ? R('notice.credit', 'the credit travels', 'fail', bad.length + ' notice(s) without the credit', { details: bad }) : R('notice.credit', 'the credit travels', 'pass', 'credit line present in every notice'));
  }

  // 9 · agents: packs, lineage, machines say so
  if (config.agents.length) {
    const bad = []; const missing = [];
    for (const a of config.agents) {
      const d = normalizeRel(a.pack);
      if (!files.has(d + '/SOUL.md') && !files.has(d + '/fork.json')) { missing.push(a.slug); continue; }
      let fork = null;
      try { fork = JSON.parse(files.get(d + '/fork.json')); } catch (e) { bad.push(d + '/fork.json is missing or not valid JSON'); }
      if (fork) for (const e of validateForkJson(fork, a.slug)) bad.push(d + '/fork.json — ' + e.message);
      const soul = files.get(d + '/SOUL.md');
      if (typeof soul !== 'string') bad.push(d + '/SOUL.md is missing');
      else {
        // law L7 (a lint, not a proof — see checkSoul): a SOUL.md that DENIES being a machine is a refusal (exit 3); one that never says it is a failed check (exit 1)
        const h = checkSoul(soul, files.get(d + '/agent.yaml'));
        if (!h.ok) bad.push(d + '/SOUL.md — ' + h.message + (h.code === 'denies-machine' ? ' [refused: law L7]' : ''));
      }
    }
    if (bad.length) push(R('agents.packs', 'agent packs and lineage', 'fail', bad.length + ' problem(s)', { exit: bad.some((b) => /lineage|chain|link|parent|forked_from|tree_root|refused: law L7/.test(b)) ? 3 : 1, details: bad }));
    else if (missing.length) push(R('agents.packs', 'agent packs and lineage', 'warn', 'no pack yet for ' + missing.join(', ') + ' — run `ohana agent new <slug>`'));
    else push(R('agents.packs', 'agent packs and lineage', 'pass', config.agents.length + ' pack(s): unbroken lineage, each says it is a machine'));
  }

  // 10 · agent surfaces
  {
    const bad = [];
    const ll = files.get(W('llms.txt'));
    if (typeof ll === 'string') {
      const m = /<!-- ohana:llms:start[^>]*-->([\s\S]*?)<!-- ohana:llms:end -->/.exec(ll);
      const size = m ? m[0].length : ll.length;
      if (new TextEncoderLite().byteLength(m ? m[0] : ll) > LLMS_MAX_BYTES) bad.push('llms.txt block is ' + size + ' characters (limit ' + LLMS_MAX_BYTES + ' bytes)');
    }
    const oj = files.get(W('.well-known/ohana.json'));
    if (typeof oj === 'string') {
      try {
        const j = JSON.parse(oj);
        if (j.spec !== 'ohana-door/0.1') bad.push('.well-known/ohana.json has the wrong spec');
        for (const a of j.agents || []) if (a.machine !== true) bad.push('.well-known/ohana.json lists an agent that does not say it is a machine');
        if (/\b0x[0-9a-fA-F]{40}\b/.test(oj)) bad.push('.well-known/ohana.json carries a raw wallet address (a payable address comes only from the owner\'s signed manifest)');
      } catch (e) { bad.push('.well-known/ohana.json is not valid JSON'); }
    }
    if (typeof ll === 'string' || typeof oj === 'string') push(bad.length ? R('surfaces', 'agent surfaces', 'fail', bad.length + ' problem(s)', { details: bad }) : R('surfaces', 'agent surfaces', 'pass', 'llms.txt within budget; ohana.json valid, machines say so, no raw addresses'));
  }

  // 11 · honest strings (law L6) in what the kit wrote
  {
    const hits = [];
    for (const p of mp) {
      if (p === 'ohana.config.json' || /\.m?js$/.test(p) || p.startsWith('agents/') && !p.endsWith('SOUL.md') && !p.endsWith('NOTICE')) continue; // prose only: sibling code (gift/rail.js …) is linted by its own package
      if (/(^|\/)LICENSE$/.test(p) || /(^|\/)LICENSES\/[^/]+\.txt$/.test(p)) continue;   // the legal text of a licence, copied byte for byte (hub/LICENSE, theater/LICENSE …): its words are the licence's, not a claim of the kit's
      const t = files.get(p); if (typeof t !== 'string') continue;
      for (const [re, word] of FORBIDDEN_CLAIMS) if (re.test(t)) hits.push(p + ' — "' + word + '"');
    }
    push(hits.length ? R('honest.strings', 'honest wording (law L6)', 'fail', hits.length + ' claim(s) the kit does not make', { details: hits.slice(0, 20) }) : R('honest.strings', 'honest wording (law L6)', 'pass', 'no "permanent", "guaranteed", "zero-knowledge", "unhackable" or "first" claim'));
  }

  // 11b · the Reserve's public view (reserve spec §2): exactly the public fields, nothing private
  {
    const rv = files.get(W('.well-known/ohana-reserve.json'));
    if (typeof rv === 'string') {
      let j = null; try { j = JSON.parse(rv); } catch (e) { j = null; }
      const probs = j ? checkReservePublicView(j) : [{ code: 'not-json', message: '.well-known/ohana-reserve.json is not valid JSON' }];
      const leak = probs.some((p) => /^private/.test(p.code));
      push(probs.length ? R('reserve.public-view', 'the Reserve\'s public view', 'fail', probs.length + ' problem(s) in .well-known/ohana-reserve.json', { exit: leak ? 3 : 1, details: probs.slice(0, 12).map((p) => p.code + ' — ' + p.message) })
        : R('reserve.public-view', 'the Reserve\'s public view', 'pass', 'only the public fields (name, role, state, last verified restore, lineage root, faces); nothing private'));
    }
  }

  // 12 · a signature is a person's own mark
  if (config.frame.signature) {
    const sp = files.get(W(normalizeRel(config.frame.signature.src)));
    if (typeof sp === 'string' && sha256Hex(sp) === ORIGINATOR_SIGNATURE_SHA256) push(R('signature.own', 'your own signature', 'fail', 'frame.signature.src is Shaka Lei Kaumaka\'s personal signature — use your own mark', { exit: 3 }));
    else push(R('signature.own', 'your own signature', typeof sp === 'string' ? 'pass' : 'warn', typeof sp === 'string' ? 'not the originator\'s signature' : 'the signature file is not readable here'));
  }
  return results;
}

/** hex → base64, no Buffer/btoa (this file is pure) */
function hexToBase64(hex) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = []; for (let i = 0; i + 1 < String(hex).length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]; const b1 = bytes[i + 1]; const b2 = bytes[i + 2];
    out += A[b0 >> 2] + A[((b0 & 3) << 4) | ((b1 || 0) >> 4)] + (b1 === undefined ? '=' : A[((b1 & 15) << 2) | ((b2 || 0) >> 6)]) + (b2 === undefined ? '=' : A[b2 & 63]);
  }
  return out;
}

// byte length of UTF-8 text without TextEncoder
class TextEncoderLite {
  byteLength(s) { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 0x80) n += 1; else if (c < 0x800) n += 2; else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; } else n += 3; } return n; }
}


/** The public states a door may show (reserve spec §1 "public label"). */
export const PUBLIC_STATES = ['awake', 'waking', 'going to rest', 'resting', 'asleep (cold)', 'paused for care', 'retired', 'being forgotten (cooling)', 'forgotten']; // the last two: thirds v0.2's forget (the Reserve's PUBLIC_LABEL, 21 Dec 2026)
const VIEW_KEYS = ['spec', 'generated', 'agents'];
const AGENT_KEYS = ['name', 'emoji', 'role', 'state', 'last_restore_verified_at', 'lineage_root', 'faces'];
// optional since the hcs-anchor hook (packages/hcs-anchor, 5 Dec 2026): the anchor of the latest receipt on a public Hedera Consensus Service topic — public facts of a public ledger, nothing else
const ANCHOR_KEYS = ['anchor', 'anchor_ref'];
const ANCHOR_STATES = ['none', 'pending', 'anchored', 'failed'];
const ANCHOR_REF_KEYS = ['network', 'topic', 'sequence', 'consensus_timestamp', 'receipt_id'];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/**
 * Is this a valid PUBLIC view of a Reserve (spec/reserve-0.1.md §2) — and does it carry nothing private (no agent_ref, storage, policy, budgets,
 * capsule ids, private doors, task text, host paths, keys)? → [{ code, message }]; codes starting "private" are leaks (CLI exit 3).
 */
export function checkReservePublicView(view) {
  const out = [];
  const add = (code, message) => out.push({ code, message });
  if (!isObj(view)) { add('shape', 'the view must be a JSON object'); return out; }
  for (const k of Object.keys(view)) if (!VIEW_KEYS.includes(k)) add('private-field', 'unknown top-level field "' + k + '" (the public view has spec, generated, agents only)');
  if (view.spec !== 'ohana-reserve/0.1') add('shape', 'spec must be "ohana-reserve/0.1"');
  if (typeof view.generated !== 'string' || !ISO.test(view.generated)) add('shape', 'generated must be an ISO time (UTC)');
  if (!Array.isArray(view.agents)) { add('shape', 'agents must be a list'); return out; }
  view.agents.slice(0, 64).forEach((a, i) => {
    const at = 'agents[' + i + ']';
    if (!isObj(a)) { add('shape', at + ' must be an object'); return; }
    for (const k of Object.keys(a)) if (!AGENT_KEYS.includes(k) && !ANCHOR_KEYS.includes(k)) add('private-field', at + ' carries the field "' + k + '", which is not public');
    for (const k of AGENT_KEYS) if (!(k in a)) add('shape', at + ' is missing "' + k + '"');
    if ('anchor' in a || 'anchor_ref' in a) {
      if (!ANCHOR_STATES.includes(a.anchor)) add('shape', at + '.anchor must be one of: ' + ANCHOR_STATES.join(' · '));
      const r = a.anchor_ref;
      if (a.anchor === 'none' ? r !== null : !isObj(r)) add('shape', at + '.anchor_ref must be null for "none" and an object otherwise');
      if (isObj(r)) {
        for (const k of Object.keys(r)) if (!ANCHOR_REF_KEYS.includes(k)) add('private-field', at + '.anchor_ref carries the field "' + k + '", which is not public');
        if (!(r.network === null || /^(?:mainnet|testnet|previewnet)$/.test(r.network))) add('shape', at + '.anchor_ref.network must be null or a Hedera network name');
        if (!(r.topic === null || (typeof r.topic === 'string' && /^\d+\.\d+\.\d+$/.test(r.topic)))) add('shape', at + '.anchor_ref.topic must be null or a topic id like 0.0.1234');
        if (!(r.sequence === null || (Number.isInteger(r.sequence) && r.sequence >= 1))) add('shape', at + '.anchor_ref.sequence must be null or an integer ≥ 1');
        if (!(r.consensus_timestamp === null || (typeof r.consensus_timestamp === 'string' && /^\d+\.\d{1,9}$/.test(r.consensus_timestamp)))) add('shape', at + '.anchor_ref.consensus_timestamp must be null or seconds.nanos');
        if (!(r.receipt_id === null || (typeof r.receipt_id === 'string' && /^[0-9a-f]{64}$/.test(r.receipt_id)))) add('shape', at + '.anchor_ref.receipt_id must be null or 64 lowercase hex');
      }
    }
    if (typeof a.name !== 'string' || !a.name) add('shape', at + '.name must be text');
    if (typeof a.state !== 'string' || !PUBLIC_STATES.includes(a.state)) add('shape', at + '.state must be one of: ' + PUBLIC_STATES.join(' · '));
    if (!(a.last_restore_verified_at === null || (typeof a.last_restore_verified_at === 'string' && ISO.test(a.last_restore_verified_at)))) add('shape', at + '.last_restore_verified_at must be null or an ISO time');
    if (!Array.isArray(a.faces) || !a.faces.every((f) => typeof f === 'string')) add('shape', at + '.faces must be a list of names');
  });
  // values: no host path, no storage URI, no key-shaped or address-shaped text anywhere in the file
  const text = JSON.stringify(view);
  if (/(?:^|["\s/])(?:sanctuary|sandboxes|capsules|copies|receipts|keys)\//.test(text) || /\b(?:fs|file|s3):[^\s"]/.test(text) || /"\/[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+"/.test(text)) add('private-value', 'a host path or storage location appears in the view');
  if (/\b0x[0-9a-fA-F]{40}\b/.test(text)) add('private-value', 'a wallet address appears in the view');
  if (scanSecretsText(text).length) add('private-value', 'a secret-lookalike appears in the view');
  return out;
}
