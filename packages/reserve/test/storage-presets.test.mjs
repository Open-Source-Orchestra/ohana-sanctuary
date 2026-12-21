// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The PRESETS of src/adapters/providers.json (0.2): a preset builds an EXISTING driver with a provider's endpoint and facts — `storj` = the hosted Storj S3 gateway through the
// s3 driver, class `network-with-operator` (a new honest class in the registry: a decentralized network coordinated by one company). The registry's `classes` are named and
// every provider and preset uses one; the storj preset's facts carry dated sources; createS3DriverFromPreset builds a WORKING driver against the fake S3 (endpoint overridden
// to the loopback fake, the preset's region, path-style, writeOnce false as the compatibility table lists no conditional PutObject) — a put/get round trip through the object
// adapter behind the cloud consent gate (a private-cloud consent: the owner's own bucket at Storj is a mirror or a third side, never a public pin).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createS3DriverFromPreset, createS3Driver } from '../src/adapters/drivers/s3.mjs';
import { createObjectStorage, signCloudConsent, EXPOSURES } from '../src/adapters/storage-object.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { startFakeS3 } from './helpers/fake-s3.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const reg = JSON.parse(await readFile(join(ROOT, 'src/adapters/providers.json'), 'utf8'));
const KEY_ID = 'FAKEKEYID00000000001'; // the fake's access key id: deliberately NOT in AWS's AKIA… shape (law L18)
const SECRET = 'fake-secret-access-key-' + 'q'.repeat(17);
const AGENT = 'agent-ref-test-0001';
const fakes = [];
after(async () => { for (const f of fakes) await f.close(); });

