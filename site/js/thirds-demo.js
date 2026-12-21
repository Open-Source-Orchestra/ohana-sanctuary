// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// 🔺 Memory in thirds v0.2 — the page over site/js/thirds.mjs: the provider chips (registry + status read from data/), the three sides of the triangle whose verdict is
// computed by the REAL verdictOf (vendor/reserve/adapters/thirds-verdict.mjs, a byte-for-byte copy of the adapter's own module), one mirror tile judged by the REAL
// mirrorPlan (vendor/reserve/adapters/thirds-roles.mjs) and never counted, the spec's vectors (0.1 verdict + 0.2 roles) replayed by those same functions, the
// triangle's rent computed from data/costs.json, the browser's own post-quantum answer (capsule-web's pqSupport), and the honest line with every number read from
// data/status.json. Loads when the section comes near; nothing is sent anywhere.
import { $, h, announce } from './util.js';
import { verdictOf } from '../vendor/reserve/adapters/thirds-verdict.mjs';
import { mirrorPlan, writeState, declaredVerdict } from '../vendor/reserve/adapters/thirds-roles.mjs';
import { SIDES, MIRROR, COPY_STATES, nextState, providersView, renderProviders, cloudStatusOf, thirdsStatusOf, triangleStatusOf, pqStatusOf, pillClass, demoVerdict, mirrorNote, renderDemo, replayAll, renderReplay, costView, renderCost, testsLine } from './thirds.mjs';

export async function initThirds() {
  const root = $('#thirds-demo');
  const prov = $('#thirds-providers');
  const rep = $('#thirds-replay');
  const honest = $('#thirds-honest');
  const cost = $('#thirds-cost');
  const statusPill = $('#thirds-status');
  const layerAPill = $('#thirds-a-status');
  const pqPill = $('#pq-status');
  const pqHere = $('#pq-here');
  const [vectors, roles, providers, costs, status] = await Promise.all([
    fetch('data/vectors/thirds-v1.json').then((r) => r.json()),
    fetch('data/vectors/thirds-v2.json').then((r) => r.json()),
    fetch('data/providers.json').then((r) => r.text()),
    fetch('data/costs.json').then((r) => r.text()),
    fetch('data/status.json').then((r) => r.json()).catch(() => null),
  ]);

  // the pills + the provider chips: statuses READ from the status file
  const pill = (el, st) => { if (el) { el.className = `pill ${pillClass(st.cls)}`; el.textContent = st.label; el.title = st.text.slice(0, 300); } };
  const ts = triangleStatusOf(status);
  pill(statusPill, ts.label === 'no status line yet' ? thirdsStatusOf(status) : ts);
  pill(layerAPill, ts);      // the 3-of-3 forget (Layer A's one built door) came with thirds v0.2
  pill(pqPill, pqStatusOf(status));
  prov.replaceChildren(...renderProviders(providersView(providers), { h, statuses: { cloud: cloudStatusOf(status), triangle: ts } }));

  // the shelves: three sides vote, the mirror never
  const H = vectors.hashes;
  const state = { swarm: 'A', filecoin: 'A', storj: 'A' };
  let mirror = 'A';
  let anchor = false;
  const current = () => demoVerdict({ state, anchor }, H, verdictOf);
  const draw = (focus) => {
    const v = current();
    const note = mirrorNote({ mirror, verdict: v }, H, mirrorPlan);
    root.replaceChildren(...renderDemo({ state, mirror, anchor, verdict: v, note }, {
      h,
      onTile: (id) => { state[id] = nextState(state[id]); draw(id); },
      onMirror: () => { mirror = nextState(mirror); draw('mirror'); },
      onAnchor: (on) => { anchor = on; draw('anchor'); },
    }));
    if (focus) {
      const el = focus === 'anchor' ? root.querySelector('[data-anchor]') : focus === 'mirror' ? root.querySelector('[data-mirror]') : root.querySelector(`[data-third="${focus}"]`);
      if (el) el.focus();
      announce(focus === 'mirror' ? `${v.verdict} — unchanged; the mirror ${note.words}` : `${v.verdict} — ${(root.querySelector('.vs') || {}).textContent || ''}`);
    }
  };
  draw();

  // the vectors (0.1 verdict + 0.2 roles), replayed here by the same functions
  const r = replayAll({ vectors, roles }, { verdictOf, mirrorPlan, writeState, declaredVerdict });
  rep.replaceChildren(...renderReplay(r, { h }));

  // the rent of the triangle, computed from the reading
  if (cost) cost.replaceChildren(...renderCost(costView(costs), { h }));

  // the honest line
  honest.replaceChildren(...testsLine(status, { h }));

  // this browser's own post-quantum answer, by the capsule-web twin (never typed): loaded lazily, said plainly either way
  let pq = null;
  if (pqHere) {
    try {
      const cw = await import('./capsule-web.mjs');
      pq = await cw.pqSupport();
      pqHere.textContent = pq.ok
        ? 'This browser’s WebCrypto has ML-KEM-768 and ML-DSA-65: a 0.2 capsule can be judged and opened here (probed just now with a throwaway key).'
        : `This browser’s WebCrypto lacks ${[!pq.mlkem768 && 'ML-KEM-768', !pq.mldsa65 && 'ML-DSA-65'].filter(Boolean).join(' and ')}: here the twin refuses a 0.2 capsule with pq-unsupported rather than passing it on its classical half (probed just now).`;
      pqHere.setAttribute('data-pq', pq.ok ? 'ok' : 'unsupported');
    } catch (e) { pqHere.textContent = 'The browser twin could not be loaded here, so this page makes no claim about this browser.'; pqHere.setAttribute('data-pq', 'unknown'); }
  }

  const api = {
    replay: { total: r.total, pass: r.pass, v1: { total: r.v1.total, pass: r.v1.pass }, v2: { total: r.v2.total, pass: r.v2.pass }, failed: r.rows.filter((x) => !x.ok).map((x) => x.id) },
    verdict: () => current().verdict,
    state: () => ({ ...state, mirror, anchor }),
    set(id, s) { if (SIDES.some((t) => t.id === id) && COPY_STATES.includes(s)) { state[id] = s; draw(); } return current().verdict; },
    mirror(s) { if (COPY_STATES.includes(s)) { mirror = s; draw(); } return current().verdict; },
    mirrorNote: () => (root.querySelector('[data-mirror]') || {}).getAttribute?.('data-note') || null,
    anchor(on) { anchor = !!on; draw(); return current().verdict; },
    pq: () => pq,
    cost: () => (cost && cost.querySelector('[data-testid="cost-line"]') ? cost.querySelector('[data-testid="cost-line"]').textContent : null),
  };
  window.__osk = Object.assign(window.__osk || {}, { thirds: api });
  return api;
}
