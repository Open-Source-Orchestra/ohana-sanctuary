// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// "The library — where memory lives on" (the library lane, 5 Dec 2026, for the Zuzalu library demo). Two shelves of sealed capsules: the PUBLIC
// shelf (what a Swarm copy would hold — ciphertext anyone may fetch; the kit's swarm adapter exists, this page writes nowhere) and the PRIVATE
// shelf (a capsule only the owner's key opens — the same real format the simulator seals). On the shelves sit the characters of the family.
// Tapping a character's capsule hands THAT character to the existing rest-and-wake simulator (Sim.create({ character })): pick → the human seals →
// the runtime goes dark → a visitor rings → it wakes and answers as itself, a machine (L7). Nothing here runs before a tap (L10): the family only
// breathes, blinks and waves (CSS; still under prefers-reduced-motion); the tour of stage mode moves a highlight, never a capsule.
//
// THE HOOKS (library-family lane, 5 Dec 2026, after the `family` and `library` merges):
//   `<div data-ohana-shelves>` — the shelves. This module reads data/family.json (packages/ohana-family/family.json, copied by tools/build-site.mjs) and mounts
//   EVERY member of the sanctuary door as a capsule, drawn by `OhanaFamily.mountMember()` (vendor/ohana-family/family.js: the fox by his own module, the wallet
//   friends and the originals as drawn — no emoji stand-ins). The grid script stays out of this hook on purpose: family.js mounts its grid into every
//   `[data-ohana-family]`, so the shelves must not carry that attribute.
//   `<div data-ohana-family data-pages="sanctuary">` — the family grid, in its own section below (#family), mounted by family.js itself. Stage mode tours both.
//   KAAAK's canon voice lives in ONE place — `OhanaFamily.speak()` — the grid's tap and the shelf's tap both call it; it closes any open call first (no double voice).
//   `<div class="lib-copies" id="lib-copies" data-ohana-copies>` — 🌊 the network copies (library-copies lane, 5–6 Dec 2026): data/copies.json, written by
//   tools/copies-from-index.mjs from the copy driver's PROVEN index files and the Hedera anchors; checked and drawn by js/copies.mjs. Links only — a visitor's tap
//   opens a gateway or HashScan; this page never fetches one. An empty list says so: the shelf is synthetic.
// Nothing leaves this page: the fetches below are this site's own data files (connect-src 'self'); family.js makes no request at all.
import { $, h, announce, prefersReducedMotion, copyText } from './util.js';
import { characterFrom } from './aria-world.mjs';
import { membersOf, shelfOf } from './library-registry.mjs';
import { COPIES, copiesView, renderCopies } from './copies.mjs';

// the caption's names wear an explicit dark ink INLINE: the global strong{color:#fbf7ff} is near-white on the cream caption (seen live, 5 Dec 2026), and an inline ink
// holds even while a browser still has an older site.css
const INK = 'color:#2a1f1a';
export const TOUR_MS = 20000; // stage mode: the highlight walks the shelves, then the grid, every 20 s (a timer, not a frame loop)
export const REGISTRY = 'data/family.json';
const MACHINE_LINE = 'drawings made by machines of the ʻohana'; // L7 — the same words the family registry carries (`machine`)
const SHELVES = Object.freeze({
  public: { title: 'Public shelf → Swarm', sub: 'Sealed capsules anyone may read — ciphertext on a public store. The kit’s Swarm adapter exists; this page writes nothing anywhere.' },
  private: { title: 'Private shelf → encrypted', sub: 'Sealed capsules only the owner’s key opens — the same real format the simulator seals below.' },
});

/** family.js is a deferred classic script placed before app.js; a module that got here first waits for it (or for the page to finish loading). */
function familyRuntime() {
  if (globalThis.OhanaFamily) return Promise.resolve(globalThis.OhanaFamily);
  if (document.readyState === 'complete') return Promise.resolve(null);
  return new Promise((res) => addEventListener('load', () => res(globalThis.OhanaFamily || null), { once: true }));
}

/** 🌊 the network copies strip: this site's own data/copies.json (text first — the size cap is checked before parsing), drawn in place; a missing or bad file shows the honest empty line. */
export async function initCopies() {
  const strip = $('[data-ohana-copies]');
  if (!strip) return null;
  const text = await fetch(COPIES).then((r) => (r.ok ? r.text() : null)).catch(() => null);
  const view = text === null ? { ...copiesView(''), refused: 'data/copies.json could not be loaded' } : copiesView(text);
  const onCopy = async (ref, btn) => {
    const ok = await copyText(ref);
    btn.textContent = ok ? '✓ copied' : '⧉ select it';
    announce(ok ? 'Copied the full reference.' : 'Copying was blocked here — the full reference is in the tooltip of the code.');
    setTimeout(() => { btn.textContent = '⧉ copy'; }, 2200);
  };
  $('#lib-copies-body', strip)?.replaceChildren(...renderCopies(view, { h, onCopy }));
  strip.setAttribute('data-copies', String(view.items.length));
  return view;
}

