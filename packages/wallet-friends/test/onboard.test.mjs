// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// onboard.test.mjs — the onboarding door, offline (Node, no DOM): deep link · shuffle-not-favourite (with a twin that pins a wallet) · the badge without a
// call (L10) · one friend's Connect uses that rdns only · lesson order (own first, all readable) · steward honesty per rdns · the pack · zero external requests,
// no frame loop, SPDX, the honest limits and the licence footer on the page · the publish build (relative paths, size cap, no ʻŌlelo unless asked).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import * as C from '../onboard/onboard-core.mjs';
import { discover, checkManifest, friendIdFor } from '../src/picker.mjs';
import { checkLessons } from '../src/teach.mjs';
import { createHash } from 'node:crypto';
import { rewrite, withOlelo, buildOnboard, guardHash, FILES, SIZE_CAP, OLELO_HOST } from '../tools/build-onboard.mjs';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(PKG, p), 'utf8');
const manifest = JSON.parse(read('friends.json'));
const lessons = JSON.parse(read('src/lessons.json'));
const IDS = Object.keys(manifest.friends);
const ONBOARD_FILES = readdirSync(join(PKG, 'onboard')).map((f) => 'onboard/' + f).concat(['tools/build-onboard.mjs']);

// the same checker art.test.mjs uses (kept in step by its own mutation twins there)
const stripComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
function externalRequests(text) {
  const t = stripComments(text).replace(/xmlns(?::\w+)?="[^"]*"/g, '');
  const hits = [];
  for (const re of [/url\(\s*['"]?https?:/gi, /\b(?:href|src|xlink:href|action)\s*=\s*['"]https?:/gi, /@import\b/gi, /\bfetch\s*\(/g, /\bimport\s*\(\s*['"]https?:/g, /\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource)\b/g, /navigator\.sendBeacon/g, /<link[^>]+href=['"]https?:/gi, /<script[^>]+src=['"]https?:/gi, /<img[^>]+src=['"]https?:/gi]) {
    const m = t.match(re); if (m) hits.push(...m);
  }
  return hits;
}

/** A seeded rng (mulberry32) so a shuffle is reproducible. */
const seeded = (seed) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** A fake window with a fake EIP-6963 announcer; every provider counts its request() calls. */
function fakeWindow(announce = [], { legacy = false } = {}) {
  const win = new EventTarget();
  win.calls = [];
  const provider = (name) => ({ request: async (a) => { win.calls.push([name, a.method]); if (a.method === 'eth_requestAccounts') return ['0x' + 'ab'.repeat(20)]; throw new Error('not here'); } });
  win.addEventListener('eip6963:requestProvider', () => {
    announce.forEach((a, i) => win.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { uuid: a.uuid || 'u' + i, name: a.name, rdns: a.rdns, icon: 'data:image/svg+xml,' }, provider: provider(a.name) } })));
  });
  if (legacy) win.ethereum = provider('legacy');
  return win;
}
const FIVE = [{ name: 'MetaMask', rdns: 'io.metamask' }, { name: 'Rabby Wallet', rdns: 'io.rabby' }, { name: 'New Wallet', rdns: 'xyz.example.newwallet' }, { name: 'Rabby Wallet', rdns: 'io.rabby', uuid: 'twin' }, { name: 'Coinbase Wallet', rdns: 'com.coinbase.wallet' }];

describe('onboard · the manifest and the words it leans on', () => {
  it('friends.json still passes the picker\'s check; the fox carries its tagline for ?friend=kujo; lessons.json passes', () => {
    assert.deepEqual(checkManifest(manifest), []);
    assert.match(manifest.friends.kujo.tagline, /koo-jo/);
    assert.deepEqual(checkLessons(lessons), []);
  });
});

