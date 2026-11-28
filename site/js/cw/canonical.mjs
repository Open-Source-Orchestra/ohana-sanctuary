// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · canonical JSON for ohana-capsule/0.1 (spec §1, §13.1): RFC 8785 (JCS) *restricted* —
//   · integers only, |n| <= 2^53 (no floats, no NaN/Infinity, no -0)
//   · every object key is ASCII, keys sorted by UTF-16 code unit (== byte order for ASCII)
//   · no duplicate keys (enforced by parseStrict: a JS object cannot carry duplicates)
//   · UTF-8, no BOM, no insignificant whitespace, well-formed strings only (no lone surrogates)
import { CapsuleError } from './errors.mjs';
import { asU8, utf8, bytesEqual, isWellFormed } from './bytes.mjs';

const MAX_SAFE = 2 ** 53;
export const MAX_DEPTH = 64;
const DEC = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const bad = (message) => new CapsuleError('bad-json', message);

function serString(s) {
  if (!isWellFormed(s)) throw bad('string contains a lone surrogate');
  return JSON.stringify(s); // identical to RFC 8785 §3.2.2.2 for well-formed strings
}

function serInt(n) {
  if (!Number.isInteger(n)) throw bad('only integers are allowed in canonical JSON (no floats)');
  if (Object.is(n, -0)) throw bad('negative zero is not allowed in canonical JSON');
  if (Math.abs(n) > MAX_SAFE) throw bad('integer magnitude exceeds 2^53');
  return String(n);
}

function isPlainObject(v) {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function ser(v, depth) {
  if (depth > MAX_DEPTH) throw bad('nesting too deep');
  if (v === null) return 'null';
  switch (typeof v) {
    case 'boolean': return v ? 'true' : 'false';
    case 'number': return serInt(v);
    case 'bigint':
      if (v > BigInt(MAX_SAFE) || v < -BigInt(MAX_SAFE)) throw bad('integer magnitude exceeds 2^53');
      return v.toString();
    case 'string': return serString(v);
    case 'object': break;
    default: throw bad(`unsupported value type: ${typeof v}`);
  }
  if (Array.isArray(v)) {
    const parts = new Array(v.length);
    for (let i = 0; i < v.length; i++) {
      if (!(i in v) || v[i] === undefined) throw bad('undefined / sparse array entries are not allowed');
      parts[i] = ser(v[i], depth + 1);
    }
    return `[${parts.join(',')}]`;
  }
  if (!isPlainObject(v)) throw bad('only plain objects, arrays and primitives can be canonicalized');
  const keys = Object.keys(v);
  if (Reflect.ownKeys(v).length !== keys.length) throw bad('symbol or non-enumerable keys are not allowed');
  keys.sort(); // UTF-16 code-unit order; keys are ASCII so this is also byte order
  const parts = new Array(keys.length);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    for (let j = 0; j < k.length; j++) if (k.charCodeAt(j) > 0x7f) throw bad('object keys must be ASCII');
    if (v[k] === undefined) throw bad('undefined values are not allowed');
    parts[i] = `${serString(k)}:${ser(v[k], depth + 1)}`;
  }
  return `{${parts.join(',')}}`;
}

/** RFC 8785 restricted canonical JSON → UTF-8 bytes. Throws CapsuleError('bad-json') on anything outside the profile. */
export function canonicalize(value) {
  return utf8(ser(value, 0));
}

// ───────────────────────── strict parser ─────────────────────────

/**
 * Strict JSON parser for the restricted profile. Rejects: BOM, duplicate keys, non-ASCII keys, floats / exponents /
 * out-of-range integers / -0, lone surrogates (raw or escaped), raw control characters in strings, trailing garbage,
 * nesting deeper than MAX_DEPTH. Accepts any RFC 8259 insignificant whitespace (callers that need *canonical* bytes
 * should use `parseCanonical`).
 */
