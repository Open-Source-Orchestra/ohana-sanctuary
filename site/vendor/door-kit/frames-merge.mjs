// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// How a per-door frame dataset merges onto the dataset it `extends` — the semantics the browser runs in frames' core.js
// (mergeFrame) and docs/DOORS.md describe. We re-implement them here so the kit can validate the MERGED result and prove, offline,
// what a visitor's browser will see. A differential test runs this against the real core.js on every generated dataset.
// PURE: no node:, no fs, no process.
import { FRAMES_SCHEMA, FRAMES_PARENTS } from './frames-data.mjs';
import { validateSchema } from './schema-validate.mjs';

const SLOTS = ['top-left', 'left', 'bottom-left', 'bottom-right', 'right', 'top-right', 'overlay'];
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
const str = (x) => (typeof x === 'string' ? x : typeof x === 'number' ? String(x) : '');
const copy = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

export const FRAME_SLOTS = SLOTS;

/** child wins for id/name/description/emoji/accent/host/license.data; strings merge; credit.add concatenates; gift rails merge key by key;
 *  `without` drops kinds; each slot is a full list (replace) or ops {remove, replace, set, prepend, append} in that order. */
export function mergeFrame(parent, child) {
  if (!isObj(child)) return copy(parent);
  const base = isObj(parent) ? parent : { slots: {} };
  const out = copy(base);
  delete out.extends;
  for (const k of ['id', 'name', 'description', 'emoji', 'accent', 'host']) if (has(child, k) && child[k] != null) out[k] = child[k];
  if (isObj(child.strings)) { out.strings = isObj(out.strings) ? out.strings : {}; for (const k of Object.keys(child.strings)) out.strings[k] = child.strings[k]; }
  if (isObj(child.credit) && Array.isArray(child.credit.add)) {
    out.credit = isObj(out.credit) ? out.credit : {};
    out.credit.add = (Array.isArray(out.credit.add) ? out.credit.add : []).slice();
    for (const x of child.credit.add) if (!out.credit.add.includes(x)) out.credit.add.push(x);
  }
  if (isObj(child.license) && child.license.data) { out.license = isObj(out.license) ? out.license : {}; out.license.data = child.license.data; }
  if (isObj(child.gift)) { out.gift = isObj(out.gift) ? copy(out.gift) : {}; for (const k of Object.keys(child.gift)) out.gift[k] = child.gift[k]; }
  out.slots = isObj(out.slots) ? out.slots : {};
  const without = Array.isArray(child.without) ? child.without.map(str) : [];
  const matches = (it, sel) => { sel = str(sel); return sel.startsWith('kind:') ? it.kind === sel.slice(5) : str(it.id) === sel; };
  for (const sl of SLOTS) {
    let list = Array.isArray(out.slots[sl]) ? out.slots[sl] : [];
    if (without.length) list = list.filter((it) => !(isObj(it) && without.includes(str(it.kind))));
    const ops = isObj(child.slots) ? child.slots[sl] : undefined;
    if (Array.isArray(ops)) list = copy(ops);
    else if (isObj(ops)) {
      if (Array.isArray(ops.remove)) list = list.filter((it) => !ops.remove.some((sel) => isObj(it) && matches(it, sel)));
      if (Array.isArray(ops.replace)) for (const ni of ops.replace) {
        if (!isObj(ni)) continue;
        let hit = false;
        list = list.map((it) => { if (isObj(it) && str(it.id) && str(it.id) === str(ni.id)) { hit = true; return copy(ni); } return it; });
        if (!hit) list.push(copy(ni));
      }
      if (isObj(ops.set)) list = list.map((it) => { const patch = isObj(it) && str(it.id) ? ops.set[it.id] : null; if (!isObj(patch)) return it; const c = copy(it); for (const k of Object.keys(patch)) if (k !== 'kind') c[k] = copy(patch[k]); return c; });
      if (Array.isArray(ops.prepend)) list = copy(ops.prepend).concat(list);
      if (Array.isArray(ops.append)) list = list.concat(copy(ops.append));
    }
    out.slots[sl] = list;
  }
  return out;
}

/** Which base dataset does an `extends` value name? We know the two shipped by Open Source Orchestra Frames (by file name). */
export function parentNameOf(extendsValue) {
  const m = /(?:^|\/)(minimal|universe)\.json(?:[?#].*)?$/.exec(String(extendsValue || ''));
  return m ? m[1] : null;
}

export function knownParent(extendsValue) {
  const n = parentNameOf(extendsValue);
  return n ? { name: n, data: FRAMES_PARENTS[n] } : null;
}

/** Validate a per-door frame dataset: itself, then merged onto its parent (exactly the gates of frames' build.mjs --check). */
export function validateDataset(dataset, opts = {}) {
  const errors = [];
  const add = (path, code, message) => errors.push({ path, code, message });
  for (const e of validateSchema(FRAMES_SCHEMA, dataset)) add(e.path, 'frames-schema:' + e.code, e.message);
  if (!isObj(dataset)) return errors;
  if (!str(dataset.extends)) add('/extends', 'no-extends', 'a door frame must extend a base dataset');
  const parent = opts.parent || knownParent(dataset.extends);
  if (!parent) { add('/extends', 'unknown-parent', 'cannot resolve the base dataset offline'); return errors; }
  if (str(dataset.id) && dataset.id === parent.data.id) add('/id', 'id-equals-parent', 'give the door its own id (it equals the base dataset\'s)');
  if (opts.host && dataset.host && dataset.host !== opts.host) add('/host', 'host-mismatch', 'host does not match the site origin');
  const merged = mergeFrame(parent.data, dataset);
  for (const e of validateSchema(FRAMES_SCHEMA, merged)) add('(merged)' + e.path, 'frames-schema-merged:' + e.code, e.message);
  return errors;
}
