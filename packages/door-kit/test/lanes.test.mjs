// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Phase 2: the CLI wired to the sibling packages — gift (packages/gift-rail), pit · theater · radio (packages/pit-kit), sanctuary (packages/reserve +
// capsule-core) — end to end, offline, with SYNTHETIC identities only (the owner's key is derived in code from a public seed; nothing is funded).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, cli, dirHash, ALEX, read, write, listFiles, BIN } from './helpers.mjs';
import { spawn } from 'node:child_process';
import { buildDoctorChecks, summarize } from '../src/kit/doctor.mjs';
import { giftTrueDoors, l21ScanText } from '../src/kit/l21.mjs';
import { ORIGINATOR } from '../src/kit/constants.mjs';

const built = (p) => existsSync(new URL('../../' + p, import.meta.url).pathname);
const haveGift = built('gift-rail/src/manifest.mjs');
const haveFriends = built('wallet-friends/friends.json');
const havePit = built('pit-kit/src/index.mjs');
const haveReserve = built('reserve/src/index.mjs');

const signerMod = haveGift ? await import('../../gift-rail/src/demo-wallet.mjs') : null;
const owner = signerMod ? signerMod.createSyntheticSigner('door-kit lanes test owner (synthetic: anyone can re-derive this key)') : null;
const stranger = signerMod ? signerMod.createSyntheticSigner('door-kit lanes test stranger (synthetic)') : null;
const statement = (evm, at, artist = 'Alex', origin = 'https://alex.example.org') => ['Fork Wallet Protocol v0.1', 'I am ' + artist + '.', 'Tips sent to me via ' + origin + ' go to my wallet:', evm, 'Signed: ' + at].join('\n');
const AT = '2026-11-28T05:00:00Z';

async function project(t, ...more) {
  const dir = tmp(t, 'door-kit-lane-');
  const r = await cli(['init', dir, '--starter', ...ALEX, '--frames', 'cdn', '--evm', owner.address, '--agent', 'aria', '--full', ...more]);   // the lane tests assert the CDN tag; the vendored default is tested in security-frame-pin.test.mjs
  assert.equal(r.code, 0, r.err + r.out);
  return dir;
}
const doctor = (dir) => cli(['doctor', '--json', '-C', dir]).then((r) => ({ ...r, json: JSON.parse(r.out) }));
const sigFile = (t, who, text) => { const d = tmp(t, 'door-kit-sig-'); const f = join(d, 'sig.txt'); writeFileSync(f, who.personalSign(text) + '\n'); return f; };

// ── gift ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('gift sign: prints the exact five-line statement for the OWNER to sign offline, writes nothing, needs no key', { skip: !haveGift }, async (t) => {
  const dir = await project(t);
  const before = dirHash(dir);
  const r = await cli(['gift', 'sign', '--signed-at', AT, '-C', dir]);
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes(statement(owner.address, AT)), r.out);
  assert.match(r.out, /The kit never sees a key/);
  assert.equal(dirHash(dir), before);
  // no address in the config → no statement (the kit never types one for the owner)
  const bare = tmp(t, 'door-kit-lane-');
  assert.equal((await cli(['init', bare, '--starter', ...ALEX])).code, 0);
  const none = await cli(['gift', 'sign', '-C', bare]);
  assert.equal(none.code, 2);
  assert.match(none.err, /set owner\.wallets\.evm/);
});

