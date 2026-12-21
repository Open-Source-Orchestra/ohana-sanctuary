// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The preview site's entry module: the one honest banner, the kit diagram, and lazy loading of each demo when its section comes near.
// Nothing here talks to a network except the site's own static files, and nothing runs a demo before it is needed (law L10).
import { $, h, store } from './util.js';
import { initKit } from './kit.js';

const BANNER_KEY = 'osk:banner-hidden:v1';

// ── the one honest banner, with a tiny ✕ that is remembered on this device ──
const banner = $('#banner');
if (banner) {
  if (store.get(BANNER_KEY) === '1') banner.hidden = true;
  $('#banner-x')?.addEventListener('click', () => { banner.hidden = true; store.set(BANNER_KEY, '1'); });
}

// ── lazy sections (the library is first on the page, so it loads at once; the family only breathes until someone taps — L10) ──
const SECTIONS = {
  library: { el: '#shelf-public', section: '#library', load: () => import('./library.js').then((m) => m.initLibrary()) },
  thirds: { el: '#thirds-demo', section: '#thirds', load: () => import('./thirds-demo.js').then((m) => m.initThirds()) },
  wizard: { el: '#wizard-root', section: '#wizard', load: () => import('./wizard.js').then((m) => m.initWizard()) },
  simulator: { el: '#sim-root', section: '#simulator', load: () => import('./simulator.js').then((m) => m.initSimulator()) },
  rail: { el: '#rail-root', section: '#gift', load: () => import('./rail-demo.js').then((m) => m.initRailDemo()) },
  previews: { el: '#previews', section: '#pit', load: () => import('./previews.js').then((m) => m.initPreviews()) },
  conformance: { el: '#conf-panel', section: '#builders', load: () => import('./conformance-panel.js').then((m) => m.initConformance()) },
};
const loaded = new Map();
function load(name) {
  if (loaded.has(name)) return loaded.get(name);
  const s = SECTIONS[name];
  const p = Promise.resolve().then(() => s.load()).catch((e) => {
    const root = $(s.el);
    if (root) root.replaceChildren(h('p', { class: 'note warn', role: 'alert' }, 'This part could not load, so nothing is shown. Nothing was sent anywhere. Reload the page to try again.'));
    console.error(`[osk] ${name} failed:`, e);
    throw e;
  });
  loaded.set(name, p);
  return p;
}

const kitReady = initKit().catch((e) => {
  const fig = $('#kit-diagram');
  if (fig) fig.replaceChildren(h('p', { class: 'note warn', role: 'alert' }, 'The parts could not load, so the diagram is empty. Nothing was sent anywhere.'));
  console.error('[osk] kit failed:', e);
});

if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) {
      const name = Object.keys(SECTIONS).find((k) => en.target.matches(SECTIONS[k].section));
      if (name) { io.unobserve(en.target); load(name).catch(() => {}); }
    }
  }, { rootMargin: '900px 0px' });
  for (const s of Object.values(SECTIONS)) { const el = $(s.section); if (el) io.observe(el); }
} else {
  for (const name of Object.keys(SECTIONS)) load(name).catch(() => {});
}
const fromHash = () => { const k = Object.keys(SECTIONS).find((n) => location.hash === SECTIONS[n].section); if (k) load(k).catch(() => {}); };
addEventListener('hashchange', fromHash);
fromHash();
// `?stage=1` is the projector asking for the library's stage mode by name (mainnet day, 6 Dec 2026): on a build with a landing page the library
// sits more than a screen down, so it would only wake when someone scrolls — the projector asked for it, so it loads now (still nothing before it is asked for, L10)
if (new URLSearchParams(location.search).get('stage') === '1') load('library').catch(() => {});

// a small, documented hook for the test suite and for curious builders: window.__osk.load('wizard') resolves when that demo is ready
window.__osk = { load, ready: { kit: kitReady }, sections: Object.keys(SECTIONS), version: '0.1.0-alpha.0' };
document.documentElement.setAttribute('data-osk', 'ready');
