// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// picker.test.mjs — the one picker, every wallet equal. Offline: a FAKE EIP-6963 announcer on a Node EventTarget stands in for the window.
//   · 0 / 1 / 5 / unknown wallets: announce order preserved, none hidden, the generic friend for the unknown, NO default anywhere
//   · a re-announce (same uuid) is one wallet; a look-alike (same rdns, new uuid) is TWO rows, both marked, none dropped
//   · garbage announcements (no provider.request) are not listed; the legacy window.ethereum fail-over only when nobody announced
//   · the manifest is refused when broken (fail closed); rdns strings in friends.json are reverse-DNS shaped and carry a source URL + date
//   · phone links come back to the page and name only wallets whose link format was verified
//   · MUTATION TWINS: a picker that sorts known wallets first, or pre-selects, or hides the unknown, goes red through the same assertions
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMutant } from './helpers/mutate.mjs';
import * as P from '../src/picker.mjs';

const manifest = JSON.parse(readFileSync(new URL('../friends.json', import.meta.url), 'utf8'));
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

/** A fake window: an EventTarget with a fake announcer attached. `announce(rdns, name, uuid?)` behaves like a wallet extension. */
function fakeWindow({ ethereum } = {}) {
  const win = new EventTarget();
  if (ethereum) win.ethereum = ethereum;
  let n = 0;
  const provider = (rdns) => ({ request: async () => { throw new Error('not in this test: ' + rdns); } });
  win.announce = (rdns, name, uuid) => {
    const info = { uuid: uuid || `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, name, icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', rdns };
    const detail = Object.freeze({ info, provider: provider(rdns) });
    win.dispatchEvent(new CustomEvent(P.ANNOUNCE, { detail }));
    win.addEventListener(P.REQUEST, () => win.dispatchEvent(new CustomEvent(P.ANNOUNCE, { detail })));
    return detail;
  };
  return win;
}
const FIVE = [['io.metamask', 'MetaMask'], ['io.rabby', 'Rabby Wallet'], ['me.rainbow', 'Rainbow'], ['com.coinbase.wallet', 'Coinbase Wallet'], ['com.okex.wallet', 'OKX Wallet']];

/** The assertions every picker must pass — shared with the mutation twins so a weakened picker fails THE SAME checks. */
async function equalityContract(mod) {
  // 0 wallets
  let win = fakeWindow();
  let d = mod.discover({ win, manifest, settleMs: 10 });
  assert.deepEqual(await d.settled, []);
  assert.equal(mod.rowsFor(d.wallets, manifest).length, 0);
  // 1 wallet: listed, never auto-selected
  win = fakeWindow(); win.announce('io.rabby', 'Rabby Wallet');
  d = mod.discover({ win, manifest, settleMs: 10 });
  let rows = mod.rowsFor(await d.settled, manifest);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].friendId, 'lapaki');
  for (const r of rows) assert.ok(!('selected' in r) && !('default' in r), 'no default anywhere');
  // 5 wallets announced BEFORE the picker: announce order preserved (the request makes them re-announce in the same order)
  win = fakeWindow(); for (const [r, n] of FIVE) win.announce(r, n);
  d = mod.discover({ win, manifest, settleMs: 10 });
  rows = mod.rowsFor(await d.settled, manifest);
  assert.deepEqual(rows.map((r) => r.rdns), FIVE.map(([r]) => r), 'announce order, no favourite');
  assert.deepEqual(rows.map((r) => r.friendId), ['jokufr', 'lapaki', 'anuenue', 'kai', 'po']);
  // 5 in a DIFFERENT order, announced AFTER the picker started listening: still their order
  const shuffled = [FIVE[4], FIVE[1], FIVE[3], FIVE[0], FIVE[2]];
  win = fakeWindow(); d = mod.discover({ win, manifest, settleMs: 10 }); for (const [r, n] of shuffled) win.announce(r, n);
  rows = mod.rowsFor(await d.settled, manifest);
  assert.deepEqual(rows.map((r) => r.rdns), shuffled.map(([r]) => r));
  // unknown wallet: listed with the generic friend, never hidden, same position it announced in
  win = fakeWindow(); win.announce('io.metamask', 'MetaMask'); win.announce('xyz.example.newwallet', 'Example New Wallet'); win.announce('me.rainbow', 'Rainbow');
  d = mod.discover({ win, manifest, settleMs: 10 });
  rows = mod.rowsFor(await d.settled, manifest);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].rdns, 'xyz.example.newwallet');
  assert.equal(rows[1].friendId, manifest.generic);
  assert.equal(rows[1].known, false);
  return true;
}

describe('wallet-friends · picker (every wallet equal)', () => {
  it('0 · 1 · 5 · unknown: order kept, none hidden, generic friend used, no default', async () => { assert.ok(await equalityContract(P)); });

  it('a re-announce with the same uuid is one wallet; a look-alike with the same rdns is two rows, both marked twin, none dropped', async () => {
    const win = fakeWindow();
    const d = P.discover({ win, manifest, settleMs: 10 });
    win.announce('io.metamask', 'MetaMask', '11111111-1111-4111-8111-111111111111');
    win.announce('io.metamask', 'MetaMask', '11111111-1111-4111-8111-111111111111');       // the same wallet again
    d.request();                                                                           // and once more through our own request
    await tick();
    assert.equal(d.wallets.length, 1);
    win.announce('io.metamask', 'MetaMask (look-alike)');
    await tick();
    assert.equal(d.wallets.length, 2, 'the look-alike is listed, not dropped');
    assert.ok(d.wallets.every((w) => w.twin), 'both rows are marked');
    assert.deepEqual(d.wallets.map((w) => w.friendId), ['jokufr', 'jokufr'], 'the rdns chooses only a drawing');
  });

  it('garbage announcements are not listed; late announcements still arrive (the listener is never removed)', async () => {
    const win = fakeWindow();
    const d = P.discover({ win, manifest, settleMs: 10 });
    win.dispatchEvent(new CustomEvent(P.ANNOUNCE, { detail: { info: { name: 'no provider' } } }));
    win.dispatchEvent(new CustomEvent(P.ANNOUNCE, { detail: null }));
    win.dispatchEvent(new CustomEvent(P.ANNOUNCE));
    await d.settled;
    assert.equal(d.wallets.length, 0);
    let changes = 0; d.onChange(() => { changes += 1; });
    win.announce('io.rabby', 'Rabby Wallet');
    await tick();
    assert.equal(d.wallets.length, 1); assert.equal(changes, 1);
  });

  it('legacy window.ethereum is a fail-over ONLY when nobody announced — one row, generic friend, marked legacy', async () => {
    const eth = { request: async () => [] };
    let d = P.discover({ win: fakeWindow({ ethereum: eth }), manifest, settleMs: 10 });
    let rows = P.rowsFor(await d.settled, manifest);
    assert.equal(rows.length, 1); assert.equal(rows[0].legacy, true); assert.equal(rows[0].friendId, manifest.generic); assert.equal(rows[0].provider, eth);
    const win = fakeWindow({ ethereum: eth }); win.announce('io.rabby', 'Rabby Wallet');
    d = P.discover({ win, manifest, settleMs: 10 });
    rows = P.rowsFor(await d.settled, manifest);
    assert.equal(rows.length, 1); assert.equal(rows[0].legacy, false, 'an announcing wallet means no legacy row');
  });

  it('friendIdFor: known → its friend; unknown, empty, malformed → the generic friend; the fox answers only to io.metamask', () => {
    assert.equal(P.friendIdFor('io.rabby', manifest), 'lapaki');
    assert.equal(P.friendIdFor('me.rainbow', manifest), 'anuenue');
    assert.equal(P.friendIdFor('com.coinbase.wallet', manifest), 'kai');
    assert.equal(P.friendIdFor('com.okex.wallet', manifest), 'po');
    assert.equal(P.friendIdFor('io.metamask', manifest), 'jokufr');
    for (const bad of ['xyz.unknown', '', null, undefined, 'not an rdns', 'IO.METAMASK.', '__proto__', 'constructor']) assert.equal(P.friendIdFor(bad, manifest), manifest.generic, String(bad));
    assert.equal(Object.values(manifest.rdns).filter((e) => e.friend === 'jokufr').length, 1);
  });

  it('the manifest: schema, every rdns reverse-DNS shaped with a source URL and a verified date, every friend with ≥ 2 lessons; a broken one is refused', () => {
    assert.deepEqual(P.checkManifest(manifest), []);
    for (const [rdns, e] of Object.entries(manifest.rdns)) { assert.ok(P.isRdns(rdns), rdns); assert.match(e.source, /^https:\/\//); assert.match(e.verified, /^2026-\d\d-\d\d/); }
    for (const must of ['io.metamask', 'io.rabby', 'me.rainbow', 'com.coinbase.wallet', 'com.okex.wallet']) assert.ok(manifest.rdns[must], must + ' is in the manifest');
    const broken = structuredClone(manifest); broken.rdns['not an rdns'] = { friend: 'kai', source: 'https://x', verified: '2026-12-05' };
    assert.ok(P.checkManifest(broken).some((p) => /reverse-DNS/.test(p)));
    const noSource = structuredClone(manifest); delete noSource.rdns['io.rabby'].source;
    assert.ok(P.checkManifest(noSource).some((p) => /source URL/.test(p)));
    const noGeneric = structuredClone(manifest); noGeneric.generic = 'nobody';
    assert.ok(P.checkManifest(noGeneric).some((p) => /generic/.test(p)));
    assert.throws(() => P.discover({ win: fakeWindow(), manifest: noGeneric }), /manifest refused/);
  });

  it('phone links: each opens THIS page inside the wallet and comes back; only verified formats; Trust only on Android (iOS has no dapp browser)', () => {
    const url = 'https://door.example/gift/?osogift=door:10:base:go';
    const ios = P.phoneLinks(url, { android: false, manifest });
    assert.deepEqual(ios.map((l) => l.id), ['metamask', 'coinbase', 'phantom']);
    assert.equal(ios[0].href, 'https://link.metamask.io/dapp/door.example/gift/?osogift=door:10:base:go');
    assert.equal(ios[1].href, 'https://go.cb-w.com/dapp?cb_url=' + encodeURIComponent(url));
    assert.ok(ios[2].href.startsWith('https://phantom.com/ul/browse/' + encodeURIComponent(url) + '?ref=' + encodeURIComponent('https://door.example')));
    const android = P.phoneLinks(url, { android: true, manifest });
    assert.equal(android.at(-1).id, 'trust');
    assert.ok(android.at(-1).href.startsWith('https://link.trustwallet.com/open_url?coin_id=8453&url='));
    for (const l of [...ios, ...android]) { assert.ok(l.href.includes(encodeURIComponent(url)) || l.href.includes('door.example/gift/'), 'the link carries the page: ' + l.id); assert.ok(l.friendId, 'a friend on every link'); }
    assert.equal(P.phoneLinks(url, { manifest }).find((l) => l.id === 'metamask').friendId, 'jokufr');
    assert.equal(P.isPhone({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }), true);
    assert.equal(P.isPhone({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }), false);
  });

  it('the picker module never calls a wallet (L10): no provider.request in picker.mjs; the ✕ glyph and the family line are there', () => {
    const src = readFileSync(new URL('../src/picker.mjs', import.meta.url), 'utf8');
    const code = src.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/provider\.request\s*\(/.test(code), 'picker.mjs calls no wallet method');
    assert.ok(!/eth_requestAccounts|eth_sendTransaction|eth_sign/.test(code), 'no wallet RPC names in picker.mjs');
    assert.equal(P.CLOSE_GLYPH, '✕');
    assert.match(P.LABELS.line, /positive-sum — built by and for everyone/);
    assert.match(P.LABELS.machine, /machines of the ʻohana/);
    assert.ok(!/walletconnect|reown|@metamask\/sdk|wagmi/i.test(code), 'no proprietary SDK names in code');
  });

  describe('mutation twins — the same equality contract must go red', () => {
    it('a picker that sorts known wallets first fails the order check', async () => {
      const M = await loadMutant('src/picker.mjs', [["wallets.push(row);\n    emit();", "wallets.push(row); wallets.sort((a, b) => (a.friendId === manifest.generic) - (b.friendId === manifest.generic) || a.rdns.localeCompare(b.rdns));\n    emit();"]]);
      await assert.rejects(equalityContract(M));
    });
    it('a picker that hides the unknown wallet fails', async () => {
      const M = await loadMutant('src/picker.mjs', [['const rdns = typeof info.rdns === \'string\' ? info.rdns : \'\';', 'const rdns = typeof info.rdns === \'string\' ? info.rdns : \'\'; if (friendIdFor(rdns, manifest) === manifest.generic) return;']]);
      await assert.rejects(equalityContract(M));
    });
    it('a picker that pre-selects the first wallet fails', async () => {
      const M = await loadMutant('src/picker.mjs', [['return { index: i, name: w.name,', 'return { selected: i === 0, index: i, name: w.name,']]);
      await assert.rejects(equalityContract(M));
    });
    it('a picker that drops the look-alike fails the twin test', async () => {
      const M = await loadMutant('src/picker.mjs', [['for (const w of wallets) if (w.rdns && w.rdns === rdns) { w.twin = true; row.twin = true; }', 'for (const w of wallets) if (w.rdns && w.rdns === rdns) return;']]);
      const win = fakeWindow(); const d = M.discover({ win, manifest, settleMs: 10 });
      win.announce('io.metamask', 'MetaMask'); win.announce('io.metamask', 'MetaMask (look-alike)'); await tick();
      assert.notEqual(d.wallets.length, 2, 'the mutant drops it — and the real test above requires 2');
    });
  });
});
