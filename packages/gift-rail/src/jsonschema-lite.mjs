// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A deliberately small JSON-Schema (2020-12 subset) validator, so the registry's registry/schema.json is the REAL contract
// and the kit still has zero dependencies. Supported: type, enum, const, pattern, minLength, maxLength, minimum, maximum,
// items, minItems, maxItems, uniqueItems, properties, required, additionalProperties (bool|schema), oneOf, anyOf, allOf,
// if/then/else, $ref (#/$defs/…). Unknown keywords are IGNORED only if they are annotations (title, description, $comment,
// $schema, $id, $defs, examples, default); any other unknown keyword throws, so a typo in the schema cannot silently weaken it.
const ANNOTATIONS = new Set(['title', 'description', '$comment', '$schema', '$id', '$defs', 'examples', 'default', 'deprecated', 'format']);
const KNOWN = new Set(['type', 'enum', 'const', 'pattern', 'minLength', 'maxLength', 'minimum', 'maximum', 'items', 'minItems', 'maxItems', 'uniqueItems', 'properties', 'required', 'additionalProperties', 'oneOf', 'anyOf', 'allOf', 'if', 'then', 'else', '$ref', 'not']);

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const isType = (v, t) => (t === 'number' ? typeof v === 'number' && Number.isFinite(v) : t === 'integer' ? Number.isInteger(v) : typeOf(v) === t);

function resolveRef(root, ref) {
  if (!ref.startsWith('#/')) throw new Error('schema: only local $ref (#/…) supported: ' + ref);
  let node = root;
  for (const seg of ref.slice(2).split('/')) { node = node && node[seg.replace(/~1/g, '/').replace(/~0/g, '~')]; }
  if (!node) throw new Error('schema: unresolved $ref ' + ref);
  return node;
}

/** @returns {{path:string, message:string}[]} empty when valid */
export function validate(schema, value, root = schema, path = '$') {
  const errs = [];
  const err = (message, p = path) => errs.push({ path: p, message });
  for (const k of Object.keys(schema)) if (!KNOWN.has(k) && !ANNOTATIONS.has(k)) throw new Error('schema: unsupported keyword ' + k);
  if (schema.$ref) return validate(resolveRef(root, schema.$ref), value, root, path);
  if (schema.type !== undefined) {
    const ts = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!ts.some((t) => isType(value, t))) { err(`expected ${ts.join('|')}, got ${typeOf(value)}`); return errs; }
  }
  if (schema.enum && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) err(`must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`);
  if (schema.const !== undefined && JSON.stringify(schema.const) !== JSON.stringify(value)) err(`must equal ${JSON.stringify(schema.const)}`);
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) err(`does not match ${schema.pattern}`);
    if (schema.minLength !== undefined && value.length < schema.minLength) err(`shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) err(`longer than ${schema.maxLength}`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) err(`below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) err(`above ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) err(`fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) err(`more than ${schema.maxItems} items`);
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) err('items must be unique');
    if (schema.items) value.forEach((v, i) => errs.push(...validate(schema.items, v, root, `${path}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const r of schema.required || []) if (!(r in value)) err(`missing required property "${r}"`, `${path}.${r}`);
    const props = schema.properties || {};
    for (const [k, v] of Object.entries(value)) {
      if (props[k]) errs.push(...validate(props[k], v, root, `${path}.${k}`));
      else if (schema.additionalProperties === false) err(`unexpected property "${k}"`, `${path}.${k}`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') errs.push(...validate(schema.additionalProperties, v, root, `${path}.${k}`));
    }
  }
  if (schema.allOf) for (const s of schema.allOf) errs.push(...validate(s, value, root, path));
  if (schema.anyOf && !schema.anyOf.some((s) => validate(s, value, root, path).length === 0)) err('matches none of anyOf');
  if (schema.oneOf) { const n = schema.oneOf.filter((s) => validate(s, value, root, path).length === 0).length; if (n !== 1) err(`must match exactly one of oneOf (matched ${n})`); }
  if (schema.not && validate(schema.not, value, root, path).length === 0) err('must not match the "not" schema');
  if (schema.if) {
    const ok = validate(schema.if, value, root, path).length === 0;
    if (ok && schema.then) errs.push(...validate(schema.then, value, root, path));
    if (!ok && schema.else) errs.push(...validate(schema.else, value, root, path));
  }
  return errs;
}
