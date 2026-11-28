// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// A zero-dependency validator for the JSON Schema (2020-12) *subset* that pit-kit's schemas use.
// Fail closed twice: unknown instance data that a schema forbids is an error, and an unknown schema KEYWORD is an
// error too (so a schema can never silently pass something because the validator did not understand it).
// The schema files stay ordinary JSON Schema — any full validator (ajv, …) can read them as well.

export class SchemaError extends Error {
  constructor(message) { super(message); this.name = 'SchemaError'; }
}

const ANNOTATIONS = new Set(['$schema', '$id', '$comment', 'title', 'description', 'examples', 'default', '$defs', 'definitions', 'deprecated', 'readOnly', 'writeOnly']);
const KEYWORDS = new Set([
  '$ref', 'type', 'enum', 'const',
  'minLength', 'maxLength', 'pattern', 'format',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
  'properties', 'required', 'additionalProperties', 'minProperties', 'maxProperties', 'patternProperties', 'dependentRequired',
  'items', 'minItems', 'maxItems', 'uniqueItems',
  'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else'
]);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const typeMatches = (t, v) => {
  const k = typeOf(v);
  if (t === 'number') return k === 'number' || k === 'integer';
  return k === t;
};
const jsonEq = (a, b) => {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => jsonEq(x, b[i]));
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && jsonEq(a[k], b[k]));
};

export function isDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); if (!m) return false;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}
export function isDateTime(s) {
  const m = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(\.\d{1,9})?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(s);
  return !!m && isDate(m[1]);
}
const FORMATS = {
  date: isDate,
  'date-time': isDateTime,
  uri: (s) => { try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; } }
};

function resolveRef(root, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) throw new SchemaError(`only local "#/…" $ref is supported: ${ref}`);
  let cur = root;
  for (const raw of ref.slice(2).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!isObj(cur) && !Array.isArray(cur)) throw new SchemaError(`unresolvable $ref: ${ref}`);
    if (!Object.prototype.hasOwnProperty.call(cur, key)) throw new SchemaError(`unresolvable $ref: ${ref}`);
    cur = cur[key];
  }
  return cur;
}

/** Check a schema object only uses supported keywords (throws SchemaError). Walks sub-schemas. */
export function assertSupported(schema, where = '#') {
  if (schema === true || schema === false) return;
  if (!isObj(schema)) throw new SchemaError(`${where}: a schema must be an object or boolean`);
  for (const k of Object.keys(schema)) {
    if (ANNOTATIONS.has(k)) continue;
    if (!KEYWORDS.has(k)) throw new SchemaError(`${where}: unsupported schema keyword "${k}"`);
  }
  const sub = (s, w) => assertSupported(s, w);
  for (const k of ['allOf', 'anyOf', 'oneOf']) if (schema[k]) schema[k].forEach((s, i) => sub(s, `${where}/${k}/${i}`));
  for (const k of ['not', 'if', 'then', 'else', 'items']) if (schema[k] !== undefined && typeof schema[k] === 'object') sub(schema[k], `${where}/${k}`);
  if (isObj(schema.additionalProperties)) sub(schema.additionalProperties, `${where}/additionalProperties`);
  if (schema.properties) for (const [k, s] of Object.entries(schema.properties)) sub(s, `${where}/properties/${k}`);
  if (schema.patternProperties) for (const [k, s] of Object.entries(schema.patternProperties)) sub(s, `${where}/patternProperties/${k}`);
  for (const dk of ['$defs', 'definitions']) if (schema[dk]) for (const [k, s] of Object.entries(schema[dk])) sub(s, `${where}/${dk}/${k}`);
}

const patternCache = new Map();
const rx = (p) => { let r = patternCache.get(p); if (!r) { r = new RegExp(p, 'u'); patternCache.set(p, r); } return r; };