export function parseStrict(input) {
  let s;
  if (typeof input === 'string') {
    s = input;
  } else {
    const b = asU8(input, 'JSON input');
    if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) throw bad('BOM is not allowed');
    try {
      s = DEC.decode(b);
    } catch {
      throw bad('invalid UTF-8');
    }
  }
  if (s.charCodeAt(0) === 0xfeff) throw bad('BOM is not allowed');
  const n = s.length;
  let i = 0;

  const ws = () => {
    while (i < n) {
      const c = s.charCodeAt(i);
      if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) i++;
      else break;
    }
  };

  function parseString() {
    // s[i] === '"'
    i++;
    let out = '';
    let segStart = i;
    for (;;) {
      if (i >= n) throw bad('unterminated string');
      const c = s.charCodeAt(i);
      if (c === 0x22) { out += s.slice(segStart, i); i++; break; }
      if (c < 0x20) throw bad('raw control character in string');
      if (c === 0x5c) {
        out += s.slice(segStart, i);
        i++;
        const e = s[i];
        i++;
        switch (e) {
          case '"': out += '"'; break;
          case '\\': out += '\\'; break;
          case '/': out += '/'; break;
          case 'b': out += '\b'; break;
          case 'f': out += '\f'; break;
          case 'n': out += '\n'; break;
          case 'r': out += '\r'; break;
          case 't': out += '\t'; break;
          case 'u': {
            const hexs = s.slice(i, i + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hexs)) throw bad('bad \\u escape');
            i += 4;
            out += String.fromCharCode(parseInt(hexs, 16));
            break;
          }
          default: throw bad('bad escape in string');
        }
        segStart = i;
        continue;
      }
      i++;
    }
    if (!isWellFormed(out)) throw bad('string contains a lone surrogate');
    return out;
  }

  function parseNumber() {
    const start = i;
    if (s[i] === '-') i++;
    if (s[i] === '0') {
      i++;
      const d = s.charCodeAt(i);
      if (d >= 0x30 && d <= 0x39) throw bad('leading zero in number');
    } else if (s[i] >= '1' && s[i] <= '9') {
      while (s.charCodeAt(i) >= 0x30 && s.charCodeAt(i) <= 0x39) i++;
    } else {
      throw bad('bad number');
    }
    const c = s[i];
    if (c === '.' || c === 'e' || c === 'E') throw bad('only integers are allowed in canonical JSON (no floats)');
    const text = s.slice(start, i);
    if (text.length > 17) throw bad('integer magnitude exceeds 2^53');
    const v = Number(text);
    if (Object.is(v, -0)) throw bad('negative zero is not allowed in canonical JSON');
    // compare exactly: a double would round 2^53+1 down to 2^53 and hide the overflow
    const exact = BigInt(text);
    if (exact > BigInt(MAX_SAFE) || exact < -BigInt(MAX_SAFE)) throw bad('integer magnitude exceeds 2^53');
    return v;
  }

  function parseValue(depth) {
    if (depth > MAX_DEPTH) throw bad('nesting too deep');
    ws();
    if (i >= n) throw bad('unexpected end of JSON');
    const c = s[i];
    if (c === '{') {
      i++;
      const obj = {};
      const seen = new Set();
      ws();
      if (s[i] === '}') { i++; return obj; }
      for (;;) {
        ws();
        if (s[i] !== '"') throw bad('expected object key');
        const key = parseString();
        for (let j = 0; j < key.length; j++) if (key.charCodeAt(j) > 0x7f) throw bad('object keys must be ASCII');
        if (seen.has(key)) throw bad('duplicate object key');
        seen.add(key);
        ws();
        if (s[i] !== ':') throw bad('expected ":"');
        i++;
        const val = parseValue(depth + 1);
        Object.defineProperty(obj, key, { value: val, enumerable: true, writable: true, configurable: true });
        ws();
        if (s[i] === ',') { i++; continue; }
        if (s[i] === '}') { i++; return obj; }
        throw bad('expected "," or "}"');
      }
    }
    if (c === '[') {
      i++;
      const arr = [];
      ws();
      if (s[i] === ']') { i++; return arr; }
      for (;;) {
        arr.push(parseValue(depth + 1));
        ws();
        if (s[i] === ',') { i++; continue; }
        if (s[i] === ']') { i++; return arr; }
        throw bad('expected "," or "]"');
      }
    }
    if (c === '"') return parseString();
    if (c === '-' || (c >= '0' && c <= '9')) return parseNumber();
    if (s.startsWith('true', i)) { i += 4; return true; }
    if (s.startsWith('false', i)) { i += 5; return false; }
    if (s.startsWith('null', i)) { i += 4; return null; }
    throw bad('unexpected character in JSON');
  }

  const v = parseValue(0);
  ws();
  if (i !== n) throw bad('trailing data after JSON value');
  return v;
}

/** parse + re-canonicalize arbitrary JSON text (throws on duplicate keys, floats, non-ASCII keys, …) */
export function canonicalizeJsonText(textOrBytes) {
  return canonicalize(parseStrict(textOrBytes));
}

/**
 * Parse `bytes` strictly AND require that they already are the canonical encoding of what they parse to.
 * (This is how a verifier rejects whitespace, reordered keys, duplicate keys, escapes that differ from JCS, …)
 */
export function parseCanonical(bytes, what = 'JSON') {
  const value = parseStrict(bytes);
  const again = canonicalize(value);
  const raw = typeof bytes === 'string' ? utf8(bytes) : asU8(bytes);
  if (!bytesEqual(again, raw)) throw new CapsuleError('bad-json', `${what} is not in canonical form`);
  return value;
}