describe('onboard · step 0 — choose', () => {
  it('deep link: ?friend=<id> names only a friend of the manifest; anything else is ignored (and a twin that trusts the query goes red)', () => {
    for (const id of IDS) assert.equal(C.friendFromQuery('?friend=' + id, manifest), id);
    for (const bad of ['', '?friend=', '?friend=nope', '?friend=__proto__', '?friend=constructor', '?friend=KUJO', '?x=1', '?friend=../x']) assert.equal(C.friendFromQuery(bad, manifest), null, JSON.stringify(bad));
    const twin = (s) => new URLSearchParams(s).get('friend');
    assert.notEqual(twin('?friend=nope'), null, 'the twin lets an unknown id through — the same check would fail on it');
  });

  it('the order shuffles per visit: a permutation of EVERY friend (none hidden, none twice), and no friend is always first; the pinned twin goes red', () => {
    const seen = new Set();
    for (let i = 0; i < 400; i++) {
      const o = C.orderFor(manifest, seeded(i));
      assert.deepEqual(o.slice().sort(), IDS.slice().sort(), 'a permutation of all friends');
      seen.add(o[0]);
    }
    assert.equal(seen.size, IDS.length, 'every friend was first at least once across 400 seeded visits: ' + [...seen].join(','));
    const firstOf = (fn) => { const s = new Set(); for (let i = 0; i < 400; i++) s.add(fn(seeded(i))[0]); return s; };
    const pinned = (rng) => ['kujo', ...C.shuffle(IDS.filter((x) => x !== 'kujo'), rng)];
    assert.deepEqual([...firstOf(pinned)], ['kujo'], 'the twin that pins the fox first is caught by the same measure');
    const sorted = () => IDS.slice().sort();
    assert.equal(firstOf(sorted).size, 1, 'a sorted list is a favourite too');
    assert.equal(C.shuffle(IDS, seeded(1)) !== IDS, true, 'shuffle never mutates');
  });

  it('the badge is a sighting, not a choice (L10): announced wallets mark their friends, the legacy injection marks nobody, and no provider.request happened', async () => {
    const win = fakeWindow(FIVE, { legacy: true });
    const d = discover({ win, manifest, settleMs: 5 });
    const wallets = await d.settled;
    assert.deepEqual([...C.announcedFriends(wallets)].sort(), ['hoa', 'kai', 'kujo', 'lapaki']);
    assert.deepEqual(win.calls, [], 'nothing was asked of any wallet');
    const legacyOnly = await discover({ win: fakeWindow([], { legacy: true }), manifest, settleMs: 5 }).settled;
    assert.equal(legacyOnly.length, 1); assert.equal(legacyOnly[0].legacy, true);
    assert.deepEqual([...C.announcedFriends(legacyOnly)], [], 'a legacy injection did not ANNOUNCE — no badge');
    const twin = (ws) => new Set(ws.map((w) => w.friendId));   // counts the fail-over as a sighting
    assert.deepEqual([...twin(legacyOnly)], ['hoa'], 'the twin badges Hoa for a wallet that never announced — the check above would fail');
    assert.equal(C.announcedFriends([]).size, 0);
  });
});

describe('onboard · step 1 — learn', () => {
  it('every friend: its own lessons first (in its order), then all the others — all of lessons.json, none twice', () => {
    const all = lessons.lessons.map((l) => l.id);
    for (const id of IDS) {
      const f = manifest.friends[id];
      const o = C.lessonOrder(f, lessons);
      assert.deepEqual(o.slice(0, f.teaches.length), f.teaches, id + ': own first');
      assert.deepEqual(o.slice().sort(), all.slice().sort(), id + ': all lessons present, none twice');
    }
    assert.deepEqual(C.lessonOrder(manifest.friends.kumu, lessons), all, 'the teacher carries them all, in the book\'s order');
    assert.equal(C.SAME_LESSONS, 'The lessons are the same for every friend; only the friend is yours.');
  });
});

