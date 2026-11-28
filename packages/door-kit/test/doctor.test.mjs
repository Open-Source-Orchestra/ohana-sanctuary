// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The doctor, as the kit's own conformance test (spec/door-0.1.md §6): a fresh project is green, then 24 mutations — a deleted marker, a
// secret-looking string, a broken wallet checksum, a chain pointing at nothing, a gift:true door, the originator's wallet, a tampered
// vendored frame, a broken lineage … — each turns the RIGHT check red with the right exit code, and fixing it turns it green again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { PKG, frag } from './helpers.mjs';
import { buildKit, applyFiles } from '../src/kit/build.mjs';
import { FRAMES_VERSION } from '../src/kit/frames-data.mjs';
import { makeConfig } from '../src/kit/config.mjs';
import { starterSiteFiles } from '../src/kit/starter.mjs';
import { buildDoctorChecks, summarize } from '../src/kit/doctor.mjs';
import { ORIGINATOR } from '../src/kit/constants.mjs';
import { endMarker } from '../src/kit/html.mjs';
import { buildDataset } from '../src/kit/dataset.mjs';
import { validateConfig } from '../src/kit/config.mjs';
const buildDatasetFor = (raw) => buildDataset(validateConfig(raw).config).dataset;

const OHANA_SIG = '/shared/frames/media/signature.svg';

function vendoredAssets() {
  const root = PKG + '/vendor/frames';
  const out = new Map();
  const walk = (d, rel) => { for (const n of require_fs().readdirSync(d)) { const a = d + '/' + n; const p = rel ? rel + '/' + n : n; if (require_fs().statSync(a).isDirectory()) walk(a, p); else out.set(p, readFileSync(a, 'utf8')); } };
  walk(root, '');
  return out;
}
import * as fs from 'node:fs';
const require_fs = () => fs;

function project({ vendored = false, signature = false } = {}) {
  const raw = makeConfig({
    site: { name: 'Alex Door', origin: 'https://alex.example.org' }, owner: { name: 'Alex', wallets: { evm: '0x1111111111111111111111111111111111111111' } },
    frame: { host: vendored ? 'vendored' : 'cdn', ...(signature ? { signature: { src: 'media/me.svg', by: 'Alex' } } : {}) },
    agents: [{ slug: 'aria', name: 'Aria' }],
  });
  // a checksummed address of our own for the wallet (the all-1s address is not checksummed): derive from the originator's, then change nothing
  raw.owner.wallets.evm = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
  const existing = new Map(starterSiteFiles({ name: 'Alex Door' }));
  if (signature) existing.set('media/me.svg', '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L10 10" stroke="black"/></svg>');
  const b = buildKit(raw, { level: 2, existing, assets: vendored ? vendoredAssets() : undefined, framesVersion: FRAMES_VERSION, today: '2026-11-28' });
  assert.equal(b.ok, true, JSON.stringify(b.errors));
  return applyFiles(existing, b.files);
}
const run = (files) => buildDoctorChecks(files, { today: '2026-11-28' });
const byId = (res, id) => res.find((r) => r.id === id);
const jsonEdit = (files, path, fn) => { const o = JSON.parse(files.get(path)); fn(o); files.set(path, JSON.stringify(o, null, 2) + '\n'); };

test('a fresh project is green at every level and in both frames modes; warnings never fail it', () => {
  for (const opts of [{}, { vendored: true }, { signature: true }]) {
    const res = run(project(opts));
    const s = summarize(res);
    assert.equal(s.ok, true, JSON.stringify(res.filter((r) => r.status === 'fail')));
    assert.equal(s.exit, 0);
    for (const id of ['config.valid', 'secrets.none', 'frame.dataset', 'l21.forks-pay-themselves', 'frame.tags', 'idempotency', 'links', 'notice.credit', 'agents.packs', 'surfaces', 'honest.strings']) assert.equal(byId(res, id).status, 'pass', id);
    if (opts.vendored) assert.equal(byId(res, 'frame.vendored').status, 'pass');
    if (opts.signature) assert.equal(byId(res, 'signature.own').status, 'pass');
  }
});

