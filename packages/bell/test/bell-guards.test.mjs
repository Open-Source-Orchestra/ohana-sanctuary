// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Fail-closed guards: keys come from 0600 files only; the config is strict; a key never crosses the network in clear or lands in argv, an
// error or a log; the CLI refuses secrets in arguments. (The loopback bind guard of the hub lives in hub-local.test.mjs.)
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readKeyFile, readKeyFd } from '../src/keyfile.mjs';
import { parseConfig, loadConfigFile } from '../src/config.mjs';
import { DEFAULT_CAPS } from '../src/limits.mjs';
import { createHubClient } from '../src/hub-client.mjs';
import { isSafeHubUrl, randomHex } from '../src/util.mjs';
import { makeRig } from './rig.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BIN = join(HERE, '..', 'bin', 'bell.mjs');
const TMP = existsSync('/workspace/tmp') ? '/workspace/tmp' : '/tmp';
let dirs = [], rig;
const tmp = () => { const d = mkdtempSync(join(TMP, 'bell-guard-')); dirs.push(d); return d; };
afterEach(async () => { await rig?.cleanup(); rig = null; for (const d of dirs) rmSync(d, { recursive: true, force: true }); dirs = []; });
const keyAt = (dir, mode, content = randomHex(32) + '\n') => { const p = join(dir, 'k-' + mode.toString(8)); writeFileSync(p, content); chmodSync(p, mode); return p; };

describe('key files · 0600 or nothing', () => {
  // the property, as a checker: a loose key file is REFUSED and its content never appears in the refusal
  const refuses = (read, file, secret) => assert.throws(() => read(file), (e) => e.code === 'E_KEY_PERMS' && !String(e.message).includes(secret), 'must refuse ' + file);

  it('KF1 mode 600 (or tighter) is read, trimmed; 644, 640, 604, 660, 666, 700 and 601 are refused with the path and mode — never the content', () => {
    const d = tmp(); const secret = randomHex(32);
    assert.equal(readKeyFile(keyAt(d, 0o600, secret + '\n\n')), secret);
    assert.equal(readKeyFile(keyAt(d, 0o400, secret)), secret, 'read-only for the owner is tighter, so fine');
    for (const m of [0o644, 0o640, 0o604, 0o660, 0o666, 0o700, 0o601]) {
      const f = keyAt(d, m, secret);
      refuses(readKeyFile, f, secret);
      assert.throws(() => readKeyFile(f), (e) => e.message.includes(f) && e.message.includes(m.toString(8)));
    }
  });
  it('KF2 MUTATION CHECK: a naive reader accepts the 0644 file — the same checker fails on it, so KF1 proves the guard, not the file system', () => {
    const d = tmp(); const secret = randomHex(32);
    const naive = (f) => readFileSync(f, 'utf8').trim();
    assert.throws(() => refuses(naive, keyAt(d, 0o644, secret), secret), /must refuse|Missing expected exception/);
  });
  it('KF3 symlinks, directories, missing files, short keys and keys with whitespace are all refused', () => {
    const d = tmp();
    const good = keyAt(d, 0o600);
    symlinkSync(good, join(d, 'link'));
    assert.throws(() => readKeyFile(join(d, 'link')), (e) => e.code === 'E_KEY_PERMS', 'a symlink is not followed');
    mkdirSync(join(d, 'dir'), { mode: 0o700 });
    assert.throws(() => readKeyFile(join(d, 'dir')), (e) => ['E_KEY_PERMS', 'E_KEY_MISSING'].includes(e.code));
    assert.throws(() => readKeyFile(join(d, 'nope')), (e) => e.code === 'E_KEY_MISSING');
    assert.throws(() => readKeyFile(keyAt(d, 0o600, 'short\n')), (e) => e.code === 'E_KEY_SHORT');
    const ws = join(d, 'ws'); writeFileSync(ws, 'abcdefghij klmnopqrstuvwxyz\n', { mode: 0o600 });
    assert.throws(() => readKeyFile(ws), (e) => e.code === 'E_KEY_FORMAT');
    const big = join(d, 'big'); writeFileSync(big, 'x'.repeat(9000), { mode: 0o600 });
    assert.throws(() => readKeyFile(big), (e) => e.code === 'E_KEY_FORMAT');
  });
  it('KF4 a key can arrive on an inherited file descriptor (never argv); 0–2 are refused', () => {
    const d = tmp(); const secret = randomHex(32);
    const f = join(d, 'fdkey'); writeFileSync(f, secret + '\n', { mode: 0o600 });
    const fd = openSync(f, 'r');
    try { assert.equal(readKeyFd(fd), secret); } finally { closeSync(fd); }
    for (const bad of [0, 1, 2, -1, 3.5, '3']) assert.throws(() => readKeyFd(bad), (e) => e.code === 'E_KEY_FORMAT');
  });
  it('KF5 the BELL refuses a loose key file before it contacts the hub or takes a lock, and never prints the key', async () => {
    rig = await makeRig();
    chmodSync(rig.keyFile, 0o644);
    const before = rig.hub.stats.requests;
    for (const mode of ['run', 'once']) await assert.rejects(() => rig.makeBell()[mode](), (e) => e.code === 'E_KEY_PERMS' && !String(e.stack).includes(rig.key));
    assert.equal(rig.hub.stats.requests, before, 'not one request to the hub');
    assert.equal(existsSync(join(rig.dir, 'cursors', 'main.lock')), false, 'no lock left behind');
    assert.ok(!rig.logs.join('\n').includes(rig.key));
    chmodSync(rig.keyFile, 0o600);
    assert.equal((await rig.makeBell().once()).hubs, 1, 'and with 600 it starts');
  });
});

