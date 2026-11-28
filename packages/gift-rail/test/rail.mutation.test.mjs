// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// MUTATION proof for src/rail.js (and, since the hardening wave, src/registry.mjs): serve a deliberately WEAKENED copy and show that the browser scenario guarding each safety rule
// goes red ("a test that cannot fail is not a test"). A patch that no longer matches rail.js exactly once makes this file fail
// loudly, so a refactor cannot leave a guard silently untested.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runBrowser } from './helpers/browser-runner.mjs';

if (process.env.OGR_SKIP_BROWSER === '1') {
  test('browser mutation suite skipped by OGR_SKIP_BROWSER=1 (declared, never silent)', { skip: 'OGR_SKIP_BROWSER=1' }, () => {});
} else {
  const runner = (extraEnv) => {
    const r = runBrowser(extraEnv, 300_000);
    return r;
  };
  // each mutation names the scenarios that must fail BECAUSE of it (targets are distinct inside a bundle)
  const M = {
    symbol: { patches: [['if (sym !== t.symbol) throw mismatch(`symbol ${cleanMsg(sym) || \'?\'} instead of ${t.symbol}`);', '']], expect: /wrong symbol/, why: 'the token symbol check' },
    decimals: { patches: [['if (dec !== t.decimals) throw mismatch(`${dec} decimals instead of ${t.decimals}`);', '']], expect: /wrong decimals/, why: 'the token decimals check' },
    code: { patches: [["if (typeof code !== 'string' || !/^0x([0-9a-fA-F]{2})+$/.test(code)) throw mismatch('no contract at that address');", '']], expect: /no contract at the address/, why: 'the contract-code check' },
    domain: { patches: [["if (ds !== want) throw mismatch('its signing domain differs from the registry');", '']], expect: /EIP-712 domain separator/, why: 'the EIP-712 domain-separator check' },
    chain: { patches: [["if (walletChain !== want) { const err = new Error(T('wrongChain', want, walletChain)); err.refusal = true; throw err; }", ''], ["if (moved || live !== want) { walletChain = live; const err = new Error(live !== want ? T('wrongChain', want, live) : T('chainFlapped')); err.refusal = true; throw err; }", '']], expect: /WRONG CHAIN refused/, why: 'the wallet-chain re-check (after the switch AND right before sending)' },
    manifest: { patches: [["if (!v.ok) { ctx = { bad: 'wallets', code: v.reasons[0] }; return; }", '']], expect: /L21: (a tampered|a manifest signed|a wallet swapped|an edited)/, why: 'the owner-signature verification (L21)' },
    trap: { patches: [["if (e.key !== 'Tab' || mode !== 'dialog') return;", 'return;']], expect: /FOCUS TRAP/, why: 'the focus trap' },
    pretap: { patches: [["anchor.addEventListener('click', onAnchorClick);", "anchor.addEventListener('click', onAnchorClick); fetch('/facilitator/supported').catch(() => {});"]], expect: /NO NETWORK/, why: 'nothing connects before the tap (L10)' },
    nonce: { patches: [["const nonce = core.bytesToHex(random(32));", "const nonce = '0x' + '07'.repeat(32);"]], expect: /FRESH nonce/, why: 'a fresh nonce per gift' },
    recipient: { patches: [["const to = ctx.recipients.evm.address;", "const to = '0x' + '11'.repeat(20);"]], expect: /x402 EIP-3009 gas-free/, why: 'recipient = the owner\'s signed address (L21)' },
    focusReturn: { patches: [['try { opener.focus(); } catch { /* ignore */ }', '/* no focus return */']], expect: /closes with/, why: 'focus returns to the trigger' },
    amount: { patches: [['atomic = core.usdToAtomic(usd, dec);', 'atomic = BigInt(Math.round(Number(usd) * 10 ** dec) + 1);']], expect: /direct ERC-20/, why: 'exact amounts' },
    inert: { patches: [['el.inert = true;', '']], expect: /FOCUS TRAP/, why: 'the page behind the card is inert' },
    walletAtOpen: { patches: [["provider = o.provider || (typeof window !== 'undefined' ? window.ethereum : null) || null;", "provider = o.provider || (typeof window !== 'undefined' ? window.ethereum : null) || null; if (provider) provider.request({ method: 'eth_accounts' });"]], expect: /NO NETWORK/, why: 'the wallet is not touched until "Give"' },
    stale: { patches: [['if (live !== walletChain) { walletChain = live; renderForm(true); throw Object.assign(new Error(T(\'chainMoved\', live)), { refusal: true }); }', '']], expect: /STALE CHAIN/, why: 'the stale-chain re-read' },
    noAccount: { patches: [["if (!Array.isArray(accounts) || !accounts[0]) throw Object.assign(new Error(T('noAccount')), { refusal: true });", '']], expect: /NO ACCOUNT/, why: 'the no-account refusal' },
    storage: { patches: [['const target = anchor || container || window;', "localStorage.setItem('gift', '1'); const target = anchor || container || window;"]], expect: /x402 EIP-3009 gas-free/, why: 'no storage, no cookies' },
    // ---- the hardening wave (PAʻA, 28 Nov): each guard is removed from a copy and the scenario that names it must go red ----
    reread: { patches: [["say(T('signing'));\n        await assertChain(want);", "say(T('signing'));"]], expect: /GIFT-4 the chain is re-read right before signing/, why: 'the chain re-read right before signing (GIFT-4)' },
    moved: { patches: [['if (working) moved = true; /* GIFT-4: a move during a send is a refusal at the next checkpoint */', '/* no moved flag */']], expect: /GIFT-4 a chain that flapped/, why: 'the "chain changed while preparing" refusal (GIFT-4)' },
    txchain: { patches: [['data: core.transferCalldata(to, a.atomic), chainId: hexChain(want) }]', 'data: core.transferCalldata(to, a.atomic) }]'], ["value: '0x' + a.atomic.toString(16), chainId: hexChain(want) }]", "value: '0x' + a.atomic.toString(16) }]"]], expect: /names its chain/, why: 'chainId in the transaction (GIFT-4)' },
    origin: { patches: [['const origin = o.origin || pageOrigin;', 'const origin = o.origin || (o.walletsUrl ? new URL(o.walletsUrl, location.href).origin : pageOrigin);']], expect: /GIFT-2 ORIGIN BINDING/, why: 'the manifest is bound to the PAGE\'s origin (GIFT-2)' },
    relurl: { patches: [["const u = new URL(url, typeof location !== 'undefined' ? location.href : undefined);", 'const u = new URL(url);']], expect: /GIFT-7/, why: 'relative URLs resolve against the page (GIFT-7)' },
    demoLabel: { patches: [["if (demo) return h('p', { class: 'hint', text: T('demoReceipt') });", '']], expect: /GIFT-9 `demo:true`/, why: 'demo covers every route and links to no explorer (GIFT-9)' },
    mockLabel: { patches: [["if (mock) return h('p', { class: 'hint', text: T('mockReceipt') });", '']], expect: /GIFT-9 a payment service that says/, why: 'a service\'s mock flag gets no receipt link (GIFT-9)' },
    hexTx: { patches: [["const tx = HEX64.test(rawTx || '') ? rawTx : null;", 'const tx = rawTx;']], expect: /GIFT-9 a payment service cannot put its own text/, why: 'only a 64-hex hash reaches the event (GIFT-9)' },
    native18: { patches: [['const dec = tokenRoute ? r.token.decimals : NATIVE_DECIMALS;', 'const dec = tokenRoute ? r.token.decimals : (c.row && c.row.native ? c.row.native.decimals : 18);']], expect: /GIFT-3 second layer/, why: 'native amounts are counted in 18 decimals by the card itself (GIFT-3)' },
    maxNative: { patches: [["if (atomic > cap) return { error: T('tooMuchNative', String(o.maxNative), symbolOf(r, c) || 'native') };", '']], expect: /GIFT-3 an (integrator|unreadable)/, why: 'the opt-in native ceiling (GIFT-3)' },
    // ---- the shared validator (src/registry.mjs): "the browser's check is the CI check" ----
    regNative: { file: 'src/registry.mjs', patches: [["bad('native_decimals',", 'void (']], expect: /GIFT-3 a registry row/, why: 'the native-decimals rule (GIFT-3)' },
    regHonest: { file: 'src/registry.mjs', patches: [["bad('status_above_evidence',", 'void ('], ["bad('live_without_evidence',", 'void ('], ["bad('live_without_check',", 'void ('], ["bad('settled_without_evidence',", 'void (']], expect: /a `live` row whose settlement evidence is gone/, why: 'honest status in the browser\'s check (GIFT-5)' },
    regRpcHttps: { file: 'src/registry.mjs', patches: [["bad('rpc_not_https',", 'void (']], expect: /a plain-http RPC URL/, why: 'https-only RPC URLs (GIFT-5)' },
    regRpcPrivate: { file: 'src/registry.mjs', patches: [["bad('rpc_private_host',", 'void (']], expect: /an RPC on a private address/, why: 'public-host RPC URLs (GIFT-5/6)' },
    regFacHttps: { file: 'src/registry.mjs', patches: [["bad('facilitator_not_https',", 'void (']], expect: /a plain-http facilitator/, why: 'https-only facilitator URLs (GIFT-5)' },
    regFacPrivate: { file: 'src/registry.mjs', patches: [["bad('facilitator_private_host',", 'void (']], expect: /a facilitator on a private address/, why: 'public-host facilitator URLs (GIFT-5)' },
  };
  const bundles = [
    ['symbol', 'decimals', 'code', 'domain', 'chain', 'manifest', 'trap', 'pretap', 'nonce', 'recipient', 'focusReturn', 'amount'],
    ['inert', 'walletAtOpen', 'storage', 'stale', 'noAccount'],
    ['reread', 'moved', 'txchain', 'origin', 'relurl', 'demoLabel', 'mockLabel', 'hexTx', 'native18', 'maxNative'],
    ['regNative', 'regHonest', 'regRpcHttps', 'regRpcPrivate', 'regFacHttps', 'regFacPrivate'],
  ];
  for (const ids of bundles) {
    const files = {};
    for (const id of ids) (files[M[id].file || 'src/rail.js'] ||= []).push(...M[id].patches);
    const only = ids.map((id) => M[id].expect.source).join('|');
    const run = runner({ OGR_MUTANT: JSON.stringify({ files }), OGR_ONLY: only });
    test(`MUTATION bundle [${ids.join(', ')}]: the weakened card was served and the guarded scenarios ran`, () => {
      assert.ok(!run.err, run.err);
      assert.ok(run.results && run.results.length > 0, 'no results from the mutant run: ' + (run.stderr || '').slice(-400));
    });
    for (const id of ids) {
      test(`MUTATION: without ${M[id].why}, a browser scenario goes red`, () => {
        assert.ok(run.results, 'no results');
        const red = run.results.filter((x) => !x.ok).map((x) => x.name);
        assert.ok(red.some((n) => M[id].expect.test(n)), `mutant "${id}" survived — scenarios that failed: ${red.join(' | ') || '(none)'}`);
      });
    }
  }
}
