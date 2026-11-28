// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// `ohana dev`, seen through a real browser: the REAL frame (the vendored release) on the preview, the chat and totem pointed at the local hub by an
// overlay that lives in the response only, a visitor talking to a resting agent through the real chat drawer — hold-note as a NOTE, one answer,
// "I am a machine" — and a clean Ctrl-C. One browser at a time per container (`flock /tmp/ohana-pw.lock`); loopback only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { PKG, tmp, cli, dirHash, ALEX, runLocked } from './helpers.mjs';
import { FRAMES_VERSION } from '../src/kit/frames-data.mjs';
import { loadPlaywright } from '../src/audit/frame-audit.mjs';

const here = (p) => new URL('../../' + p, import.meta.url).pathname;
let chromiumOk = false;
try { const { chromium } = await loadPlaywright(); chromiumOk = existsSync(chromium.executablePath()); } catch (e) { chromiumOk = false; }
const SKIP = !chromiumOk ? 'Playwright Chromium is not available in this container' : !(existsSync(here('bell/src/index.mjs')) && existsSync(here('reserve/src/index.mjs'))) ? 'packages/bell and packages/reserve are needed' : false;

test('browser: ohana dev — the real frame wears the dev overlay (chat + totem → the local hub), passes the stay-in-place audit on desktop and phone, and a visitor talks to a resting agent through the real chat drawer', { skip: SKIP, timeout: (Number(process.env.OHANA_PW_WAIT || 1200) + 300) * 1000 }, async (t) => {
  const dir = tmp(t, 'door-kit-devbrowser-');
  const a = await cli(['init', dir, '--starter', ...ALEX, '--agent', 'aria', '--agent-name', 'Aria', '--frames', 'vendored', '--full']);
  assert.equal(a.code, 0, a.err);
  assert.equal((await cli(['agent', 'new', 'pip', '--name', 'Pip', '--emoji', '🐦', '-C', dir])).code, 0);
  // a room page too: it carries the Content-Security-Policy the Door Kit wrote (I-11), and the preview must let its chat reach the LOCAL hub without writing a loopback address anywhere
  // opt-in (OHANA_DEV_ROOMS=1): it adds a third page and the pit's install steps to a run that is queued behind the browser lock for a long time on a busy machine
  const havePit = process.env.OHANA_DEV_ROOMS === '1' && existsSync(here('pit-kit/src/project.mjs'));
  if (havePit) for (const args of [['pit', 'init', '--contact', 'consent@alex.example.org'], ['theater', 'init', '--sample']]) { const r0 = await cli([...args, '-C', dir]); assert.equal(r0.code, 0, args.join(' ') + ': ' + r0.err + r0.out); }
  const before = dirHash(dir);
  const tmpBase = tmp(t, 'door-kit-devtmp-');
  const r = runLocked(join(PKG, 'test/browser/dev.mjs'), [dir, tmpBase], { env: { ...process.env, OHANA_DEV_ROOMS: havePit ? '1' : '0' } });
  assert.equal(r.status, 0, r.stderr.slice(-2000));
  const out = JSON.parse(r.stdout);
  assert.equal(out.error, undefined, out.error + ' ' + (out.stderrTail || ''));
  assert.match(out.door, /^http:\/\/127\.0\.0\.1:184[1]\d\/$/);
  assert.match(out.hub, /^http:\/\/127\.0\.0\.1:184[0]\d$/);

  // the real frame, with the overlay's pieces, on every page in both views
  assert.equal(out.audit.views.length, havePit ? 6 : 4, (havePit ? '3' : '2') + ' pages × 2 views');
  for (const v of out.audit.views) {
    const where = v.page + ' ' + v.view;
    assert.equal(v.ready, true, where + ': the frame is ready');
    assert.equal(v.ver, FRAMES_VERSION, where + ': the vendored frames version');
    assert.ok(v.extra.kinds.includes('chat') && v.extra.kinds.includes('totem'), where + ': chat and totem present: ' + v.extra.kinds);
    assert.equal(v.extra.chatHub, out.hub, where + ': the chat talks to the LOCAL hub');
    assert.equal(v.extra.totemHub, out.hub);
    assert.equal(v.extra.overlay, true);
    assert.deepEqual(v.csp, [], where + ': no Content-Security-Policy violation (on the room page the preview let the chat reach the local hub: the policy the kit wrote lists the real hub, never a loopback address)');
    assert.deepEqual(v.cspConsole, [], where);
  }
  if (havePit) assert.ok(out.audit.views.some((v) => v.page === 'theater/index.html' && v.ready), 'the room page was part of the audit');
  assert.deepEqual(out.audit.flagged, [], 'no covered text, no overlap, nothing moved — with the chat and totem on the page');
  assert.ok(out.audit.requests.every((x) => /^lang\.opensourceorchestra\.org\//.test(x)), 'the only remote request is the stubbed ʻŌlelo bridge: ' + out.audit.requests);

  // a visitor in the real chat drawer
  assert.deepEqual(out.chat.errors, [], 'no page error');
  assert.deepEqual(out.chat.leaks, [], 'nothing left this machine');
  assert.equal(out.chat.visitorBubbles, 1, 'the visitor\'s line is shown once');
  assert.equal(out.chat.holdNoteAsNote, true, 'the hold-note ("waking") is drawn as a NOTE');
  assert.equal(out.chat.holdNoteAsAnswer, 0, 'and never as an agent bubble');
  assert.equal(out.chat.answered, true, 'the restored agent answered');
  assert.equal(out.chat.answerBubbles, 1, 'exactly once, with no refresh');
  assert.equal(out.chat.greetingBubbles, 1, 'and the greeting (which says it is a machine) is the only other agent bubble');

  // a clean Ctrl-C, and nothing written anywhere
  assert.equal(out.exit.code, 0, JSON.stringify(out.exit) + out.stderrTail);
  assert.deepEqual(out.tmpLeft, [], 'the throwaway Reserve is gone');
  assert.equal(dirHash(dir), before, 'the project was not touched');
});
