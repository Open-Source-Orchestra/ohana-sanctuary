// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// build — regenerate every DERIVED file of a pit from its sources ("regenerate, don't hand-edit").
//   sources : pit/scaffold.json · pit/consent-ledger.json · pit/data/catalog.json  (+ the private drafts, which never leave)
//   derived : pit/pit.json · pit/pit.yaml · pit/data/search-index.json · theater/data/channels.json · radio/radio.json
//             · the marker blocks inside theater/index.html and radio/index.html
// Everything goes through a Plan, so a re-run changes nothing, --dry-run shows diffs, and --check exits 1 on drift.
import { stableJson, replaceMarkerBlock, readMarkerBlock } from './fsx.mjs';
import { PitError, assertValid, sourcesToPlan } from './model.mjs';
import { projectManifest, validateManifest } from './manifest.mjs';
import { projectChannels, projectRadio, theaterBlocks, radioBlocks, isOwnCsp } from './project.mjs';
import { buildSearchIndex } from './search.mjs';
import { toYaml } from './yaml.mjs';

/** put the generated blocks into a page. Missing page ⇒ skipped (null); a page without our markers ⇒ refused (we never edit an unmarked page). */
export function applyPageBlocks(html, blocks, names, file) {
  let out = html;
  for (const [name, inner] of names.map((n, i) => [n, blocks[i]])) {
    // the `csp` block is the page's Content-Security-Policy: pit-kit writes the policy of a stand-alone page, and only while the block still holds one
    // of its own (or nothing); once the Door Kit has rewritten it for a page that wears the frame — or the owner has — it is left exactly as it is
    if (name === 'csp') { const cur = readMarkerBlock(out, 'csp', 'html'); if (cur !== null && cur.trim() !== '' && !isOwnCsp(cur)) continue; }
    const r = replaceMarkerBlock(out, name, inner, 'html');
    if (!r.found) throw new PitError(`${file} has no "${name}" marker block — refusing to edit a page the kit did not write (restore the markers, or re-create the page from the template)`, 'refused');
    out = r.text;
  }
  return out;
}

export async function planDerived(state, plan) {
  const f = state.files; const sc = state.scaffold;
  const manifest = projectManifest(state);
  const v = validateManifest(manifest);
  if (!v.ok) throw new PitError(`the generated manifest is not valid pit-manifest/0.2:\n${v.errors.slice(0, 8).map((e) => `${e.path} — ${e.message}`).join('\n')}`, 'schema');
  plan.write(f.manifest, stableJson(manifest));
  plan.write(f.yaml, toYaml(manifest));
  const idx = await buildSearchIndex(state, (rel) => plan.readText(rel));
  plan.write(f.search, stableJson(idx));
  if (sc.theater.enabled) {
    const doc = projectChannels(state);
    assertValid('channels', doc, 'generated channels.json');
    plan.write(f.channels, stableJson(doc));
    const html = await plan.readText(f.theaterIndex);
    if (html !== null) { const b = theaterBlocks(doc, state); plan.set(f.theaterIndex, applyPageBlocks(html, [b.csp, b.head, b.data], ['csp', 'theater-head', 'theater-data'], f.theaterIndex)); }
  }
  if (sc.radio.enabled) {
    const doc = projectRadio(state);
    assertValid('radio', doc, 'generated radio.json');
    plan.write(f.radio, stableJson(doc));
    const html = await plan.readText(f.radioIndex);
    if (html !== null) { const b = radioBlocks(doc, state); plan.set(f.radioIndex, applyPageBlocks(html, [b.csp, b.head, b.data], ['csp', 'radio-head', 'radio-data'], f.radioIndex)); }
  }
  return plan;
}

/** sources + derived, in one plan */
export async function planAll(state, plan) {
  sourcesToPlan(state, plan);
  await planDerived(state, plan);
  return plan;
}
