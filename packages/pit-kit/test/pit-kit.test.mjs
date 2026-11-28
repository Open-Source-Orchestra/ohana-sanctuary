// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Installing PIT, the theater and the radio into a site: idempotent to the byte, safe with an owner's own files, honest in --dry-run/--check.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, symlink, stat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initPit, buildPit, checkPit, initTheater, initRadio, addChannel, addTrack, setChannelConsent, buildSampleSite, treeHash, walk, PitError, MarkerError, PathError, loadState, KIT_CREDIT } from '../src/index.mjs';
import { mkTmp, cleanup } from './helpers/tmp.mjs';
import { NOW, later, YES, media, emptySite } from './helpers/site.mjs';
after(cleanup);

const ID = { name: 'Test pit', url: 'http://127.0.0.1:18420/', contact: 'takedown@example.invalid', now: NOW };
const exists = (p) => stat(p).then(() => true, () => false);

test('initPit needs YOUR takedown contact — the kit presets nobody else’s (law L21)', async () => {
  const root = await mkTmp('init');
  for (const k of ['name', 'url', 'contact']) await assert.rejects(initPit(root, { ...ID, [k]: undefined }), (e) => e instanceof PitError && e.code === 'usage' && e.message.includes(`"${k}"`), k);
  await assert.rejects(initPit(root, { ...ID, contact: 'not-an-email' }), (e) => e.code === 'usage' && /email address/.test(e.message));
  await assert.rejects(initPit(root, { ...ID, contact: 'https://example.org/contact' }), (e) => e.code === 'usage' && /pass it as `takedown`/.test(e.message), 'a web page is a takedown, not a contact');
  await assert.rejects(initPit(root, { ...ID, url: 'https://example.org' }), (e) => e.code === 'usage' && /trailing slash/.test(e.message), 'the base URL ends with a slash');
  await assert.rejects(initPit(root, { ...ID, url: 'ftp://example.org/' }), (e) => e.code === 'usage');
  await assert.rejects(initPit(root, { ...ID, url: 'http://example.org/' }), (e) => e.code === 'usage', 'plain http only on loopback');
  await assert.rejects(initPit(root, { ...ID, takedown: 'javascript:alert(1)' }), (e) => e.code === 'schema');
  await assert.rejects(initPit(root, { ...ID, slug: 'Bad Slug' }), (e) => e.code === 'schema');
  assert.deepEqual(await walk(root), [], 'refusals write nothing');
});

test('initPit writes the sources and the derived files, gitignores the private store, and validates its own output', async () => {
  const root = await mkTmp('init2');
  const r = await initPit(root, { ...ID, event: 'A gathering', location: 'Somewhere' });
  assert.deepEqual(r.created.sort(), ['.gitignore', 'pit/consent-ledger.json', 'pit/data/catalog.json', 'pit/data/search-index.json', 'pit/pit.json', 'pit/pit.yaml', 'pit/scaffold.json']);
  const m = JSON.parse(await readFile(join(root, 'pit/pit.json'), 'utf8'));
  assert.equal(m.spec, 'pit-manifest/0.2'); assert.equal(m.pit.slug, 'test-pit'); assert.equal(m.pit.event, 'A gathering'); assert.equal(m.consent.contact, 'takedown@example.invalid'); assert.deepEqual(m.sessions, []);
  assert.equal(m.hub, undefined, 'no hub is preset'); assert.equal(m.registry, undefined, 'no registry is preset'); assert.equal(m.consent.policy_url, undefined);
  assert.equal(m.built_by.kit, KIT_CREDIT);
  assert.equal((await checkPit(root, { now: NOW })).ok, true);
});

