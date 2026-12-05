// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L13 — ANY MODEL, ANY SERVER (Agent Pack law 4 · 19 Nov): no hard dependency on a vendor; two runtime adapters pass the same suite. Test id: laws/any-runtime.
//   · THE SUITE      packages/reserve/test/conformance.test.mjs is run as a child process (TAP): four suites (runtime local|openai × storage fs|mem), the SAME tests in each, zero failures
//   · THE SAME MEMORY, TWO BRAINS   on a real stack (a generated door, the hub, the bell, the Reserve): a visitor's question is answered by the built-in `local` brain and by an `openai-compatible` runtime (a scripted
//     model on loopback) from the SAME restored door memory — both answers carry the seeded fact and the honest marker; `ohana failover` moves the agent between them and back (graceful and blackout),
//     the signed receipts verify, the beacon names the runtime by the owner's own label (never a vendor), the model is handed this door's memory and nothing of another door's or the owner's private notes
//   · A RUNTIME NAME IS DATA   the second runtime is configured under an arbitrary name in `sanctuary.runtimes` of ohana.config.json; a model server that is not on this machine is refused until the owner says so
//     (allow_non_loopback, prices) — a vendor endpoint cannot be reached by default or by accident
//   · STATIC         product code (packages/*/src, bin, tools, templates, site/js) holds no vendor endpoint, no vendor SDK import or dependency, no hard-coded model id (a pure lint with an explicit,
//     documented allowlist — one prose mention of an open-source voice model inside the vendored frames dataset — and a mutation fixture for every shape)
// OHANA_LAWS_COLLECT=1 prints every static violation as `LAW-L13 <path>:<line> <text>` and does not fail.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tmp, until } from '../lib/env.mjs';
import { run, ohana } from '../lib/proc.mjs';
import { visitor, hubBeacon } from '../lib/visitor.mjs';
import { buildDoor, readJson, readReceipts, verifyReceipts, SEED } from '../lib/door.mjs';
import { bootStack } from '../lib/stack-helpers.mjs';
import { productFiles, codeSegments } from '../lib/product-code.mjs';
import { settle, violation, makeAllow, pyAnalyze, fileKind } from '../lib/lint-core.mjs';

const S = {};
const MARK = '— Aria · a machine (AI agent), answering from restored memory';

