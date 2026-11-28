// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Consumer of capsule-core's "trust anchor required by default" (CAP-1, commit 8a58823): verify and restore refuse with `owner-untrusted` unless the caller names the owner key
// it expects. The Reserve always knows whose agent this is — it passes the registered owner key on every open, and never `allowUntrusted`.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeWorld, makeWorld, registerPip, wakeA, wrapEngine } from './helpers/world.mjs';
import { cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
const worlds = [];
after(async () => { for (const w of worlds) await closeWorld(w); });

describe('the trust anchor is named on every open', () => {
  test('across a whole life — rest, wake (restore and additive), every drill kind, failover, a second agent — each verify/restore carries expectedOwnerPub and none allowUntrusted', async () => {
    const calls = [];
    const capsule = wrapEngine({
      verifyCapsule: (o, real) => { calls.push(['verify', o]); return real(o); },
      restoreCapsule: (o, real) => { calls.push(['restore', o]); return real(o); },
    });
    const w = await makeWorld({ plainKeys: true, capsule, openai: true, openaiOptions: { prices: { in_per_mtok_cents: 0, out_per_mtok_cents: 0 } }, agent: { policy: { wake: { allowed_doors: ['a.example', 'b.example'] } } } });
    worlds.push(w);
    await registerPip(w);
    await w.reserve.rest('aria');
    await w.reserve.wake(wakeA(w));                                                   // restore at project level
    await w.reserve.wake(w.reserve.makeWakeRequest({ agent: 'aria', door: 'b.example', face: 'aria', project: 'project:b.example', hydrate: 'project', session: 'b' })); // additive
    await w.reserve.rest('aria');
    await w.reserve.drill('aria');
    await w.reserve.drill('aria', { kind: 'ciphertext' });
    await w.reserve.drill(null, { kind: 'canary' });
    await w.reserve.wake(wakeA(w, { session: 'again' }));
    await w.reserve.failover('aria', { toRuntime: 'openai', hydrate: 'core' });
    await w.reserve.rest('pip');
    assert.ok(calls.length > 20, `a whole life opens many capsules (${calls.length})`);
    const owner = w.ownerKeys.publicKey;
    let canary = 0;
    for (const [kind, o] of calls) {
      assert.equal(typeof o.expectedOwnerPub, 'string', `${kind} without a trust anchor`);
      assert.equal(o.allowUntrusted, undefined, `${kind} must never pass allowUntrusted`);
      if (o.expectedOwnerPub !== owner) canary += 1;
    }
    assert.ok(canary > 0 && canary < calls.length, 'the canary opens its own capsules with its own throwaway key — everything else with the registered owner key');
  });

  test('the source never mentions allowUntrusted (capsule-core\'s opt-out; the receipt verifiers have their own, allowSelfSigned), and every verify/restore call in it names expectedOwnerPub', async () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
    const walk = async (d) => (await Promise.all((await readdir(d, { withFileTypes: true })).map((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])))).flat();
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    let calls = 0;
    for (const f of (await walk(root)).filter((p) => p.endsWith('.mjs'))) {
      const code = strip(await readFile(f, 'utf8'));
      assert.ok(!/allowUntrusted/.test(code), `${relative(root, f)} mentions allowUntrusted`);
      for (const m of code.matchAll(/\b(?:verifyCapsule|restoreCapsule|inspectCapsuleHeader)\(\s*\{/g)) {
        calls += 1;
        assert.ok(/expectedOwnerPub/.test(code.slice(m.index, m.index + 400)), `${relative(root, f)}: a call at offset ${m.index} does not name expectedOwnerPub`);
      }
    }
    assert.ok(calls >= 3, `found ${calls} calls`);
  });
});
