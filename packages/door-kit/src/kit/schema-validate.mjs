// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A small, zero-dependency JSON Schema validator — the subset our two schemas use (ohana-door/0.1 and osoframes/0.1):
// $ref (JSON pointers, #/$defs/…, #/properties/…) · type · enum · const · pattern · min/maxLength · minimum/maximum ·
// min/maxItems · uniqueItems · items · required · properties · additionalProperties (false | schema) · allOf/anyOf/oneOf/not ·
// if/then/else. Unknown keywords are ignored (like most validators); `format` is NOT enforced (we validate shapes ourselves).
// PURE: no node:, no fs, no process.

const RE_CACHE = new Map();
function re(p) {
  let r = RE_CACHE.get(p);
  if (!r) { r = new RegExp(p, 'u'); RE_CACHE.set(p, r); }
  return r;
}

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}
function isType(v, t) {
  switch (t) {
    case 'integer': return typeof v === 'number' && Number.isInteger(v);
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'null': return v === null;
    case 'array': return Array.isArray(v);
    case 'object': return v !== null && typeof v === 'object' && !Array.isArray(v);
    default: return typeof v === t;
  }
}
function deepEq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

function resolveRef(root, ref) {
  if (ref === '#') return root;
  if (!ref.startsWith('#/')) return undefined;
  let cur = root;
  for (const raw of ref.slice(2).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (cur === null || typeof cur !== 'object' || !(key in cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

const esc = (k) => String(k).replace(/~/g, '~0').replace(/\//g, '~1');

/**
 * Validate `value` against `schema`. Returns an array of { path, code, message } (empty = valid).
 * `path` is a JSON pointer into the value ('' = the root, '/site/origin' …). Messages never contain the offending string value
 * for patterns (so a mistyped secret is never echoed back).
 */
export function validateSchema(schema, value, opts = {}) {
  const root = opts.root || schema;
  const max = opts.maxErrors || 200;
  const errors = [];
  function add(path, code, message) { if (errors.length < max) errors.push({ path, code, message }); }
  const say = (sch, generic) => (sch && typeof sch['x-message'] === 'string' ? sch['x-message'] : generic);

  function walk(sch, v, path, depth) {
    if (errors.length >= max) return;
    if (depth > 64 || sch === true || sch === undefined || sch === null) return;
    if (sch === false) { add(path, 'false-schema', 'not allowed here'); return; }
    if (typeof sch !== 'object') return;
    if (sch.$ref) {
      const target = resolveRef(root, sch.$ref);
      if (target === undefined) { add(path, 'bad-ref', 'unresolvable $ref ' + sch.$ref); return; }
      walk(target, v, path, depth + 1);
      // keywords next to $ref (draft 2020-12) still apply; ignore description/title only
    }
    if (sch.type !== undefined) {
      const types = Array.isArray(sch.type) ? sch.type : [sch.type];
      if (!types.some((t) => isType(v, t))) { add(path, 'type', say(sch, 'expected ' + types.join(' or ') + ', got ' + typeOf(v))); return; }
    }
    if ('const' in sch && !deepEq(v, sch.const)) add(path, 'const', say(sch, 'must be ' + JSON.stringify(sch.const)));
    if (sch.enum && !sch.enum.some((e) => deepEq(e, v))) add(path, 'enum', say(sch, 'must be one of ' + sch.enum.map((e) => JSON.stringify(e)).join(', ')));
    const t = typeOf(v);
    if (t === 'string') {
      if (sch.minLength !== undefined && [...v].length < sch.minLength) add(path, 'minLength', say(sch, 'shorter than ' + sch.minLength));
      if (sch.maxLength !== undefined && [...v].length > sch.maxLength) add(path, 'maxLength', say(sch, 'longer than ' + sch.maxLength));
      if (sch.pattern !== undefined && !re(sch.pattern).test(v)) add(path, 'pattern', say(sch, 'has the wrong shape'));
    }
    if (t === 'number') {
      if (sch.minimum !== undefined && v < sch.minimum) add(path, 'minimum', say(sch, 'below ' + sch.minimum));
      if (sch.maximum !== undefined && v > sch.maximum) add(path, 'maximum', say(sch, 'above ' + sch.maximum));
      if (sch.exclusiveMinimum !== undefined && v <= sch.exclusiveMinimum) add(path, 'exclusiveMinimum', 'must be above ' + sch.exclusiveMinimum);
    }
    if (t === 'array') {
      if (sch.minItems !== undefined && v.length < sch.minItems) add(path, 'minItems', 'fewer than ' + sch.minItems + ' items');
      if (sch.maxItems !== undefined && v.length > sch.maxItems) add(path, 'maxItems', 'more than ' + sch.maxItems + ' items');
      if (sch.uniqueItems) {
        const seen = new Set();
        for (const x of v) { const k = JSON.stringify(x); if (seen.has(k)) { add(path, 'uniqueItems', 'items must be unique'); break; } seen.add(k); }
      }
      if (sch.items) v.forEach((x, i) => walk(sch.items, x, path + '/' + i, depth + 1));
    }
    if (t === 'object') {
      for (const k of sch.required || []) if (!(k in v)) add(path + '/' + esc(k), 'required', 'is required');
      const props = sch.properties || {};
      for (const k of Object.keys(v)) {
        if (k in props) walk(props[k], v[k], path + '/' + esc(k), depth + 1);
        else if (sch.patternProperties && Object.keys(sch.patternProperties).some((p) => re(p).test(k))) {
          for (const p of Object.keys(sch.patternProperties)) if (re(p).test(k)) walk(sch.patternProperties[p], v[k], path + '/' + esc(k), depth + 1);
        } else if (sch.additionalProperties === false) add(path + '/' + esc(k), 'additionalProperties', 'unknown field');
        else if (sch.additionalProperties && typeof sch.additionalProperties === 'object') walk(sch.additionalProperties, v[k], path + '/' + esc(k), depth + 1);
      }
    }
    if (sch.allOf) for (const s of sch.allOf) walk(s, v, path, depth + 1);
    if (sch.anyOf) {
      const ok = sch.anyOf.some((s) => validateSchema(s, v, { root, maxErrors: 1 }).length === 0);
      if (!ok) add(path, 'anyOf', 'matches none of the allowed shapes');
    }
    if (sch.oneOf) {
      const n = sch.oneOf.filter((s) => validateSchema(s, v, { root, maxErrors: 1 }).length === 0).length;
      if (n !== 1) add(path, 'oneOf', 'must match exactly one shape (matched ' + n + ')');
    }
    if (sch.not && validateSchema(sch.not, v, { root, maxErrors: 1 }).length === 0) add(path, 'not', 'matches a forbidden shape');
    if (sch.if) {
      const cond = validateSchema(sch.if, v, { root, maxErrors: 1 }).length === 0;
      if (cond && sch.then) walk(sch.then, v, path, depth + 1);
      if (!cond && sch.else) walk(sch.else, v, path, depth + 1);
    }
  }
  walk(schema, value, opts.path || '', 0);
  return errors;
}
