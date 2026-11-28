// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The laws that bite the gift rail (docs/LAWS.md), enforced as static scans over the package itself. Comments are stripped
// before code is scanned, so a law can be explained in a comment without tripping its own test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OHANA_FORBIDDEN } from './helpers/synthetic.mjs';

const PKG = fileURLToPath(new URL('../', import.meta.url));
const walk = (dir, out = []) => {
  for (const f of readdirSync(dir)) {
    if (f === 'node_modules' || f === '.git') continue;
    const p = join(dir, f);
    statSync(p).isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
};
const FILES = walk(PKG);
const rel = (p) => relative(PKG, p);
const read = (p) => readFileSync(p, 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
const code = (p) => stripComments(read(p));
const SRC = FILES.filter((f) => /\/src\/[^/]+\.(mjs|js)$/.test(f));
const TOOLS = FILES.filter((f) => /\/tools\/[^/]+\.mjs$/.test(f));
const JS = FILES.filter((f) => /\.(mjs|js)$/.test(f));
const MD = FILES.filter((f) => f.endsWith('.md'));
const ALLOW_SIGNING = new Set(['src/demo-wallet.mjs', 'tools/dev-gen-vectors.mjs']);

test('L1/L2 no custody, no keys: no local signing, private-key or seed-phrase handling anywhere in src/ or tools/ except the labelled synthetic demo wallet and the dev vector generator', () => {
  const signing = /\b(signDigest|signTypedData|personalSign|signMessage|createSyntheticSigner|new Wallet\()\b/;
  const secretWords = /\b(privateKey|private_key|privKey|mnemonic|seedPhrase|keystore)\b/;
  for (const f of [...SRC, ...TOOLS]) {
    if (ALLOW_SIGNING.has(rel(f))) continue;
    const c = code(f).replace(/eth_signTypedData_v4/g, '');
    const m = signing.exec(c);
    assert.ok(!m, `${rel(f)} mentions "${m && m[0]}" — the kit must never hold or use a key`);
    // gift-sign.mjs is the one tool that names these words — in its REFUSAL patterns (tested in tools.test.mjs), never to read a key
    if (rel(f) === 'tools/gift-sign.mjs') { assert.ok(!/readFileSync\([^)]*(key|seed|secret)/i.test(c), 'gift-sign never reads a key file'); continue; }
    const w = secretWords.exec(c);
    assert.ok(!w, `${rel(f)} mentions "${w && w[0]}" — the kit must never hold or use a key`);
  }
  assert.match(read(join(PKG, 'src/demo-wallet.mjs')), /SYNTHETIC ONLY/, 'the one signing file says so in its header');
  assert.ok(!/Math\.random/.test(SRC.map(code).join('\n')), 'no Math.random in src (nonces come from the platform CSPRNG)');
});

test('L10/L16 the network is confined: only the verifier, the opt-in http facilitator and the browser card (after a tap) may reach one', () => {
  const NET = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(|\bnew\s+(WebSocket|EventSource|XMLHttpRequest)\b|from\s+['"]node:(http|https|net|tls|dns|dgram|http2)['"]|\bimport\s*\(\s*['"]https?:/;
  const allowed = new Set(['tools/verify-chains.mjs', 'src/http-facilitator.mjs', 'src/rail.js']);
  for (const f of [...SRC, ...TOOLS]) {
    if (allowed.has(rel(f))) continue;
    const m = NET.exec(code(f));
    assert.ok(!m, `${rel(f)} can reach the network ("${m && m[0]}")`);
  }
  // the card's only fetch is the injected doFetch (registry/wallets URL at the first tap, facilitator after "Send")
  const rail = code(join(PKG, 'src/rail.js'));
  const bare = [...rail.matchAll(/(?<!globalThis\.)\bfetch\s*\(/g)].length;
  const viaGlobal = [...rail.matchAll(/globalThis\.fetch\s*\(/g)].length;
  assert.equal(bare, 0, 'rail.js never calls fetch directly');
  assert.equal(viaGlobal, 1, 'its single network primitive is the injectable doFetch wrapper (globalThis.fetch)');
  assert.ok(/const doFetch = o\.fetch \|\|/.test(rail));
  // the verifier is the only module that names RPC methods other than the wallet ones
  assert.ok(!/eth_sendRawTransaction/.test(code(join(PKG, 'tools/verify-chains.mjs')).replace(/'eth_sendRawTransaction'/g, '')), 'no send method in the verifier');
});

test('L9/L10 rail.js is quiet and self-contained: no storage, no cookies, no eval, no innerHTML, no CSS variables, no external URLs, one fixed layer', () => {
  const raw = read(join(PKG, 'src/rail.js'));
  const c = stripComments(raw);
  for (const bad of ['localStorage', 'sessionStorage', 'document.cookie', 'indexedDB', 'sendBeacon', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'eval(', 'new Function', 'document.write', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', '@import', 'url(', 'currentColor']) assert.ok(!c.includes(bad), `rail.js must not contain ${bad}`);
  assert.ok(!/var\(--/.test(c), 'literal colours only: no CSS variables from (or for) the host page');
  assert.ok(!/https?:\/\//.test(c.replace(/'http:'|'https:'|"https:"|`https:`/g, '')), 'no literal URL in rail.js code');
  const fixed = [...c.matchAll(/position:\s*fixed/g)].length;
  assert.equal(fixed, 1, 'exactly one fixed layer: the backdrop of the dialog the visitor asked for');
  assert.ok(/\.embed\{position:static/.test(c), 'embedded mode is not fixed at all');
  assert.ok(/prefers-reduced-motion/.test(c), 'reduced motion is honoured');
  assert.ok(/attachShadow\(\{ mode: 'open' \}\)/.test(c), 'the card lives in a shadow root');
  assert.ok(/aria-modal/.test(c) && /'dialog'/.test(c) && /aria-live/.test(c), 'dialog semantics and live regions');
  assert.ok(/machines: '/.test(c), 'L7 machines say they are machines: the card says so');
  for (const f of SRC.filter((x) => x.endsWith('.mjs'))) assert.ok(!/\b(document|window|localStorage)\b/.test(stripComments(read(f)).replace(/typeof (window|document)/g, '')) || /demo-wallet|rail-core/.test(f), `${rel(f)} is DOM-free (pure core)`);
});

// The ONLY two files that may mention the ʻohana's wallet: the pristine copy of the frames piece the proposal patches (it IS the
// hard-wired bug, kept verbatim so the patch can be tested) and the patch itself, on its removed/context lines only.
const L21_EXEMPT = new Set(['test/fixtures/frames/gift.v0.1.12.js', 'test/fixtures/frames/gift.v1-hotfix.js', 'proposals/frames-gift-v2.patch', 'proposals/frames-gift-v2.on-hotfix.patch']);
// frames files (AGPL-3.0-or-later, headers intact) that are NOT ours to relicense: the two verbatim bases and the proposed piece derived from them
const AGPL_FILES = new Set(['test/fixtures/frames/gift.v0.1.12.js', 'test/fixtures/frames/gift.v1-hotfix.js', 'proposals/frames-gift-v2.piece.js']);

test('L21 forks pay themselves: the ʻohana\'s wallet and ENS name appear NOWHERE in this package — except the verbatim v0.1.7 frames piece and the patch that REMOVES it', () => {
  const holders = [];
  for (const f of FILES) {
    if (/\.(png|jpg|ico|woff2?)$/.test(f)) continue;
    const text = read(f).toLowerCase();
    if (OHANA_FORBIDDEN.some((bad) => text.includes(bad.toLowerCase()))) holders.push(rel(f));
  }
  assert.deepEqual(holders.filter((h) => !L21_EXEMPT.has(h)), [], 'a file other than the two exempt ones hard-wires the ʻohana');
  for (const pf of ['proposals/frames-gift-v2.patch', 'proposals/frames-gift-v2.on-hotfix.patch']) {
    const added = read(join(PKG, pf)).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++'));
    assert.ok(added.length > 20, pf);
    for (const l of added) for (const bad of OHANA_FORBIDDEN) assert.ok(!l.toLowerCase().includes(bad.toLowerCase()), `${pf} ADDS a hard-wired recipient: ` + l.slice(0, 80));
  }
  const rail = code(join(PKG, 'src/rail.js'));
  assert.ok(/ctx\.recipients\.evm\.address/.test(rail), 'the recipient is read from the verified owner');
  assert.ok(!/0x[0-9a-fA-F]{40}/.test(rail), 'rail.js holds no address literal at all');
  for (const f of SRC) assert.ok(!/(?<![0-9a-fA-Fx])0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/.test(code(f)), `${rel(f)} holds no address literal`);
});

test('L15 copyleft with credit: every source file carries SPDX GPL-3.0-or-later + the copyright line; every doc carries CC-BY-SA-4.0; NOTICE has the credit line', () => {
  for (const f of JS) {
// REUSE-IgnoreStart
    if (AGPL_FILES.has(rel(f))) { assert.match(read(f), /SPDX-License-Identifier: AGPL-3\.0-or-later/, `${rel(f)} keeps the frames license (AGPL-3.0-or-later) intact`); continue; }
// REUSE-IgnoreEnd
    const head = read(f).split('\n').slice(0, 4).join('\n');
// REUSE-IgnoreStart
    assert.match(head, /SPDX-License-Identifier: GPL-3\.0-or-later/, rel(f));
// REUSE-IgnoreEnd
    assert.match(head, /Copyright \(C\) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana/, rel(f));
  }
// REUSE-IgnoreStart
  for (const f of MD) assert.match(read(f).split('\n').slice(0, 3).join('\n'), /SPDX-License-Identifier: CC-BY-SA-4\.0/, rel(f));
// REUSE-IgnoreEnd
  const notice = read(join(PKG, 'NOTICE'));
  assert.match(notice, /Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana \(https:\/\/opensourceorchestra\.org\)/);
  assert.match(notice, /GPL-3\.0-or-later/);
  assert.match(notice, /CC BY-SA 4\.0|CC-BY-SA-4\.0/);
  assert.match(notice, /Machines say they are machines|machines/i);
});

test('L6/L17/L20 honest strings: no "permanent / guaranteed / zero-knowledge / unhackable / first", no typed counts, "Open Source Orchestra" in full', () => {
  const banned = /\b(permanent|permanently|guaranteed|zero[- ]knowledge|unhackable)\b/i;
  const proseFiles = [...MD, join(PKG, 'NOTICE'), join(PKG, 'registry/LEFT-OUT.md')].filter(existsSync);
  for (const f of [...new Set(proseFiles)]) {
    const t = read(f);
    assert.ok(!banned.test(t.replace(/never[^.\n]*(permanent|guaranteed|zero[- ]knowledge|unhackable)[^.\n]*/gi, '').replace(/"[^"\n]*(permanent|guaranteed|zero[- ]knowledge|unhackable|first)[^"\n]*"/gi, '')), `${rel(f)} uses a banned claim word`);
    assert.ok(!/\bOSO\b/.test(t), `${rel(f)} abbreviates Open Source Orchestra (write it in full)`);
    assert.ok(!/\b\d{2,}\s+(chains|networks|rows|doors|tests|scenarios|agents)\b/i.test(t.replace(/`[^`]*`/g, '')), `${rel(f)} embeds a typed count (L17: counts come from the registry/tests, never from prose)`);
  }
  const labels = /const LABELS = \{[\s\S]*?\n\};/.exec(read(join(PKG, 'src/rail.js')))[0];
  assert.ok(!banned.test(labels) && !/\bfirst\b/i.test(labels), 'UI strings are honest');
  const manifestSrc = read(join(PKG, 'src/manifest.mjs'));
  assert.ok(!banned.test(manifestSrc.replace(/never[^\n]*/gi, '')), 'manifest notes are honest');
});

test('L16 no new token · no pooled funds · no mainnet spend by default: no token code, no contract, no escrow, no sponsor key', () => {
  assert.ok(!FILES.some((f) => /\.(sol|vy)$/.test(f)), 'no smart-contract source');
  const c = SRC.map(code).join('\n');
  assert.ok(!/\b(mint|burn|deployToken|createToken|escrow|pool(ed)?Funds|treasury)\b/i.test(c), 'no token or pooled-funds code');
  assert.ok(!/\b(RELAYER_KEY|FACILITATOR_KEY|API_KEY|SECRET|process\.env)\b/.test(c), 'src never reads keys or the environment');
  assert.ok(/allowLive = false/.test(read(join(PKG, 'src/http-facilitator.mjs'))), 'the real facilitator client defaults to OFF');
  assert.ok(/liveSettlement = false/.test(read(join(PKG, 'src/ask402.mjs'))), 'the ask rail defaults to no live settlement');
});

test('L19 no auto-publish: nothing in the package pushes, deploys, posts or emails', () => {
  const c = [...SRC, ...TOOLS].map(code).join('\n');
  assert.ok(!/\b(git\s+push|wrangler|npm\s+publish|gh\s+release|sendmail|smtp|twitter|api\.telegram)\b/i.test(c), 'no publishing, posting or mail code');
  assert.ok(!/node:child_process/.test([...SRC].map(code).join('\n')), 'src never spawns processes');
});

test('the package keeps its promises about itself: zero runtime dependencies, Node ≥ 22.18, ESM', () => {
  const pkg = JSON.parse(read(join(PKG, 'package.json')));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.license, 'GPL-3.0-or-later');
  assert.match(pkg.engines.node, />=22\.18/);
  for (const f of JS.filter((x) => !/test\/|tools\/dev-/.test(x))) {
    const imports = [...read(f).matchAll(/^\s*(?:import|export)[^'"\n]*from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    for (const spec of imports) assert.ok(spec.startsWith('.') || spec.startsWith('node:'), `${rel(f)} imports a bare package: ${spec}`);
  }
  assert.ok(!existsSync(join(PKG, 'node_modules')), 'no node_modules');
  assert.ok(FILES.every((f) => statSync(f).size < 1_000_000), 'no file ≥ 1 MB (BUILD-RULES)');
  assert.ok(FILES.every((f) => !/(^|\/)\.env|\.key$|\.pem$/.test(f)), 'no key/env files');
});

test('every file extension in the package is one we expect (no stray binaries, no secrets-lookalikes)', () => {
  const ok = new Set(['.mjs', '.js', '.json', '.md', '.patch', '']);
  for (const f of FILES) assert.ok(ok.has(extname(f)) || /NOTICE$/.test(f), `unexpected file ${rel(f)}`);
  for (const f of FILES.filter((x) => /\.(mjs|js|json|md)$/.test(x))) {
    const t = read(f);
    assert.ok(!/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(t), `${rel(f)} holds a PEM key`);
    assert.ok(!/(?<![0-9a-fA-Fx])0x[0-9a-fA-F]{64}(?![0-9a-fA-F])\s*['"]?\s*[,}]?\s*\/\/\s*(private|secret)/i.test(t), `${rel(f)} labels a 32-byte value as a secret`);
  }
});
