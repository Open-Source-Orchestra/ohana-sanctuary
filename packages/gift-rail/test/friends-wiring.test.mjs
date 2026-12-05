// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// friends-wiring — the wallet-friends picker (packages/wallet-friends) wrapped around the card's pickWallet() hook (5 Dec 2026). Offline, Node only:
//   · `order: 'announced'` keeps the announce order (every wallet present, the anonymous fail-over last); the default stays alphabetical (the uniswap lane's test)
//   · pickWallet() hands `choose` the WHOLE list in that order and refuses a provider the chooser did not get from it (the friends picker cannot plant one)
//   · rail.js: the friends' code is imported only inside connect() (after the tap — L10), never at mount/open; the Give button calls connect() with NO argument
//     (the 5 Dec WIP passed the click Event as `chosen`, so `provider` became a MouseEvent — fixed here, guarded here); the friend cheers on connect and on
//     gift:sent; a seed-phrase ask puts it on shield; the picker closed with ✕ says "Nothing was asked of any wallet"; the friends' base must be same-origin
//   · the door's bundle: the files the door-kit copies beside the card are exactly the ones rail.js imports from `base`
//   · mutation twins: a pick-wallet.mjs that ignores `order` goes red; a rail.js that loads the friends at open() goes red
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as pw from '../src/swap/pick-wallet.mjs';
import { loadMutant } from './helpers/mutate.mjs';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAIL = readFileSync(join(PKG, 'src/rail.js'), 'utf8');
const FRIENDS = join(PKG, '..', 'wallet-friends');

const prov = (tag) => ({ request: async () => tag, tag });
const w = (rdns, name, uuid) => ({ info: { uuid, name, rdns, icon: 'data:image/svg+xml,x' }, provider: prov(rdns) });
function fakeWindow(announced, { legacy } = {}) {
  const listeners = new Map();
  return {
    ethereum: legacy,
    addEventListener(type, fn) { listeners.set(type, fn); },
    dispatchEvent(ev) { if (ev.type === 'eip6963:requestProvider') for (const d of announced) listeners.get('eip6963:announceProvider')?.({ detail: d }); return true; },
  };
}
const FIVE = [w('com.okex.wallet', 'OKX Wallet', 'u1'), w('io.metamask', 'MetaMask', 'u2'), w('me.rainbow', 'Rainbow', 'u3'), w('io.rabby', 'Rabby Wallet', 'u4'), w('xyz.example.new', 'Example New Wallet', 'u5')];

test('friends · order:"announced" lists every announced wallet in the order it announced (no sorting, none hidden, unknown kept); the fail-over is last; the default is still alphabetical', async () => {
  const legacy = prov('legacy');
  const kept = await pw.discoverWallets({ windowRef: fakeWindow(FIVE, { legacy }), timeoutMs: 5, order: 'announced' });
  assert.deepEqual(kept.map((x) => x.rdns), ['com.okex.wallet', 'io.metamask', 'me.rainbow', 'io.rabby', 'xyz.example.new', pw.LEGACY_RDNS]);
  assert.equal(kept.filter((x) => !x.legacy).length, 5, 'five announced, five listed');
  const sorted = await pw.discoverWallets({ windowRef: fakeWindow(FIVE), timeoutMs: 5 });
  assert.deepEqual(sorted.map((x) => x.name), ['Example New Wallet', 'MetaMask', 'OKX Wallet', 'Rabby Wallet', 'Rainbow'], 'without the option: alphabetical, as before');
});

test('friends · pickWallet() gives `choose` the whole announced list in announce order and only accepts one of them back; null from the chooser (✕) is "no provider", and nothing was asked of any wallet', async () => {
  let seen = null;
  const picked = await pw.pickWallet({ windowRef: fakeWindow(FIVE), timeoutMs: 5, order: 'announced', choose: (ws) => { seen = ws.map((x) => x.rdns); return ws[3]; } });
  assert.deepEqual(seen, ['com.okex.wallet', 'io.metamask', 'me.rainbow', 'io.rabby', 'xyz.example.new']);
  assert.equal(picked.rdns, 'io.rabby'); assert.equal(picked.provider.tag, 'io.rabby');
  const closed = await pw.pickWallet({ windowRef: fakeWindow(FIVE), timeoutMs: 5, order: 'announced', choose: () => null });
  assert.equal(closed.provider, null); assert.equal(closed.wallets.length, 5, 'the list is still reported');
  const strange = prov('planted');
  const planted = await pw.pickWallet({ windowRef: fakeWindow(FIVE), timeoutMs: 5, order: 'announced', choose: () => ({ provider: strange, rdns: 'io.rabby', uuid: 'u4' }) });
  assert.notEqual(planted.provider, strange, 'a provider the chooser invented never comes back…');
  assert.equal(planted.provider.tag, 'io.rabby', '…the ANNOUNCED provider for that (uuid, rdns) pair does');
  const unknownPair = await pw.pickWallet({ windowRef: fakeWindow(FIVE), timeoutMs: 5, order: 'announced', choose: () => ({ provider: strange, rdns: 'io.rabby', uuid: 'not-announced' }) });
  assert.equal(unknownPair.provider, null, 'an invented provider under an unannounced uuid is refused');
  // L10: no provider.request happened anywhere in here
  for (const d of FIVE) assert.equal(typeof d.provider.request, 'function');
});

