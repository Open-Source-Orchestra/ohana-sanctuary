// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// "Run the vectors": the browser capsule implementation (capsule-web.mjs) is checked, on the visitor's own device, against the very same
// byte-exact conformance vectors (spec/vectors/capsule-v1.json + the shared secrets corpus) that the Node and Python implementations must pass.
// Nothing is sent anywhere; the vectors are static files of this site. Nothing runs until the button is pressed.
import { $, h, announce } from './util.js';

export async function initConformance() {
  const btn = $('#conf-run');
  const sum = $('#conf-sum');
  const list = $('#conf-list');
  let running = false;
  btn.addEventListener('click', async () => {
    if (running) return;
    running = true;
    btn.disabled = true;
    list.replaceChildren();
    sum.className = 'msg neutral';
    sum.textContent = 'Running… (a few of these derive a passphrase key with scrypt, which takes a moment)';
    try {
      const optional = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const [{ runConformance }, vectors, secrets, pqCapsule, pqSignature] = await Promise.all([
        import('./capsule-web-conformance.mjs'),
        fetch('data/vectors/capsule-v1.json').then((r) => r.json()),
        fetch('data/vectors/secrets.json').then((r) => r.json()),
        optional('data/vectors/capsule-0.2/kat-capsule.json'),   // ohana-capsule/0.2 — post-quantum known-answer vectors; the rows say what THIS browser's WebCrypto can judge
        optional('data/vectors/capsule-0.2/kat-signature.json'),
      ]);
      const pq = pqCapsule && pqSignature ? { capsule: pqCapsule, signature: pqSignature } : undefined;
      const t0 = performance.now();
      const rows = await runConformance({ vectors, secrets, pq, log: (row) => { if (row && row.name) list.append(h('li', {}, h('span', { class: row.ok ? 'ok' : 'bad', text: row.ok ? '✓' : '✗' }), ' ', row.name)); } });
      if (!list.children.length) for (const row of rows) list.append(h('li', {}, h('span', { class: row.ok ? 'ok' : 'bad', text: row.ok ? '✓' : '✗' }), ' ', row.name));
      const bad = rows.filter((r) => !r.ok);
      sum.className = `msg ${bad.length ? 'bad' : 'ok'}`;
      sum.textContent = `${rows.length - bad.length} of ${rows.length} checks pass${bad.length ? ` — ${bad.length} FAILED` : ''} · ${Math.round(performance.now() - t0)} ms · run in this page, nothing sent`;
      announce(sum.textContent);
      window.__osk = Object.assign(window.__osk || {}, { conformance: { total: rows.length, failed: bad.map((r) => r.name), ok: bad.length === 0 } });
    } catch (e) {
      sum.className = 'msg bad';
      sum.textContent = 'The conformance run could not start (' + String(e && e.name || 'error') + '). Nothing was sent anywhere.';
      console.error('[conformance]', e);
    } finally {
      running = false;
      btn.disabled = false;
    }
  });
}
