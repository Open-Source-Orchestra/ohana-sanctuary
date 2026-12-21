#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// tools/build-site.mjs — the ONLY build step of site/. It COPIES (never rewrites) the repo's real modules into site/ so the page runs the same
// code the tests run, and it dogfoods the Door Kit: the site's own frame dataset, config, NOTICE and frame tag are produced by the kit's
// pure generators (packages/door-kit/src/kit/index.mjs → buildKit), exactly as `ohana door add` would for any forker.
//
//   node tools/build-site.mjs                   build in place (site/), origin from tools/preview-origin.txt or $OHANA_SITE_ORIGIN
//   node tools/build-site.mjs --check           exit 1 (and say what) when anything under site/ is stale against its sources
//   node tools/build-site.mjs --out DIR --origin https://…   copy site/ to DIR and build there (what tools/stage-preview.sh does; site/ stays untouched)
//   … --out DIR --origin https://host --base /sanctuary/     build a copy that is served under a PATH PREFIX (a GitHub Pages project site, a sub-folder of a
//                                                            domain): the door's frame tag, dataset and door links carry the prefix (the kit's own site.base;
//                                                            every other reference of the page is already relative). --out only — site/ itself is the root build.
//   … --indexable                                            leave out <meta name="robots" content="noindex"> (a real door, blessed to be found) — --out only
//   … --landing FILE.json                                    render the landing strip (renderLanding below) at <!-- ohana:landing --> of index.html — --out only;
//                                                            the strip's words and links come from FILE, never from this repository, so a fork's door says its own
//
// Managed (regenerated, never hand-edited): site/vendor/**  site/previews/**  site/data/vectors/**  site/data/chains.json  site/data/friends.json  site/data/lessons.json  site/data/family.json  site/data/providers.json  site/licenses/**
//   site/blueprint/**  site/spec/**  site/frames/**  site/ohana.config.json  site/NOTICE-ohana-sanctuary  and the <!-- ohana:frame --> block of every page.
// Everything else under site/ is hand-written source. site/vendor/MANIFEST.json records, for every copied file, its source path and sha-256.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, rmSync, existsSync, cpSync, lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, relative, posix, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { render as renderMd, esc } from './lib/md.mjs';
import { portScan } from './lib/cw-scan-port.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(REPO, 'site');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const rd = (p) => readFileSync(p);
const rdt = (p) => readFileSync(p, 'utf8');
const posixRel = (p) => p.split(sep).join('/');

// ── what is managed ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const MANAGED_DIRS = ['vendor', 'previews', 'data/vectors', 'licenses', 'blueprint', 'spec', 'frames'];
export const MANAGED_FILES = ['data/chains.json', 'data/friends.json', 'data/lessons.json', 'data/family.json', 'data/providers.json', 'ohana.config.json', 'NOTICE-ohana-sanctuary', 'js/cw/scan.mjs'];
const SKIP_COPY = new Set(['qa', '.git', 'node_modules']);
const IGNORE_FOR_FRAME = ['previews', 'qa', 'tests'];

const walkFiles = (dir, base = dir, out = []) => {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isDirectory()) walkFiles(p, base, out);
    else if (st.isFile()) out.push(posixRel(relative(base, p)));
  }
  return out;
};

