// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Hardening wave RES-12 + RES-13 (receipts):
//  RES-12 · the exported verifiers trusted the receipt's own `signer` when no key was given, so a receipt self-signed by ANY key passed — fail open;
//  RES-13 · a receipt line was never checked for canonical bytes: a duplicate JSON key passed (JSON.parse keeps the last value, another parser the first).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildReceipt, verifyReceipt, verifyReceiptChain } from '../src/index.mjs';
import { canonicalize } from '../src/capsule-bridge.mjs';
import { generateOwnerKeys } from '../../capsule-core/src/index.mjs';
import { closeWorld, makeWorld, wakeA } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
const world = async (o = {}) => { const w = await makeWorld({ plainKeys: true, ...o }); worlds.push(w); return w; };
after(async () => { for (const w of worlds) await closeWorld(w); });

const lib = () => import('../src/index.mjs'); // (receiptLine and verifyReceiptLines are new: loaded where used, so this file still loads — and the other tests still run — against the old code)
const REF = 'A'.repeat(22);
const mk = (keys, seq, prev, extra = {}) => buildReceipt({ type: 'rested', agent_ref: REF, seq, ts: '2026-11-28T04:00:00Z', prev, ...extra }, { secretKey: keys.secretKey, signer: keys.publicKey });
const chainOf = (keys, n) => { const out = []; for (let i = 1; i <= n; i++) out.push(mk(keys, i, out[i - 2]?.id ?? null)); return out; };
const owner = generateOwnerKeys();
const attacker = generateOwnerKeys();

describe('RES-12 · the verifiers need the key you trust', () => {
  test('verifyReceipt and verifyReceiptChain REFUSE to answer without { ownerPub } — they used to trust whatever signer the receipt carried (PAʻA receipts.mjs)', async () => {
    const { receiptLine, verifyReceiptLines } = await lib();
    const forged = mk(attacker, 1, null);
    assert.throws(() => verifyReceipt(forged), { code: 'no_trust_anchor' });
    assert.throws(() => verifyReceipt(forged, {}), { code: 'no_trust_anchor' });
    assert.throws(() => verifyReceiptChain([forged]), { code: 'no_trust_anchor' });
    assert.throws(() => verifyReceiptLines(receiptLine(forged)), { code: 'no_trust_anchor' });
  });

  test('with the owner key, a receipt or a whole chain signed by someone else is refused', () => {
    const forged = mk(attacker, 1, null);
    const v = verifyReceipt(forged, { ownerPub: owner.publicKey });
    assert.equal(v.ok, false);
    assert.deepEqual(v.errors.map((e) => e.code), ['signer_mismatch']);
    const c = verifyReceiptChain(chainOf(attacker, 3), { ownerPub: owner.publicKey });
    assert.equal(c.ok, false);
    assert.ok(c.errors.every((e) => e.code === 'signer_mismatch'));
    assert.equal(verifyReceiptChain(chainOf(owner, 3), { ownerPub: owner.publicKey }).ok, true);
  });

  test('{ allowSelfSigned: true } checks internal consistency only — and SAYS so; a self-signed chain must still have one signer', () => {
    const forged = mk(attacker, 1, null);
    const v = verifyReceipt(forged, { allowSelfSigned: true });
    assert.equal(v.ok, true);
    assert.equal(v.self_signed, true, 'the verdict names what it does not prove');
    assert.equal(verifyReceipt(forged, { ownerPub: attacker.publicKey }).self_signed, undefined, 'with an anchor there is nothing to disclaim');
    assert.equal(verifyReceiptChain(chainOf(attacker, 3), { allowSelfSigned: true }).self_signed, true);
    const mixed = [mk(attacker, 1, null), mk(owner, 2, mk(attacker, 1, null).id)];
    const m = verifyReceiptChain(mixed, { allowSelfSigned: true });
    assert.equal(m.ok, false);
    assert.ok(m.errors.some((e) => e.code === 'signer_mismatch'), 'two signers in one "self-signed" chain is not one story');
    assert.equal(verifyReceipt({ ...forged, note: 1 }, { allowSelfSigned: true }).ok, false, 'a malformed receipt is still malformed');
  });
});

