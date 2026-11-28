// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L9 — NO COVERED TEXT · STAY IN PLACE · one ✕ (Frames SPEC §11 · 22–23 Nov: "always centered, grounded, and balanced — as if we are going to the temple"). Test id: laws/no-covered-text.
// Every piece we add to a door folds in place, never moves, and never sits on the page's words or controls; the audit passes on desktop (1440) AND phone (390 px).
// Browser, under the container-wide lock (skipped, declared, with OHANA_NO_BROWSER=1):
//   · the frames' OWN stay-in-place audit (door-kit's `auditPages`: no covered text, no overlap, nothing moved between top / scrolled / back, no rail on the wrong side) over EVERY page of a really generated door —
//     the front pages, the gift page, the theater, the radio — with the chat and the totem on the page, in both views
//   · a MUTATION TWIN: the same probe on a page where the frame's pill is forced onto the words reports it
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, PW_LOCK, tmp, freePort, browserSkipReason } from '../lib/env.mjs';
import { run } from '../lib/proc.mjs';
import { buildDoor } from '../lib/door.mjs';
import { makeRooms } from '../lib/rooms.mjs';

const SKIP = browserSkipReason();
const PAGES = ['index.html', 'about.html', 'contact.html', 'gift/index.html', 'theater/index.html', 'radio/index.html'];

/** I-20: the credit chip of the frame (the licence's attribution mark: it may not be removed) over a line of the theater page in the phone view. Owner: frames v0.2 / the theater template (room for the chip at the foot of the page). */
const isI20 = (v, h) => v.page === 'theater/index.html' && v.view === 'phone' && /^credit#/.test(String(h.item));

describe('laws/no-covered-text (L9)', () => {
  const S = {};
  before(() => { S.base = tmp(null, 'ohana-l9-'); });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });

  it('L9 · every page of a generated door — front pages, gift, theater, radio — passes the frames\' stay-in-place audit on desktop and phone, with the chat and the totem on the page', { skip: SKIP, timeout: 1800000 }, async () => {
    const d = await buildDoor(S.base);
    await makeRooms(d.root, d.owner, join(S.base, 'rooms'));
    const hubPort = await freePort(18400, 18409);                       // a hub that is NOT listening: the chat and the totem are on the page, nothing is called
    const spec = join(S.base, 'spec.json');
    writeFileSync(spec, JSON.stringify({ mode: 'audit', root: d.root, pages: PAGES, hub: 'http://127.0.0.1:' + hubPort }));
    const r = await run('flock', ['-w', '1500', PW_LOCK, process.execPath, join(REPO, 'tests', 'laws', 'browser', 'pages.mjs'), spec], { timeoutMs: 1700000 });
    assert.equal(r.code, 0, 'browser run: ' + r.err.slice(-500) + r.out.slice(-300));
    const res = JSON.parse(r.out.trim().split('\n').pop());
    assert.deepEqual(res.errors, [], 'no script error in the harness: ' + res.errors.join(' | '));
    assert.equal(res.results.length, PAGES.length * 2, 'every page in both views: ' + res.results.length);
    const vend = JSON.parse(readFileSync(join(REPO, 'packages', 'door-kit', 'vendor', 'frames', 'VENDORED.json'), 'utf8')).version;
    for (const v of res.results) {
      const where = `${v.page} (${v.view})`;
      assert.equal(v.error, undefined, where + ': ' + v.error);
      assert.equal(v.ready, true, where + ': the real frame mounted');
      assert.equal(v.ver, vend, where + ': the vendored frames version');
      assert.ok(v.kinds && v.kinds.includes('chat') && v.kinds.includes('totem'), where + ': the chat and the totem are on the page: ' + (v.kinds || []));
      // the ONE open finding (INTEGRATION-ISSUES I-20, the second test below): the frame's credit chip over a line of the theater page on a phone — judged strictly by that test, set aside only here
      const textHits = v.textHits.filter((h) => !isI20(v, h));
      assert.deepEqual([v.moved, textHits, v.ctrlHits, v.selfHits, v.sideLeaks], [[], [], [], [], []], where + ': nothing moved, nothing covers words or controls, nothing overlaps, no rail on the wrong side');
    }
    S.results = res.results;
    // the audit's own verdict: nothing flagged — except the page and view whose ONLY finding is I-20 (judged strictly by the todo test below)
    const onlyI20 = (f) => { const v = res.results.find((x) => x.page === f.page && x.view === f.view); return Boolean(v) && v.textHits.length > 0 && v.textHits.every((h) => isI20(v, h)) && [v.moved, v.ctrlHits, v.selfHits, v.sideLeaks].every((a) => a.length === 0); };
    assert.deepEqual(res.audit.flagged.filter((f) => !onlyI20(f)), [], 'the audit flagged nothing');
    assert.ok(res.results.some((v) => v.page === 'index.html' && v.kinds.includes('theater') && v.kinds.includes('radio')), 'the front page offers the theater and the radio (the kit\'s own pieces are in the audit)');
    // the mutation twin: the same probe sees a piece that was forced onto the words
    const m = res.mutation;
    assert.deepEqual([m.control.text, m.control.ctrl, m.control.moved, m.control.self], [0, 0, 0, 0], 'the control page is clean');
    assert.ok(m.mutant.text + m.mutant.ctrl + m.mutant.moved + m.mutant.self > 0, 'a frame piece forced onto the words IS flagged by the very same probe: ' + JSON.stringify(m.mutant));
  });

  it('L9 · I-20 — no piece of the frame, the credit chip included, covers a word on any page in either view', { skip: SKIP, todo: 'INTEGRATION-ISSUES I-20 (open): on a phone the frame\'s credit chip (the licence\'s attribution mark, which may not be removed or folded) sits over a line of the theater page; the theater template needs room for it at the foot of the page, or frames v0.2 must reserve it' }, () => {
    assert.ok(S.results, 'the browser pass above ran');
    const hits = S.results.flatMap((v) => v.textHits.map((h) => `${v.page} (${v.view}): ${h.item} covers "${h.under && h.under.text}"`));
    assert.deepEqual(hits, [], 'a piece of the frame covers words');
  });

  it('L9 · the laws of the frames are in the kit\'s own contract: every generated dataset slot is a full list (a base cannot add a piece later), the kit adds no piece that moves, and no page is given a floating element of ours outside the frame', async () => {
    const d = await buildDoor(S.base, { name: 'static-door' });
    await makeRooms(d.root, d.owner, join(S.base, 'rooms2'));
    const ds = JSON.parse(readFileSync(join(d.web, 'frames', 'doors', 'aria-door.example.org.json'), 'utf8'));
    for (const [slot, v] of Object.entries(ds.slots)) assert.ok(Array.isArray(v), `slot ${slot} is a FULL list, not a patch`);
    const kinds = Object.values(ds.slots).flat().map((i) => i.kind);
    for (const k of kinds) assert.ok(['globe', 'tour', 'theater', 'radio', 'door', 'thanks', 'chat', 'totem', 'signature', 'pit', 'gift'].includes(k), 'a known frames piece: ' + k);
    // the kit's pages carry no fixed/sticky positioning of their own over the words (the frame is the only floating thing)
    for (const f of ['index.html', 'about.html', 'contact.html', 'style.css', 'gift/index.html']) {
      const text = readFileSync(join(d.web, f), 'utf8');
      assert.ok(!/position\s*:\s*(?:fixed|sticky)/i.test(text), f + ' has no fixed or sticky element of its own');
    }
  });
});