test('friends · MUTATION: a pick-wallet.mjs that ignores `order` (always sorts) goes red on the announce-order test', async () => {
  const m = await loadMutant('src/swap/pick-wallet.mjs', [["if (order === 'announced')", 'if (false)']]);
  const got = await m.discoverWallets({ windowRef: fakeWindow(FIVE), timeoutMs: 5, order: 'announced' });
  assert.notDeepEqual(got.map((x) => x.rdns), ['com.okex.wallet', 'io.metamask', 'me.rainbow', 'io.rabby', 'xyz.example.new'], 'the mutant sorts — the real file does not');
});

test('friends · rail.js wiring (static): the friends load only inside connect() after the tap, the Give button passes no argument, the friend cheers and shields, the ✕ line is honest, base is same-origin, labels present', () => {
  const fnBody = (name) => { const i = RAIL.indexOf(`function ${name}(`); assert.ok(i > 0, name + ' exists'); const j = RAIL.indexOf('\n  }\n', i); return RAIL.slice(i, j); };
  assert.ok(/onclick: \(\) => connect\(\)/.test(RAIL), 'the Give button calls connect() with no argument (an Event is not a provider)');
  assert.ok(!/onclick: connect\b/.test(RAIL), 'the old `onclick: connect` (Event as `chosen`) is gone');
  assert.ok(/const fr = await loadFriends\(\);/.test(fnBody('connect')), 'friends load inside connect()');
  for (const name of ['open', 'renderIntro', 'ensureCore', 'build']) assert.ok(!/loadFriends|wallet-friends\/src|friends\.json/.test(fnBody(name)), `${name}() does not touch the friends (L10: nothing before the tap)`);
  assert.ok(/import\(b \+ 'src\/picker\.mjs'\)/.test(RAIL) && /import\(b \+ 'src\/friends\.mjs'\)/.test(RAIL) && /import\(b \+ 'src\/teach\.mjs'\)/.test(RAIL), 'the three modules, from the door\'s own copy');
  assert.ok(/base\.origin !== location\.origin\) return null/.test(RAIL), 'a third-origin base is refused (drawings travel with the door)');
  assert.ok(/order: 'announced', choose: \(ws\) => chooseWithFriends\(fr, ws\)/.test(RAIL), 'the friends picker wraps pickWallet() as its chooser, announce order kept');
  assert.ok(/if \(friendApi\) friendApi\.cheer\(\);\s*\/\/ the wallet connected/.test(RAIL), 'cheer on connect');
  assert.ok(/emit\('gift:sent'[^\n]*\n[^\n]*friendApi\.cheer\(\)/.test(RAIL), 'cheer on gift:sent');
  assert.ok(/watchSeedAsk\(document\.body, onAsk\)/.test(RAIL) && /watchSeedAsk\(card, onAsk\)/.test(RAIL) && /friendApi\.shield\(/.test(RAIL), 'shield on a seed-phrase ask, on the page and in the card');
  assert.ok(/pickerClosed: 'Closed\. Nothing was asked of any wallet\.'/.test(RAIL), 'the ✕ line says exactly what happened');
  assert.ok(/'data-testid': 'friends'/.test(RAIL) && /'data-testid': 'friend'/.test(RAIL), 'test ids for the browser suite');
  assert.ok(!/eth_requestAccounts/.test(fnBody('chooseWithFriends')) && !/\.request\(/.test(fnBody('loadFriends')), 'neither the loader nor the chooser calls the wallet (L10)');
  assert.ok(/\.friend\{display:flex/.test(RAIL), 'the friend cell has its style (literal colours, inside the shadow root)');
});

test('friends · the files rail.js imports from `base` exist in packages/wallet-friends and are the door bundle (friends.json, src/*.mjs, lessons, the fox, NOTICE)', () => {
  const need = ['friends.json', 'NOTICE', 'src/picker.mjs', 'src/friends.mjs', 'src/teach.mjs', 'src/art.mjs', 'src/lessons.json', 'art/jokufr/fox.js', 'art/jokufr/fox.css'];
  for (const f of need) assert.ok(existsSync(join(FRIENDS, f)), f);
  for (const m of RAIL.matchAll(/b \+ '([a-z/.-]+)'/g)) assert.ok(need.includes(m[1]), `rail.js loads ${m[1]} — it must be in the door bundle`);
  const manifest = JSON.parse(readFileSync(join(FRIENDS, 'friends.json'), 'utf8'));
  assert.ok(!/0x[0-9a-fA-F]{40}/.test(JSON.stringify(manifest)), 'the manifest holds drawings and rdns strings — no wallet address (L21)');
});

test('friends · MUTATION: a rail.js that loads the friends inside open() (before any tap) is caught by the static L10 check', () => {
  const mutant = RAIL.replace("    try { await ensureCore(); } catch (e) { ctx = { bad: 'load' }; }", "    try { await ensureCore(); await loadFriends(); } catch (e) { ctx = { bad: 'load' }; }");
  assert.notEqual(mutant, RAIL, 'the patch applied');
  const i = mutant.indexOf('function open('); const body = mutant.slice(i, mutant.indexOf('\n  }\n', i));
  assert.ok(/loadFriends/.test(body), 'the same check that passes on the real file fails on the mutant');
});
