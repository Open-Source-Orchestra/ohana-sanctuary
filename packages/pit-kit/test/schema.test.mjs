// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
import test from 'node:test';
import assert from 'node:assert/strict';
import { validate, assertSupported, SchemaError, isDate, isDateTime } from '../src/schema.mjs';
import { SCHEMAS } from '../src/model.mjs';

const ok = (schema, v) => assert.equal(validate(schema, v).ok, true, JSON.stringify(validate(schema, v).errors));
const bad = (schema, v, kw) => { const r = validate(schema, v); assert.equal(r.ok, false, `expected a failure for ${JSON.stringify(v)}`); if (kw) assert.ok(r.errors.some((e) => e.keyword === kw), `expected keyword ${kw}, got ${JSON.stringify(r.errors)}`); };

test('type · enum · const', () => {
  ok({ type: 'string' }, 'x'); bad({ type: 'string' }, 1, 'type');
  ok({ type: ['string', 'null'] }, null); bad({ type: ['string', 'null'] }, 3, 'type');
  ok({ type: 'integer' }, 3); bad({ type: 'integer' }, 3.5, 'type'); ok({ type: 'number' }, 3.5);
  ok({ enum: ['a', 2, null] }, null); bad({ enum: ['a'] }, 'b', 'enum');
  ok({ const: { a: [1] } }, { a: [1] }); bad({ const: { a: [1] } }, { a: [2] }, 'const');
});
test('string keywords: length counts characters, pattern, formats', () => {
  ok({ type: 'string', maxLength: 2 }, 'ʻo'); bad({ type: 'string', maxLength: 1 }, 'ʻo', 'maxLength'); bad({ type: 'string', minLength: 3 }, 'ab', 'minLength');
  ok({ type: 'string', pattern: '^[a-z]+$' }, 'abc'); bad({ type: 'string', pattern: '^[a-z]+$' }, 'ab1', 'pattern');
  ok({ format: 'date' }, '2026-02-28'); bad({ format: 'date' }, '2026-02-30', 'format'); bad({ format: 'date' }, '2026-2-3', 'format');
  ok({ format: 'date-time' }, '2026-11-28T03:00:00.000Z'); bad({ format: 'date-time' }, '2026-11-28 03:00', 'format'); bad({ format: 'date-time' }, '2026-11-31T03:00:00Z', 'format');
  ok({ format: 'uri' }, 'https://example.org/a'); bad({ format: 'uri' }, 'javascript:alert(1)', 'format'); bad({ format: 'uri' }, 'file:///etc/passwd', 'format');
  assert.equal(isDate('2026-11-28'), true); assert.equal(isDateTime('2026-11-28T25:00:00Z'), false);
});
test('numbers and arrays', () => {
  ok({ minimum: 0, maximum: 5 }, 5); bad({ minimum: 0 }, -1, 'minimum'); bad({ maximum: 5 }, 6, 'maximum'); bad({ exclusiveMinimum: 0 }, 0, 'exclusiveMinimum');
  ok({ type: 'array', items: { type: 'integer' }, minItems: 1, maxItems: 2, uniqueItems: true }, [1, 2]);
  bad({ type: 'array', minItems: 1 }, [], 'minItems'); bad({ type: 'array', maxItems: 1 }, [1, 2], 'maxItems'); bad({ type: 'array', uniqueItems: true }, [1, 1], 'uniqueItems'); bad({ type: 'array', items: { type: 'integer' } }, [1, 'x'], 'type');
});
test('objects: required, additionalProperties, patternProperties, dependentRequired, min/maxProperties', () => {
  const s = { type: 'object', required: ['a'], properties: { a: { type: 'integer' } }, additionalProperties: false };
  ok(s, { a: 1 }); bad(s, {}, 'required'); bad(s, { a: 1, b: 2 }, 'additionalProperties'); bad(s, { a: 'x' }, 'type');
  ok({ additionalProperties: { type: 'integer' } }, { x: 1 }); bad({ additionalProperties: { type: 'integer' } }, { x: 'y' }, 'type');
  ok({ patternProperties: { '^x-': { type: 'string' } } }, { 'x-a': 'v', other: 1 }); bad({ patternProperties: { '^x-': { type: 'string' } } }, { 'x-a': 1 }, 'type');
  bad({ dependentRequired: { a: ['b'] } }, { a: 1 }, 'dependentRequired'); ok({ dependentRequired: { a: ['b'] } }, { b: 1 });
  bad({ minProperties: 1 }, {}, 'minProperties'); bad({ maxProperties: 0 }, { a: 1 }, 'maxProperties');
});
test('allOf · anyOf · oneOf · not · if/then/else · $ref', () => {
  ok({ allOf: [{ type: 'string' }, { minLength: 2 }] }, 'ab'); bad({ allOf: [{ type: 'string' }, { minLength: 2 }] }, 'a');
  ok({ anyOf: [{ type: 'string' }, { type: 'integer' }] }, 3); bad({ anyOf: [{ type: 'string' }, { type: 'integer' }] }, true, 'anyOf');
  bad({ oneOf: [{ type: 'integer' }, { minimum: 0 }] }, 3, 'oneOf'); ok({ oneOf: [{ type: 'integer' }, { type: 'string' }] }, 3);
  bad({ not: { type: 'string' } }, 'x', 'not'); ok({ not: { type: 'string' } }, 1);
  const s = { if: { properties: { k: { const: 1 } }, required: ['k'] }, then: { required: ['z'] }, else: { required: ['y'] } };
  ok(s, { k: 1, z: 1 }); bad(s, { k: 1 }, 'required'); ok(s, { y: 1 }); bad(s, {}, 'required');
  const r = { $defs: { id: { type: 'string', pattern: '^[a-z]+$' } }, type: 'object', properties: { a: { $ref: '#/$defs/id' } } };
  ok(r, { a: 'abc' }); bad(r, { a: 'ABC' }, 'pattern');
});
test('FAIL CLOSED: an unsupported schema keyword is an error, never a silent pass', () => {
  assert.throws(() => validate({ type: 'string', contentEncoding: 'base64' }, 'x'), SchemaError);
  assert.throws(() => validate({ properties: { a: { unevaluatedProperties: false } } }, { a: {} }), SchemaError);
  assert.throws(() => assertSupported({ properties: { a: { prefixItems: [] } } }), SchemaError);
  assert.throws(() => validate({ format: 'hostname' }, 'x'), SchemaError);
  assert.throws(() => validate({ $ref: 'https://example.org/schema.json' }, 1), SchemaError);
  assert.throws(() => validate({ $ref: '#/$defs/missing' }, 1), SchemaError);
});
test('every shipped schema uses only keywords the validator understands', () => {
  for (const [name, schema] of Object.entries(SCHEMAS)) assert.doesNotThrow(() => assertSupported(schema, name), name);
});
test('the pointer pattern accepts own paths and https, and refuses every other shape', () => {
  const p = SCHEMAS.catalog.$defs.pointer;
  for (const good of ['media/x.wav', 'theater/media/a-b.mp3', 'https://cdn.example.org/a.mp3', 'http://127.0.0.1:18420/x', 'http://localhost/x']) ok(p, good);
  for (const evil of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', '../secret', 'a/../../b', '/etc/passwd', '//evil.example/x', 'blob:https://x/y', 'ftp://x/y', 'http://evil.example/x', 'a b', 'a\\b', 'mailto:a@b.c', '']) bad(p, evil);
});
