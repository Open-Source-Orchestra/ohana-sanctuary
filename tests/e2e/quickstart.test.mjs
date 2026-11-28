// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// docs/QUICKSTART.md is not an illustration: this test EXECUTES its ```bash quickstart``` block, line by line, in one real bash with a temporary HOME, and then checks what the
// ten commands left behind. Exactly four things are substituted — each one is asserted to be present in the document, so the document cannot drift away from the test:
//   1 · `git clone <url>` → a no-op (the checkout is this repository, reached through a symlink named `ohana-sanctuary`)
//   2 · `0xYOUR_PUBLIC_ADDRESS` → the gift-rail's SYNTHETIC demo wallet (nobody owns it)
//   3 · the port 18400 → a free port of 18440–18449, held for a minute until the script binds it (the container is shared)
//   4 · `~/sig.txt` is written by that synthetic wallet: the test is the "wallet" of step 7 and signs the five lines that step 6 prints
// Nothing is deployed, published, posted or spent; the only network is loopback.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync, statSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tmp, freePort } from '../lib/env.mjs';
import { run } from '../lib/proc.mjs';
import { demoOwner } from '../lib/door.mjs';
import { canonicalStatement } from '../../packages/gift-rail/src/wallets.mjs';

const DOC = join(REPO, 'docs', 'QUICKSTART.md');
const SIGNED_AT = '2026-11-28T08:00:00Z';

/** → [{ n, title, command }] from the fenced ```bash quickstart``` block: `# N · title` comments name a step; backslash continuations are joined. */
function steps(doc) {
  const m = /```bash quickstart\n([\s\S]*?)```/.exec(doc);
  assert.ok(m, 'QUICKSTART.md has a ```bash quickstart``` block');
  const out = []; let cur = null;
  for (const raw of m[1].split('\n')) {
    const t = /^#\s*(\d+)\s*·\s*(.*)$/.exec(raw);
    if (t) { cur = { n: Number(t[1]), title: t[2], command: '' }; out.push(cur); continue; }
    if (raw.startsWith('#') || raw.trim() === '') continue;
    assert.ok(cur, 'a command before any "# N ·" title: ' + raw);
    cur.command += (cur.command ? '\n' : '') + raw.replace(/\\$/, '');
  }
  return out;
}

/** The JSON object that starts at the first `start` in `text` (the text around it may be other output): the longest prefix from there that parses. */
function extractJson(text, start) {
  const i = text.indexOf(start);
  assert.ok(i >= 0, 'no ' + start + ' in the output: ' + text.slice(-400));
  for (let end = text.lastIndexOf('}'); end > i; end = text.lastIndexOf('}', end - 1)) { try { return JSON.parse(text.slice(i, end + 1)); } catch { /* a shorter one */ } }
  throw new Error('no JSON object at ' + start + ': ' + text.slice(i, i + 300));
}

