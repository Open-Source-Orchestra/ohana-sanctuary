// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// INTEGRATION ISSUE I-11, the browser half: the REAL vendored frame on the room pages of a generated door, under the policy the Door Kit wrote, raises ZERO `securitypolicyviolation` events
// on a 1440 px desktop and a 390 px phone — in vendored mode, in CDN mode (the frames host and the language bridge stubbed), and with `--csp` on every page. Two mutations prove the harness
// can see what the issue reported: the stand-alone policy pit-kit ships (the frame's styles are blocked) and a policy without 'unsafe-inline' for styles. One browser at a time per
// container (`flock /tmp/ohana-pw.lock`); everything on 127.0.0.1, every other host a stub or refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, readFileSync, cpSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { PKG, REPO, tmp, cli, ALEX, runLocked } from './helpers.mjs';
import { loadPlaywright } from '../src/audit/frame-audit.mjs';
import { readMarkerBlock } from '../src/kit/html.mjs';
import { classifyCspBlock } from '../src/kit/csp.mjs';

let chromiumOk = false;
try { const { chromium } = await loadPlaywright(); chromiumOk = existsSync(chromium.executablePath()); } catch (e) { chromiumOk = false; }
const havePit = existsSync(join(REPO, 'packages', 'pit-kit', 'src', 'project.mjs'));
const SKIP = !chromiumOk ? 'Playwright Chromium is not available in this container' : !havePit ? 'packages/pit-kit is not built here' : false;

async function door(t, label, initArgs) {
  const dir = tmp(t, 'door-kit-csp-' + label + '-');
  const a = await cli(['init', dir, '--starter', ...ALEX, ...initArgs]);
  assert.equal(a.code, 0, a.err);
  for (const args of [['pit', 'init', '--contact', 'consent@alex.example.org'], ['theater', 'init', '--sample'], ['radio', 'init', '--sample']]) {
    const r = await cli([...args, '-C', dir]);
    assert.equal(r.code, 0, args.join(' ') + ': ' + r.err + r.out);
  }
  return dir;
}
const swapBlock = (file, inner) => { const h = readFileSync(file, 'utf8'); writeFileSync(file, h.replace(readMarkerBlock(h, 'csp'), inner)); };

test('browser: the room pages of a generated door run the real frame under the policy the Door Kit wrote — zero securitypolicyviolation events on desktop and phone; the stand-alone policy and a policy without style allowance DO raise them', { skip: SKIP, timeout: (Number(process.env.OHANA_PW_WAIT || 1200) + 300) * 1000 }, async (t) => {
  const vendored = await door(t, 'vendored', []);
  const cdn = await door(t, 'cdn', ['--frames', 'cdn']);
  const all = await door(t, 'all', ['--csp']);
  // the two mutations: copies of the vendored door
  const standalone = tmp(t, 'door-kit-csp-standalone-'); cpSync(vendored, standalone, { recursive: true });
  const noStyle = tmp(t, 'door-kit-csp-nostyle-'); cpSync(vendored, noStyle, { recursive: true });
  const tpl = (n) => readFileSync(join(REPO, 'templates', n, 'index.html'), 'utf8');
  for (const n of ['theater', 'radio']) {
    swapBlock(join(standalone, n, 'index.html'), readMarkerBlock(tpl(n), 'csp'));
    const f = join(noStyle, n, 'index.html'); const h = readFileSync(f, 'utf8');
    writeFileSync(f, h.replace(/style-src &#39;self&#39; &#39;unsafe-inline&#39;/, 'style-src &#39;self&#39;'));
  }
  const specFile = join(tmp(t, 'door-kit-csp-spec-'), 'spec.json');
  writeFileSync(specFile, JSON.stringify({ sites: [
    { name: 'vendored', root: vendored, pages: ['index.html', 'theater/index.html', 'radio/index.html'] },
    { name: 'cdn', root: cdn, pages: ['theater/index.html', 'radio/index.html'], cdn: true },
    { name: 'all', root: all, pages: ['index.html', 'about.html', 'theater/index.html', 'radio/index.html'] },
    { name: 'standalone', root: standalone, pages: ['theater/index.html', 'radio/index.html'] },
    { name: 'nostyle', root: noStyle, pages: ['theater/index.html', 'radio/index.html'] },
  ] }));
  const r = runLocked(join(PKG, 'test/browser/csp.mjs'), [specFile]);
  assert.equal(r.status, 0, r.stderr.slice(-2000));
  const out = JSON.parse(r.stdout);

  // 1 · the policy the kit wrote: nothing is blocked, the frame is up, the walk opens and closes
  for (const [name, pages] of [['vendored', 6], ['cdn', 4], ['all', 8]]) {
    const res = out[name].results;
    assert.equal(res.length, pages, name + ': pages × 2 views');
    for (const x of res) {
      const where = name + ' ' + x.page + ' ' + x.view;
      assert.equal(x.error, undefined, where + ' ' + x.error);
      assert.equal(x.ready, true, where + ': the frame is ready');
      assert.deepEqual(x.csp, [], where + ': ZERO securitypolicyviolation events');
      assert.deepEqual(x.cspConsole, [], where + ': and the console says nothing about a policy');
      assert.deepEqual(x.errors, [], where + ': no page errors');
      assert.equal(x.extra.after, 0, where + ': still none after the walk was opened and closed');
      const room = /^(?:theater|radio)\//.test(x.page);
      if (room || name === 'all') { assert.ok(x.extra.policy && !/unsafe-eval|\*/.test(x.extra.policy), where + ': a policy is on the page'); assert.match(x.extra.policy, /script-src 'self'/); }
      else assert.equal(x.extra.policy, null, where + ': the owner\'s ordinary pages carry none by default');
    }
  }
  assert.ok(out.vendored.results.every((x) => !x.extra.kinds.includes('globe') && x.extra.kinds.length >= 3), 'a vendored door loads no language bridge and still draws its pieces');
  assert.ok(out.cdn.requests.some((q) => q.startsWith('frames.opensourceorchestra.org/frames.js')), 'the CDN door really loaded the frame from the CDN host (under script-src)');
  assert.ok(out.vendored.requests.length === 0, 'a vendored door made no third-party request at all: ' + out.vendored.requests.join(' '));

  // 2 · the policy is the one the doctor and the generator agree on, written between the markers pit-kit left alone
  for (const [root, name] of [[vendored, 'vendored'], [cdn, 'cdn']]) for (const n of ['theater', 'radio']) assert.equal(classifyCspBlock(readMarkerBlock(readFileSync(join(root, n, 'index.html'), 'utf8'), 'csp')).kind, 'ours', name + ' ' + n);

  // 3 · the mutations: the same harness sees the problem the integration issue reported
  for (const name of ['standalone', 'nostyle']) {
    const res = out[name].results;
    assert.equal(res.length, 4, name);
    for (const x of res) {
      assert.ok(x.csp.length >= 1, name + ' ' + x.page + ' ' + x.view + ': the browser reports a violation (the check can fail)');
      assert.ok(x.csp.some((v) => v.directive === 'style-src-elem' || v.directive === 'style-src' || v.directive === 'style-src-attr'), name + ': it is the frame\'s styles that are blocked — ' + JSON.stringify(x.csp.slice(0, 2)));
    }
  }
});