describe('RES-13 · a receipt line is the canonical encoding of the receipt, or it is not a receipt', () => {
  test('every line the Reserve writes — an agent\'s and a canary\'s — is byte-for-byte canonical', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w));
    await w.reserve.rest('aria');
    await w.reserve.drill(null, { kind: 'canary' });
    for (const f of ['aria.jsonl', '_canary.jsonl']) {
      const lines = (await readFile(join(w.dir, 'sanctuary/reserve/receipts', f), 'utf8')).trim().split('\n');
      assert.ok(lines.length >= 1);
      for (const l of lines) assert.equal(l, canonicalize(JSON.parse(l)).toString('utf8'), `${f}: not canonical`);
    }
    assert.equal((await w.reserve.verifyChain('aria')).ok, true);
  });

  test('a duplicate key, reordered keys, extra whitespace and a changed escape are each detected — the line number is in the message (PAʻA: the duplicate "type" line was NOT detected)', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w));
    await w.reserve.rest('aria');
    const path = join(w.dir, 'sanctuary/reserve/receipts/aria.jsonl');
    const orig = await readFile(path, 'utf8');
    const lines = orig.trim().split('\n');
    assert.ok(lines.length >= 3);
    const variants = {
      'a duplicate "type" key': lines[1].replace('"type":"', '"type":"retired","type":"'),
      'whitespace after a comma': lines[1].replace(',"capsule_id"', ', "capsule_id"'),
      'reordered keys': JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(lines[1])).reverse())),
      'pretty-printed': JSON.stringify(JSON.parse(lines[1]), null, 1).replace(/\n\s*/g, ' '),
      'a \\u escape for a plain letter': lines[1].replace('"rested"', '"\\u0072ested"').replace('"woke"', '"\\u0077oke"'),
    };
    for (const [label, bad] of Object.entries(variants)) {
      assert.notEqual(bad, lines[1], `${label}: the variant must differ`);
      await writeFile(path, [lines[0], bad, ...lines.slice(2)].join('\n') + '\n');
      const v = await w.reserve.verifyChain('aria');
      assert.equal(v.ok, false, `${label}: must be detected`);
      const e = v.errors.find((x) => x.code === 'noncanonical_line' || x.code === 'malformed_line');
      assert.ok(e, `${label}: ${JSON.stringify(v.errors.map((x) => x.code))}`);
      assert.match(e.message, /line 2 /);
      // …and it is not shown as a receipt either
      assert.equal((await w.reserve.receipts('aria')).length, lines.length - 1);
    }
    await writeFile(path, orig);
    assert.equal((await w.reserve.verifyChain('aria')).ok, true, 'the original file is fine');
  });

  test('verifyReceiptLines checks a file the way a third party would: with a key, line by line', async () => {
    const { receiptLine, verifyReceiptLines } = await lib();
    const c = chainOf(owner, 3);
    const text = c.map(receiptLine).join('\n') + '\n';
    const ok = verifyReceiptLines(text, { ownerPub: owner.publicKey });
    assert.equal(ok.ok, true);
    assert.equal(ok.count, 3);
    const dup = c.map(receiptLine);
    dup[1] = dup[1].replace('"type":"', '"type":"retired","type":"');
    const bad = verifyReceiptLines(dup.join('\n') + '\n', { ownerPub: owner.publicKey });
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some((e) => e.code === 'noncanonical_line' && /line 2 /.test(e.message)));
    assert.ok(bad.errors.some((e) => e.code === 'gap' || e.code === 'broken_link'), 'and the receipt it hides leaves a hole in the chain');
    const garbage = verifyReceiptLines(`${receiptLine(c[0])}\nnot json\n`, { ownerPub: owner.publicKey });
    assert.ok(garbage.errors.some((e) => e.code === 'malformed_line' && /line 2 /.test(e.message)));
    assert.equal(receiptLine(c[0]), canonicalize(c[0]).toString('utf8'));
  });
});