describe('config · strict, and never a place for a secret', () => {
  const hub = (over = {}) => ({ id: 'main', url: 'http://127.0.0.1:18400', key_file: 'k', door: 'a.example', default: 'aria', ...over });
  const cfg = (over = {}, h = {}) => ({ spec: 'ohana-bell/0.1', hubs: [hub(h)], ...over });
  const refused = (c, re) => assert.throws(() => parseConfig(c), (e) => e.code === 'E_CONFIG' && re.test(e.message), JSON.stringify(c).slice(0, 80));

  it('CF1 a minimal config is valid and every default is the spec\'s', () => {
    const c = parseConfig(cfg());
    assert.equal(c.poll.wait_s, 20); assert.deepEqual([...c.poll.backoff_ms], [1000, 2000, 5000, 15000]); assert.equal(c.poll.mode, 'poll');
    assert.deepEqual([c.limits.wakes_per_hour, c.limits.messages_per_session_per_min], [30, 15]);
    assert.deepEqual(JSON.parse(JSON.stringify([c.limits.hub_caps, c.limits.agent_caps])), [DEFAULT_CAPS.hub, DEFAULT_CAPS.agent], 'the spend caps are finite by default (spec §3)');
    assert.equal(c.hubs[0].soft_ack_ms, 90000); assert.equal(c.hubs[0].idle_rest_s, 600); assert.equal(c.hubs[0].wake.hydrate, 'project');
    assert.deepEqual({ ...c.hubs[0].wake.budget }, { max_turns: 6, max_ms: 60000, max_cost_cents: 50 });
    assert.match(c.user_agent, /^ohana-bell\/0\.1 \(\+https:\/\/github\.com\/Open-Source-Orchestra\/ohana-sanctuary\)$/);
    assert.ok(Object.isFrozen(c) && Object.isFrozen(c.hubs[0]));
    assert.equal(parseConfig(c).hubs[0].id, 'main', 'parsing a parsed config is idempotent');
    assert.equal(parseConfig(cfg({ poll: { mode: 'push' } })).poll.mode, 'push', 'spec: poll.mode "push" is a valid value');
  });
  it('CF2 anything unknown, malformed or out of range is refused', () => {
    refused(cfg({ nope: 1 }), /unknown key "nope"/);
    refused(cfg({}, { nope: 1 }), /unknown key "nope"/);
    refused({ ...cfg(), spec: 'ohana-bell/9' }, /spec must be/);
    refused({ spec: 'ohana-bell/0.1', hubs: [] }, /1–16 hubs/);
    refused(cfg({ hubs: [hub(), hub()] }), /duplicate hub id/);
    for (const id of ['../x', 'A', '', 'a b', 'x'.repeat(33), '-a']) refused(cfg({}, { id }), /id must match/);
    refused(cfg({ poll: { wait_s: 46 } }), /poll\.wait_s/);
    refused(cfg({ poll: { mode: 'ws' } }), /poll\.mode/);
    refused(cfg({ poll: { backoff_ms: [] } }), /backoff_ms/);
    refused(cfg({ limits: { wakes_per_hour: 0 } }), /wakes_per_hour/);
    refused(cfg({ max_parallel: 0 }), /max_parallel/);
    refused(cfg({ user_agent: 'x\r\nX-Evil: 1' }), /user_agent/);
    refused(cfg({ user_agent: 'ünï' }), /user_agent/);
    refused(cfg({ strings: { nope: 'x' } }), /unknown string/);
    refused(cfg({ strings: { rate: '' } }), /must not be empty/);
    refused(cfg({}, { door: 'A.Example' }), /door/);
    refused(cfg({}, { default: 'Bad Slug' }), /default/);
    refused(cfg({}, { soft_ack_ms: 0 }), /soft_ack_ms/);
    refused(cfg({ beacon: { thinking_on: { 'Bad Slug': 'x' } } }), /thinking_on/);
    refused('nope', /JSON object/);
    refused([], /JSON object/);
  });
  it('CF3 a hub URL must be https — or http on a LITERAL loopback address; a name like "localhost", credentials and fragments are not trusted', () => {
    for (const ok of ['https://chat.example.org', 'https://chat.example.org/', 'http://127.0.0.1:18400', 'http://127.9.9.9:1', 'http://[::1]:18400']) assert.ok(isSafeHubUrl(ok), ok);
    for (const bad of ['http://chat.example.org', 'http://localhost:18400', 'http://127.0.0.1.evil.test', 'ftp://x.example', 'https://user:pass@x.example', 'https://x.example/#frag', 'not a url', 'javascript:alert(1)', '']) { assert.equal(isSafeHubUrl(bad), false, bad); refused(cfg({}, { url: bad }), /url must be https/); }
  });
  it('CF4 a SECRET can never live in the config: secret-named fields with a value and key-shaped strings are refused; key_file paths are fine', () => {
    refused(cfg({ key: 'abc' }), /secret-looking field/);
    refused(cfg({}, { token: 'abc' }), /secret-looking field/);
    refused(cfg({ beacon: { thinking_on: { aria: randomHex(30) } } }), /looks like a secret/);
    refused(cfg({ strings: { rate: randomHex(30) } }), /looks like a secret/);
    refused(cfg({ nested: { api_key: 'x' } }), /secret-looking field|unknown key/);
    assert.equal(parseConfig(cfg({}, { key_file: '/a/very/long/path/' + 'x'.repeat(60) + '/hub.key' })).hubs[0].key_file.length > 60, true);
  });
  it('CF5 paths resolve against the config file\'s own directory; loadConfigFile refuses missing, huge and non-JSON files', () => {
    const d = tmp();
    const f = join(d, 'bell.config.json');
    writeFileSync(f, JSON.stringify(cfg({ stop_file: 'bell/STOP', cursor_dir: 'cur' })));
    const c = loadConfigFile(f);
    assert.equal(c.stop_file, join(d, 'bell/STOP'));
    assert.equal(c.cursor_dir, join(d, 'cur'));
    assert.equal(c.hubs[0].key_file, join(d, 'k'));
    writeFileSync(f, '{ no json'); assert.throws(() => loadConfigFile(f), /not valid JSON/);
    writeFileSync(f, ' '.repeat(70000)); assert.throws(() => loadConfigFile(f), /too large/);
    assert.throws(() => loadConfigFile(join(d, 'missing.json')), /cannot read/);
  });
});