describe('onboard · step 2 — name', () => {
  it('Connect uses the chosen rdns only: a friend gets its own wallets (twins included), Hoa the unknown and legacy ones, Kumu none; the take-all twin goes red', async () => {
    const wallets = await discover({ win: fakeWindow(FIVE), manifest, settleMs: 5 }).settled;
    const names = (id) => C.matchingWallets(wallets, id, manifest).map((w) => w.rdns);
    assert.deepEqual(names('kujo'), ['io.metamask']);
    assert.deepEqual(names('lapaki'), ['io.rabby', 'io.rabby'], 'both look-alikes are offered, both marked twin');
    assert.ok(C.matchingWallets(wallets, 'lapaki', manifest).every((w) => w.twin));
    assert.deepEqual(names('hoa'), ['xyz.example.newwallet']);
    assert.deepEqual(names('kai'), ['com.coinbase.wallet']);
    assert.deepEqual(names('po'), [], 'no OKX announced → Pō has nothing to connect (the page offers the phone link / copy instead)');
    assert.deepEqual(names('kumu'), [], 'the teacher never connects');
    const legacy = await discover({ win: fakeWindow([], { legacy: true }), manifest, settleMs: 5 }).settled;
    assert.equal(C.matchingWallets(legacy, 'hoa', manifest).length, 1, 'the legacy fail-over belongs to Hoa');
    assert.equal(C.matchingWallets(legacy, 'kujo', manifest).length, 0, 'never to the fox — rdns is unknown');
    const twin = (ws, id) => (id === manifest.teacher ? [] : ws);
    assert.equal(twin(wallets, 'kujo').length, 5, 'the twin hands the fox every wallet — the check above would fail');
  });

  it('the page says what the wallet will say BEFORE it asks; only the public address, shortened, is ever shown', () => {
    const w = C.connectWords('Rabby Wallet');
    assert.match(w, /^Rabby Wallet will now ask you: “Connect to this site\?”/);
    assert.match(w, /public address, nothing else/); assert.match(w, /No signature, no permission, no secret/);
    assert.equal(C.shortAddress('0x' + 'ab'.repeat(20)), '0xabab…abab');
    for (const bad of ['', '0x12', 'ab'.repeat(21), null]) assert.equal(C.shortAddress(bad), '');
    assert.ok(!/eth_chainId|personal_sign|eth_sign|wallet_switchEthereumChain/.test(stripComments(read('onboard/onboard.mjs'))), 'the Name step asks for accounts and nothing else');
    const calls = stripComments(read('onboard/onboard.mjs')).match(/\.request\s*\(/g) || [];
    assert.equal(calls.length, 1, 'exactly one wallet call site on the page');
    assert.match(read('onboard/onboard.mjs'), /request\(\{ method: 'eth_requestAccounts' \}\)/);
  });

  it('phones: the picker\'s universal link for THAT wallet when there is one, else null (copy + Kumu on the page)', () => {
    const url = 'https://door.example/friends/?friend=kai';
    assert.match(C.phoneLinkFor('kai', url, { manifest }).href, /^https:\/\/go\.cb-w\.com\/dapp\?cb_url=https%3A%2F%2Fdoor\.example/);
    assert.match(C.phoneLinkFor('kujo', url, { manifest }).href, /^https:\/\/link\.metamask\.io\/dapp\/door\.example\/friends\/\?friend=kai$/, 'the link carries THIS page, query included');
    assert.match(C.phoneLinkFor('lehua', url, { manifest }).href, /^https:\/\/phantom\.com\/ul\/browse\//);
    assert.equal(C.phoneLinkFor('honu', url, { manifest }), null, 'Trust on iOS: no dapp browser, no promise');
    assert.match(C.phoneLinkFor('honu', url, { manifest, android: true }).href, /^https:\/\/link\.trustwallet\.com\/open_url\?coin_id=8453&url=/);
    for (const id of ['po', 'lapaki', 'hoa', 'kumu', 'anuenue']) assert.equal(C.phoneLinkFor(id, url, { manifest, android: true }), null, id);
  });

  it('<id>-pack.json: the fox pack generalised — friend, own lessons first then all, the refusal, the three honest tiers, the licences and the credit', () => {
    for (const id of IDS) {
      const p = C.buildPack(id, manifest, lessons, { created: '2026-12-05' });
      const f = manifest.friends[id];
      assert.equal(p.pack, 'wallet-friend-pack/0.1'); assert.equal(p.created, '2026-12-05');
      assert.equal(p.friend.id, id); assert.equal(p.friend.name, f.name); assert.equal(p.friend.machine, manifest.machine);
      assert.equal(p.lessons.length, lessons.lessons.length, id + ': every lesson');
      assert.deepEqual(p.lessons.filter((l) => l.own).map((l) => l.id), f.teaches, id + ': own lessons flagged, first');
      assert.deepEqual(p.lessons.map((l) => l.n), p.lessons.map((_, i) => i + 1));
      assert.equal(p.refusal_script.say, lessons.scam.shieldLine);
      assert.equal(p.gateway.tier_2_steward.state, 'designed · waits for a grant');
      assert.equal(p.gateway.tier_2_steward.speaks_erc7715, C.stewardFor(id, manifest).speaks);
      assert.equal(p.meta.license_code, 'GPL-3.0-or-later'); assert.equal(p.meta.license_words_and_character, 'CC BY-SA 4.0');
      assert.equal(p.meta.credit, 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)');
      assert.match(p.meta.written_by, /machines/);
      if (f.inspiredBy) { assert.match(p.friend.not_affiliated, /Not affiliated with or endorsed by/); assert.match(p.friend.not_affiliated, /Renamed or removed the same day if asked/); }
      else assert.match(p.friend.not_affiliated, /inspired by no company/);
      const text = JSON.stringify(p);
      assert.ok(!/eth_sendTransaction|seed phrase:|0x[0-9a-f]{40}/i.test(text), id + ': the pack never carries a send, a secret or an address');
    }
    assert.match(C.buildPack('kujo', manifest, lessons).title, /🦊 KuJo — a fox with an ukulele/);
    assert.deepEqual(C.buildPack('kujo', manifest, lessons).friend.rdns, ['io.metamask']);
    assert.throws(() => C.buildPack('nope', manifest, lessons), /unknown friend/);
    assert.ok(C.buildPack('po', manifest, lessons).created >= '2026-12-05', 'created defaults to today');
  });
});

describe('onboard · step 3 — steward, honest per wallet', () => {
  it('ERC-7715 is spoken by MetaMask only (as read in its documentation, URL cited); every other friend says so plainly; the tier never lights past "waits for a grant"', () => {
    assert.deepEqual(Object.keys(C.SPEAKS_7715), ['io.metamask']);
    assert.match(C.SPEAKS_7715['io.metamask'].source, /^https:\/\/docs\.metamask\.io\//); assert.equal(C.SPEAKS_7715['io.metamask'].since, '13.23.0');
    for (const id of IDS) {
      const s = C.stewardFor(id, manifest);
      const rd = C.rdnsFor(id, manifest);
      const expected = rd.some((r) => C.SPEAKS_7715[r]) ? true : id === manifest.generic ? null : false;
      assert.equal(s.speaks, expected, id + ': speaks');
      assert.equal(s.tier, 'designed · waits for a grant', id);
      assert.equal(s.method, 'wallet_requestExecutionPermissions');
      assert.equal(s.words, C.PERMISSION_WORDS(manifest.friends[id].name), id + ': the same permission words for everyone');
      assert.match(s.words, /up to 1 USDC per day, for 30 days, only to artists you have chosen/);
      if (s.speaks === true) { assert.match(s.line, /speaks ERC-7715 \(version 13\.23\.0 or later, with a MetaMask smart account\)/); assert.match(s.line, /not run a live grant/); assert.equal(s.source, C.SPEAKS_7715['io.metamask'].source); }
      else if (id === manifest.teacher) assert.match(s.line, /no wallet yet, so there is nothing to grant/);
      else if (id === manifest.generic) { assert.match(s.line, /do not know whether it speaks ERC-7715/); assert.equal(s.source, null); }
      else { assert.match(s.line, /Your wallet does not speak ERC-7715 yet — when it does, this step lights up/); assert.equal(s.source, null); }
    }
    assert.equal(C.stewardFor('kujo', manifest).speaks, true); assert.equal(C.stewardFor('lapaki', manifest).speaks, false);
    assert.equal(C.stewardFor('kai', manifest).wallet, 'Coinbase Wallet / Base');
    // mutation twin: a steward that lights every wallet up is caught by the per-rdns expectation above
    const twin = (id) => ({ ...C.stewardFor(id, manifest), speaks: true });
    assert.notEqual(twin('lapaki').speaks, C.rdnsFor('lapaki', manifest).some((r) => C.SPEAKS_7715[r]), 'the twin claims Rabby speaks ERC-7715 — the same check would fail');
  });
});

describe('onboard · the page and its files', () => {
  it('zero external requests, no frame loop, no wallet SDK, no send, in onboard/ and the build tool', () => {
    for (const f of ONBOARD_FILES) {
      const t = read(f);
      assert.deepEqual(externalRequests(t), [], f);
      assert.ok(!/requestAnimationFrame|setInterval\s*\(/.test(stripComments(t)), f + ': no frame loop');
      assert.ok(!/walletconnect|reown|@metamask\/sdk|wagmi/i.test(stripComments(t)), f + ': no proprietary wallet SDK (WALLET SDK LAW)');
      assert.ok(!/eth_sendTransaction/.test(t), f + ': this door never sends');
    }
    const html = read('onboard/index.html');
    assert.match(html, /default-src 'none'/); assert.match(html, /script-src 'self';/, 'no external script host in the repository copy'); assert.match(html, /connect-src 'self'/);
    assert.ok(!/<script[^>]+src=["']https?:/.test(stripComments(html)), 'no live external script tag (the frames tag is a comment, as on KuJo)');
    assert.ok(!/position\s*:\s*(fixed|sticky)/.test(read('onboard/onboard.css')), 'nothing of ours floats (L9)');
  });

  it('SPDX: every onboard file and the build tool carry the GPL tag and the copyright, each alone on its line', () => {
    // REUSE-IgnoreStart — the regex below quotes a tag; REUSE must not read it as this file's licence
    const TAG = /^(?:\/\/|\/\*|<!--)\s*SPDX-License-Identifier: GPL-3\.0-or-later(?: AND CC-BY-SA-4\.0)?\s*(?:\*\/|-->)?$/;
    // REUSE-IgnoreEnd
    for (const f of ONBOARD_FILES) {
      const lines = read(f).split('\n').slice(0, 3);
      assert.ok(lines.some((l) => TAG.test(l)), f + ': SPDX tag alone on a line: ' + lines[1]);
      assert.ok(lines.some((l) => /(?:Copyright \(C\)|SPDX-FileCopyrightText:) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana/.test(l)), f + ': copyright');
    }
  });

  it('the page prints the honest limits, the licence footer with the credit line, the machine line, the shuffle note, the badge words and the not-affiliated clause', () => {
    const html = read('onboard/index.html');
    assert.match(html, /not proven this week/); assert.match(html, /fake announcer/); assert.match(html, /28 Nov 2026, not on a phone this week/);
    assert.match(html, /Code GPL-3\.0-or-later · words and characters CC BY-SA 4\.0/);
    assert.match(html, /Built by Open Source Orchestra: Shaka Lei Kaumaka &amp; the AI ʻohana<\/b> \(https:\/\/opensourceorchestra\.org/, 'the credit line, URL written out (no outward link on the page)');
    assert.match(html, /made by machines of the ʻohana \(AI agents\)/);
    assert.match(html, /The order shuffles every visit, so no wallet comes before another\. Nothing is chosen for you and nothing is hidden\./);
    assert.match(html, /we see this wallet in your browser/); assert.match(html, /not affiliated with or endorsed by any wallet company/);
    assert.match(html, /the tag is deliberately OFF on this door/i);
    assert.ok(!/\bOSO\b/.test(html), 'Open Source Orchestra in full (L20)');
    const js = read('onboard/onboard.mjs');
    assert.match(js, /never asks\./); assert.match(js, /C\.SAME_LESSONS/); assert.match(js, /C\.notAffiliated\(f\)/); assert.match(js, /C\.connectWords\(w\.name\)/);
    assert.match(js, /designed · waits for a grant|steward\.tier/);
    assert.equal(C.BADGE, 'we see this wallet in your browser');
  });

  it('the publish build: relative paths only, every file, under the cap, ʻŌlelo only on request (and then with KuJo\'s 560 px guard); refuses a full folder and a folder inside the package', () => {
    assert.equal(rewrite('onboard/onboard.mjs', "import m from '../friends.json' with { type: 'json' };\nimport { a } from '../src/picker.mjs';\nimport * as C from './onboard-core.mjs';"), "import m from './friends.json' with { type: 'json' };\nimport { a } from './src/picker.mjs';\nimport * as C from './onboard-core.mjs';");
    assert.equal(rewrite('onboard/index.html', '<a href="../NOTICE">'), '<a href="./NOTICE">');
    assert.equal(rewrite('src/friends.mjs', "import { mountFox } from '../art/kujo/fox.js';"), "import { mountFox } from '../art/kujo/fox.js';", 'src/ keeps its own relative paths (the layout matches)');
    const dir = mkdtempSync(join(tmpdir(), 'wf-onboard-'));
    try {
      const r = buildOnboard({ out: dir });
      assert.equal(r.written.length, FILES.length); assert.ok(r.total <= SIZE_CAP, 'under the cap: ' + r.total);
      for (const [, dst] of FILES) assert.ok(existsSync(join(dir, dst)), dst);
      const built = readFileSync(join(dir, 'onboard.mjs'), 'utf8');
      assert.ok(!/from '\.\.\//.test(built) && !/'\.\.\//.test(built), 'no ../ left in the flat copy');
      const html = readFileSync(join(dir, 'index.html'), 'utf8');
      assert.ok(!html.includes(OLELO_HOST), 'no ʻŌlelo without --olelo'); assert.match(html, /script-src 'self';/);
      assert.throws(() => buildOnboard({ out: dir }), /not empty/);
      const r2 = buildOnboard({ out: dir, force: true, olelo: true });
      const html2 = readFileSync(join(dir, 'index.html'), 'utf8');
      assert.match(html2, /if \(window\.innerWidth >= 560\)/); assert.equal(r2.olelo, true);
      // the CSP admits that one host and that one inline script by its sha256 — never 'unsafe-inline' (the live door's console showed the guard blocked without the hash, 5 Dec 2026)
      const body = html2.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];
      const hash = "'sha256-" + createHash('sha256').update(body).digest('base64') + "'";
      assert.equal(hash, guardHash());
      assert.match(html2, new RegExp(`script-src 'self' ${hash.replace(/[+/=']/g, '\\$&')} ${OLELO_HOST.replace(/[.]/g, '\\.')};`), 'the hash in the CSP is the hash of the guard on the page');
      assert.ok(!/unsafe-inline'[^;]*;\s*style-src/.test(html2.replace(/style-src[^;]*;/, '')) && !/script-src[^;]*unsafe-inline/.test(html2), 'no unsafe-inline for scripts');
      assert.equal(withOlelo('<html><head><meta content="script-src \'self\';"></head><body></body></html>').match(/<script>/g).length, 1);
      assert.throws(() => buildOnboard({ out: join(PKG, 'onboard', 'x') }), /inside the package/);
      assert.throws(() => buildOnboard({}), /--out/);
      // the copy is self-contained: every import of every module resolves inside the folder
      for (const f of ['onboard.mjs', 'onboard-core.mjs', 'src/friends.mjs', 'src/picker.mjs', 'src/teach.mjs']) {
        const t = readFileSync(join(dir, f), 'utf8');
        for (const m of t.matchAll(/from '([^']+)'/g)) assert.ok(existsSync(join(dir, dirname(f), m[1])), f + ' → ' + m[1]);
      }
      writeFileSync(join(dir, 'stray.txt'), 'x');
      assert.ok(existsSync(join(dir, 'stray.txt')) && buildOnboard({ out: dir, force: true }) && existsSync(join(dir, 'stray.txt')), '--force overwrites its own files and deletes nothing else');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