describe('RES-12b · a key that is not a key is a refusal — never "anchor the chain to its own first signer" (lane I: verifyReceiptChain(chain, { ownerPub: null }).ok was true)', () => {
  const JUNK = [
    ['null', null], ['empty string', ''], ['0', 0], ['1', 1], ['false', false], ['true', true], ['NaN', Number.NaN], ['{}', {}], ['[]', []], ['a key inside an array', [owner.publicKey]],
    ['a word', 'owner'], ['42 characters', owner.publicKey.slice(0, 42)], ['44 characters', `${owner.publicKey}A`], ['43 characters with a "+"', `${owner.publicKey.slice(0, 42)}+`], ['43 characters with a "="', `${owner.publicKey.slice(0, 42)}=`],
    ['43 characters with a space', `${owner.publicKey.slice(0, 42)} `], ['the 32 raw bytes of a key (a Buffer)', Buffer.alloc(32, 7)], ['a Uint8Array', new Uint8Array(32)], ['a secret KeyObject', owner.secretKey], ['a function', () => owner.publicKey],
  ];
  const kinds = async () => {
    const { receiptLine, verifyReceiptLines } = await lib();
    const c = chainOf(attacker, 3);
    return [['verifyReceipt', (o) => verifyReceipt(c[0], o)], ['verifyReceiptChain', (o) => verifyReceiptChain(c, o)], ['verifyReceiptLines', (o) => verifyReceiptLines(`${c.map(receiptLine).join('\n')}\n`, o)]];
  };

  test('every exported verifier throws on every junk key — with the chain an attacker built — and says why; none of them answers ok:true', async () => {
    for (const [name, call] of await kinds()) {
      for (const [label, junk] of JUNK) {
        let verdict = null;
        let err = null;
        try { verdict = call({ ownerPub: junk }); } catch (e) { err = e; }
        assert.equal(verdict, null, `${name} with ownerPub = ${label} answered ${JSON.stringify(verdict)?.slice(0, 80)} instead of refusing`);
        assert.equal(err?.code, 'bad_trust_anchor', `${name} / ${label}: ${err?.code} ${err?.message}`);
        assert.equal(err.class, 'owner-untrusted', 'the kit-wide name of the refusal');
        assert.match(err.message, /^owner-untrusted: .*43-character base64url/, 'and a clear sentence');
      }
    }
  });

  test('a missing key (not passed, or undefined) throws no_trust_anchor; "no key" plus a sloppy opt-out (1, "true", {}, [true], "yes") is still a refusal — only the boolean true opts out', async () => {
    for (const [name, call] of await kinds()) {
      for (const o of [undefined, {}, { ownerPub: undefined }, { allowSelfSigned: false }, ...[1, 'true', 'yes', {}, [true], [], 0, null, ''].map((v) => ({ allowSelfSigned: v }))]) {
        let err = null;
        try { call(o); } catch (e) { err = e; }
        assert.equal(err?.code, 'no_trust_anchor', `${name} ${JSON.stringify(o) ?? 'undefined'}: ${err?.code}`);
        assert.equal(err.class, 'owner-untrusted');
      }
    }
  });

  test('the opt-out cannot rescue a junk key: { ownerPub: junk, allowSelfSigned: true } is a mistake and is refused too — the opt-out is for a key that is LEFT OUT', async () => {
    for (const [name, call] of await kinds()) {
      for (const [label, junk] of JUNK) assert.throws(() => call({ ownerPub: junk, allowSelfSigned: true }), { code: 'bad_trust_anchor' }, `${name} / ${label}`);
    }
  });

  test('the opt-out with the key left out: ok may be true (the receipts agree with themselves) but the verdict is never trusted, and says it vouches only for itself', async () => {
    for (const [name, call] of await kinds()) {
      const v = call({ allowSelfSigned: true });
      assert.equal(v.ok, true, `${name}: an attacker's own chain is consistent with itself`);
      assert.equal(v.trusted, false, `${name}: never ok-as-trusted`);
      assert.equal(v.self_signed, true);
    }
    const { verifyReceiptLines, receiptLine } = await lib();
    const mixed = [mk(attacker, 1, null), mk(owner, 2, mk(attacker, 1, null).id)];
    const m = verifyReceiptLines(`${mixed.map(receiptLine).join('\n')}\n`, { allowSelfSigned: true });
    assert.equal(m.ok, false, 'a file signed by two keys is not self-consistent');
    assert.equal(m.trusted, false);
  });

  test('a well-formed key that is not the signer\'s is an answer, not an error: ok:false, signer_mismatch, trusted:false — and the owner\'s own key is trusted:true', async () => {
    const { receiptLine, verifyReceiptLines } = await lib();
    const honest = chainOf(owner, 3);
    const text = `${honest.map(receiptLine).join('\n')}\n`;
    for (const v of [verifyReceipt(honest[0], { ownerPub: attacker.publicKey }), verifyReceiptChain(honest, { ownerPub: attacker.publicKey }), verifyReceiptLines(text, { ownerPub: attacker.publicKey })]) {
      assert.equal(v.ok, false);
      assert.equal(v.trusted, false);
      assert.ok(v.errors.some((e) => e.code === 'signer_mismatch'));
      assert.equal(v.self_signed, undefined, 'an anchored verdict never says self_signed');
    }
    for (const v of [verifyReceipt(honest[0], { ownerPub: owner.publicKey }), verifyReceiptChain(honest, { ownerPub: owner.publicKey }), verifyReceiptLines(text, { ownerPub: owner.publicKey })]) {
      assert.equal(v.ok, true);
      assert.equal(v.trusted, true);
    }
    // trusted is not "ok": a line that is not canonical makes the whole file untrusted even though every receipt in it is fine
    const dirty = text.replace(/^(.*)$/m, (l) => l.replace('"type":"', '"type":"rested","type":"'));
    const bad = verifyReceiptLines(dirty, { ownerPub: owner.publicKey });
    assert.deepEqual([bad.ok, bad.trusted], [false, false]);
  });

  test('the Reserve\'s own verifyChain is anchored to its owner key: trusted when the chain verifies, not when it does not', async () => {
    const w = await world();
    await w.reserve.rest('aria');
    const good = await w.reserve.verifyChain('aria');
    assert.deepEqual([good.ok, good.trusted], [true, true]);
    const path = join(w.dir, 'sanctuary/reserve/receipts/aria.jsonl');
    const orig = await readFile(path, 'utf8');
    await writeFile(path, orig.replace('"type":"rested"', '"type":"retired"'));
    const bad = await w.reserve.verifyChain('aria');
    assert.deepEqual([bad.ok, bad.trusted], [false, false]);
    await writeFile(path, orig);
  });

  test('the exported key-free drill refuses a junk owner key as well: it never reports a copy as verified against nothing', async () => {
    const { ciphertextDrill } = await lib();
    const { realCapsule } = await import('../src/capsule-bridge.mjs');
    const w = await world();
    await w.reserve.rest('aria');
    const e = w.reserve.get('aria');
    const other = generateOwnerKeys().publicKey;
    for (const [label, junk] of [...JUNK.filter(([, v]) => typeof v !== 'function'), ['undefined', undefined], ['a different valid key', other]]) {
      let d = null;
      try { d = await ciphertextDrill({ capsule: realCapsule, adapters: w.storage, agentRef: e.agent_ref, head: e.head, expectedOwnerPub: junk, tmpRoot: w.tmpDir, minCopies: 1 }); } catch { d = null; }
      assert.ok(d === null || d.ok === false, `${label}: the drill said ok:${d?.ok}`);
    }
    // the control: the owner's own key
    const d = await ciphertextDrill({ capsule: realCapsule, adapters: w.storage, agentRef: e.agent_ref, head: e.head, expectedOwnerPub: w.ownerKeys.publicKey, tmpRoot: w.tmpDir, minCopies: 2 });
    assert.equal(d.ok, true);
  });
});
