// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A site whose theater and radio pages WEAR THE REAL FRAME, built by the Door Kit itself (buildKit, level 0, the frame vendored inside the kit) —
// the situation of integration issue I-11. Three variants of each room page are written beside each other:
//   index.html        the page as the Door Kit leaves it: frame tag in, the `csp` block holding the policy the kit writes for a page with the frame
//   placeholder.html  the same page with the stand-alone policy the template ships (what a page had before the kit rewrites the block)
//   (the kit policy is the decided shape of helpers/kit-csp.mjs; when lane F's generator writes the block itself, `ownPolicy` below reads it back instead)
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { buildSampleSite } from './kit.mjs';
import { replaceMarkerBlock, readMarkerBlock } from '../../src/fsx.mjs';
import { kitCspMeta } from '../helpers/kit-csp.mjs';

const walk = async (root, rel = '') => { const out = []; for (const e of await readdir(join(root, rel), { withFileTypes: true })) { const p = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) out.push(...await walk(root, p)); else out.push(p); } return out; };

/** → { ok, reason?, built: Map, kitPolicySource: 'door-kit' | 'oracle' } — writes into `dir` (a fresh sample site) */
export async function buildFramedSite(dir, origin, { languageBridge = false } = {}) {
  let kit;
  try {
    const base = '../../../door-kit/src/';
    kit = { ...(await import(base + 'kit/build.mjs')), ...(await import(base + 'kit/config.mjs')), ...(await import(base + 'cli/io.mjs')), PIECES: (await import(base + 'kit/constants.mjs')).PIECES };
  } catch (e) { return { ok: false, reason: `the Door Kit is not in this tree (${e.code || e.message})` }; }
  await buildSampleSite(dir);
  const existing = new Map();
  for (const rel of await walk(dir)) if (/\.(?:html|json|txt|md|css|js|vtt)$/.test(rel) && !rel.startsWith('theater/media') && !rel.startsWith('radio/media')) existing.set(rel, await readFile(join(dir, rel), 'utf8'));
  // `languageBridge: false` is the decided configuration of a vendored door (no third-party script at load: the globe piece loads lang.js from another host)
  const raw = kit.makeConfig({ site: { name: 'A framed sample (synthetic)', origin }, owner: { name: 'Sample' }, frame: languageBridge ? { host: 'vendored' } : { host: 'vendored', pieces: kit.PIECES.filter((p) => p !== 'globe') } });
  const v = kit.validateConfig(raw); if (!v.ok && !v.config) return { ok: false, reason: 'the config was refused: ' + JSON.stringify(v.errors).slice(0, 300) };
  const { assets } = kit.loadVendoredAssets();
  const b = kit.buildKit(v.config, { level: 0, frames: 'vendored', existing, assets, today: '2026-11-28' });
  if (!b.ok) return { ok: false, reason: 'buildKit refused: ' + JSON.stringify(b.errors).slice(0, 400) };
  for (const [path, content] of b.files) { await mkdir(dirname(join(dir, path)), { recursive: true }); await writeFile(join(dir, path), content); }
  // the two room pages: the policy as the kit leaves it (its own, when it writes the block; else the decided shape) and the placeholder variant
  let source = 'door-kit'; let noBlock = false;
  for (const page of ['theater', 'radio']) {
    const built = await readFile(join(dir, page, 'index.html'), 'utf8');
    if (!/ohana:frame:start/.test(built)) return { ok: false, reason: `${page}/index.html did not get the frame tag (${JSON.stringify(b.report && b.report.pages && b.report.pages[page + '/index.html'])})` };
    const standalone = readMarkerBlock(existing.get(`${page}/index.html`), 'csp');
    if (standalone === null) { noBlock = true; await writeFile(join(dir, page, 'placeholder.html'), built); continue; } // an older template: no csp block, the page keeps the policy it was born with
    let index = built;
    if (readMarkerBlock(built, 'csp') === standalone) { source = 'oracle'; index = replaceMarkerBlock(built, 'csp', kitCspMeta({})).text; } // the kit did not rewrite the block: the decided shape stands in
    await writeFile(join(dir, page, 'index.html'), index);
    await writeFile(join(dir, page, 'placeholder.html'), replaceMarkerBlock(built, 'csp', standalone).text);
  }
  return { ok: true, noBlock, built: b.files, kitPolicySource: source, version: b.report && b.report.framesVersion };
}
