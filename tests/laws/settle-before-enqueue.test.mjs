// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L23 — SETTLE BEFORE ENQUEUE (hardening wave X · PAʻA HUB-1 / HUB-3 / HUB-9 · 28 Nov). The ask rail runs cheap local checks, then the facilitator's /verify, then /settle, and only then enqueues the paid line
// (`paid.settled: true`); a failed settlement queues nothing and leaves the payment unspent; a hub that cannot settle delivers no paid answer; one authorization buys one line, however its bytes are written;
// junk never reaches the facilitator. Test id: laws/settle-before-enqueue. The independent, black-box restatement of the bell's own tests: a stranger with an HTTP client, on BOTH hubs — hub-local (the
// rail module, `packages/bell`) and the Worker template (`templates/hub-worker/worker.js` behind the bell's fake-Durable-Object harness) — and a facilitator that RECORDS (the bell's stub, wrapped).
//   (1) ORDER      the recorder logs verify → settle, and at the moment each is called the hub's queue (read through GET /agent/updates) holds NO paid line; with /settle HELD the queue stays empty (looked at three
//                  times) until it returns; then exactly one line, `paid.settled === true`, the four receipt facts + settled and nothing else
//   (2) FAILURE    a settlement that FAILS (success:false) or THROWS: 402/503, nothing queued, the payment unspent (stub.used empty); the same authorization works once the facilitator heals — not locked
//                  out, charged exactly once, a third ask is a duplicate
//   (3) CANNOT     settle switch off · a facilitator without settle · no facilitator: 402 "payment not settled" (settled:false, a proper payment-required header) with the facilitator NOT EVEN ASKED, no line,
//                  /health says "verify-only" / "no-facilitator"; the Worker (which cannot know a binding's abilities) answers 503 and delivers nothing
//   (4) IDEMPOTENT one authorization in its four spellings (upper-case signature · extra payload field · extra authorization field), sequentially and six at once → one line, one verify, one settle; a second
//                  QUESTION on any spelling is 409; four different questions at once → one wins; a wallet funded for ONE question that fires five asks gets ONE line (the HUB-1 repro)
//   (5) CHEAP FIRST thirteen kinds of junk header (bad base64 · array · over 8 KiB · wrong payee · too little · expired · valid for too long · bad nonce · bad signature shape · not a number · v1 · other network ·
//                  unknown asset) ×3 → the facilitator is called ZERO times and the honest payer from the same address is not locked out; the per-address limit comes BEFORE the hub-wide one (an attempt it
//                  refuses does not eat the hub-wide quota); an IPv6 /64 is one address
//   (6) SECRECY    the signed header, the signature (either case) and the nonce appear nowhere the hub keeps or serves, nor in the bell's wake request / the Reserve's calls / its logs
//   THE LOOP       a real bell + a mock Reserve on each hub: a free line wakes it (the positive control), then after a failing settlement, a throwing one, junk and a verify-only hub NOTHING wakes the Reserve (no model
//                  call); after the facilitator heals the same authorization wakes it exactly once, with receipt facts only
// MUTATION TWINS: a throw-away copy of the rail module (hub-local) and of the Worker template with ONE line broken — (i) the settle call removed · (ii) canSettle forced true · (iii) the line enqueued before
// the settlement · (iv) the idempotency key hashed over the payload bytes again · (v) the cheap checks skipped · (vi) the per-address limit removed · (vii) refused attempts eat the hub-wide quota · (viii) an IPv6
// address limited alone — each turns the matching check RED, on both hubs; the judges are handed deliberately bad logs. OHANA_LAWS_COLLECT=1 prints every violation as `LAW-L23 <path>:<line> <text>` and does not fail.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { settle, violation } from '../lib/lint-core.mjs';
import { lineOfAnchor } from '../lib/keys-not-in-argv-helpers.mjs';
import * as S from '../lib/settle-helpers.mjs';

