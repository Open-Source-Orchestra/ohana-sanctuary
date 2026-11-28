// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Node-side registry loading: reads registry/chains.json and validates it against registry/schema.json AND the semantic
// rules in registry.mjs. (The browser never needs fs; it gets the registry object from the page.)
import { readFileSync } from 'node:fs';
import { validate as schemaValidate } from './jsonschema-lite.mjs';
import { validateRegistry, RegistryError } from './registry.mjs';

export const REGISTRY_PATH = new URL('../registry/chains.json', import.meta.url);
export const SCHEMA_PATH = new URL('../registry/schema.json', import.meta.url);

export function loadSchema() {
  return JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
}

/** schema + semantic validation. {ok, errors:[{code,path,message}]} — schema errors carry code "schema". */
export function validateRegistryFull(reg, opts = {}) {
  const errors = schemaValidate(loadSchema(), reg).map((e) => ({ code: 'schema', path: e.path, message: e.message }));
  // semantic checks assume the basic shape; only run them when the schema accepted the document
  if (errors.length === 0) errors.push(...validateRegistry(reg, opts).errors);
  return { ok: errors.length === 0, errors };
}

/** read + validate a registry file (default: the shipped one). Throws RegistryError on any problem (fail closed). */
export function loadRegistry(path = REGISTRY_PATH, opts = {}) {
  const reg = JSON.parse(readFileSync(path, 'utf8'));
  const r = validateRegistryFull(reg, opts);
  if (!r.ok) throw new RegistryError(r.errors);
  return reg;
}

/** read without validating (the verifier needs to read a registry it is about to repair) */
export function readRegistryRaw(path = REGISTRY_PATH) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
