// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The provider registry (src/adapters/providers.json) holds the promise "we can keep adding": every row names a driver file that exists and exports its factory, a fake that
// exists and exports its starter, a class, an auth line, documented sources with the day they were read, a size, a write-once answer; every driver file under
// src/adapters/drivers/ (but http.mjs) has a row; every driver carries the SPDX line, cites its documentation with a date in its header, uses no SDK and reads no environment
// (law L13); a public-network row's driver says `exposure: 'public-network'`. The counts here are DERIVED from the files, never typed (law L17).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EXPOSURES } from '../src/adapters/storage-object.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY = join(ROOT, 'src/adapters/providers.json');
const DRIVERS = join(ROOT, 'src/adapters/drivers');
const reg = JSON.parse(await readFile(REGISTRY, 'utf8'));
const driverFiles = (await readdir(DRIVERS)).filter((f) => f.endsWith('.mjs') && f !== 'http.mjs').sort();
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

describe('src/adapters/providers.json — the registry of clouds the owner may choose', () => {
  test('the registry is well-formed: a spec, an about line, rows with every field; kinds unique and lower-case; classes from the adapter\'s own list; docs dated on or before today', () => {
    assert.equal(reg.spec, 'ohana-cloud-providers/0.2'); assert.ok(typeof reg.about === 'string' && reg.about.length > 100);
    assert.ok(Array.isArray(reg.providers) && reg.providers.length >= 1);
    const kinds = reg.providers.map((p) => p.kind);
    assert.equal(new Set(kinds).size, kinds.length, 'kinds are unique');
    const today = new Date().toISOString().slice(0, 10);
    for (const p of reg.providers) {
      assert.match(p.kind, /^[a-z][a-z0-9-]{0,30}$/, p.kind);
      for (const k of ['display', 'auth', 'driver', 'factory', 'fake', 'fake_factory', 'write_once', 'notes']) assert.ok(typeof p[k] === 'string' && p[k].length > 0, `${p.kind}.${k}`);
      assert.ok(Object.hasOwn(reg.classes, p.class), `${p.kind}.class is a registry class`);
      if (!EXPOSURES.includes(p.class)) assert.ok((typeof p.exposure_by === 'string' && p.exposure_by.length > 10) || EXPOSURES.includes(p.exposure), `${p.kind}: a class that is not an exposure says exposure (fixed) or exposure_by`);
      assert.ok(Number.isSafeInteger(p.max_object_bytes) && p.max_object_bytes > 0, `${p.kind}.max_object_bytes`);
      assert.ok(Array.isArray(p.docs) && p.docs.length >= 1, `${p.kind}.docs`);
      for (const d of p.docs) { assert.match(d.url, /^https:\/\//, p.kind); assert.match(d.read, /^\d{4}-\d{2}-\d{2}$/, p.kind); assert.ok(d.read <= today, `${p.kind}: a doc read in the future`); assert.ok(typeof d.what === 'string' && d.what.length > 5, p.kind); }
    }
  });
  test('every row → a driver file that exports its factory, with the right kind, exposure and size; and a fake that exports its starter', async () => {
    for (const p of reg.providers) {
      const mod = await import(pathToFileURL(join(ROOT, 'src/adapters', p.driver)).href);
      assert.equal(typeof mod[p.factory], 'function', `${p.kind}: ${p.factory} is exported by ${p.driver}`);
      const fake = await import(pathToFileURL(join(ROOT, 'test', p.fake)).href);
      assert.equal(typeof fake[p.fake_factory], 'function', `${p.kind}: ${p.fake_factory} is exported by ${p.fake}`);
      const src = strip(await readFile(join(ROOT, 'src/adapters', p.driver), 'utf8'));
      assert.match(src, new RegExp(`kind: '${p.kind}'`), `${p.kind}: the driver says its kind`);
      if (EXPOSURES.includes(p.class)) assert.match(src, new RegExp(`exposure: '${p.class}'`), `${p.kind}: the driver says the registry's class`);
      else if (EXPOSURES.includes(p.exposure)) assert.match(src, new RegExp(`exposure: '${p.exposure}'`), `${p.kind}: the driver says the row's fixed exposure`);
      else for (const x of EXPOSURES) assert.ok(src.includes(`'${x}'`), `${p.kind}: the driver can take the exposure ${x}`);
      const mib = p.max_object_bytes / 1024 / 1024; const gib = mib / 1024;
      const forms = [String(p.max_object_bytes), `${mib} * 1024 * 1024`, `${gib} * 1024 * 1024 * 1024`, ...(mib === 1 ? ['1024 * 1024'] : []), ...(gib === 1 ? ['1024 * 1024 * 1024'] : [])];
      assert.ok(forms.some((f) => src.includes(f)), `${p.kind}: the driver's default limit is the registry's size (${p.max_object_bytes})`);
    }
  });
  test('every driver file under src/adapters/drivers/ (http.mjs apart) has a row — adding a provider means adding a row, a fake and a driver together', () => {
    const rows = reg.providers.map((p) => p.driver.replace(/^drivers\//, '')).sort();
    assert.deepEqual(driverFiles, rows);
  });
  test('every driver: SPDX + credit in the first lines, a header that cites its documentation with the day it was read, no vendor SDK import, no process environment, no delete verb (laws L5, L13)', async () => {
    for (const f of driverFiles) {
      const text = await readFile(join(DRIVERS, f), 'utf8');
      const head = text.split('\n').slice(0, 3).join('\n');
// REUSE-IgnoreStart
      assert.match(head, /SPDX-License-Identifier: GPL-3\.0-or-later/, f);
// REUSE-IgnoreEnd
      assert.match(head, /Copyright \(C\) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana/, f);
      const header = text.split('\nimport ')[0];
      assert.match(header, /read (?:on )?(?:20\d\d|\d{1,2} [A-Z][a-z]{2} 20\d\d)/, `${f}: the header says when its sources were read`); assert.match(header, /https:\/\//, `${f}: the header cites a source`);
      const code = strip(text);
      assert.ok(!/process\.env/.test(code), `${f}: no environment read`);
      assert.ok(!/from '(?!\.\.?\/|node:)/.test(code), `${f}: imports only this package and node: modules`);
      assert.ok(!/\b(delete|remove|unlink|rm|rmdir|trash|purge)\s*[:(]/.test(code), `${f}: no delete verb`);
    }
  });
  test('the registry\'s public-network rows are exactly the drivers whose exposure is public-network (a public pin is said in both places)', async () => {
    const fromRows = reg.providers.filter((p) => p.class === 'public-network').map((p) => p.kind).sort();
    const fromCode = [];
    for (const f of driverFiles) if (/exposure: 'public-network'/.test(strip(await readFile(join(DRIVERS, f), 'utf8')))) fromCode.push(f.replace(/\.mjs$/, ''));
    assert.deepEqual(fromCode.sort(), fromRows);
    assert.ok(fromRows.length >= 1, 'at least one public-network provider exists to prove the rule');
  });
});
