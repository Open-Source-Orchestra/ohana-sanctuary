// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// wallet-friends · onboard.mjs — the onboarding door, in the browser: choose a friend → learn with it → name (connect that wallet only) → steward (honest).
// Zero requests leave this page (the JSON modules are same-origin imports). Nothing connects until a tap (L10): EIP-6963 discovery only LISTENS for
// announcements and dispatches the one `eip6963:requestProvider` event the standard asks for; `provider.request` is called by the Connect button alone,
// after the page has said what the wallet will say. One ✕, in flow (L9). Every friend says it is a drawing made by machines of the ʻohana (L7).
import manifest from '../friends.json' with { type: 'json' };
import lessons from '../src/lessons.json' with { type: 'json' };
import { discover, isPhone, isAndroid, CLOSE_GLYPH } from '../src/picker.mjs';
import { mountFriend } from '../src/friends.mjs';
import { renderLessons, renderScamTest } from '../src/teach.mjs';
import * as C from './onboard-core.mjs';

const $ = (s, r = document) => r.querySelector(s);
const h = (tag, attrs = {}, children = []) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'text') el.textContent = v; else if (k === 'html') el.innerHTML = v; else if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of [].concat(children)) if (c) el.append(c);
  return el;
};
const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const forLine = (id, f) => (id === manifest.teacher ? 'for people without a wallet yet' : id === manifest.generic ? 'for any other wallet' : `for ${f.inspiredBy}`);

const chooseSection = $('#choose');
const program = $('#program');
const grid = $('#grid');
const live = $('#live');
let current = null;           // the chosen friend id
let api = null;               // the mounted friend's api
let nameRow = null;           // the Name step's live row (re-rendered when a wallet announces)
let noteEl = null; let whoEl = null;

// ── step 0 · choose ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
$('#shuffle-note').textContent = C.SHUFFLE_NOTE;
const order = C.orderFor(manifest);
const buttons = new Map();
for (const id of order) {
  const f = manifest.friends[id];
  const cell = h('span', { class: 'cell' });
  try { mountFriend(cell, id, { size: 84, decorative: true }); } catch { cell.textContent = f.emoji || '✨'; }
  const btn = h('button', { type: 'button', class: 'pick', 'data-friend': id, 'aria-label': `Choose ${f.name}, ${f.kind} — ${forLine(id, f)}`, onclick: () => choose(id) }, [
    cell,
    h('span', { class: 'nm', text: `${f.emoji || ''} ${f.name}`.trim() }),
    h('span', { class: 'kd', text: forLine(id, f) }),
    h('span', { class: 'badge', hidden: true, text: C.BADGE }),
  ]);
  buttons.set(id, btn);
  grid.append(h('div', { class: 'tile', role: 'listitem' }, [btn]));
}
$('#count').textContent = String(order.length);

// EIP-6963: listen, ask once, never call. The badge is a sighting, not a choice — nothing is pre-selected.
const disc = discover({ win: window, manifest });
function onWallets(wallets) {
  const seen = C.announcedFriends(wallets);
  for (const [id, btn] of buttons) { const b = btn.querySelector('.badge'); b.hidden = !seen.has(id); btn.classList.toggle('seen', seen.has(id)); }
  if (current && nameRow) renderName();
}
disc.onChange(onWallets);
disc.settled.then(onWallets).catch(() => {});

