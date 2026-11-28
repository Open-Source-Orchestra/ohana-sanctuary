// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Declarative skills (`skills/<name>/skill.json`, spec "ohana-skill/0.1"): templates, transformations and lookup tables
// INTERPRETED by the brain. A restored skill file is data — nothing in it is ever evaluated, imported or spawned.
// Unknown kinds, ops, fields or variables make the whole skill invalid (fail closed).
import { isPlainObject } from './util.mjs';

export const SKILL_SPEC = 'ohana-skill/0.1';
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const IDENT_RE = /^[a-z_][a-z0-9_]{0,31}$/;
const BUILTIN_VARS = ['door', 'face', 'agent'];
const OUT_MAX = 1200;
const STR = (v, max) => typeof v === 'string' && v.length <= max;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const OPS = {
  trim: { keys: [], run: (s) => s.trim() },
  uppercase: { keys: [], run: (s) => s.toUpperCase() },
  lowercase: { keys: [], run: (s) => s.toLowerCase() },
  titlecase: { keys: [], run: (s) => s.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_m, a, b) => a + b.toUpperCase()) },
  reverse: { keys: [], run: (s) => Array.from(s).reverse().join('') },
  count_words: { keys: [], run: (s) => String((s.match(/[\p{L}\p{N}]+/gu) ?? []).length) },
  slug: { keys: [], run: (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') },
  truncate: { keys: ['length'], check: (o) => Number.isInteger(o.length) && o.length >= 1 && o.length <= 500, run: (s, o) => Array.from(s).slice(0, o.length).join('') },
  prefix: { keys: ['value'], check: (o) => STR(o.value, 80), run: (s, o) => o.value + s },
  suffix: { keys: ['value'], check: (o) => STR(o.value, 80), run: (s, o) => s + o.value },
  replace: { keys: ['from', 'to'], check: (o) => STR(o.from, 80) && o.from.length > 0 && STR(o.to, 80), run: (s, o) => s.split(o.from).join(o.to) },
};

/** Collect `{{var}}` names; null if the template has any other brace usage we do not understand. */
function templateVars(t) {
  const names = [];
  const stripped = t.replace(/\{\{\s*([a-z_][a-z0-9_]{0,31})\s*\}\}/g, (_m, n) => { names.push(n); return ''; });
  return stripped.includes('{{') || stripped.includes('}}') ? null : names;
}

/** @returns {{ok:true, kind:string}|{ok:false, reason:string}} */
export function validateSkill(spec, dirName) {
  const no = (reason) => ({ ok: false, reason });
  if (!isPlainObject(spec)) return no('not an object');
  if (spec.spec !== SKILL_SPEC) return no('unknown spec');
  if (!STR(spec.name, 40) || !NAME_RE.test(spec.name) || (dirName && spec.name !== dirName)) return no('bad name');
  if (spec.description !== undefined && !STR(spec.description, 300)) return no('bad description');
  const inputs = spec.inputs ?? [];
  if (!Array.isArray(inputs) || inputs.length > 8 || inputs.some((i) => typeof i !== 'string' || !IDENT_RE.test(i) || FORBIDDEN_KEYS.has(i))) return no('bad inputs');
  const allowedTop = ['spec', 'name', 'description', 'kind', 'inputs', 'defaults', 'template', 'pipeline', 'table', 'fallback'];
  if (Object.keys(spec).some((k) => !allowedTop.includes(k))) return no('unknown field');
  if (spec.defaults !== undefined) {
    if (!isPlainObject(spec.defaults)) return no('bad defaults');
    for (const [k, v] of Object.entries(spec.defaults)) if (!inputs.includes(k) || !STR(v, 120) || FORBIDDEN_KEYS.has(k)) return no('bad defaults');
  }
  if (spec.kind === 'template') {
    if (!STR(spec.template, 1000)) return no('bad template');
    const vars = templateVars(spec.template);
    if (!vars) return no('unsupported template syntax');
    if (vars.some((v) => !inputs.includes(v) && !BUILTIN_VARS.includes(v))) return no('template uses an undeclared variable');
    return { ok: true, kind: 'template' };
  }
  if (spec.kind === 'transform') {
    if (!Array.isArray(spec.pipeline) || spec.pipeline.length === 0 || spec.pipeline.length > 12) return no('bad pipeline');
    for (const step of spec.pipeline) {
      if (!isPlainObject(step) || typeof step.op !== 'string' || !Object.prototype.hasOwnProperty.call(OPS, step.op)) return no('unknown op');
      const def = OPS[step.op];
      if (Object.keys(step).some((k) => k !== 'op' && !def.keys.includes(k))) return no('unknown op field');
      if (def.check && !def.check(step)) return no(`bad arguments for ${step.op}`);
    }
    return { ok: true, kind: 'transform' };
  }
  if (spec.kind === 'lookup') {
    if (!isPlainObject(spec.table)) return no('bad table');
    const keys = Object.keys(spec.table);
    if (keys.length === 0 || keys.length > 100) return no('bad table size');
    for (const k of keys) if (!/^[a-z0-9][a-z0-9 _-]{0,39}$/.test(k) || FORBIDDEN_KEYS.has(k) || !STR(spec.table[k], 400)) return no('bad table entry');
    if (spec.fallback !== undefined && !STR(spec.fallback, 400)) return no('bad fallback');
    return { ok: true, kind: 'lookup' };
  }
  return no('unknown kind');
}

/** Visitor-supplied values become plain text: letters, digits, spaces and light punctuation only. */
export function cleanParam(v, max = 60) {
  return String(v ?? '').normalize('NFC').replace(/[^\p{L}\p{N}\p{M} .,'’!?_-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Parse `key=value key2="two words" free text` into a null-prototype map (only declared inputs are kept). */
export function parseArgs(argText, inputs) {
  const params = Object.create(null);
  let rest = String(argText ?? '');
  rest = rest.replace(/([a-z_][a-z0-9_]{0,31})=(?:"([^"]{0,120})"|(\S{0,120}))/g, (_m, k, q, bare) => {
    if (inputs.includes(k) && !FORBIDDEN_KEYS.has(k)) params[k] = cleanParam(q ?? bare);
    return ' ';
  });
  const free = cleanParam(rest, 120);
  return { params, free };
}

/**
 * Run a validated skill. `argText` is the visitor's argument string (untrusted); `vars` carries door/face/agent.
 * @returns {{ok:true,text:string}|{ok:false,reason:string}}
 */
export function runSkill(spec, argText, vars = {}) {
  const v = validateSkill(spec);
  if (!v.ok) return { ok: false, reason: v.reason };
  const inputs = spec.inputs ?? [];
  const { params, free } = parseArgs(argText, inputs);
  let out;
  if (spec.kind === 'template') {
    if (free && inputs.length && params[inputs[0]] === undefined) params[inputs[0]] = free;
    const scope = Object.create(null);
    for (const k of inputs) scope[k] = params[k] !== undefined && params[k] !== '' ? params[k] : cleanParam(spec.defaults?.[k] ?? '');
    for (const k of BUILTIN_VARS) scope[k] = cleanParam(vars[k] ?? '', 120);
    out = spec.template.replace(/\{\{\s*([a-z_][a-z0-9_]{0,31})\s*\}\}/g, (_m, n) => scope[n] ?? '');
  } else if (spec.kind === 'transform') {
    out = cleanParam(free || params[inputs[0]] || '', 120);
    for (const step of spec.pipeline) out = OPS[step.op].run(out, step);
  } else {
    const key = cleanParam(free || params[inputs[0]] || '', 40).toLowerCase();
    out = Object.prototype.hasOwnProperty.call(spec.table, key) ? spec.table[key] : (spec.fallback ?? 'I do not have an entry for that.');
  }
  out = String(out).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/g, '').slice(0, OUT_MAX);
  return { ok: true, text: out };
}
