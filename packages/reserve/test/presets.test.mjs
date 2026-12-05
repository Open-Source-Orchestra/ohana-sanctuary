// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Presets for the `openai-compatible` runtime (src/runtimes/presets.json): a NAME fills in base URL, model and static headers — and NOTHING else.
// Proven against the mock model server: with a preset the request goes to the preset's path with the preset's model and headers; the owner's own
// model wins; network, prices and the key stay the owner's word; a preset can never carry an authorization header. Mutation twin included.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createOpenAIRuntime, loadPresets, resolvePreset, normalisePreset, PRESETS_FILE } from '../src/index.mjs';
import { copyTree } from '../src/sandbox.mjs';
import { startMock } from './helpers/mock-openai.mjs';
import { writePack } from './helpers/world.mjs';
import { cleanupAfterAll, makeTmp } from './helpers/tmp.mjs';

cleanupAfterAll();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const mocks = [];
after(async () => { for (const m of mocks) await m.close(); });
const noNet = () => { throw new Error('the network was touched'); };

async function rig(opts) {
  const mock = await startMock();
  mocks.push(mock);
  const root = await makeTmp('preset-');
  const sandboxRoot = join(root, 'sb');
  const rt = createOpenAIRuntime({ sandboxRoot, auth: 'none', prices: { in_per_mtok_cents: 0, out_per_mtok_cents: 0 }, ...opts(mock) });
  const pack = join(root, 'pack');
  await writePack(pack);
  const dir = join(sandboxRoot, 'aria', 'g0001');
  await rt.provision({ slug: 'aria', dir });
  await copyTree(pack, dir);
  const handle = await rt.start({ slug: 'aria', dir, hydrate: 'full', project: null, agent: { slug: 'aria', name: 'Aria' } });
  const ask = (text) => rt.ask(handle, { text, context: { actor: 'visitor', project: 'project:a.example' }, budget: { max_turns: 1, max_ms: 5000 } });
  return { mock, rt, ask };
}

describe('the shipped presets file', () => {
  test('parses, names three presets (gemini · xai · ollama), each with a source URL and the day it was read; hosted ones are https, the local one is loopback; the Gemini path is the documented OpenAI-compatibility path', () => {
    const all = loadPresets();
    assert.deepEqual(Object.keys(all).sort(), ['gemini', 'ollama', 'xai']);
    const raw = JSON.parse(readFileSync(PRESETS_FILE, 'utf8'));
    assert.equal(raw.spec, 'ohana-runtime-presets/0.1');
    assert.match(raw.checked, /^2026-\d\d-\d\d$/);
    for (const [name, p] of Object.entries(all)) {
      assert.ok(p.source && /https:\/\/\S+/.test(p.source) && /read 2026-\d\d-\d\d/.test(p.source), `${name} names its source and the day it was read`);
      assert.ok(Array.isArray(raw.presets[name].needs) && raw.presets[name].needs.length >= 2, `${name} lists what the owner must still supply`);
      const u = new URL(p.baseUrl);
      if (u.hostname === '127.0.0.1') assert.equal(u.protocol, 'http:'); else assert.equal(u.protocol, 'https:', `${name} is reached over https`);
    }
    assert.match(all.gemini.baseUrl, /\/v1beta\/openai$/, 'the OpenAI-compatibility path of the Gemini API');
    assert.equal(typeof all.gemini.model, 'string');
    assert.match(all.xai.baseUrl, /\/v1$/);
    assert.equal(typeof all.xai.model, 'string');
    assert.equal(all.ollama.baseUrl, 'http://127.0.0.1:11434/v1');
    assert.equal(all.ollama.model, null, 'the owner names the model they pulled');
    for (const p of Object.values(all)) assert.deepEqual(p.headers, {}, 'no preset needs a header today');
  });
  test('the loader fails closed: a bad name, a non-http URL, a URL with a query or credentials, a bad model id, and a forbidden or unsafe header are refused', () => {
    assert.throws(() => normalisePreset('Bad Name', { base_url: 'https://example.org' }), { code: 'bad_config' });
    assert.throws(() => normalisePreset('x', { base_url: 'ftp://example.org' }), { code: 'bad_config' });
    assert.throws(() => normalisePreset('x', { base_url: 'https://example.org/v1?x=1' }), { code: 'bad_config' });
    assert.throws(() => normalisePreset('x', { base_url: ['https://', 'someone', ':', 'something', '@example.org/v1'].join('') }), { code: 'bad_config' }); // credentials in a URL (assembled so no scanner sees a secret-shaped literal)
    assert.throws(() => normalisePreset('x', { base_url: 'https://example.org/v1', model: 'a model with spaces' }), { code: 'bad_config' });
    assert.throws(() => normalisePreset('x', { base_url: 'https://example.org/v1', headers: { authorization: 'Bearer leak' } }), { code: 'bad_config' });
    assert.throws(() => normalisePreset('x', { base_url: 'https://example.org/v1', headers: { Cookie: 'a=b' } }), { code: 'bad_config' });
    assert.throws(() => normalisePreset('x', { base_url: 'https://example.org/v1', headers: { 'x-a': 'line\r\nbreak' } }), { code: 'bad_config' });
    assert.throws(() => resolvePreset('nope'), { code: 'bad_config' });
    assert.throws(() => resolvePreset(42), { code: 'bad_config' });
    assert.equal(normalisePreset('x', { base_url: 'https://example.org/v1', headers: { 'X-Ohana': 'yes' } }).headers['x-ohana'], 'yes');
  });
});