export async function initLibrary() {
  const hook = $('[data-ohana-shelves]');
  if (!hook) return null;
  const copies = initCopies().catch(() => null); // never in the shelves' way: drawn on its own
  const [manifest, lessons, F] = await Promise.all([
    fetch(REGISTRY).then((r) => r.json()),
    fetch('data/lessons.json').then((r) => r.json()).catch(() => ({ lessons: [] })),
    familyRuntime(),
  ]);
  const members = membersOf(manifest, { lessons, page: 'sanctuary' });
  const ids = members.map((m) => m.id);
  const stage = $('#library');
  const caption = $('#lib-caption');
  const state = { friends: new Map(), grid: new Map(), stops: new Map(), order: [], chosen: null, tour: null, tourAt: -1, reduced: prefersReducedMotion(), touched: 0 };
  const entry = (key) => state.friends.get(key) || state.grid.get(key) || state.stops.get(key);

  // ── the shelves: capsules alternate between public and private (no bias toward any one member — the order is the registry's own) ──
  const lists = { public: $('#shelf-public'), private: $('#shelf-private') };
  for (const [k, ul] of Object.entries(lists)) { ul.replaceChildren(); ul.setAttribute('aria-label', SHELVES[k].title); }
  members.forEach((f, i) => {
    const id = f.id;
    const shelf = shelfOf(i);
    const art = h('span', { class: 'cap-art', 'aria-hidden': 'true' });   // decorative: the button's own label names the character; the fox module mounts its svg with a label of its own, which axe would read as visible text (21 Dec 2026)
    const btn = h('button', { type: 'button', class: 'cap', 'data-friend': id, 'data-shelf': shelf, 'aria-label': `${f.name} ${f.kind} — open this capsule in the simulator (synthetic memory; nothing leaves this page)`,
      onclick: () => pick(id) },
      h('span', { class: 'cap-seal', 'aria-hidden': 'true' }), art,
      // the space between name and kind: the visible text 'KuJo a fox…' must be a substring of the accessible name (axe label-content-name-mismatch, 21 Dec 2026) — block spans, no visual change
      h('span', { class: 'cap-name', text: f.name }), ' ', h('span', { class: 'cap-kind', text: f.kind }), h('span', { class: 'cap-lock', 'aria-hidden': 'true', text: shelf === 'public' ? '🌐' : '🔒' }));
    lists[shelf].append(h('li', {}, btn));
    let api = null;
    try { if (!F || !f.artId) throw new Error('no drawing to mount'); api = F.mountMember(art, f.artId, { size: 'auto', decorative: true }); } catch { art.append(h('span', { class: 'cap-emoji', text: f.emoji || '✨' })); }
    state.friends.set(id, { id, f, btn, api, shelf, where: `on the ${shelf} shelf` });
    state.order.push(id);
  });
  $('#lib-machine').textContent = `${ids.length ? 'The family on the shelves are ' : ''}${manifest.machine ? manifest.machine.replace(/^a drawing/, 'drawings') : MACHINE_LINE}. Every capsule is synthetic (L18); every character is a machine and says so (L7).`;

  // ── 🌊 the network copies: when at least one PROVEN copy is listed, the stage tour stops on the strip right after the shelves (a highlight, never a move). Not as the first
  //    stop: a load that jumps the projector half a page down makes the frames audit's own scroll back to the top outlast its probe (measured 5 Dec 2026, 390 px). ──
  const cv = await copies; // already in flight since the top of initLibrary; never rejects
  const strip = $('[data-ohana-copies]');
  if (cv && cv.items.length && strip) {
    state.stops.set('copies', { id: 'copies', f: { name: '🌊 Network copies', kind: 'the proof strip', personality: cv.line }, btn: strip, api: null, shelf: 'copies', where: 'under the shelves' });
    state.order.push('copies');
  }

  // ── the grid (#family): family.js mounted it; the tour walks its cards too. Taps there are the grid's own (wave, cheer, the crow's call). ──
  const gridEl = $('[data-ohana-family]');
  if (F && gridEl) {
    if (!gridEl.hasAttribute('data-ohana-family-mounted')) F.mountAll(document);
    for (const mem of F.cards(gridEl)) {
      const f = members.find((m) => m.id === mem.id) || { id: mem.id, name: mem.member.name, kind: mem.member.kind, personality: mem.member.personality };
      state.grid.set(`grid:${mem.id}`, { id: mem.id, f, btn: mem.card, api: mem, shelf: 'family', where: 'in the family below' });
      state.order.push(`grid:${mem.id}`);
    }
  }

  // ── tap a capsule → the simulator runs with that character (the crow also says his line — through the family's one voice) ──
  async function pick(id) {
    const e = state.friends.get(id);
    if (!e) return;
    const ch = characterFrom(id, e.f, e.f.lesson);
    for (const x of state.friends.values()) { x.btn.classList.toggle('chosen', x.id === id); x.btn.setAttribute('aria-pressed', x.id === id ? 'true' : 'false'); }
    state.chosen = id;
    if (e.api) e.api.cheer(2400);
    if (caption) caption.replaceChildren(h('strong', { text: `${e.f.name} `, style: INK }), `is in the simulator below — awake, a machine. ${e.f.personality} Walk the steps: seal its memory, let the runtime go dark, ring the bell, and it wakes and answers as itself.`);
    if (e.f.call && F && caption) F.speak(caption, id, { inline: true, owner: e.btn }); // KAAAK: his canon call, in flow under the shelves (covers no words), one voice on the page
    const api = await window.__osk.load('simulator');
    const info = await api.pick(ch);
    announce(`${info.name} is in the simulator. Walk the steps below: seal, rest, ring, wake.`);
    const sim = $('#simulator');
    if (sim) sim.scrollIntoView({ behavior: state.reduced ? 'auto' : 'smooth', block: 'start' });
    return info;
  }

  // ── parallax: the shelves lean a little with the scroll — transform only, a passive listener, no frame loop; still under reduced motion ──
  const room = $('#lib-room');
  const onScroll = () => {
    if (state.reduced || !room) return;
    const r = room.getBoundingClientRect();
    const t = Math.max(-1, Math.min(1, (r.top + r.height / 2 - innerHeight / 2) / Math.max(1, innerHeight)));
    lists.public.style.transform = `translateY(${(-t * 8).toFixed(1)}px)`;
    lists.private.style.transform = `translateY(${(t * 8).toFixed(1)}px)`;
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // ── stage mode (the Zuzalu library: a projector and phones): big type, bigger characters, a slow tour of the shelves and the grid. ?stage=1 or the ⚙. Never seals anything. ──
  const toggle = $('#lib-stage');
  const rest = (x) => { x.btn.classList.remove('tour'); if (x.api && x.api.state() === 'wave') x.api.set('idle'); };
  const setStage = (on) => {
    document.documentElement.toggleAttribute('data-stage', on);
    if (toggle) { toggle.setAttribute('aria-pressed', on ? 'true' : 'false'); toggle.textContent = on ? '⚙ Stage mode: on' : '⚙ Stage mode'; }
    if (on && !state.tour) { tourStep(); state.tour = setInterval(tourStep, TOUR_MS); }
    if (!on && state.tour) { clearInterval(state.tour); state.tour = null; for (const key of state.order) rest(entry(key)); if (caption && !state.chosen) caption.textContent = ''; }
    if (stage) stage.setAttribute('data-stage', on ? '1' : '0');
  };
  function tourStep() {
    const prev = state.order[state.tourAt];
    if (prev) rest(entry(prev));
    state.tourAt = (state.tourAt + 1) % state.order.length;
    const e = entry(state.order[state.tourAt]);
    e.btn.classList.add('tour');
    if (e.api) e.api.set('wave');
    if (caption && !state.chosen && e.shelf === 'copies') caption.replaceChildren(h('strong', { text: `${e.f.name} `, style: INK }), `— ${e.f.personality}`);
    else if (caption && !state.chosen) caption.replaceChildren(h('strong', { text: `${e.f.name} `, style: INK }), `· ${e.f.kind} — ${e.where}. ${e.f.personality} ${e.shelf === 'family' ? 'Tap it there: it waves and cheers.' : 'Tap the capsule to wake it.'}`);
    const r = e.btn.getBoundingClientRect(); // the projector follows the tour only when the toured member is off screen (a scroll, never a moved element) —
    // and never under a human (lane sim-name-fix, 5 Dec 2026): once a character is picked, or within a minute of a touch, a key or a wheel, the page stays where they are
    if (!state.chosen && Date.now() - state.touched > TOUR_MS * 3 && (r.bottom < 0 || r.top > innerHeight)) e.btn.scrollIntoView({ behavior: state.reduced ? 'auto' : 'smooth', block: 'center' });
  }
  toggle?.addEventListener('click', () => setStage(!document.documentElement.hasAttribute('data-stage')));
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(type, () => { state.touched = Date.now(); }, { passive: true, capture: true });
  if (new URLSearchParams(location.search).get('stage') === '1') setStage(true);

  const api = { pick, setStage, friends: () => [...state.friends.keys()], tour: () => [...state.order], chosen: () => state.chosen, touring: () => state.tour !== null, registry: manifest.schema || 'wallet-friends/0.1', copies: () => copies };
  window.__osk && (window.__osk.library = api);
  hook.setAttribute('data-ohana-shelves', manifest.members ? 'ohana-family' : 'wallet-friends'); // which registry is on the shelves
  return api;
}
