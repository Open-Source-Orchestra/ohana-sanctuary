// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The object storage adapter (src/adapters/storage-object.mjs) — the ONE set of rules every cloud driver rides on — tested against a tiny in-memory driver written
// here (so no provider fake is in the way): the consent gate `ohana-cloud-consent/0.1` (the one way through, every refusal with its reason; a public-network provider
// needs `artist_choice: public` too), ciphertext only, size limit, the pause in the owner's env, the live gate, put/get round trip with CIDv1, integrity, the honest
// index, no delete, the driver contract, drivers/http.mjs (origin rules, redirect: 'manual', no URL from data), the Reserve resting on a cloud copy beside mem and
// ALONE (restore, quarantine on tamper, fall-through on loss), and mutation twins. Laws touched: L5 (no delete), L13 (no process environment read here).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createObjectStorage, signCloudConsent, checkCloudConsent, cloudConsentCanonical, assertObjectDriver, describeCloudCopies, CLOUD_CONSENT_SPEC, CLOUD_CONSENT_SCOPE, PAUSE_VAR } from '../src/adapters/storage-object.mjs';
import { checkOrigin, checkTimeout, request, readBody, contentLength, sameOrigin, problem, DEFAULT_TIMEOUT_MS } from '../src/adapters/drivers/http.mjs';
import { cidOfBytes } from '../src/cid.mjs';
import { createMemStorage, createCountingStorage } from '../src/index.mjs';
import { generateOwnerKeys } from '../src/capsule-bridge.mjs';
import { closeWorld, makeWorld, wakeA } from './helpers/world.mjs';
import { makeTmp, cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = 'agent-ref-test-0001';
const SECRET = 'fake-driver-secret-token-' + 'z'.repeat(20);
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });

function owner() { const o = generateOwnerKeys(); return { publicKey: o.publicKey, secretKey: o.secretKey }; }
const rejectsCode = async (p, code) => { let e = null; try { await p; } catch (x) { e = x; } assert.ok(e, 'expected a refusal'); assert.equal(e.code, code, e.message); return e; };

/** A driver of the contract, in memory: refs are `obj-<n>`; it can tamper, drop, lie, and it carries a "secret" that describe() must not show. */
function memDriver({ kind = 'memcloud', exposure = 'private-cloud', maxBytes = 1024 * 1024, account = 'acct-1' } = {}) {
  const store = new Map(); const calls = []; let n = 0;
  const d = {
    kind, exposure, limits: { maxBytes }, calls, store, secret: SECRET,
    describe: () => ({ driver: kind, account }),
    place: () => account,
    async putObject(key, bytes) { calls.push(['put', key]); if (d.fail) throw d.fail; const ref = d.badRef !== undefined ? d.badRef : `obj-${++n}`; store.set(ref, { key, bytes: Buffer.from(bytes) }); return d.badRef !== undefined ? { ref: d.badRef } : { ref }; },
    async getObject(ref) { calls.push(['get', ref]); if (d.fail) throw d.fail; if (d.notBytes) return 'text'; const o = store.get(ref); return o ? Buffer.from(o.bytes) : null; },
    async headObject(ref) { const o = store.get(ref); return o ? { bytes: o.bytes.length } : null; },
    async listObjects(prefix) { return [...store.entries()].filter(([, o]) => o.key.startsWith(prefix)).map(([ref, o]) => ({ key: o.key, ref })); },
    flip(ref) { const o = store.get(ref); o.bytes[o.bytes.length >> 1] ^= 1; },
    drop(ref) { store.delete(ref); },
  };
  return d;
}
function gateFor(keys, driver, { agentRef = AGENT, choice = 'ciphertext-copy', consent, artistChoice } = {}) {
  return { agentRef, choice, artistChoice, ownerPub: keys.publicKey, consent: consent === undefined ? signCloudConsent({ agentRef, provider: driver.kind, account: driver.place(), exposure: driver.exposure, ...(driver.exposure === 'public-network' ? { noTakedownAck: true } : {}), ownerKeys: keys }) : consent };
}
const P = (rest = '') => `capsules/${AGENT}/1-cap/${rest}`;

