// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// 🔺 Memory in thirds — the page over site/js/thirds.mjs: the provider chips (registry + status read from data/), the three shelves whose verdict is computed by the
// REAL verdictOf (vendor/reserve/adapters/thirds-verdict.mjs, a byte-for-byte copy of the adapter's own module), the spec's vectors replayed by that same function,
// and the honest line with every number read from data/status.json. Loads when the section comes near; nothing is sent anywhere.
import { $, h, announce } from './util.js';
import { verdictOf } from '../vendor/reserve/adapters/thirds-verdict.mjs';
import { THIRDS, COPY_STATES, nextState, providersView, renderProviders, cloudStatusOf, thirdsStatusOf, pillClass, demoVerdict, renderDemo, replayVectors, renderReplay, testsLine } from './thirds.mjs';

export async function initThirds() {
  const root = $('#thirds-demo');
  const prov = $('#thirds-providers');
  const rep = $('#thirds-replay');
  const honest = $('#thirds-honest');
  const statusPill = $('#thirds-status');
  const [vectors, providers, status] = await Promise.all([
    fetch('data/vectors/thirds-v1.json').then((r) => r.json()),
    fetch('data/providers.json').then((r) => r.text()),
    fetch('data/status.json').then((r) => r.json()).catch(() => null),
  ]);

  // the Layer B pill + the provider chips: statuses READ from the status file
  const ts = thirdsStatusOf(status);
  if (statusPill) { statusPill.className = `pill ${pillClass(ts.cls)}`; statusPill.textContent = ts.label; statusPill.title = ts.text.slice(0, 300); }
  prov.replaceChildren(...renderProviders(providersView(providers), { h, status: cloudStatusOf(status) }));

  // the shelves
  const H = vectors.hashes;
  const state = { home: 'A', swarm: 'A', filecoin: 'A' };
  let anchor = false;
  const current = () => demoVerdict({ state, anchor }, H, verdictOf);
  const draw = (focus) => {
    const v = current();
    root.replaceChildren(...renderDemo({ state, anchor, verdict: v }, {
      h,
      onTile: (id) => { state[id] = nextState(state[id]); draw(id); },
      onAnchor: (on) => { anchor = on; draw('anchor'); },
    }));
    if (focus) { const el = focus === 'anchor' ? root.querySelector('[data-anchor]') : root.querySelector(`[data-third="${focus}"]`); if (el) el.focus(); announce(`${v.verdict} — ${(root.querySelector('.vs') || {}).textContent || ''}`); }
  };
  draw();

  // the vectors, replayed here
  const r = replayVectors(vectors, verdictOf);
  rep.replaceChildren(...renderReplay(r, { h }));

  // the honest line
  honest.replaceChildren(...testsLine(status, { h }));

  const api = {
    replay: { total: r.total, pass: r.pass, failed: r.rows.filter((x) => !x.ok).map((x) => x.id) },
    verdict: () => current().verdict,
    state: () => ({ ...state, anchor }),
    set(id, s) { if (THIRDS.some((t) => t.id === id) && COPY_STATES.includes(s)) { state[id] = s; draw(); } return current().verdict; },
    anchor(on) { anchor = !!on; draw(); return current().verdict; },
  };
  window.__osk = Object.assign(window.__osk || {}, { thirds: api });
  return api;
}
