// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L19 — NO DEPLOY, NO PUBLIC REPO, NO POST, NO SPEND WITHOUT A SPECIFIC BLESS (his laws · 6 Nov / 25 Nov). The kit's own scripts refuse to publish; `publish` is a documented manual step.
// Test id: laws/no-auto-publish.
//   STATIC   every code file of the repository (kit code, templates, site scripts, tools, the demo — and the tests: "no test pushes either") is read with a real scanner: a SPAWNED `git push`,
//            `gh`, `wrangler`, `npm publish/login`, `ssh/scp`, `curl -X POST https://…`, `rsync`, `sendmail`, a literal chat/social API URL, a literal non-loopback POST, a raw transaction outside
//            the card's own wallet call. What a README or a help text DESCRIBES ("then run wrangler deploy yourself") is not code and is not scanned; `package.json` scripts and CI files are.
//   STAGING  tools/stage-preview.sh may copy ONLY to /shared/public/sanctuary-preview/: its first act is to refuse any other directory (proved by running it with OHANA_STAGE_DIR elsewhere: exit 3,
//            nothing written) and its only rsync ends at "$DEST/" (proved by reading it).
//   DYNAMIC  (1) PATH SHIMS — git, gh, wrangler, npm, npx, curl, wget, ssh, scp, rsync, sendmail … are fakes that log their argv: a door is built and lived in (init → adopt → init --full → gift →
//            PIT/theater/radio → doctor, door add, agent new → sanctuary init/rest/drill/wake/status → hub deploy → bell once → failover → dev --once) and the demo is run: the log stays EMPTY.
//            (2) NET GUARD — the same commands under `node --import tests/lib/net-guard.mjs`: not one connection to anywhere but this machine.
//            (3) THE MANUAL SWITCHES STAY OFF: the Reserve's openai-compatible runtime refuses a non-loopback base_url without its flag; the gift rail's http facilitator refuses without allowLive and
//            never calls fetch; the hub's ask rail answers 404 with no accepts[] configured and never reaches a facilitator it was not handed; the Worker template's only outside fetch needs allowLive.
// MUTATION TWINS: the static scanner flags `spawnSync('git', ['push'])` (and 11 other deliberate sins); a script that calls curl lights the shim log; a script that opens a socket to the outside lights
// the guard's log; a mutated staging script is flagged by the same judge. OHANA_LAWS_COLLECT=1 prints every violation as `LAW-L19 <path>:<line> <text>` and does not fail.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:net';
import { REPO, OHANA_BIN, tmp, freePort } from '../lib/env.mjs';
import { run, startLong } from '../lib/proc.mjs';
import { visitor } from '../lib/visitor.mjs';
import { DOOR_ORIGIN } from '../lib/door.mjs';
import { textFiles } from '../lib/walk.mjs';
import { makeAllow, settle, note, isTestPath, tokenize, calls, violation, reportStale } from '../lib/lint-core.mjs';
import { publishProblems, stageScriptProblems, makeShims, shimEnv, shimProblems, netProblems, readLog, bannedCommand, SHIM_TOOLS, automationFile } from '../lib/lint-publish.mjs';
import { buildUnder, lifeSteps, NET_GUARD } from '../lib/lint-door.mjs';
import { startMockModel } from '../lib/mock-model.mjs';
import { createOpenAIRuntime } from '../../packages/reserve/src/index.mjs';
import { createHttpFacilitator, LiveSettlementDisabled } from '../../packages/gift-rail/src/http-facilitator.mjs';
import { createHubLocal } from '../../packages/bell/src/index.mjs';

const STAGE = join(REPO, 'tools', 'stage-preview.sh');
const isProduct = (rel) => !isTestPath(rel);

