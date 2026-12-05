// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The rest-and-wake simulator in a real browser: the happy path to the end, the key lane, every "Break it" button, deleting a copy, keyboard-only,
// reduced motion — with real WebCrypto, a synthetic agent, and the recorder watching that nothing leaves the page.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tabTo } from './lib.mjs';

const FRAG = ['aria', 'demo', 'key', '3f9a1c7e5b2d'].join('-');

export async function run(S) {
  const { scenario, assert } = S;
  const T = (page, id) => page.locator(`[data-testid="${id}"]`);
  const open = async (page) => {
    await page.evaluate(() => window.__osk.load('simulator'));
    await page.waitForSelector('#sim-stage [data-testid="next-2"]', { timeout: 20000 });
  };
  const text = (page, sel) => page.locator(sel).innerText();
  const noSecretOnScreen = async (page, where) => assert(!(await page.evaluate(() => document.documentElement.innerHTML + document.body.innerText)).includes(FRAG), `${where}: the made-up secret's value is on the page`);
  const unzipT = (p) => spawnSync('unzip', ['-t', p], { encoding: 'utf8' });
  const dl = async (page, trigger) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), trigger()]); return { path: await d.path(), name: d.suggestedFilename() }; };
  const state = (page) => T(page, 'runtime-state').innerText();
  const wf = async (page, what, fn, arg, timeout = 20000) => { try { await page.waitForFunction(fn, arg, { timeout }); } catch (e) { throw new Error(`stuck at: ${what}`); } };

  await scenario('SIM happy path: meet → teach (a secret is refused) → rest (fail-closed scan, two copies, rehearsal) → empty the runtime → a visitor rings (selective fetch, probes, answer) → rest again (receipt chain) → break it → take it home', async ({ page }) => {
    await open(page);
    // 1 · meet Aria
    assert((await state(page)) === 'awake', 'Aria is awake');
    assert(/machine/.test(await text(page, '.soul-quote')), 'her soul says she is a machine');
    const filesAtStart = Number((await T(page, 'sandbox-count').innerText()).match(/^(\d+) files/i)[1]);
    assert(filesAtStart >= 14, 'a real world of files: ' + filesAtStart);
    await T(page, 'next-2').click();
    // 2 · teach
    await T(page, 'teach-go').click();
    await wf(page, 'Aria noted the fact', () => /Noted — I will remember that/.test(document.querySelector('[data-testid="teach-out"]').textContent));
    assert(Number((await T(page, 'sandbox-count').innerText()).match(/^(\d+) files/i)[1]) === filesAtStart + 1, 'one new note in the door’s pack');
    assert((await page.locator('.sandbox li.new').count()) === 1, 'the new file is highlighted');
    await T(page, 'teach-secret').click();
    await wf(page, 'Aria refused the secret', () => /credentials are not memory/.test(document.querySelector('[data-testid="teach-out"]').textContent));
    assert(/Scanner: rule “env-secret-assignment”, line 1 — never the text/.test(await text(page, '[data-testid="teach-out"]')), 'the scanner names the rule and the line');
    assert(Number((await T(page, 'sandbox-count').innerText()).match(/^(\d+) files/i)[1]) === filesAtStart + 1, 'the secret was not written');
    await noSecretOnScreen(page, 'step 2');
    await T(page, 'next-3').click();
    // 3 · put to rest
    assert(await T(page, 'seal-go').isDisabled(), 'sealing waits for the recovery key to be saved');
    assert(/^RK1-[0-9A-Z]{4}(-[0-9A-Z]{4}){13}$/.test(await T(page, 'recovery-text').innerText()), 'the recovery key is shown, once, in a paper-friendly format');
    await T(page, 'rk-saved').check();
    await T(page, 'seal-go').click();
    await page.waitForSelector('[data-testid="blocked-note"]');
    const blocked = await text(page, '[data-testid="blocked-note"]');
    assert(/DUMMY-SECRET-for-scanner-proof\.txt/.test(blocked) && /env-secret-assignment/.test(blocked) && /line 4/.test(blocked), 'the scan stopped the rest and says which file, rule and line: ' + blocked.slice(0, 200));
    assert((await state(page)) === 'awake', 'a refused rest leaves Aria awake');
    await noSecretOnScreen(page, 'blocked');
    await T(page, 'seal-exclude').click();
    await page.waitForSelector('[data-testid="sealed"]');
    await wf(page, 'the owner view opened', () => !/Opening…/.test(document.querySelector('[data-testid="sealed"]').textContent));
    const loss = await text(page, '[data-testid="loss"]');
    assert(/DUMMY-SECRET/.test(loss) && /secret:env-secret-assignment/.test(loss), 'the loss report names what was left out and why: ' + loss);
    const service = await text(page, '[data-testid="service-view"]');
    for (const w of ['Aria', 'SOUL', 'example.org', 'sencha']) assert(!service.includes(w), `what the service sees must not contain "${w}"`);
    assert(/"spec": "ohana-capsule\/0\.1"/.test(service) && /owner_pub/.test(service), 'the public header is shown');
    const owner = await text(page, '[data-testid="owner-view-text"]');
    assert(/core\/SOUL\.md/.test(owner) && /project:example\.org/.test(owner) && /project:other\.org/.test(owner), 'what only the key can read: the files and groups');
    assert((await T(page, 'recovery-text').count()) === 0, 'the key was shown once: now hidden');
    await T(page, 'replicate-go').click();
    await page.waitForSelector('[data-testid="replicate-result"]');
    const rep = await text(page, '[data-testid="replicate-result"]');
    assert(/copy 1: every object present/.test(rep) && /copy 2: every object present/.test(rep) && /without any key|no key needed/.test(rep), 'two copies verified keyless: ' + rep);
    assert(/Rehearsal: restored (\d+) of \1 files with the recovery key alone; 5 of 5 health probes pass/.test(rep), 'the rehearsal: ' + rep);
    assert((await page.locator('[data-testid="copy-1"] .chunk, [data-testid="copy-2"] .chunk').count()) >= 10, 'chunk tiles in both copies');
    // the owner's-view toggle colours the tiles by group — only the owner can do that
    await T(page, 'owner-view').check();
    await wf(page, 'the owner’s view colours the chunks', () => document.querySelectorAll('.chunk[data-g="core"]').length > 0 && document.querySelectorAll('.chunk[data-g^="project"]').length > 0 && document.querySelectorAll('.chunk[data-g="rest"]').length > 0);
    await T(page, 'next-4').click();
    // 4 · empty the runtime
    await T(page, 'approve-reclaim').click();
    await wf(page, 'Aria is resting', () => /Aria is resting/.test(document.querySelector('#sim-stage').textContent));
    assert((await state(page)) === 'resting', 'resting');
    assert(/Empty\./.test(await text(page, '[data-testid="sandbox"]')), 'the sandbox visibly empties');
    assert((await page.locator('.sandbox li.f').count()) === 0, 'no files remain in the runtime');
    assert(/"type": "rested"/.test(await page.locator('[data-testid="receipt-json"]').evaluate((e) => e.textContent)) && /"approved_by": "owner"/.test(await page.locator('[data-testid="receipt-json"]').evaluate((e) => e.textContent)), 'receipt #1 says the owner approved');
    await T(page, 'next-5').click();
    // 5 · a visitor rings (copy 1 deleted first)
    await T(page, 'delete-copy-1').click();
    await wf(page, 'copy 1 shows deleted', () => /deleted/.test(document.querySelector('[data-testid="copy-1"]').textContent));
    await page.locator('#sim-ask').fill('What is the house tea?');
    await T(page, 'ask-send').click();
    await wf(page, 'Aria answered the visitor', () => /synthetic sencha/.test(document.querySelector('[data-testid="chat-log"]').textContent));
    const counter = await text(page, '[data-testid="wake-counter"]');
    const m = counter.match(/Fetched (\d+) of (\d+) chunks/);
    assert(m && Number(m[1]) < Number(m[2]) && Number(m[1]) >= 2, 'selective fetch: ' + counter);
    assert((await page.locator('.chunk.fetched').count()) === Number(m[1]), `exactly the ${m[1]} fetched chunks are highlighted in the vault`);
    assert(/Served by: copy 2/.test(await text(page, '[data-testid="wake-panel"]')), 'copy 1 was deleted, so copy 2 served it');
    assert((await page.locator('[data-testid="probes"] li').count()) === 5 && !(await text(page, '[data-testid="probes"]')).includes('✗'), 'five probes, all pass');
    assert(/a machine \(AI agent\), answering from restored memory/.test(await text(page, '[data-testid="chat-log"]')), 'the honest marker (law L7)');
    const runtime = await text(page, '[data-testid="sandbox"]');
    assert(!/other\.org|owner-notes|DUMMY|MEMORY\.seed/.test(runtime) && /door-notes\.md/.test(runtime), 'the runtime holds Core and this door only: ' + runtime.slice(0, 300));
    assert((await state(page)) === 'awake', 'awake');
    await page.locator('#sim-ask').fill('What do the other.org notes say?');
    await T(page, 'ask-send').click();
    await wf(page, 'the other door is a boundary', () => /belongs to another door/.test(document.querySelector('[data-testid="chat-log"]').textContent));
    await T(page, 'next-6').click();
    // 6 · rest again
    await T(page, 'rest-again').click();
    await page.waitForSelector('[data-testid="chain"] .receipt:nth-child(3)', { timeout: 20000 });
    const rows = await T(page, 'chain').locator('.receipt .pill').allInnerTexts();
    assert(rows.length === 3 && rows.every((t) => /signature ✓ · link ✓/.test(t)), 'three receipts, each verified in this page: ' + rows.join());
    assert(/Carried forward \d+ files?/.test(await text(page, '#sim-stage')), 'carry-forward is reported');
    await T(page, 'tamper-receipt').click();
    await page.waitForSelector('[data-testid="tamper-result"]');
    assert(/id_mismatch/.test(await text(page, '[data-testid="tamper-result"]')) && /bad_signature/.test(await text(page, '[data-testid="tamper-result"]')), 'an edited receipt fails: ' + (await text(page, '[data-testid="tamper-result"]')));
    assert((await state(page)) === 'resting', 'resting again');
    await T(page, 'next-7').click();
    // 7 · break it (one here; the full set in its own scenario)
    await T(page, 'break-flip-chunk').click();
    await page.waitForSelector('[data-testid="break-result"]');
    assert(/chunk-hash-mismatch/.test(await text(page, '[data-testid="break-result"]')) && /Files restored: 0/.test(await text(page, '[data-testid="break-result"]')), 'refused loudly, nothing restored');
    await T(page, 'next-8').click();
    // 8 · take it home
    const cap = await dl(page, () => T(page, 'dl-capsule').click());
    const t = unzipT(cap.path);
    assert(t.status === 0 && /No errors detected/.test(t.stdout) && /chunks\//.test(t.stdout) && /capsule\.json/.test(t.stdout), 'the capsule zip is valid: ' + t.stdout.slice(-200));
    const key = await dl(page, () => T(page, 'dl-key').click());
    const keyText = readFileSync(key.path, 'utf8');
    assert(/RK1-[0-9A-Z]{4}(-[0-9A-Z]{4}){13}/.test(keyText) && /If you lose every key, the memory is gone/.test(keyText), 'the recovery key file says it plainly');
    assert(/if you lose every key, the memory is gone/i.test(await text(page, '#sim-stage')), 'the stage says it plainly too');
    await noSecretOnScreen(page, 'the end');
    await T(page, 'start-over').click();
    await page.waitForSelector('[data-testid="next-2"]');
    assert((await state(page)) === 'awake', 'start over: Aria is awake again with a new world');
  });

  await scenario('SIM key lane: the recovery key is shown once, sealing waits until it is saved, a typed-back copy is checked (a typo is caught), the passkey note is there', async ({ page }) => {
    await open(page);
    await T(page, 'next-2').click(); await T(page, 'next-3').click();
    const keyText = await T(page, 'recovery-text').innerText();
    assert(await T(page, 'seal-go').isDisabled(), 'sealing is gated on "I have saved it"');
    const info = page.locator('button[aria-controls="rk-tip"]');
    assert((await info.getAttribute('aria-expanded')) === 'false' && (await page.locator('#rk-tip').isHidden()), 'the note starts closed');
    await info.click();
    assert(/A passkey can be lost with its device; the recovery key is what brings your agent home\./.test(await page.locator('#rk-tip').innerText()), 'the passkey note');
    assert((await info.getAttribute('title')).includes('recovery key is what brings your agent home'), 'also as a tooltip');
    await page.locator('details:has(#rk-check) summary').click();
    await page.locator('#rk-check').fill(keyText.toLowerCase().replace(/-/g, ' '));
    await page.locator('details:has(#rk-check) .btn').click();
    await page.waitForFunction(() => /matches your key/.test(document.querySelector('#rk-check-m').textContent));
    const chars = keyText.split('');
    const i = 5; // two neighbouring symbols inside the first group of four
    if (chars[i] === chars[i + 1]) chars[i + 1] = chars[i] === 'A' ? 'B' : 'A';
    [chars[i], chars[i + 1]] = [chars[i + 1], chars[i]];
    await page.locator('#rk-check').fill(chars.join(''));
    await page.locator('details:has(#rk-check) .btn').click();
    await page.waitForFunction(() => /built-in check/.test(document.querySelector('#rk-check-m').textContent));
    assert(!(await text(page, '#rk-check-m')).includes(keyText), 'the message never echoes what was typed');
    await T(page, 'rk-saved').check();
    assert(!(await T(page, 'seal-go').isDisabled()), 'now sealing is allowed');
  });

  await scenario('SIM break it: every button is refused with the documented class, a plain reason, and nothing restored — and the real copies are untouched', async ({ page }) => {
    await open(page);
    await page.evaluate(async () => { const s = window.__osk.simulator.sim(); await s.seal({ onSecret: 'exclude' }); await s.replicate(); await s.drill(); await s.reclaim({ approved: true }); window.__osk.simulator.go(7); });
    await page.waitForSelector('[data-testid="break-flip-chunk"]');
    const expect = { 'flip-chunk': 'chunk-hash-mismatch', 'swap-chunks': 'chunk-hash-mismatch', 'flip-header': 'capsule-id-mismatch', 'flip-manifest': 'manifest-hash-mismatch', 'wrong-key': 'wrong-key', stranger: 'owner-untrusted' };
    for (const [k, cls] of Object.entries(expect)) {
      await T(page, `break-${k}`).click();
      await page.waitForFunction((c) => new RegExp('refused — ' + c).test(document.querySelector('[data-testid="break-result"]').textContent), cls);
      const r = await text(page, '[data-testid="break-result"]');
      assert(/Files restored: 0\. Nothing partial is ever kept\./.test(r), `${k}: nothing restored`);
      assert(r.length > 150, `${k}: a plain explanation is shown`);
    }
    assert(/passes \(this attack needs a key to notice\)/.test(await (async () => { await T(page, 'break-wrong-key').click(); await page.waitForFunction(() => /wrong-key/.test(document.querySelector('[data-testid="break-result"]').textContent)); return text(page, '[data-testid="break-result"]'); })()), 'a wrong key passes the keyless check — only a restore notices');
    const healthy = await page.evaluate(async () => { const s = window.__osk.simulator.sim(); const files = s.headObjects(); const cw = await import('./js/capsule-web.mjs'); const v = await cw.verifyCapsule({ files, expectedOwnerPub: s.owner.publicKey }); return v.ok; });
    assert(healthy, 'the attacks ran on copies: the real capsule still verifies');
  });

  await scenario('SIM copies: delete copy 1 and Aria still wakes from copy 2; delete both and the wake fails closed — nothing half-restored', async ({ page }) => {
    await open(page);
    await page.evaluate(async () => { const s = window.__osk.simulator.sim(); await s.seal({ onSecret: 'exclude' }); await s.replicate(); await s.drill(); await s.reclaim({ approved: true }); s.deleteCopy(0); s.deleteCopy(1); window.__osk.simulator.go(5); });
    await page.locator('#sim-ask').fill('Hello?');
    await T(page, 'ask-send').click();
    await page.waitForFunction(() => /could not wake|The wake failed/.test(document.querySelector('#sim-stage').textContent), null, { timeout: 15000 });
    assert((await state(page)) === 'resting', 'still resting');
    assert(/Empty\./.test(await text(page, '[data-testid="sandbox"]')), 'no partial plaintext in the runtime');
    assert(!(await page.locator('.chunk.fetched').count()), 'nothing was fetched');
  });

  await scenario('SIM keyboard-only: teach, seal, copy, empty, wake and ask with Tab, Enter and Space alone — focus is kept where it was, every control shows a focus ring', async ({ page }) => {
    await open(page);
    await page.evaluate(() => { document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); });
    const wf = async (what, fn, arg) => { try { await page.waitForFunction(fn, arg, { timeout: 20000 }); } catch (e) { throw new Error(`keyboard-only run stuck at: ${what}`); } };
    const press = async (sel, key = 'Enter') => { const n = await tabTo(page, sel, 500); assert(n >= 0, 'reached ' + sel); const ring = await page.evaluate(() => { const a = document.activeElement; const cs = getComputedStyle(a); return a.tagName === 'INPUT' && a.type === 'checkbox' ? { ok: true } : { ok: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 }; }); assert(ring.ok, `a visible focus ring on ${sel}`); await page.keyboard.press(key); };
    await press('[data-testid="next-2"]');
    await wf('step 2 appears', () => !!document.querySelector('#sim-teach'));
    await press('#sim-teach');                                   // Enter in the field submits the form
    await wf('Aria noted the fact', () => /Noted — I will remember that/.test(document.querySelector('[data-testid="teach-out"]').textContent));
    assert(await page.evaluate(() => document.activeElement && document.activeElement.id === 'sim-teach'), 'focus stays in the field after the action');
    await press('[data-testid="teach-secret"]');
    await wf('Aria refused the secret', () => /credentials are not memory/.test(document.querySelector('[data-testid="teach-out"]').textContent));
    await press('[data-testid="next-3"]');
    await press('[data-testid="rk-saved"]', 'Space');
    await wf('the saved box is checked', () => document.querySelector('[data-testid="rk-saved"]').checked && !document.querySelector('[data-testid="seal-go"]').disabled);
    await press('[data-testid="seal-go"]');
    await wf('the scan stopped the rest', () => !!document.querySelector('[data-testid="seal-exclude"]'));
    await press('[data-testid="seal-exclude"]');
    await wf('sealed', () => !!document.querySelector('[data-testid="replicate-go"]'));
    await press('[data-testid="replicate-go"]');
    await wf('copies and rehearsal', () => !!document.querySelector('[data-testid="replicate-result"]'));
    await press('[data-testid="next-4"]');
    await press('[data-testid="approve-reclaim"]');
    await wf('Aria is resting', () => /Aria is resting/.test(document.querySelector('#sim-stage').textContent));
    await press('[data-testid="next-5"]');
    await tabTo(page, '#sim-ask', 500);
    await page.keyboard.type('Who are you?');
    await page.keyboard.press('Enter');
    await wf('Aria answered the visitor', () => /a machine/.test(document.querySelector('[data-testid="chat-log"]').textContent) && document.querySelectorAll('[data-testid="chat-log"] .bubble.agent').length > 0);
    assert((await state(page)) === 'awake', 'Aria woke for a keyboard-only visitor');
    const label = await page.locator('#sim-ask').getAttribute('aria-label');
    assert(label && label.length > 3, 'the chat field has an accessible name');
  });

  await scenario('SIM prefers-reduced-motion: nothing animates, nothing is paced, and the page still tells the whole story', { reduced: true }, async ({ page }) => {
    assert(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), 'the preference reaches the page');
    assert((await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)) === 'auto', 'no smooth scrolling');
    await open(page);
    await T(page, 'next-2').click();
    await T(page, 'teach-go').click();
    await page.waitForSelector('.sandbox li.new');
    const anim = await page.evaluate(() => { const li = document.querySelector('.sandbox li.new'); const cs = getComputedStyle(li); return { name: cs.animationName, dur: cs.animationDuration }; });
    assert(anim.name === 'none' || parseFloat(anim.dur) === 0, `the "new file" highlight does not animate: ${JSON.stringify(anim)}`);
    const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && !a.effect.target.closest('#oso-frames')).map((a) => a.animationName || a.constructor.name));
    assert(running.length === 0, `no CSS animation is running on the page: ${running.join()}`);
    await page.evaluate(async () => { const s = window.__osk.simulator.sim(); await s.seal({ onSecret: 'exclude' }); await s.replicate(); await s.drill(); await s.reclaim({ approved: true }); window.__osk.simulator.go(5); });
    const t0 = Date.now();
    await page.locator('#sim-ask').fill('What is the house tea?');
    await T(page, 'ask-send').click();
    await page.waitForFunction(() => /synthetic sencha/.test(document.querySelector('[data-testid="chat-log"]').textContent), null, { timeout: 20000 });
    assert(Date.now() - t0 < 2500, `no pacing delays under reduced motion (took ${Date.now() - t0} ms)`);
  });

  await scenario('SIM phone: the whole story fits a 390 px screen — three zones stack, nothing overflows, every control is reachable', { vp: 'phone' }, async ({ page }) => {
    await open(page);
    await T(page, 'next-2').click(); await T(page, 'next-3').click();
    await T(page, 'rk-saved').check(); await T(page, 'seal-go').click();
    await page.waitForSelector('[data-testid="blocked-note"]');
    await T(page, 'seal-exclude').click();
    await page.waitForSelector('[data-testid="sealed"]');
    await T(page, 'replicate-go').click();
    await page.waitForSelector('[data-testid="replicate-result"]');
    const sw = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
    assert(sw.s <= sw.c + 1, `no horizontal overflow on the phone: ${sw.s} > ${sw.c}`);
    const zones = await page.locator('#sim-zones .zone').evaluateAll((z) => z.map((e) => Math.round(e.getBoundingClientRect().left)));
    assert(new Set(zones).size === 1, 'the three zones stack in one column: ' + zones.join());
    const tooWide = await page.evaluate(() => [...document.querySelectorAll('#sim-root *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > document.documentElement.clientWidth + 1 && !e.closest('.steps, pre, .chat-log'); }).map((e) => e.tagName + '.' + e.className).slice(0, 5));
    assert(tooWide.length === 0, 'nothing in the simulator spills: ' + tooWide.join());
  });

  // lane sim-name-fix (5 Dec 2026): the live page said "SANDBOX / ARIA" (and "Aria — or the character…" in the lede) with KuJo loaded. With a character
  // tapped in the library (stage mode, as on the projector), no visible text or user-facing attribute in the simulator section may say Aria — at any of the
  // eight steps — except a visitor's own typed words, which are shown exactly as typed. Then the default world (pick(null)) says Aria again.
  const ariaOnScreen = (page) => page.evaluate(() => {
    const RX = /\baria\b/i; const sec = document.querySelector('#simulator'); const out = [];
    const tw = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) { const el = n.parentElement; if (el && RX.test(n.nodeValue) && !el.closest('.bubble.visitor') && el.checkVisibility({ checkVisibilityCSS: true })) out.push(n.nodeValue.trim().slice(0, 120)); }
    for (const el of sec.querySelectorAll('[placeholder],[title],[aria-label],[alt]')) for (const a of ['placeholder', 'title', 'aria-label', 'alt']) { const v = el.getAttribute(a); if (v && RX.test(v) && !el.closest('.bubble.visitor')) out.push(`@${a}: ${v.slice(0, 120)}`); }
    return out;
  });
  for (const vp of ['desktop', 'phone']) {
    await scenario(`SIM with a character (${vp}, stage mode, KuJo tapped in the library): all eight steps name KuJo — the sandbox label, the steps, the lede, the log; no visible "Aria"; a visitor's words shown as typed; then the default world is Aria's again`, { vp, path: '/?stage=1', timeout: 240000 }, async ({ page }) => {
      const sweep = async (where) => { const hits = await ariaOnScreen(page); assert(hits.length === 0, `${where}: "Aria" on screen with KuJo loaded: ${hits.join(' | ')}`); };
      await page.evaluate(() => window.__osk.load('library'));
      await page.locator('#library .cap[data-friend="kujo"]').click();
      await wf(page, 'KuJo in the simulator', () => /^KuJo · /.test(document.querySelector('#sim-stage .who .nm')?.textContent || ''));
      assert((await T(page, 'sandbox-name').innerText()).toUpperCase() === 'SANDBOX / KUJO', 'the runtime\'s sandbox is KuJo\'s: ' + await T(page, 'sandbox-name').innerText());
      assert(/^KuJo — the character you tapped in the library — is a synthetic agent\./.test(await page.locator('#simulator .lede').first().innerText()), 'the lede names KuJo');
      assert(/Meet KuJo/.test(await page.locator('#sim-root .steps').innerText()) && /Runtime — where KuJo thinks/.test(await page.locator('#sim-zones').innerText()), 'the steps and the runtime name KuJo');
      await sweep('1 meet');
      await T(page, 'next-2').click();
      await T(page, 'teach-go').click();
      await wf(page, 'KuJo noted the fact', () => /Noted/.test(document.querySelector('[data-testid="teach-out"]').textContent));
      await T(page, 'teach-secret').click();
      await wf(page, 'KuJo refused the secret', () => /credentials are not memory/.test(document.querySelector('[data-testid="teach-out"]').textContent));
      await noSecretOnScreen(page, 'character step 2');
      await sweep('2 teach');
      await T(page, 'next-3').click(); await sweep('3 key');
      await T(page, 'rk-saved').check(); await T(page, 'seal-go').click();
      await page.waitForSelector('[data-testid="blocked-note"]'); await sweep('3 blocked');
      await T(page, 'seal-exclude').click();
      await page.waitForSelector('[data-testid="sealed"]');
      await T(page, 'replicate-go').click();
      await page.waitForSelector('[data-testid="replicate-result"]'); await sweep('3 sealed');
      await T(page, 'next-4').click(); await sweep('4 approve');
      await T(page, 'approve-reclaim').click();
      await wf(page, 'KuJo is resting', () => /KuJo is resting/.test(document.querySelector('#sim-stage').textContent));
      await sweep('4 resting');
      await T(page, 'next-5').click(); await sweep('5 ring');
      await page.locator('#sim-ask').fill('What is the house tea?');
      await T(page, 'ask-send').click();
      await wf(page, 'KuJo answered', () => document.querySelectorAll('[data-testid="chat-log"] .bubble.agent').length >= 1, undefined, 30000);
      assert(/— KuJo · a machine \(AI agent\), answering from restored memory/.test(await text(page, '[data-testid="chat-log"]')), 'the honest marker names KuJo (L7)');
      await sweep('5 answered');
      // stage mode's tour (a step every 20 s) must not take the page out from under a human who picked a character: force a tour step now (⚙ off → on)
      const y0 = await page.evaluate(() => scrollY);
      await page.evaluate(() => { const l = window.__osk.library; l.setStage(false); l.setStage(true); });
      await page.waitForTimeout(1500);
      const stay = await page.evaluate(() => { const r = document.querySelector('[data-testid="chat-log"]').getBoundingClientRect(); return { y: scrollY, inView: r.bottom > 0 && r.top < innerHeight }; });
      assert(stay.inView && Math.abs(stay.y - y0) < 4, `a tour step after a pick leaves the page where the visitor is: scrollY ${y0} → ${stay.y}, chat in view ${stay.inView}`);
      const typed = 'Is Aria there? Tell her the tea is on me.';
      await page.locator('#sim-ask').fill(typed);
      await T(page, 'ask-send').click();
      await wf(page, 'the second answer', () => document.querySelectorAll('[data-testid="chat-log"] .bubble.agent').length >= 2, undefined, 30000);
      assert((await page.locator('[data-testid="chat-log"] .bubble.visitor').last().innerText()) === typed, 'the visitor\'s words are shown exactly as typed (the page rewrites only its own copy)');
      await T(page, 'next-6').click(); await sweep('6');
      await T(page, 'rest-again').click();
      await page.waitForSelector('[data-testid="chain"] .receipt:nth-child(3)', { timeout: 30000 }); await sweep('6 rested');
      await T(page, 'next-7').click();
      await T(page, 'break-stranger').click();
      await page.waitForSelector('[data-testid="break-result"]'); await sweep('7 break');
      await T(page, 'next-8').click(); await sweep('8 home');
      const key = await dl(page, () => T(page, 'dl-key').click());
      assert(key.name === 'kujo-recovery-key.txt' && /recovery key for the SYNTHETIC agent KuJo/.test(readFileSync(key.path, 'utf8')) && !/\bAria\b/.test(readFileSync(key.path, 'utf8')), 'the key file names KuJo: ' + key.name);
      const cap = await dl(page, () => T(page, 'dl-capsule').click());
      const list = spawnSync('unzip', ['-Z1', cap.path], { encoding: 'utf8' }).stdout.trim().split('\n');
      assert(cap.name === 'kujo-capsule.zip' && list.length > 3 && list.every((n) => n.startsWith('kujo-capsule-')), 'the capsule zip\'s folder is KuJo\'s: ' + list[0]);
      // the default world (the simulator's own start, or a pick of nobody) is Aria's — and the lede reads as written
      await page.evaluate(() => window.__osk.simulator.pick(null));
      await page.waitForSelector('#sim-stage [data-testid="next-2"]');
      assert(/^Meet Aria/.test(await page.locator('#sim-step-title').innerText()) && (await T(page, 'sandbox-name').innerText()).toUpperCase() === 'SANDBOX / ARIA', 'Aria\'s world: "Meet Aria", "SANDBOX / ARIA"');
      assert(/^Aria — or the character you tapped in the library — is a synthetic agent\./.test(await page.locator('#simulator .lede').first().innerText()), 'the lede as written');
    });
  }
}
