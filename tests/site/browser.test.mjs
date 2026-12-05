// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Runs tests/site/browser/run.mjs (Playwright Chromium, headless, loopback ports 18440–18449) under `flock /tmp/ohana-pw.lock` — ONE browser at a time across the
// whole container — and turns every browser scenario into a node:test subtest. Every scenario is also a traffic test: zero external requests, zero console errors.
// Needs playwright (global) and axe-core (AXE_CORE=/path/axe.min.js or a known container path): without them the suite FAILS (a safety test that silently skips is
// not a test). Set OSK_SKIP_BROWSER=1 only on a machine with no browser — it is declared in the output, never silent.
// MUTATION: a weakened COPY of one site file is served, and the scenario that guards that rule must go red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';

const RUNNER = new URL('./browser/run.mjs', import.meta.url).pathname;

if (process.env.OSK_SKIP_BROWSER === '1') {
  test('site browser suite skipped by OSK_SKIP_BROWSER=1 (declared, never silent)', { skip: 'OSK_SKIP_BROWSER=1' }, () => {});
} else {
  const tmp = process.env.TMPDIR && process.env.TMPDIR.startsWith('/workspace') ? process.env.TMPDIR : '/workspace/tmp';
  try { if (!existsSync(tmp)) mkdirSync(tmp, { recursive: true }); } catch { /* ignore */ }
  const lock = existsSync('/usr/bin/flock') ? ['/usr/bin/flock', '/tmp/ohana-pw.lock'] : [];
  const run = (env = {}, timeout = 1_500_000) => {
    const cmd = lock.length ? lock[0] : process.execPath;
    const args = [...lock.slice(1), ...(lock.length ? [process.execPath] : []), RUNNER];
    const r = spawnSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 128 * 1024 * 1024, env: { ...process.env, TMPDIR: tmp, ...env } });
    const lines = (r.stdout || '').split('\n');
    const line = lines.find((l) => l.startsWith('OSK-RESULTS:'));
    const mut = lines.find((l) => l.startsWith('OSK-MUTANT-ERROR:'));
    return { r, results: line ? JSON.parse(line.slice('OSK-RESULTS:'.length)) : null, mutError: mut };
  };

  const main = run();
  test('the browser suite ran to completion (no crash, results reported)', () => {
    assert.ok(main.results, `no results line from the browser runner (exit ${main.r.status}); stderr tail: ${(main.r.stderr || '').slice(-1500)}`);
  });
  const results = main.results || [];
  test('the browser suite is not vacuous', () => { assert.ok(results.length >= 30, `only ${results.length} browser scenarios ran`); });
  const required = [/PAGE desktop/, /PAGE phone/, /KIT:/, /BANNER/, /DOCS/, /PREVIEWS/, /REGISTRY/, /WIZARD 60 seconds/, /WIZARD Full/, /WIZARD ZIP/, /WIZARD refuses secrets/, /WIZARD keyboard-only/, /WIZARD: nothing leaves/, /WIZARD owner signature/, /WIZARD a synthetic address typed by hand/, /WIZARD no hiding place/, /WIZARD \?today= \(SITE-5\): a link/, /WIZARD \?today= \(SITE-5\): the test hook/, /WIZARD language globe/, /WIZARD an unsafe folder name/, /CSP \(SITE-10\)/, /CAPSULE-WEB vectors/, /CAPSULE-WEB → Node/, /NODE → CAPSULE-WEB/, /CAPSULE-WEB secrets/, /SIM happy path/, /SIM key lane/, /SIM break it/, /SIM copies/, /SIM keyboard-only/, /SIM prefers-reduced-motion/, /SIM phone/, /SIM with a character \(desktop/, /SIM with a character \(phone/, /RAIL demo: nothing happens before the tap/, /NOT in the registry/, /RAIL demo on Base/, /AXE desktop/, /AXE phone/, /FRAME AUDIT desktop/, /FRAME AUDIT phone/, /SHOTS desktop/, /SHOTS phone/];
  test('every required property of the task’s test list is covered by a scenario', () => {
    for (const re of required) assert.ok(results.some((x) => re.test(x.name)), `missing scenario for ${re}`);
  });
  for (const x of results) test(`browser · ${x.name}`, () => { assert.ok(x.ok, String(x.detail)); });

  // ── MUTATION: weaken ONE rule in a served copy of the site; the scenario that guards it must go red ───────────────────────────
  const M = [
    { id: 'private-key kept in the field', file: 'js/wizard.js', patches: [["      el.value = '';\n", "      /* mutant: the key stays in the field */\n"]], only: 'WIZARD refuses secrets', expect: /WIZARD refuses secrets/ },
    { id: 'the zip carries an extra file', file: 'js/wizard.js', patches: [["try { zip = makeZip([...r.files].map(([name, data]) => ({ name: `${root}/${name}`, data }))); }", "try { zip = makeZip([...[...r.files].map(([name, data]) => ({ name: `${root}/${name}`, data })), { name: `${root}/extra.txt`, data: 'not in the preview' }]); }"]], only: 'WIZARD ZIP', expect: /WIZARD ZIP/ },
    { id: 'sealing is not gated on saving the recovery key', file: 'js/simulator.js', patches: [["id: 'seal-go', disabled: !ui.saved,", "id: 'seal-go', disabled: false,"]], only: 'SIM key lane', expect: /SIM key lane/ },
    { id: 'the wallet is touched before the tap', file: 'js/rail-demo.js', patches: [["    controller = mount({ registry, wallets: manifest, origin, anchor, demo: true, provider: wallet, fetch: demoFetch, labels:", "    wallet.request({ method: 'eth_requestAccounts' }); controller = mount({ registry, wallets: manifest, origin, anchor, demo: true, provider: wallet, fetch: demoFetch, labels:"]], only: 'RAIL demo: nothing happens before the tap', expect: /nothing happens before the tap/ },
    { id: 'a third-party stylesheet is added to a page', file: 'blueprint/index.html', patches: [['<link rel="stylesheet" href="../css/site.css">', '<link rel="stylesheet" href="../css/site.css"><link rel="stylesheet" href="https://fonts.example.net/serif.css">']], only: 'DOCS:', expect: /DOCS:/ },
    { id: 'the banner ✕ is not remembered', file: 'js/app.js', patches: [["banner.hidden = true; store.set(BANNER_KEY, '1'); });", "banner.hidden = true; });"]], only: 'BANNER', expect: /BANNER/ },
    { id: 'a status is typed instead of read', file: 'js/kit.js', patches: [["h('span', { class: `pill ${pillClass(r.state_class)}`, text: r.state_label }), ' ', h('span', { text: r.part }),", "h('span', { class: `pill ${pillClass(r.state_class)}`, text: 'built and tested' }), ' ', h('span', { text: r.part }),"]], only: 'KIT:', expect: /KIT:/ },
    { id: 'a preview page reads location.href (a document handed to a frame has no address of its own)', file: 'previews/theater/js/theater.js', patches: [['normalize(raw, { base: document.baseURI })', 'normalize(raw, { base: location.href })']], only: 'PREVIEWS', expect: /PREVIEWS/ },
    { id: 'SITE-1: a synthetic address is not recognised, so its kit would be zipped with payable files', file: 'js/guards.mjs', patches: [["export const isSyntheticAddress = (a) => typeof a === 'string' && syntheticAddresses().has(a.trim().toLowerCase());", 'export const isSyntheticAddress = () => false;']], only: 'WIZARD (ZIP|Full)', expect: /WIZARD (ZIP|Full)/ },
    { id: 'SITE-6: the raw EVM input stays in window.__wizard.state', file: 'js/wizard.js', patches: [['      wallets, checks,\n    };', '      wallets, checks, evmRaw,\n    };'], ['window.__wizard = { state: publicState(S),', 'window.__wizard = { state: S,']], only: 'WIZARD no hiding place', expect: /WIZARD no hiding place/ },
    { id: 'SITE-5: ?today= goes to the generators as typed, on any host', file: 'js/wizard.js', patches: [['const todayIso = () => safeToday(location.search, location.hostname);', "const todayIso = () => new URLSearchParams(location.search).get('today') || new Date().toISOString().slice(0, 10);"]], only: 'WIZARD \\?today= \\(SITE-5\\): a link', expect: /\?today= \(SITE-5\): a link/ },
    { id: 'SITE-8: a key or seed phrase pasted into a text field stays there', file: 'js/wizard.js', patches: [['      if (!looksSecret(S[key])) continue;', '      continue;']], only: 'WIZARD refuses secrets', expect: /WIZARD refuses secrets/ },
    { id: 'SITE-7: the language globe is offered (and loads a third-party script) in a copy-in-my-site kit', file: 'js/wizard.js', patches: [['    globeBox.disabled = vendored;\n    if (vendored && globeBox.checked) globeBox.checked = false;\n', '']], only: 'WIZARD language globe', expect: /WIZARD language globe/ },
    { id: 'SITE-10: the page’s policy allows inline scripts and eval', file: 'index.html', patches: [["script-src 'self';", "script-src 'self' 'unsafe-inline' 'unsafe-eval';"]], only: 'CSP \\(SITE-10\\)', expect: /CSP \(SITE-10\)/ },
    { id: 'the secret-lookalike is shown in the chat', file: 'js/simulator.js', patches: [["text: m.text.includes(DEMO_SECRET_LINE) ? m.text.replace(DEMO_SECRET_LINE, '█████ (a made-up secret)') : m.text", "text: m.text"]], only: 'SIM happy path', expect: /SIM happy path/ },
    // lane sim-name-fix (5 Dec 2026): the live bug ("SANDBOX / ARIA" under KuJo), a visitor's words rewritten by the page, and the stage tour pulling the page away after a pick
    { id: 'sim-name-fix: the runtime\'s sandbox label says aria whoever is loaded', file: 'js/simulator.js', patches: [["text: `sandbox / ${sim.agent.slug}` }", "text: 'sandbox / aria' }"]], only: 'SIM with a character \\(desktop', expect: /SIM with a character \(desktop/ },
    { id: 'sim-name-fix: a visitor\'s typed line goes through the page\'s name swap', file: 'js/simulator.js', patches: [["m.who === 'visitor' ? H('div', { class: 'bubble visitor', text: m.text })", "m.who === 'visitor' ? h('div', { class: 'bubble visitor', text: m.text })"]], only: 'SIM with a character \\(desktop', expect: /SIM with a character \(desktop/ },
    { id: 'sim-name-fix: the stage tour scrolls the page away from a visitor who picked a character', file: 'js/library.js', patches: [['if (!state.chosen && Date.now() - state.touched > TOUR_MS * 3 && (r.bottom < 0 || r.top > innerHeight))', 'if (r.bottom < 0 || r.top > innerHeight)']], only: 'SIM with a character \\(phone', expect: /SIM with a character \(phone/ },
  ];
  // all weakened rules in ONE served copy and ONE browser launch (the root test run is shared by every builder: launches are expensive)
  const only = M.map((m) => m.only).join('|');
  // the time limit covers WAITING for the shared browser lock too (other builders hold it for minutes at a time): thirty minutes, not ten — the runner has its own watchdogs for the run itself
  const bundle = run({ OSK_MUTANT: JSON.stringify(M.map((m) => ({ file: m.file, patches: m.patches }))), OSK_ONLY: only, OSK_QA_WRITE: '0' }, 1_800_000);
  test(`MUTATION bundle (${M.length} weakened rules): the weakened site was served and the guarding scenarios ran`, () => {
    assert.ok(!bundle.mutError, bundle.mutError);
    assert.ok(bundle.results && bundle.results.length > 0, 'no results from the mutant run (exit ' + bundle.r.status + '): ' + (bundle.r.stderr || '').slice(-400));
    // several mutants may be guarded by the same scenario, so count guards, not scenarios: every mutant's guarding scenario must have RUN (the per-mutant tests below say whether it went red)
    for (const m of M) assert.ok(bundle.results.some((x) => m.expect.test(x.name)), `the scenario that guards "${m.id}" did not run in the mutant launch`);
  });
  for (const m of M) {
    test(`MUTATION — ${m.id}: the scenario that guards it goes RED`, () => {
      const red = (bundle.results || []).filter((x) => !x.ok).map((x) => x.name);
      assert.ok(red.some((n) => m.expect.test(n)), `the mutant survived — red scenarios: ${red.join(' | ') || '(none)'}`);
    });
  }
}
