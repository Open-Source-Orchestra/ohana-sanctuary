// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A visitor over plain HTTP — what the chat piece does in a browser, without the browser: POST /send, GET /poll. Loopback hubs only.
import { randomBytes } from 'node:crypto';
import { sleep } from './env.mjs';

const isNote = (m) => Boolean(m.holdNote || m.sleepNote || m.throttleNote);

export function visitor(hubUrl, { session = 'it-' + randomBytes(5).toString('hex'), origin } = {}) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(hubUrl)) throw new Error('the test visitor talks to a loopback hub only');
  const lines = [];
  let after = 0;
  const headers = { 'content-type': 'application/json', ...(origin ? { origin } : {}) };
  const v = {
    session,
    lines,
    async send(text) {
      const r = await fetch(hubUrl + '/send', { method: 'POST', headers, body: JSON.stringify({ session, text }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error('hub /send answered ' + r.status + ' ' + JSON.stringify(j).slice(0, 160));
      return { seq: Number(j.seq) };
    },
    /** one long-poll round (≤ waitS seconds); new lines are appended to `lines` and returned */
    async poll(waitS = 1) {
      const r = await fetch(hubUrl + '/poll?session=' + encodeURIComponent(session) + '&after=' + after + '&wait=' + waitS, { headers: origin ? { origin } : {} });
      const j = await r.json();
      const fresh = (j.messages || []);
      for (const m of fresh) { after = Math.max(after, Number(m.seq) || 0); lines.push(m); }
      return fresh;
    },
    /** poll until `pred(lines)` holds (→ lines) or throw after `ms` */
    async until(pred, ms = 30000, what = 'the hub to show the expected lines') {
      const end = Date.now() + ms;
      for (;;) {
        if (pred(lines)) return lines;
        if (Date.now() > end) throw new Error('timed out waiting for ' + what + '; saw ' + JSON.stringify(lines.map((m) => [m.role, isNote(m) ? 'note' : 'line', String(m.text).slice(0, 60)])));
        await v.poll(1).catch(() => sleep(100));
      }
    },
    /**
     * send a line and wait for the end of the exchange: the real answer, or a TERMINAL note (the sleep-note "paused for care", the limit note) — a hold-note is not terminal.
     * → { seq, hold: [hold-notes], notes: [every note], answer: line|undefined, answers: [every real answer], final: the last line for this seq }
     */
    async ask(text, ms = 30000) {
      const { seq } = await v.send(text);
      await v.until((ls) => ls.some((m) => m.role === 'agent' && m.reply_to === seq && !m.holdNote), ms, 'the end of the exchange for "' + text.slice(0, 40) + '"');
      const mine = lines.filter((m) => m.role === 'agent' && m.reply_to === seq);
      return { seq, hold: mine.filter((m) => m.holdNote), notes: mine.filter(isNote), answer: mine.find((m) => !isNote(m)), answers: mine.filter((m) => !isNote(m)), final: mine[mine.length - 1] };
    },
  };
  return v;
}

export const hubBeacon = async (hubUrl) => (await fetch(hubUrl + '/beacon')).json();