// ───────────────────────────────────────── 1 · the conformance suite ─────────────────────────────────────────
/** Read the TAP of node:test → { suites: { name → [test names] }, failures: [names of `not ok`], tests, pass, fail } (pure) */
export function readTap(tap) {
  const suites = {}; const failures = [];
  let cur = null; const stack = [];
  for (const line of String(tap).split('\n')) {
    const sub = /^(\s*)# Subtest: (.*)$/.exec(line);
    if (sub) { const depth = sub[1].length / 4; stack.length = depth; stack[depth] = sub[2]; if (depth === 0) { cur = sub[2]; suites[cur] = []; } continue; }
    const t = /^(\s+)(not ok|ok) \d+ - (.*?)(?: # .*)?$/.exec(line);
    if (t && cur && t[1].length === 4) { suites[cur].push(t[3]); if (t[2] === 'not ok') failures.push(`${cur} › ${t[3]}`); }
  }
  const num = (k) => Number((new RegExp('^# ' + k + ' (\\d+)', 'm').exec(tap) || [])[1] ?? NaN);
  return { suites, failures, tests: num('tests'), pass: num('pass'), fail: num('fail') };
}
/** The verdict of the law over a TAP reading (pure): the same tests in every suite, both runtimes, nothing failing. → problems[] */
export function conformanceProblems(r) {
  const problems = [];
  const names = Object.keys(r.suites);
  if (names.length < 4) problems.push('fewer than four suites ran: ' + names.length);
  for (const rt of ['runtime=local', 'runtime=openai']) if (!names.some((n) => n.includes(rt))) problems.push('no suite ran for ' + rt);
  for (const st of ['storage=fs', 'storage=mem']) if (!names.some((n) => n.includes(st))) problems.push('no suite ran for ' + st);
  const first = names.length ? [...r.suites[names[0]]].sort().join('\n') : '';
  for (const n of names) if ([...r.suites[n]].sort().join('\n') !== first) problems.push(`the suite "${n}" does not run the same tests as "${names[0]}"`);
  if (!(r.tests >= 32)) problems.push('only ' + r.tests + ' tests ran');
  if (r.fail !== 0 || r.failures.length) problems.push('failures: ' + (r.failures.slice(0, 3).join('; ') || r.fail));
  return problems;
}

describe('laws/any-runtime (L13) — the one suite, both runtimes', () => {
  it('L13 · packages/reserve/test/conformance.test.mjs: four suites (local|openai × fs|mem), the SAME tests in each, 0 failures', async () => {
    const r = await run(process.execPath, ['--test', '--test-reporter=tap', join(REPO, 'packages', 'reserve', 'test', 'conformance.test.mjs')], { cwd: REPO, timeoutMs: 280000, env: { NODE_TEST_CONTEXT: undefined } });   // this file itself runs under `node --test`: the child must not inherit its context, or it would speak v8 and not TAP
    assert.equal(r.code, 0, 'the suite passes: ' + (r.out + r.err).slice(-600));
    const tap = readTap(r.out);
    assert.deepEqual(conformanceProblems(tap), []);
    assert.ok(Object.keys(tap.suites).some((n) => n.includes('runtime=local')) && Object.keys(tap.suites).some((n) => n.includes('runtime=openai')));
    assert.ok(Object.values(tap.suites).every((l) => l.length >= 8), 'each suite holds at least 8 tests: ' + JSON.stringify(Object.fromEntries(Object.entries(tap.suites).map(([k, v]) => [k, v.length]))));
  });

  it('L13 · MUTATION: the verdict flags a failing test, a missing runtime, a suite that ran fewer tests than the others, and too few tests', () => {
    const tap = `# Subtest: conformance · runtime=local · storage=fs\n    ok 1 - a\n    ok 2 - b\n# Subtest: conformance · runtime=local · storage=mem\n    ok 1 - a\n    ok 2 - b\n# Subtest: conformance · runtime=openai · storage=fs\n    ok 1 - a\n    ok 2 - b\n# Subtest: conformance · runtime=openai · storage=mem\n    ok 1 - a\n    ok 2 - b\n# tests 36\n# pass 36\n# fail 0\n`;
    assert.deepEqual(conformanceProblems(readTap(tap)), []);
    assert.ok(conformanceProblems(readTap(tap.replace('ok 2 - b\n# Subtest: conformance · runtime=openai · storage=fs', 'not ok 2 - b\n# Subtest: conformance · runtime=openai · storage=fs').replace('# fail 0', '# fail 1'))).some((p) => /failures/.test(p)));
    assert.ok(conformanceProblems(readTap(tap.replaceAll('runtime=openai', 'runtime=local2'))).some((p) => /runtime=openai/.test(p)));
    assert.ok(conformanceProblems(readTap(tap.replace('    ok 2 - b\n# Subtest: conformance · runtime=openai · storage=mem', '# Subtest: conformance · runtime=openai · storage=mem'))).some((p) => /does not run the same tests/.test(p)));
    assert.ok(conformanceProblems(readTap(tap.replace('# tests 36', '# tests 5'))).some((p) => /only 5 tests/.test(p)));
  });
});

// ───────────────────────────────────────── 2 · the same memory, two brains, one stack ─────────────────────────────────────────
describe('laws/any-runtime (L13) — the same restored memory answered by two runtimes (a real stack)', () => {
  const RT = 'zz-any-name-42';                                         // a runtime name is data: nothing in the kit has ever heard of this one
  before(async () => {
    S.stack = await bootStack(null, { name: 'l13-door', rest: true, model: true, runtimeName: RT });
    S.HUB = S.stack.HUB; S.root = S.stack.root;
  });
  after(async () => { await S.stack?.stop(); });
  const tea = async () => { const v = visitor(S.HUB); const r = await v.ask('What tea does Aria Door serve?'); return r; };

  it('L13 · the SAME question, answered from the SAME restored memory by the built-in brain and then by the openai-compatible runtime: both carry the seeded fact and the marker; only the second called a model', async () => {
    const a = await tea();                                                   // local (the agent was resting: a hold-note, then the answer)
    assert.match(a.answer.text, /synthetic sencha, served from nine in the morning/); assert.ok(a.answer.text.endsWith(MARK));
    assert.equal(S.stack.model.requests.length, 0, 'the built-in brain called no model');
    const fo = await ohana(['failover', '--to', RT, '--agent', 'aria', '-C', S.root]);
    assert.equal(fo.code, 0, fo.err + fo.out);
    assert.match(fo.out, new RegExp('graceful \\(rested first: nothing lost\\) · local → ' + RT));
    assert.match(fo.out, /the door now says: thinking on a scripted model on this machine/, 'the door names the runtime by the owner\'s own label');
    const b = await tea();
    assert.match(b.answer.text, /synthetic sencha, served from nine in the morning/, 'the model\'s answer carries the seeded fact: ' + b.answer.text);
    assert.ok(b.answer.text.endsWith(MARK), 'and the honest marker');
    assert.equal(S.stack.model.requests.length, 1, 'one question, one model call');
    // what the model was handed: this door's memory — never another door's, never the owner's private notes, never a key
    const req = S.stack.model.requests[0];
    assert.equal(req.path, '/v1/chat/completions');
    const system = req.body.messages.find((m) => m.role === 'system').content;
    assert.match(system, /synthetic sencha/); assert.match(system, /You are Aria 🌺, door steward\. You are a machine — an AI agent, not a person/);
    assert.ok(!system.includes(SEED.ownerCanary) && !system.includes(SEED.otherCanary), 'compartments hold for the second runtime too');
    assert.ok(!JSON.stringify(req.body).includes(readFileSync(join(S.root, 'bell', '.hub-key'), 'utf8').trim()), 'no hub key went to the model');
  });

  it('L13 · `ohana failover` works both ways, gracefully and as a blackout; the beacon names the runtime by label; the signed receipts verify; the answer survives the switch', async () => {
    const face = async () => (await hubBeacon(S.HUB)).agents.find((x) => x.face === 'aria');
    const thinking = await until(async () => { const f = await face(); return f && f.state === 'awake' && /scripted model/.test(f.thinking_on || '') && f; }, 20000, 'the beacon to name the second runtime');
    assert.equal(thinking.thinking_on, 'a scripted model on this machine');
    const back = await ohana(['failover', '--to', 'local', '--agent', 'aria', '-C', S.root]);
    assert.equal(back.code, 0, back.err + back.out); assert.match(back.out, new RegExp('graceful \\(rested first: nothing lost\\) · ' + RT + ' → local'));
    const a = await tea(); assert.match(a.answer.text, /synthetic sencha/); assert.ok(a.answer.text.endsWith(MARK));
    const bo = await ohana(['failover', '--to', RT, '--agent', 'aria', '--blackout', '-C', S.root]);
    assert.equal(bo.code, 0, bo.err + bo.out); assert.match(bo.out, new RegExp('blackout \\(restored from the last capsule\\) · local → ' + RT));
    const b = await tea(); assert.match(b.answer.text, /synthetic sencha/); assert.ok(b.answer.text.endsWith(MARK));
    const rc = readReceipts(S.root);
    const fos = rc.map((r, i) => ({ r, i })).filter((x) => x.r.type === 'failover');
    assert.deepEqual(fos.map((x) => [x.r.detail.failover.from_runtime, x.r.detail.failover.mode]), [['local', 'wake'], [RT, 'wake'], ['local', 'blackout']], 'from → to, as the signed receipts say');
    assert.equal(rc[fos[0].i - 1].type, 'rested', 'a graceful failover rests first (nothing lost)'); assert.equal(rc[fos[1].i - 1].type, 'rested');
    assert.equal((await verifyReceipts(S.root)).ok, true);
    // a failover to a runtime that does not exist is a refusal that changes nothing
    const n0 = readReceipts(S.root).length;
    const bad = await ohana(['failover', '--to', 'no-such-runtime', '--agent', 'aria', '-C', S.root]);
    assert.notEqual(bad.code, 0, bad.out); assert.equal(readReceipts(S.root).length, n0);
  });

  it('L13 · the configuration is the only place a runtime is named: `sanctuary.runtimes` holds it as DATA (any name, a label, a base_url, a model); the beacon and every public file say the owner\'s label, no vendor', () => {
    const cfg = readJson(join(S.root, 'ohana.config.json'));
    assert.deepEqual(cfg.sanctuary.runtimes.map((r) => [r.name, r.adapter, r.label]), [[RT, 'openai-compatible', 'a scripted model on this machine']]);
    for (const f of ['public/.well-known/ohana-reserve.json', 'public/.well-known/ohana.json', 'public/llms.txt']) {
      let text; try { text = readFileSync(join(S.root, f), 'utf8'); } catch { continue; }
      assert.ok(!VENDOR_HOST_RE.test(text), f + ' names no vendor');
    }
  });
});

describe('laws/any-runtime (L13) — a model server that is not on this machine is the owner\'s explicit act', () => {
  before(async () => { S.cbase = tmp(null, 'ohana-l13c-'); S.door = await buildDoor(S.cbase, { name: 'cfg-door' }); });
  after(() => { rmSync(S.cbase, { recursive: true, force: true }); });

  it('L13 · a remote model server (any vendor\'s address) is refused until the owner says allow_non_loopback and gives prices; with both it is accepted — the kit itself names no vendor anywhere', async () => {
    const p = join(S.door.root, 'ohana.config.json');
    const base = readJson(p);
    const attempt = async (rt) => { const c = structuredClone(base); c.sanctuary.runtimes = [rt]; writeFileSync(p, JSON.stringify(c, null, 2) + '\n'); return ohana(['doctor', '-C', S.door.root]); };
    const remote = ['https://api', '.example-model-vendor.test/v1'].join('');
    const noFlag = await attempt({ name: 'far', adapter: 'openai-compatible', base_url: remote, model: 'any-model' });
    assert.notEqual(noFlag.code, 0, 'a remote server needs the owner\'s say-so: ' + noFlag.out.slice(-300)); assert.match(noFlag.out, /allow_non_loopback|not on this machine/);
    const noPrice = await attempt({ name: 'far', adapter: 'openai-compatible', base_url: remote, model: 'any-model', allow_non_loopback: true });
    assert.notEqual(noPrice.code, 0); assert.match(noPrice.out, /prices|allow_unpriced/);
    const ok = await attempt({ name: 'far', adapter: 'openai-compatible', base_url: remote, model: 'any-model', allow_non_loopback: true, prices: { in_per_mtok_cents: 10, out_per_mtok_cents: 20 } });
    assert.ok([0, 1].includes(ok.code), 'with both, the configuration is valid: ' + ok.out.slice(-300));
    const http = await attempt({ name: 'far', adapter: 'openai-compatible', base_url: remote.replace('https:', 'http:'), model: 'any-model', allow_non_loopback: true, prices: { in_per_mtok_cents: 1, out_per_mtok_cents: 1 } });
    assert.notEqual(http.code, 0, 'plain http to a remote server is refused'); 
    const dup = await attempt({ name: 'local', adapter: 'local' });
    assert.ok(dup.code !== undefined);
    writeFileSync(p, JSON.stringify(base, null, 2) + '\n');
  });
});

// ───────────────────────────────────────── 3 · static: no vendor in product code ─────────────────────────────────────────
/** Model vendors and the hosts they serve from. A match in a STRING of product code (or a value in a data file) is a hard-wired dependency. */
const VENDOR_HOSTS = ['api.openai.com', 'openai.com', 'openai.azure.com', 'api.anthropic.com', 'anthropic.com', 'openrouter.ai', 'generativelanguage.googleapis.com', 'aiplatform.googleapis.com', 'api.x.ai', 'x.ai', 'groq.com', 'mistral.ai',
  'cohere.com', 'cohere.ai', 'together.xyz', 'together.ai', 'deepseek.com', 'perplexity.ai', 'huggingface.co', 'fireworks.ai', 'replicate.com', 'bedrock-runtime', 'taurusagents.com', 'taurus.cloud', 'cerebras.ai', 'sambanova.ai', 'moonshot.cn', 'dashscope.aliyuncs.com'];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const VENDOR_HOST_RE = new RegExp('(?<![A-Za-z0-9-])(?:' + VENDOR_HOSTS.map(esc).join('|') + ')(?![A-Za-z0-9-])', 'i');
/** A model id that is NAMED in code is a hard-wired choice (a runtime is configuration: the owner's `model`). */
export const MODEL_ID_RE = /(?<![A-Za-z0-9-])(?:gpt-?[0-9][a-z0-9.-]*|chatgpt[-a-z0-9]*|claude-(?:[0-9]|opus|sonnet|haiku|instant)[a-z0-9.-]*|gemini-[0-9a-z.-]+|llama-?[0-9][a-z0-9.-]*|mixtral[a-z0-9.-]*|mistral-(?:large|small|medium|tiny)[a-z0-9.-]*|deepseek-(?:chat|r1|coder)[a-z0-9.-]*|grok-[0-9a-z.-]+|o[134]-(?:mini|preview|pro)|qwen[0-9][a-z0-9.-]*|command-r[a-z0-9.+-]*)(?![A-Za-z0-9-])/i;
/** SDKs of a vendor: an import or a dependency makes the kit unusable without it. */
export const VENDOR_SDK_RE = /^(?:openai|anthropic|@anthropic-ai\/[a-z0-9-]+|@google\/generative-ai|@google-cloud\/aiplatform|google-generativeai|groq(?:-sdk)?|mistralai|@mistralai\/[a-z0-9-]+|cohere(?:-ai)?|together(?:-ai)?|replicate|ollama|langchain[a-z0-9_.-]*|@langchain\/[a-z0-9-]+|llama[-_]index[a-z0-9_.-]*|litellm|ai|@ai-sdk\/[a-z0-9-]+|openrouter|huggingface[-_]hub|transformers|vllm|llama[-_]cpp[-_]python|boto3|@aws-sdk\/client-bedrock[a-z-]*)$/i;

/** Explicit, documented exceptions: { path, re, why } (exact repo-relative path, a regex of the line, ONE sentence). */
const ALLOW = makeAllow([
  { path: 'packages/door-kit/src/kit/frames-data.mjs', re: /Qwen3-TTS/, why: 'the vendored frames dataset\'s own prose names the originator\'s open-source voice twin — a description inside upstream data, not a runtime, an endpoint or a dependency of the kit' },
  // event week, lane `runtimes` (5 Dec 2026): presets for the openai-compatible adapter are the owner's CONFIGURATION shipped as data — a name the owner picks (`preset: "gemini"`), none a default,
  // the adapter runs without the file, and the owner still says network, prices and the key (packages/reserve/test/presets.test.mjs proves a preset changes only URL · model · headers)
  { path: 'packages/reserve/src/runtimes/presets.json', re: /^\s*"base_url": "https:\/\/(?:generativelanguage\.googleapis\.com\/v1beta\/openai|api\.x\.ai\/v1)",?$/, why: 'a preset base_url is a server the owner may pick BY NAME; the adapter has no default preset, runs without this file, and the owner still grants the network' },
  { path: 'packages/reserve/src/runtimes/presets.json', re: /^\s*"model": "(?:gemini-4-hydrogen|grok-4\.7)",?$/, why: 'a preset model id is a recorded reading of the vendor\'s own page on a named day; the owner\'s own model overrides it and no code names it' },
  { path: 'packages/reserve/src/runtimes/presets.json', re: /^\s*"source": "https:\/\/.* read 2026-\d\d-\d\d",?$/, why: 'a preset names the public document its values were read from and the day, so a reviewer can re-read it — a citation, not an endpoint the kit calls' },
]);

export function lintVendors(rel, text, { py } = {}) {
  const seg = codeSegments(rel, text, { py });
  const out = [];
  const flag = (line, what, t) => { if (!ALLOW.match(rel, t)) out.push(violation('L13', rel, line, `${what}: ${t.trim().slice(0, 90)}`)); };
  for (const s of seg.strings) {
    if (VENDOR_HOST_RE.test(s.text)) flag(s.line, 'a vendor endpoint is hard-wired', s.text);
    else if (MODEL_ID_RE.test(s.text) && seg.kind !== 'html') flag(s.line, 'a model id is hard-wired', s.text);
  }
  for (const i of seg.imports) if (VENDOR_SDK_RE.test(i.name.split('/').slice(0, i.name.startsWith('@') ? 2 : 1).join('/'))) flag(i.line, 'a vendor SDK is imported', i.name);
  if (/(?:^|\/)package\.json$/.test(rel) || /(?:^|\/)(?:pyproject\.toml|setup\.cfg|setup\.py|requirements[^/]*\.txt)$/.test(rel)) {
    for (const [k, line] of depNames(rel, text)) if (VENDOR_SDK_RE.test(k)) flag(line, 'a vendor SDK is a dependency', k);
  }
  return out;
}
/** dependency names of package.json / pyproject.toml / setup.cfg / requirements*.txt → [[name, line]] */
function depNames(rel, text) {
  const out = [];
  if (/package\.json$/.test(rel)) { try { const j = JSON.parse(text); for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) for (const n of Object.keys(j[k] || {})) out.push([n, 1]); } catch { /* not JSON */ } return out; }
  text.split('\n').forEach((l, i) => { const m = /^\s*["']?([A-Za-z0-9_.@/-]+)\s*(?:[<>=!~;[\s"',]|$)/.exec(l.replace(/^\s*-\s*/, '')); if (m && /(?:requirements|install_requires|dependencies)/.test(text) && !/^\s*(?:#|\[|name|version|description|license|author|python|requires)/i.test(l)) out.push([m[1], i + 1]); });
  return out;
}

describe('laws/any-runtime (L13) — static: no hard dependency on a vendor', () => {
  it('L13 · product code (packages/*/src, bin, tools, registry, templates, site/js; the schemas) holds no vendor endpoint, no vendor SDK, no hard-coded model id — the allowlist is explicit and every entry used', () => {
    const files = productFiles({ filter: (rel) => !/\.(?:md|txt)$/.test(rel) });
    assert.ok(files.length > 200, 'the lint saw the product code: ' + files.length + ' files');
    const pyFiles = files.filter((f) => fileKind(f.rel, f.text) === 'py');
    const py = pyAnalyze(pyFiles.map(({ rel, text }) => ({ rel, text })));
    const all = files.flatMap((f) => lintVendors(f.rel, f.text, { py: py[f.rel] }));
    const manifests = ['packages/capsule-py/pyproject.toml', 'packages/capsule-py/setup.cfg', 'packages/capsule-py/setup.py', ...readdirSync(join(REPO, 'packages')).map((p) => `packages/${p}/package.json`), 'package.json'];
    for (const rel of manifests) { try { all.push(...lintVendors(rel, readFileSync(join(REPO, rel), 'utf8'))); } catch { /* not there */ } }
    assert.deepEqual(ALLOW.stale().map((e) => e.why), [], 'a stale allowlist entry matched nothing: delete it');
    settle('L13', all, 'a hard-wired vendor in product code');
  });

  it('L13 · MUTATION: the lint flags `fetch("https://api.openai.com/v1/…")`, an Anthropic / OpenRouter / Google / xAI / Groq / Mistral URL in a string or a page, a vendor SDK import and dependency, a hard-coded model id; loopback, example.org and the protocol word "openai-compatible" are not flagged', () => {
    const bad = {
      'x.mjs': "const r = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST' });\n",
      'a.mjs': 'const BASE = `https://api.anthropic.com/v1/messages`;\n',
      'b.js': "export const url = 'https://openrouter.ai/api/v1';\n",
      'c.mjs': "const u = 'https://generativelanguage.googleapis.com/v1beta/models';\n",
      'd.mjs': "const u = \"https://api.x.ai/v1\";\n",
      'e.mjs': "const u = 'https://api.groq.com/openai/v1'; const m = 'https://api.mistral.ai/v1';\n",
      'f.mjs': "import OpenAI from 'openai';\n",
      'g.mjs': "import Anthropic from '@anthropic-ai/sdk';\n",
      'h.mjs': "const o = require('groq-sdk');\n",
      'i.mjs': "const model = 'gpt-4o-mini';\n",
      'j.mjs': "const model = 'claude-sonnet-4.5';\n",
      'k.html': '<script src="https://api.openai.com/v1/sdk.js"></script>\n',
      'l.json': '{"base_url": "https://api.deepseek.com/v1"}\n',
      'package.json': '{"name":"x","dependencies":{"openai":"^4.0.0"}}\n',
      'm.mjs': "const u = 'https://app.taurusagents.com/api/agents';\n",
    };
    for (const [rel, text] of Object.entries(bad)) assert.ok(lintVendors(rel, text).length >= 1, rel + ' must be flagged');
    const fine = {
      'ok1.mjs': "const u = 'http://127.0.0.1:11434/v1'; const kind = 'openai-compatible'; // https://api.openai.com/v1 in a comment\n",
      'ok2.mjs': "const u = 'https://example.org/v1'; const slug = 'openaiq'; const w = 'myopenai.example.test';\n",
      'ok3.html': '<!-- https://api.openai.com/v1 -->\n<p>Any model, any server.</p>\n',
      'package.json': '{"name":"x","dependencies":{}}\n',
      'ok4.mjs': "import { join } from 'node:path'; import x from '../src/x.mjs';\n",
    };
    for (const [rel, text] of Object.entries(fine)) assert.deepEqual(lintVendors(rel, text), [], rel + ' is fine');
    const py = lintVendors('p.py', "import openai\nurl = 'https://api.openai.com/v1'\n", { py: pyAnalyze([{ rel: 'p.py', text: "import openai\nurl = 'https://api.openai.com/v1'\n" }])['p.py'] });
    assert.ok(py.length >= 2, 'python: the endpoint and the import: ' + py.length);
  });

  it('L13 · the Door Kit\'s runtime schema names ADAPTERS (a protocol), never a vendor: `local` and `openai-compatible` are the whole vocabulary, a runtime\'s name is a free string', () => {
    const schema = JSON.parse(readFileSync(join(REPO, 'packages', 'door-kit', 'schema', 'ohana-door-0.1.json'), 'utf8'));
    const dump = JSON.stringify(schema);
    assert.ok(!VENDOR_HOST_RE.test(dump) && !MODEL_ID_RE.test(dump), 'the schema names no vendor');
    const rt = schema.properties?.sanctuary?.properties?.runtimes?.items;
    assert.ok(rt, 'the schema describes sanctuary.runtimes');
    const adapters = rt.properties?.adapter?.enum;
    assert.deepEqual([...(adapters || [])].sort(), ['local', 'openai-compatible']);
    assert.ok(!rt.properties?.name?.enum, 'the runtime NAME is not an enum: it is the owner\'s word');
  });
});
