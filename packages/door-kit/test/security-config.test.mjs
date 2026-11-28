// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// HARDENING (task X) · the kit halves of two site findings that lane G handed over (docs/SECURITY-NOTES.md, "lane F"):
//   SITE-8  a key or a seed pasted into the wrong FREE-TEXT field ("Name of your door") is a bare 64-hex or an unlabelled word list. The labelled-secret scan
//           (a key label for hex, a "seed" label for a phrase) cannot see it, so it was WRITTEN into llms.txt, ohana.json, the dataset and the config.
//   SITE-1  the web demo's synthetic wallets have keys anyone can derive from public seeds: a door that pays one pays nobody (law L21).
// Each test fails on the old code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tmp, cli, ALEX, read, write } from './helpers.mjs';
import { validateConfig } from '../src/kit/config.mjs';
import { buildKit } from '../src/kit/build.mjs';
import { looksLikeSecretText } from '../src/kit/secrets.mjs';
import { SYNTHETIC_DEMO_WALLETS } from '../src/kit/constants.mjs';
import { toChecksumAddress } from '../src/kit/keccak.mjs';

const HEX = 'ab'.repeat(32);
const PHRASE12 = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
const raw = (over = {}) => ({ spec: 'ohana-door/0.1', site: { name: 'Door', origin: 'https://door.example', ...(over.site || {}) }, owner: { name: 'Owner', ...(over.owner || {}) }, agents: over.agents || [{ slug: 'aria', name: 'Aria' }], ...(over.top || {}) });

test('SITE-8: a bare 64-hex or an unlabelled seed phrase in ANY free-text field is refused (law: secrets, exit 3) — the value is never echoed, and nothing is built', () => {
  const where = [
    ['site.name', raw({ site: { name: '0x' + HEX, origin: 'https://door.example' } }), '/site/name'],
    ['site.description (bare hex)', raw({ site: { name: 'Door', origin: 'https://door.example', description: HEX } }), '/site/description'],
    ['site.description (embedded)', raw({ site: { name: 'Door', origin: 'https://door.example', description: 'our wallet key is 0x' + HEX + ' enjoy' } }), '/site/description'],
    ['owner.name (phrase)', raw({ owner: { name: PHRASE12 } }), '/owner/name'],
    ['agents[].name', raw({ agents: [{ slug: 'aria', name: PHRASE12 }] }), '/agents/0/name'],
    ['frame.doors[].tip', raw({ top: { frame: { doors: [{ label: 'x', href: '/x', tip: 'k ' + HEX }] } } }), '/frame/doors/0/tip'],
    ['frame.doors[].label', raw({ top: { frame: { doors: [{ label: '0x' + HEX, href: '/x' }] } } }), '/frame/doors/0/label'],
  ];
  for (const [label, r, pointer] of where) {
    const v = validateConfig(r);
    assert.equal(v.ok, false, label);
    assert.equal(v.refused, true, label + ' is a law refusal');
    const e = v.errors.find((x) => x.path === pointer && x.law === 'secrets');
    assert.ok(e, label + ': ' + JSON.stringify(v.errors));
    assert.ok(['secret', 'secret-lookalike-text'].includes(e.code), 'reported once, by the labelled scan or by the free-text rule: ' + e.code);
    assert.equal(v.errors.filter((x) => x.path === pointer).length, 1, 'reported once');
    assert.ok(!JSON.stringify(v).includes(HEX) && !JSON.stringify(v).includes('abandon'), label + ': the offending text is never echoed');
    const b = buildKit(r, { level: 1, today: '2026-11-28' });
    assert.equal(b.ok, false, label);
    assert.equal(b.files.size, 0);
  }
  // ordinary text is untouched: prose with capitals/punctuation/short words, a 12-word sentence with a full stop, numbers, a 63- and a 65-character hex run, an address-shaped 40-hex
  for (const ok of ['Alex Door — songs, friends & a little noise.', 'we make music and share it with anyone who wants to sing along tonight friends.', 'The quick brown fox jumps over the lazy dog again and again today',
    'sha256 of the release: ' + 'ab'.repeat(31) + 'a', 'ab'.repeat(33), 'wallet 0x' + 'ab'.repeat(20), 'Café Ōlelo 🌺 日本語']) {
    assert.equal(validateConfig(raw({ site: { name: 'Door', origin: 'https://door.example', description: ok } })).ok, true, ok.slice(0, 40));
  }
  assert.equal(looksLikeSecretText(undefined), false);
  assert.equal(looksLikeSecretText(HEX), true);
  assert.equal(looksLikeSecretText('abandon ability able about above absent absorb abstract absurd abuse access'), false, '11 words is not a seed phrase');
});

