// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// build-onboard.mjs — a SELF-CONTAINED static copy of the onboarding door (onboard/) for a plain static host: index.html at the root, the modules
// beside it, relative paths only, no node_modules, no bundler. It never publishes anything (L19): it writes files into the folder you name.
//
//   node tools/build-onboard.mjs --out DIR [--force] [--olelo]
//     --force   DIR may already hold a previous build (its files are overwritten; nothing else is deleted)
//     --olelo   add the ʻohana's ʻŌlelo translator tag with kujo's guard (window.innerWidth >= 560, after load) — the ONE external script a
//               published door may load; the CSP is widened for that host alone. The repository copy and the tests never carry it.
//
// What goes where (the import graph of onboard/onboard.mjs, nothing more):
//   onboard/index.html → index.html         onboard/onboard.mjs, onboard-core.mjs, onboard.css → ./        src/{picker,friends,teach,art}.mjs → src/
//   src/lessons.json → src/                 friends.json → ./                                               art/kujo/fox.js → art/kujo/   NOTICE → NOTICE
// Paths that said `../src/`, `../friends.json`, `../NOTICE` inside onboard/ become `./…`; src/friends.mjs keeps `../art/kujo/fox.js` (the layout matches).
import { mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OLELO_HOST = 'https://lang.opensourceorchestra.org';
export const FILES = Object.freeze([
  ['onboard/index.html', 'index.html'], ['onboard/onboard.mjs', 'onboard.mjs'], ['onboard/onboard-core.mjs', 'onboard-core.mjs'], ['onboard/onboard.css', 'onboard.css'],
  ['src/picker.mjs', 'src/picker.mjs'], ['src/friends.mjs', 'src/friends.mjs'], ['src/teach.mjs', 'src/teach.mjs'], ['src/art.mjs', 'src/art.mjs'], ['src/lessons.json', 'src/lessons.json'],
  ['friends.json', 'friends.json'], ['art/kujo/fox.js', 'art/kujo/fox.js'], ['NOTICE', 'NOTICE'],
]);
export const SIZE_CAP = 160 * 1024;   // "about 150 KB": the cap the build refuses past

/** Rewrite the onboard/ files' `../` references to the flat layout. Pure, tested. */
export function rewrite(rel, text) {
  if (!rel.startsWith('onboard/')) return text;
  return text.replace(/(['"(])\.\.\/(src\/|friends\.json|NOTICE)/g, '$1./$2');
}

/** The inline guard, byte for byte (its sha256 goes into the CSP — the page keeps `script-src` without 'unsafe-inline'). */
export const OLELO_GUARD = `
  /* ʻŌLELO — loaded on wide screens only, as on KuJo: on a 360 px phone the globe sat on top of lesson text (measured 3 Dec 2026).
     NO-COVERED-TEXT outranks the tag until the widget folds on a narrow column. Added by tools/build-onboard.mjs --olelo; the repository copy has no tag. */
  if (window.innerWidth >= 560) { var _ol = document.createElement('script'); _ol.src = '${OLELO_HOST}/lang.js'; _ol.async = true; document.head.appendChild(_ol); }
`;
export const guardHash = () => "'sha256-" + createHash('sha256').update(OLELO_GUARD).digest('base64') + "'";

/** The ʻŌlelo tag with kujo's guard, and the CSP line that admits that one host and that one inline script (by hash). */
export function withOlelo(html) {
  const csp = html.replace(/script-src 'self';/, `script-src 'self' ${guardHash()} ${OLELO_HOST};`);
  return csp.replace('</body>', `<script>${OLELO_GUARD}</script>\n</body>`);
}

export function buildOnboard({ out, force = false, olelo = false } = {}) {
  if (!out) throw new Error('--out DIR is required');
  const dir = resolve(out);
  if (dir.startsWith(PKG + '/') || dir === PKG) throw new Error('refused: the output folder lies inside the package (its SVG coordinates would trip the repository scanners twice)');
  if (existsSync(dir) && readdirSync(dir).length && !force) throw new Error(`refused: ${dir} is not empty (pass --force to overwrite a previous build)`);
  const written = [];
  for (const [src, dst] of FILES) {
    let text = readFileSync(join(PKG, src), 'utf8');
    text = rewrite(src, text);
    if (dst === 'index.html' && olelo) text = withOlelo(text);
    const target = join(dir, dst);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
    written.push({ file: dst, bytes: Buffer.byteLength(text) });
  }
  const total = written.reduce((n, w) => n + w.bytes, 0);
  if (total > SIZE_CAP) throw new Error(`refused: the copy weighs ${total} bytes, over the ${SIZE_CAP}-byte cap`);
  return { dir, written, total, olelo };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const a = process.argv.slice(2);
  const out = a[a.indexOf('--out') + 1];
  try {
    const r = buildOnboard({ out: a.includes('--out') ? out : null, force: a.includes('--force'), olelo: a.includes('--olelo') });
    for (const w of r.written) console.log(String(w.bytes).padStart(7), w.file);
    console.log(String(r.total).padStart(7), 'total (' + (r.total / 1024).toFixed(1) + ' KB)', r.olelo ? '· ʻŌlelo tag added (wide screens only)' : '· zero external scripts');
    console.log('→', r.dir, '(written, not published — L19)');
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
