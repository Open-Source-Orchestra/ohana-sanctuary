// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana-family · family.src.js — the runtime half of family.js (tools/build.mjs folds the registry, the art, the CSS and the fox module in front of it).
//   <div data-ohana-family data-pages="sanctuary"></div>  +  <script src="family.js" defer></script>   → the living family grid, in flow, with a ✕.
//   window.OhanaFamily = { registry, renderHTML(opts), mount(el, opts), mountAll(doc), mountMember(el, id, opts), memberHTML(id), cards(el), speak(host, id, opts), select, version }
//   mountMember() draws ONE member alone (a shelf, a capsule, a door's own layout) and returns the small API wallet-friends' mountFriend() gives; speak() is the ONE place
//   the crow's canon voice lives — the grid's tap and a page's own tap both call it, and it closes every open call first (never two voices on one page).
// Laws: L7 every drawing is named "… — a drawing made by machines of the ʻohana" and the grid carries the machines line; L9 the grid is in flow and covers no words (the
// only absolute pieces sit over the drawing cell), one ✕ of 44 px; L10 zero requests (everything is inline); reduced motion is handled by the CSS alone (no JS timers for motion);
// 0 requestAnimationFrame. The fox is mounted by its own module, as drawn. The crow follows the KAAAK canon: alive, a button, introduces himself on a real click; silent here (no audio).
(function () {
  'use strict';
  const STYLE_ID = 'ohana-family-style';
  const SPARK = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 1 L12 8 L19 10 L12 12 L10 19 L8 12 L1 10 L8 8 Z"/></svg>';
  const STATES = ['idle', 'wave', 'cheer', 'shield']; // the wallet friends' states; the fox maps wave → its own 'talk'
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let counter = 0;

  function ensureStyle(doc) {
    if (!doc || doc.getElementById(STYLE_ID)) return false;
    const s = doc.createElement('style'); s.id = STYLE_ID; s.textContent = CSS; (doc.head || doc.documentElement).appendChild(s); return true;
  }
  /** Members of the registry, filtered to the doors in `pages` (an array or a space/comma list; empty = everyone), in registry order. */
  function select(reg, pages) {
    const want = Array.isArray(pages) ? pages : String(pages || '').split(/[\s,]+/).filter(Boolean);
    const unknown = want.filter((p) => !reg.doors[p]);
    if (unknown.length) throw new Error('ohana-family: unknown door(s) ' + unknown.join(', ') + ' — the registry knows ' + Object.keys(reg.doors).join(', '));
    return Object.keys(reg.members).filter((id) => !want.length || reg.members[id].pages.some((p) => want.includes(p))).map((id) => ({ id, m: reg.members[id] }));
  }
  function artId(m) { return String(m.art).split(':')[1]; }
  function label(m, reg) { return m.name + ', ' + m.kind + ' — ' + reg.machine; }
  /** One drawing: the same markup wallet-friends' mountFriend() writes (a wrap with a role, a name, a state, three sparkle layers); the fox gets a mount point for its own module. */
  function renderArt(id, m, reg) {
    const n = ++counter; const cycle = (4.2 + ((n * 37) % 23) / 10).toFixed(2); const delay = (-((n * 53) % 41) / 10).toFixed(2);
    if (m.art === 'wallet-friends:kujo') return '<div class="of-fox" data-fox="' + esc(id) + '" data-label="' + esc(label(m, reg)) + '"></div>';
    const svg = ART[artId(m)];
    if (!svg) throw new Error('ohana-family: no art for ' + id + ' (' + m.art + ')');
    return '<div class="wf-wrap wf-wrap--auto" role="img" tabindex="0" aria-label="' + esc(label(m, reg)) + '" data-friend="' + esc(id) + '" data-state="idle" style="--wf-blink:' + cycle + 's;--wf-blink-delay:' + delay + 's">'
      + svg.replace('<svg ', '<svg focusable="false" aria-hidden="true" ') + '<span class="wf-sp wf-sp1">' + SPARK + '</span><span class="wf-sp wf-sp2">' + SPARK + '</span><span class="wf-sp wf-sp3">' + SPARK + '</span></div>';
  }
  function renderCard(id, m, reg, o) {
    const doors = m.pages.map((p) => reg.doors[p].label).join(' · ');
    const doc = o.docBase ? '<a href="' + esc(String(o.docBase).replace(/\/?$/, '/') + m.doc) + '">' + esc(m.doc) + '</a>' : '<code>' + esc(m.doc) + '</code>';
    const call = m.call ? ' data-call="' + esc(m.call) + '" data-lore="' + esc(m.lore || '') + '"' : '';
    return '<li class="of-card" data-member="' + esc(id) + '"' + call + '>'
      + '<button type="button" class="of-tap" aria-label="' + esc(m.name) + (m.call ? ' — tap to hear him' : ' — tap to cheer') + '"><div class="of-art">' + renderArt(id, m, reg) + '</div></button>'
      + '<h3 class="of-name"><span class="of-emoji" aria-hidden="true">' + esc(m.emoji) + '</span>' + esc(m.name) + '</h3>'
      + '<p class="of-meaning">' + esc(m.meaning) + '</p><p class="of-kind">' + esc(m.kind) + '</p><p class="of-person">' + esc(m.personality) + '</p>'
      + '<p class="of-does"><b>What I do:</b> ' + esc(m.does) + '</p><p class="of-doc">' + doc + '</p>'
      + '<p class="of-lesson"><b>Lesson:</b> ' + esc(m.lesson) + '</p><p class="of-door"><b>Lives on:</b> ' + esc(doors) + '</p>'
      + '<p class="of-credit">' + esc(reg.credit) + ' · ' + esc(reg.machine) + '</p></li>';
  }
  /** The whole grid as a string (pure: no document needed, so a test can read it in Node). opts: pages, docBase, title. */
  function renderHTML(o) {
    o = o || {}; const reg = REGISTRY; const members = select(reg, o.pages);
    return '<section class="of-family" aria-label="the ʻohana family"><div class="of-head"><div><h2 class="of-title">' + esc(o.title || 'The ʻohana family') + '</h2>'
      + '<p class="of-sub">' + esc(reg.line) + ' Tap a friend: they wave, cheer, and say what they do.</p></div>'
      + '<button type="button" class="of-x" aria-label="close the family">✕</button></div>'
      + '<ul class="of-grid">' + members.map(({ id, m }) => renderCard(id, m, reg, o)).join('') + '</ul>'
      + '<p class="of-line">' + esc(reg.line) + '</p><p class="of-machine">Every character here is ' + esc(reg.machine) + '; the ʻohana are machines and say so. ' + esc(reg.credit) + '.</p></section>';
  }
  /** Every open call bubble in the document goes away (one voice at a time). */
  function closeCalls(doc) { doc.querySelectorAll('.of-call').forEach((b) => { if (b._timer) clearTimeout(b._timer); b.remove(); }); }
  function listen(doc) {                                             // once per document: Esc closes every call; a click outside a call's host closes it
    if (doc.__ohanaFamilyListening) return; doc.__ohanaFamilyListening = true;
    doc.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCalls(doc); });
    doc.addEventListener('click', (e) => { doc.querySelectorAll('.of-call').forEach((b) => { if (!b.parentNode.contains(e.target) && !(b._owner && b._owner.contains(e.target))) { if (b._timer) clearTimeout(b._timer); b.remove(); } }); }); // the tap that opened it is still bubbling: the owner's clicks never close
  }
  /** The crow's canon call — THE one place his voice lives. A role=status bubble appended to `host` (over the drawing cell by default; `{ inline: true }` puts it in flow, for
   *  a page whose host holds words — L9: a bubble never covers text; `owner`: the control that was tapped, when the bubble lands elsewhere). Esc, a click elsewhere, a second tap or 8 s closes it. Returns the bubble, null for a member without a call. */
  function speak(host, id, o) {
    const m = REGISTRY.members[id]; if (!m || !m.call || !host || !host.ownerDocument) return null;
    o = o || {};
    const doc = host.ownerDocument; ensureStyle(doc); listen(doc);
    const open = host.querySelector('.of-call'); closeCalls(doc);
    if (open) return null;                                           // a second tap closes
    const b = doc.createElement('div'); b.className = 'of-call' + (o && o.inline ? ' of-call--inline' : ''); b.setAttribute('role', 'status'); b.dataset.member = id;
    b.textContent = m.call; const s = doc.createElement('small'); s.textContent = m.lore || ''; b.appendChild(s);
    b._owner = o.owner || host.closest('.of-card') || host;                 // the control whose tap opened the call (a card, a capsule): its own clicks toggle, never close from outside
    host.appendChild(b); b._timer = setTimeout(() => { if (b._timer) { b._timer = 0; b.remove(); } }, 8000);
    return b;
  }
  /** The art inside `host` becomes a living member: { id, member, element, set(state), state(), cheer(ms), call(), unmount }. The fox is mounted by his own module. */
  function wireArt(host, id, o) {
    const m = REGISTRY.members[id]; const slot = host.querySelector('.of-fox'); const wrap = host.querySelector('.wf-wrap');
    let fox = null;
    if (slot && !slot._fox) {                                        // KuJo, by his own module, as drawn
      fox = FOX.mountFox(slot, { size: (o && o.size) || 'auto', state: 'idle' });
      fox.svg.setAttribute('aria-label', slot.dataset.label); fox.element.setAttribute('tabindex', '0'); slot._fox = fox;
    } else if (slot) fox = slot._fox;
    if (o && o.decorative) {                                         // the page's own control carries the name (a capsule button); the drawing is a picture inside it
      const named = fox ? fox.element : wrap; if (named) { named.removeAttribute('tabindex'); named.setAttribute('aria-hidden', 'true'); if (!fox) named.removeAttribute('role'); }
    }
    let hold = 0;
    const api = { id, member: m, element: host, fox,
      set(s) { if (!STATES.includes(s)) return api.state(); if (fox) fox.set(s === 'wave' ? 'talk' : s); else if (wrap) wrap.dataset.state = s; return api.state(); },
      state() { if (fox) { const s = fox.state(); return s === 'talk' ? 'wave' : s; } return wrap ? wrap.dataset.state : 'idle'; },
      cheer(ms) { api.set('cheer'); if (hold) clearTimeout(hold); hold = setTimeout(() => { hold = 0; if (api.state() === 'cheer') api.set('idle'); }, ms || 2400); return api.state(); },
      call(o) { return speak(host, id, o); },
      unmount() { if (hold) clearTimeout(hold); closeCalls(host.ownerDocument); host.innerHTML = ''; host.removeAttribute('data-ohana-member'); } };
    host.setAttribute('data-ohana-member', id);
    return api;
  }
  /** One member's drawing as a string (pure; Node can read it): the same markup a grid card holds in its art cell. */
  function memberHTML(id) { const m = REGISTRY.members[id]; if (!m) throw new Error('ohana-family: no member ' + id + ' — the registry knows ' + Object.keys(REGISTRY.members).join(', ')); return renderArt(id, m, REGISTRY); }
  /** Mount ONE member into `el` (replaces its content). opts: size (the fox), decorative (the drawing is a picture inside the page's own named control). */
  function mountMember(el, id, o) {
    if (!el || !el.ownerDocument) throw new Error('ohana-family: a container element is required');
    ensureStyle(el.ownerDocument); el.innerHTML = memberHTML(id);
    return wireArt(el, id, o || {});
  }
  /** The living members of a mounted grid (or of any element holding cards), in order — the same API mountMember() returns, one per card. */
  function cards(el) { return Array.from(el.querySelectorAll('.of-card')).map((card) => Object.assign(wireArt(card.querySelector('.of-art'), card.dataset.member, {}), { card })); }
  function wire(el, api) {
    const doc = el.ownerDocument; listen(doc);
    const sec = el.querySelector('.of-family');
    sec.querySelector('.of-x').addEventListener('click', () => api.unmount());
    api.members = cards(el);
    for (const mem of api.members) {
      mem.card.querySelector('.of-tap').addEventListener('click', () => { mem.call(); mem.cheer(2400); }); // the crow: KAAAK!!! I'M KAAAK — on a real click only (speak() is silent for everyone else)
      mem.card._fox = mem.fox;
    }
  }
  /** Mount into `el` (replaces its content). opts: pages (default: el.dataset.pages), docBase (default: el.dataset.docBase), title. Returns { element, members, unmount }. */
  function mount(el, o) {
    if (!el || !el.ownerDocument) throw new Error('ohana-family: a container element is required');
    o = Object.assign({ pages: el.dataset.pages, docBase: el.dataset.docBase, title: el.dataset.title }, o || {});
    const doc = el.ownerDocument; ensureStyle(doc);
    el.innerHTML = renderHTML(o);
    const api = { element: el, members: [], unmount() { closeCalls(doc); el.innerHTML = ''; el.setAttribute('data-ohana-family-closed', ''); } };
    wire(el, api);
    el.setAttribute('data-ohana-family-mounted', '');
    return api;
  }
  function mountAll(doc) { return Array.from(doc.querySelectorAll('[data-ohana-family]:not([data-ohana-family-mounted])')).map((el) => mount(el)); }

  const api = { registry: REGISTRY, renderHTML, memberHTML, mount, mountAll, mountMember, cards, speak, select: (pages) => select(REGISTRY, pages).map((x) => x.id), states: STATES.slice(), version: VERSION, machine: REGISTRY.machine };
  globalThis.OhanaFamily = api;
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mountAll(document)); else mountAll(document);
  }
})();
