// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// CONTENT CLASSES — one storage adapter that routes every object to the triangle declared for its CLASS (memory in thirds v0.2, spec/thirds-0.2.md §1.6; Shaka's words of
// 21 Dec 2026, 15:50 BKK: "include all three for video content and all content, public and private"). Two classes by default:
//   memory  text, receipts, knowledge — small (≈ 1 GiB fleet-wide), worth the design's three networks (swarm · filecoin · a third)
//   media   images, audio, video — large (≈ 20 GiB today); Swarm's recurring price dominates there, so an owner MAY declare `media` as filecoin · storj (the same three networks as memory, Swarm
//           optional), with Swarm optional — the verdict rule is identical per class, and a class that declares fewer than three networks never claims
//           CANONICAL_3 (thirds-roles.mjs declaredVerdict: CANONICAL_2_REPAIRING · fewer_than_three_declared — the design's third network is what is missing).
// `classify(path)` names the class of an object from its PATH: by default `capsules/<agent_ref>/<seq>-<id>/media/…` is `media` and everything else is `memory`.
// HONEST: the capsule engine of today writes every chunk under `chunks/<hex>.chunk` whatever its content, so with the default classifier every object of a capsule is
// `memory` until capsule-core/copies name media objects under a `media/` prefix (a capsule-core change, designed and not made here); an owner's own `classify` may route by
// any rule of the path. Every object is already small: capsule-core cuts files into 256 KiB chunks (DEFAULT_CHUNK_SIZE), so a video becomes many chunk objects and no
// driver's size limit (Drive 5 MB · Notion 8 MiB · git 50 MiB · S3/Storj 5 GiB) is ever asked to take a whole file — the copies layer needs no change for media; the only
// object that grows with content is the encrypted manifest (a few KB per thousand files).
// The storage contract (spec/reserve-0.1.md §6) is kept: put/get/has route by class; list/listDetailed/verify/repair/pending/completePending/mirrorsHolding are the UNION
// over the classes (each object carries its `class`); place() is one id over the classes' places; proof() the minimum; no delete (law L5).
import { ReserveError, sha256Hex } from '../util.mjs';
import { assertStorageAdapter, validateStoragePath, validateStoragePrefix } from './path.mjs';
import { VERDICTS } from './thirds-verdict.mjs';

export const CLASSES_SPEC = 'ohana-thirds-classes/0.1';
export const DEFAULT_CLASS = 'memory';
const CLASS_NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** the default classifier: a capsule object under `<capsule base>/media/…` is `media`; everything else is `memory` */
export function defaultClassify(path) {
  return /^capsules\/[^/]+\/[^/]+\/media\//.test(path) ? 'media' : DEFAULT_CLASS;
}

/**
 * createClassedStorage({ classes: { memory: adapter, media?: adapter, … }, classify = defaultClassify, name = 'classes' })
 *   classes   one storage adapter per content class (a thirds composite with that class's triangle and mirrors, or any adapter); `memory` is required (the default class)
 *   classify  (path) → class name; must name a declared class (else the operation is refused `bad_class` — nothing is written anywhere)
 */