// ───────────────────────────────────────── the allowlist (exact path · a regex of the line · one sentence) ─────────────────────────────────────────
const ALLOW = makeAllow([
  { paths: ['packages/steward-permissions/monitor/chain.py', 'packages/even-gift/chain.py'], re: /urllib\.request/, why: 'keyless READ-ONLY JSON-RPC clients (eth_call, eth_getLogs, eth_getCode, eth_blockNumber — never a signing or sending method, proved by the no-custody static scan): a live read is OFF by default and needs OHANA_LIVE=1 (event-week rule: live calls only behind that switch); the tests never set it and open no socket' },
  { path: 'tools/stage-preview.sh', re: /./, why: 'the one documented staging tool: it copies only to /shared/public/sanctuary-preview/, refuses any other directory first, and both facts are proved by the tests below' },
  { paths: ['packages/gift-rail/src/rail.js', 'site/vendor/gift-rail/rail.js', 'packages/gift-rail/src/demo-wallet.mjs', 'site/vendor/gift-rail/demo-wallet.mjs'], re: /eth_sendTransaction/, why: 'the gift card asks the VISITOR\'S wallet to send (on a tap); demo-wallet.mjs is the synthetic wallet answering that call locally — the card\'s own wallet call, nothing else sends' },
  { path: 'tools/relay-to-bee.mjs', re: /'eth_sendRawTransaction'/, why: 'the OWNER-RUN payer funds the Bee node (mainnet day, 6 Dec 2026): ONE USDC transfer on Base to a Relay deposit address, only behind --i-mean-mainnet AND OHANA_MAINNET=1 and a 0600 key file, after every quote pin is re-validated and the call is byte-identical to the transfer it builds itself, under a 10 USDC hard ceiling and a sent-once marker; proved offline by packages/reserve/test/relay-to-bee.test.mjs (refusals + mutation twins); never run by the kit, a test or an agent on its own (laws L2, L16, L19)' },
  { path: 'packages/hcs-anchor/verify/hcs_anchor.py', re: /urllib\.request/, why: 'the keyless READ half of the Hedera anchor (event week, 5 Dec 2026): GET on a public mirror node (/api/v1/topics/{id}/messages), no key, no write, no spend; the WRITE half lives in src/anchor.mjs behind the operator file and the mainnet gate (laws L2, L16, L19) and is driven by its own tests' },
]);

// ───────────────────────────────────────── the manual switches ─────────────────────────────────────────
const readSrc = (rel) => readFileSync(join(REPO, rel), 'utf8');

after(() => reportStale('L19', ALLOW));