describe('the consent gate ohana-cloud-consent/0.1 — the one way through, every refusal with its own reason, before any byte is sent', () => {
  test('checkCloudConsent on a private-cloud provider', () => {
    const keys = owner(); const other = owner();
    const good = signCloudConsent({ agentRef: AGENT, provider: 's3', account: 'host/bucket', ownerKeys: keys });
    assert.equal(good.consent, CLOUD_CONSENT_SPEC); assert.equal(good.scope, CLOUD_CONSENT_SCOPE); assert.equal(good.exposure, 'private-cloud');
    const ok = (over = {}) => checkCloudConsent({ record: good, ownerPub: keys.publicKey, agentRef: AGENT, choice: 'ciphertext-copy', provider: 's3', account: 'host/bucket', exposure: 'private-cloud', ...over });
    assert.equal(ok().ok, true);
    assert.equal(ok({ artistChoice: 'private' }).ok, true, 'a private cloud does not need a public artist choice: the bytes are ciphertext in the owner\'s own account');
    assert.equal(ok({ choice: 'private' }).reason, 'choice_not_ciphertext_copy');
    assert.equal(ok({ choice: undefined }).reason, 'choice_not_ciphertext_copy');
    assert.equal(ok({ ownerPub: '' }).reason, 'owner_pub_missing', 'no trusted key → no verdict, never "trust whoever signed"');
    assert.equal(ok({ record: undefined }).reason, 'consent_record_missing');
    assert.equal(ok({ record: [] }).reason, 'consent_record_missing');
    assert.equal(ok({ record: { ...good, scope: 'everything' } }).reason, 'consent_record_malformed');
    assert.equal(ok({ record: { ...good, consent: 'ohana-swarm-consent/0.1' } }).reason, 'consent_record_malformed', 'a swarm consent is not a cloud consent');
    assert.equal(ok({ provider: 'gdrive' }).reason, 'consent_for_another_provider', 'a yes to S3 is not a yes to Drive');
    assert.equal(ok({ account: 'host/other-bucket' }).reason, 'consent_for_another_account', 'a yes to one bucket is not a yes to another');
    assert.equal(ok({ exposure: 'public-network', artistChoice: 'public' }).reason, 'consent_for_another_exposure', 'a private-cloud yes does not open a public pin');
    assert.equal(ok({ agentRef: 'someone-else' }).reason, 'consent_for_another_agent');
    assert.equal(ok({ record: signCloudConsent({ agentRef: AGENT, provider: 's3', account: 'host/bucket', choice: 'private', ownerKeys: keys }) }).reason, 'consent_not_ciphertext_copy', 'a signed "private" is a signed no');
    assert.equal(ok({ ownerPub: other.publicKey }).reason, 'consent_not_by_owner');
    assert.equal(ok({ record: signCloudConsent({ agentRef: AGENT, provider: 's3', account: 'host/bucket', ownerKeys: other }) }).reason, 'consent_not_by_owner', 'a stranger\'s signature is not consent');
    assert.equal(ok({ record: { ...good, ts: '2099-01-01T00:00:00.000Z' } }).reason, 'consent_signature_invalid', 'one changed field breaks the signature');
    // flip one bit of the DECODED signature and re-encode: ALWAYS a different signature (`sig.slice(0, -2) + 'AA'` could equal the original — the swarm suite's ~1/15 flake)
    assert.equal(ok({ record: { ...good, sig: (() => { const b = Buffer.from(good.sig, 'base64url'); b[0] ^= 1; return b.toString('base64url'); })() } }).reason, 'consent_signature_invalid');
    assert.equal(ok({ record: { ...good, sig: 42 } }).reason, 'consent_signature_invalid');
    // CLOUD-10: ts is signed and, by design, NOT an expiry — the live choice revokes; an owner who wants a yes to age out passes maxAgeDays
    const old = signCloudConsent({ agentRef: AGENT, provider: 's3', account: 'host/bucket', ownerKeys: keys, now: () => '1999-01-01T00:00:00.000Z' });
    assert.equal(ok({ record: old }).ok, true, 'no maxAgeDays: a 1999 record stands (revocation is the live choice)');
    assert.equal(ok({ record: old, maxAgeDays: 365 }).reason, 'consent_expired');
    assert.equal(ok({ maxAgeDays: 365 }).ok, true, 'a fresh record within the age passes');
    const day = 86_400_000; const t = Date.parse(good.ts);
    assert.equal(ok({ maxAgeDays: 30, now: () => t + 30 * day }).ok, true, 'exactly the age passes'); assert.equal(ok({ maxAgeDays: 30, now: () => t + 30 * day + 1 }).reason, 'consent_expired');
    assert.equal(ok({ record: { ...signCloudConsent({ agentRef: AGENT, provider: 's3', account: 'host/bucket', ownerKeys: keys, now: () => 'yesterday-ish' }) }, maxAgeDays: 1 }).reason, 'consent_expired', 'an unreadable ts never passes an age check');
    for (const maxAgeDays of [0, -1, 'soon', NaN]) assert.equal(ok({ maxAgeDays }).reason, 'consent_max_age_malformed', String(maxAgeDays));
    assert.ok(!cloudConsentCanonical(good).includes(good.sig), 'the signature is over the record without itself');
    assert.throws(() => signCloudConsent({ agentRef: AGENT, provider: 's3', account: 'a', ownerKeys: null }), { code: 'bad_keys' });
    assert.throws(() => signCloudConsent({ agentRef: AGENT, provider: 's3', account: 'a', exposure: 'everywhere', ownerKeys: keys }), { code: 'bad_keys' });
  });
  test('on a public-network provider (a public pin) the agent\'s artist_choice must be exactly public — the swarm rule, because a public copy cannot be taken down', () => {
    const keys = owner();
    const good = signCloudConsent({ agentRef: AGENT, provider: 'fileverse', account: 'gnosis/ns', exposure: 'public-network', noTakedownAck: true, ownerKeys: keys });
    const ok = (over = {}) => checkCloudConsent({ record: good, ownerPub: keys.publicKey, agentRef: AGENT, choice: 'ciphertext-copy', provider: 'fileverse', account: 'gnosis/ns', exposure: 'public-network', artistChoice: 'public', ...over });
    assert.equal(ok().ok, true);
    assert.equal(ok({ artistChoice: 'private' }).reason, 'artist_choice_not_public');
    assert.equal(ok({ artistChoice: 'Public' }).reason, 'artist_choice_not_public');
    assert.equal(ok({ artistChoice: undefined }).reason, 'artist_choice_not_public');
    assert.equal(ok({ exposure: 'private-cloud' }).reason, 'consent_for_another_exposure');
  });
});