function check(schema, value, path, root, errors, depth) {
  if (depth > 64) throw new SchemaError('schema nesting too deep');
  if (schema === true) return;
  if (schema === false) { errors.push({ path, keyword: 'false', message: 'not allowed here' }); return; }
  if (!isObj(schema)) throw new SchemaError(`${path || '/'}: a schema must be an object or boolean`);
  for (const k of Object.keys(schema)) if (!ANNOTATIONS.has(k) && !KEYWORDS.has(k)) throw new SchemaError(`unsupported schema keyword "${k}"`);
  if (schema.$ref !== undefined) { check(resolveRef(root, schema.$ref), value, path, root, errors, depth + 1); }
  const add = (keyword, message) => errors.push({ path: path || '/', keyword, message });

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => typeMatches(t, value))) { add('type', `must be ${types.join(' or ')} (got ${typeOf(value)})`); return; }
  }
  if (schema.enum !== undefined && !schema.enum.some((e) => jsonEq(e, value))) add('enum', `must be one of ${JSON.stringify(schema.enum)}`);
  if (schema.const !== undefined && !jsonEq(schema.const, value)) add('const', `must equal ${JSON.stringify(schema.const)}`);

  if (typeof value === 'string') {
    // length counts Unicode code points, like JSON Schema
    const len = [...value].length;
    if (schema.minLength !== undefined && len < schema.minLength) add('minLength', `must have at least ${schema.minLength} characters`);
    if (schema.maxLength !== undefined && len > schema.maxLength) add('maxLength', `must have at most ${schema.maxLength} characters`);
    if (schema.pattern !== undefined && !rx(schema.pattern).test(value)) add('pattern', `does not match the required pattern`);
    if (schema.format !== undefined) {
      const f = FORMATS[schema.format];
      if (!f) throw new SchemaError(`unsupported format "${schema.format}"`);
      if (!f(value)) add('format', `must be a valid ${schema.format}`);
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) add('minimum', `must be ≥ ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) add('maximum', `must be ≤ ${schema.maximum}`);
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) add('exclusiveMinimum', `must be > ${schema.exclusiveMinimum}`);
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) add('exclusiveMaximum', `must be < ${schema.exclusiveMaximum}`);
    if (!Number.isFinite(value)) add('type', 'must be a finite number');
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) add('minItems', `must have at least ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) add('maxItems', `must have at most ${schema.maxItems} items`);
    if (schema.uniqueItems) { for (let i = 0; i < value.length; i++) for (let j = i + 1; j < value.length; j++) if (jsonEq(value[i], value[j])) { add('uniqueItems', `items ${i} and ${j} are equal`); i = value.length; break; } }
    if (schema.items !== undefined) value.forEach((v, i) => check(schema.items, v, `${path}/${i}`, root, errors, depth + 1));
  }
  if (isObj(value)) {
    const keys = Object.keys(value);
    if (schema.minProperties !== undefined && keys.length < schema.minProperties) add('minProperties', `must have at least ${schema.minProperties} properties`);
    if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) add('maxProperties', `must have at most ${schema.maxProperties} properties`);
    for (const r of schema.required || []) if (!Object.prototype.hasOwnProperty.call(value, r)) add('required', `missing required property "${r}"`);
    if (schema.dependentRequired) for (const [k, deps] of Object.entries(schema.dependentRequired)) if (Object.prototype.hasOwnProperty.call(value, k)) for (const d of deps) if (!Object.prototype.hasOwnProperty.call(value, d)) add('dependentRequired', `"${k}" requires "${d}"`);
    const props = schema.properties || {};
    const pats = schema.patternProperties ? Object.entries(schema.patternProperties).map(([p, s]) => [rx(p), s]) : [];
    for (const k of keys) {
      let matched = false;
      if (Object.prototype.hasOwnProperty.call(props, k)) { matched = true; check(props[k], value[k], `${path}/${k}`, root, errors, depth + 1); }
      for (const [re, s] of pats) if (re.test(k)) { matched = true; check(s, value[k], `${path}/${k}`, root, errors, depth + 1); }
      if (!matched && schema.additionalProperties !== undefined) {
        if (schema.additionalProperties === false) errors.push({ path: `${path}/${k}`, keyword: 'additionalProperties', message: `unknown property "${k}"` });
        else if (schema.additionalProperties !== true) check(schema.additionalProperties, value[k], `${path}/${k}`, root, errors, depth + 1);
      }
    }
  }
  if (schema.allOf) schema.allOf.forEach((s) => check(s, value, path, root, errors, depth + 1));
  if (schema.anyOf) { if (!schema.anyOf.some((s) => sub(s, value, path, root, depth) === 0)) add('anyOf', 'does not match any allowed shape'); }
  if (schema.oneOf) { const n = schema.oneOf.filter((s) => sub(s, value, path, root, depth) === 0).length; if (n !== 1) add('oneOf', n === 0 ? 'does not match any allowed shape' : 'matches more than one allowed shape'); }
  if (schema.not !== undefined && sub(schema.not, value, path, root, depth) === 0) add('not', 'must not match this shape');
  if (schema.if !== undefined) {
    const ok = sub(schema.if, value, path, root, depth) === 0;
    if (ok && schema.then !== undefined) check(schema.then, value, path, root, errors, depth + 1);
    if (!ok && schema.else !== undefined) check(schema.else, value, path, root, errors, depth + 1);
  }
}
function sub(schema, value, path, root, depth) { const e = []; check(schema, value, path, root, e, depth + 1); return e.length; }

/** validate(schema, value) → { ok, errors:[{path, keyword, message}] } — throws SchemaError for an unsupported schema. */
export function validate(schema, value) {
  const errors = [];
  check(schema, value, '', schema, errors, 0);
  return { ok: errors.length === 0, errors };
}
export function formatErrors(errors, max = 12) {
  const lines = errors.slice(0, max).map((e) => `${e.path || '/'} — ${e.message}`);
  if (errors.length > max) lines.push(`… and ${errors.length - max} more`);
  return lines.join('\n');
}
