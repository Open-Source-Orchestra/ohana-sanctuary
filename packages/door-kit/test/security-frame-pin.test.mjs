// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// HARDENING (task X) · PAʻA finding DOOR-6: the CDN frame tag had no Subresource Integrity and loaded an UNVERSIONED frames.js. Whoever controls or compromises
// the CDN runs arbitrary code on every fork's every page — including silently re-routing gifts, which would undo law L21 for all forks at once.
// The fix, in the two halves the kit can do today:
//   1 · `frame.pin` {version, integrity}: a CDN door can pin a versioned path with the file's SRI hash and `crossorigin` (the owner states the hash; the kit never guesses
//       one for a file it does not hold — the CDN publishes versioned paths when the frames owner chooses to);
//   2 · SAFE BY DEFAULT: `ohana init` now vendors the hash-checked copy (no third-party code at page load at all); the CDN is an explicit choice, and an unpinned CDN door
//       gets a doctor warning that says what to do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { PKG, tmp, cli, ALEX, read } from './helpers.mjs';
import { validateConfig } from '../src/kit/config.mjs';
import { buildKit } from '../src/kit/build.mjs';
import { buildFrameTag, framePaths } from '../src/kit/dataset.mjs';
import { buildDoctorChecks } from '../src/kit/doctor.mjs';
import { FRAMES_CDN } from '../src/kit/constants.mjs';
import { FRAMES_RELEASES } from '../src/kit/frames-data.mjs';

const sri = (text) => 'sha256-' + createHash('sha256').update(text).digest('base64');
const JS = readFileSync(join(PKG, 'vendor/frames/frames.js'), 'utf8');
const PIN = { version: '0.1.11', integrity: sri(JS) };
const raw = (frame = {}) => ({ spec: 'ohana-door/0.1', site: { name: 'Alex Door', origin: 'https://alex.example.org' }, owner: { name: 'Alex' }, frame: { host: 'cdn', ...frame } });
const cfg = (frame) => validateConfig(raw(frame)).config;

test('DOOR-6: a pinned CDN door loads a VERSIONED frames.js with its SRI hash and crossorigin="anonymous"; the dataset extends the versioned base; the page tag says so', () => {
  const c = cfg({ pin: PIN });
  const p = framePaths(c);
  assert.equal(p.src, FRAMES_CDN + '/v0.1.11/frames.js');
  assert.equal(p.parentUrl, FRAMES_CDN + '/v0.1.11/frames/minimal.json');
  assert.equal(p.integrity, PIN.integrity);
  const tag = buildFrameTag(c);
  assert.equal(tag, '<script src="' + FRAMES_CDN + '/v0.1.11/frames.js" integrity="' + PIN.integrity + '" crossorigin="anonymous" data-frame="/frames/doors/alex.example.org.json" defer></script>');
  const b = buildKit(raw({ pin: PIN }), { level: 1, existing: new Map([['index.html', '<!doctype html><html><body><p>x</p></body></html>']]) });
  assert.equal(b.ok, true, JSON.stringify(b.errors));
  assert.ok(b.files.get('index.html').includes(tag));
  assert.equal(JSON.parse(b.files.get('frames/doors/alex.example.org.json')).extends, FRAMES_CDN + '/v0.1.11/frames/minimal.json');
  // unpinned: today's behaviour, unchanged and now WARNED about
  const u = framePaths(cfg({}));
  assert.equal(u.src, FRAMES_CDN + '/frames.js');
  assert.equal(u.integrity, undefined);
  assert.ok(!/integrity=/.test(buildFrameTag(cfg({}))), 'no hash is invented for an unversioned file: the CDN deploys new versions in place');
  // a second run changes nothing
  const again = buildKit(raw({ pin: PIN }), { level: 1, existing: new Map([...b.files, ['index.html', b.files.get('index.html')]]) });
  assert.equal(again.files.get('index.html'), b.files.get('index.html'));
});

test('DOOR-6: the pin is validated — both fields, x.y.z, a real sha256 SRI string, and only for the CDN (vendored copies are pinned by the kit; your own host publishes its own paths)', () => {
  assert.equal(validateConfig(raw({ pin: PIN })).ok, true);
  for (const [label, pin] of [
    ['no integrity', { version: '0.1.11' }], ['no version', { integrity: PIN.integrity }],
    ['a short hash', { version: '0.1.11', integrity: 'sha256-abc' }], ['sha512', { version: '0.1.11', integrity: 'sha512-' + 'A'.repeat(86) + '==' }],
    ['a path trick in the version', { version: '../../x', integrity: PIN.integrity }], ['a v prefix', { version: 'v0.1.11', integrity: PIN.integrity }],
    ['extra fields', { version: '0.1.11', integrity: PIN.integrity, src: 'https://evil.example/frames.js' }],
    ['a quote in the hash', { version: '0.1.11', integrity: PIN.integrity.slice(0, 20) + '"' + PIN.integrity.slice(21) }],
  ]) assert.equal(validateConfig(raw({ pin })).ok, false, label);
  for (const host of ['vendored', 'https://frames.alex.example.org']) {
    const v = validateConfig(raw({ host, pin: PIN }));
    assert.equal(v.ok, false, host);
    assert.ok(v.errors.some((e) => e.path === '/frame/pin' && e.code === 'pin-needs-cdn'), JSON.stringify(v.errors));
  }
});