describe('the adapter on a mem driver — the shared rules', () => {
  test('no consent → consent_required and the driver saw NO call; consent → a ref, the CID of the bytes; uri · place · has · list · copies · describe (never the secret); the gate is live', async () => {
    const d = memDriver(); const keys = owner();
    const gate = gateFor(keys, d, { consent: null });
    const st = createObjectStorage({ driver: d, gate });
    const path = P('chunks/aa.chunk'); const bytes = Buffer.from('ciphertext bytes, as the capsule wrote them');
    await rejectsCode(st.put(path, bytes), 'consent_required');
    gate.consent = signCloudConsent({ agentRef: AGENT, provider: d.kind, account: d.place(), ownerKeys: keys }); gate.choice = 'private';
    const e = await rejectsCode(st.put(path, bytes), 'consent_required'); assert.match(e.message, /choice_not_ciphertext_copy/);
    assert.equal(d.calls.length, 0, 'nothing reached the driver');
    assert.equal(await st.has(path), false); assert.deepEqual(await st.list(''), []); assert.equal(st.uri(path), `memcloud:pending/${path}`);
    assert.equal(st.describe().consent, 'refused:choice_not_ciphertext_copy');
    gate.choice = 'ciphertext-copy';
    const r = await st.put(path, bytes);
    assert.deepEqual(r, { path, bytes: bytes.length, ref: 'obj-1', cid: cidOfBytes(bytes).cid, read_back: true });
    assert.deepEqual(d.calls, [['put', path], ['get', 'obj-1']], 'the put is followed by the second read-back (PAʻA BLOCKER 4) before the copy counts');
    assert.equal(st.uri(path), `memcloud:obj-1#${r.cid}`);
    assert.equal(await st.has(path), true); assert.deepEqual(await st.list(`capsules/${AGENT}`), [path]); assert.deepEqual(await st.list('capsules/other'), []);
    assert.deepEqual(st.copies(), [{ path, ref: 'obj-1', cid: r.cid, bytes: bytes.length }]);
    assert.equal(describeCloudCopies(st)[0], `memcloud:obj-1  cid:${r.cid}  ${bytes.length} B  ${path}`);
    assert.deepEqual(await st.place(), { id: 'memcloud:acct-1' });
    const desc = st.describe();
    assert.deepEqual(desc, { adapter: 'memcloud', driver: 'memcloud', account: 'acct-1', exposure: 'private-cloud', agent_ref: AGENT, consent: 'granted', objects: 1 });
    assert.ok(!JSON.stringify(desc).includes(SECRET) && !JSON.stringify(desc).includes('secret'), 'describe() never carries a credential');
    assert.equal(st.name, 'memcloud'); assert.equal(st.kind, 'memcloud'); assert.equal(createObjectStorage({ driver: d, gate, name: 'home-cloud' }).name, 'home-cloud');
    assert.deepEqual(await st.get(path), bytes);
    // live gate: the choice flips → the NEXT write stops
    gate.choice = 'private';
    await rejectsCode(st.put(P('chunks/bb.chunk'), bytes), 'consent_required');
    assert.equal(d.calls.filter((c) => c[0] === 'put').length, 1);
  });
  test('ciphertext paths only; an object of another agent is refused on this agent\'s consent; path escapes; too large; paused by the owner\'s env; bytes must be bytes', async () => {
    const d = memDriver({ maxBytes: 100 }); const keys = owner();
    const env = {};
    const st = createObjectStorage({ driver: d, gate: gateFor(keys, d), env });
    for (const bad of ['registry.json', 'memory/owner-notes.md', 'capsule/x', 'public/card.json']) await rejectsCode(st.put(bad, Buffer.from('x')), 'ciphertext_only');
    await rejectsCode(st.put('capsules/another-agent/1-cap/chunks/a.chunk', Buffer.from('x')), 'consent_required');
    for (const esc of ['../x', '/abs', 'capsules/a/../b', 'capsules/a/b\u0000c']) await rejectsCode(st.put(esc, Buffer.from('x')), 'path_escape');
    await rejectsCode(st.put(P('chunks/big.chunk'), Buffer.alloc(101)), 'bad_bytes');
    await rejectsCode(st.put(P('chunks/s.chunk'), 'not bytes'), 'bad_bytes');
    env[PAUSE_VAR] = '1';
    await rejectsCode(st.put(P('chunks/p.chunk'), Buffer.from('x')), 'paused');
    env[PAUSE_VAR] = '0';
    await st.put(P('chunks/p.chunk'), Buffer.alloc(100));
    assert.equal(d.calls.filter((c) => c[0] === 'put').length, 1, 'every refusal happened before the driver');
    assert.equal(await st.get('capsules/another-agent/1-cap/chunks/a.chunk'), null);
  });
  test('integrity: altered bytes → integrity (never handed over); a lost object → null (the Reserve tries the next copy); a driver answering non-bytes → get_failed; a path never stored → null without a call', async () => {
    const d = memDriver(); const keys = owner();
    const st = createObjectStorage({ driver: d, gate: gateFor(keys, d) });
    const a = P('chunks/a.chunk'); const b = P('chunks/b.chunk');
    await st.put(a, Buffer.from('aaaa-ciphertext')); await st.put(b, Buffer.from('bbbb-ciphertext'));
    d.flip('obj-1'); await rejectsCode(st.get(a), 'integrity');
    d.store.get('obj-2').bytes = Buffer.from('bbbb-ciphertext-longer'); const e = await rejectsCode(st.get(b), 'integrity'); assert.match(e.message, /length/);
    d.drop('obj-1'); assert.equal(await st.get(a), null); assert.equal(await st.has(a), true, 'has() answers from the index, honestly: it was stored, the provider lost it');
    d.notBytes = true; await rejectsCode(st.get(b), 'get_failed'); d.notBytes = false;
    const before = d.calls.length; assert.equal(await st.get(P('chunks/never.chunk')), null); assert.equal(d.calls.length, before);
  });
  test('driver failures: a driver that throws a plain Error → put_failed/get_failed naming the error\'s NAME only (its message may echo a request, headers included); a driver\'s own ReserveError passes through; no ref → put_failed, nothing indexed', async () => {
    const d = memDriver(); const keys = owner();
    const st = createObjectStorage({ driver: d, gate: gateFor(keys, d) });
    d.fail = Object.assign(new Error(`boom with Authorization: Bearer ${SECRET}`), { name: 'ProviderError' });
    let e = await rejectsCode(st.put(P('chunks/a.chunk'), Buffer.from('x')), 'put_failed');
    assert.ok(!e.message.includes(SECRET) && e.message.includes('ProviderError'), e.message);
    await st.put; d.fail = null; await st.put(P('chunks/a.chunk'), Buffer.from('x')); d.fail = new Error('x');
    e = await rejectsCode(st.get(P('chunks/a.chunk')), 'get_failed'); assert.equal(e.message, 'memcloud download failed (Error)');
    d.fail = Object.assign(new Error('token bad'), { name: 'ReserveError', code: 'cloud_auth' }); Object.setPrototypeOf(d.fail, (await import('../src/util.mjs')).ReserveError.prototype);
    await rejectsCode(st.put(P('chunks/b.chunk'), Buffer.from('x')), 'cloud_auth');
    d.fail = null; d.badRef = '';
    await rejectsCode(st.put(P('chunks/c.chunk'), Buffer.from('x')), 'put_failed');
    assert.equal(await st.has(P('chunks/c.chunk')), false);
    d.badRef = 'x'.repeat(3000); await rejectsCode(st.put(P('chunks/c.chunk'), Buffer.from('x')), 'put_failed');
  });
  test('the index is plain JSON the owner keeps: written, read back, used by a NEW adapter on the same driver; an edited entry is refused at start; own keys only', async () => {
    const d = memDriver(); const keys = owner();
    const st = createObjectStorage({ driver: d, gate: gateFor(keys, d) });
    await st.put(P('capsule.sig'), Buffer.from('sig-bytes')); await st.put(P('chunks/c1.chunk'), Buffer.alloc(5000, 7));
    const file = join(await makeTmp('cloud-index-'), 'cloud-index.json');
    await writeFile(file, JSON.stringify(st.index, null, 2) + '\n', { mode: 0o600 });
    const saved = JSON.parse(await readFile(file, 'utf8'));
    const again = createObjectStorage({ driver: d, gate: gateFor(keys, d), index: saved });
    assert.deepEqual(await again.get(P('capsule.sig')), Buffer.from('sig-bytes')); assert.deepEqual(await again.get(P('chunks/c1.chunk')), Buffer.alloc(5000, 7));
    assert.deepEqual(await again.list(P().slice(0, -1)), [P('capsule.sig'), P('chunks/c1.chunk')].sort());
    assert.equal(again.describe().objects, 2);
    const edit = (path, change) => { const copy = JSON.parse(JSON.stringify(saved)); change(copy[path]); return copy; };
    for (const [why, idx] of [
      ['a CID that is not the sha-256\'s', edit(P('chunks/c1.chunk'), (e) => { e.cid = cidOfBytes(Buffer.from('x')).cid; })],
      ['a sha-256 that is not hex', edit(P('chunks/c1.chunk'), (e) => { e.sha256 = 'zz'.repeat(32); })],
      ['a negative size', edit(P('chunks/c1.chunk'), (e) => { e.bytes = -1; })],
      ['a size above the driver limit', edit(P('chunks/c1.chunk'), (e) => { e.bytes = 2 * 1024 * 1024; })],
      ['an empty ref', edit(P('capsule.sig'), (e) => { e.ref = ''; })],
      ['a ref with a control character', edit(P('capsule.sig'), (e) => { e.ref = 'a\nb'; })],
      ['an entry that is not an object', { [P('x')]: 'x' }],
      ['an escaping path', { '../x': saved[P('capsule.sig')] }],
    ]) assert.throws(() => createObjectStorage({ driver: d, gate: gateFor(keys, d), index: idx }), (e) => ['bad_index', 'path_escape'].includes(e.code), why);
    for (const bad of [[], 'x', null]) assert.throws(() => createObjectStorage({ driver: d, gate: gateFor(keys, d), index: bad }), { code: 'bad_adapter' });
    const n = d.calls.length;
    assert.equal(await again.get('__proto__'), null); assert.equal(await again.get('constructor'), null); assert.equal(await again.has('toString'), false);
    assert.equal(again.uri('__proto__'), 'memcloud:pending/__proto__'); assert.equal(d.calls.length, n, 'a prototype member is not a stored copy and never reaches the driver');
  });
  test('the driver contract is checked: kind, exposure, the four methods, limits, place(); a driver with a delete-shaped method is refused (law L5); the adapter itself has no delete; the gate and env are checked', () => {
    const keys = owner();
    const good = memDriver();
    assert.equal(assertObjectDriver(good), good);
    const broken = (over) => { const d = memDriver(); Object.assign(d, over); return d; };
    for (const [why, d] of [
      ['no kind', broken({ kind: undefined })], ['bad kind', broken({ kind: 'S3 Bucket' })], ['bad exposure', broken({ exposure: 'public' })],
      ['no putObject', broken({ putObject: undefined })], ['no getObject', broken({ getObject: 'x' })], ['headObject not a function', broken({ headObject: 'x' })],
      ['no limits', broken({ limits: null })], ['zero limit', broken({ limits: { maxBytes: 0 } })], ['place not a string', broken({ place: () => 42 })], ['place empty', broken({ place: () => '' })],
      ['delete()', broken({ delete: async () => {} })], ['deleteObject()', broken({ deleteObject: async () => {} })], ['remove()', broken({ remove: async () => {} })],
    ]) assert.throws(() => createObjectStorage({ driver: d, gate: gateFor(keys, good) }), { code: 'bad_adapter' }, why);
    assert.throws(() => createObjectStorage({ driver: good }), { code: 'bad_adapter' });
    assert.throws(() => createObjectStorage({ driver: good, gate: gateFor(keys, good), env: 'x' }), { code: 'bad_adapter' });
    const st = createObjectStorage({ driver: good, gate: gateFor(keys, good) });
    for (const verb of ['delete', 'remove', 'unlink', 'rm', 'purge', 'deleteObject']) assert.equal(st[verb], undefined, `no ${verb}() on the adapter`);
    assert.equal(st.exposure, 'private-cloud');
  });
  test('a public-network driver: the adapter refuses until artist_choice is public AND the consent names public-network', async () => {
    const d = memDriver({ kind: 'pubpin', exposure: 'public-network' }); const keys = owner();
    const gate = gateFor(keys, d, { artistChoice: 'private' });
    const st = createObjectStorage({ driver: d, gate });
    let e = await rejectsCode(st.put(P('chunks/a.chunk'), Buffer.from('x')), 'consent_required'); assert.match(e.message, /artist_choice_not_public/);
    gate.artistChoice = 'public'; gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'pubpin', account: 'acct-1', exposure: 'private-cloud', ownerKeys: keys });
    e = await rejectsCode(st.put(P('chunks/a.chunk'), Buffer.from('x')), 'consent_required'); assert.match(e.message, /consent_for_another_exposure/);
    gate.consent = signCloudConsent({ agentRef: AGENT, provider: 'pubpin', account: 'acct-1', exposure: 'public-network', noTakedownAck: true, ownerKeys: keys });
    assert.equal((await st.put(P('chunks/a.chunk'), Buffer.from('x'))).ref, 'obj-1');
    assert.equal(st.describe().exposure, 'public-network');
  });
});

