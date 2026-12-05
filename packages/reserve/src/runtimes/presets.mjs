// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Presets for the `openai-compatible` runtime: a NAME → { baseUrl, model, headers, label }. Read once from `presets.json` beside this file.
// A preset only ever fills in the base URL, the model id and static headers; it never grants network, never prices a model, never carries a key
// (laws L2, L13, L19 — the owner still says allowNonLoopback, prices or allowUnpriced, and names the 0600 key file).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ReserveError } from '../util.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const PRESETS_FILE = join(HERE, 'presets.json');
const NAME_RE = /^[a-z][a-z0-9-]{0,30}$/;
const HEADER_NAME_RE = /^[a-z0-9-]{1,64}$/;
const FORBIDDEN_HEADERS = new Set(['authorization', 'cookie', 'host', 'content-length', 'proxy-authorization']);

/** Validate one preset object (as loaded, or as handed in by a test). Returns the normalised { name, baseUrl, model, headers, label, source }. Throws bad_config. */
export function normalisePreset(name, p) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) throw new ReserveError('bad_config', 'a preset name is a short lowercase word');
  if (!p || typeof p !== 'object') throw new ReserveError('bad_config', `preset "${name}" is not an object`);
  const baseUrl = p.base_url ?? p.baseUrl;
  if (typeof baseUrl !== 'string') throw new ReserveError('bad_config', `preset "${name}" needs a base_url`);
  let u;
  try { u = new URL(baseUrl); } catch { throw new ReserveError('bad_config', `preset "${name}": base_url is not a valid URL`); }
  if (!['http:', 'https:'].includes(u.protocol) || u.search || u.hash || u.username || u.password) throw new ReserveError('bad_config', `preset "${name}": base_url must be a plain http(s) origin and path`);
  const model = p.model ?? null;
  if (model !== null && (typeof model !== 'string' || !/^[A-Za-z0-9._:/-]{1,100}$/.test(model))) throw new ReserveError('bad_config', `preset "${name}": model must be a short model id or null`);
  const headers = {};
  for (const [k, v] of Object.entries(p.headers ?? {})) {
    const key = String(k).toLowerCase();
    if (!HEADER_NAME_RE.test(key) || FORBIDDEN_HEADERS.has(key)) throw new ReserveError('bad_config', `preset "${name}": header "${k}" is not allowed in a preset`);
    if (typeof v !== 'string' || /[\r\n\u0000]/.test(v) || v.length > 256) throw new ReserveError('bad_config', `preset "${name}": header "${k}" must be a short plain string`);
    headers[key] = v;
  }
  return { name, baseUrl, model, headers, label: typeof p.label === 'string' ? p.label.slice(0, 120) : null, source: typeof p.source === 'string' ? p.source : null };
}

/** Load and validate the shipped presets file (or another file of the same shape). */
export function loadPresets(file = PRESETS_FILE) {
  let raw;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch { throw new ReserveError('bad_config', 'the presets file is missing or is not valid JSON'); }
  if (raw?.spec !== 'ohana-runtime-presets/0.1' || !raw.presets || typeof raw.presets !== 'object') throw new ReserveError('bad_config', 'the presets file is not ohana-runtime-presets/0.1');
  const out = {};
  for (const [name, p] of Object.entries(raw.presets)) out[name] = normalisePreset(name, p);
  return out;
}

/** Resolve what the adapter was given: a preset NAME (looked up in the shipped file) or a preset OBJECT (normalised). */
export function resolvePreset(preset, presets = null) {
  if (typeof preset === 'string') {
    const all = presets ?? loadPresets();
    if (!Object.hasOwn(all, preset)) throw new ReserveError('bad_config', `unknown preset "${preset}"; the shipped names are ${Object.keys(all).sort().join(', ')}`);
    return all[preset];
  }
  if (preset && typeof preset === 'object') return normalisePreset(preset.name ?? 'custom', preset);
  throw new ReserveError('bad_config', 'preset must be a name or a preset object');
}