// [name, mutate(files), expected check id, expected status, expected exit, message pattern]
const MUTATIONS = [
  ['an orphan marker (the end marker is deleted)', (f) => { f.set('index.html', f.get('index.html').replace(endMarker('frame'), '')); }, 'frame.tags', 'fail', 1, /marker comments are malformed/],
  ['the frame tag is deleted from a page', (f) => { f.set('about.html', f.get('about.html').replace(/<!-- ohana:frame:start[\s\S]*?ohana:frame:end -->\n/, '')); }, 'frame.tags', 'fail', 1, /no frame tag/],
  ['the tag is on a page twice', (f) => { f.set('about.html', f.get('about.html').replace('</body>', '<script src="https://frames.opensourceorchestra.org/frames.js" defer></script>\n</body>')); }, 'frame.tags', 'fail', 1, /twice|2 times/],
  ['a secret-looking string lands in llms.txt', (f) => { f.set('llms.txt', f.get('llms.txt') + '\nkey: ' + frag('AK', 'IA', 'ABCDEFGHIJKLMNOP') + '\n'); }, 'secrets.none', 'fail', 3, /secret-lookalike/],
  ['a secret-looking value lands in the config', (f) => { jsonEdit(f, 'ohana.config.json', (o) => { o.site.description = 'ping ' + frag('AK', 'IA', 'ABCDEFGHIJKLMNOP'); }); }, 'config.valid', 'fail', 3, /problem/],
  ['the wallet checksum is broken', (f) => { jsonEdit(f, 'ohana.config.json', (o) => { o.owner.wallets.evm = o.owner.wallets.evm.slice(0, -1) + '0'; }); }, 'config.valid', 'fail', 3, /problem/],
  ['a private key is pasted where the wallet belongs', (f) => { jsonEdit(f, 'ohana.config.json', (o) => { o.owner.wallets.evm = '0x' + 'ab'.repeat(32); }); }, 'config.valid', 'fail', 3, /problem/],
  ['a chain points at nothing', (f) => { jsonEdit(f, 'ohana.config.json', (o) => { o.gift.chains.push('eip155:99999999'); }); }, 'config.valid', 'fail', 1, /problem/],
  ['the config escapes the project', (f) => { jsonEdit(f, 'ohana.config.json', (o) => { o.site.dir = '../..'; }); }, 'config.valid', 'fail', 3, /problem/],
  ['the dataset is missing', (f) => { f.delete('frames/doors/alex.example.org.json'); }, 'frame.dataset', 'fail', 1, /missing/],
  ['the dataset gets an unknown field', (f) => { jsonEdit(f, 'frames/doors/alex.example.org.json', (o) => { o.slots.left[0].bogus = 1; }); }, 'frame.dataset', 'fail', 1, /problem/],
  ['L21: a gift:true door appears in the dataset', (f) => { jsonEdit(f, 'frames/doors/alex.example.org.json', (o) => { o.slots['top-right'].push({ kind: 'door', id: 'pool', emoji: '🌊', label: 'Pool', href: 'https://alex.example.org/give/', gift: true }); }); }, 'l21.forks-pay-themselves', 'fail', 3, /gift/],
  ['L21: the dataset is pointed at the universe (inherits the originator\'s rails and voice)', (f) => { jsonEdit(f, 'frames/doors/alex.example.org.json', (o) => { o.extends = 'https://frames.opensourceorchestra.org/frames/universe.json'; }); }, 'l21.forks-pay-themselves', 'fail', 3, /gift|inherited/],
  ['L21: the originator\'s wallet appears in llms.txt', (f) => { f.set('llms.txt', f.get('llms.txt') + '\npay ' + ORIGINATOR.wallet + '\n'); }, 'l21.forks-pay-themselves', 'fail', 3, /gift|gifts|originator/],
  ['L21: osoartist.eth appears in ohana.json', (f) => { f.set('.well-known/ohana.json', f.get('.well-known/ohana.json').replace('"credit"', '"tip": "osoartist.eth", "credit"')); }, 'l21.forks-pay-themselves', 'fail', 3, /gift|gifts|originator/],
  ['the credit line is removed from the notice', (f) => { f.set('NOTICE-ohana-sanctuary', 'nothing to see'); }, 'notice.credit', 'fail', 1, /without the credit/],
  ['the credit line is removed from an agent\'s notice', (f) => { f.set('agents/aria/NOTICE', 'mine'); }, 'notice.credit', 'fail', 1, /without the credit/],
  ['llms.txt grows past 4 KB', (f) => { f.set('llms.txt', f.get('llms.txt').replace('<!-- ohana:llms:end -->', 'x'.repeat(4200) + '\n<!-- ohana:llms:end -->')); }, 'surfaces', 'fail', 1, /problem/],
  ['ohana.json says an agent is not a machine', (f) => { jsonEdit(f, '.well-known/ohana.json', (o) => { o.agents[0].machine = false; }); }, 'surfaces', 'fail', 1, /problem/],
  ['ohana.json carries a raw wallet address', (f) => { jsonEdit(f, '.well-known/ohana.json', (o) => { o.door.note = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'; }); }, 'surfaces', 'fail', 1, /problem/],
  ['llms.txt promises something it may not ("permanent")', (f) => { f.set('llms.txt', f.get('llms.txt').replace('Humans and agents are both welcome.', 'Your memory is stored permanently here.')); }, 'honest.strings', 'fail', 1, /claim/],
  ['the lineage is broken (a link is removed)', (f) => { jsonEdit(f, 'agents/aria/fork.json', (o) => { o.lineage = ['mallory']; }); }, 'agents.packs', 'fail', 3, /problem/],
  ['the soul stops saying it is a machine', (f) => { f.set('agents/aria/SOUL.md', '# Aria\n\nI am a very helpful person.\n'); }, 'agents.packs', 'fail', 1, /problem/],
  ['a page no longer matches what the kit would write (drift)', (f) => { f.set('contact.html', f.get('contact.html').replace('/frames/doors/alex.example.org.json', '/frames/doors/other.json')); }, 'idempotency', 'fail', 1, /differ|run `ohana door add`/],
  ['the owner\'s gift page link points at a page that is not there', (f) => { jsonEdit(f, 'ohana.config.json', (o) => { o.gift.links = { pool: 'https://alex.example.org/give/' }; }); f.set('frames/doors/alex.example.org.json', JSON.stringify(buildDatasetFor(JSON.parse(f.get('ohana.config.json'))), null, 2) + '\n'); }, 'links', 'fail', 1, /point at nothing/],
  ['the config is deleted', (f) => { f.delete('ohana.config.json'); }, 'config.present', 'fail', 2, /no ohana\.config\.json/],
  ['the config is not JSON', (f) => { f.set('ohana.config.json', '{ nope'); }, 'config.present', 'fail', 2, /not valid JSON/],
];

for (const [name, mutate, id, status, exit, pattern] of MUTATIONS) {
  test('mutation: ' + name + ' → ' + id + ' fails with exit ' + exit, () => {
    const files = project();
    const green = summarize(run(files));
    assert.equal(green.ok, true, 'starts green');
    mutate(files);
    const res = run(files);
    const r = byId(res, id);
    assert.ok(r, 'check ' + id + ' ran: ' + res.map((x) => x.id).join(','));
    assert.equal(r.status, status, JSON.stringify(r));
    assert.equal(r.exit, exit, JSON.stringify(r));
    assert.match(r.message + ' ' + r.details.join(' '), pattern);
    assert.equal(summarize(res).exit, exit === 2 ? 2 : Math.max(exit, summarize(res).exit));
    const echoed = JSON.stringify(res);
    for (const secret of ['ABCDEFGHIJKLMNOP', 'abababababababab']) assert.ok(!echoed.includes(secret), 'the doctor never echoes the suspicious text');
  });
}

test('mutation: the vendored frame is tampered with, or loses its notice → frame.vendored fails (exit 3)', () => {
  const files = project({ vendored: true });
  assert.equal(summarize(run(files)).ok, true);
  const js = files.get('vendor/frames/frames.js');
  files.set('vendor/frames/frames.js', js.replace('AGPL §7(b)', 'AGPL 7b'));
  const r = byId(run(files), 'frame.vendored');
  assert.equal(r.status, 'fail');
  assert.equal(r.exit, 3);
  assert.match(r.details.join(' '), /frames\.js was modified/);
  files.set('vendor/frames/frames.js', js);
  assert.equal(summarize(run(files)).ok, true, 'restored → green');
  const notice = files.get('vendor/frames/NOTICE');
  files.set('vendor/frames/NOTICE', notice.replace(/Built on Open Source Orchestra Frames by Open Source Orchestra:\s+Shaka Lei Kaumaka & the AI ʻohana \(https:\/\/opensourceorchestra\.org\)/, 'removed'));
  assert.notEqual(files.get('vendor/frames/NOTICE'), notice, 'the credit line was really there to remove');
  assert.equal(byId(run(files), 'frame.vendored').status, 'fail');
});

test('mutation: Shaka Lei Kaumaka\'s personal signature used as the owner\'s own → signature.own fails (exit 3)', { skip: !existsSync(OHANA_SIG) }, () => {
  const files = project({ signature: true });
  assert.equal(summarize(run(files)).ok, true);
  files.set('media/me.svg', readFileSync(OHANA_SIG, 'utf8'));
  const r = byId(run(files), 'signature.own');
  assert.equal(r.status, 'fail');
  assert.equal(r.exit, 3);
  assert.match(r.message, /personal signature/);
});

test('fixing the problem turns the same check green again (no stale state)', () => {
  const files = project();
  const orig = new Map(files);
  files.set('llms.txt', files.get('llms.txt') + '\nkey: ' + frag('AK', 'IA', 'ABCDEFGHIJKLMNOP') + '\n');
  assert.equal(byId(run(files), 'secrets.none').status, 'fail');
  files.set('llms.txt', orig.get('llms.txt'));
  assert.equal(summarize(run(files)).ok, true);
  files.set('ohana.config.json', orig.get('ohana.config.json'));
  assert.equal(summarize(run(files)).ok, true);
});

test('warnings do not fail the doctor (placeholder origin, no wallet, hand-written frame tag)', () => {
  const files = project();
  jsonEdit(files, 'ohana.config.json', (o) => { o.site.origin = 'https://example.org'; o.frame.dataset = 'frames/doors/example.org.json'; o.owner.wallets.evm = null; });
  // the dataset follows the origin: rebuild
  const cfg = JSON.parse(files.get('ohana.config.json'));
  const b = buildKit(cfg, { level: 2, existing: files, today: '2026-11-28' });
  for (const [p, c] of b.files) files.set(p, c);
  const res = run(files);
  assert.equal(summarize(res).ok, true, JSON.stringify(res.filter((r) => r.status === 'fail')));
  assert.equal(byId(res, 'config.warnings').status, 'warn');
  // a hand-written frame tag is left alone and noted, not failed
  files.set('index.html', files.get('index.html').replace(/<!-- ohana:frame:start[\s\S]*?ohana:frame:end -->\n/, '<script src="https://frames.opensourceorchestra.org/frames.js" defer></script>\n'));
  const r2 = run(files);
  assert.equal(byId(r2, 'frame.tags').status === 'fail', false);
});
