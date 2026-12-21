// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The storj driver (src/adapters/drivers/storj.mjs) — the THIRD side of the triangle (Shaka's call, 21 Dec 2026: Swarm · Filecoin · Storj) over the kit's s3 driver, against the
// loopback fake S3 that verifies SigV4: kind `storj` (a consent names Storj, not "some S3"), exposure private-cloud, the hosted gateway + region us-1 + path-style by default (the
// endpoint overridden to the fake here), writeOnce false (no If-None-Match on the wire — Storj's table lists no conditional PutObject), the facts of 21 Dec 2026 in describe()
// (rent: $7/TB-month, $7/TB egress, 30-day minimum retention, 50 kB minimum object, $5 monthly minimum unless USDC) and a small object's `billed_as_bytes`; createStorjStorage()
// in one line behind the cloud gate (a consent for `s3` does not open `storj`); as the third side of a triangle with two mem sides the composite's proof() names the min runway
// across the sides that report one and lists storj under not_reported (rent: no deal to ask) — the Reserve's reserve-tank rule watches the balance from outside the kit.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createStorjDriver, createStorjStorage, STORJ_ENDPOINT, STORJ_REGION, STORJ_FACTS, STORJ_MIN_BILLED_BYTES, STORJ_MAX_PUT_BYTES } from '../src/adapters/drivers/storj.mjs';
import { createObjectStorage, signCloudConsent } from '../src/adapters/storage-object.mjs';
import { createThirdsStorage, createMemStorage } from '../src/index.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { startFakeS3 } from './helpers/fake-s3.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const KEY_ID = 'FAKEKEYID00000000001'; // the fake's access key id: deliberately NOT in AWS's AKIA… shape (law L18)
const SECRET = 'fake-secret-access-key-' + 'q'.repeat(17);
const AGENT = 'agent-ref-test-0001';
const P = (rest) => `capsules/${AGENT}/1-cap/${rest}`;
const fakes = [];
after(async () => { for (const f of fakes) await f.close(); });
async function fake() { const f = await startFakeS3({ accounts: { [KEY_ID]: SECRET }, region: STORJ_REGION }); fakes.push(f); return f; }
const creds = { accessKeyId: KEY_ID, secretAccessKey: SECRET };
const owner = () => { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; };
const rejectsCode = async (p, code) => { let e = null; try { await p; } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };

