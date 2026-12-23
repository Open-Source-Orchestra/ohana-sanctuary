// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Bee version gate (PAʻA BLOCKER 4 (a), 5 Dec 2026 → built 23 Dec 2026): ethersphere/bee#5734 let a direct upload answer 201 on v2.8.1–v2.8.3 while no
// neighbourhood node kept the data; fixed in v2.8.4. `requireBeeVersion` reads GET /health and refuses below the minimum — before any byte is sent.
// Loopback fakes only; no network.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { requireBeeVersion, parseBeeVersion, compareVersions, BEE_MIN_VERSION } from '../src/adapters/storage-swarm.mjs';
import { startFakeBee, FAKE_BEE_VERSION } from './helpers/fake-bee.mjs';

const bees = [];
after(async () => { for (const b of bees) await b.close(); });
async function bee(opts = {}) { const b = await startFakeBee(opts); bees.push(b); return b; }
const rejectsCode = async (p, code) => { let e = null; try { await p; } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };

describe('parseBeeVersion / compareVersions', () => {
  test('the shapes Bee answers with, and the shapes it does not', () => {
    assert.deepEqual(parseBeeVersion('2.8.4-abcdef01'), [2, 8, 4]);
    assert.deepEqual(parseBeeVersion('v2.8.4'), [2, 8, 4]);
    assert.deepEqual(parseBeeVersion('2.10.0'), [2, 10, 0]);
    assert.deepEqual(parseBeeVersion(' 2.8.4 '), [2, 8, 4]);
    for (const bad of ['', null, undefined, '2.8', 'latest', '2.8.4beta', 'two.eight.four', 2.84]) assert.equal(parseBeeVersion(bad), null, String(bad));
    assert.ok(compareVersions([2, 8, 3], [2, 8, 4]) < 0); assert.ok(compareVersions([2, 10, 0], [2, 8, 4]) > 0); assert.equal(compareVersions([2, 8, 4], [2, 8, 4]), 0);
    assert.ok(compareVersions([3, 0, 0], [2, 99, 99]) > 0, 'major wins over minor');
    assert.equal(BEE_MIN_VERSION, '2.8.4'); assert.equal(FAKE_BEE_VERSION, BEE_MIN_VERSION, 'the fake defaults to the first fixed release');
  });
});

describe('requireBeeVersion: GET /health decides, before any upload', () => {
  test('2.8.4 (the fix) and newer pass; the answer names the version read', async () => {
    const ok = await bee();
    assert.deepEqual(await requireBeeVersion({ bee: ok.url }), { version: '2.8.4', min: '2.8.4' });
    assert.deepEqual(ok.requests.map((r) => `${r.method} ${r.path}`), ['GET /health']);
    const newer = await bee({ version: '2.10.1' });
    assert.equal((await requireBeeVersion({ bee: newer.url })).version, '2.10.1');
  });
  test('2.8.3 and every older release refuse with bee_version (bee#5734), naming the version and the fix', async () => {
    for (const v of ['2.8.3', '2.8.1', '2.7.9', '1.17.6']) {
      const old = await bee({ version: v });
      const e = await rejectsCode(requireBeeVersion({ bee: old.url }), 'bee_version');
      assert.match(e.message, new RegExp(`Bee ${v.replace(/\./g, '\\.')} is below 2\\.8\\.4`)); assert.match(e.message, /bee#5734/); assert.match(e.message, /no upload, no receipt/);
    }
  });
  test('a node that does not answer /health, answers no JSON, or carries no version → bee_version (fail closed)', async () => {
    const mute = await bee({ health: false });
    await rejectsCode(requireBeeVersion({ bee: mute.url }), 'bee_version');
    const notJson = async () => new Response('<html>', { status: 200 });
    await rejectsCode(requireBeeVersion({ bee: 'http://127.0.0.1:9', fetchImpl: notJson }), 'bee_version');
    const noVersion = async () => new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    await rejectsCode(requireBeeVersion({ bee: 'http://127.0.0.1:9', fetchImpl: noVersion }), 'bee_version');
    const down = async () => { throw new Error('ECONNREFUSED'); };
    const e = await rejectsCode(requireBeeVersion({ bee: 'http://127.0.0.1:9', fetchImpl: down }), 'bee_version'); assert.match(e.message, /did not answer GET \/health/);
    await rejectsCode(requireBeeVersion({ bee: 'not a url' }), 'bad_adapter');
    await rejectsCode(requireBeeVersion({ bee: 'http://127.0.0.1:9', min: 'latest' }), 'bad_adapter');
  });
  test('a higher minimum can be asked for; the fake is asked at its origin only (no path, no query leaks)', async () => {
    const b = await bee({ version: '2.8.4' });
    await rejectsCode(requireBeeVersion({ bee: b.url + '/some/path?x=1', min: '2.9.0' }), 'bee_version');
    assert.deepEqual(b.requests.map((r) => r.path), ['/health']);
  });
});