describe('the wire · the key never leaves in clear, never in an error', () => {
  it('WI1 the hub client refuses a cleartext remote hub, a non-ASCII User-Agent, and its errors carry a code + status — never the key, URL or body', async () => {
    const key = randomHex(32);
    assert.throws(() => createHubClient({ url: 'http://chat.example.org', key, userAgent: 'x/1' }), (e) => e.code === 'E_HUB_URL');
    assert.throws(() => createHubClient({ url: 'https://chat.example.org', key, userAgent: 'ünï' }), (e) => e.code === 'E_CONFIG');
    const net = createHubClient({ url: 'https://chat.example.org', key, userAgent: 'x/1', fetchImpl: () => Promise.reject(new TypeError('fetch failed https://chat.example.org?k=' + key)) });
    await assert.rejects(() => net.reply({ session: 'abcdef', text: 'visitor words' }), (e) => e.code === 'E_HUB_NET' && ![e.message, e.stack, JSON.stringify(e)].some((s) => s.includes(key) || s.includes('chat.example.org') || s.includes('visitor words')));
    const http5 = createHubClient({ url: 'https://chat.example.org', key, userAgent: 'x/1', fetchImpl: () => Promise.resolve(new Response('{"error":"boom ' + key + '"}', { status: 503, headers: { 'content-type': 'application/json' } })) });
    await assert.rejects(() => http5.typing('abcdef', 1000), (e) => e.code === 'E_HUB_HTTP' && e.status === 503 && !(e.message + e.stack).includes(key));
    const junk = createHubClient({ url: 'https://chat.example.org', key, userAgent: 'x/1', fetchImpl: () => Promise.resolve(new Response('[1,2]', { status: 200 })) });
    await assert.rejects(() => junk.updates({ after: 0, wait: 0 }), (e) => e.code === 'E_HUB_BODY');
  });
  it('WI2 a redirect is never followed with the key attached (redirect: "error")', async () => {
    let seen;
    const c = createHubClient({ url: 'https://chat.example.org', key: randomHex(32), userAgent: 'x/1', fetchImpl: (u, init) => { seen = init; return Promise.resolve(new Response('{}', { status: 200 })); } });
    await c.typing('abcdef', 1000);
    assert.equal(seen.redirect, 'error');
  });
});