describe('the storj driver — Storj\'s hosted gateway through the kit\'s s3 driver', () => {
  test('defaults: gateway.storjshare.io, region us-1, path-style, writeOnce false; kind storj, exposure private-cloud; describe() carries the facts of 21 Dec 2026 and never a secret; the real gateway is never contacted here', () => {
    const d = createStorjDriver({ bucket: 'ohana-reserve', credentials: creds });
    assert.equal(d.kind, 'storj'); assert.equal(d.exposure, 'private-cloud');
    const desc = d.describe();
    assert.equal(desc.driver, 'storj'); assert.equal(desc.via, 's3'); assert.equal(desc.endpoint, STORJ_ENDPOINT); assert.equal(desc.region, 'us-1'); assert.equal(desc.virtual_host, false); assert.equal(desc.write_once, false);
    assert.equal(desc.economy, 'rent'); assert.deepEqual(desc.facts, STORJ_FACTS);
    assert.equal(STORJ_FACTS.storage_usd_per_tb_month.standard, 7); assert.equal(STORJ_FACTS.egress_usd_per_tb, 7); assert.equal(STORJ_FACTS.minimum_retention_days, 30); assert.equal(STORJ_FACTS.minimum_object_bytes, 50_000); assert.equal(STORJ_FACTS.minimum_monthly_usd, 5); assert.match(STORJ_FACTS.minimum_monthly_exempt, /USDC/);
    assert.ok(STORJ_FACTS.sources.every((u) => /^https:\/\/(storj\.dev|www\.storj\.io)\//.test(u)));
    assert.match(desc.encryption, /server-side/); assert.match(desc.operator, /Storj Labs/);
    assert.equal(JSON.stringify(desc).includes(SECRET), false); assert.equal(desc.access_key, 'FAKE…');
    assert.equal(d.place(), 'gateway.storjshare.io/ohana-reserve');
    assert.equal(d.limits.maxBytes, STORJ_MAX_PUT_BYTES);
    assert.throws(() => createStorjDriver({ bucket: 'ohana-reserve', credentials: creds, maxBytes: STORJ_MAX_PUT_BYTES + 1 }), { code: 'bad_adapter' });
    assert.throws(() => createStorjDriver({ bucket: 'x', credentials: creds }), { code: 'bad_adapter' });
    assert.throws(() => createStorjDriver({ bucket: 'ohana-reserve', credentials: { accessKeyId: 'x', secretAccessKey: 'y' } }), { code: 'cloud_auth' });
    for (const verb of ['delete', 'remove', 'deleteObject', 'purge']) assert.equal(d[verb], undefined);
  });

  test('against the fake S3 (endpoint overridden): a ciphertext object goes up with SigV4 and comes back behind a consent naming provider `storj` and this bucket; no If-None-Match is sent; a small object says billed_as_bytes 50 kB; a consent for `s3` does not open `storj`; createStorjStorage() is the one-line form', async () => {
    const f = await fake();
    const keys = owner();
    const d = createStorjDriver({ bucket: f.bucket, credentials: creds, endpoint: f.url });
    assert.equal(d.describe().endpoint, f.url); assert.equal(d.place(), `${new URL(f.url).host}/${f.bucket}`);
    const gate = { agentRef: AGENT, choice: 'ciphertext-copy', ownerPub: keys.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 'storj', account: d.place(), ownerKeys: keys }) };
    const st = createObjectStorage({ driver: d, gate });
    const bytes = Buffer.from('ciphertext-shaped, nothing of anyone');
    const r = await st.put(P('chunks/00.chunk'), bytes);
    assert.equal(r.ref, P('chunks/00.chunk'));
    const put = f.requests.find((q) => q.method === 'PUT');
    assert.ok(put && !('if-none-match' in put.headers), 'writeOnce false: no conditional header'); assert.match(put.headers.authorization, /^AWS4-HMAC-SHA256 Credential=FAKEKEYID00000000001\/\d{8}\/us-1\/s3\/aws4_request/);
    assert.equal((await st.get(P('chunks/00.chunk'))).toString(), bytes.toString());
    assert.equal(st.uri(P('chunks/00.chunk')), `storj:${P('chunks/00.chunk')}#${r.cid}`);
    assert.equal((await d.putObject(P('tiny'), Buffer.from('x'))).billed_as_bytes, STORJ_MIN_BILLED_BYTES);
    assert.equal((await d.putObject(P('big-enough'), Buffer.alloc(STORJ_MIN_BILLED_BYTES))).billed_as_bytes, undefined);
    // a yes to "s3" is not a yes to Storj
    gate.consent = signCloudConsent({ agentRef: AGENT, provider: 's3', account: d.place(), ownerKeys: keys });
    assert.match((await rejectsCode(st.put(P('b'), bytes), 'consent_required')).message, /consent_for_another_provider/);
    // the one-line form
    const keys2 = owner();
    const pre = createStorjDriver({ bucket: f.bucket, credentials: creds, endpoint: f.url });
    const one = createStorjStorage({ bucket: f.bucket, credentials: creds, endpoint: f.url, gate: { agentRef: AGENT, choice: 'ciphertext-copy', ownerPub: keys2.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 'storj', account: pre.place(), ownerKeys: keys2 }) } });
    assert.equal(one.name, 'storj'); assert.equal(one.kind, 'storj');
    await one.put(P('c'), bytes);
    assert.equal((await one.get(P('c'))).toString(), bytes.toString());
    assert.equal(one.describe().driver, 'storj');
  });

  test('as the third side of a triangle: the composite\'s proof() names the MIN runway across the sides that report one and lists storj under not_reported (rent: no deal to ask) — every side is rent now, so the Reserve watches the runway of each from outside', async () => {
    const f = await fake();
    const keys = owner();
    const d = createStorjDriver({ bucket: f.bucket, credentials: creds, endpoint: f.url });
    const storj = createObjectStorage({ driver: d, gate: { agentRef: AGENT, choice: 'ciphertext-copy', ownerPub: keys.publicKey, consent: signCloudConsent({ agentRef: AGENT, provider: 'storj', account: d.place(), ownerKeys: keys }) }, name: 'storj' });
    const swarm = { ...createMemStorage({ id: 'swarm', name: 'swarm' }), proof: async () => ({ ok: true, runway_days: 45 }) };
    const filecoin = { ...createMemStorage({ id: 'filecoin', name: 'filecoin' }), proof: async () => ({ ok: true, runway_days: 12 }) };
    const t = createThirdsStorage({ triangle: { swarm, filecoin, third: storj } });
    assert.deepEqual(t._thirds.map((x) => x.third), ['swarm', 'filecoin', 'third']);
    await t.put(P('chunks/00.chunk'), Buffer.from('bytes'));
    assert.equal((await t.verify('capsules')).objects[0].verdict, 'CANONICAL_3');
    const p = await t.proof(P(''));
    assert.deepEqual(p, { ok: true, runway_days: 12, thirds: { swarm: { ok: true, runway_days: 45 }, filecoin: { ok: true, runway_days: 12 } }, not_reported: ['third'] });
    assert.equal(t.describe().triangle.third[0].economy, 'rent');
    const lapsing = createThirdsStorage({ triangle: { swarm, filecoin: { ...filecoin, proof: async () => ({ ok: false, runway_days: 0, class: 'deal_lapsed' }) }, third: storj } });
    const q = await lapsing.proof(P(''));
    assert.equal(q.ok, false); assert.equal(q.runway_days, 0); assert.equal(q.thirds.filecoin.class, 'deal_lapsed');
  });
});