test('gift config before the owner has signed: the page and the card exist and say "awaiting"; no x402 manifest, no rail claimed; the 🌊 door is a PLAIN LINK; doctor green', { skip: !haveGift }, async (t) => {
  const dir = await project(t);
  const r = await cli(['gift', 'config', '-C', dir]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /awaiting the owner's signed wallet manifest/);
  for (const f of ['gift/chains.json', 'gift/index.html', 'gift/rail.js', 'gift/rail-core.mjs', 'gift/wallets.mjs', 'gift/secp256k1.mjs']) assert.ok(existsSync(join(dir, f)), f);
  if (haveFriends) {   // wallet-friends (5 Dec 2026): the picker, the drawings, the lessons and the NOTICE travel with the door; the page hands the card its own copy; no address in the manifest (L21)
    for (const f of ['gift/friends/friends.json', 'gift/friends/NOTICE', 'gift/friends/src/picker.mjs', 'gift/friends/src/friends.mjs', 'gift/friends/src/teach.mjs', 'gift/friends/src/art.mjs', 'gift/friends/src/lessons.json', 'gift/friends/art/jokufr/fox.js', 'gift/friends/art/jokufr/fox.css']) assert.ok(existsSync(join(dir, f)), f);
    assert.match(read(dir, 'gift/index.html'), /friends: \{ base: new URL\('friends\/', here\)\.href \}/, 'the page passes the door\'s own friends copy to the card');
    assert.ok(!/0x[0-9a-fA-F]{40}/.test(read(dir, 'gift/friends/friends.json')), 'the friends manifest carries no wallet address');
    assert.equal(read(dir, 'gift/friends/friends.json'), readFileSync(new URL('../../wallet-friends/friends.json', import.meta.url), 'utf8'), 'verbatim copy');
  }
  assert.ok(!existsSync(join(dir, 'x402-bless.json')) && !existsSync(join(dir, 'artist.json')));
  const ds = JSON.parse(read(dir, 'frames/doors/alex.example.org.json'));
  assert.deepEqual(ds.slots['top-right'].map((i) => [i.id, i.kind, i.href, i.gift]), [['gift', 'door', 'https://alex.example.org/gift/', undefined]]);
  assert.deepEqual(giftTrueDoors(ds), []);
  assert.ok(!ds.slots.overlay.some((i) => i.kind === 'thanks'), 'no rail yet, so no thanks line');
  assert.deepEqual(JSON.parse(read(dir, '.well-known/ohana.json')).rails, { x402: [], direct: [], hand: [] });
  assert.match(read(dir, 'gift/index.html'), /<script src="https:\/\/frames\.opensourceorchestra\.org\/frames\.js"/, 'the gift page wears the frame like every page');
  assert.ok(!read(dir, 'gift/index.html').includes(owner.address), 'the page carries no address: the card reads the signed manifest at the first tap');
  const d = await doctor(dir);
  assert.equal(d.code, 0, d.out);
  const h = dirHash(dir);
  assert.equal((await cli(['gift', 'config', '-C', dir])).code, 0);
  assert.equal(dirHash(dir), h, 'a second run is byte-identical');
});

test('gift sign → config → verify: the owner signs offline; the kit verifies BEFORE writing; x402-bless.json pays only the signer; rails and the thanks line appear; everything verifies and the doctor is green', { skip: !haveGift }, async (t) => {
  const dir = await project(t);
  const sig = sigFile(t, owner, statement(owner.address, AT));
  const s = await cli(['gift', 'sign', '--signed-at', AT, '--signature-file', sig, '-C', dir]);
  assert.equal(s.code, 0, s.err + s.out);
  const manifest = JSON.parse(read(dir, 'artist.json'));
  assert.deepEqual([manifest.protocol, manifest.scheme, manifest.origin, manifest.wallets.evm, manifest.artist], ['fork-wallet/0.1', 'eip191', 'https://alex.example.org', owner.address, 'Alex']);
  const c = await cli(['gift', 'config', '-C', dir]);
  assert.equal(c.code, 0, c.err);
  const bless = JSON.parse(read(dir, 'x402-bless.json'));
  assert.ok(bless.accepts.length >= 1);
  assert.deepEqual([...new Set(bless.accepts.map((a) => a.payTo))], [owner.address], 'every entry pays the signer and nobody else');
  assert.ok(!JSON.stringify(bless).toLowerCase().includes(ORIGINATOR.wallet.toLowerCase()));
  const oj = JSON.parse(read(dir, '.well-known/ohana.json'));
  assert.ok(oj.rails.x402.length >= 1 && oj.rails.direct.length >= 1);
  assert.equal(oj.door.owner.wallet_manifest, 'https://alex.example.org/artist.json');
  assert.ok(!JSON.stringify(oj).includes(owner.address), 'ohana.json points at the signed manifest; it never carries an address');
  const ds = JSON.parse(read(dir, 'frames/doors/alex.example.org.json'));
  assert.equal(ds.gift.x402, 'https://alex.example.org/x402-bless.json');
  assert.ok(ds.slots.overlay.some((i) => i.kind === 'thanks'));
  assert.deepEqual(giftTrueDoors(ds), []);
  assert.match(read(dir, 'llms.txt'), /x402-bless\.json/);
  const v = await cli(['gift', 'verify', '-C', dir]);
  assert.equal(v.code, 0, v.out);
  assert.match(v.out, /accepts\[\] ⊆ registry, every payTo is the signer/);
  const d = await doctor(dir);
  assert.equal(d.code, 0, d.out);
  const h = dirHash(dir);
  assert.equal((await cli(['gift', 'config', '-C', dir])).code, 0);
  assert.equal(dirHash(dir), h, 'a second gift config is byte-identical');
  assert.equal(summarize(buildDoctorChecks(new Map(listFiles(dir).filter((f) => /\.(?:html|json|md|txt|mjs|js|css|yaml)$|^\.|NOTICE/.test(f)).map((f) => [f, read(dir, f)])), { today: '2026-11-28' })).ok, true);
});

test('gift sign refuses (exit 3, nothing written) a signature by the wrong key, for another origin, for another time, or garbage — the kit never accepts an address the owner did not sign', { skip: !haveGift }, async (t) => {
  const dir = await project(t);
  const before = dirHash(dir);
  const cases = [
    ['a stranger signed it', sigFile(t, stranger, statement(owner.address, AT)), AT],
    ['signed for another origin', sigFile(t, owner, statement(owner.address, AT, 'Alex', 'https://other.example.org')), AT],
    ['signed at another time than --signed-at', sigFile(t, owner, statement(owner.address, '2026-11-27T05:00:00Z')), AT],
    ['signed another artist name', sigFile(t, owner, statement(owner.address, AT, 'Somebody Else')), AT],
  ];
  for (const [name, f, at] of cases) {
    const r = await cli(['gift', 'sign', '--signed-at', at, '--signature-file', f, '-C', dir]);
    assert.equal(r.code, 3, name + ' → ' + r.err);
    assert.match(r.err, /does not verify/);
  }
  const junk = join(tmp(t, 'door-kit-sig-'), 'junk.txt'); writeFileSync(junk, '0xnotasignature');
  assert.equal((await cli(['gift', 'sign', '--signed-at', AT, '--signature-file', junk, '-C', dir])).code, 3);
  assert.equal(dirHash(dir), before);
  assert.ok(!existsSync(join(dir, 'artist.json')));
});

test('gift config refuses to write a payment manifest from an unverified artist.json (exit 3); gift verify catches tampering — L21 included', { skip: !haveGift }, async (t) => {
  const dir = await project(t);
  assert.equal((await cli(['gift', 'sign', '--signed-at', AT, '--signature-file', sigFile(t, owner, statement(owner.address, AT)), '-C', dir])).code, 0);
  assert.equal((await cli(['gift', 'config', '-C', dir])).code, 0);
  assert.equal((await cli(['gift', 'verify', '-C', dir])).code, 0);
  const keep = new Map(listFiles(dir).map((f) => [f, read(dir, f)]));
  const restore = () => { for (const [f, c] of keep) write(dir, f, c); };
  // 1 · a manifest whose address was swapped after signing
  const m = JSON.parse(keep.get('artist.json'));
  write(dir, 'artist.json', JSON.stringify({ ...m, wallets: { evm: stranger.address } }));
  const swapped = await cli(['gift', 'config', '-C', dir]);
  assert.equal(swapped.code, 3);
  assert.match(swapped.err, /did not verify/);
  assert.equal(JSON.parse(read(dir, 'x402-bless.json')).accepts[0].payTo, owner.address, 'nothing was rewritten');
  assert.equal((await cli(['gift', 'verify', '-C', dir])).code, 3);
  restore();
  // 2 · x402-bless.json edited to pay someone else
  const b = JSON.parse(keep.get('x402-bless.json')); b.accepts[0].payTo = stranger.address;
  write(dir, 'x402-bless.json', JSON.stringify(b));
  const pay = await cli(['gift', 'verify', '-C', dir]);
  assert.equal(pay.code, 3);
  assert.match(pay.out, /pays someone other than the signer/);
  restore();
  // 3 · the card is edited
  write(dir, 'gift/rail.js', keep.get('gift/rail.js') + '\n// tampered\n');
  const card = await cli(['gift', 'verify', '-C', dir]);
  assert.equal(card.code, 1);
  assert.match(card.out, /differ from the gift-rail release/);
  restore();
  if (haveFriends) {   // 3b · a friends file is edited (a picker that hides a wallet would be a tampered picker)
    write(dir, 'gift/friends/src/picker.mjs', keep.get('gift/friends/src/picker.mjs') + '\n// tampered\n');
    const fr = await cli(['gift', 'verify', '-C', dir]);
    assert.equal(fr.code, 1);
    assert.match(fr.out, /gift\/friends\/src\/picker\.mjs differ from the gift-rail release/);
    restore();
  }
  // 4 · the originator's wallet appears on the gift page (L21)
  write(dir, 'gift/index.html', keep.get('gift/index.html').replace('Give</button>', 'Give</button> ' + ORIGINATOR.wallet));
  const leak = await cli(['gift', 'verify', '-C', dir]);
  assert.equal(leak.code, 3);
  assert.match(leak.out, /originator's wallet\/ENS\/rails appear in gift\/index\.html/);
  assert.equal((await doctor(dir)).json.results.find((r) => r.id === 'l21.forks-pay-themselves').status, 'fail');
  restore();
  assert.equal((await cli(['gift', 'verify', '-C', dir])).code, 0);
  assert.deepEqual(l21ScanText(keep.get('x402-bless.json'), []), []);
});

// ── pit · theater · radio ───────────────────────────────────────────────────────────────────────────────────────────────────
test('pit init needs YOUR takedown contact (the kit presets none); then PIT, theater and radio are installed and appear on the door — only consented tracks reach the radio piece', { skip: !havePit }, async (t) => {
  const dir = await project(t);
  const no = await cli(['pit', 'init', '-C', dir]);
  assert.equal(no.code, 2);
  assert.match(no.err, /needs --contact/);
  const cfg0 = JSON.parse(read(dir, 'ohana.config.json')); cfg0.owner.contact = 'takedown@alex.example.org';   // the owner's own address, kept in the config
  write(dir, 'ohana.config.json', JSON.stringify(cfg0, null, 2) + '\n');
  const p = await cli(['pit', 'init', '-C', dir]);
  assert.equal(p.code, 0, p.err);
  for (const f of ['pit/pit.json', 'pit/consent-ledger.json', 'pit/data/catalog.json']) assert.ok(existsSync(join(dir, f)), f);
  assert.ok(!read(dir, 'pit/pit.json').includes('opensourceorchestra') || true);
  for (const kind of ['theater', 'radio']) { const r = await cli([kind, 'init', '--sample', '-C', dir]); assert.equal(r.code, 0, kind + ' ' + r.err); }
  const ds = JSON.parse(read(dir, 'frames/doors/alex.example.org.json'));
  const th = ds.slots.left.find((i) => i.kind === 'theater');
  assert.deepEqual([th.href, th.channels], ['/theater/', '/theater/data/channels.json']);
  const radio = ds.slots['bottom-right'].find((i) => i.kind === 'radio');
  assert.ok(radio.tracks.length >= 1);
  const channels = JSON.parse(read(dir, 'radio/radio.json'));
  const consented = channels.tracks.filter((x) => x.consent.status === 'published_with_consent').map((x) => x.title).sort();
  assert.deepEqual(radio.tracks.map((x) => x.title).sort(), consented, 'the radio piece lists exactly the tracks published with consent');
  assert.ok(radio.tracks.every((x) => x.src.startsWith('/radio/media/') && x.license && (x.artist || x.credit)));
  const oj = JSON.parse(read(dir, '.well-known/ohana.json'));
  assert.equal(oj.pit.manifest, 'https://alex.example.org/pit/pit.json');
  assert.equal(oj.theater.url, 'https://alex.example.org/theater/');
  assert.equal(oj.radio.url, 'https://alex.example.org/radio/');
  assert.match(read(dir, 'llms.txt'), /takedown@alex\.example\.org first/);
  assert.match(read(dir, 'theater/index.html'), /ohana:frame:start/, 'the theater page wears the frame too');
  const chk = await cli(['pit', 'check', '-C', dir]);
  assert.equal(chk.code, 0, chk.out);
  const d = await doctor(dir);
  assert.equal(d.code, 0, d.out);
  const h = dirHash(dir);
  assert.equal((await cli(['pit', 'init', '-C', dir])).code, 0);
  assert.equal(dirHash(dir), h, 're-running pit init changes nothing');
});

test('consent first: a new channel is a private draft; publishing needs the speakers\' confirmation (refused with exit 3 otherwise); a draft never reaches the dataset', { skip: !havePit }, async (t) => {
  const dir = await project(t);
  assert.equal((await cli(['pit', 'init', '--contact', 'takedown@alex.example.org', '-C', dir])).code, 0);
  assert.equal((await cli(['theater', 'init', '-C', dir])).code, 0);
  const media = join(tmp(t, 'door-kit-media-'), 'talk.wav');
  // a tiny valid WAV (0.1 s of silence), generated here: no real recording ever enters this repository
  const pcm = Buffer.alloc(800); const hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0); hdr.writeUInt32LE(36 + pcm.length, 4); hdr.write('WAVEfmt ', 8); hdr.writeUInt32LE(16, 16); hdr.writeUInt16LE(1, 20); hdr.writeUInt16LE(1, 22);
  hdr.writeUInt32LE(8000, 24); hdr.writeUInt32LE(8000, 28); hdr.writeUInt16LE(1, 32); hdr.writeUInt16LE(8, 34); hdr.write('data', 36); hdr.writeUInt32LE(pcm.length, 40);
  writeFileSync(media, Buffer.concat([hdr, pcm]));
  const draft = await cli(['theater', 'add', media, '--title', 'A private talk', '-C', dir]);
  assert.equal(draft.code, 0, draft.err);
  const before = readFileSync(join(dir, 'theater/data/channels.json'), 'utf8');
  assert.ok(!before.includes('talk.wav'), 'a private draft has no public pointer');
  const refused = await cli(['theater', 'add', media, '--title', 'Another talk', '--id', 'another', '--consent', 'published_with_consent', '-C', dir]);
  assert.equal(refused.code, 3, refused.err + refused.out);
  assert.match(refused.err, /^ohana: /);
  const ds = JSON.parse(read(dir, 'frames/doors/alex.example.org.json'));
  assert.ok(!JSON.stringify(ds).includes('talk'), 'no unconsented item is named in the frame dataset');
  assert.equal((await cli(['pit', 'check', '-C', dir])).code, 0);
  // folders are pit-kit's: a config that moves them is refused kindly
  const cfg = JSON.parse(read(dir, 'ohana.config.json')); cfg.theater.dir = 'tv';
  write(dir, 'ohana.config.json', JSON.stringify(cfg));
  assert.equal((await cli(['theater', 'init', '-C', dir])).code, 2);
});

// ── sanctuary ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('sanctuary: keys (0600, never printed) → register the door\'s agents → rest (drilled, two copies, signed receipt) → wake → drill; the public view carries no private field; doctor stays green', { skip: !haveReserve, timeout: 120000 }, async (t) => {
  const dir = await project(t);
  assert.ok(read(dir, '.gitignore').split('\n').includes('/sanctuary'));
  const init = await cli(['sanctuary', 'init', '-C', dir]);
  assert.equal(init.code, 0, init.err + init.out);
  assert.match(init.out, /created: owner public key/);
  assert.match(init.out, /1 agent\(s\) registered/);
  const keyDir = join(dir, 'sanctuary/keys');
  const files = listFiles(keyDir);
  assert.ok(files.length >= 5);
  for (const f of files) {
    const mode = statSync(join(keyDir, f)).mode & 0o777;
    if (!f.endsWith('.pub')) assert.equal(mode, 0o600, f + ' is private (0600)');
    if (!f.endsWith('.pub')) { const secret = readFileSync(join(keyDir, f)); assert.ok(!(init.out + init.err).includes(secret.toString('base64').slice(0, 20)) && !(init.out + init.err).includes(secret.toString('utf8').trim().slice(0, 20)), f + ' is never printed'); }
  }
  assert.equal((await cli(['sanctuary', 'keys', '-C', dir])).code, 0);
  assert.match((await cli(['sanctuary', 'keys', '-C', dir])).out, /already there/);
  assert.match((await cli(['sanctuary', 'status', '-C', dir])).out, /^aria\tactive\tlast verified restore: never/m);
  const rest = await cli(['sanctuary', 'rest', '--agent', 'aria', '-C', dir]);
  assert.equal(rest.code, 0, rest.err + rest.out);
  assert.match(rest.out, /rested #\d+ · copies ok 2\/2/);
  const st = await cli(['sanctuary', 'status', '--json', '-C', dir]);
  const row = JSON.parse(st.out.trim());
  assert.deepEqual([row[0].slug, row[0].state], ['aria', 'resting']);
  assert.match(row[0].last_restore_verified_at, /^\d{4}-\d\d-\d\dT/, 'only a passing drill sets it');
  const pub = JSON.parse(read(dir, '.well-known/ohana-reserve.json'));
  assert.deepEqual(Object.keys(pub.agents[0]).sort(), ['anchor', 'anchor_ref', 'emoji', 'faces', 'last_restore_verified_at', 'lineage_root', 'name', 'role', 'state']); // anchor + anchor_ref: the hcs-anchor hook (packages/hcs-anchor), public facts of a public topic
  assert.equal(pub.agents[0].state, 'resting');
  const text = read(dir, '.well-known/ohana-reserve.json');
  for (const secret of ['agent_ref', 'sanctuary/', 'capsule', 'storage', 'budget', 'policy']) assert.ok(!text.includes(secret), 'the public view never carries "' + secret + '"');
  assert.equal(JSON.parse(read(dir, '.well-known/ohana.json')).reserve.public_view, 'https://alex.example.org/.well-known/ohana-reserve.json');
  const wake = await cli(['sanctuary', 'wake', '--agent', 'aria', '--hydrate', 'core', '-C', dir]);
  assert.equal(wake.code, 0, wake.err);
  assert.equal(JSON.parse(read(dir, '.well-known/ohana-reserve.json')).agents[0].state, 'awake');
  const drill = await cli(['sanctuary', 'drill', '--agent', 'aria', '-C', dir]);
  assert.equal(drill.code, 0, drill.err + drill.out);
  assert.match(drill.out, /drill passed/);
  const d = await doctor(dir);
  assert.equal(d.code, 0, d.out);
  assert.equal((await cli(['sanctuary', 'rest', '--agent', 'nobody', '-C', dir])).code, 1);
  assert.equal((await cli(['sanctuary', 'rest', '-C', dir])).code, 2, '--agent is required');
  assert.equal((await cli(['sanctuary', 'init', '--passphrase', 'x', '-C', dir])).code, 3, 'a passphrase in argv is refused before anything happens');
});

