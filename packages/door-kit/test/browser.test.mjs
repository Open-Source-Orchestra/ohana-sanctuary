// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// THE BROWSER TEST. The generated starter site, with the vendored frame, renders the REAL frame (the frames release pinned in vendor/frames/VENDORED.json) in headless Chromium —
// desktop 1440 and phone 390 px, three probes each (the frames STAY-IN-PLACE audit, copied verbatim): no covered text, no overlap, nothing
// moved, no rail on the wrong side, ONE ✕ that hides everything. The CDN variant proves the absolute-URL `extends` works with the real
// frames.js and CORS-mode fetch. And the HTML patcher is checked against a real HTML parser. Everything on 127.0.0.1 (ports 18410–18419),
// one browser at a time per container (`flock /tmp/ohana-pw.lock`); every other host is a stub or refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { PKG, tmp, cli, ALEX, runLocked } from './helpers.mjs';
import { patchHtml, frameTag } from '../src/kit/html.mjs';
import { FRAMES_VERSION } from '../src/kit/frames-data.mjs';
import { loadPlaywright } from '../src/audit/frame-audit.mjs';

let chromiumOk = false;
try { const { chromium } = await loadPlaywright(); chromiumOk = existsSync(chromium.executablePath()); } catch (e) { chromiumOk = false; }
const SKIP = chromiumOk ? false : 'Playwright Chromium is not available in this container';

const AWKWARD = {
  twoInScriptString: '<!doctype html><html><body>\n<script>var a = "</body>"; var b = \'</body>\';</script>\n<p>x</p>\n</body></html>',
  comment: '<!doctype html><html><body><!-- </body> not the end --><p>hi</p>\n</body></html>\n',
  template: '<!doctype html><html><body><template id=t><p>t</p></body></template><p>real</p>\n</body></html>\n',
  textarea: '<!doctype html><html><body><textarea>\n</body>\n</textarea><p>x</p>\n</body></html>\n',
  title: '<!doctype html><html><head><title>about </body> tags</title></head><body><p>x</p>\n</body></html>\n',
  upper: '<!DOCTYPE html><HTML><HEAD><TITLE>x</TITLE></HEAD><BODY><SCRIPT>var x=1;</SCRIPT><P>hi</P></BODY></HTML>\n',
  bom: '﻿<!doctype html><html><body><p>hi</p></body></html>\n',
  crlf: '<!doctype html>\r\n<html>\r\n<body>\r\n<p>hi</p>\r\n</body>\r\n</html>\r\n',
  inline: '<!doctype html><html><body><p>minified</p></body></html>',
  noBodyEnd: '<!doctype html><html><head><title>x</title></head><body><p>hi</p>',
  conditional: '<!doctype html><html><body><!--[if IE]><p>old</p></body><![endif]--><p>x</p>\n</body></html>\n',
};

