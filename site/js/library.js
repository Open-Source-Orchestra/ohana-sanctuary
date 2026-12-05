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
// THE HOOK: `<div data-ohana-family>` is where the family mounts. Today it is the wallet friends (packages/wallet-friends, vendored byte for byte,
// manifest at data/friends.json). The `family` lane's packages/ohana-family (landed 11:52Z, branch event/family, not merged at 11:20Z) is read by the
// same code: library-registry.mjs understands its registry shape (members · pages · lesson · art). To swap after both merges: tools/build-site.mjs copies
// packages/ohana-family/family.json to data/family.json and REGISTRY below becomes 'data/family.json'; members whose art is not a wallet friend's
// (Nalu, Mele, Waihona, …) show their emoji until ohana-family exports a per-member mount (today its family.js only mounts the whole grid).
// Nothing leaves this page: the two fetches below are this site's own data files (connect-src 'self').
import { $, h, announce, prefersReducedMotion } from './util.js';
import { mountFriend, MACHINE_LINE } from '../vendor/wallet-friends/src/friends.mjs';
import { characterFrom } from './aria-world.mjs';
import { membersOf, shelfOf } from './library-registry.mjs';

export const TOUR_MS = 20000; // stage mode: the highlight walks the shelves every 20 s (a timer, not a frame loop)
const SHELVES = Object.freeze({
  public: { title: 'Public shelf → Swarm', sub: 'Sealed capsules anyone may read — ciphertext on a public store. The kit’s Swarm adapter exists; this page writes nothing anywhere.' },
  private: { title: 'Private shelf → encrypted', sub: 'Sealed capsules only the owner’s key opens — the same real format the simulator seals below.' },
});

export async function initLibrary() {
  const hook = $('[data-ohana-family]');
  if (!hook) return null;
  const REGISTRY = 'data/friends.json';
  const [manifest, lessons] = await Promise.all([
    fetch(REGISTRY).then((r) => r.json()),
    fetch('data/lessons.json').then((r) => r.json()).catch(() => ({ lessons: [] })),
  ]);
  const members = membersOf(manifest, { lessons, page: 'sanctuary' });
  const ids = members.map((m) => m.id);
  const stage = $('#library');
  const caption = $('#lib-caption');
  const state = { friends: new Map(), order: [], chosen: null, tour: null, tourAt: -1, reduced: prefersReducedMotion() };

  // ── the shelves: capsules alternate between public and private (no bias toward any one friend — the order is the manifest's own) ──
  const lists = { public: $('#shelf-public'), private: $('#shelf-private') };
  for (const [k, ul] of Object.entries(lists)) { ul.replaceChildren(); ul.setAttribute('aria-label', SHELVES[k].title); }
  members.forEach((f, i) => {
    const id = f.id;
    const shelf = shelfOf(i);
    const art = h('span', { class: 'cap-art' });
    const btn = h('button', { type: 'button', class: 'cap', 'data-friend': id, 'data-shelf': shelf, 'aria-label': `${f.name}, ${f.kind} — open this capsule in the simulator (synthetic memory; nothing leaves this page)`,
      onclick: () => pick(id) },
      h('span', { class: 'cap-seal', 'aria-hidden': 'true' }), art,
      h('span', { class: 'cap-name', text: f.name }), h('span', { class: 'cap-kind', text: f.kind }), h('span', { class: 'cap-lock', 'aria-hidden': 'true', text: shelf === 'public' ? '🌐' : '🔒' }));
    lists[shelf].append(h('li', {}, btn));
    let api = null;
    try { if (!f.artId) throw new Error('no per-member art yet'); api = mountFriend(art, f.artId, { size: 'auto', decorative: true, manifest }); } catch { art.append(h('span', { class: 'cap-emoji', text: f.emoji || '✨' })); }
    state.friends.set(id, { id, f, btn, api, shelf });
    state.order.push(id);
  });
  $('#lib-machine').textContent = `${ids.length ? 'The family on the shelves are ' : ''}${MACHINE_LINE}. Every capsule is synthetic (L18); every character is a machine and says so (L7).`;

  // ── tap a capsule → the simulator runs with that character ──
  async function pick(id) {
    const e = state.friends.get(id);
    if (!e) return;
    const ch = characterFrom(id, e.f, e.f.lesson);
    for (const x of state.friends.values()) { x.btn.classList.toggle('chosen', x.id === id); x.btn.setAttribute('aria-pressed', x.id === id ? 'true' : 'false'); }
    state.chosen = id;
    if (e.api) e.api.cheer(2400);
    if (caption) caption.replaceChildren(h('strong', { text: `${e.f.name} ` }), `is in the simulator below — awake, a machine. ${e.f.personality} Walk the steps: seal its memory, let the runtime go dark, ring the bell, and it wakes and answers as itself.`);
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

  // ── stage mode (the Zuzalu library: a projector and phones): big type, bigger characters, a slow tour. ?stage=1 or the ⚙. Never seals anything. ──
  const toggle = $('#lib-stage');
  const setStage = (on) => {
    document.documentElement.toggleAttribute('data-stage', on);
    if (toggle) { toggle.setAttribute('aria-pressed', on ? 'true' : 'false'); toggle.textContent = on ? '⚙ Stage mode: on' : '⚙ Stage mode'; }
    if (on && !state.tour) { tourStep(); state.tour = setInterval(tourStep, TOUR_MS); }
    if (!on && state.tour) { clearInterval(state.tour); state.tour = null; for (const x of state.friends.values()) { x.btn.classList.remove('tour'); if (x.api && x.api.state() === 'wave') x.api.set('idle'); } if (caption && !state.chosen) caption.textContent = ''; }
    if (stage) stage.setAttribute('data-stage', on ? '1' : '0');
  };
  function tourStep() {
    const prev = state.order[state.tourAt];
    if (prev) { const p = state.friends.get(prev); p.btn.classList.remove('tour'); if (p.api && p.api.state() === 'wave') p.api.set('idle'); }
    state.tourAt = (state.tourAt + 1) % state.order.length;
    const e = state.friends.get(state.order[state.tourAt]);
    e.btn.classList.add('tour');
    if (e.api) e.api.set('wave');
    if (caption && !state.chosen) caption.replaceChildren(h('strong', { text: `${e.f.name} ` }), `· ${e.f.kind} — on the ${e.shelf} shelf. ${e.f.personality} Tap the capsule to wake it.`);
  }
  toggle?.addEventListener('click', () => setStage(!document.documentElement.hasAttribute('data-stage')));
  if (new URLSearchParams(location.search).get('stage') === '1') setStage(true);

  const api = { pick, setStage, friends: () => [...state.order], chosen: () => state.chosen, touring: () => state.tour !== null };
  window.__osk && (window.__osk.library = api);
  hook.setAttribute('data-ohana-family', manifest.members ? 'ohana-family' : 'wallet-friends'); // which registry is on the shelves
  return api;
}
