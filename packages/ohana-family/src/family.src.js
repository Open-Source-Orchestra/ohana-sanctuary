// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana-family · family.src.js — the runtime half of family.js (tools/build.mjs folds the registry, the art, the CSS and the fox module in front of it).
//   <div data-ohana-family data-pages="sanctuary"></div>  +  <script src="family.js" defer></script>   → the living family grid, in flow, with a ✕.
//   window.OhanaFamily = { registry, renderHTML(opts), mount(el, opts), unmount(el), version }
// Laws: L7 every drawing is named "… — a drawing made by machines of the ʻohana" and the grid carries the machines line; L9 the grid is in flow and covers no words (the
// only absolute pieces sit over the drawing cell), one ✕ of 44 px; L10 zero requests (everything is inline); reduced motion is handled by the CSS alone (no JS timers for motion);
// 0 requestAnimationFrame. The fox is mounted by its own module, as drawn. The crow follows the KAAAK canon: alive, a button, introduces himself on a real click; silent here (no audio).
(function () {
  'use strict';
  const STYLE_ID = 'ohana-family-style';
  const SPARK = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 1 L12 8 L19 10 L12 12 L10 19 L8 12 L1 10 L8 8 Z"/></svg>';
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
  function closeCall(card) { const b = card.querySelector('.of-call'); if (b) b.remove(); if (card._callTimer) { clearTimeout(card._callTimer); card._callTimer = 0; } }
  function wire(el, api) {
    const doc = el.ownerDocument;
    const sec = el.querySelector('.of-family');
    sec.querySelector('.of-x').addEventListener('click', () => api.unmount());
    sec.querySelectorAll('.of-card').forEach((card) => {
      const tap = card.querySelector('.of-tap');
      const wrap = card.querySelector('.wf-wrap');
      tap.addEventListener('click', () => {
        if (card.dataset.call) {                                     // the crow: KAAAK!!! I'M KAAAK — on a real click only; Esc, a click anywhere, or 8 s closes the call
          if (card.querySelector('.of-call')) { closeCall(card); return; }
          const b = doc.createElement('div'); b.className = 'of-call'; b.setAttribute('role', 'status');
          b.textContent = card.dataset.call; const s = doc.createElement('small'); s.textContent = card.dataset.lore; b.appendChild(s);
          card.querySelector('.of-art').appendChild(b);
          card._callTimer = setTimeout(() => closeCall(card), 8000);
        }
        if (wrap) { wrap.dataset.state = 'cheer'; setTimeout(() => { if (wrap.dataset.state === 'cheer') wrap.dataset.state = 'idle'; }, 2400); }
        if (card._fox) card._fox.cheer();
      });
    });
    const onKey = (e) => { if (e.key === 'Escape') sec.querySelectorAll('.of-card').forEach(closeCall); };
    const onDoc = (e) => { sec.querySelectorAll('.of-card').forEach((c) => { if (c.querySelector('.of-call') && !c.contains(e.target)) closeCall(c); }); };
    doc.addEventListener('keydown', onKey); doc.addEventListener('click', onDoc);
    api._off = () => { doc.removeEventListener('keydown', onKey); doc.removeEventListener('click', onDoc); };
  }
  /** Mount into `el` (replaces its content). opts: pages (default: el.dataset.pages), docBase (default: el.dataset.docBase), title. Returns { element, unmount }. */
  function mount(el, o) {
    if (!el || !el.ownerDocument) throw new Error('ohana-family: a container element is required');
    o = Object.assign({ pages: el.dataset.pages, docBase: el.dataset.docBase, title: el.dataset.title }, o || {});
    const doc = el.ownerDocument; ensureStyle(doc);
    el.innerHTML = renderHTML(o);
    const api = { element: el, unmount() { if (api._off) api._off(); el.innerHTML = ''; el.setAttribute('data-ohana-family-closed', ''); } };
    el.querySelectorAll('.of-fox').forEach((slot) => {              // KuJo, by his own module, as drawn
      const fox = FOX.mountFox(slot, { size: 'auto', state: 'idle' });
      fox.svg.setAttribute('aria-label', slot.dataset.label); fox.element.setAttribute('tabindex', '0');
      slot.closest('.of-card')._fox = fox;
    });
    wire(el, api);
    el.setAttribute('data-ohana-family-mounted', '');
    return api;
  }
  function mountAll(doc) { return Array.from(doc.querySelectorAll('[data-ohana-family]:not([data-ohana-family-mounted])')).map((el) => mount(el)); }

  const api = { registry: REGISTRY, renderHTML, mount, mountAll, select: (pages) => select(REGISTRY, pages).map((x) => x.id), version: VERSION, machine: REGISTRY.machine };
  globalThis.OhanaFamily = api;
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mountAll(document)); else mountAll(document);
  }
})();