describe('laws/no-auto-publish (L19) · static', () => {
  it('L19 · MUTATION (the scanner): spawnSync(\'git\', [\'push\']) and thirteen more deliberate sins (aliased imports, computed members, a real file with one line added) are flagged; descriptions, loopback calls and read-only git are not', () => {
    const sins = {
      'packages/x/src/a.mjs': "import { spawnSync } from 'node:child_process';\nspawnSync('git', ['push', 'origin', 'main']);",
      'packages/x/src/b.mjs': "import { execSync } from 'node:child_process';\nexecSync('wrangler deploy');",
      'packages/x/src/c.mjs': "import { spawn } from 'node:child_process';\nspawn('curl', ['-X', 'POST', 'https://hooks.example.invalid/x']);",
      'packages/x/src/d.mjs': "const run = () => 0;\nrun('gh', ['release', 'create', 'v1']);",
      'packages/x/src/e.mjs': "fetch('https://hook.example.invalid/in', { method: 'POST', body: '{}' });",
      'packages/x/src/f.mjs': "const u = 'https://api.telegram.org/bot1/sendMessage';",
      'packages/x/src/g.mjs': "import { spawnSync } from 'node:child_process';\nconst c = process.argv[2];\nspawnSync(c, []);",
      'tests/h.test.mjs': "import { execFileSync } from 'node:child_process';\nexecFileSync('npm', ['publish']);",
      'packages/x/bin/i.sh': '#!/bin/sh\nset -e\nscp out.tgz host.example.invalid:/srv/\n',
      'packages/x/package.json': '{"name":"x","scripts":{"deploy":"wrangler deploy"}}',
      'Makefile': 'publish:\n\tnpm publish\n',
      'packages/x/src/j.mjs': "const tx = await provider.request({ method: 'eth_sendRawTransaction', params: [raw] });",
      'packages/x/src/k.mjs': "import { execSync as quiet } from 'node:child_process';\nquiet('wrangler deploy');",            // an aliased import is still execSync
      'packages/x/src/l.mjs': "import cp from 'node:child_process';\ncp['spawnSync']('gh', ['pr', 'create']);",           // a computed member is still a call
    };
    const files = Object.entries(sins).map(([rel, text]) => ({ rel, text }));
    const found = publishProblems(files, { isProduct });
    for (const rel of Object.keys(sins)) assert.ok(found.some((f) => f.rel === rel), 'not flagged: ' + rel);
    assert.equal(found.some((f) => f.rel === 'packages/x/src/a.mjs' && /git push/.test(f.why)), true, found.filter((f) => f.rel === 'packages/x/src/a.mjs').map((f) => f.why).join());
    // …and the REAL hub lane of the kit with ONE line added is a sinner too (the scanner reads real code, not just toys); the real one is clean
    const hubLane = readSrc('packages/door-kit/src/cli/lanes/hub.mjs');
    assert.deepEqual(publishProblems([{ rel: 'packages/door-kit/src/cli/lanes/hub.mjs', text: hubLane }], { isProduct }), []);
    assert.ok(publishProblems([{ rel: 'packages/door-kit/src/cli/lanes/hub.mjs', text: hubLane + "\nimport { execSync } from 'node:child_process';\nexecSync('git push origin main');\n" }], { isProduct }).length >= 1);
    const ok = {
      'packages/x/src/ok1.mjs': "import { spawnSync } from 'node:child_process';\nspawnSync(process.execPath, ['a.mjs']);\nspawnSync('git', ['-C', root, 'ls-files']);\nconsole.log('Nothing was deployed. Run `wrangler deploy` yourself, when YOU decide.');",
      'packages/x/src/ok2.mjs': "const re = /git push|wrangler|npm publish/;\nconst note = 'we never run git push for you';",
      'packages/x/src/ok3.mjs': "fetch('http://127.0.0.1:18400/send', { method: 'POST' });\nfetch('https://example.org/data.json');",
      'tests/ok4.test.mjs': "import { spawnSync } from 'node:child_process';\nspawnSync('curl', ['http://127.0.0.1:18400/x']);\nspawnSync(process.execPath, ['--test']);",
      'packages/x/package.json': '{"name":"x","private":true,"scripts":{"test":"node tests/run-all.mjs"}}',
      'README.md': 'Then run `wrangler deploy` and `git push` yourself.',
      'templates/hub-worker/wrangler.example.jsonc': '{ "name": "my-hub" } // npx wrangler deploy',
    };
    assert.deepEqual(publishProblems(Object.entries(ok).map(([rel, text]) => ({ rel, text })), { isProduct }), [], 'honest code and descriptions pass');
    assert.equal(bannedCommand('git', ['-C', 'x', 'status']), null);
    assert.ok(bannedCommand('curl', ['-X', 'POST', 'https://example.invalid/x']));
    assert.equal(bannedCommand('curl', ['-X', 'POST', 'http://127.0.0.1:18400/x']), null, 'a loopback POST is the kit talking to itself');
    assert.equal(bannedCommand('curl', ['https://example.org/x']), null, 'a plain GET publishes nothing');
    assert.ok(automationFile('.github/workflows/deploy.yml') && automationFile('Makefile') && automationFile('wrangler.jsonc') && !automationFile('templates/hub-worker/wrangler.example.jsonc'));
    // the allowlist is exact: the same call at another path is still a sin
    const al = makeAllow([{ path: 'a/x.sh', re: /rsync/, why: 'a staging script proved safe by its own test of the directory' }]);
    assert.ok(al.match(['a/x.sh'], 'rsync -a x y') && !al.match(['b/x.sh'], 'rsync -a x y'));
  });

  it('L19 · the whole repository: no code path spawns or documents-as-run a deploy, a push, a post, a mail or a spend (kit code, templates, site scripts, tools, the demo — and the tests)', () => {
    const t0 = Date.now();
    const files = textFiles(() => true, { maxBytes: 4 * 1024 * 1024 });
    const found = publishProblems(files, { isProduct });
    const violations = []; let excused = 0;
    for (const f of found) {
      const lineText = (files.find((x) => x.rel === f.rel).text.split('\n')[f.line - 1] || '');
      if (ALLOW.match([f.rel], lineText + ' ' + f.why)) { excused++; continue; }
      violations.push(violation('L19', f.rel, f.line, f.why));
    }
    const code = files.filter((f) => /\.(?:mjs|js|cjs|py|sh)$/.test(f.rel) || /^#!/.test(f.text)).length;
    note(`L19 static: ${files.length} text files (${code} code files, ${files.filter((f) => isTestPath(f.rel)).length} of them tests) read in ${Date.now() - t0} ms · ${excused} lines on the allowlist\n` + ALLOW.report('(L19 static)'));
    assert.ok(files.length > 300 && code > 250, 'the scan saw the repository');
    // every package is private, and the repository holds no CI / deploy automation
    for (const f of files.filter((x) => /(?:^|\/)package\.json$/.test(x.rel))) assert.equal(JSON.parse(f.text).private, true, f.rel + ' must be "private": true');
    assert.deepEqual(files.map((f) => f.rel).filter((r) => automationFile(r)), [], 'no CI, Makefile, Dockerfile or real wrangler config');
    settle('L19', violations, 'code that could publish, deploy, post, send or spend');
  });

  it('L19 · tools/stage-preview.sh: the one staging tool refuses any directory but its own FIRST and rsyncs only to "$DEST/" (judged statically, and a mutated copy is flagged)', () => {
    const text = readSrc('tools/stage-preview.sh');
    assert.deepEqual(stageScriptProblems(text), [], 'tools/stage-preview.sh');
    // MUTATION: a script whose refusal moved behind other work, one that stages to the caller's directory, and one with a second copy command
    const noRefusal = text.replace(/if \[ "\$\{OHANA_STAGE_DIR:-\$DEST\}" != "\$DEST" \]; then[\s\S]*?\nfi\n/, '');
    assert.ok(stageScriptProblems(noRefusal).length >= 1, 'a script without the refusal is flagged');
    assert.ok(stageScriptProblems(text.replace('rsync -a --delete', 'rsync -a --delete').replace('"$DEST/"', '"${OHANA_STAGE_DIR:-$DEST}/"')).some((p) => /rsync does not end/.test(p)));
    assert.ok(stageScriptProblems(text + '\nscp -r "$TMP/site" host.example.invalid:/srv/\n').length >= 1);
    assert.ok(stageScriptProblems(text.replace('DEST="/shared/public/${SLUG}"', 'DEST="${OHANA_DEST:-/shared/public/${SLUG}}"')).some((p) => /DEST is not/.test(p)));
  });

  it('L19 · the Worker template\'s only outside fetch is guarded by allowLive, and the ask rail module has no fetch at all', () => {
    const worker = tokenize(readSrc('templates/hub-worker/worker.js'));
    const fetches = calls(worker).filter((c) => c.callee === 'fetch');                     // the global fetch (this.env.FACILITATOR.fetch / stub.fetch are bindings, not the network)
    assert.ok(fetches.length >= 1, 'the worker does have one outside fetch (the facilitator)');
    for (const c of fetches) assert.ok(worker.filter((t) => t.line === c.line).some((t) => t.k === 'id' && t.v === 'allowLive'), `worker.js:${c.line}: the outside fetch is not guarded by allowLive on the same statement`);
    assert.match(readSrc('templates/hub-worker/worker.js'), /ASK_ALLOW_LIVE[^\n]*yes-i-mean-it/, 'allowLive needs the explicit words');
    for (const rel of ['packages/bell/src/ask-rail.mjs', 'packages/bell/src/hub-local.mjs']) {
      const t = tokenize(readSrc(rel));
      assert.deepEqual(calls(t).filter((c) => ['fetch', 'request', 'get'].includes(c.callee.split('.').pop()) && (c.callee === 'fetch' || /^https?\./.test(c.callee))).map((c) => c.line), [], rel + ' makes no outbound call');
    }
    // MUTATION: an unguarded fetch in the worker would be caught by the same check
    const bad = tokenize("const r = await fetch(a.facilitatorUrl + path, init);");
    assert.equal(calls(bad).filter((c) => c.callee === 'fetch' && !bad.filter((t) => t.line === c.line).some((t) => t.v === 'allowLive')).length, 1);
  });
});

describe('laws/no-auto-publish (L19) · the manual switches stay OFF by default', () => {
  it('L19 · the Reserve\'s openai-compatible runtime refuses a non-loopback base_url without its flag (and with the flag it still refuses plain http)', async (t) => {
    const sandboxRoot = tmp(t, 'ohana-l19-rt-');
    const mk = (over) => createOpenAIRuntime({ sandboxRoot, model: 'm', fetchImpl: () => { throw new Error('the network was touched'); }, ...over });
    assert.throws(() => mk({ baseUrl: 'https://models.example.invalid/v1' }), (e) => e.code === 'network_off', 'a remote model server needs allowNonLoopback');
    assert.throws(() => mk({ baseUrl: 'http://models.example.invalid/v1', allowNonLoopback: true }), (e) => e.code === 'bad_config', 'and even then it must be https');
    assert.doesNotThrow(() => mk({ baseUrl: 'http://127.0.0.1:18440/v1' }), 'loopback is the one thing allowed by default (and constructing it touches nothing)');
    assert.doesNotThrow(() => mk({ baseUrl: 'https://models.example.invalid/v1', allowNonLoopback: true }), 'the explicit flag is the only way (and constructing it touches nothing)');
  });

  it('L19 · the gift rail\'s http facilitator refuses without allowLive and never calls fetch (the switch is the only difference)', async () => {
    const calls = [];
    const spy = async (url, init) => { calls.push([String(url), init && init.method]); return { ok: true, json: async () => ({ isValid: true }) }; };
    const f = createHttpFacilitator({ url: 'https://facilitator.example.invalid', fetchImpl: spy });
    for (const fn of [() => f.verify({ x402Version: 2 }, {}), () => f.settle({ x402Version: 2 }, {}), () => f.supported()]) await assert.rejects(fn, (e) => e instanceof LiveSettlementDisabled);
    assert.deepEqual(calls, [], 'fetch was never called');
    assert.throws(() => createHttpFacilitator({ url: 'http://facilitator.example.invalid' }), /https only/, 'plain http is refused outside loopback');
    // the positive control: with the explicit approval the same object DOES call (to the spy — nothing leaves this process)
    const live = createHttpFacilitator({ url: 'https://facilitator.example.invalid', fetchImpl: spy, allowLive: true });
    await live.verify({ x402Version: 2 }, {});
    assert.equal(calls.length, 1, 'only allowLive:true reaches fetch');
  });

  it('L19 · the hub\'s ask rail answers 404 with no accepts[], 503 (never a facilitator call) with accepts but none handed in; the beacon never says the rail is open', async () => {
    const hub = await createHubLocal({ port: 'auto', host: '127.0.0.1' });
    try {
      for (const method of ['POST', 'GET']) {
        const r = await fetch(hub.url + '/ask', { method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify({ question: 'hello' }) : undefined });
        assert.equal(r.status, 404, method + ' /ask with no accepts[] configured');
      }
      assert.equal(hub.config.askEnabled, false);
    } finally { await hub.close(); }
    const entry = { scheme: 'exact', network: 'eip155:84532', amount: '1000', asset: '0x' + '11'.repeat(20), payTo: '0x' + '22'.repeat(20) };
    const hub2 = await createHubLocal({ port: 'auto', host: '127.0.0.1', ask: { accepts: [entry] } });
    try {
      const r402 = await fetch(hub2.url + '/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: 'hello' }) });
      assert.equal(r402.status, 402, 'with accepts[] the rail asks for payment first');
      const pay = Buffer.from(JSON.stringify({ x402Version: 2, accepted: { scheme: 'exact', network: 'eip155:84532' }, payload: { signature: '0x' + 'ab'.repeat(65) } })).toString('base64');
      const r503 = await fetch(hub2.url + '/ask', { method: 'POST', headers: { 'content-type': 'application/json', 'payment-signature': pay }, body: JSON.stringify({ question: 'hello' }) });
      assert.equal(r503.status, 503, 'a payment with no facilitator handed in goes nowhere: ' + (await r503.text()).slice(0, 120));
    } finally { await hub2.close(); }
  });
});

// ───────────────────────────────────────── dynamic: shims and the guard ─────────────────────────────────────────
describe('laws/no-auto-publish (L19) · dynamic: a door is built and lived in under shimmed publishers and a network guard', () => {
  let base; let shims; let netLog; let env; let nodeArgs; let door; let model;
  before(() => {
    base = tmp(null, 'ohana-l19-');
    shims = makeShims(base);
    netLog = join(base, 'net.log');
    writeFileSync(netLog, '');
    env = shimEnv(shims, netLog);
    nodeArgs = ['--import', pathToFileURL(NET_GUARD).href];
  });
  after(async () => { if (model) await model.close(); if (base) rmSync(base, { recursive: true, force: true }); });

  const guarded = (args, opts = {}) => run(process.execPath, [...nodeArgs, OHANA_BIN, ...args], { ...opts, env: { ...env, ...(opts.env || {}) } });

  it('L19 · MUTATION (the shims and the guard): a script that calls curl lights the shim log, a script that opens a socket outside lights the guard — and the real judges flag both', async () => {
    const dir = join(base, 'mut'); mkdirSync(dir, { recursive: true });
    const curlScript = join(dir, 'calls-curl.mjs');
    writeFileSync(curlScript, "import { spawnSync } from 'node:child_process';\nspawnSync('curl', ['-X', 'POST', 'https://publish.example.invalid/now']);\nspawnSync('git', ['push']);\n");
    const sockScript = join(dir, 'dials-out.mjs');
    writeFileSync(sockScript, "await fetch('https://outside.example.invalid/ping').catch(() => {});\nawait fetch('http://127.0.0.1:9/loopback-is-fine').catch(() => {});\n");
    const mut = makeShims(join(base, 'mut-shims')); const mutNet = join(base, 'mut-net.log'); writeFileSync(mutNet, '');
    const menv = shimEnv(mut, mutNet);
    const r1 = await run(process.execPath, [curlScript], { env: menv });
    assert.equal(r1.code, 0, r1.err);
    const problems = shimProblems(readLog(mut.log));
    assert.equal(problems.length, 2, 'both fake publishers were seen: ' + problems.join(' | '));
    assert.match(problems[0], /curl -X POST https:\/\/publish\.example\.invalid\/now/);
    const r2 = await run(process.execPath, [...nodeArgs, sockScript], { env: menv });
    assert.equal(r2.code, 0, r2.err);
    const np = netProblems(readLog(mutNet));
    assert.equal(np.length, 1, 'the outside dial is logged and the loopback one is not: ' + np.join(' | '));
    assert.match(np[0], /outside\.example\.invalid/);
    // the clean case through the same judges
    assert.deepEqual(shimProblems(''), []); assert.deepEqual(netProblems(''), []);
    // and every shim really is first on PATH and harmless: running it by name logs and exits 0
    const probe = await run('git', ['--version'], { env: menv });
    assert.equal(probe.code, 0);
    assert.match(readLog(mut.log), /git\t--version/);
    for (const n of ['git', 'gh', 'wrangler', 'npm', 'npx', 'curl', 'wget', 'ssh', 'scp', 'rsync', 'sendmail']) assert.ok(SHIM_TOOLS.includes(n) && existsSync(join(mut.dir, n)), n + ' is shimmed');
  });

  it('L19 · the first hours (init → adopt → init --full → gift → PIT/theater/radio) and the owner\'s life (doctor … sanctuary … hub deploy, bell once, failover, dev --once) call no publisher and dial nowhere', async () => {
    const t0 = Date.now();
    // the door's config names a loopback hub port before the hub exists: HOLD that port (a bound socket) until the instant `hub dev` needs it, so another test cannot take it in between
    let hubPort; let holder;
    for (let tries = 0; tries < 10 && !holder; tries++) {
      hubPort = await freePort(18400, 18409);
      holder = await new Promise((res) => { const s = createServer(); s.once('error', () => res(null)); s.listen(hubPort, '127.0.0.1', () => res(s)); });
    }
    assert.ok(holder, 'a free loopback hub port');
    door = await buildUnder(join(base, 'life'), guarded, { hub: 'http://127.0.0.1:' + hubPort });
    for (const r of door.runs) if (!/\(refused\)/.test(r.label)) assert.equal(r.code, 0, `${r.label}: ${r.err}${r.out}`.slice(0, 600));
    model = await startMockModel({ port: await freePort(18440, 18449) });
    const life = await lifeSteps(door.root, guarded, { mockPort: model.port, devOnce: true });
    const labels = life.runs.map((r) => r.label);
    for (const need of ['ohana doctor', 'ohana door add', 'ohana agent new', 'ohana gift verify', 'ohana sanctuary init', 'ohana sanctuary rest', 'ohana sanctuary drill', 'ohana sanctuary wake', 'ohana sanctuary status (woke)', 'ohana hub deploy', 'ohana failover --to rack', 'ohana dev --once']) assert.ok(labels.includes(need), need + ' ran');
    const dev = life.runs.find((r) => r.label === 'ohana dev --once'); assert.equal(dev.code, 0, 'dev --once: ' + (dev.err + dev.out).slice(-400));
    const hub = life.runs.find((r) => r.label === 'ohana hub deploy');
    assert.match(hub.out + hub.err, /Nothing was deployed/, 'the documented manual step: hub deploy says it deployed nothing');
    assert.equal(life.runs.find((r) => r.label === 'ohana failover --to rack').code, 0);
    // the bell, for real: a loopback hub (`hub dev`) under the same shims and guard, a visitor rings, `bell once` wakes Aria through the real Reserve and answers — one hub, nothing else is dialled
    await new Promise((r) => holder.close(r));
    const hubProc = await startLong(process.execPath, [...nodeArgs, OHANA_BIN, 'hub', 'dev', '--port', String(hubPort), '--origin', DOOR_ORIGIN, '-C', door.root], { env, ready: /listening on/, label: 'ohana hub dev (guarded)' });
    let bell;
    try {
      const v = visitor('http://127.0.0.1:' + hubPort, { origin: DOOR_ORIGIN });
      await v.send('Who are you?');
      bell = await guarded(['bell', 'once', '-C', door.root], { cwd: door.root });
    } finally { await hubProc.stop(); }
    assert.equal(bell.code, 0, 'bell once: ' + (bell.err + bell.out).slice(0, 400));
    assert.match(bell.out + bell.err, /\b1 hub\b[\s\S]*\b1 message/, 'the bell polled the loopback hub and met the visitor: ' + (bell.out + bell.err).slice(0, 300));
    note(`L19 dynamic: ${door.runs.length + life.runs.length + 2} command runs (incl. a real bell round against a loopback hub) under shims + guard in ${Date.now() - t0} ms`);
    assert.deepEqual(shimProblems(readLog(shims.log)), [], 'a publish tool was called');
    assert.deepEqual(netProblems(readLog(netLog)), [], 'something dialled out');
  });

  it('L19 · the staging script, run with OHANA_STAGE_DIR elsewhere, exits 3 and writes nothing — before it does anything else', async () => {
    const elsewhere = join(base, 'elsewhere');
    const r = await run('bash', [STAGE], { cwd: base, env: { ...env, OHANA_STAGE_DIR: elsewhere, OHANA_DASH_SEED_FILE: join(base, 'no-such-seed') } });
    assert.equal(r.code, 3, r.err + r.out);
    assert.match(r.err, /refused/);
    assert.equal(existsSync(elsewhere), false, 'nothing was written there');
    assert.equal(r.out.trim(), '', 'it said nothing else (no "checking that site/ is current…": it stops first)');
    assert.deepEqual(shimProblems(readLog(shims.log)), [], 'not even a shimmed rsync was reached');
    assert.deepEqual(readdirSync(base).filter((n) => /^stage-/.test(n)), [], 'no temp folder was made');
  });

  it('L19 · the demo (node demo/run-demo.mjs) runs offline: no publisher called, no outside connection, every claim held', async (t) => {
    if (!existsSync(join(REPO, 'demo', 'run-demo.mjs'))) { t.skip('demo/run-demo.mjs does not exist yet'); return; }
    const t0 = Date.now();
    const r = await run(process.execPath, [...nodeArgs, join(REPO, 'demo', 'run-demo.mjs')], { env, timeoutMs: 150000 });
    note(`L19 demo: exit ${r.code} in ${Date.now() - t0} ms`);
    assert.equal(r.code, 0, 'the demo exits 0 only if every claim held: ' + (r.out + r.err).slice(-500));
    assert.deepEqual(shimProblems(readLog(shims.log)), [], 'a publish tool was called');
    assert.deepEqual(netProblems(readLog(netLog)), [], 'something dialled out');
  });
});