describe('the CLI · no secret in argv', () => {
  const run = (args, opts = {}) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 20000, ...opts });
  it('CL1 every secret-looking argument is refused with exit 3, and the value is not echoed', () => {
    for (const arg of ['--key=SUPERSECRETVALUE1234', '--passphrase=SUPERSECRETVALUE1234', '--token=SUPERSECRETVALUE1234', '--secret=SUPERSECRETVALUE1234', '--password=SUPERSECRETVALUE1234', '--agent-key=SUPERSECRETVALUE1234', '--api-key=SUPERSECRETVALUE1234', '--seed=SUPERSECRETVALUE1234', '--key']) {
      const r = run(['hub-dev', arg, '--port', '0']);
      assert.equal(r.status, 3, arg);
      assert.ok(!(r.stdout + r.stderr).includes('SUPERSECRETVALUE'), 'the value must not be echoed: ' + arg);
      assert.match(r.stderr, /secrets never travel in arguments/);
    }
    assert.equal(run(['run', '--config', 'x', '--key=SUPERSECRETVALUE1234']).status, 3);
  });
  it('CL1b a secret-style option is refused BEFORE any command is read — in every position and spelling — and neither stream ever carries its value (found by lane I: `--passphrase=V once` was echoed by "unknown command")', () => {
    const V = 'S3cr3t-ʻŌlelo-пароль-秘密-🔑-VALUE-7Q9';
    const shapes = [
      ['--passphrase=' + V, 'once'], ['--passphrase', V, 'once'], ['once', '--passphrase=' + V], ['once', '--passphrase', V],
      ['-p', V, 'once'], ['once', '-p', V], ['-p=' + V, 'once'], ['-P', V], ['-k', V], ['-t' , V],
      ['--PASSPHRASE=' + V, 'once'], ['--Token=' + V, 'run'], ['--KEY=' + V], ['--Password', V, 'hub-dev'],
      ['--key=' + V, 'once'], ['--api_key=' + V, 'once'], ['--apikey=' + V], ['--agent-key=' + V, 'hub-dev'], ['--my-secret-token=' + V, 'once'], ['--seed=' + V], ['--mnemonic=' + V, 'once'], ['--credentials=' + V],
      ['--ｐａｓｓｐｈｒａｓｅ=' + V, 'once'], ['--pass​phrase=' + V, 'once'], ['—passphrase=' + V, 'once'], ['hub-dev', '--port', '0', '--secret=' + V], ['hub-init', '--token', V], ['run', '--config', 'x.json', '--reserve-module', 'r.mjs', '--passphrase', V],
    ];
    let refused = 0;
    for (const args of shapes) {
      const r = run(args);
      const all = r.stdout + r.stderr;
      assert.ok(!all.includes(V) && !all.includes('S3cr3t') && !all.includes('пароль') && !all.includes('VALUE-7Q9'), 'the value reached the output for ' + JSON.stringify(args.map((a) => a.replace(V, '‹V›'))));
      assert.equal(r.status, 3, JSON.stringify(args.map((a) => a.replace(V, '‹V›'))) + ' → ' + r.status);
      assert.match(r.stderr, /secrets never travel in arguments/);
      refused++;
    }
    assert.equal(refused, shapes.length);
    const homoglyph = run(['--p\u0430ssword=' + V, 'once']); // a Cyrillic "а" inside "password": NFKC does not unify scripts, so it is not recognised as a secret flag — it must STILL never echo
    assert.ok(!(homoglyph.stdout + homoglyph.stderr).includes('S3cr3t'), 'the unknown command is not echoed either');
    const key = run(['hub-dev', '--key-file', join(tmp(), 'k'), '--port', '0'], { timeout: 4000 });
    assert.notEqual(key.status, 3, '--key-file (a path to a 0600 file) is the sanctioned way and is NOT refused');
  });
  it('CL1c the "unknown command" error never echoes what was typed — a secret typed as a command word, or glued to a flag, stays out of both streams', () => {
    for (const [args, want] of [[['SUPERSECRETVALUE1234'], 2], [['--frobnicate=SUPERSECRETVALUE1234'], 2], [['SUPERSECRETVALUE1234', 'once'], 2], [['--frobnicate-SUPERSECRETVALUE1234'], 3]]) { // the last one NAMES a secret ("…SECRET…"): refused (3), not "unknown" (2) — either way not echoed
      const r = run(args);
      assert.equal(r.status, want, JSON.stringify(args));
      assert.ok(!(r.stdout + r.stderr).includes('SUPERSECRETVALUE'), 'echoed: ' + JSON.stringify(args));
    }
    const r = run(['hub-dev', '--frobnicate=SUPERSECRETVALUE1234']);
    assert.equal(r.status, 2);
    assert.ok(!(r.stdout + r.stderr).includes('SUPERSECRETVALUE'), 'an unknown option names itself, never its value');
  });
  it('CL1d the black-box conformance CLI (test/hub-conformance.mjs) refuses secret-style options the same way: exit 3, the value is nowhere', () => {
    const CONF = join(dirname(BIN), '..', 'test', 'hub-conformance.mjs');
    for (const args of [['--base', 'http://127.0.0.1:1', '--key=SUPERSECRETVALUE1234'], ['--token', 'SUPERSECRETVALUE1234', '--base', 'http://127.0.0.1:1'], ['--base', 'http://127.0.0.1:1', '-p', 'SUPERSECRETVALUE1234'], ['--PASSWORD=SUPERSECRETVALUE1234']]) {
      const r = spawnSync(process.execPath, [CONF, ...args], { encoding: 'utf8', timeout: 20000 });
      assert.equal(r.status, 3, JSON.stringify(args.map((a) => a.replace('SUPERSECRETVALUE1234', '‹V›'))));
      assert.ok(!(r.stdout + r.stderr).includes('SUPERSECRETVALUE'), 'echoed');
      assert.match(r.stderr, /secrets never travel in arguments/);
    }
  });
  it('CL2 usage errors exit 2; help exits 0; an unknown command exits 2', () => {
    assert.equal(run(['--help']).status, 0);
    assert.match(run([]).stdout, /ohana-bell/);
    assert.equal(run(['frobnicate']).status, 2);
    assert.equal(run(['run']).status, 2);
    assert.equal(run(['run', '--config', 'x.json']).status, 2, 'no Reserve named');
    assert.equal(run(['hub-init']).status, 2);
  });
  it('CL3 a bad config exits 3 (a law), and the Reserve module is only ever the owner\'s own file', () => {
    const d = tmp();
    writeFileSync(join(d, 'bell.config.json'), JSON.stringify({ spec: 'ohana-bell/0.1', hubs: [{ id: 'main', url: 'http://example.org', key_file: 'k', door: 'a.example', default: 'aria' }] }));
    writeFileSync(join(d, 'reserve.mjs'), 'export default async () => ({});');
    const r = run(['once', '--config', join(d, 'bell.config.json'), '--reserve-module', join(d, 'reserve.mjs')]);
    assert.equal(r.status, 3);
    assert.match(r.stderr, /url must be https/);
  });
  it('CL4 hub-init lays down the Worker template (never deploys), refuses to overwrite without --force, and the copy is byte-identical', () => {
    const d = join(tmp(), 'hub');
    const r = run(['hub-init', d]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Nothing was deployed/);
    const tpl = join(HERE, '..', '..', '..', 'templates', 'hub-worker');
    for (const f of ['worker.js', 'wrangler.example.jsonc', 'NOTICE', 'package.json']) assert.equal(readFileSync(join(d, f), 'utf8'), readFileSync(join(tpl, f), 'utf8'), f);
    assert.equal(existsSync(join(d, 'wrangler.jsonc')), false, 'only the EXAMPLE is written: the owner makes wrangler.jsonc');
    assert.equal(run(['hub-init', d]).status, 3);
    assert.equal(run(['hub-init', d, '--force']).status, 0);
  });
  it('CL5 hub-dev binds loopback, makes a 0600 key file, never prints the key, serves /health, and dies on SIGTERM', async () => {
    const d = tmp();
    const keyFile = join(d, 'hub.key');
    const child = spawn(process.execPath, [BIN, 'hub-dev', '--port', '0', '--key-file', keyFile, '--origin', 'http://door.example.test'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (c) => (out += c)); child.stderr.on('data', (c) => (err += c));
    try {
      const url = await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('no listen line: ' + out + err)), 8000); const iv = setInterval(() => { const m = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(out); if (m) { clearTimeout(t); clearInterval(iv); resolve(m[1]); } }, 30); });
      const key = readFileSync(keyFile, 'utf8').trim();
      assert.equal(readFileSync(keyFile).length > 32, true);
      assert.equal((await (await fetch(url + '/health')).json()).ok, true);
      assert.equal((await fetch(url + '/agent/sessions', { headers: { authorization: 'Bearer ' + key } })).status, 200);
      assert.ok(!(out + err).includes(key), 'the key was never printed');
    } finally { child.kill('SIGTERM'); await new Promise((r) => child.on('exit', r)); }
    assert.equal(statSync(keyFile).mode & 0o777, 0o600);
    // there is NO --host option at all: a hub-dev can only bind loopback (the library's allowNonLoopback exists, the CLI flag only lifts the Host guard)
    assert.equal(run(['hub-dev', '--host', '0.0.0.0']).status, 2);
  });
});