// ── import-closure copying (browser-safe modules only) ───────────────────────────────────────────────────────────────────────────────
const IMPORT_RE = /(?:^|[\s;}])(?:import|export)\s[^'"`;]*?\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]|(?:^|[\s;(])import\s*['"](\.{1,2}\/[^'"]+)['"]|\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/gm;
function closure(entries, { stub = [] } = {}) {
  const seen = new Set();
  const stubbed = new Set(stub.map((e) => resolve(e)));   // modules replaced by a generated browser shim: never read, never copied
  const stack = entries.map((e) => resolve(e));
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || stubbed.has(f)) continue;
    if (!existsSync(f)) throw new Error(`build-site: missing module ${relative(REPO, f)}`);
    seen.add(f);
    const text = rdt(f);
    if (/from\s*['"]node:|import\(\s*['"]node:|require\(/.test(text)) throw new Error(`build-site: ${relative(REPO, f)} imports a node: module — it cannot run in a browser`);
    for (const m of text.matchAll(IMPORT_RE)) {
      const spec = m[1] || m[2] || m[3];
      if (spec) stack.push(resolve(dirname(f), spec));
    }
  }
  return [...seen].sort();
}

// ── the outputs ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
class Outputs {
  constructor() { this.map = new Map(); this.sources = new Map(); }
  put(rel, data, src = null) {
    if (this.map.has(rel)) throw new Error(`build-site: two sources for ${rel}`);
    this.map.set(rel, Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8'));
    if (src) this.sources.set(rel, src);
  }
  copy(rel, abs) { this.put(rel, rd(abs), posixRel(relative(REPO, abs))); }
  copyDir(destRel, srcAbs, filter = () => true) {
    for (const f of walkFiles(srcAbs)) if (filter(f)) this.copy(`${destRel}/${f}`, join(srcAbs, f));
  }
}

// the reserve's util.mjs imports node:crypto; the browser copy of the brain needs only these three names (sha256Hex is the kit's pure SHA-256)
const RESERVE_UTIL_SHIM = `// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// GENERATED by tools/build-site.mjs — the browser stand-in for packages/reserve/src/util.mjs (which imports node:crypto).
// Only what brain-local.mjs and skill.mjs use: ReserveError, sha256Hex (the Door Kit's pure SHA-256, same digests as node:crypto), isPlainObject.
// tests/site/brain-parity.test.mjs proves the copied brain behaves exactly like the original on the same inputs.
import { sha256Hex as kitSha256Hex } from '../door-kit/bytes.mjs';
export class ReserveError extends Error {
  constructor(code, message, details) { super(message ?? code); this.name = 'ReserveError'; this.code = code; if (details !== undefined) this.details = details; }
}
export const sha256Hex = (data) => kitSha256Hex(data);
export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
`;

// the page scripts of the template previews (templates/<t>/js/*.js — tv.js, the door embed, is not one of them and is copied as it is)
export const PREVIEW_PAGE_SCRIPT = /^js\/[^/]+\.js$/;
export const PREVIEW_FROM = /\blocation\.href\b/g;
export const PREVIEW_TO = 'document.baseURI';
export function previewSubstitution(text) {
  let n = 0;
  const out = text.replace(PREVIEW_FROM, () => { n += 1; return PREVIEW_TO; });
  return { text: out, n };
}

// ── docs → pages ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const DOCS = [
  { src: 'docs/BLUEPRINT.md', dest: 'blueprint/index.html', title: 'The blueprint', kind: 'blueprint' },
  { src: 'spec/capsule-0.1.md', dest: 'spec/capsule-0.1/index.html', title: 'ohana-capsule/0.1 — the Memory Capsule', kind: 'spec' },
  { src: 'spec/capsule-0.2.md', dest: 'spec/capsule-0.2/index.html', title: 'ohana-capsule/0.2 — post-quantum ready', kind: 'spec' },
  { src: 'docs/PQ.md', dest: 'spec/pq/index.html', title: 'Post-quantum ready, honestly', kind: 'spec' },
  { src: 'spec/reserve-0.1.md', dest: 'spec/reserve-0.1/index.html', title: 'ohana-reserve/0.1 — the Reserve', kind: 'spec' },
  { src: 'spec/thirds-0.1.md', dest: 'spec/thirds-0.1/index.html', title: 'ohana-thirds/0.1 — memory in thirds', kind: 'spec' },
  { src: 'spec/thirds-0.2.md', dest: 'spec/thirds-0.2/index.html', title: 'ohana-thirds/0.2 — the triangle, the mirrors, forgetting', kind: 'spec' },
  { src: 'spec/bell-0.1.md', dest: 'spec/bell-0.1/index.html', title: 'ohana-bell/0.1 — the Bell', kind: 'spec' },
  { src: 'spec/door-0.1.md', dest: 'spec/door-0.1/index.html', title: 'ohana-door/0.1 — the Door Kit', kind: 'spec' },
  { src: 'spec/gift-0.1.md', dest: 'spec/gift-0.1/index.html', title: 'ohana-gift/0.1 — the Gift Rail', kind: 'spec' },
  { src: 'docs/LAWS.md', dest: 'spec/laws/index.html', title: 'The laws of the Sanctuary Kit', kind: 'spec' },
];
// SITE-10 — the Content-Security-Policy of every page we write (index.html carries the same string; tests/site/lint.test.mjs holds them equal). Scripts: this site's own
// files only, no inline, no eval. `base-uri 'self'` (not 'none'): the template previews are handed to their frames as documents with a <base>, and a frame inherits
// this policy. Styles keep 'unsafe-inline' because the frame injects a <style> element and our pages use a few style attributes.
export const SITE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; font-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
const CREDIT = 'Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';

function docPage(doc, md, ctx) {
  const depth = doc.dest.split('/').length - 1;
  const up = '../'.repeat(depth);
  // links between docs → relative site links; links to files that are not on the site become plain code (never a dead link)
  const linkMap = {};
  for (const d of DOCS) {
    const target = up + posix.dirname(d.dest) + '/';
    for (const k of [d.src, d.src.replace(/^docs\//, ''), d.src.replace(/^spec\//, ''), posix.basename(d.src)]) linkMap[k] = target;
  }
  const { html, headings } = renderMd(md, { linkMap });
  const toc = headings.filter((h) => h.level === 2).map((h) => `<li><a href="#${h.id}">${esc(h.text)}</a></li>`).join('');
  const kindWord = doc.kind === 'blueprint' ? 'blueprint' : 'spec';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${SITE_CSP}">
<meta name="viewport" content="width=device-width,initial-scale=1">
${ctx && ctx.indexable ? '' : '<meta name="robots" content="noindex">\n'}<meta name="color-scheme" content="dark">
<title>${esc(doc.title)} · ʻOhana Sanctuary Kit (alpha preview)</title>
<link rel="stylesheet" href="${up}css/site.css">
</head>
<body class="doc-page">
<a class="skip" href="#main">Skip to the text</a>
<header class="doc-head">
  <div class="wrap">
    <a class="brand" href="${up}"><span aria-hidden="true">🛕</span> ʻOhana Sanctuary Kit <small>alpha preview</small></a>
    <a class="back" href="${up}#top">← back to the kit</a>
  </div>
</header>
<main id="main" class="wrap doc">
  <p class="kicker">${esc(kindWord)} · rendered from <code>${esc(doc.src)}</code> when this preview was built</p>
${toc ? `  <nav class="doc-toc" aria-label="On this page"><details><summary>On this page</summary><ol>${toc}</ol></details></nav>\n` : ''}${html}
</main>
<footer class="site-foot">
  <div class="wrap">
    <p class="credit">${esc(CREDIT)}</p>
    <p>Alpha preview · synthetic data only · nothing deployed or connected to real memory. Machines wrote parts of this, and we say so.</p>
    <p>Words CC BY-SA 4.0 (<a href="${up}licenses/CC-BY-SA-4.0.txt">text</a>) · code GPL-3.0-or-later (<a href="${up}licenses/GPL-3.0-or-later.txt">text</a>) · <a href="${up}licenses/NOTICE.txt">NOTICE</a></p>
  </div>
</footer>
</body>
</html>
`;
}

// ── the whole build ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const BASE_RE = /^\/(?:(?!\.+\/)[a-z0-9._-]+\/)*$/;   // "/" or "/folder/" or "/a/b/": lower-case, each segment ends in a slash, no dot-only segment
export const LANDING_MARK = '<!-- ohana:landing -->';
const esca = (s) => esc(String(s ?? ''));
const safeHref = (h) => { const v = String(h ?? ''); if (/^(#[A-Za-z0-9_-]+|https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s"'<>]*)?|(?!\/)[a-z0-9._/-]+\/?(?:#[A-Za-z0-9_-]+)?)$/.test(v)) return v; throw new Error('build-site: landing link refused (only #anchor, https://…, or a relative path): ' + v.slice(0, 80)); };
/** The landing strip: plain HTML, no script, no style attribute, every text escaped, every link checked (an https link gets rel=noopener; nothing opens a new window). */
export function renderLanding(spec) {
  if (!spec || typeof spec !== 'object') throw new Error('build-site: --landing needs a JSON object');
  for (const k of ['kicker', 'title', 'lede', 'credit', 'machines']) if (typeof spec[k] !== 'string' || !spec[k].trim()) throw new Error('build-site: landing.' + k + ' must be a non-empty string');
  if (!Array.isArray(spec.tries) || !spec.tries.length || !Array.isArray(spec.links) || !spec.links.length) throw new Error('build-site: landing.tries and landing.links must be non-empty arrays');
  const tries = spec.tries.map((t) => `      <li><a class="btn primary" href="${esca(safeHref(t.href))}">${esca(t.emoji || '')} ${esca(t.label)}</a>
        <p><strong>What you see:</strong> ${esca(t.see)}</p>
        <p><strong>What is synthetic:</strong> ${esca(t.synthetic)}</p></li>`).join('\n');
  const links = spec.links.map((l) => { const h = safeHref(l.href); const ext = /^https:/.test(h); return `      <li><a class="btn" href="${esca(h)}"${ext ? ' rel="noopener noreferrer"' : ''}>${esca(l.label)}</a></li>`; }).join('\n');
  return `<section class="landing" id="landing" aria-labelledby="landing-h">
  <div class="wrap">
    <p class="kicker">${esca(spec.kicker)}</p>
    <h2 id="landing-h">${esca(spec.title)}</h2>
    <p class="lede">${esca(spec.lede)}</p>
    <ol class="landing-try" aria-label="Things to try">
${tries}
    </ol>
    <ul class="landing-links" aria-label="Around this build">
${links}
    </ul>
    <p class="credit">${esca(spec.credit)}</p>
    <p class="machines">${esca(spec.machines)}</p>
  </div>
</section>`;
}
const NOINDEX_LINE = /^<meta name="robots" content="noindex">\n/m;
export function publishPage(html, rel, { indexable = false, landing = null } = {}) {
  let h = html;
  if (indexable) h = h.replace(NOINDEX_LINE, '');
  if (landing && rel === 'index.html') {
    if (!h.includes(LANDING_MARK)) throw new Error('build-site: index.html has no ' + LANDING_MARK + ' marker for the landing strip');
    h = h.replace(LANDING_MARK, () => renderLanding(landing));
  }
  return h;
}

async function collect(targetDir, origin, { base = '/', indexable = false, landing = null } = {}) {
  const out = new Outputs();

  // 1 · the Door Kit: the same pure generators the wizard imports — also the generators of THIS site's own door
  const kit = await import(pathToFileURL(join(REPO, 'packages/door-kit/src/kit/index.mjs')).href);
  const kitDir = join(REPO, 'packages/door-kit/src/kit');
  closure(walkFiles(kitDir).filter((f) => f.endsWith('.mjs')).map((f) => join(kitDir, f))); // refuses a node: import anywhere in the kit
  for (const f of walkFiles(kitDir)) if (f.endsWith('.mjs')) out.copy(`vendor/door-kit/${f}`, join(kitDir, f));

  // 2 · gift rail: rail.js + its pure core + the demo wallet (synthetic keys only), and the registry
  const gr = join(REPO, 'packages/gift-rail/src');
  const grFiles = closure(['rail.js', 'rail-core.mjs', 'demo-wallet.mjs', 'mock-facilitator.mjs', 'manifest.mjs', 'registry.mjs', 'wallets.mjs'].map((f) => join(gr, f)));
  for (const f of grFiles) out.copy(`vendor/gift-rail/${posixRel(relative(gr, f))}`, f);
  out.copy('data/chains.json', join(REPO, 'packages/gift-rail/registry/chains.json'));

  // 3 · the reserve's deterministic brain + declarative skills (copied byte for byte) with a generated util shim
  const rs = join(REPO, 'packages/reserve/src');
  const brain = closure([join(rs, 'adapters/brain-local.mjs')], { stub: [join(rs, 'util.mjs')] });
  for (const f of brain) {
    out.copy(`vendor/reserve/${posixRel(relative(rs, f))}`, f);
  }
  out.put('vendor/reserve/util.mjs', RESERVE_UTIL_SHIM, 'tools/build-site.mjs (generated shim of packages/reserve/src/util.mjs)');
  // 3a · memory in thirds (lane thirds, 20 Dec 2026): THE VERDICT as the pure module the adapter itself imports (adapters/thirds-verdict.mjs — ReserveError from
  //      the same shim), copied byte for byte so the page's "see a copy heal" demo and the vectors replay run the real verdictOf, never a fork (L17); and the
  //      cloud-provider registry the home third can ride on, as data for the provider chips (site/js/thirds.mjs reads data/providers.json)
  for (const f of closure([join(rs, 'adapters/thirds-verdict.mjs'), join(rs, 'adapters/thirds-roles.mjs')], { stub: [join(rs, 'util.mjs')] })) out.copy(`vendor/reserve/${posixRel(relative(rs, f))}`, f);
  //      v0.2 (lane triangle, 21 Dec 2026): THE ROLES too (adapters/thirds-roles.mjs — mirrorPlan · writeState · declaredVerdict, pure) so the mirror tile and the v2 vectors run the real rules
  out.copy('data/providers.json', join(rs, 'adapters/providers.json'));

  // 3b · capsule-web's secret scanner IS capsule-core's rule code (PAʻA SITE-4: hand-copied rules left every Node false negative in the browser too) — generated, with a browser decoder
  out.put('js/cw/scan.mjs', portScan(rdt(join(REPO, 'packages/capsule-core/src/scan.mjs'))), 'packages/capsule-core/src/scan.mjs (tools/lib/cw-scan-port.mjs: the browser decoder + entry point)');

  // 3c · the wallet friends (the library's placeholder family until packages/ohana-family lands): art inline, the fox as drawn, the manifest as data.
  //      Copied byte for byte — the module's `../art/kujo/fox.js` import keeps its shape, so the folder layout is the package's own.
  const wf = join(REPO, 'packages/wallet-friends');
  for (const f of ['src/friends.mjs', 'src/art.mjs', 'art/kujo/fox.js']) out.copy(`vendor/wallet-friends/${f}`, join(wf, f));
  out.copy('data/friends.json', join(wf, 'friends.json'));
  out.copy('data/lessons.json', join(wf, 'src/lessons.json'));

  // 3d · the ʻohana family (packages/ohana-family, lane family, 5 Dec 2026): ONE drop-in script (the registry, every drawing, the fox module and the CSS folded in by its
  //      own build), its stylesheet, and the registry as data for the library's shelves (site/js/library.js reads data/family.json; family.js mounts the grid itself).
  const of = join(REPO, 'packages/ohana-family');
  for (const f of ['family.js', 'family.css']) out.copy(`vendor/ohana-family/${f}`, join(of, f));
  out.copy('data/family.json', join(of, 'family.json'));

  // 4 · conformance vectors (the page can run them in the visitor's browser)
  out.copy('data/vectors/capsule-v1.json', join(REPO, 'spec/vectors/capsule-v1.json'));
  out.copy('data/vectors/secrets.json', join(REPO, 'spec/vectors/secrets.json'));
  out.copy('data/vectors/thirds-v1.json', join(REPO, 'spec/vectors/thirds-v1.json'));   // the verdict vectors, replayed in the page by the real verdictOf
  out.copy('data/vectors/thirds-v2.json', join(REPO, 'spec/vectors/thirds-v2.json'));   // the roles vectors (0.2: mirrors never vote · write states · content classes), replayed by the real roles module
  out.copy('data/vectors/capsule-0.2/kat-capsule.json', join(REPO, 'spec/vectors/capsule-0.2/kat-capsule.json'));     // the post-quantum known-answer vectors (0.2), run in-page where WebCrypto has ML-KEM/ML-DSA
  out.copy('data/vectors/capsule-0.2/kat-signature.json', join(REPO, 'spec/vectors/capsule-0.2/kat-signature.json'));

  // 5 · template previews (theater, radio) — the templates' own files; the page hands each one to its frame as a document (srcdoc), because the
  //     dashboard host refuses to let a page be framed by its address (frame-ancestors, even by its own site). A document handed over that way has no
  //     address of its own (about:srcdoc), and the templates read their address from `location.href`. So the page scripts — and ONLY those —
  //     get one substitution, `location.href` → `document.baseURI` (the same value in a page of its own; the <base> in a srcdoc). Recorded in
  //     vendor/MANIFEST.json (source = "… + preview substitution ×N"), proven by tests/site/vendor.test.mjs, proposed upstream in SPEC-NOTES G-6.
  for (const t of ['theater', 'radio']) {
    const dir = join(REPO, 'templates', t);
    if (!existsSync(dir)) continue;
    for (const f of walkFiles(dir)) {
      const abs = join(dir, f);
      if (!PREVIEW_PAGE_SCRIPT.test(f)) { out.copy(`previews/${t}/${f}`, abs); continue; }
      const { text, n } = previewSubstitution(rdt(abs));
      const from = posixRel(relative(REPO, abs));
      out.put(`previews/${t}/${f}`, text, n ? `${from} + preview substitution ×${n}` : from);
    }
  }

  // 6 · licences that travel with the page
  out.copy('licenses/GPL-3.0-or-later.txt', join(REPO, 'LICENSE'));
  out.copy('licenses/CC-BY-SA-4.0.txt', join(REPO, 'packages/door-kit/vendor/frames/LICENSES/CC-BY-SA-4.0.txt'));
  out.copy('licenses/NOTICE.txt', join(REPO, 'NOTICE'));

  // 7 · docs → pages
  const pages = new Map();
  for (const f of walkFiles(targetDir)) {
    if (!f.endsWith('.html')) continue;
    const top = f.split('/')[0];
    if (['vendor', 'previews', 'qa', 'node_modules'].includes(top) || MANAGED_DIRS.some((d) => f.startsWith(d + '/'))) continue;
    pages.set(f, publishPage(rdt(join(targetDir, f)), f, { indexable, landing }));
  }
  for (const d of DOCS) pages.set(d.dest, docPage(d, rdt(join(REPO, d.src)), { indexable }));

  // 8 · dogfood: the site is a door. Its own config, dataset, NOTICE, the vendored frame and the one <script> tag come from buildKit.
  const frameAssets = new Map();
  const frameSrc = join(REPO, 'packages/door-kit/vendor/frames');
  for (const f of walkFiles(frameSrc)) frameAssets.set(f, rd(join(frameSrc, f)));
  const existing = new Map(pages);
  const prevCfg = join(targetDir, 'ohana.config.json');
  const cfgIn = {
    spec: kit.SPEC,
    site: {
      name: 'ʻOhana Sanctuary Kit — alpha preview', origin, emoji: '🛕', accent: '#e8c476', languages: ['en'], dir: '.', base,
      description: 'A staged alpha preview of the ʻOhana Sanctuary Kit: a door, a bell, a home for agents and a gift rail on every chain — synthetic data only.',
      ignore: IGNORE_FOR_FRAME,
    },
    owner: { name: 'the ʻohana' },
    agents: [],
    frame: {
      enabled: true, host: 'vendored', pieces: ['ceremony'],
      doors: [
        { emoji: '🍴', label: 'Give my door a frame', href: '/#wizard', tip: 'The instant wizard: one script tag, one dataset file.', anim: 'spin' },
        { emoji: '🌙', label: 'Watch an agent rest & wake', href: '/#simulator', tip: 'Synthetic agent Aria, real encryption, in this page.', anim: 'sway' },
        { emoji: '🌊', label: 'Give on any chain', href: '/#gift', tip: 'The gift card in demo mode — no real funds.', anim: 'bob' },
      ],
    },
    sanctuary: { enabled: false },
  };
  if (existsSync(prevCfg)) existing.set('ohana.config.json', rdt(prevCfg));
  const built = kit.buildKit(cfgIn, { level: 0, frames: 'vendored', existing, assets: frameAssets, framesVersion: kit.FRAMES_VERSION });
  if (!built.ok) throw new Error('build-site: the Door Kit refused the site\'s own config: ' + JSON.stringify(built.errors).slice(0, 600));
  const l21 = kit.l21Files ? kit.l21Files(built.files, kit.validateConfig(cfgIn).config) : [];
  if (l21 && l21.length) throw new Error('build-site: law L21 would be broken by the site\'s own door: ' + JSON.stringify(l21).slice(0, 400));
  for (const [rel, data] of built.files) {
    if (rel.startsWith('vendor/frames/')) out.put(rel, typeof data === 'string' ? data : Buffer.from(data), `packages/door-kit/vendor/frames/${rel.slice('vendor/frames/'.length)}`);
    else out.put(rel, data, rel.endsWith('.html') ? 'hand-written page + kit-managed block' : 'packages/door-kit (buildKit)');
  }
  // pages the kit did not touch (fragments, refused) must not silently lose their docs rendering
  for (const d of DOCS) if (!out.map.has(d.dest)) out.put(d.dest, pages.get(d.dest), d.src);
  return { out, notes: built.notes, warnings: built.warnings, report: built.report };
}

function purgeAndWrite(targetDir, out, { dry }) {
  const changes = { created: [], updated: [], removed: [] };
  const expected = new Set(out.map.keys());
  for (const [rel, data] of out.map) {
    const p = join(targetDir, rel);
    if (!existsSync(p)) changes.created.push(rel);
    else if (!rd(p).equals(data)) changes.updated.push(rel);
    if (!dry && (!existsSync(p) || !rd(p).equals(data))) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, data); }
  }
  const managedExisting = [];
  for (const d of MANAGED_DIRS) for (const f of walkFiles(join(targetDir, d))) managedExisting.push(`${d}/${f}`);
  for (const f of MANAGED_FILES) if (existsSync(join(targetDir, f))) managedExisting.push(f);
  for (const rel of managedExisting) {
    if (expected.has(rel) || rel === 'vendor/MANIFEST.json') continue;
    changes.removed.push(rel);
    if (!dry) rmSync(join(targetDir, rel), { force: true });
  }
  if (!dry) { // prune now-empty managed directories
    const prune = (dir) => { if (!existsSync(dir)) return; for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) prune(p); } if (!readdirSync(dir).length) rmSync(dir, { recursive: true }); };
    for (const d of MANAGED_DIRS) prune(join(targetDir, d));
  }
  return changes;
}

function manifestOf(out) {
  const files = {};
  for (const [rel, data] of [...out.map].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!(rel.startsWith('vendor/') || rel.startsWith('data/') || rel.startsWith('previews/') || rel.startsWith('licenses/') || rel === 'js/cw/scan.mjs')) continue;
    files[rel] = { sha256: sha(data), bytes: data.length, source: out.sources.get(rel) ?? null };
  }
  // no commit id in here on purpose: a manifest that changed with every commit could never be "current" (data/status.json records the commit it was built at)
  return { note: 'GENERATED by tools/build-site.mjs — what was copied into site/, from where, and its sha-256. `node tools/build-site.mjs --check` fails when a source has moved on.', files };
}

async function main() {
  const outDir = opt('--out') ? resolve(opt('--out')) : null;
  const target = outDir ?? SITE;
  const origin = opt('--origin') || process.env.OHANA_SITE_ORIGIN || (existsSync(join(REPO, 'tools/preview-origin.txt')) ? rdt(join(REPO, 'tools/preview-origin.txt')).trim() : null);
  if (!origin) { console.error('build-site: no origin — pass --origin https://… or write tools/preview-origin.txt'); process.exit(2); }
  const check = flag('--check');
  if (check && outDir) { console.error('build-site: --check works on site/ only'); process.exit(2); }
  const base = opt('--base') || '/';
  if (!BASE_RE.test(base)) { console.error('build-site: --base must look like /folder/ (lower-case, ending in a slash); got ' + JSON.stringify(base)); process.exit(2); }
  const indexable = flag('--indexable');
  const landing = opt('--landing') ? JSON.parse(rdt(resolve(opt('--landing')))) : null;
  if ((base !== '/' || indexable || landing) && !outDir) { console.error('build-site: --base, --indexable and --landing build a COPY: pass --out DIR (site/ itself stays the root, noindex, no strip)'); process.exit(2); }
  if (outDir) {
    if (outDir === SITE || outDir.startsWith(SITE + sep) || SITE.startsWith(outDir + sep)) { console.error('build-site: --out must be outside site/'); process.exit(2); }
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    for (const n of readdirSync(SITE)) if (!SKIP_COPY.has(n)) cpSync(join(SITE, n), join(outDir, n), { recursive: true });
  }
  const { out, notes, warnings } = await collect(target, origin, { base, indexable, landing });
  const manifest = JSON.stringify(manifestOf(out), null, 2) + '\n';
  out.put('vendor/MANIFEST.json', manifest);
  const changes = purgeAndWrite(target, out, { dry: check });
  const n = changes.created.length + changes.updated.length + changes.removed.length;
  if (check) {
    if (n) {
      console.error(`build-site --check: site/ is STALE against its sources (${changes.created.length} missing, ${changes.updated.length} differ, ${changes.removed.length} extra):`);
      for (const [k, l] of Object.entries(changes)) for (const f of l.slice(0, 30)) console.error(`  ${k}: ${f}`);
      console.error('run: node tools/build-site.mjs');
      process.exit(1);
    }
    console.log('build-site --check: site/ is current (every managed file matches its source).');
    return;
  }
  if (!flag('--quiet')) {
    console.log(`build-site: ${out.map.size} managed files → ${relative(REPO, target) || '.'}  (created ${changes.created.length}, updated ${changes.updated.length}, removed ${changes.removed.length})`);
    for (const x of notes ?? []) console.log('  note: ' + x);
    for (const w of warnings ?? []) console.log('  warning: ' + (w.message || JSON.stringify(w)));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(String(e && e.stack || e)); process.exit(1); });
}
export { collect, closure, docPage, DOCS, RESERVE_UTIL_SHIM };