// ── choose → the program ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function choose(id) {
  if (!manifest.friends[id]) return;
  close(false);
  current = id;
  const f = manifest.friends[id];
  const steward = C.stewardFor(id, manifest);
  const ids = C.lessonOrder(f, lessons);
  program.textContent = '';

  const stage = h('div', { class: 'stage', id: 'stage' });
  program.append(
    h('div', { class: 'phead' }, [
      h('p', { class: 'eyebrow', text: `Your friend · ${forLine(id, f)}` }),
      h('button', { type: 'button', class: 'x', 'aria-label': 'Close and choose another friend', title: 'Close and choose another friend', text: CLOSE_GLYPH, onclick: () => close(true) }),
    ]),
    h('section', { class: 'hero', 'aria-labelledby': 'h1' }, [
      stage,
      h('h1', { id: 'h1', text: `${f.name} never asks.` }),
      f.tagline ? h('p', { class: 'tagline', text: f.tagline }) : null,
      h('p', { class: 'greet' }, [h('span', { class: 'who', text: `${f.emoji || ''} ${f.name}`.trim() }), h('span', { text: ` “${f.personality}”` })]),
      h('p', { class: 'lede', text: `Short lessons on what a seed phrase is and what a private key is, with ${f.name} beside you. No sign-up. Nothing is tracked — everything on this page runs in your own browser.` }),
      h('p', { class: 'pledge', html: `<b>${esc(f.name)} never asks.</b> Not for your words, not for your key, not “to verify”. If a page, an app, a message or an agent ever asks you for them — that is the whole crime, in one sentence.` }),
      h('p', { class: 'same', text: `${C.SAME_LESSONS} ${f.name}'s own lessons come first; all ${ids.length} are here.` }),
    ]),
  );
  try {
    api = mountFriend(stage, id, { size: 'auto', manifest });
    const wave = () => api.set('wave');
    const rest = () => { if (api.state() === 'wave') api.set('idle'); };
    stage.addEventListener('pointerenter', wave); stage.addEventListener('pointerleave', rest);
    stage.addEventListener('focusin', wave); stage.addEventListener('focusout', rest);
  } catch { stage.textContent = f.emoji || '✨'; api = null; }

  // ① learn
  const learn = h('section', { class: 'step', 'aria-labelledby': 's1' }, [
    h('h2', { id: 's1' }, [h('span', { text: '① Learn ' }), h('span', { class: 'state built', text: 'built · free · asks nothing' })]),
    h('p', { class: 'need', text: 'A browser. No wallet, no sign-up, no email, nothing stored. A right answer makes your friend cheer; the scam test makes it raise its shield.' }),
  ]);
  renderLessons(learn, { lessons, friend: f, ids, api });
  renderScamTest(learn, { lessons, api, onShield: () => say(`${f.name} raised the shield. ${lessons.scam.shieldLine}`) });
  program.append(learn);

  // ② name
  const walletName = steward.wallet;
  whoEl = h('p', { class: 'addr', 'aria-live': 'polite' });
  noteEl = h('p', { class: 'small', 'aria-live': 'polite' });
  nameRow = h('div', { class: 'btnrow' });
  const packName = `${id}-pack.json`;
  program.append(h('section', { class: 'step', 'aria-labelledby': 's2' }, [
    h('h2', { id: 's2' }, [h('span', { text: '② Name ' }), h('span', { class: 'state built', text: id === manifest.teacher ? 'built · needs nothing yet' : `built · needs ${walletName || 'a wallet'}` })]),
    h('p', { class: 'need', text: id === manifest.teacher
      ? 'Nothing to connect. You have no wallet yet, and that is the right order: learn, then install from the official source only, then come back through that wallet\'s friend.'
      : `${walletName || 'Your wallet'} (EIP-6963). We never see a secret — a connection shows us the same public address you could write on a postcard, and the page says so before the wallet asks.` }),
    nameRow,
    whoEl, noteEl,
    h('div', { class: 'btnrow' }, [h('button', { type: 'button', class: 'btn ghost', 'data-pack': packName, text: `Download ${packName}`, onclick: () => downloadPack(id, packName) })]),
    h('p', { class: 'small', text: `${packName} is the friend, its lessons in its order, the refusal script and the three tiers — CC BY-SA 4.0, yours to fork.` }),
  ]));
  renderName();

  // ③ steward — honest per wallet
  const card = h('div', { class: 'permcard' + (steward.speaks ? ' lit' : ''), hidden: true, 'aria-live': 'polite' });
  program.append(h('section', { class: 'step', 'aria-labelledby': 's3' }, [
    h('h2', { id: 's3' }, [h('span', { text: '③ Steward ' }), h('span', { class: 'state wait', text: steward.tier })]),
    h('p', { class: 'need', text: 'A runtime (My Agent ʻOhana or your own Sanctuary kit) plus one permission you grant — capped, dated, revocable in one tap. Never your keys.' }),
    h('div', { class: 'btnrow' }, [h('button', { type: 'button', class: 'btn ghost', text: `See exactly what ${f.name} would ask for`, onclick: () => { card.hidden = false; if (api) api.set('wave'); } })]),
    card,
  ]));
  card.append(
    h('p', { text: `${f.name} would ask for exactly this, in words you can read before you sign:` }),
    h('p', { class: 'words', text: `“${steward.words}”` }),
    h('p', { class: 'small', html: `Technically: ERC-7715 <code>${steward.method}</code>, an ERC-20 periodic permission with a spend-limit caveat enforcer, redeemed through ERC-7710.` }),
    h('p', { class: 'small honest', 'data-speaks': String(steward.speaks), text: steward.line }),
    steward.source ? h('p', { class: 'small', text: `Read at ${steward.source}` }) : null,
  );

  // the not-affiliated clause for this friend (NOTICE), and the machine line
  program.append(h('p', { class: 'small notice', text: `${C.notAffiliated(f)} ${manifest.machine[0].toUpperCase()}${manifest.machine.slice(1)}.` }));

  chooseSection.hidden = true;
  program.hidden = false;
  setQuery(id);
  say(`${f.name} is your friend. Lesson 1 of ${ids.length} is below.`);
  const head = $('#h1'); if (head) { head.setAttribute('tabindex', '-1'); head.focus({ preventScroll: true }); }
  window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
}

