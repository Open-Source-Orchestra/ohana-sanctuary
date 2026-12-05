// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// demo.mjs — the whole family alive, the picker driven by a FAKE EIP-6963 announcer (no real wallet, no network), the lessons and the scam test.
// The fake providers answer eth_requestAccounts with a synthetic address so the "say it before the wallet does → tap → cheer" story plays end to end.
import { mountFriend } from '../src/friends.mjs';
import { discover, pickWallet, ANNOUNCE } from '../src/picker.mjs';
import { renderLessons, renderScamTest, watchSeedAsk } from '../src/teach.mjs';
import manifest from '../friends.json' with { type: 'json' };
import lessons from '../src/lessons.json' with { type: 'json' };
// the gift path (5 Dec 2026): gift-rail's own swap builder and its recorded golden vector — the preview lines here are the card's, not a copy
import { buildNativeGiftSwap } from '../../gift-rail/src/swap/build.mjs';
import GOLD from '../../gift-rail/test/fixtures/swap-golden.json' with { type: 'json' };
import { BASE } from '../../gift-rail/src/swap/addresses.mjs';

const $ = (s) => document.querySelector(s);
const friends = new Map();

// ── the family ──
for (const [id, f] of Object.entries(manifest.friends)) {
  const card = document.createElement('div');
  card.className = 'card';
  const stage = document.createElement('div');
  const api = mountFriend(stage, id, { size: 130, manifest });
  friends.set(id, api);
  const name = document.createElement('div'); name.className = 'name'; name.textContent = `${f.emoji} ${f.name}`;
  const kind = document.createElement('div'); kind.className = 'kind'; kind.textContent = f.kind;
  const who = document.createElement('div'); who.className = 'who'; who.textContent = f.inspiredBy ? `for ${f.inspiredBy} (${rdnsOf(id)})` : (id === manifest.generic ? 'for any wallet we have not met' : 'for people without a wallet yet');
  const poses = document.createElement('div'); poses.className = 'poses';
  for (const [label, state] of [['wave', 'wave'], ['cheer', 'cheer'], ['shield', 'shield'], ['rest', 'idle']]) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.setAttribute('aria-label', `${f.name}: ${label}`);
    b.addEventListener('click', () => (state === 'cheer' ? api.cheer() : api.set(state)));
    poses.append(b);
  }
  card.append(stage, name, kind, who);
  if (typeof f.openSource === 'string') { const badge = document.createElement('div'); badge.className = 'badge'; badge.textContent = 'open source · ' + f.openSource.split(' — ')[0]; card.append(badge); }
  card.append(poses);
  $('#family').append(card);
}
function rdnsOf(id) { return Object.entries(manifest.rdns).filter(([, e]) => e.friend === id).map(([r]) => r).join(', ') || '—'; }

// ── the fake announcer (what a wallet extension does on a real page) ──
const FAKES = [
  ['io.metamask', 'MetaMask'], ['io.rabby', 'Rabby Wallet'], ['me.rainbow', 'Rainbow'], ['com.coinbase.wallet', 'Coinbase Wallet'], ['com.okex.wallet', 'OKX Wallet'],
];
const ICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="#ccc"/></svg>');
const fakeProvider = (rdns) => ({
  async request({ method }) {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return ['0x' + '11'.repeat(20)];    // synthetic, obviously fake
    if (method === 'eth_chainId') return '0x2105';
    throw Object.assign(new Error(`demo wallet (${rdns}) does not do ${method}`), { code: 4200 });
  },
  on() {}, removeListener() {},
});
let announced = 0;
function announce(rdns, name) {
  announced += 1;
  const info = { uuid: `00000000-0000-4000-8000-${String(announced).padStart(12, '0')}`, name, icon: ICON, rdns };
  const detail = Object.freeze({ info, provider: fakeProvider(rdns) });
  window.dispatchEvent(new CustomEvent(ANNOUNCE, { detail }));
  window.addEventListener('eip6963:requestProvider', () => window.dispatchEvent(new CustomEvent(ANNOUNCE, { detail })));
}