export function createClassedStorage({ classes, classify = defaultClassify, name = 'classes' } = {}) {
  if (!classes || typeof classes !== 'object' || Array.isArray(classes)) throw new ReserveError('bad_adapter', 'classed storage needs { classes: { memory: adapter, media?: adapter, … } }');
  const names = Object.keys(classes);
  if (!names.includes(DEFAULT_CLASS)) throw new ReserveError('bad_adapter', `classed storage needs a "${DEFAULT_CLASS}" class (the default class of every object the classifier does not name otherwise)`);
  const seen = new Set();
  for (const c of names) {
    if (!CLASS_NAME.test(c)) throw new ReserveError('bad_adapter', `class name "${c}" must be lowercase letters, digits and dashes`);
    assertStorageAdapter(classes[c]);
    if (seen.has(classes[c])) throw new ReserveError('bad_adapter', 'one adapter cannot serve two classes (declare the triangle per class)');
    seen.add(classes[c]);
  }
  if (typeof classify !== 'function') throw new ReserveError('bad_adapter', 'classed storage: classify must be a function (path) → class name');
  if (typeof name !== 'string' || name.length === 0) throw new ReserveError('bad_adapter', 'classed storage needs a name');
  const C = names.map((c) => ({ cls: c, adapter: classes[c] }));

  /** the class of a path, or bad_class */
  function classOf(p) {
    let c;
    try { c = classify(p); } catch { throw new ReserveError('bad_class', 'the classifier failed for this path'); }
    if (typeof c !== 'string' || !Object.hasOwn(classes, c)) throw new ReserveError('bad_class', `the classifier named a class that is not declared: ${typeof c === 'string' ? JSON.stringify(c.slice(0, 32)) : typeof c}`);
    return c;
  }
  const route = (p) => classes[classOf(p)];
  const each = async (fn) => { const out = []; for (const x of C) out.push(await fn(x.adapter, x.cls)); return out; };

  const self = {
    name,
    kind: 'classes',
    describe: () => ({ adapter: 'classes', spec: CLASSES_SPEC, classify: classify === defaultClassify ? 'path-prefix: <capsule>/media/ → media, else memory' : 'owner-defined', classes: Object.fromEntries(C.map((x) => [x.cls, x.adapter.describe()])) }),
    /** check() of every class that has one */
    async check() { const r = {}; for (const x of C) r[x.cls] = typeof x.adapter.check === 'function' ? await x.adapter.check() : { ok: true }; return { ok: true, classes: r }; },
    /** one place over the classes' places (two classed adapters over the same class adapters are one place); each class's own place is listed */
    async place() {
      const per = {};
      for (const x of C) { try { const p = typeof x.adapter.place === 'function' ? await x.adapter.place() : null; per[x.cls] = p && typeof p.id === 'string' && p.id ? p.id : `describe:${JSON.stringify(x.adapter.describe())}`; } catch { per[x.cls] = `describe:${JSON.stringify(x.adapter.describe())}`; } }
      return { id: `classes:${C.length}:${sha256Hex(JSON.stringify(per)).slice(0, 16)}`, classes: per };
    },
    async put(path, bytes) {
      const p = validateStoragePath(path);
      const cls = classOf(p);
      const r = await classes[cls].put(p, bytes);
      return r && typeof r === 'object' ? { ...r, class: cls } : { path: p, class: cls };
    },
    async get(path) { const p = validateStoragePath(path); return route(p).get(p); },
    async has(path) { const p = validateStoragePath(path); return route(p).has(p); },
    async list(prefix = '') {
      const pre = validateStoragePrefix(prefix);
      const all = new Set(); let failed = 0; let cls = null;
      for (const x of C) { try { for (const q of await x.adapter.list(pre)) all.add(q); } catch (e) { failed++; cls = e?.code ?? 'list_failed'; } }
      if (failed === C.length) throw new ReserveError('list_failed', `no class could list "${pre}" (${cls})`);
      return [...all].sort();
    },
    uri(path) { const p = validateStoragePath(path); const cls = classOf(p); return `classes:${cls}:${classes[cls].uri(p)}`; },
    /** the minimum runway over the classes that report one */
    async proof(base) {
      const pre = validateStoragePrefix(base);
      const per = {}; let ok = true; let min = null; const not_reported = [];
      for (const x of C) {
        if (typeof x.adapter.proof !== 'function') { not_reported.push(x.cls); continue; }
        let r; try { r = await x.adapter.proof(pre); } catch (e) { r = { ok: false, class: e?.code ?? 'proof_failed' }; }
        per[x.cls] = r; if (r?.ok !== true) ok = false;
        if (Number.isInteger(r?.runway_days)) min = min === null ? r.runway_days : Math.min(min, r.runway_days);
      }
      return { ok, ...(min !== null ? { runway_days: min } : {}), classes: per, not_reported };
    },
    /** the union of the classes' verify(): every object carries its class; the summary adds up; a class without verify() is listed under not_verified */
    async verify(prefix = '') {
      const pre = validateStoragePrefix(prefix);
      const objects = []; const not_verified = []; const per = {};
      const summary = Object.fromEntries([['total', 0], ...VERDICTS.map((v) => [v, 0])]);
      for (const x of C) {
        if (typeof x.adapter.verify !== 'function') { not_verified.push(x.cls); continue; }
        const v = await x.adapter.verify(pre);
        per[x.cls] = v.summary;
        for (const o of v.objects) { objects.push({ ...o, class: x.cls }); summary.total++; if (Object.hasOwn(summary, o.verdict)) summary[o.verdict]++; }
      }
      objects.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      return { prefix: pre, objects, summary, classes: per, not_verified };
    },
    async repair(prefix = '') {
      const pre = validateStoragePrefix(prefix);
      const repaired = []; const refused = []; const not_repaired = [];
      for (const x of C) {
        if (typeof x.adapter.repair !== 'function') { not_repaired.push(x.cls); continue; }
        const r = await x.adapter.repair(pre);
        for (const e of r.repaired) repaired.push({ ...e, class: x.cls });
        for (const e of r.refused) refused.push({ ...e, class: x.cls });
      }
      return { prefix: pre, repaired, refused, summary: { repaired: repaired.length, refused: refused.length }, not_repaired };
    },
    pending: () => C.flatMap((x) => (typeof x.adapter.pending === 'function' ? x.adapter.pending().map((e) => ({ ...e, class: x.cls })) : [])),
    async completePending() {
      const out = { completed: [], still_pending: [], superseded: [] };
      for (const x of C) {
        if (typeof x.adapter.completePending !== 'function') continue;
        const r = await x.adapter.completePending();
        out.completed.push(...r.completed.map((e) => ({ ...e, class: x.cls }))); out.still_pending.push(...r.still_pending.map((e) => ({ ...e, class: x.cls }))); out.superseded.push(...r.superseded);
      }
      return out;
    },
    async mirrorsHolding(prefix = '') {
      const pre = validateStoragePrefix(prefix);
      const out = [];
      for (const x of C) if (typeof x.adapter.mirrorsHolding === 'function') out.push(...(await x.adapter.mirrorsHolding(pre)).map((m) => ({ ...m, class: x.cls })));
      return out;
    },
    // test affordance: the classes in declaration order
    _classes: C.map((x) => ({ cls: x.cls, adapter: x.adapter })),
  };
  return self;
}
