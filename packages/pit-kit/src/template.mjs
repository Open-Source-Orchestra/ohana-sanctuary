// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// template — copy a page template (templates/theater, templates/radio) into a site, without ever clobbering the owner.
//   * code files are copied when missing, left alone when they differ from the template (yours, or an older kit) — unless `upgrade`;
//   * the page's data blocks (<!-- ohana:…:start -->) are always regenerated from the pit's own records;
//   * a page without our markers is refused, never overwritten.
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashFile, replaceMarkerBlock, safeJoin, countMarkers } from './fsx.mjs';
import { PitError } from './model.mjs';

export const TEMPLATES_DIR = fileURLToPath(new URL('../../../templates/', import.meta.url));

export async function loadTemplateMeta(templatesDir, name) {
  const dir = join(templatesDir || TEMPLATES_DIR, name);
  let meta;
  try { meta = JSON.parse(await readFile(join(dir, 'template.json'), 'utf8')); } catch (e) { throw new PitError(`template "${name}" not found under ${templatesDir || TEMPLATES_DIR}: ${e.code || e.message}`, 'not_initialised'); }
  if (meta.spec !== 'ohana-template/0.1' || meta.name !== name || !Array.isArray(meta.code)) throw new PitError(`template "${name}" has a bad template.json`, 'schema');
  return { dir, meta };
}

/** the page text with every data block emptied — what must match the template for the page to count as "the kit's page" */
export function stripBlocks(html, names) {
  let out = html;
  for (const n of names) { const r = replaceMarkerBlock(out, n, '', 'html'); if (r.found) out = r.text; }
  return out;
}

/**
 * Plan the template copy into `${destDir}/…`. Returns { skipped:[{path, reason}], page } where `page` is the
 * index.html text the build should put its blocks into (the owner's existing page when it carries our markers).
 */
export async function planTemplate({ plan, root, name, destDir, templatesDir, blockNames, upgrade = false }) {
  const { dir, meta } = await loadTemplateMeta(templatesDir, name);
  const skipped = [];
  const pageRel = `${destDir}/index.html`;
  for (const rel of meta.code) {
    const src = join(dir, rel); const dest = `${destDir}/${rel}`;
    if (rel === 'index.html') continue;
    let curSt = null;
    try { curSt = await stat(safeJoin(root, dest)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (curSt && !upgrade) {
      const [a, b] = await Promise.all([hashFile(src), hashFile(safeJoin(root, dest))]);
      if (a.sha256 !== b.sha256) { skipped.push({ path: dest, reason: 'differs from the kit template — kept as it is (pass upgrade to replace it)' }); continue; }
    }
    plan.copy(dest, src);
  }
  const tpl = await readFile(join(dir, 'index.html'), 'utf8');
  let existing = null;
  try { existing = await readFile(safeJoin(root, pageRel), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  let page = tpl;
  if (existing !== null) {
    for (const n of blockNames) { const c = countMarkers(existing, n); if (c.starts !== 1 || c.ends !== 1) throw new PitError(`${pageRel} exists but has no "${n}" marker block — refusing to overwrite a page the kit did not write`, 'refused'); }
    if (upgrade) page = tpl;
    else { page = existing; if (stripBlocks(existing, blockNames) !== stripBlocks(tpl, blockNames)) skipped.push({ path: pageRel, reason: 'differs from the kit template outside the data blocks — kept as it is (pass upgrade to replace it)' }); }
  }
  plan.write(pageRel, page);
  return { skipped, page, meta };
}
