// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// A tiny YAML emitter for JSON-shaped data. PIT V1 asks for `pit.json` and `pit.yaml` carrying the same content;
// JSON is canonical, YAML is "the human door". Strings that are not obviously plain are written as JSON strings,
// which are valid YAML double-quoted scalars — so a YAML parser reads back exactly what the JSON says.

// a plain scalar may not start with a YAML indicator (- ? : , [ ] { } # & * ! | > ' " % @ `), so the opening character is deliberately narrow
const PLAIN = /^[A-Za-z0-9_/][A-Za-z0-9 _./@#~+()-]*$/;
const RESERVED = /^(?:true|false|null|yes|no|on|off|y|n|~)$/i;
const NUMBERISH = /^[-+]?(?:\d[\d_]*\.?\d*(?:e[-+]?\d+)?|\.\d+|0x[0-9a-f]+|0o[0-7]+|\.inf|\.nan)$/i;
const DATEISH = /^\d{4}-\d{2}-\d{2}(?:[Tt ].*)?$/;

function scalar(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new TypeError('cannot emit a non-finite number'); return String(v); }
  if (typeof v === 'string') {
    if (v !== '' && v === v.trim() && PLAIN.test(v) && !RESERVED.test(v) && !NUMBERISH.test(v) && !DATEISH.test(v) && !/(?:: | #)/.test(v) && !/[: ]$/.test(v)) return v;
    return JSON.stringify(v).replace(/[\u2028\u2029\u0085]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  }
  throw new TypeError(`cannot emit ${typeof v}`);
}
const key = (k) => scalar(String(k));
const isPlainObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function emit(v, indent, lines, inlineFirst) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(v)) {
    if (v.length === 0) { lines.push(`${inlineFirst ?? pad}[]`); return; }
    v.forEach((item, i) => {
      const lead = i === 0 && inlineFirst !== undefined ? inlineFirst : pad;
      if (Array.isArray(item) && item.length) { lines.push(`${lead}-`); emit(item, indent + 2, lines); }
      else if (isPlainObj(item) && Object.keys(item).length) { emitObj(item, indent + 2, lines, `${lead}- `); }
      else lines.push(`${lead}- ${Array.isArray(item) ? '[]' : isPlainObj(item) ? '{}' : scalar(item)}`);
    });
    return;
  }
  if (isPlainObj(v)) { if (Object.keys(v).length === 0) { lines.push(`${inlineFirst ?? pad}{}`); return; } emitObj(v, indent, lines, inlineFirst); return; }
  lines.push(`${inlineFirst ?? pad}${scalar(v)}`);
}
function emitObj(o, indent, lines, inlineFirst) {
  const pad = ' '.repeat(indent);
  Object.keys(o).forEach((k, i) => {
    const v = o[k];
    if (v === undefined) return;
    const lead = i === 0 && inlineFirst !== undefined ? inlineFirst : pad;
    if (Array.isArray(v)) {
      if (v.length === 0) lines.push(`${lead}${key(k)}: []`);
      else { lines.push(`${lead}${key(k)}:`); emit(v, indent, lines); }
    } else if (isPlainObj(v)) {
      if (Object.keys(v).length === 0) lines.push(`${lead}${key(k)}: {}`);
      else { lines.push(`${lead}${key(k)}:`); emitObj(v, indent + 2, lines); }
    } else lines.push(`${lead}${key(k)}: ${scalar(v)}`);
  });
}

/** toYaml(value) → string ending in a newline. */
export function toYaml(value) {
  const lines = [];
  emit(value, 0, lines);
  return lines.join('\n') + '\n';
}