describe('providers.json 0.2 — classes and presets', () => {
  test('the registry names its classes (private-cloud · public-network · network-with-operator), each with a sentence; every provider row uses an adapter exposure, every preset a registry class; the about line says what a preset is', () => {
    assert.equal(reg.spec, 'ohana-cloud-providers/0.2');
    assert.deepEqual(Object.keys(reg.classes).sort(), ['network-with-operator', 'private-cloud', 'public-network']);
    for (const [k, v] of Object.entries(reg.classes)) assert.ok(typeof v === 'string' && v.length > 60, k);
    for (const p of reg.providers) assert.ok(EXPOSURES.includes(p.class) && Object.hasOwn(reg.classes, p.class), p.kind);
    assert.ok(Array.isArray(reg.presets) && reg.presets.length >= 1);
    const today = new Date().toISOString().slice(0, 10);
    for (const p of reg.presets) {
      for (const k of ['preset', 'display', 'driver_kind', 'class', 'endpoint', 'region', 'encryption', 'cost_formula', 'notes']) assert.ok(typeof p[k] === 'string' && p[k].length > 0, `${p.preset}.${k}`);
      assert.match(p.preset, /^[a-z][a-z0-9-]{0,30}$/);
      assert.ok(Object.hasOwn(reg.classes, p.class), `${p.preset}.class`);
      assert.ok(reg.providers.some((q) => q.kind === p.driver_kind), `${p.preset}: driver_kind names a provider row`);
      assert.match(p.endpoint, /^https:\/\/[^/]+$/, 'an origin');
      assert.equal(typeof p.path_style, 'boolean'); assert.equal(typeof p.write_once, 'boolean');
      assert.ok(Array.isArray(p.docs) && p.docs.length >= 3, `${p.preset}.docs`);
      for (const d of p.docs) { assert.match(d.url, /^https:\/\//); assert.match(d.read, /^\d{4}-\d{2}-\d{2}$/); assert.ok(d.read <= today); assert.ok(d.what.length > 5); }
    }
    assert.match(reg.about, /presets/);
  });

  test('the storj preset: gateway.storjshare.io, region us-1, path-style, writeOnce false, class network-with-operator; its encryption line quotes Storj\'s own server-side-encryption fact and says we store ciphertext anyway; the cost line is a formula with a source, no typed price', () => {
    const s = reg.presets.find((p) => p.preset === 'storj');
    assert.ok(s, 'a storj preset exists');
    assert.equal(s.driver_kind, 's3'); assert.equal(s.class, 'network-with-operator');
    assert.equal(s.endpoint, 'https://gateway.storjshare.io'); assert.equal(s.region, 'us-1'); assert.equal(s.path_style, true); assert.equal(s.write_once, false);
    assert.match(s.encryption, /server-side encryption/i); assert.match(s.encryption, /ciphertext/i); assert.match(s.encryption, /storj\.dev, read 2026-12-21/);
    assert.match(s.cost_formula, /GB-months/); assert.match(s.cost_formula, /storj\.dev\/dcs\/pricing/); assert.ok(!/\$\d/.test(s.cost_formula), 'no typed price');
    assert.match(s.notes, /operator/i); assert.match(s.notes, /never a root grant/);
    assert.ok(s.docs.some((d) => /s3-compatibility/.test(d.url) && /conditional/i.test(d.what)), 'the compatibility table is the source of writeOnce: false');
  });

  test('createS3DriverFromPreset builds a WORKING s3 driver from the storj row (endpoint overridden to the fake, the preset\'s region and URL style): describe says the region and path style, place() carries the host, and a ciphertext object goes up and comes back through the object adapter behind a private-cloud consent', async () => {
    const s = reg.presets.find((p) => p.preset === 'storj');
    const f = await startFakeS3({ accounts: { [KEY_ID]: SECRET }, region: s.region });
    fakes.push(f);
    const d = createS3DriverFromPreset(s, { bucket: f.bucket, credentials: { accessKeyId: KEY_ID, secretAccessKey: SECRET }, endpoint: f.url });
    assert.equal(d.kind, 's3'); assert.equal(d.exposure, 'private-cloud');
    const desc = d.describe();
    assert.equal(desc.region, 'us-1'); assert.equal(desc.virtual_host, false); assert.equal(desc.write_once, false); assert.equal(desc.endpoint, f.url);
    assert.equal(d.place(), `${new URL(f.url).host}/${f.bucket}`);
    const keys = generateOwnerKeys();
    const gate = { agentRef: AGENT, choice: 'ciphertext-copy', ownerPub: keys.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 's3', account: d.place(), ownerKeys: keys }) };
    const st = createObjectStorage({ driver: d, gate, name: 'storj' });
    const bytes = Buffer.from('ciphertext-shaped, nothing of anyone');
    const r = await st.put(`capsules/${AGENT}/1-cap/chunks/00.chunk`, bytes);
    assert.equal(r.ref, `capsules/${AGENT}/1-cap/chunks/00.chunk`);
    assert.equal((await st.get(`capsules/${AGENT}/1-cap/chunks/00.chunk`)).toString(), bytes.toString());
    assert.equal(f.requests.every((q) => !('if-none-match' in q.headers)), true, 'writeOnce false: no conditional header was sent (the gateway lists none)');
    // without the override the preset points at the real gateway (never contacted here)
    const real = createS3DriverFromPreset(s, { bucket: 'ohana-reserve', credentials: { accessKeyId: KEY_ID, secretAccessKey: SECRET } });
    assert.equal(real.describe().endpoint, 'https://gateway.storjshare.io'); assert.equal(real.place(), 'gateway.storjshare.io/ohana-reserve');
    // the preset is only a row: a key is still the owner's, and a row that is not an s3 preset is refused
    assert.throws(() => createS3DriverFromPreset({ ...s, driver_kind: 'gdrive' }, { bucket: 'bbb', credentials: { accessKeyId: KEY_ID, secretAccessKey: SECRET } }), { code: 'bad_adapter' });
    assert.throws(() => createS3DriverFromPreset(s, { bucket: 'bbb', credentials: { accessKeyId: 'x', secretAccessKey: 'y' } }), { code: 'cloud_auth' });
    assert.equal(typeof createS3Driver, 'function');
  });
});