function close(announce) {
  if (api) { try { api.destroy(); } catch { /* gone */ } api = null; }
  current = null; nameRow = null; noteEl = null; whoEl = null;
  program.textContent = ''; program.hidden = true;
  chooseSection.hidden = false;
  setQuery(null);
  if (announce) say('Closed. Choose another friend — nothing was asked of any wallet.');
}

function renderName() {
  if (!current || !nameRow) return;
  const f = manifest.friends[current];
  nameRow.textContent = '';
  if (current === manifest.teacher) {
    nameRow.append(h('a', { class: 'btn ghost', href: '?friend=' + manifest.generic, text: 'I just got a wallet — meet its friend' }));
    return;
  }
  const matches = C.matchingWallets(disc.wallets, current, manifest);
  if (matches.length) {
    for (const w of matches) nameRow.append(h('button', { type: 'button', class: 'btn', 'data-rdns': w.rdns || '', text: `Connect ${w.name}` + (w.twin ? ' ⚠ (two wallets claim this name)' : '') + (w.legacy ? ' (legacy injection)' : ''), onclick: () => connect(w) }));
    return;
  }
  const wallet = C.stewardFor(current, manifest).wallet || 'your wallet';
  if (isPhone(navigator)) {
    const link = C.phoneLinkFor(current, location.href, { android: isAndroid(navigator), manifest });
    if (link) {
      nameRow.append(h('a', { class: 'btn', href: link.href, rel: 'noopener', text: `Open this page in ${link.name}` }));
      nameRow.append(h('p', { class: 'small', text: `A phone browser has no wallet inside it. This link opens the same page inside the ${link.name} app, where Connect works and brings you back here.` }));
    } else {
      nameRow.append(copyButton(), h('p', { class: 'small' }, [h('span', { text: `Copy this page's link and paste it into ${wallet}'s own browser. Meanwhile ` }), h('a', { href: '?friend=' + manifest.teacher, text: 'Kumu can teach' }), h('span', { text: ' — nothing is asked of you.' })]));
    }
    return;
  }
  nameRow.append(h('p', { class: 'small', text: `No ${wallet} announced itself in this browser (EIP-6963). That is fine — the lessons need nothing. Install ${wallet} from its official source only, never from a link somebody sent you; or close this and choose the friend of a wallet you do have.` }), copyButton());
}

function copyButton() {
  const note = h('span', { class: 'small', 'aria-live': 'polite' });
  return h('span', { class: 'btnrow' }, [h('button', { type: 'button', class: 'btn ghost', text: 'Copy this page\'s link', onclick: async () => {
    try { await navigator.clipboard.writeText(location.href); note.textContent = 'Copied.'; } catch { note.textContent = location.href; }
  } }), note]);
}

async function connect(w) {
  const f = manifest.friends[current];
  whoEl.textContent = '';
  noteEl.textContent = C.connectWords(w.name);                       // said BEFORE the wallet asks
  if (api) api.set('wave');
  try {
    const accounts = await w.provider.request({ method: 'eth_requestAccounts' });   // the only wallet call on this page, after the tap
    const short = C.shortAddress(accounts && accounts[0]);
    if (!short) throw new Error('no account');
    whoEl.textContent = `${f.name} greets ${short} — a greeting, not a login.`;
    noteEl.textContent = `We asked for your public address and nothing else — no signature, no permission, no secret, and nothing was stored. Download ${current}-pack.json to keep your friend.`;
    if (api) api.cheer();
  } catch {
    noteEl.textContent = 'The wallet did not answer (you may have closed the request — that is allowed, and nothing happened). Try again whenever you like.';
    if (api) api.set('idle');
  }
}

function downloadPack(id, filename) {
  const pack = C.buildPack(id, manifest, lessons);
  const blob = new Blob([JSON.stringify(pack, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename, hidden: true });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  say(`${filename} is downloading. It is yours — CC BY-SA 4.0.`);
}

function setQuery(id) {
  try { history.replaceState(null, '', id ? `?friend=${id}` : location.pathname); } catch { /* file: or a strict context — the page still works */ }
}
function say(msg) { if (live) live.textContent = msg; }
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// deep link: ?friend=<id> opens that friend's door (an unknown id is ignored — the grid stays)
const linked = C.friendFromQuery(location.search, manifest);
if (linked) choose(linked);
document.documentElement.classList.remove('nojs');