test('browser: the generated site (vendored frame) renders the real frame, passes the stay-in-place audit on desktop and phone; the absolute-URL extends works from the CDN; the patcher agrees with a real HTML parser', { skip: SKIP, timeout: (Number(process.env.OHANA_PW_WAIT || 1200) + 300) * 1000 }, async (t) => {
  const vend = tmp(t, 'door-kit-browser-vendored-');
  const cdn = tmp(t, 'door-kit-browser-cdn-');
  const a = await cli(['init', vend, '--starter', ...ALEX, '--frames', 'vendored', '--full']);
  assert.equal(a.code, 0, a.err);
  const b = await cli(['init', cdn, '--starter', ...ALEX, '--frames', 'cdn']);
  assert.equal(b.code, 0, b.err);
  const awkward = Object.entries(AWKWARD).map(([name, html]) => ({ name, html: patchHtml(html, { block: frameTag({ src: 'https://frames.opensourceorchestra.org/frames.js', dataset: '/frames/doors/x.json' }) }) }));
  const specFile = join(tmp(t, 'door-kit-browser-spec-'), 'spec.json');
  writeFileSync(specFile, JSON.stringify({ sites: [{ name: 'vendored', root: vend, pages: ['index.html', 'about.html', 'contact.html'] }, { name: 'cdn', root: cdn, pages: ['index.html'], cdn: true, settleMs: 2500 }], awkward }));
  // one browser at a time across the whole container
  const r = runLocked(join(PKG, 'test/browser/run.mjs'), [specFile]);
  assert.equal(r.status, 0, r.stderr.slice(-2000));
  const out = JSON.parse(r.stdout);

  // 1 · the vendored site: the real frame, wearing OUR dataset, on every page, in both views
  const v = out.vendored;
  assert.equal(v.results.length, 6, '3 pages × 2 views');
  for (const x of v.results) {
    const where = x.page + ' ' + x.view;
    assert.equal(x.error, undefined, where + ' ' + x.error);
    assert.equal(x.ready, true, where + ': the frame is ready');
    assert.equal(x.ver, FRAMES_VERSION, where + ': the vendored frames version');
    assert.equal(x.extra.name, 'Alex Door', where + ': the door\'s own name');
    assert.equal(x.extra.id, 'alex-example-org');
    assert.equal(x.extra.accent, '#e8c476');
    assert.deepEqual(x.errors, [], where + ': no page errors');
    assert.deepEqual(x.moved, [], where + ' MOVED');
    assert.deepEqual(x.textHits, [], where + ' covers text');
    assert.deepEqual(x.ctrlHits, [], where + ' sits on a control');
    assert.deepEqual(x.selfHits, [], where + ' pieces overlap');
    assert.deepEqual(x.sideLeaks, [], where + ' rail on the wrong side');
    assert.equal(x.flag, false, where);
    assert.equal(x.extra.creditX, 1, where + ': exactly ONE ✕ that hides all');
    assert.equal(x.extra.giftTrue, 0, where + ': the merged frame has no gift:true door (law L21)');
    assert.equal(x.extra.hasCeremony, false, where + ': no ceremony in anybody\'s voice');
    assert.deepEqual(x.extra.credit.add, ['Owner'.length ? 'Alex' : ''], where + ': the owner\'s name sits next to the credit');
    assert.ok(x.extra.kinds.some((k) => k.startsWith('tour#')) && x.extra.kinds.some((k) => k === 'door#home'), where + ': the 🌺 walk and the home door');
    // nothing connects until you act, and a vendored door makes NO third-party request at all: the language globe (a script from another site) is not one of its default pieces
    assert.deepEqual([...new Set(x.requests)], [], where + ': ' + x.requests.join(', '));
    // one ✕ hides everything; one dot brings it back
    assert.equal(x.extra.hide.clicked, true, where);
    assert.equal(x.extra.hide.off, true, where + ': the frame is off after ✕');
    assert.equal(x.extra.hide.dots, 1, where + ': one 🎻 dot stays');
    assert.equal(x.extra.hide.shown, 0, where + ': nothing else shows');
    assert.equal(x.extra.hide.backOn, true, where + ': the dot brings the frame back');
  }
  const phone = v.results.filter((x) => x.view === 'phone');
  assert.ok(phone.every((x) => x.mode === 'mobile') && v.results.filter((x) => x.view === 'desktop').every((x) => x.mode === 'desktop'));
  assert.ok(phone.some((x) => x.folded.scrolled > 0 || x.folded.top > 0), 'on a phone, where the words run edge to edge, pieces fold in place instead of covering them');
  assert.deepEqual([...new Set(v.requests)], [], 'a vendored door asked nobody else for anything');

  // 2 · the CDN variant: frames.js from the CDN, the door dataset from the page, `extends` an ABSOLUTE CDN URL fetched cross-origin in CORS mode
  const c = out.cdn;
  assert.equal(c.results.length, 2);
  for (const x of c.results) {
    const where = 'cdn ' + x.view;
    assert.equal(x.ready, true, where + ' ' + JSON.stringify(x.frameLog));
    assert.equal(x.extra.name, 'Alex Door');
    assert.ok(x.requests.includes('frames.opensourceorchestra.org/frames.js'), where + ': the script came from the CDN');
    assert.ok(x.requests.includes('frames.opensourceorchestra.org/frames/minimal.json'), where + ': the base dataset was fetched by its absolute URL: ' + x.requests.join(', '));
    assert.ok(!x.frameLog.some((l) => /could not load the parent frame/.test(l)), where + ': the parent loaded: ' + JSON.stringify(x.frameLog));
    assert.equal(x.flag, false);
    assert.equal(x.extra.giftTrue, 0);
    assert.equal(x.extra.hasCeremony, false);
    assert.deepEqual([...new Set(x.requests)].sort(), ['frames.opensourceorchestra.org/frames.js', 'frames.opensourceorchestra.org/frames/minimal.json', 'lang.opensourceorchestra.org/lang.js']);
  }

  // 3 · the patcher against a real HTML parser: our script is in the body, once, outside every script string / comment / template / textarea / title
  assert.equal(out.awkward.length, Object.keys(AWKWARD).length);
  for (const x of out.awkward) {
    assert.equal(x.scripts, 1, x.name + ': exactly one frame <script> in the parsed document');
    assert.equal(x.inBody, true, x.name + ': inside <body>');
    assert.equal(x.markers, 2, x.name + ': the start and end markers are real comment nodes');
  }
  assert.ok(readFileSync(specFile, 'utf8').length > 100);
});