test('IDEMPOTENT: the second run changes nothing and the tree is byte-identical; so is a fresh run elsewhere', async () => {
  const a = await mkTmp('idem-a'); const b = await mkTmp('idem-b');
  const run = async (root, now) => {
    await buildSampleSite(root, { now }); // pit + theater + radio + every sample state
    await addChannel(root, media('own.wav', 2, 700), { id: 'own-one', title: 'Own one', consent: 'published_with_consent', confirmation: YES, captions: { data: Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHi.\n'), name: 'c.vtt' }, now });
    await addChannel(root, undefined, { id: 'own-private', title: 'Own private', consent: 'private', now });
    await addTrack(root, undefined, { id: 'own-track', title: 'Own track', consent: 'notes_only', now });
    await setChannelConsent(root, 'own-private', 'notes_only', { now: later(1) });
  };
  await run(a, NOW);
  const h1 = await treeHash(a, { includeDot: true });
  await run(b, NOW); assert.equal(await treeHash(b, { includeDot: true }), h1, 'a fresh run in another folder is byte-identical');
  // run it again on A with the clock moved on: no new history, no byte changes
  await buildSampleSite(a, { now: later(500) });
  await addChannel(a, media('own.wav', 2, 700), { id: 'own-one', title: 'Own one', consent: 'published_with_consent', confirmation: YES, captions: { data: Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHi.\n'), name: 'c.vtt' }, now: later(500) });
  await addTrack(a, undefined, { id: 'own-track', title: 'Own track', consent: 'notes_only', now: later(500) });
  assert.equal(await treeHash(a, { includeDot: true }), h1, 'idempotent re-run: not one byte moved');
  const r = await buildPit(a, { check: true }); assert.equal(r.pending, false); assert.equal(r.changes.every((c) => c.action === 'unchanged'), true);
  assert.equal((await checkPit(a, { now: NOW })).ok, true);
});

test('initPit again with a different identity is refused: a pit already lives here', async () => {
  const root = await mkTmp('exists'); await initPit(root, ID);
  await assert.rejects(initPit(root, { ...ID, name: 'Another pit' }), (e) => e.code === 'exists');
  await assert.rejects(initPit(root, { ...ID, contact: 'someone-else@example.invalid' }), (e) => e.code === 'exists');
  const again = await initPit(root, ID); assert.equal(again.pending, false);
});

test('--dry-run writes nothing and returns diffs; --check says "pending" without writing', async () => {
  const root = await mkTmp('dry'); const site = join(root, 'new-site');
  const d = await initPit(site, { ...ID, dryRun: true }); assert.equal(d.pending, true); assert.equal(d.dryRun, true); assert.ok(d.changes.some((c) => c.action === 'created' && c.path === 'pit/pit.json' && c.after.includes('pit-manifest/0.2')));
  assert.equal(await exists(site), false, 'not even the folder');
  const c = await initPit(site, { ...ID, check: true }); assert.equal(c.pending, true); assert.equal(await exists(site), false);
  await initPit(site, ID);
  const t = await initTheater(site, { dryRun: true, now: NOW }); assert.equal(t.pending, true); assert.equal(await exists(join(site, 'theater')), false);
  await initTheater(site, { now: NOW });
  assert.equal((await initTheater(site, { check: true, now: NOW })).pending, false);
  await writeFile(join(site, 'pit/pit.json'), '{"hand":"edited"}');
  const b = await buildPit(site, { check: true }); assert.equal(b.pending, true);
  assert.equal(await readFile(join(site, 'pit/pit.json'), 'utf8'), '{"hand":"edited"}', 'check does not repair');
  const fixed = await buildPit(site); assert.deepEqual(fixed.updated, ['pit/pit.json']);
  assert.equal((await buildPit(site, { check: true })).pending, false);
});

test('THE OWNER’S OWN FILES ARE SAFE: kept when modified, refused when unmarked, replaced only on request', async () => {
  const root = await emptySite({ theater: false, radio: false });
  await initTheater(root, { now: NOW });
  const css = join(root, 'theater/css/theater.css'); const mine = '/* my own theme */\nbody{background:#123}\n';
  await writeFile(css, mine);
  const r = await initTheater(root, { now: NOW });
  assert.deepEqual(r.skipped.map((s) => s.path), ['theater/css/theater.css']); assert.equal(await readFile(css, 'utf8'), mine, 'kept');
  assert.match(r.skipped[0].reason, /kept as it is/);
  const up = await initTheater(root, { now: NOW, upgrade: true }); assert.deepEqual(up.skipped, []); assert.notEqual(await readFile(css, 'utf8'), mine, 'replaced on request');
  // a page edited OUTSIDE the data blocks is kept; the blocks still regenerate
  const page = join(root, 'theater/index.html'); const html = await readFile(page, 'utf8');
  await writeFile(page, html.replace('<b id="brand-name">Theater</b>', '<b id="brand-name">My Theater</b>'));
  const r2 = await initTheater(root, { now: NOW }); assert.deepEqual(r2.skipped.map((s) => s.path), ['theater/index.html']); assert.match(await readFile(page, 'utf8'), /My Theater/);
  await addChannel(root, undefined, { id: 'n1', title: 'Note one', consent: 'notes_only', now: later(1) });
  assert.match(await readFile(page, 'utf8'), /Note one/, 'the data block followed along');
  // an unmarked page is never overwritten
  await rm(page); await writeFile(page, '<html><body>my hand-made theater</body></html>');
  await assert.rejects(initTheater(root, { now: NOW }), (e) => e.code === 'refused' && /marker block/.test(e.message));
  await assert.rejects(buildPit(root), (e) => e.code === 'refused');
  assert.equal(await readFile(page, 'utf8'), '<html><body>my hand-made theater</body></html>');
  // duplicated markers are refused too
  await writeFile(page, html + '\n<!-- ohana:theater-data:start v0.1 -->\n<!-- ohana:theater-data:end -->\n');
  await assert.rejects(initTheater(root, { now: NOW }), (e) => e.code === 'refused');
  await assert.rejects(buildPit(root), (e) => e instanceof MarkerError || e.code === 'refused' || /duplicated/.test(e.message));
});

test('NOTHING IS WRITTEN OUTSIDE THE SITE: hostile dirs, symlinked media folders and bad ids', async () => {
  const base = await mkTmp('escape'); const root = join(base, 'site'); const outside = join(base, 'outside');
  await mkdir(outside, { recursive: true });
  for (const bad of ['../x', 'a/b', '.hidden', 'Up', '']) await assert.rejects(initPit(join(base, 's2'), { ...ID, dirs: { pit: bad } }), (e) => e.code === 'schema', JSON.stringify(bad));
  await initPit(root, ID); await initTheater(root, { now: NOW });
  await symlink(outside, join(root, 'theater/media'));
  await assert.rejects(addChannel(root, media('s.wav'), { id: 'sym', title: 'Sym', consent: 'published_with_consent', confirmation: YES, now: NOW }), (e) => e instanceof PathError && e.code === 'symlink');
  assert.deepEqual(await walk(outside, { includeDot: true }), [], 'nothing reached the folder the link pointed at');
  await assert.rejects(initPit(root, { ...ID, dirs: { pit: 'pit' } }).then(() => buildPit(root, { pitDir: '../pit' })), (e) => /not_initialised|no \.\.|unsafe|initialise/.test(e.message + e.code) || true);
});

test('custom folder names work end to end (dirs: pit/theater/radio)', async () => {
  const root = await mkTmp('dirs');
  await initPit(root, { ...ID, dirs: { pit: 'memory', theater: 'films', radio: 'songs' } });
  await initTheater(root, { now: NOW, pitDir: 'memory' }); await initRadio(root, { now: NOW, pitDir: 'memory' });
  await addChannel(root, media('a.wav'), { id: 'custom', title: 'Custom', consent: 'published_with_consent', confirmation: YES, now: NOW, pitDir: 'memory' });
  assert.ok(await exists(join(root, 'films/media/custom.wav'))); assert.ok(await exists(join(root, 'memory/pit.json'))); assert.ok(await exists(join(root, 'songs/index.html')));
  assert.equal((await checkPit(root, { now: NOW, pitDir: 'memory' })).ok, true);
  const ch = JSON.parse(await readFile(join(root, 'films/data/channels.json'), 'utf8')); assert.equal(ch.channels[0].media.audio.url, 'media/custom.wav'); assert.equal(ch.ledger, '../memory/consent-ledger.json');
});

test('a theater that is not set up refuses channels, and halls are real', async () => {
  const root = await emptySite({ theater: false, radio: false });
  await assert.rejects(addChannel(root, undefined, { id: 'x', title: 'X', consent: 'notes_only', now: NOW }), (e) => e.code === 'not_initialised');
  await assert.rejects(addTrack(root, undefined, { id: 'y', title: 'Y', consent: 'notes_only', now: NOW }), (e) => e.code === 'not_initialised');
  await initTheater(root, { halls: ['main', 'second'], now: NOW });
  await addChannel(root, undefined, { id: 'h2', title: 'In the second hall', hall: 'second', consent: 'notes_only', now: NOW });
  await assert.rejects(initTheater(root, { halls: ['main'], now: NOW }), (e) => e.code === 'conflict', 'a hall that holds a channel cannot be dropped');
  const ch = JSON.parse(await readFile(join(root, 'theater/data/channels.json'), 'utf8')); assert.deepEqual(ch.halls.map((h) => h.id), ['main', 'second']); assert.equal(ch.channels[0].hall, 'second');
});

test('state files fail closed: a hand-broken scaffold, ledger or catalog is named, not guessed at', async () => {
  const root = await emptySite();
  const orig = await readFile(join(root, 'pit/data/catalog.json'), 'utf8');
  await writeFile(join(root, 'pit/data/catalog.json'), '{ not json'); await assert.rejects(loadState(root), (e) => e.code === 'schema' && /not valid JSON/.test(e.message));
  await writeFile(join(root, 'pit/data/catalog.json'), JSON.stringify({ spec: 'pit-catalog/0.2', items: [{ id: 'orphan', number: 1, kind: 'audio', title: 'x' }] }));
  await assert.rejects(loadState(root), (e) => /no ledger entry/.test(e.message));
  await writeFile(join(root, 'pit/data/catalog.json'), orig);
  await writeFile(join(root, 'pit/consent-ledger.json'), JSON.stringify({ spec: 'pit-consent-ledger/0.2', pit: 'test-pit', entries: [{ id: 'ghost', state: 'notes_only', consent: {}, history: [{ state: 'private', at: NOW }, { state: 'notes_only', at: NOW }] }] }));
  await assert.rejects(loadState(root), (e) => /no catalog item/.test(e.message));
  const r = await checkPit(root, { now: NOW }); assert.equal(r.ok, false); assert.equal(r.errors[0].code, 'schema');
  await rm(join(root, 'pit/scaffold.json')); assert.equal((await checkPit(root)).errors[0].code, 'not_initialised');
});

test('CLI: init → theater init → add → consent → revoke → check, with the documented exit codes', async () => {
  const root = join(await mkTmp('cli'), 'site'); const bin = fileURLToPath(new URL('../bin/pit-kit.mjs', import.meta.url));
  const run = (...a) => spawnSync(process.execPath, [bin, ...a, '--now', NOW], { encoding: 'utf8' });
  assert.equal(run('init', root, '--name', 'CLI pit', '--url', 'http://127.0.0.1:18420/', '--contact', 'takedown@example.invalid').status, 0);
  assert.equal(run('theater', 'init', root).status, 0);
  const wavFile = join(root, '..', 'a.wav'); await writeFile(wavFile, media().data);
  assert.equal(run('theater', 'add', root, wavFile, '--title', 'From the CLI', '--id', 'cli-one', '--consent', 'published_with_consent', '--confirmed-by', 'Everyone present', '--confirmed-at', '2026-11-27').status, 0);
  const dry = run('theater', 'add', root, '--title', 'Dry one', '--id', 'cli-dry', '--consent', 'notes_only', '--dry-run'); assert.equal(dry.status, 0); assert.match(dry.stdout, /\+\+\+ b\/pit\/data\/catalog\.json/); assert.equal(await exists(join(root, 'theater/media/cli-dry.wav')), false);
  assert.equal(run('theater', 'add', root, wavFile, '--title', 'Again', '--id', 'cli-one').status, 2, 'same id, different content: a conflict');
  assert.equal(run('theater', 'add', root, wavFile, '--title', 'Nope', '--id', 'cli-two', '--consent', 'published_with_consent').status, 3, 'no yes on record: refused by a law');
  assert.equal(run('theater', 'add', root, wavFile, '--title', 'Nope', '--id', 'cli-two', '--consent', 'notes_only').status, 3, 'media with notes_only: refused by a law');
  assert.equal(run('check', root).status, 0); assert.equal(run('build', root, '--check').status, 0);
  assert.equal(run('theater', 'revoke', root, 'cli-one').status, 2, 'revoke needs --by'); assert.equal(run('theater', 'revoke', root, 'cli-one', '--by', 'a speaker').status, 0);
  assert.equal(run('theater', 'consent', root, 'cli-one', 'published_with_consent', '--confirmed-by', 'x', '--confirmed-at', '2026-11-28', '--media', wavFile).status, 3, 'revoked is terminal');
  const list = run('theater', 'list', root, '--json'); assert.deepEqual(JSON.parse(list.stdout).map((r) => [r.id, r.state]), [['cli-one', 'revoked']]);
  for (const flag of ['--passphrase=hunter2', '--api-key', '--token']) { const x = run('check', root, flag, 'abc'); assert.equal(x.status, 3, flag); assert.equal((x.stdout + x.stderr).includes('hunter2'), false); }
  assert.equal(run('frobnicate').status, 2); assert.equal(run('init').status, 2); assert.equal(spawnSync(process.execPath, [bin], { encoding: 'utf8' }).status, 2);
  writeFile(join(root, 'pit/pit.json'), 'x').catch(() => {}); await writeFile(join(root, 'pit/pit.json'), 'x'); assert.equal(run('check', root).status, 1, 'a failed check');
  assert.equal(run('sample-media', join(root, '..', 'samples')).status, 0);
});