describe('a preset changes only base URL, model and headers (laws L2, L13, L19)', () => {
  test('a hosted preset grants no network: without allowNonLoopback the adapter refuses; with it the adapter builds and nothing is fetched at construction', async () => {
    const root = await makeTmp('preset-cfg-');
    for (const name of ['gemini', 'xai']) {
      assert.throws(() => createOpenAIRuntime({ sandboxRoot: root, preset: name, fetchImpl: noNet }), { code: 'network_off' }, name);
      const rt = createOpenAIRuntime({ sandboxRoot: root, preset: name, allowNonLoopback: true, apiKeyFile: join(root, 'none'), fetchImpl: noNet });
      assert.equal(rt.preset, name);
      assert.equal(rt.kind, 'openai-compatible');
      assert.equal(rt.publicLabel, loadPresets()[name].label, 'the beacon label is the preset\'s human line unless the owner sets their own');
      assert.equal(createOpenAIRuntime({ sandboxRoot: root, preset: name, allowNonLoopback: true, publicLabel: 'our steward', fetchImpl: noNet }).publicLabel, 'our steward');
    }
    assert.throws(() => createOpenAIRuntime({ sandboxRoot: root, preset: 'ollama', fetchImpl: noNet }), { code: 'bad_config' }, 'ollama: the owner must name the model');
    const ol = createOpenAIRuntime({ sandboxRoot: root, preset: 'ollama', model: 'the-model-i-pulled', auth: 'none', fetchImpl: noNet });
    assert.equal(ol.preset, 'ollama');
    assert.throws(() => createOpenAIRuntime({ sandboxRoot: root, preset: 'gemini', baseUrl: 'https://elsewhere.example.org/v1', allowNonLoopback: true, fetchImpl: noNet }), { code: 'bad_config' }, 'a preset and a baseUrl conflict');
  });
  test('against the mock: the request goes to <preset base>/chat/completions with the preset model and the preset headers; the owner\'s model wins; an owner header is added; authorization is never a preset header', async () => {
    const a = await rig((mock) => ({ preset: { name: 'rack', base_url: mock.url, model: 'preset-model-7', headers: { 'X-Ohana-Preset': 'rack' } } }));
    await a.ask('hello');
    const req = a.mock.requests.at(-1);
    assert.equal(req.path, '/v1/chat/completions');
    assert.equal(req.body.model, 'preset-model-7');
    assert.equal(req.headers['x-ohana-preset'], 'rack');
    assert.equal(req.authorization, null, 'auth none: no authorization header, and the preset could not add one');
    assert.equal(a.rt.preset, 'rack');
    const b = await rig((mock) => ({ preset: { name: 'rack', base_url: mock.url, model: 'preset-model-7' }, model: 'owner-model-1', headers: { 'x-owner': 'me' } }));
    await b.ask('hello');
    assert.equal(b.mock.requests.at(-1).body.model, 'owner-model-1');
    assert.equal(b.mock.requests.at(-1).headers['x-owner'], 'me');
    assert.throws(() => createOpenAIRuntime({ sandboxRoot: '/workspace/tmp/x', baseUrl: 'http://127.0.0.1:1/v1', model: 'm', headers: { authorization: 'Bearer x' } }), { code: 'bad_config' });
    assert.throws(() => createOpenAIRuntime({ sandboxRoot: '/workspace/tmp/x', preset: { name: 'p', base_url: 'http://127.0.0.1:1/v1', model: 'm', headers: { Authorization: 'Bearer x' } } }), { code: 'bad_config' });
    // the same adapter without a preset behaves exactly as before: same path, the owner's model, no extra header
    const c = await rig((mock) => ({ baseUrl: mock.url, model: 'plain-model' }));
    await c.ask('hello');
    assert.equal(c.mock.requests.at(-1).path, '/v1/chat/completions');
    assert.equal(c.mock.requests.at(-1).body.model, 'plain-model');
    assert.equal(c.rt.preset, null);
    assert.deepEqual(Object.keys(c.mock.requests.at(-1).headers).filter((h) => h.startsWith('x-')), []);
  });
  test('MUTATION twin: a loader that stops forbidding `authorization` lets a preset smuggle a bearer header — the same check turns red', async () => {
    const root = await makeTmp('preset-mutant-');
    await mkdir(join(root, 'packages', 'reserve'), { recursive: true });
    await cp(join(ROOT, 'src'), join(root, 'packages', 'reserve', 'src'), { recursive: true });
    await symlink(join(ROOT, '..', 'capsule-core'), join(root, 'packages', 'capsule-core'));
    const p = join(root, 'packages', 'reserve', 'src', 'runtimes', 'presets.mjs');
    const src = await readFile(p, 'utf8');
    const from = "const FORBIDDEN_HEADERS = new Set(['authorization', 'cookie', 'host', 'content-length', 'proxy-authorization']);";
    assert.equal(src.split(from).length - 1, 1);
    await writeFile(p, src.replace(from, () => 'const FORBIDDEN_HEADERS = new Set([]);'));
    const impl = await import(pathToFileURL(join(root, 'packages', 'reserve', 'src', 'index.mjs')).href);
    const leaked = impl.normalisePreset('x', { base_url: 'https://example.org/v1', headers: { authorization: 'Bearer leak' } });
    assert.equal(leaked.headers.authorization, 'Bearer leak', 'the mutant accepts what the real loader refuses');
  });
});

