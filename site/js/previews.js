// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Under each template preview: the consent state of every channel and track, read from the template's own data files (law L8 — consent is
// visible, machine-readable, and the players refuse anything that is not `published_with_consent`).
import { $, $$, h } from './util.js';

// WHY srcdoc: the dashboard host answers every page with `frame-ancestors https://app.taurusagents.com https://app.taurus.cloud`, which also forbids framing OUR OWN
// pages in OUR OWN page — an <iframe src="previews/theater/"> is refused on the live host (found by tools/smoke-hosted.mjs; the suite's server now sends the same header).
// So the template is fetched (a plain same-origin GET) and handed to the frame as its document (srcdoc), with a <base> that keeps every relative URL of the
// template pointing at its own folder. No network response is framed, so there is nothing for frame-ancestors to refuse, and nothing leaves the site.
const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
export function withBase(html, href) {
  const tag = `<base href="${escAttr(href)}">`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}${tag}`) : `${tag}${html}`;
}
async function mountFrame(iframe) {
  const url = new URL(iframe.dataset.src, document.baseURI);
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(`preview ${res.status}`);
  iframe.srcdoc = withBase(await res.text(), new URL('./', url).href);
}

const STATES = {
  published_with_consent: { text: 'published with consent', cls: 'ok' },
  consent_confirmed_media_not_attached: { text: 'yes on record · no file hosted', cls: 'gold' },
  notes_only: { text: 'notes only', cls: 'dim' },
  private: { text: 'private', cls: 'dim' },
  revoked: { text: 'revoked', cls: 'bad' },
};
const pill = (status) => { const s = STATES[status] || { text: String(status || 'unknown'), cls: 'dim' }; return h('span', { class: `pill ${s.cls}`, text: s.text, 'data-consent': status }); };

function fill(sel, rows) {
  const ul = $(sel);
  if (!ul) return;
  ul.replaceChildren(...rows.map((r) => h('li', {}, pill(r.status), ' ', r.title)));
}

export async function initPreviews() {
  const frames = $$('#previews iframe[data-src]');
  const mounted = Promise.all(frames.map((f) => mountFrame(f).catch((e) => { f.replaceWith(h('p', { class: 'note warn', role: 'alert' }, 'This preview could not load here. Open it on its own instead. Nothing was sent anywhere.')); console.error('[previews]', e); })));
  const [theater, radio] = await Promise.all([
    fetch('previews/theater/data/channels.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('previews/radio/radio.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  if (theater) fill('#consent-theater', theater.channels.map((c) => ({ title: c.title, status: c.consent && c.consent.status })));
  if (radio) fill('#consent-radio', radio.tracks.map((t) => ({ title: t.title, status: t.consent && t.consent.status })));
  if (!theater) $('#consent-theater')?.replaceChildren(h('li', { class: 'hint', text: 'The theater template is not in this build.' }));
  if (!radio) $('#consent-radio')?.replaceChildren(h('li', { class: 'hint', text: 'The radio template is not in this build.' }));
  await mounted;
}