describe('drivers/http.mjs — the one place a driver reaches the network', () => {
  test('checkOrigin: https anywhere, http only to a loopback host, origin only', () => {
    assert.equal(checkOrigin('https://s3.example.test'), 'https://s3.example.test');
    assert.equal(checkOrigin('https://s3.example.test/'), 'https://s3.example.test');
    assert.equal(checkOrigin('http://127.0.0.1:9000'), 'http://127.0.0.1:9000');
    assert.equal(checkOrigin('http://localhost:9000'), 'http://localhost:9000');
    assert.equal(checkOrigin('http://[::1]:9000'), 'http://[::1]:9000');
    const userinfo = ['https://user:', 'pw@s3.example.test'].join(''); // a URL with user info, built in two halves so the L18 lint does not read a credential in this file
    for (const bad of ['http://s3.example.test', 'https://s3.example.test/bucket', 'https://s3.example.test/?x=1', 'https://s3.example.test/#f', userinfo, 'ftp://x', 'not a url', '', null]) assert.throws(() => checkOrigin(bad), { code: 'bad_adapter' }, String(bad));
    assert.ok(sameOrigin('https://a.test/x?y', 'https://a.test')); assert.ok(!sameOrigin('https://b.test/x', 'https://a.test')); assert.ok(!sameOrigin('nope', 'https://a.test'));
  });
  test('request(): refuses a URL off the configured origin WITHOUT calling fetch; passes redirect: "manual"; a thrown fetch becomes `network` with the error name only; problem() cuts and cleans a body', async () => {
    const seen = [];
    const fakeFetch = async (url, init) => { seen.push([url, init]); return new Response('ok'); };
    await request(fakeFetch, 'https://a.test', 'https://a.test/v1/x', { method: 'GET', headers: { authorization: 'Bearer t' } });
    assert.equal(seen.length, 1); assert.equal(seen[0][1].redirect, 'manual'); assert.equal(seen[0][1].method, 'GET');
    await assert.rejects(() => request(fakeFetch, 'https://a.test', 'https://evil.test/v1/x', {}), { code: 'bad_adapter' });
    await assert.rejects(() => request(fakeFetch, 'https://a.test', 'https://a.test.evil.test/x', {}), { code: 'bad_adapter' });
    assert.equal(seen.length, 1, 'the off-origin requests never reached fetch');
    const e = await rejectsCode(request(async () => { throw Object.assign(new TypeError('fetch failed: Authorization leaked here'), { code: 'ECONNREFUSED' }); }, 'https://a.test', 'https://a.test/x', {}), 'network');
    assert.ok(e.message.includes('ECONNREFUSED') && !e.message.includes('Authorization'));
    await assert.rejects(() => request('not a function', 'https://a.test', 'https://a.test/x', {}), { code: 'bad_adapter' });
    assert.equal(await problem(new Response('x'.repeat(1000) + '\u0007')), 'x'.repeat(400));
    assert.equal(await problem(new Response('a\u0000b')), 'a b');
  });
  test('TIMEOUT (PAʻA CLOUD-4): every request carries an AbortSignal.timeout and is RACED against it — a fetch that never answers (and ignores the signal) is `timeout` within the limit, not a hung rest; the default is 30 s; a bad timeoutMs is bad_adapter', async () => {
    assert.equal(DEFAULT_TIMEOUT_MS, 30_000);
    let signalSeen = null;
    const never = (_url, init) => { signalSeen = init.signal; return new Promise(() => {}); };
    const t0 = Date.now();
    const e = await rejectsCode(request(never, 'https://a.test', 'https://a.test/x', { timeoutMs: 80 }), 'timeout');
    const took = Date.now() - t0;
    assert.ok(took < 2000, `answered in ${took} ms`); assert.match(e.message, /80 ms/);
    assert.ok(signalSeen instanceof AbortSignal, 'the signal was handed to fetch'); assert.equal(signalSeen.aborted, true);
    const rejecting = (_url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason)));
    await rejectsCode(request(rejecting, 'https://a.test', 'https://a.test/x', { timeoutMs: 20 }), 'timeout');
    for (const timeoutMs of [0, -5, 1.5, '30', NaN, 3_600_001]) await assert.rejects(() => request(async () => new Response('x'), 'https://a.test', 'https://a.test/x', { timeoutMs }), { code: 'bad_adapter' }, String(timeoutMs));
    for (const bad of [0, -1, '1', null]) assert.throws(() => checkTimeout(bad), { code: 'bad_adapter' });
    assert.equal(checkTimeout(1), 1);
    // a driver passes its own number through (the s3 driver here; the others are built the same way and tested in their suites)
    const { createS3Driver } = await import('../src/adapters/drivers/s3.mjs');
    const slow = createS3Driver({ endpoint: 'https://s3.example.test', bucket: 'b-ok', credentials: { accessKeyId: 'FAKEKEYID00000000001', secretAccessKey: 'fake-secret-access-key-' + 'q'.repeat(17) }, timeoutMs: 50, fetchImpl: never });
    const t1 = Date.now(); await rejectsCode(slow.getObject(P('chunks/a.chunk')), 'timeout'); assert.ok(Date.now() - t1 < 2000);
    assert.throws(() => createS3Driver({ endpoint: 'https://s3.example.test', bucket: 'b-ok', credentials: { accessKeyId: 'FAKEKEYID00000000001', secretAccessKey: 'fake-secret-access-key-' + 'q'.repeat(17) }, timeoutMs: 0 }), { code: 'bad_adapter' });
  });
  test('SIZE CAP (CLOUD-4): a content-length above maxBytes is refused `too_large` BEFORE one byte of the body is read; a body WITHOUT a length is read as a stream that stops at cap + 1; a body within the cap comes back whole; every driver GET is capped at its maxBytes', async () => {
    let pulled = 0;
    const huge = () => new Response(new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(1024)); } }, { highWaterMark: 0 }), { status: 200, headers: { 'content-length': String(10 ** 12) } }); // highWaterMark 0: pull() runs only when someone reads
    const e = await rejectsCode(request(async () => huge(), 'https://a.test', 'https://a.test/x', { maxBytes: 1024 }), 'too_large');
    assert.equal(pulled, 0, 'refused on the header alone — the body stream was never pulled'); assert.match(e.message, /1024 bytes/);
    const res = await request(async () => huge(), 'https://a.test', 'https://a.test/x', {});
    assert.equal(pulled, 0, 'without a cap request() reads nothing either'); assert.equal(await readBody(res, 1024).then(() => 'read', (x) => x.code), 'too_large', 'readBody checks the header again');
    // no content-length: the stream is capped as it arrives
    let chunks = 0;
    const endless = () => new Response(new ReadableStream({ pull(c) { chunks++; c.enqueue(new Uint8Array(1000)); } }, { highWaterMark: 0 }), { status: 200 });
    const r2 = await request(async () => endless(), 'https://a.test', 'https://a.test/x', { maxBytes: 4096 });
    await rejectsCode(readBody(r2, 4096), 'too_large');
    assert.ok(chunks >= 5 && chunks <= 7, `stopped right after the cap (${chunks} chunks of 1000 for a 4096 cap)`);
    // within the cap: the bytes, whole, as a fresh Buffer
    const body = Buffer.from('ciphertext-of-the-right-size');
    const ok = await request(async () => new Response(body, { status: 200 }), 'https://a.test', 'https://a.test/x', { maxBytes: 64 });
    assert.deepEqual(await readBody(ok, 64), body);
    assert.deepEqual(await readBody(new Response(body, { status: 200, headers: { 'content-length': String(body.length) } }), body.length), body, 'exactly the cap passes');
    assert.deepEqual(await readBody(new Response(null, { status: 200 }), 0), Buffer.alloc(0), 'an empty body');
    for (const bad of [-1, 1.5, '5']) { await assert.rejects(() => readBody(new Response('x'), bad), { code: 'bad_adapter' }); await assert.rejects(() => request(async () => new Response('x'), 'https://a.test', 'https://a.test/x', { maxBytes: bad }), { code: 'bad_adapter' }); }
    assert.equal(contentLength(new Response('x', { headers: { 'content-length': '12' } })), 12); assert.equal(contentLength(new Response('x', { headers: { 'content-length': 'many' } })), null); assert.equal(contentLength({ headers: new Headers() }), null);
    // the drivers: a GET answered with a huge content-length is refused by each before reading (s3 · gdrive · fileverse — notion reads JSON block lists, not a byte body)
    const { createS3Driver } = await import('../src/adapters/drivers/s3.mjs'); const { createGDriveDriver } = await import('../src/adapters/drivers/gdrive.mjs'); const { createFileverseDriver } = await import('../src/adapters/drivers/fileverse.mjs');
    const hugeFetch = async () => huge();
    const s3 = createS3Driver({ endpoint: 'https://s3.example.test', bucket: 'b-ok', credentials: { accessKeyId: 'FAKEKEYID00000000001', secretAccessKey: 'fake-secret-access-key-' + 'q'.repeat(17) }, maxBytes: 4096, fetchImpl: hugeFetch });
    await rejectsCode(s3.getObject(P('chunks/a.chunk')), 'too_large');
    const gd = createGDriveDriver({ folderId: 'folder-ohana-0001', tokenProvider: async () => 'ya29.' + 'g'.repeat(40), maxBytes: 4096, fetchImpl: hugeFetch });
    await rejectsCode(gd.getObject('f_abcdefghij'), 'too_large');
    const cid = cidOfBytes(Buffer.from('x')).cid; const portal = '0x' + 'ab'.repeat(20);
    const fv = createFileverseDriver({ client: { async create() {}, async getFile() { return { portal: { portalAddress: portal }, contentIpfsHash: 'ipfs://' + cid }; } }, gatewayBase: 'https://gw.example.test', portalAddress: portal, namespace: 'ns', maxBytes: 4096, fetchImpl: hugeFetch });
    await rejectsCode(fv.getObject(`${portal}/1/${cid}`), 'too_large');
    assert.equal(pulled, 0, 'no driver read a byte of a refused body');
  });
});