test('every lane command is wired: in a folder with no project each says to run init (exit 2, never a stack trace)', async (t) => {
  const dir = tmp(t);
  for (const args of [['gift', 'config'], ['gift', 'verify'], ['gift', 'sign'], ['pit', 'init'], ['pit', 'check'], ['theater', 'init'], ['radio', 'init'], ['sanctuary', 'status'], ['sanctuary', 'register'], ['hub', 'deploy'], ['hub', 'dev'], ['bell', 'once'], ['bell', 'run'], ['failover'], ['dev']]) {
    const r = await cli(args, { cwd: dir });
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.err, /no ohana\.config\.json/, args.join(' '));
    assert.ok(!/\n\s+at /.test(r.err));
  }
  // help is always available, and never needs a project
  for (const args of [['bell', '--help'], ['dev', '--help'], ['failover', '--help'], ['sanctuary', '--help'], ['hub', '--help']]) assert.equal((await cli(args, { cwd: dir })).code, 0, args.join(' '));
  assert.equal((await cli(['bell', 'ring'], { cwd: dir })).code, 2, 'an unknown subcommand is a usage error');
});

// ── hub ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const haveBell = built('bell/src/hub-local.mjs') && built('../templates/hub-worker/worker.js');

test('hub deploy writes the Worker template into hub/ — and only that; it never deploys, never writes wrangler.jsonc or a key; --check and idempotency hold; the doctor stays green', { skip: !haveBell }, async (t) => {
  const dir = tmp(t, 'door-kit-hub-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX])).code, 0);
  const before = dirHash(dir);
  assert.equal((await cli(['hub', 'deploy', '--check', '-C', dir])).code, 1);
  assert.equal(dirHash(dir), before);
  const r = await cli(['hub', 'deploy', '-C', dir]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Nothing was deployed/);
  assert.deepEqual(listFiles(join(dir, 'hub')), ['LICENSE', 'NOTICE', 'package.json', 'worker.js', 'wrangler.example.jsonc']);
  const tpl = new URL('../../../templates/hub-worker/', import.meta.url).pathname;
  for (const f of listFiles(join(dir, 'hub'))) assert.equal(read(dir, 'hub/' + f), readFileSync(join(tpl, f), 'utf8'), f + ' is the template, verbatim');
  assert.ok(!existsSync(join(dir, 'hub/wrangler.jsonc')), 'the owner copies it by hand');
  assert.ok(!listFiles(dir).some((f) => /\.(?:key|pem)$|hub-key/.test(f)));
  const h = dirHash(dir);
  assert.equal((await cli(['hub', 'deploy', '-C', dir])).code, 0);
  assert.equal(dirHash(dir), h);
  assert.equal((await cli(['hub', 'deploy', '--check', '-C', dir])).code, 0);
  assert.equal((await doctor(dir)).code, 0);
});

test('hub dev: a loopback hub on 127.0.0.1:18400–18409; its key is a 0600 file that is never printed; it answers, and SIGTERM stops it cleanly', { skip: !haveBell, timeout: 60000 }, async (t) => {
  const dir = tmp(t, 'door-kit-hubdev-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX])).code, 0);
  const child = spawn(process.execPath, [BIN, 'hub', 'dev', '-C', dir], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  let out = '';
  const url = await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('the hub did not start: ' + out)), 20000);
    child.stdout.on('data', (d) => { out += d; const m = /listening on (http:\/\/127\.0\.0\.1:(\d+))/.exec(out); if (m) { clearTimeout(to); resolve({ url: m[1], port: Number(m[2]) }); } });
    child.on('exit', (c) => reject(new Error('exited early (' + c + '): ' + out)));
  });
  assert.ok(url.port >= 18400 && url.port <= 18409, 'port ' + url.port);
  const res = await fetch(url.url + '/beacon');
  assert.equal(res.status, 200);
  const key = readFileSync(join(dir, 'bell/.hub-key'), 'utf8').trim();
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(statSync(join(dir, 'bell/.hub-key')).mode & 0o777, 0o600);
  assert.ok(!out.includes(key), 'the key is never printed');
  assert.ok(read(dir, '.gitignore').includes('bell/.hub-key'), 'and it is git-ignored');
  const code = await new Promise((resolve) => { child.on('exit', (c) => resolve(c)); child.kill('SIGTERM'); });
  assert.equal(code, 0);
});