// ── the picker ──
let disc = null;
let current = null;
async function openPicker() {
  if (current) return;
  $('#after').textContent = '';
  const picked = await pickWallet({ container: $('#picker'), manifest, discovery: disc, mountFriend, labels: {}, onTeach: () => $('#lessons').scrollIntoView({ block: 'start' }) });
  current = null;
  if (!picked) { $('#after').textContent = 'Closed. Nothing was asked of any wallet.'; return; }
  // L10 + lesson "signing": say what the wallet will say BEFORE it does — then ask, only now.
  $('#after').textContent = `Your wallet (${picked.name}) will now ask: “Connect to this site?” — it shares an address, nothing else. No payment, no signature.`;
  try {
    const accounts = await picked.provider.request({ method: 'eth_requestAccounts' });
    const f = friends.get(picked.friendId);
    if (f) f.cheer();
    $('#after').textContent = `Connected to ${picked.name} as ${String(accounts[0]).slice(0, 6)}… — ${picked.friend.name} cheers. (This is a demo wallet; the address is synthetic.)`;
  } catch (e) {
    $('#after').textContent = `Your wallet said no: ${String(e && e.message || e).slice(0, 120)}. Nothing was sent.`;
  }
}
function resetPicker() {
  $('#picker').textContent = '';
  current = null;
  disc = discover({ win: window, manifest, settleMs: 150 });
  announced = 0;
  current = openPicker();
}
$('#announcers').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-announce]'); if (!b) return;
  const what = b.dataset.announce;
  if (what === '0') { resetPicker(); $('#before').textContent = 'No wallet announced. On a phone the picker would offer wallet-app links that come back here; here it offers the link to copy and the teacher.'; return; }
  if (!disc) resetPicker();
  if (what === '1') { announce(...FAKES[0]); $('#before').textContent = 'One wallet announced — it is listed, not auto-selected (nothing connects until you tap).'; }
  if (what === '5') { for (const [r, n] of FAKES) announce(r, n); $('#before').textContent = 'Five wallets announced, listed in announce order. No favourite.'; }
  if (what === 'unknown') { announce('xyz.example.newwallet', 'Example New Wallet'); $('#before').textContent = 'A wallet we have never met: listed with Hoa, the new friend. Never hidden.'; }
  if (what === 'twin') { announce('io.metamask', 'MetaMask (look-alike)'); $('#before').textContent = 'A second wallet claiming io.metamask: both rows are shown and both are marked — the picker detects, it does not silently drop.'; }
});
resetPicker();

// ── the gift path: quote → preview lines → a wallet with its friend (offline: a recorded quote, synthetic payees; the demo connects and stops before any send) ──
{
  const quote = { amountIn: BigInt(GOLD.amountIn), amountOut: BigInt(GOLD.quoteAmountOut), tokenIn: BASE.weth, tokenOut: BASE.usdc, block: BigInt(GOLD.block) };
  const built = buildNativeGiftSwap({ amountIn: quote.amountIn, quote, payees: GOLD.payees, nowSec: GOLD.nowSec, deadlineSec: GOLD.deadlineSec, slippageBips: Number(GOLD.slippageBips) });
  $('#gift-quote').textContent = `recorded on Base at block ${GOLD.block}: 0.01 ETH → ${(Number(GOLD.quoteAmountOut) / 1e6).toFixed(6)} USDC (Uniswap v3 QuoterV2, two sources that agreed; replayed, not fetched).`;
  for (const line of built.preview) { const li = document.createElement('li'); li.textContent = line; $('#gift-preview').append(li); }
  let giftDisc = null;
  $('#gift-choose').addEventListener('click', async () => {
    $('#gift-after').textContent = '';
    $('#gift-picker').textContent = '';
    giftDisc = discover({ win: window, manifest, settleMs: 150 });
    if (announced === 0) for (const [r, n] of FAKES) announce(r, n);   // the fake announcer, if the picker above has not been used yet
    const picked = await pickWallet({ container: $('#gift-picker'), manifest, discovery: giftDisc, mountFriend, onTeach: () => $('#lessons').scrollIntoView({ block: 'start' }) });
    if (!picked) { $('#gift-after').textContent = 'Closed. Nothing was asked of any wallet.'; return; }
    const f = friends.get(picked.friendId);
    $('#gift-after').textContent = `Your wallet (${picked.name}) will now ask: “Connect to this site?” — then it will show the lines above and ask you to confirm the send.`;
    try {
      await picked.provider.request({ method: 'eth_requestAccounts' });   // connect only — the demo stops before the send (the card's second tap); no write method is named here
      if (f) f.cheer();
      $('#gift-after').textContent = `Connected to ${picked.name} — ${picked.friend.name} cheered. On a real door the card would now show the lines above and your wallet would ask you to confirm them (to ${built.to}, ${built.valueHex} wei). This demo stops here. Nothing was sent.`;
    } catch (e) {
      $('#gift-after').textContent = `Your wallet said no: ${String(e && e.message || e).slice(0, 120)}. Nothing was sent.`;
    }
  });
}

// ── Kumu teaches ──
const kumu = mountFriend($('#kumu'), manifest.teacher, { size: 180, manifest });
renderLessons($('#lessons'), { lessons, friend: manifest.friends[manifest.teacher], api: kumu });
renderScamTest($('#lessons'), { lessons, api: kumu, onShield: () => { for (const api of friends.values()) api.shield(3000); } });
// a live page would watch itself: any seed-phrase ask that appears puts every friend on shield
watchSeedAsk(document.body, () => { for (const api of friends.values()) api.shield(3000); kumu.shield(3000); });