describe('the Reserve on a cloud copy + mem (spec §8 shapes): rest writes every ciphertext object with consent; a wake restores from the cloud copy alone; tamper quarantines; loss falls through', () => {
  const FREE = { prices: { in_per_mtok_cents: 0, out_per_mtok_cents: 0 } };
  async function world(gate, driver, extra = {}) {
    let st;
    const w = await makeWorld({ plainKeys: true, openaiOptions: FREE, ...extra, storageOverride: () => { st = createCountingStorage(createObjectStorage({ driver, gate }), { name: 'counting:cloud' }); return extra.alone ? [st] : [st, createMemStorage({ id: 'mem-beside-cloud' })]; } });
    worlds.push(w); w.st = st;
    gate.agentRef = w.ref; gate.ownerPub = w.ownerKeys.publicKey; gate.consent = signCloudConsent({ agentRef: w.ref, provider: driver.kind, account: driver.place(), exposure: driver.exposure, ...(driver.exposure === 'public-network' ? { noTakedownAck: true } : {}), ownerKeys: w.bundle.owner });
    return w;
  }
  test('with consent: every object of the capsule is at the driver, each with the CID of what the driver holds; a wake restores from the cloud copy alone; the receipt names an opaque uri; the chain verifies', async () => {
    const d = memDriver(); const gate = { choice: 'ciphertext-copy' };
    const w = await world(gate, d);
    const rest = await w.reserve.rest('aria');
    assert.ok(rest.copies.every((c) => c.ok), JSON.stringify(rest.copies));
    const copy = rest.copies.find((c) => c.adapter === 'counting:cloud');
    assert.match(copy.uri, /^memcloud:obj-\d+#bafkrei[a-z2-7]+$/); assert.ok(!copy.uri.includes('acct-1'), 'opaque: never the account');
    const objects = w.st.inner.copies();
    assert.ok(objects.length >= 4, 'chunks + manifest.enc + capsule.sig + capsule.json');
    for (const o of objects) { const held = d.store.get(o.ref); assert.ok(held, o.path); assert.equal(cidOfBytes(held.bytes).cid, o.cid); assert.ok(o.path.startsWith(`capsules/${w.ref}/`)); }
    const mem = w.storage[1]; for (const k of [...mem._files.keys()]) mem._files.delete(k);
    const out = await w.reserve.wake(wakeA(w, { session: 's-cloud' }));
    assert.equal(out.receipt.wake.hydrate, 'project'); assert.ok(out.receipt.detail.restore.files_restored > 0);
    assert.ok(w.st.gets().length > 0, 'the restore read from the cloud adapter');
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
    assert.equal(JSON.stringify(w.reserve.publicView()).includes(w.ref), false, 'the public view names no agent_ref');
  });
  test('without consent: the cloud copy is put_failed, no call reached the driver, and the Reserve still rests on the copy that is allowed', async () => {
    const d = memDriver(); const gate = { choice: 'private' };
    const w = await world(gate, d);
    const rest = await w.reserve.rest('aria');
    const c = rest.copies.find((x) => x.adapter === 'counting:cloud');
    assert.equal(c.ok, false); assert.equal(c.class, 'put_failed');
    assert.equal(d.calls.length, 0, 'the gate is before the wire');
    assert.ok(rest.copies.find((x) => x.adapter !== 'counting:cloud').ok);
  });
  test('a tampered cloud-only copy QUARANTINES (the adapter\'s integrity refusal is a tampered copy, spec §8); a lost cloud copy falls through to the next copy', async () => {
    const policy = { rest: { idle_s: 600, min_copies: 1, reclaim: 'owner-approved' } };
    const d = memDriver(); const gate = { choice: 'ciphertext-copy' };
    const w = await world(gate, d, { alone: true, policy });
    await w.reserve.rest('aria');
    for (const o of w.st.inner.copies().filter((x) => x.path.includes('/chunks/'))) d.flip(o.ref);
    await assert.rejects(() => w.reserve.wake(wakeA(w)), (e) => e.code === 'quarantined' && e.details.receipt.type === 'quarantined');
    assert.equal(w.reserve.state('aria'), 'quarantined');
    const d2 = memDriver(); const gate2 = { choice: 'ciphertext-copy' };
    const w2 = await world(gate2, d2);
    await w2.reserve.rest('aria');
    for (const o of w2.st.inner.copies()) d2.drop(o.ref);
    const out = await w2.reserve.wake(wakeA(w2));
    assert.deepEqual(out.receipt.copies.map((c) => c.ok), [false, true]);
    assert.equal(w2.reserve.state('aria'), 'active');
  });
});

describe('mutation twins — break one line in a throw-away copy, the same property goes red', () => {
  async function mutant(file, from, to, entry = 'adapters/storage-object.mjs') {
    const root = await makeTmp('cloud-mutant-');
    await mkdir(join(root, 'packages', 'reserve'), { recursive: true });
    await cp(join(ROOT, 'src'), join(root, 'packages', 'reserve', 'src'), { recursive: true });
    await symlink(join(ROOT, '..', 'capsule-core'), join(root, 'packages', 'capsule-core'));
    const p = join(root, 'packages', 'reserve', 'src', file);
    const src = await readFile(p, 'utf8');
    assert.equal(src.split(from).length - 1, 1, `mutation target must occur exactly once: ${from.slice(0, 70)}`);
    await writeFile(p, src.replace(from, () => to));
    return import(pathToFileURL(join(root, 'packages', 'reserve', 'src', entry)).href);
  }
  const keys = owner();
  const rec = (o = {}) => signCloudConsent({ agentRef: AGENT, provider: 'memcloud', account: 'acct-1', ownerKeys: keys, ...o });
  const base = { ownerPub: keys.publicKey, agentRef: AGENT, choice: 'ciphertext-copy', provider: 'memcloud', account: 'acct-1', exposure: 'private-cloud' };
  test('twin 1: drop the live-choice check → an agent flipped to private would still be copied (red)', async () => {
    const m = await mutant('adapters/storage-object.mjs', "if (choice !== CLOUD_COPY_CHOICE) return { ok: false, reason: 'choice_not_ciphertext_copy' };", '');
    assert.equal(m.checkCloudConsent({ ...base, record: rec(), choice: 'private' }).ok, true, 'mutant lets it through');
    assert.equal(checkCloudConsent({ ...base, record: rec(), choice: 'private' }).ok, false);
  });
  test('twin 2: trust the record\'s own owner_pub → a stranger\'s signature would pass (red)', async () => {
    // the owner match lives in consent-sig.mjs since the pq lane (one judge for the three gates); the harness copies the whole src/, so the shared file is the target
    const m = await mutant('consent-sig.mjs', 'const m = consentOwnerMatches(anchor, record);', 'const m = { ok: true, legacy: false };');
    const stranger = owner();
    const forged = signCloudConsent({ agentRef: AGENT, provider: 'memcloud', account: 'acct-1', ownerKeys: stranger });
    assert.equal(m.checkCloudConsent({ ...base, record: forged }).ok, true, 'mutant lets it through');
    assert.equal(checkCloudConsent({ ...base, record: forged }).reason, 'consent_not_by_owner');
  });
  test('twin 3: drop the account check → a yes to one bucket would open every bucket of that provider (red)', async () => {
    const m = await mutant('adapters/storage-object.mjs', "if (record.account !== account) return { ok: false, reason: 'consent_for_another_account' };", '');
    assert.equal(m.checkCloudConsent({ ...base, record: rec(), account: 'acct-other' }).ok, true, 'mutant lets it through');
    assert.equal(checkCloudConsent({ ...base, record: rec(), account: 'acct-other' }).reason, 'consent_for_another_account');
  });
  test('twin 4: drop the public-network rule → a private agent would be pinned publicly (red)', async () => {
    const m = await mutant('adapters/storage-object.mjs', "if (exposure === 'public-network' && artistChoice !== 'public') return { ok: false, reason: 'artist_choice_not_public' };", '');
    const pub = rec({ exposure: 'public-network', noTakedownAck: true });
    assert.equal(m.checkCloudConsent({ ...base, record: pub, exposure: 'public-network', artistChoice: 'private' }).ok, true, 'mutant lets it through');
    assert.equal(checkCloudConsent({ ...base, record: pub, exposure: 'public-network', artistChoice: 'private' }).reason, 'artist_choice_not_public');
  });
  test('twin 5: drop the re-hash in get() → altered bytes would be handed to the Reserve (red)', async () => {
    const m = await mutant('adapters/storage-object.mjs', "if (cidOfBytes(out).sha256 !== e.sha256) throw new ReserveError('integrity', `${kind} copy does not hash to the CID it was stored under`);", '');
    const d = memDriver();
    const st = m.createObjectStorage({ driver: d, gate: gateFor(keys, d) });
    await st.put(P('chunks/a.chunk'), Buffer.from('ciphertext')); d.flip('obj-1');
    assert.equal((await st.get(P('chunks/a.chunk'))).length, 10, 'mutant returns the altered bytes');
    const real = createObjectStorage({ driver: d, gate: gateFor(keys, d), index: JSON.parse(JSON.stringify(st.index)) });
    await rejectsCode(real.get(P('chunks/a.chunk')), 'integrity');
  });
  test('twin 6: drop the agent-of-the-path check → an object of ANOTHER agent would ride on this agent\'s consent (red)', async () => {
    const m = await mutant('adapters/storage-object.mjs', "if (p.split('/')[1] !== gate.agentRef) throw new ReserveError('consent_required', 'no cloud copy without the owner\\'s consent (object belongs to another agent)');", '');
    const d = memDriver();
    const st = m.createObjectStorage({ driver: d, gate: gateFor(keys, d) });
    assert.equal((await st.put('capsules/another-agent/1/x', Buffer.from('x'))).ref, 'obj-1', 'mutant copies another agent');
    await rejectsCode(createObjectStorage({ driver: d, gate: gateFor(keys, d) }).put('capsules/another-agent/1/x', Buffer.from('x')), 'consent_required');
  });
  test('twin 7: drop the origin check in http.mjs → a URL from data would be fetched (red)', async () => {
    const m = await mutant('adapters/drivers/http.mjs', "if (!sameOrigin(url, origin)) throw new ReserveError('bad_adapter', 'cloud driver: a request left the configured endpoint — refused');", '', 'adapters/drivers/http.mjs');
    let called = 0; const f = async () => { called++; return new Response('x'); };
    await m.request(f, 'https://a.test', 'https://evil.test/x', {});
    assert.equal(called, 1, 'mutant fetched an off-origin URL');
  });
  test('twin 8: drop the second read-back → a gateway that kept other bytes (or nothing) would still be counted as a copy (red)', async () => {
    const m = await mutant('adapters/storage-object.mjs', "if (!(back instanceof Uint8Array) || back.length !== b.length || cidOfBytes(Buffer.from(back)).sha256 !== sha256) throw new ReserveError('put_failed', `${kind} put: the read-back GET did not return the bytes sent — the copy is not counted`);", '');
    const lying = () => { const d = memDriver(); const put = d.putObject.bind(d); d.putObject = async (k, b) => { const r = await put(k, b); d.flip(r.ref); return r; }; return d; };
    const d1 = lying(); const st = m.createObjectStorage({ driver: d1, gate: gateFor(keys, d1) });
    assert.equal((await st.put(P('chunks/a.chunk'), Buffer.from('ciphertext'))).ref, 'obj-1', 'mutant counts the altered copy');
    const d2 = lying();
    await rejectsCode(createObjectStorage({ driver: d2, gate: gateFor(keys, d2) }).put(P('chunks/a.chunk'), Buffer.from('ciphertext')), 'put_failed');
  });
});

describe('the second read-back (23 Dec 2026, PAʻA BLOCKER 4 in its cloud shape): a put counts only after HEAD + GET return the bytes sent', () => {
  const keys = owner();
  test('altered, truncated or lost bytes after the put → put_failed, nothing indexed; HEAD with another size or sha → put_failed before the GET', async () => {
    const altered = memDriver(); const put = altered.putObject.bind(altered); altered.putObject = async (k, b) => { const r = await put(k, b); altered.flip(r.ref); return r; };
    const st = createObjectStorage({ driver: altered, gate: gateFor(keys, altered) });
    const e = await rejectsCode(st.put(P('chunks/a.chunk'), Buffer.from('ciphertext')), 'put_failed'); assert.match(e.message, /read-back GET did not return the bytes sent/);
    assert.equal(await st.has(P('chunks/a.chunk')), false, 'not indexed, not countable');
    const lost = memDriver(); const put2 = lost.putObject.bind(lost); lost.putObject = async (k, b) => { const r = await put2(k, b); lost.drop(r.ref); return r; };
    const e2 = await rejectsCode(createObjectStorage({ driver: lost, gate: gateFor(keys, lost) }).put(P('chunks/a.chunk'), Buffer.from('ciphertext')), 'put_failed'); assert.match(e2.message, /read-back HEAD/);
    const wrongHead = memDriver(); wrongHead.headObject = async () => ({ bytes: 1, sha256: 'ab'.repeat(32) });
    const e3 = await rejectsCode(createObjectStorage({ driver: wrongHead, gate: gateFor(keys, wrongHead) }).put(P('chunks/a.chunk'), Buffer.from('ciphertext')), 'put_failed'); assert.match(e3.message, /read-back HEAD/);
    assert.deepEqual(wrongHead.calls.map((c) => c[0]), ['put'], 'no GET after a HEAD that disagrees');
    const noHead = memDriver(); noHead.headObject = undefined;
    const r = await createObjectStorage({ driver: noHead, gate: gateFor(keys, noHead) }).put(P('chunks/a.chunk'), Buffer.from('ciphertext'));
    assert.equal(r.read_back, true); assert.deepEqual(noHead.calls.map((c) => c[0]), ['put', 'get'], 'without HEAD the GET alone is the read-back');
  });
  test('readBack: false is explicit and visible (the result says so); anything else than a boolean is refused', async () => {
    const d = memDriver(); const st = createObjectStorage({ driver: d, gate: gateFor(keys, d), readBack: false });
    const r = await st.put(P('chunks/a.chunk'), Buffer.from('ciphertext')); assert.equal(r.read_back, false); assert.deepEqual(d.calls.map((c) => c[0]), ['put']);
    assert.throws(() => createObjectStorage({ driver: d, gate: gateFor(keys, d), readBack: 'yes' }), { code: 'bad_adapter' });
  });
});