describe('e2e/quickstart · the ten commands of docs/QUICKSTART.md, executed', { concurrency: false }, () => {
  const S = {};
  before(() => { S.home = tmp(null, 'ohana-qs-'); });
  after(() => { rmSync(S.home, { recursive: true, force: true }); });

  it('the document has ten numbered commands, and the four substitutions the test makes are exactly the ones the document announces', () => {
    const doc = readFileSync(DOC, 'utf8');
    S.steps = steps(doc);
    assert.deepEqual(S.steps.map((s) => s.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'ten commands, in order');
    assert.ok(S.steps.every((s) => s.command.trim().length > 0), 'every step has a command');
    const all = S.steps.map((s) => s.command).join('\n');
    assert.match(all, /git clone https:\/\/github\.com\/Open-Source-Orchestra\/ohana-sanctuary\.git && cd ohana-sanctuary/);
    assert.match(all, /0xYOUR_PUBLIC_ADDRESS/); assert.match(all, /18400/); assert.match(all, /~\/sig\.txt/);
    assert.match(doc, /exactly four substitutions/); assert.match(doc, /`git clone <url>` becomes a no-op/); assert.match(doc, /`0xYOUR_PUBLIC_ADDRESS` becomes/); assert.match(doc, /the port 18400 becomes/); assert.match(doc, /`~\/sig\.txt` is written by that synthetic wallet/);
    // the document keeps its own promises: nothing that deploys or publishes is among the ten commands
    assert.ok(!/\b(?:wrangler|npm publish|git push|gh |scp |ssh )/.test(all.replace(/git clone [^\n]*/, '')), 'no command deploys, publishes or pushes');
    for (const s of S.steps) assert.ok(!/--(?:key|passphrase|password|token|seed|mnemonic)\b/.test(s.command), 'no secret in argv in step ' + s.n);
  });

  it('runs: every command exits 0 in one bash, and the door, the agent, the bell and the gift rail are what the document says they are', async () => {
    const owner = await demoOwner();
    const port = await freePort(18440, 18449, [], { ttlMs: 60_000 });      // the script binds it some seconds from now (init, adopt, keys…): the demo band is quiet, and the pick is held a minute
    const work = join(S.home, 'work'); mkdirSync(work, { recursive: true });
    symlinkSync(REPO, join(work, 'ohana-sanctuary'));
    // the "wallet" of step 7: it signs exactly the five lines step 6 will print
    const statement = canonicalStatement({ artist: 'Your Name', origin: 'https://my-door.example', evm: owner.address, signedAt: SIGNED_AT });
    writeFileSync(join(S.home, 'sig.txt'), owner.personalSign(statement) + '\n');

    // the script leads its own process group: whatever the commands background (the hub, the bell) is ended with it — `kill 0` at exit
    const lines = ['set -u', 'trap \'trap - EXIT; kill 0\' EXIT'];
    for (const s of S.steps) {
      const cmd = s.command.replace(/git clone \S+/, 'true').replace(/0xYOUR_PUBLIC_ADDRESS/g, owner.address).replace(/18400/g, String(port));
      lines.push(`echo "@@STEP ${s.n}@@"`, cmd, `echo "@@EXIT ${s.n} $?@@"`);
    }
    lines.push('echo "@@END@@"');
    const script = join(S.home, 'quickstart.sh');
    writeFileSync(script, lines.join('\n') + '\n');
    const r = await run('bash', ['--noprofile', '--norc', script], { cwd: work, env: { HOME: S.home, PATH: process.env.PATH }, timeoutMs: 180000, group: true });
    const out = r.out + '\n' + r.err;
    assert.ok(out.includes('@@END@@'), 'the script reached its end (it is ended with its process group, so its own exit status is not the verdict): ' + out.slice(-800));
    const exit = Object.fromEntries([...out.matchAll(/@@EXIT (\d+) (\d+)@@/g)].map((m) => [Number(m[1]), Number(m[2])]));
    assert.deepEqual(exit, Object.fromEntries(S.steps.map((s) => [s.n, 0])), 'every command exited 0: ' + JSON.stringify(exit));
    const stepOut = (n) => (out.split(`@@STEP ${n}@@`)[1] || '').split(/@@EXIT \d+ \d+@@/)[0];

    // 3 · the door
    const door = join(S.home, 'my-door');
    for (const f of ['ohana.config.json', 'public/index.html', 'public/about.html', 'public/contact.html', 'public/llms.txt', 'public/.well-known/ohana.json', 'agents/aria/SOUL.md', 'agents/aria/fork.json', 'bell/bell.config.json', 'hub/worker.js', 'NOTICE-ohana-sanctuary', 'public/vendor/frames/frames.js']) assert.ok(existsSync(join(door, f)), f);
    for (const p of ['index.html', 'about.html', 'contact.html']) assert.equal((readFileSync(join(door, 'public', p), 'utf8').match(/<script src="\/vendor\/frames\/frames\.js" data-frame="[^"]+" defer><\/script>/g) || []).length, 1, p + ' wears the frame once');
    assert.match(readFileSync(join(door, 'agents/aria/SOUL.md'), 'utf8'), /a machine/i, 'the agent says in her soul that she is a machine');
    assert.match(readFileSync(join(door, 'NOTICE-ohana-sanctuary'), 'utf8'), /Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana \(https:\/\/opensourceorchestra\.org\)/, 'the credit line travels');
    assert.match(readFileSync(join(door, 'ohana.config.json'), 'utf8'), new RegExp(owner.address));
    assert.ok(!readFileSync(join(door, 'ohana.config.json'), 'utf8').includes('YOUR_PUBLIC_ADDRESS'));
    // 4 · doctor
    assert.match(stepOut(4), /\d+ checks: \d+ pass · 0 warn · 0 fail · \d+ skipped → all clear/);      // a check that does not apply to this door (no page carries a Content-Security-Policy block) is skipped, never failed
    // 5 · keys + first rest
    const kd = join(door, 'sanctuary', 'keys');
    assert.equal(statSync(kd).mode & 0o777, 0o700);
    for (const f of readdirSync(kd)) assert.equal(statSync(join(kd, f)).mode & 0o777, 0o600, f);
    assert.match(stepOut(5), /rested #1 · copies ok 2\/2/);
    // 6 · the five lines (what the "wallet" signed)
    assert.ok(stepOut(6).includes(statement), 'step 6 prints exactly the five lines the wallet signed');
    // 7 · the rails
    const manifest = JSON.parse(readFileSync(join(door, 'public', 'artist.json'), 'utf8'));
    assert.equal(manifest.wallets.evm, owner.address); assert.equal(manifest.statement, statement);
    const bless = JSON.parse(readFileSync(join(door, 'public', 'x402-bless.json'), 'utf8'));
    assert.ok(bless.accepts.length >= 1 && bless.accepts.every((a) => a.payTo.toLowerCase() === owner.address.toLowerCase()), 'payable only to the signed address');
    assert.match(stepOut(7), /\[pass\] gift\.l21 — no originator wallet, ENS or rail in any gift file/);
    // 8–10 · the hub, the bell, a visitor
    const poll = extractJson(stepOut(10), '{"messages":');      // curl prints without a newline, and the bell's own log lines share the stream: find the object itself
    const agent = poll.messages.filter((m) => m.role === 'agent');
    assert.equal(agent.filter((m) => m.holdNote).length, 1, 'one hold-note while she wakes');
    const answers = agent.filter((m) => !m.holdNote && !m.sleepNote && !m.throttleNote);
    assert.equal(answers.length, 1, 'ONE answer');
    assert.match(answers[0].text, /I am a machine — an AI agent, not a person/);
    assert.match(answers[0].text, /— Aria · a machine \(AI agent\), answering from restored memory$/);
    assert.ok(!/<!--|SPDX/.test(answers[0].text));
    // the whole door is still green after all ten commands, and the background jobs are gone
    const ohanaBin = join(REPO, 'packages', 'door-kit', 'bin', 'ohana.mjs');
    const doc = await run(process.execPath, [ohanaBin, 'doctor', '-C', door]);
    assert.equal(doc.code, 0, doc.out.slice(-600));
    const ps = await run('bash', ['-c', `ps -eo args | grep -F "${door}" | grep -v grep || true`]);
    assert.equal(ps.out.trim(), '', 'the hub and the bell the script started are gone: ' + ps.out);
  });
});