const WHERE = { 'hub-local': ['packages/bell/src/ask-rail.mjs', /^export function createAskRail/m], worker: ['templates/hub-worker/worker.js', /^ {2}async ask\(req, url, ip\) \{/m] };
const asViolations = (kind, list) => list.map((text) => violation('L23', WHERE[kind][0], lineOfAnchor(WHERE[kind][0], WHERE[kind][1]), text));
const TITLE = { 'hub-local': 'hub-local (packages/bell: the rail module + the loopback hub)', worker: 'the Worker template (templates/hub-worker, in the fake-Durable-Object harness)' };

// ───────────────────────────────────────── the judges ─────────────────────────────────────────
describe('laws/settle-before-enqueue (L23) · the judges can fail', () => {
  const paid = () => ({ rail: 'x402', network: 'eip155:8453', amount: '50000', receipt_hash: 'ab'.repeat(32), settled: true });
  const good = () => ({ events: [{ op: 'verify', queued: [] }, { op: 'settle', queued: [] }], lines: [{ paid: paid() }], res: { status: 202, json: { payment: { settled: true } } } });
  it('L23 · the order judge: a log that follows the law passes; a line queued at /settle, settle before verify, no settle, two settles, an unsettled or over-informative paid line and a refusal are each flagged', () => {
    assert.deepEqual(S.judgeOrder(good()), []);
    const flagged = (edit, re) => { const g = good(); edit(g); const p = S.judgeOrder(g); assert.ok(p.length >= 1 && p.some((x) => re.test(x)), JSON.stringify(p)); };
    flagged((g) => { g.events[1].queued = [{ paid: paid() }]; }, /ALREADY held 1 paid line/);
    flagged((g) => { g.events[0].queued = [{ paid: paid() }]; }, /at \/verify/);
    flagged((g) => { g.events.reverse(); }, /expected \/verify then \/settle/);
    flagged((g) => { g.events.pop(); }, /expected \/verify then \/settle/);
    flagged((g) => { g.events.push({ op: 'settle', queued: [] }); }, /expected \/verify then \/settle/);
    flagged((g) => { g.lines = []; }, /0 paid line/);
    flagged((g) => { g.lines.push({ paid: paid() }); }, /2 paid line/);
    flagged((g) => { g.lines[0].paid.settled = false; }, /paid\.settled === true/);
    flagged((g) => { delete g.lines[0].paid.settled; }, /paid\.settled === true/);
    flagged((g) => { g.lines[0].paid.signature = '0x'; }, /expected exactly the receipt facts/);
    flagged((g) => { g.res.status = 402; }, /answered 402/);
    flagged((g) => { g.res.json.payment.settled = false; }, /payment\.settled === true/);
  });
  it('L23 · the idempotency judge: one creator + duplicates / 409s pass; two creators, two settlements, a 5xx, a second verify and a stray status are each flagged', () => {
    const calls = () => ({ verify: 1, settle: 1, settled: 1 });
    const ok = () => ({ responses: [{ status: 202, json: {} }, { status: 200, json: { duplicate: true } }, { status: 409, json: {} }], lines: [{}], calls: calls() });
    assert.deepEqual(S.judgeIdempotency(ok()), []);
    const flagged = (edit, re) => { const g = ok(); edit(g); const p = S.judgeIdempotency(g); assert.ok(p.some((x) => re.test(x)), JSON.stringify(p)); };
    flagged((g) => { g.responses.push({ status: 202, json: {} }); }, /2 answers CREATED/);
    flagged((g) => { g.responses[2] = { status: 500, json: {} }; }, /a 500/);
    flagged((g) => { g.responses[2] = { status: 402, json: {} }; }, /neither the line nor a duplicate/);
    flagged((g) => { g.lines.push({}); }, /2 paid line/);
    flagged((g) => { g.calls.settle = 2; }, /called 2×/);
    flagged((g) => { g.calls.verify = 3; }, /\/verify was called 3×/);
  });
  it('L23 · the secrecy judge: the header, the signature in either case and the nonce are each found; a haystack with only receipt facts is clean', () => {
    const pay = S.makePayment();
    const clean = JSON.stringify({ paid: { rail: 'x402', network: 'eip155:8453', amount: '50000', receipt_hash: 'ab'.repeat(32), settled: true } });
    assert.deepEqual(S.judgeSecrecy(clean, pay), []);
    for (const [what, secret] of [['header', pay.header], ['signature', pay.signature], ['upper-case signature', '0x' + pay.signature.slice(2).toUpperCase()], ['nonce', pay.nonce]]) {
      const p = S.judgeSecrecy(clean + ' …' + secret + '… ', pay);
      assert.ok(p.length >= 1, what);
    }
  });
});

// ───────────────────────────────────────── both hubs, the same checks ─────────────────────────────────────────
for (const kind of S.HUB_KINDS) {
  describe(`laws/settle-before-enqueue (L23) · ${TITLE[kind]}`, () => {
    let code;
    before(async () => { code = await S.hubCode(null, kind); });
    const verdict = (what, list) => settle('L23', asViolations(kind, list), what);

    it('L23 (1) ORDER — cheap checks → /verify → /settle → ONLY THEN the paid line: while /settle is held the queue stays empty, at /verify and /settle the recorder sees no paid line, afterwards exactly one with paid.settled:true and receipt facts only', async () => {
      verdict('a paid line was enqueued before the payment settled', await S.orderProblems(code));
    });
    it('L23 (2) A settlement that FAILS or THROWS: 402/503, nothing queued, the payment unspent — and the SAME authorization works once the facilitator heals (not locked out, charged once, a third ask is a duplicate)', async () => {
      verdict('a failed settlement queued a line, spent a payment or locked the payer out', await S.failedSettleProblems(code));
    });
    it('L23 (3) A hub that cannot settle delivers NO paid answer — settle switch off (402 "payment not settled", the facilitator not even asked, /health "verify-only"), a facilitator without settle, no facilitator (503, "no-facilitator")', async () => {
      verdict('a hub that cannot settle delivered, or looked at, a payment', await S.cannotSettleProblems(code));
    });
    it('L23 (4) IDEMPOTENCY — one authorization in four spellings, one at a time and six at once: one line, one verify, one settle; a second QUESTION is 409; four questions at once: one wins; a wallet funded for ONE question that fires five asks gets one line', async () => {
      verdict('one payment bought more than one line, or was settled more than once', await S.idempotencyProblems(code));
    });
    it('L23 (5) CHEAP LOCAL CHECKS FIRST — 13 kinds of junk header ×3 reach the facilitator ZERO times and lock no honest payer out; the per-address limit comes before the hub-wide one; an IPv6 /64 is one address', async () => {
      verdict('junk reached the facilitator, locked an honest payer out, or the limits are in the wrong order', await S.cheapFirstProblems(code));
    });
    it('L23 (6) SECRECY — the signed header, the signature (either case) and the nonce appear nowhere the hub keeps or serves; the paid line holds receipt facts only', async () => {
      verdict('something a payer signed was kept or served', await S.secrecyProblems(code));
    });
    it('L23 THE LOOP — a real bell and a mock Reserve: a free line wakes it (control); after a failing settlement, a throwing one, junk headers and on a hub that cannot settle NOTHING wakes the Reserve (no model call); after healing, the same authorization wakes it ONCE with receipt facts only, and no secret travels on', async (t) => {
      verdict('a model was asked for a payment that did not settle, or a secret travelled on', await S.loopProblems(t, code));
    });
  });
}

// ───────────────────────────────────────── the mutants ─────────────────────────────────────────
describe('laws/settle-before-enqueue (L23) · MUTATION TWINS — one line broken in a throw-away copy, and the matching check goes RED (on both hubs)', () => {
  for (const [name, m] of Object.entries(S.MUTANTS)) {
    for (const kind of S.HUB_KINDS) {
      it(`L23 · MUTANT (${kind}) — ${name}: ${m.red.map((r) => `(${r})`).join(' ')} come back red`, async (t) => {
        const code = await S.hubCode(t, kind, m[kind]);
        const seen = {};
        for (const tag of m.red) {
          const p = await S.CHECKS[tag](code);
          seen[tag] = p.length;
          assert.ok(p.length >= 1, `the "${tag}" check must fail on this mutant; it found nothing (${JSON.stringify(seen)})`);
          assert.ok(p.every((x) => x.startsWith('[')), 'every sentence names its check');
        }
      });
    }
  }

  for (const [name, expect] of [['the line enqueued BEFORE the settlement (settle moved behind the enqueue)', /model call for a payment that did not settle|a failing settlement was answered/], ['canSettle forced true (the settle switch and the facilitator\'s abilities ignored)', /a hub that cannot settle|asked the facilitator|answered a payment/]]) {
    for (const kind of S.HUB_KINDS) {
      it(`L23 · MUTANT (${kind}, the whole loop) — ${name}: the Reserve is woken for a payment that did not settle / a hub that cannot settle`, async (t) => {
        const code = await S.hubCode(t, kind, S.MUTANTS[name][kind]);
        const p = await S.loopProblems(t, code);
        assert.ok(p.length >= 1 && p.some((x) => expect.test(x)), 'the loop must catch it for the right reason: ' + JSON.stringify(p.map((x) => x.slice(0, 120))));
      });
    }
  }
});
