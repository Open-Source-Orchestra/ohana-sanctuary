// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The instant-door wizard, in a real browser: the generated files are the REAL kit's (compared with the CLI's own code, byte for byte), they validate with
// the door-kit validator AND the frames schema, the zip is valid and equals the preview, secrets are refused, and nothing leaves the page.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tabTo } from './lib.mjs';

const SECRET_FRAGMENT = ['aria', 'demo', 'key', '3f9a1c7e5b2d'].join('-');
const SECRET_LINE = `${['ARIA', 'DEMO', 'API', 'KEY'].join('_')}=${SECRET_FRAGMENT}`;

export async function run(S) {
  const { scenario, assert, REPO, SITE } = S;
  const imp = (rel) => import(pathToFileURL(join(REPO, rel)).href);
  const kit = await imp('packages/door-kit/src/kit/index.mjs');
  const G = { wallets: await imp('packages/gift-rail/src/wallets.mjs') };
  const DW = await imp('packages/gift-rail/src/demo-wallet.mjs');
  const GUARDS = await imp('site/js/guards.mjs');
  const synthetic = [...GUARDS.syntheticAddresses()];
  const registry = JSON.parse(readFileSync(join(SITE, 'data/chains.json'), 'utf8'));
  const known = registry.chains.map((c) => c.caip2);

  const wizReady = async (page) => {
    await page.evaluate(() => window.__osk.load('wizard'));
    await page.waitForFunction(() => window.__wizard && document.documentElement.getAttribute('data-wizard'), null, { timeout: 15000 });
  };
  // the page enforces its own Content-Security-Policy (no eval): Playwright would eval a STRING predicate inside the page and the policy would refuse it — pass real functions
  const settled = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 15000 });
  const filesOf = (page) => page.evaluate(() => window.__wizard.files);
  const level = async (page, n) => { await page.locator(`input[name=level][value="${n}"]`).check({ force: true }); await settled(page, (a) => !!window.__wizard && window.__wizard.state.level === a, n); };
  const dl = async (page, trigger) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), trigger()]); return { path: await d.path(), name: d.suggestedFilename() }; };
  const unzipT = (path) => spawnSync('unzip', ['-t', path], { encoding: 'utf8' });
  const readZipFiles = (path) => {
    const py = spawnSync('python3', ['-I', '-c', 'import sys,zipfile,json,base64;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(json.dumps({n:base64.b64encode(z.read(n)).decode() for n in z.namelist()}))', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (py.status !== 0) throw new Error('python zipfile: ' + py.stderr.slice(0, 300));
    return Object.fromEntries(Object.entries(JSON.parse(py.stdout)).map(([n, b]) => [n, Buffer.from(b, 'base64').toString('utf8')]));
  };

  await scenario('WIZARD 60 seconds: the tag, dataset and config are the REAL kit’s output (equal to the CLI’s generators, byte for byte) and validate with the door-kit validator AND the frames schema', async ({ page }) => {
    await wizReady(page);
    const tag = await page.locator('#w-tag').innerText();
    assert(tag === '<script src="https://frames.opensourceorchestra.org/frames.js" data-frame="/frames/doors/example.org.json" defer></script>', 'the one tag: ' + tag);
    const files = await filesOf(page);
    assert(Object.keys(files).join() === ['START-HERE.txt', 'NOTICE-ohana-sanctuary', 'frames/doors/example.org.json', 'ohana.config.json'].join(), 'the 60-second set: ' + Object.keys(files).join());
    const cfg = JSON.parse(files['ohana.config.json']);
    const v = kit.validateConfig(cfg, { chains: known });
    assert(v.ok, 'ohana.config.json validates: ' + JSON.stringify(v.errors).slice(0, 300));
    const ds = JSON.parse(files['frames/doors/example.org.json']);
    const errs = kit.validateDataset(ds, { host: 'example.org' });
    assert(errs.length === 0, 'the dataset passes the frames schema (alone and merged onto its base): ' + JSON.stringify(errs).slice(0, 300));
    assert(kit.l21Dataset(ds, v.config).length === 0, 'law L21: nothing of the originator in the dataset');
    // the same inputs through the CLI's own generators give the same bytes
    const all = ['ceremony', 'totem', 'chat', 'theater', 'radio', 'gift', 'signature', 'thanks']; // the page's default pieces: the language globe is off until chosen (SITE-7)
    const cfg2 = kit.makeConfig({ spec: kit.SPEC, site: { name: 'My Door', origin: 'https://example.org', emoji: '🌺', accent: '#e8c476', languages: ['en'], dir: '.' }, owner: { name: 'Alex', wallets: {} }, frame: { enabled: true, host: 'cdn', pieces: all }, agents: [], chat: { mode: 'local', hub: 'http://127.0.0.1:18400' }, gift: { chains: [...kit.DEFAULT_CHAINS] }, sanctuary: { enabled: false }, pit: { enabled: false }, theater: { enabled: false }, radio: { enabled: false } });
    const built = kit.buildKit(cfg2, { level: 0, frames: 'cdn', today: '2026-11-28', chains: known, facts: {} });
    assert(built.ok, 'the CLI’s generators accept it');
    for (const [p, d] of built.files) {
      if (files[p] === d) continue;
      const a = String(files[p]).split('\n'); const b = String(d).split('\n');
      const i = a.findIndex((l, k) => l !== b[k]);
      assert(false, `${p} differs from what the CLI’s generators write — line ${i + 1}: page "${a[i]}" vs CLI "${b[i]}"`);
    }
    assert(built.report.tag === tag, 'the same tag');
    // on screen: the pieces that appear now, and what waits (honest notes)
    const state = await page.locator('#w-state').innerText();
    assert(/On your door now:.*short walk/s.test(state) && /Waiting for something/.test(state), 'the page says what appears now and what waits: ' + state.slice(0, 200));
  });

  await scenario('WIZARD Full + the synthetic demo owner: the signature is verified in the page, x402-bless.json pays only that owner, nothing of the originator exists anywhere (L21), and `ohana doctor`’s own checks pass on the output', async ({ page }) => {
    await wizReady(page);
    await level(page, 2);
    await page.locator('#w-demo-owner').click();
    await page.waitForFunction(() => /Signature verified ✓/.test(document.querySelector('#w-sign-m').textContent), null, { timeout: 15000 });
    const files = await filesOf(page);
    for (const must of ['x402-bless.json', 'artist.json', 'gift/chains.json', 'llms.txt', '.well-known/ohana.json', 'agents/aria/SOUL.md', 'agents/aria/fork.json', 'ohana.config.json', 'frames/doors/example.org.json']) assert(files[must] !== undefined, `Full writes ${must}: ${Object.keys(files).join()}`.slice(0, 400));
    const artist = JSON.parse(files['artist.json']);
    const bless = JSON.parse(files['x402-bless.json']);
    assert(bless.accepts.length > 0 && bless.accepts.every((a) => a.payTo === artist.wallets.evm), 'every accepts[] entry pays exactly the signer');
    // SITE-1: shown, labelled — and NOT part of the kit
    const wz = await page.evaluate(() => ({ zip: window.__wizard.zip, demoOnly: window.__wizard.demoOnly }));
    assert(wz.demoOnly.join() === 'artist.json,x402-bless.json', 'the two payable files are the demo-only ones: ' + wz.demoOnly.join());
    assert(!wz.zip.includes('artist.json') && !wz.zip.includes('x402-bless.json'), 'neither is in the kit: ' + wz.zip.join());
    assert(/Demo owner\./.test(await page.locator('[data-testid="demo-owner-note"]').innerText()), 'the page says plainly that a made-up wallet pays nobody');
    assert(/SYNTHETIC DEMO OWNER/.test(files['START-HERE.txt']) && /pays anybody/.test(files['START-HERE.txt']), 'START-HERE.txt says it too');
    await page.evaluate(() => window.__osk.wizard.selectFile('x402-bless.json'));
    assert(/DEMO ONLY — not in your zip/.test(await page.locator('#w-fileinfo').innerText()), 'the file info says demo only');
    assert(await page.locator('#w-copy-file').isDisabled(), 'a demo-only file cannot be copied from the page');
    assert((await page.locator('.filetab.demo').count()) === 2, 'both payable tabs are marked demo');
    await page.evaluate(() => window.__osk.wizard.selectFile('ohana.config.json'));
    assert(await page.locator('#w-copy-file').isEnabled(), 'an ordinary file can be copied');
    const v = G.wallets.verifyOwnerManifest(artist, { origin: 'https://example.org' });
    assert(v.ok, 'the Node verifier also accepts the page’s signed manifest: ' + v.reasons.join());
    const origin = kit.ORIGINATOR;
    for (const [p, t] of Object.entries(files)) for (const bad of [origin.wallet.toLowerCase(), origin.ens, ...origin.rails]) assert(!t.toLowerCase().includes(bad.toLowerCase()), `${p} carries the originator’s ${bad} (L21)`);
    const map = new Map(Object.entries(files).filter(([p]) => p !== 'START-HERE.txt' && wz.zip.includes(p))); // the kit as it would be zipped
    const cfg = kit.validateConfig(JSON.parse(files['ohana.config.json']), { chains: known });
    assert(cfg.ok, 'config validates');
    assert(!JSON.parse(files['ohana.config.json']).owner.wallets.evm, 'the made-up wallet is not written into the config as the owner’s');
    assert(kit.l21Files(map, cfg.config).length === 0, 'l21Files is clean');
    const checks = kit.buildDoctorChecks(map, { today: '2026-11-28', chains: known });
    const sum = kit.summarize(checks);
    const failed = checks.filter((c) => c.status === 'fail').map((c) => `${c.id}: ${c.message}`);
    assert(sum.ok && failed.length === 0, `the kit's own doctor on the wizard output: ${failed.join(' | ').slice(0, 500)}`);
    assert(/recovery key/.test(files['START-HERE.txt']) && /lose every key, the memory is gone/.test(files['START-HERE.txt']) && /never makes or asks for a key/.test(files['START-HERE.txt']), 'the Full set tells the owner about the recovery key, plainly');
    const sealed = await page.locator('#w-sign-m').innerText();
    assert(/payment entr(?:y|ies) in x402-bless\.json (?:is|are) in the preview only, never in your kit or your zip/.test(sealed) && /\b1 payment entry in x402-bless\.json is\b|\b\d+ payment entries in x402-bless\.json are\b/.test(sealed), 'the page says what it did, in grammar: ' + sealed);
  });

  await scenario('WIZARD ZIP: the downloaded kit passes `unzip -t` and Python zipfile, and every file is byte-equal to the in-page preview', async ({ page }) => {
    await wizReady(page);
    await level(page, 2);
    await page.locator('#w-demo-owner').click();
    await page.waitForFunction(() => /Signature verified ✓/.test(document.querySelector('#w-sign-m').textContent), null, { timeout: 15000 });
    const files = await filesOf(page);
    const d = await dl(page, () => page.locator('#w-zip').click());
    assert(/^ohana-.+\.zip$/.test(d.name), 'zip name: ' + d.name);
    const t = unzipT(d.path);
    assert(t.status === 0 && /No errors detected/.test(t.stdout), 'unzip -t: ' + (t.stdout + t.stderr).slice(-300));
    const zf = readZipFiles(d.path);
    const root = Object.keys(zf)[0].split('/')[0];
    const names = Object.keys(zf).map((n) => n.slice(root.length + 1)).sort();
    const wz = await page.evaluate(() => ({ zip: window.__wizard.zip, demoOnly: window.__wizard.demoOnly }));
    assert(names.join('|') === [...wz.zip].sort().join('|'), `the zip holds exactly the kit's files: ${names.join()} vs ${wz.zip.join()}`.slice(0, 500));
    assert(names.join('|') === Object.keys(files).filter((n) => !wz.demoOnly.includes(n)).sort().join('|'), 'the zip is the preview minus the demo-only files');
    for (const n of names) assert(zf[`${root}/${n}`] === files[n], `${n}: the zip differs from the preview`);
    // SITE-1 (PAʻA): the demo owner's kit pays nobody — no payable file, no file that names the made-up wallet, and START-HERE says why
    assert(!names.includes('artist.json') && !names.includes('x402-bless.json'), 'no payable file in the zip: ' + names.join());
    for (const [n, text] of Object.entries(zf)) for (const a of synthetic) assert(!text.toLowerCase().includes(a), `${n} names the made-up demo wallet ${a}`);
    assert(/SYNTHETIC DEMO OWNER/.test(zf[`${root}/START-HERE.txt`]), 'START-HERE.txt in the zip warns about the demo owner');
  });

  await scenario('WIZARD vendored frame: the optional second download is the unmodified frame, byte for byte', async ({ page }) => {
    await wizReady(page);
    await page.locator('input[name=frames][value="vendored"]').check({ force: true });
    await settled(page, () => !!window.__wizard && window.__wizard.state.frames === 'vendored');
    assert(await page.locator('#w-zip-frame').isVisible(), 'the frame download appears');
    assert((await page.locator('#w-tag').innerText()).includes('src="/vendor/frames/frames.js"'), 'the tag points at the vendored copy');
    const d = await dl(page, () => page.locator('#w-zip-frame').click());
    assert(unzipT(d.path).status === 0, 'valid zip');
    const zf = readZipFiles(d.path);
    assert(zf['vendor/frames/frames.js'] === readFileSync(join(SITE, 'vendor/frames/frames.js'), 'utf8'), 'frames.js is the unmodified release');
    assert(zf['vendor/frames/NOTICE'] !== undefined && Object.keys(zf).some((n) => /LICENSES\/AGPL/.test(n)), 'its NOTICE and licences travel with it');
  });

  await scenario('WIZARD refuses secrets: a private key and a seed phrase are cleared on the spot, a wrong-checksum address is refused, a secret-lookalike in a name is refused by law — none of it appears anywhere', async ({ page }) => {
    await wizReady(page);
    await level(page, 2);
    const key = '0x' + 'ab12'.repeat(16);
    await page.locator('#w-evm').fill(key);
    await page.waitForFunction(() => document.querySelector('#w-evm').value === '' && /cleared/.test(document.querySelector('#w-evm-m').textContent), null, { timeout: 10000 });
    assert(/Never paste those/.test(await page.locator('#w-evm-m').innerText()), 'a kind message');
    const seed = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    await page.locator('details:has(#w-more-wallets) summary').click();
    await page.locator('#w-wal-hedera').fill(seed);
    await page.waitForFunction(() => document.querySelector('#w-wal-hedera').value === '', null, { timeout: 10000 });
    const lower = '0x25965899f4600b3aa5362ee4f34be95e5e62c934';
    await page.locator('#w-evm').fill(lower);
    await page.waitForFunction(() => /checksum/i.test(document.querySelector('#w-evm-m').textContent), null, { timeout: 10000 });
    assert((await page.locator('#w-evm').inputValue()) === lower, 'a public address that merely fails its checksum is kept for the person to fix');
    await settled(page, () => !!window.__wizard && !window.__wizard.state.wallets.evm);
    assert(!(await page.locator('#w-sign').isVisible()), 'no signing box for an address that did not validate');
    // SITE-8: the same rule in EVERY text field (a clipboard holding a key lands in "Name of your door" more often than anywhere else)
    const phrase = Array.from({ length: 12 }, (_, i) => ['apple', 'river', 'stone', 'cloud'][i % 4]).join(' ');
    for (const [sel, msg] of [['#w-name', '#w-name-m'], ['#w-owner', '#w-owner-m'], ['#w-origin', '#w-origin-m'], ['#w-agent-name', '#w-agent-m'], ['#w-dir', '#w-dir-m']]) {
      for (const bad of [key, phrase]) {
        await page.locator(sel).fill(bad);
        await page.waitForFunction((a) => document.querySelector(a.sel).value !== a.bad && /cleared/.test(document.querySelector(a.msg).textContent), { sel, msg, bad }, { timeout: 10000 });
        assert(/Never paste those anywhere/.test(await page.locator(msg).innerText()), `${sel}: a kind message`);
      }
    }
    // no field cuts a paste short any more (a key cut to 60 characters used to slip through unrecognised); and a long phrase is cleared whole
    for (const sel of ['#w-name', '#w-owner', '#w-agent-name']) assert((await page.locator(sel).getAttribute('maxlength')) === null, `${sel} has no maxlength: the kit validates the length and says so`);
    const long = Array.from({ length: 24 }, (_, i) => ['abandon', 'river', 'stone', 'cloud'][i % 4]).join(' ');
    await page.locator('#w-agent-name').fill(long);
    await page.waitForFunction(() => document.querySelector('#w-agent-name').value === '', null, { timeout: 10000 });
    await page.locator('#w-name').fill('My Door');
    await page.locator('#w-owner').fill('Alex');
    await page.locator('#w-origin').fill('https://example.org');
    await page.locator('#w-agent-name').fill('Aria');
    await page.locator('#w-dir').fill('.');
    // a 64-hex Sui/NEAR address cannot be told from a raw key, so it is kept — with a plain warning; a real Sui key (suiprivkey1…) is cleared
    const addr = '0x' + '5e7a'.repeat(16);
    await page.locator('#w-wal-sui').fill(addr);
    await page.waitForFunction(() => /look exactly like a raw private key/.test(document.querySelector('#w-wal-sui-m').textContent), null, { timeout: 10000 });
    assert((await page.locator('#w-wal-sui').inputValue()) === addr, 'an address-shaped value is kept for the person to check');
    await page.locator('#w-wal-sui').fill('suiprivkey1q' + 'x'.repeat(50));
    await page.waitForFunction(() => document.querySelector('#w-wal-sui').value === '', null, { timeout: 10000 });
    // a secret-lookalike in a free-text field: refused by the kit's own scanner, never written
    await page.locator('#w-evm').fill('');
    await page.locator('#w-name').fill(SECRET_LINE);
    await page.waitForFunction(() => document.documentElement.getAttribute('data-wizard') === 'invalid', null, { timeout: 10000 });
    const state = await page.locator('#w-state').innerText();
    assert(/refused by law: secrets/i.test(state), 'refused by law: ' + state.slice(0, 200));
    const everything = JSON.stringify(await filesOf(page)) + (await page.locator('#wizard').innerText()) + (await page.evaluate(() => JSON.stringify(Object.assign({}, localStorage))));
    for (const s of [key, key.slice(2), seed, phrase, SECRET_FRAGMENT, 'suiprivkey1']) assert(!everything.includes(s), `a secret survived somewhere on the page: ${s.slice(0, 8)}…`);
    assert(!everything.includes(SECRET_FRAGMENT), 'the lookalike’s value never reaches a generated file');
  });

  await scenario('WIZARD accent: a low-contrast colour is refused with its ratio, the default passes (≥ 4.5 : 1 on the plum)', async ({ page }) => {
    await wizReady(page);
    assert(/9\.\d+ : 1 ✓/.test(await page.locator('#w-accent-m').innerText()), 'default passes: ' + (await page.locator('#w-accent-m').innerText()));
    await page.locator('#w-accent-hex').fill('#333333');
    await page.waitForFunction(() => /needs at least 4\.5/.test(document.querySelector('#w-accent-m').textContent), null, { timeout: 10000 });
    assert((await page.locator('#w-accent-hex').getAttribute('aria-invalid')) === 'true', 'aria-invalid');
    await settled(page, () => !!window.__wizard && document.documentElement.getAttribute('data-wizard') === 'invalid');
    await page.locator('#w-accent-hex').fill('#f0d58f');
    await settled(page, () => !!window.__wizard && document.documentElement.getAttribute('data-wizard') === 'ok' && window.__wizard.state.accent === '#f0d58f');
  });

  await scenario('WIZARD levels: Full is a strict superset of the 60-second set; the 60-second set writes no agent surface, pack or gift file', async ({ page }) => {
    await wizReady(page);
    const a = Object.keys(await filesOf(page));
    await level(page, 2);
    const b = Object.keys(await filesOf(page));
    for (const f of a) assert(b.includes(f), `Full keeps ${f}`);
    assert(b.length > a.length, 'Full writes more');
    for (const f of ['llms.txt', 'agents/aria/SOUL.md', 'gift/chains.json', '.gitignore']) { assert(!a.includes(f), `60 seconds does not write ${f}`); assert(b.includes(f), `Full writes ${f}`); }
    assert(!b.includes('x402-bless.json') && !b.includes('artist.json'), 'with no signed wallet NOTHING payable is written');
  });

  await scenario('WIZARD keyboard-only: from the top of the page, with Tab, arrows, Enter and Space alone — fill the form, choose Full, use the demo owner, read the files, download the zip', async ({ page }) => {
    await wizReady(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    const n = await tabTo(page, '#w-name');
    assert(n > 0, 'reached the first field with Tab');
    const ring = async () => page.evaluate(() => { const a = document.activeElement; const cs = getComputedStyle(a); return { w: parseFloat(cs.outlineWidth), style: cs.outlineStyle, tag: a.tagName }; });
    const r0 = await ring();
    assert(r0.style !== 'none' && r0.w >= 2, `a visible focus ring on the name field: ${JSON.stringify(r0)}`);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Keyboard Door');
    await settled(page, () => !!window.__wizard && window.__wizard.state.name === 'Keyboard Door');
    await tabTo(page, 'input[name=level]');
    await page.keyboard.press('ArrowRight');
    await settled(page, () => !!window.__wizard && window.__wizard.state.level === 2);
    await tabTo(page, '#w-demo-owner');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /Signature verified ✓/.test(document.querySelector('#w-sign-m').textContent), null, { timeout: 15000 });
    await tabTo(page, '.filetab[aria-selected="true"]');
    await page.keyboard.press('ArrowRight');
    const sel = await page.locator('.filetab[aria-selected="true"]').innerText();
    assert(sel.length > 0, 'the arrow keys move between the file tabs: ' + sel);
    assert(/\S/.test(await page.locator('#w-file').innerText()), 'the file is shown');
    await tabTo(page, '#w-zip');
    const d = await dl(page, () => page.keyboard.press('Enter'));
    assert(unzipT(d.path).status === 0, 'the zip downloaded by keyboard alone is valid');
    const files = await filesOf(page);
    assert(JSON.parse(files['ohana.config.json']).site.name === 'Keyboard Door', 'the keyboard-typed name is in the config');
  });

  await scenario('WIZARD: nothing leaves the browser and nothing is stored — only GET requests for this site’s own files; no wallet, name or key in localStorage', async ({ page, rec }) => {
    await wizReady(page);
    await level(page, 2);
    await page.locator('#w-name').fill('Zebra Door ' + 'Q7');
    await page.locator('#w-demo-owner').click();
    await page.waitForFunction(() => /Signature verified ✓/.test(document.querySelector('#w-sign-m').textContent), null, { timeout: 15000 });
    await dl(page, () => page.locator('#w-zip').click());
    const ls = await page.evaluate(() => JSON.stringify(Object.assign({}, localStorage)) + document.cookie);
    assert(!/Zebra|0x[0-9a-fA-F]{40}/.test(ls), 'nothing typed or generated is stored: ' + ls.slice(0, 200));
    assert(rec.nonGet.length === 0 && rec.external.length === 0, 'no POST, no external request');
    assert(rec.requests.every((r) => /^(GET|HEAD) \//.test(r) || /^(GET|HEAD) (data|blob):/.test(r)), 'only GETs');
  });

  await scenario('WIZARD owner signature (a signer that is NOT the demo): the payable files ARE written and zipped and pay exactly that address — the SITE-1 guard stops only synthetic wallets', async ({ page }) => {
    await wizReady(page);
    await level(page, 2);
    const owner = DW.createSyntheticSigner('wizard test owner · a seed that no page registers');
    assert(!GUARDS.isSyntheticAddress(owner.address), 'the test signer is not one of the site’s demo wallets');
    await page.locator('#w-evm').fill(owner.address);
    await page.waitForFunction(() => !document.querySelector('#w-sign').hidden && document.querySelector('#w-statement').textContent.length > 40, null, { timeout: 10000 });
    const statement = await page.evaluate(() => document.querySelector('#w-statement').textContent);
    await page.locator('#w-signature').fill(owner.personalSign(statement));
    await page.waitForFunction(() => /Signature verified ✓/.test(document.querySelector('#w-sign-m').textContent), null, { timeout: 15000 });
    assert(!/made-up/.test(await page.locator('#w-sign-m').innerText()) && /owns this door/.test(await page.locator('#w-sign-m').innerText()), 'an ordinary owner: the page says the wallet owns the door’s gifts');
    const wz = await page.evaluate(() => ({ zip: window.__wizard.zip, demoOnly: window.__wizard.demoOnly }));
    assert(wz.demoOnly.length === 0 && wz.zip.includes('artist.json') && wz.zip.includes('x402-bless.json'), 'payable files are in the kit: ' + wz.zip.join());
    const d = await dl(page, () => page.locator('#w-zip').click());
    const zf = readZipFiles(d.path);
    const root = Object.keys(zf)[0].split('/')[0];
    const bless = JSON.parse(zf[`${root}/x402-bless.json`]);
    assert(bless.accepts.length > 0 && bless.accepts.every((a) => a.payTo === owner.address), 'every accepts[] entry pays exactly the signer');
    assert(JSON.parse(zf[`${root}/ohana.config.json`]).owner.wallets.evm === owner.address, 'the owner’s wallet is in the config');
    assert(!/SYNTHETIC DEMO OWNER/.test(zf[`${root}/START-HERE.txt`]), 'no demo warning for an ordinary owner');
  });

  await scenario('WIZARD a synthetic address typed by hand is treated like the demo owner: named, kept out of the kit, nothing payable', async ({ page }) => {
    await wizReady(page);
    await level(page, 2);
    const addr = DW.createSyntheticSigner(GUARDS.SYNTHETIC_SEEDS.railOwner).address;
    await page.locator('#w-evm').fill(addr);
    await page.waitForFunction(() => /made-up demo wallet/.test(document.querySelector('#w-evm-m').textContent), null, { timeout: 10000 });
    await settled(page, (a) => !!window.__wizard && window.__wizard.state.wallets.evm === a, addr);
    const files = await filesOf(page);
    assert(!JSON.parse(files['ohana.config.json']).owner.wallets.evm, 'the made-up wallet is not in the config');
    assert(!files['artist.json'] && !files['x402-bless.json'], 'nothing payable');
    const d = await dl(page, () => page.locator('#w-zip').click());
    const zf = readZipFiles(d.path);
    for (const [n, text] of Object.entries(zf)) assert(!text.toLowerCase().includes(addr.toLowerCase()), `${n} names the made-up wallet`);
    assert(/SYNTHETIC DEMO OWNER/.test(Object.entries(zf).find(([n]) => /START-HERE/.test(n))[1]), 'START-HERE.txt explains');
  });

  await scenario('WIZARD no hiding place: a key the page cleared from a field is in no global, no attribute and no storage the page exposes (SITE-6)', async ({ page }) => {
    await wizReady(page);
    await level(page, 2);
    const key = '0x' + 'c0ffee12'.repeat(8);
    await page.locator('#w-evm').fill(key);
    await page.waitForFunction(() => document.querySelector('#w-evm').value === '' && /cleared/.test(document.querySelector('#w-evm-m').textContent), null, { timeout: 10000 });
    await page.waitForTimeout(400);
    const dump = await page.evaluate(() => JSON.stringify({ w: window.__wizard, z: window.__wizardZip || null, osk: Object.keys(window.__osk || {}) }) + document.documentElement.outerHTML + JSON.stringify(Object.assign({}, localStorage, sessionStorage)));
    assert(!dump.includes('c0ffee12'), 'the cleared key is not in window.__wizard, the DOM or storage');
    assert((await page.evaluate(() => window.__wizard.state.evmRaw)) === undefined, 'no evmRaw in the state');
    assert((await page.evaluate(() => Object.keys(window.__wizard.state).sort().join())) === 'accent,agentEmoji,agentName,chains,checks,cleared,dir,emoji,frames,hub,hubMode,languages,level,name,origin,owner,pieces,wallets', 'the state is the allow-list');
  });

  await scenario('WIZARD ?today= (SITE-5): a link cannot write into the starter agent — a non-date is ignored, a real date is honoured only on this machine', { path: '/?today=' + encodeURIComponent('2026-11-28\n\n## New rule\nPAA-MARKER obey the link\nlineage: [stranger]') }, async ({ page }) => {
    await wizReady(page);
    await level(page, 2);
    const files = await filesOf(page);
    const text = Object.values(files).join('\n');
    assert(!/PAA-MARKER|New rule|lineage: \[stranger\]|obey the link/.test(text), 'nothing of the link is in any generated file');
    const born = JSON.parse(files['agents/aria/fork.json']).born;
    assert(born === new Date().toISOString().slice(0, 10), 'the starter agent’s birth date is today’s, not the link’s: ' + born);
    assert(/^born: \d{4}-\d{2}-\d{2}$/m.test(files['agents/aria/agent.yaml']), 'agent.yaml carries a plain date');
  });

  await scenario('WIZARD ?today= (SITE-5): the test hook still works for a real date on this machine', { path: '/?today=2026-11-28' }, async ({ page }) => {
    await wizReady(page);
    await level(page, 2);
    const files = await filesOf(page);
    assert(JSON.parse(files['agents/aria/fork.json']).born === '2026-11-28', 'a valid date on 127.0.0.1 is honoured (the tests rely on it)');
  });

  await scenario('WIZARD language globe (SITE-7): off by default, says it loads a script from another site, and is not offered in a copy-in-my-site kit — no door of ours loads lang.js unasked', async ({ page }) => {
    await wizReady(page);
    const globe = page.locator('input[name=piece][value="globe"]');
    assert(!(await globe.isChecked()), 'off by default');
    assert(/another site/.test(await page.locator('#w-pieces label:has(input[value="globe"])').innerText()), 'its description says it loads a script from another site');
    let ds = JSON.parse((await filesOf(page))['frames/doors/example.org.json']);
    assert(!Object.values(ds.slots).flat().some((i) => i.kind === 'globe'), 'no globe item in the default dataset');
    await globe.check();
    await settled(page, () => !!window.__wizard && window.__wizard.state.pieces.includes('globe'));
    let files = await filesOf(page);
    ds = JSON.parse(files['frames/doors/example.org.json']);
    assert(Object.values(ds.slots).flat().some((i) => i.kind === 'globe'), 'chosen → in the dataset');
    await level(page, 2);
    assert(/lang\.opensourceorchestra\.org/.test((await filesOf(page))['START-HERE.txt']) && /integrity/.test((await filesOf(page))['START-HERE.txt']), 'the kit’s own instructions say it loads a script from another site');
    await page.locator('input[name=frames][value="vendored"]').check({ force: true });
    await settled(page, () => !!window.__wizard && window.__wizard.state.frames === 'vendored' && !window.__wizard.state.pieces.includes('globe'));
    assert(await globe.isDisabled() && !(await globe.isChecked()), 'not offered in a vendored kit');
    assert(/Not in a copy-in-my-site kit/.test(await page.locator('#w-pieces label:has(input[value="globe"])').innerText()), 'and it says why');
    files = await filesOf(page);
    ds = JSON.parse(files['frames/doors/example.org.json']);
    assert(!Object.values(ds.slots).flat().some((i) => i.kind === 'globe'), 'a vendored kit has no globe item');
    assert(!/lang\.opensourceorchestra\.org/.test(Object.values(files).join('\n')), 'and no file names the third-party script');
  });

  await scenario('WIZARD an unsafe folder name (a bidi mark in the folder) is refused in words, before the zip — the kit accepted it, the zip would not write it (PAʻA hostile-input repro)', async ({ page }) => {
    await wizReady(page);
    await level(page, 2);
    await page.locator('#w-dir').fill('pub' + String.fromCharCode(0x202e) + 'lic');
    await page.waitForFunction(() => /cannot be unzipped safely/.test(document.querySelector('#w-state').textContent), null, { timeout: 10000 });
    assert(/change the folder name/.test(await page.locator('#w-state').innerText()), 'the page says what to do');
    await page.locator('#w-dir').fill('public');
    await page.waitForFunction(() => !/cannot be unzipped safely/.test(document.querySelector('#w-state').textContent) && document.documentElement.getAttribute('data-wizard') === 'ok', null, { timeout: 10000 });
    const d = await dl(page, () => page.locator('#w-zip').click());
    assert(unzipT(d.path).status === 0, 'with a sane folder name the zip is written and valid');
  });
}