test('SITE-8 (CLI): a key or a seed in a text field of ohana.config.json refuses `door add` (exit 3) and writes nothing; the doctor says so too (a key in a command line is refused earlier still: law L2)', async (t) => {
  const dir = tmp(t, 'door-kit-cfg-');
  assert.equal((await cli(['init', dir, '--starter', ...ALEX, '--frames', 'cdn'])).code, 0);
  const cfg = JSON.parse(read(dir, 'ohana.config.json'));
  for (const [label, edit] of [['bare hex', (c) => { c.site.description = HEX; }], ['a phrase', (c) => { c.owner.name = PHRASE12; }]]) {
    const c = JSON.parse(JSON.stringify(cfg)); edit(c);
    write(dir, 'ohana.config.json', JSON.stringify(c, null, 2) + '\n');
    const before = read(dir, 'llms.txt');
    const r = await cli(['door', 'add', '-C', dir]);
    assert.equal(r.code, 3, label + ': ' + r.err + r.out);
    assert.match(r.err, /refused by a law/);
    assert.ok(!r.err.includes(HEX) && !r.out.includes(HEX) && !r.err.includes('abandon'), 'never echoed');
    assert.equal(read(dir, 'llms.txt'), before, 'nothing was rewritten');
    assert.equal((await cli(['doctor', '-C', dir])).code, 3, label);
  }
  // …and on the command line the same value is refused before anything is read
  const r2 = await cli(['init', tmp(t, 'door-kit-cfg-'), '--yes', '--name', '0x' + HEX, '--origin', 'https://alex.example.org', '--owner', 'Alex']);
  assert.equal(r2.code, 3);
  assert.ok(!r2.err.includes(HEX));
});

test('SITE-8: a 64-hex Sui or NEAR address is a real address and is KEPT, with a plain warning (the shapes cannot be told apart); other families are unchanged', () => {
  for (const fam of ['sui', 'near']) {
    const v = validateConfig(raw({ owner: { name: 'O', wallets: { [fam]: (fam === 'sui' ? '0x' : '') + HEX } } }));
    assert.equal(v.ok, true, fam + ' ' + JSON.stringify(v.errors));
    assert.ok(v.warnings.some((w) => w.code === 'wallet-hex64' && w.path === '/owner/wallets/' + fam), fam);
    assert.ok(!JSON.stringify(v.warnings).includes(HEX), 'the warning does not echo it');
  }
  assert.equal(validateConfig(raw({ owner: { name: 'O', wallets: { sui: '0x' + 'cd'.repeat(32) } } })).warnings.filter((w) => w.code === 'wallet-hex64').length, 1);
  assert.equal(validateConfig(raw({ owner: { name: 'O', wallets: { near: 'alex.near' } } })).warnings.filter((w) => w.code === 'wallet-hex64').length, 0, 'a named NEAR account is not a hex key');
});

test('SITE-1 (kit side): the web demo\'s synthetic wallets are refused as an owner wallet (law L21, exit 3) — in any letter case and any family that takes an EVM address', async (t) => {
  assert.equal(SYNTHETIC_DEMO_WALLETS.length, 3);
  for (const addr of SYNTHETIC_DEMO_WALLETS) {
    for (const form of [addr, addr.toUpperCase().replace('0X', '0x'), toChecksumAddress(addr)]) {
      for (const fam of ['evm', 'tempo']) {
        const v = validateConfig(raw({ owner: { name: 'O', wallets: { [fam]: form } } }));
        assert.equal(v.ok, false, fam + ' ' + form);
        assert.equal(v.refused, true);
        const e = v.errors.find((x) => x.code === 'synthetic-demo-wallet');
        assert.ok(e && e.law === 'l21' && e.path === '/owner/wallets/' + fam, JSON.stringify(v.errors));
        assert.equal(v.errors.filter((x) => x.path === '/owner/wallets/' + fam).length, 1, 'reported once');
      }
    }
  }
  // a real, checksummed address of someone else's is fine
  assert.equal(validateConfig(raw({ owner: { name: 'O', wallets: { evm: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' } } })).ok, true);
  // the CLI refuses it too, and the doctor of an existing door that carries it says so
  const dir = tmp(t, 'door-kit-cfg-');
  const r = await cli(['init', dir, ...ALEX, '--evm', toChecksumAddress(SYNTHETIC_DEMO_WALLETS[0])]);
  assert.equal(r.code, 3, r.err + r.out);
  assert.match(r.err, /synthetic-demo-wallet|web demo/);
});

test('SITE-1 (kit side): the constants are the addresses of the web demo\'s three seeds (a changed seed must fail here, not silently pay somebody)', async () => {
  const dw = await import(new URL('../../gift-rail/src/demo-wallet.mjs', import.meta.url).href);
  const seeds = ['ohana-wizard synthetic demo owner · nobody owns this wallet', 'ohana-site synthetic demo owner · nobody owns this wallet', 'ohana-site synthetic demo giver · nobody owns this wallet'];
  assert.deepEqual(seeds.map((s) => dw.createSyntheticSigner(s).address.toLowerCase()).sort(), [...SYNTHETIC_DEMO_WALLETS].sort());
});