test('browser mutation check: when the CDN cannot serve the base dataset, the frame says so in its log — the assertions above would fail (the test can fail)', { skip: SKIP, timeout: (Number(process.env.OHANA_PW_WAIT || 1200) + 300) * 1000 }, async (t) => {
  const cdn = tmp(t, 'door-kit-browser-mut-');
  assert.equal((await cli(['init', cdn, '--starter', ...ALEX, '--frames', 'cdn'])).code, 0);
  const specFile = join(tmp(t, 'door-kit-browser-spec-'), 'spec.json');
  writeFileSync(specFile, JSON.stringify({ sites: [{ name: 'cdn', root: cdn, pages: ['index.html'], cdn: true, settleMs: 1500 }] }));
  const r = runLocked(join(PKG, 'test/browser/run.mjs'), [specFile], { env: { ...process.env, OHANA_BREAK: 'cdn-parent' } });
  assert.equal(r.status, 0, r.stderr.slice(-1500));
  const out = JSON.parse(r.stdout);
  for (const x of out.cdn.results) {
    assert.ok(x.frameLog.some((l) => /could not load the parent frame/.test(l)), 'the frame reports the missing base: ' + JSON.stringify(x.frameLog));
    assert.ok(x.requests.includes('frames.opensourceorchestra.org/frames/minimal.json'), 'it did try the absolute URL');
  }
});

test('browser: the gift page — nothing but the page loads before the tap; the tap opens the card, which verifies the owner\'s signature in the page and shows the signed recipient; Esc closes it; the frame wears the page without covering a word', { skip: SKIP, timeout: (Number(process.env.OHANA_PW_WAIT || 1200) + 300) * 1000 }, async (t) => {
  const { createSyntheticSigner } = await import('../../gift-rail/src/demo-wallet.mjs');
  const owner = createSyntheticSigner('door-kit browser test owner (synthetic)');
  const dir = tmp(t, 'door-kit-browser-gift-');
  const origin = 'http://127.0.0.1:18419';          // the card binds the signature to the page's own origin, so the demo origin is the loopback one
  assert.equal((await cli(['init', dir, '--starter', '--yes', '--name', 'Alex Door', '--origin', origin, '--owner', 'Alex', '--evm', owner.address, '--frames', 'vendored'])).code, 0);
  const at = '2026-11-28T05:00:00Z';
  const f = join(tmp(t, 'door-kit-sig-'), 'sig.txt');
  writeFileSync(f, owner.personalSign(['Fork Wallet Protocol v0.1', 'I am Alex.', 'Tips sent to me via ' + origin + ' go to my wallet:', owner.address, 'Signed: ' + at].join('\n')));
  assert.equal((await cli(['gift', 'sign', '--signed-at', at, '--signature-file', f, '-C', dir])).code, 0);
  assert.equal((await cli(['gift', 'config', '-C', dir])).code, 0);
  const specFile = join(tmp(t, 'door-kit-browser-spec-'), 'spec.json');
  writeFileSync(specFile, JSON.stringify({ sites: [{ name: 'gift', root: dir, pages: ['gift/index.html'], ports: [18419], giftCheck: true, settleMs: 2500 }] }));
  const r = runLocked(join(PKG, 'test/browser/run.mjs'), [specFile]);
  assert.equal(r.status, 0, r.stderr.slice(-2000));
  const out = JSON.parse(r.stdout).gift;
  assert.equal(out.results.length, 2);
  for (const x of out.results) {
    const where = 'gift ' + x.view;
    assert.equal(x.ready, true, where + ': the frame is on the gift page too');
    assert.equal(x.flag, false, where + ': nothing covered, nothing moved');
    assert.deepEqual(x.extra.giftBefore, [], where + ': the card\'s core, the manifest and the registry load only after the tap');
    assert.ok(x.extra.giftCard, where + ': the card opened');
    assert.match(x.extra.giftCard, /signed by its owner/, where);
    assert.ok(x.extra.giftCard.includes(owner.address), where + ': the signed recipient is shown');
    assert.equal(x.extra.giftClosed, true, where + ': Esc closes the card');
    assert.equal(x.extra.giftTrue, 0, where);
    assert.deepEqual([...new Set(x.requests)], [], where + ': ' + x.requests.join(', '));
  }
});
