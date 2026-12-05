// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// wallet-friends · friends.mjs — mount a friend and make it live. One API for the whole family, the fox included.
//   mountFriend(el, 'lapaki', { size: 160 })  →  { set(state), state(), cheer(), shield(), element, destroy }
//   states: 'idle' | 'wave' | 'cheer' | 'shield'   (the fox maps wave → its own 'talk')
// The art is inline (src/art.mjs, generated from art/*.svg): no request leaves the page. Styles are injected once (<style id="wf-style">);
// a page may instead ship art/friends.css + art/picker.css itself and keep that id so nothing is injected. L7: a non-decorative friend is an
// image with a name that says what it is — a drawing made by machines of the ʻohana.
import { ART, FRIENDS_CSS, PICKER_CSS } from './art.mjs';
import { mountFox } from '../art/jokufr/fox.js';

export const STATES = Object.freeze(['idle', 'wave', 'cheer', 'shield']);
export const STYLE_ID = 'wf-style';
export const MACHINE_LINE = 'a drawing made by machines of the ʻohana';
const SPARK = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 1 L12 8 L19 10 L12 12 L10 19 L8 12 L1 10 L8 8 Z"/></svg>';
let counter = 0;

export function ensureStyle(doc) {
  if (!doc || doc.getElementById(STYLE_ID)) return false;
  const s = doc.createElement('style');
  s.id = STYLE_ID;
  s.textContent = FRIENDS_CSS + '\n' + PICKER_CSS;
  (doc.head || doc.documentElement).appendChild(s);
  return true;
}

export const hasArt = (id) => id === 'jokufr' || Object.prototype.hasOwnProperty.call(ART, id);

/**
 * @param {Element} el          container (the friend is appended, in flow)
 * @param {string}  id          friend id from friends.json
 * @param {object}  o           size (px, or 'auto' to fill), decorative (true → aria-hidden, not focusable), state, manifest (for the name), doc
 */
export function mountFriend(el, id, o = {}) {
  if (!el || !el.ownerDocument) throw new Error('mountFriend: a container element is required');
  const doc = o.doc || el.ownerDocument;
  const size = o.size === undefined ? 160 : o.size;
  const decorative = !!o.decorative;
  const f = (o.manifest && o.manifest.friends && o.manifest.friends[id]) || null;
  const label = f ? `${f.name}, ${f.kind} — ${MACHINE_LINE}` : `${id} — ${MACHINE_LINE}`;

  if (id === 'jokufr') {
    // the fox as drawn (3 Dec 2026): its own states idle · talk · cheer · shield; wave is its talk
    const fox = mountFox(el, { size, state: o.state === 'wave' ? 'talk' : (o.state || 'idle'), decorative });
    if (!decorative) { fox.svg.setAttribute('aria-label', label); fox.element.setAttribute('tabindex', '0'); }
    fox.element.classList.add('wf-fox');
    const map = (s) => (s === 'wave' ? 'talk' : s);
    const api = {
      element: fox.element, svg: fox.svg,
      set(s) { if (!STATES.includes(s)) return api.state(); fox.set(map(s)); return api.state(); },
      state() { const s = fox.state(); return s === 'talk' ? 'wave' : s; },
      cheer(ms = 2400) { api.set('cheer'); return hold(api, ms); },
      shield(ms = 0) { api.set('shield'); return ms ? hold(api, ms) : undefined; },
      destroy: fox.destroy,
    };
    return api;
  }

  if (!hasArt(id)) throw new Error(`mountFriend: no art for "${id}" — add art/${id}.svg and run tools/build-art.mjs`);
  ensureStyle(doc);
  const wrap = doc.createElement('div');
  wrap.className = 'wf-wrap';
  wrap.dataset.friend = id;
  wrap.dataset.state = STATES.includes(o.state) ? o.state : 'idle';
  if (typeof size === 'number' && isFinite(size)) { wrap.style.width = size + 'px'; wrap.style.height = size + 'px'; } else wrap.classList.add('wf-wrap--auto');
  if (decorative) wrap.setAttribute('aria-hidden', 'true');
  else { wrap.setAttribute('role', 'img'); wrap.setAttribute('aria-label', label); wrap.setAttribute('tabindex', '0'); }
  wrap.innerHTML = ART[id] + `<span class="wf-sp wf-sp1">${SPARK}</span><span class="wf-sp wf-sp2">${SPARK}</span><span class="wf-sp wf-sp3">${SPARK}</span>`;
  const svg = wrap.firstElementChild;
  svg.setAttribute('focusable', 'false');
  if (decorative) svg.setAttribute('aria-hidden', 'true');
  // desynchronise blinks so a family never blinks in unison (a per-instance variable, not a per-instance style sheet)
  const n = ++counter;
  const cycle = 4.2 + ((n * 37) % 23) / 10;
  wrap.style.setProperty('--wf-blink', cycle.toFixed(2) + 's');
  wrap.style.setProperty('--wf-blink-delay', (-((n * 53) % 41) / 10).toFixed(2) + 's');
  el.appendChild(wrap);

  const api = {
    element: wrap, svg,
    set(s) { if (STATES.includes(s)) wrap.dataset.state = s; return wrap.dataset.state; },
    state() { return wrap.dataset.state; },
    cheer(ms = 2400) { api.set('cheer'); return hold(api, ms); },
    shield(ms = 0) { api.set('shield'); return ms ? hold(api, ms) : undefined; },
    destroy() { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); },
  };
  return api;
}

/** Hold a state for `ms`, then rest. Returns a cancel function (a later set() wins — the hold only returns to idle from its own state). */
function hold(api, ms) {
  const was = api.state();
  const t = setTimeout(() => { if (api.state() === was) api.set('idle'); }, ms);
  return () => clearTimeout(t);
}

/** Mount the whole family into a container: `[{ id, api }]` in manifest order. */
export function mountFamily(el, manifest, o = {}) {
  return Object.keys(manifest.friends).map((id) => ({ id, friend: manifest.friends[id], api: mountFriend(el, id, { ...o, manifest }) }));
}