test('DOOR-6 (doctor): an unpinned CDN door gets a plain warning (exit stays 0); a pin whose hash the kit knows for that version passes; a pin it cannot vouch for is a warning that says the owner vouches for it', () => {
  const files = (frame) => { const r = raw(frame); const b = buildKit(r, { level: 1, existing: new Map([['index.html', '<!doctype html><html><body><p>x</p></body></html>']]), today: '2026-11-28' }); assert.equal(b.ok, true, JSON.stringify(b.errors)); return new Map([['index.html', b.files.get('index.html')], ...b.files]); };
  const find = (res) => res.find((x) => x.id === 'frame.cdn-pin');
  const none = find(buildDoctorChecks(files({}), { today: '2026-11-28' }));
  assert.equal(none.status, 'warn');
  assert.match(none.message, /whatever frames\.js the CDN serves today/);
  assert.match(none.details.join(' '), /--frames vendored/);
  // a pin the kit can match: the kit's own release (the version label + hash of the vendored build)
  const rel = FRAMES_RELEASES[0];
  const known = find(buildDoctorChecks(files({ pin: { version: rel.version, integrity: 'sha256-' + Buffer.from(rel.files['frames.js'], 'hex').toString('base64') } }), { today: '2026-11-28' }));
  assert.equal(known.status, 'pass'); assert.match(known.message, /matches a release this kit knows/);
  const stranger = find(buildDoctorChecks(files({ pin: { version: '0.1.11', integrity: 'sha256-' + Buffer.alloc(32, 7).toString('base64') } }), { today: '2026-11-28' }));
  assert.equal(stranger.status, 'warn'); assert.match(stranger.message, /you vouch for this hash/);
  // vendored and own-host doors have no such check
  const v = buildKit(raw({ host: 'vendored' }), { level: 0, existing: new Map(), assets: new Map(), today: '2026-11-28' });
  assert.equal(v.ok, true);
  assert.equal(find(buildDoctorChecks(new Map([['ohana.config.json', v.files.get('ohana.config.json')]]), { today: '2026-11-28' })), undefined);
});

test('DOOR-6: `ohana init` is SAFE BY DEFAULT — it vendors the hash-checked copy; the CDN is chosen with --frames cdn (and then warned about); re-running init on an existing door never changes its host', async (t) => {
  const dir = tmp(t, 'door-kit-pin-');
  const r = await cli(['init', dir, '--starter', ...ALEX]);
  assert.equal(r.code, 0, r.err + r.out);
  assert.equal(JSON.parse(read(dir, 'ohana.config.json')).frame.host, 'vendored');
  assert.ok(existsSync(join(dir, 'vendor/frames/frames.js')));
  assert.match(read(dir, 'index.html'), /src="\/vendor\/frames\/frames\.js"/);
  assert.match(r.out, /frames: vendored \(the default\) — no third-party code is loaded by your pages/);
  assert.equal((await cli(['doctor', '-C', dir])).code, 0);
  // the CDN, by choice
  const c = tmp(t, 'door-kit-pin-');
  const rc = await cli(['init', c, '--starter', ...ALEX, '--frames', 'cdn']);
  assert.equal(rc.code, 0, rc.err);
  assert.equal(JSON.parse(read(c, 'ohana.config.json')).frame.host, 'cdn');
  assert.ok(!existsSync(join(c, 'vendor')));
  const d = await cli(['doctor', '--json', '-C', c]);
  assert.equal(d.code, 0, 'a warning never fails the doctor');
  assert.equal(JSON.parse(d.out).results.find((x) => x.id === 'frame.cdn-pin').status, 'warn');
  // an existing door without the field keeps the host it had (the schema default is the CDN) — init never flips it behind the owner's back
  const old = tmp(t, 'door-kit-pin-');
  assert.equal((await cli(['init', old, '--starter', ...ALEX, '--frames', 'cdn'])).code, 0);
  const cfgOld = JSON.parse(read(old, 'ohana.config.json')); delete cfgOld.frame.host;
  (await import('node:fs')).writeFileSync(join(old, 'ohana.config.json'), JSON.stringify(cfgOld, null, 2) + '\n');
  assert.equal((await cli(['init', old])).code, 0);
  assert.ok(!existsSync(join(old, 'vendor')), 'still the CDN');
});
