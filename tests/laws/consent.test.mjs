// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L8 — Consent before people (PIT Standard V2 §2.4): the theater and the radio refuse anything that is not `published_with_consent`,
// and every public page carries a takedown link. Test id: laws/consent.
// This is the quick, browser-free guard of the law at the repository level. The proofs in a real browser (hostile hand-edited data gets
// nothing played or requested; the 📺 never covers words; nothing connects before a tap) live in packages/pit-kit/test/browser/.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildSampleSite, addChannel, addTrack, CONSENT_STATES, canPublish, loadState, walk } from '../../packages/pit-kit/src/index.mjs';
import * as theaterGuard from '../../templates/theater/js/guard.js';
import * as radioGuard from '../../templates/radio/js/guard.js';
import { mkTmp, cleanup } from '../../packages/pit-kit/test/helpers/tmp.mjs';
after(cleanup);

const YES = { confirmedBy: 'Everyone present', confirmedAt: '2026-11-27' };
const json = async (root, rel) => JSON.parse(await readFile(join(root, rel), 'utf8'));

test('L8 · a pit with one item in every state: only the published one carries a media pointer, in every file the site serves', async () => {
  const root = await mkTmp('law-consent'); await buildSampleSite(root);
  const now = '2026-11-28T01:00:00.000Z';
  await addChannel(root, undefined, { id: 'law-private', title: 'Law private zq', consent: 'private', now });
  await addChannel(root, undefined, { id: 'law-notes', title: 'Law notes', consent: 'notes_only', now });
  await addChannel(root, undefined, { id: 'law-yes', title: 'Law yes', consent: 'consent_confirmed_media_not_attached', confirmation: YES, now });
  const st = await loadState(root);
  for (const e of st.ledger.entries) {
    const published = canPublish(e);
    const ch = (await json(root, 'theater/data/channels.json')).channels.find((c) => c.id === e.id);
    const tr = (await json(root, 'radio/radio.json')).tracks.find((t) => t.id === e.id);
    const item = ch || tr; if (!item) continue;
    assert.equal(Boolean(item.media || item.src), published, `${e.id} (${e.state})`);
  }
  assert.deepEqual(CONSENT_STATES.filter((s) => s !== 'published_with_consent').map((s) => canPublish({ state: s, consent: YES })), [false, false, false, false]);
  // a private title is nowhere in a served file; a non-published item has no file in a served media folder
  for (const rel of await walk(root)) if (/\.(?:json|html|ya?ml|vtt|txt)$/.test(rel)) assert.ok(!(await readFile(join(root, rel), 'utf8')).includes('Law private zq'), rel);
  const media = (await walk(root)).filter((r) => /\/media\/|\/transcripts\//.test(r));
  for (const id of ['law-private', 'law-notes', 'law-yes', 'notes-demo', 'pending-demo', 'takedown-demo', 'held-demo']) assert.ok(!media.some((r) => r.includes(`/${id}.`)), `${id} has no file`);
});

test('L8 · every public page carries a takedown link (with JavaScript and without)', async () => {
  const root = await mkTmp('law-takedown'); await buildSampleSite(root);
  for (const page of ['theater/index.html', 'radio/index.html']) {
    const html = await readFile(join(root, page), 'utf8');
    assert.match(html, /id="takedown-link"/, `${page}: the footer link`); assert.match(html, /id="takedown-top"/, `${page}: the header link`);
    assert.match(html, /<noscript>[\s\S]*href="mailto:takedown@example\.invalid\?subject=remove"[\s\S]*<\/noscript>/, `${page}: the no-JavaScript fallback`);
    assert.match(html, /Takedown comes before questions/);
  }
});

test('L8 · the page-side guards keep a media URL only for a published item with a named yes and a date', () => {
  const base = 'http://127.0.0.1:18420/x/';
  for (const g of [theaterGuard, radioGuard]) {
    for (const state of CONSENT_STATES) for (const consent of [{}, { confirmedBy: 'A' }, YES]) {
      const expected = canPublish({ state, consent });
      assert.equal(g.consentComplete({ status: state, ...consent }), expected, `${state} ${JSON.stringify(consent)}`);
    }
  }
  const doc = { theater: 'T', halls: [{ id: 'main', title: 'Main' }], channels: CONSENT_STATES.map((s, i) => ({ id: `c-${i}`, number: i + 1, kind: 'audio', title: s, consent: { status: s, ...YES }, media: { audio: { url: 'media/a.wav', type: 'audio/wav' } } })) };
  const n = theaterGuard.normalize(doc, { base });
  assert.deepEqual(n.channels.filter((c) => c.media).map((c) => c.consent.status), ['published_with_consent'], 'only the published one keeps its URL');
  assert.equal(n.channels.some((c) => c.consent.status === 'private'), false, 'private is not even listed');
});
