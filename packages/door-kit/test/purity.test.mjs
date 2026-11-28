// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The architecture rule (sysadmin, 28 Nov): src/kit/*.mjs is PURE so the browser wizard can import the very same generators —
// no node: imports, no fs/process/path/Buffer, no clock, no randomness, no network, no TextEncoder/crypto behind our back.
// Proven twice: statically (banned tokens, closed import graph) and dynamically (the whole kit is bundled by a tiny bundler and run in a
// vm context that has NO Node and NO web globals — only the language's own built-ins — and must give byte-identical results).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { PKG } from './helpers.mjs';
import { buildKit } from '../src/kit/build.mjs';
import { buildDoctorChecks } from '../src/kit/doctor.mjs';
import { makeConfig } from '../src/kit/config.mjs';
import { starterSiteFiles } from '../src/kit/starter.mjs';
import { patchHtml, frameTag } from '../src/kit/html.mjs';

const KIT = join(PKG, 'src', 'kit');
const files = readdirSync(KIT).filter((f) => f.endsWith('.mjs')).sort();
const src = (f) => readFileSync(join(KIT, f), 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;,{}()])\/\/.*$/gm, '$1');

const BANNED = [
  [/\bfrom\s+['"]node:/, 'node: import'], [/\brequire\s*\(/, 'require'], [/\bimport\s*\(/, 'dynamic import'], [/\bprocess\b/, 'process'], [/\bBuffer\b/, 'Buffer'],
  [/\bglobalThis\b/, 'globalThis'], [/\bTextEncoder\b|\bTextDecoder\b/, 'TextEncoder/Decoder'], [/\bcrypto\b/, 'crypto'], [/\bDate\b/, 'Date (no clock: dates are injected)'],
  [/\bMath\.random\b/, 'Math.random'], [/\bfetch\s*\(/, 'fetch'], [/\bXMLHttpRequest\b|\bWebSocket\b/, 'network'], [/\bwindow\b|\bdocument\b|\blocalStorage\b|\bnavigator\b/, 'DOM'],
  [/\bsetTimeout\b|\bsetInterval\b|\bsetImmediate\b/, 'timers'], [/\bconsole\b/, 'console'], [/\bnew\s+URL\b|\bURL\s*\.|\bURLSearchParams\b/, 'URL (not a language built-in)'], [/\bstructuredClone\b/, 'structuredClone'], [/\beval\s*\(|new\s+Function\b/, 'eval'],
];

test('static: no kit module touches Node, the clock, randomness, the network, the DOM or the console', () => {
  assert.ok(files.length >= 20, 'the kit has its modules: ' + files.join(' '));
  for (const f of files) {
    if (f === 'frames-data.mjs') { assert.ok(!/\bimport\b/.test(src(f)), 'generated data: no imports'); continue; } // data, not code (its strings mention windows and documents)
    const code = stripComments(src(f));
    for (const [rx, what] of BANNED) assert.ok(!rx.test(code), f + ' uses ' + what);
  }
});

test('static: every import is a sibling of src/kit/ — the import graph is closed (copy the folder anywhere and it still loads)', () => {
  for (const f of files) {
    for (const m of src(f).matchAll(/(?:^|\n)\s*(?:import|export)\b[^;'"]*?from\s+['"]([^'"]+)['"]/g)) {
      assert.match(m[1], /^\.\/[a-z0-9-]+\.mjs$/, f + ' imports ' + m[1]);
      assert.ok(files.includes(m[1].slice(2)), f + ' imports a module that is not in src/kit/: ' + m[1]);
    }
  }
});

test('static: the public surface is documented — every export of index.mjs appears in API.md', () => {
  const idx = src('index.mjs');
  const api = readFileSync(join(PKG, 'API.md'), 'utf8');
  const names = new Set();
  for (const m of idx.matchAll(/export\s*\{([^}]+)\}/g)) for (const n of m[1].split(',')) names.add(n.trim().split(/\s+as\s+/).pop());
  assert.ok(names.size > 40);
  const undocumented = [...names].filter((n) => n && !api.includes(n));
  assert.deepEqual(undocumented, [], 'document these in API.md');
});

// ── dynamic: bundle src/kit/*.mjs into ONE script and run it with nothing but the language's own built-ins ──────────────────────
function bundle() {
  const order = []; const seen = new Set();
  const visit = (f) => {
    if (seen.has(f)) return; seen.add(f);
    for (const m of src(f).matchAll(/(?:^|\n)\s*(?:import|export)\b[^;'"]*?from\s+'\.\/([a-z0-9-]+\.mjs)'/g)) visit(m[1]);
    order.push(f);
  };
  visit('index.mjs');
  let out = 'const __m = {};\n';
  for (const f of order) {
    const exported = [];
    let code = src(f);
    code = code.replace(/^import\s*\{([^}]*)\}\s*from\s*'\.\/([a-z0-9-]+\.mjs)';?\s*$/gm, (m, names, mod) => 'const {' + names.replace(/\bas\b/g, ':') + '} = __m[' + JSON.stringify(mod) + '];');
    code = code.replace(/^export\s+\*\s+from\s*'\.\/([a-z0-9-]+\.mjs)';?\s*$/gm, (m, mod) => '__reexport(__exports, __m[' + JSON.stringify(mod) + ']);');
    code = code.replace(/^export\s*\{([^}]*)\}\s*from\s*'\.\/([a-z0-9-]+\.mjs)';?\s*$/gm, (m, names, mod) => names.split(',').map((n) => n.trim()).filter(Boolean).map((n) => { const [a, b] = n.split(/\s+as\s+/); return '__exports.' + (b || a) + ' = __m[' + JSON.stringify(mod) + '].' + a + ';'; }).join('\n'));
    code = code.replace(/^export\s+(?:async\s+)?(function|const|let|class)\s+([A-Za-z0-9_$]+)/gm, (m, kind, name) => { exported.push(name); return m.replace(/^export\s+/, ''); });
    out += '__m[' + JSON.stringify(f) + '] = (() => {\nconst __exports = {};\nconst __reexport = (t, s) => { for (const k of Object.keys(s)) t[k] = s[k]; };\n' + code + '\n' + exported.map((n) => '__exports.' + n + ' = ' + n + ';').join('\n') + '\nreturn __exports;\n})();\n';
  }
  return out + 'globalThis.__kit = __m["index.mjs"];\n';
}

test('dynamic: the whole kit, bundled and run in a context with NO Node and NO web globals, produces byte-identical output', () => {
  const sandbox = createContext({});
  // (V8 gives every context an inert `console`; everything Node or the web adds is absent)
  assert.equal(runInContext('typeof process + typeof require + typeof Buffer + typeof TextEncoder + typeof URL + typeof crypto + typeof fetch + typeof window + typeof setTimeout + typeof structuredClone', sandbox), 'undefined'.repeat(10));
  runInContext(bundle(), sandbox, { filename: 'door-kit-bundle.js' });
  const raw = makeConfig({ site: { name: 'Alex Door', origin: 'https://alex.example.org' }, owner: { name: 'Alex', wallets: { evm: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' } }, agents: [{ slug: 'aria', name: 'Aria' }] });
  const existing = new Map(starterSiteFiles({ name: 'Alex Door' }));
  const real = buildKit(raw, { level: 2, existing, today: '2026-11-28' });
  assert.equal(real.ok, true);
  sandbox.__inputConfig = JSON.stringify(raw);
  sandbox.__inputFiles = JSON.stringify([...existing]);
  const out = JSON.parse(runInContext(`
    (() => {
      const K = globalThis.__kit;
      const b = K.buildKit(JSON.parse(__inputConfig), { level: 2, existing: new Map(JSON.parse(__inputFiles)), today: '2026-11-28' });
      const state = K.applyFiles(new Map(JSON.parse(__inputFiles)), b.files);
      const doc = K.buildDoctorChecks(state, { today: '2026-11-28' });
      return JSON.stringify({ ok: b.ok, files: [...b.files], notes: b.notes, doctor: doc.map((d) => [d.id, d.status]), sha: K.sha256Hex('abc'), keccak: K.keccak256Hex(''), eip55: K.isChecksumAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'), patched: K.patchHtml('<html><body></body></html>', { block: K.frameTag({ src: '/f.js', dataset: '/d.json' }) }) });
    })()`, sandbox));
  assert.equal(out.ok, true);
  assert.deepEqual(out.files, [...real.files]);
  assert.deepEqual(out.notes, real.notes);
  const state = new Map([...existing]); for (const [p, c] of real.files) state.set(p, c);
  assert.deepEqual(out.doctor, buildDoctorChecks(state, { today: '2026-11-28' }).map((d) => [d.id, d.status]));
  assert.ok(out.doctor.every(([, s]) => s !== 'fail'), JSON.stringify(out.doctor));
  assert.equal(out.sha, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(out.keccak, 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(out.eip55, true);
  assert.equal(out.patched, patchHtml('<html><body></body></html>', { block: frameTag({ src: '/f.js', dataset: '/d.json' }) }));
});
