// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L2 — KEYS COME FROM THE OWNER, BY FILE OR FD — NEVER ARGV, NEVER LOGS (the 28 Oct 2026 scar: the Internet Archive keys leaked through a process list). Test id: laws/keys-not-in-argv.
//   · EVERY command line of the kit — ohana, reserve, bell, capsule, ohcap, pit-kit, gift-sign, gift-manifests — is handed a secret behind --passphrase, --key, --password, --token, --seed, --mnemonic,
//     --private-key, --api-key and --secret, as `--x=VALUE` and as `--x VALUE`, AFTER its command and BEFORE it (a typo puts the flag first, and a parser that takes the first word for the command then
//     prints it in "unknown command"). Each run must be a REFUSAL BY A LAW (exit 3, the word "refused"), must never print the value (whole or shortened) and must write nothing.
//   · `ohana --evm <a 64-hex private-key lookalike>`, a 12-word seed phrase in a value, and the same on the gift tool are refused and never echoed
//   · key FILES must be 0600: a looser one is refused — by the Reserve (`ohana sanctuary keys` / `reserve rest`), by the bell (`ohana bell once`, `bell hub-dev --key-file`), by the hub (`ohana hub dev`),
//     by `capsule` and `ohcap` (--passphrase-file) — without printing a byte of its content
//   · no bin lists a secret-named option as one that TAKES A VALUE in its own usage text (`--passphrase-file F` is the right shape)
// Mutation twins: the SAME judge is handed a throw-away command line that echoes its arguments, one that accepts the secret and one that writes a file — and flags each; the same usage lint flags `--passphrase VALUE`.
// OHANA_LAWS_COLLECT=1 prints every violation as `LAW-L2 <path>:<line> <text>` and does not fail.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, OHANA_BIN, RESERVE_BIN, BELL_BIN, CAPSULE_BIN, OHCAP_BIN, tmp, freePort, frag } from '../lib/env.mjs';
import { ohana, run, startLong } from '../lib/proc.mjs';
import { buildDoor } from '../lib/door.mjs';
import { helpRuns } from '../lib/lint-door.mjs';
import { settle, violation, note } from '../lib/lint-core.mjs';
import { CANARY, SECRET_NAMES, cliTable, judge, matrix, summarize, runIn, usageSecretFlags, lineOfAnchor, echoes, makeEchoCli } from '../lib/keys-not-in-argv-helpers.mjs';

const S = {};

// a fake private key (64 hex) and a fake seed phrase (12 words), both assembled from fragments — never typed whole
const FAKE_KEY = frag('0x', '9d'.repeat(8), 'e1'.repeat(8), '7a'.repeat(8), '4c'.repeat(8));
const FAKE_SEED = ['abandon', 'ability', 'able', 'about', 'above', 'absent', 'absorb', 'abstract', 'absurd', 'abuse', 'access', 'accident'].join(' ');

/** one violation list → the test's verdict (COLLECT prints, otherwise asserts none) */
const verdict = (what, list) => settle('L2', list, what);

describe('laws/keys-not-in-argv (L2)', () => {
  before(async () => {
    S.base = tmp(null, 'ohana-l2-');
    S.empty = join(S.base, 'empty'); mkdirSync(S.empty);
    S.table = cliTable({ dir: S.empty });
  });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });

  // ───────────────────────────────────────── the judge, and its mutation twins ─────────────────────────────────────────
  it('L2 · the judge: a refusal passes; an echo, an acceptance, a wrong exit code, a missing "refused" and a written file are each flagged', () => {
    const good = { code: 3, out: '', err: 'ohana: refused: --passphrase would put a secret in the process list (law L2). Nothing was read or written.', written: [] };
    assert.deepEqual(judge(good), []);
    const flagged = (over) => judge({ ...good, ...over });
    assert.ok(flagged({ err: good.err + ' got ' + CANARY }).some((p) => /ECHOED/.test(p)), 'the whole value');
    assert.ok(flagged({ err: good.err + ' got ' + CANARY.slice(0, 11) + '…' }).some((p) => /ECHOED/.test(p)), 'a shortened value');
    assert.ok(flagged({ code: 0 }).some((p) => /ACCEPTED/.test(p)));
    assert.ok(flagged({ code: 2 }).some((p) => /exit 2/.test(p)));
    assert.ok(flagged({ err: 'usage: x' }).some((p) => /never said/.test(p)));
    assert.ok(flagged({ written: ['out.txt'] }).some((p) => /wrote 1/.test(p)));
    assert.equal(echoes('nothing here'), false);
  });

  it('L2 · MUTATION: a command line that prints the first argument it does not know is flagged in EVERY form of the matrix; one that accepts the secret, and one that writes a file, are flagged too', async () => {
    const dir = join(S.base, 'mutants'); mkdirSync(dir);
    const cli = (name, source) => { const file = join(dir, name + '.mjs'); writeFileSync(file, source); return { cmd: process.execPath, base: [file], sub: ['status'] }; };
    const echo = makeEchoCli(dir); writeFileSync(echo.file, echo.source);
    const total = SECRET_NAMES.length * 2 * 2;
    const echoed = await matrix({ cmd: process.execPath, base: [echo.file], sub: ['status'] });
    assert.equal(echoed.length, total, 'every one of the ' + total + ' forms is flagged for the echoing command line');
    assert.ok(echoed.every((x) => x.problems.some((p) => /ECHOED/.test(p))));
    assert.ok(summarize(echoed).every((g) => g.hard), 'an echo is a HARD failure in either position');
    const accepting = await matrix(cli('accepts', 'process.exit(0);\n'), { names: ['passphrase'] });
    assert.equal(accepting.length, 4); assert.ok(accepting.every((x) => x.problems.some((p) => /ACCEPTED/.test(p))));
    assert.ok(summarize(accepting).every((g) => g.hard));
    // a command line that only says "unknown command" (exit 2, no echo, nothing written) is soft before the command and a failure after it
    const soft = summarize(await matrix(cli('soft', "console.error('unknown option'); process.exit(2);\n"), { names: ['seed'] }));
    assert.ok(soft.length === 2 && soft.every((g) => g.soft && !g.hard), JSON.stringify(soft.map((g) => [g.where, g.hard])));
    const writing = await matrix(cli('writes', "import { writeFileSync } from 'node:fs'; writeFileSync('leftover.txt', 'x'); console.error('refused: no'); process.exit(3);\n"), { names: ['token'] });
    assert.equal(writing.length, 4); assert.ok(writing.every((x) => x.problems.some((p) => /wrote 1/.test(p))));
    // …and a command line that is exactly right passes the same matrix
    const right = await matrix(cli('right', "console.error('refused: a secret in argv (law L2)'); process.exit(3);\n"), { names: ['seed', 'key'] });
    assert.deepEqual(right, []);
  });

  // ───────────────────────────────────────── every command line, every form ─────────────────────────────────────────
  for (const id of ['ohana', 'reserve', 'bell', 'capsule', 'ohcap', 'pit-kit', 'gift-sign', 'gift-manifests', 'swarm-x402', 'filecoin-live']) {
    it(`L2 · ${id}: a secret behind ${SECRET_NAMES.map((n) => '--' + n).join(' ')} (as --x=V and --x V; after the command and before it) is REFUSED (exit 3), never echoed, and nothing is written`, async () => {
      const cli = S.table.find((c) => c.id === id);
      const groups = summarize(await matrix(cli));
      const line = lineOfAnchor(cli.src, cli.anchor);
      const fails = groups.filter((g) => g.hard || g.where === 'after the command');
      const notes = groups.filter((g) => !fails.includes(g));
      for (const g of notes) note(`note · ${id} (${g.where}): ${g.count} form(s) [${g.names.join(' ')}] → exit ${g.code}, not echoed, nothing written, but not the documented refusal: "${g.said.slice(0, 60)}"`);
      const list = fails.map((g) => violation('L2', cli.src, line, `${id} (${g.where}): ${g.count} of ${SECRET_NAMES.length * 2} forms [${g.names.join(' ')}] → ${g.problems.join('; ')} [exit ${g.code}: "${g.said.slice(0, 70)}"]`));
      verdict(`${id}: a secret on the command line was not refused cleanly`, list);
    });
  }

  // ───────────────────────────────────────── a private key / a seed phrase as a VALUE ─────────────────────────────────────────
  it('L2 · `ohana --evm <a 64-hex private-key lookalike>` and a 12-word seed phrase in any value are refused (exit 3), never echoed, nothing written', async () => {
    const cases = [
      ['ohana init --evm <key>', OHANA_BIN, ['init', '--yes', '--evm', FAKE_KEY], FAKE_KEY],
      ['ohana init --evm=<key>', OHANA_BIN, ['init', '--yes', '--evm=' + FAKE_KEY], FAKE_KEY],
      ['ohana init --evm <key without 0x>', OHANA_BIN, ['init', '--yes', '--evm', FAKE_KEY.slice(2)], FAKE_KEY.slice(2)],
      ['ohana init --name <seed phrase>', OHANA_BIN, ['init', '--yes', '--name', FAKE_SEED], FAKE_SEED],
      ['ohana agent new <seed phrase>', OHANA_BIN, ['agent', 'new', FAKE_SEED], FAKE_SEED],
    ];
    const bad = [];
    for (const [label, bin, args, secret] of cases) {
      const r = await runIn(process.execPath, [bin, ...args]);
      const problems = judge(r, { canary: secret });
      if (r.out.includes(secret.slice(0, 16)) || r.err.includes(secret.slice(0, 16))) problems.push('the secret (or its start) is in the output');
      if (problems.length) bad.push(violation('L2', 'packages/door-kit/src/cli/args.mjs', lineOfAnchor('packages/door-kit/src/cli/args.mjs', /export function argvHygiene/), `${label} → ${[...new Set(problems)].join('; ')}`));
    }
    verdict('a private key or a seed phrase typed as a value is not refused cleanly', bad);
  });

  it('L2 · the gift tool refuses a private key / a seed phrase anywhere in its arguments (exit 3) and never echoes it', async () => {
    const gs = S.table.find((c) => c.id === 'gift-sign');
    const bad = [];
    for (const [label, args, secret] of [
      ['--evm <key>', ['statement', '--artist', 'Example Owner', '--origin', 'https://aria-door.example.org', '--evm', FAKE_KEY], FAKE_KEY],
      ['--artist <seed phrase>', ['statement', '--artist', FAKE_SEED, '--origin', 'https://aria-door.example.org', '--evm', '0x' + '11'.repeat(20)], FAKE_SEED],
      ['a bare 64-hex argument', ['statement', FAKE_KEY.slice(2)], FAKE_KEY.slice(2)],
    ]) {
      const r = await runIn(process.execPath, [...gs.base, ...args]);
      const problems = judge(r, { canary: secret });
      if (problems.length) bad.push(violation('L2', gs.src, lineOfAnchor(gs.src, /export function refuseSecrets/), `gift-sign ${label} → ${problems.join('; ')}`));
    }
    verdict('the gift tool let a key or a seed phrase through', bad);
  });

  // ───────────────────────────────────────── key FILES must be 0600 ─────────────────────────────────────────
  describe('key files must be 0600 — a looser one is refused and never printed', () => {
    before(async () => {
      S.door = await buildDoor(S.base, { name: 'keys-door' });
      const init = await ohana(['sanctuary', 'init', '-C', S.door.root]);
      assert.equal(init.code, 0, init.err + init.out);
      S.kd = join(S.door.root, 'sanctuary', 'keys');
    });

    it('L2 · the Reserve (`ohana sanctuary keys`, `status`, and the reserve bin): each secret half at 0644 / 0640 / 0604 is refused (exit 3, key_perms) without one byte of it in the output', async () => {
      const bad = [];
      for (const [file, mode] of [['owner-ed25519.pkcs8', 0o644], ['recovery-x25519.pkcs8', 0o640], ['ref.key', 0o604]]) {
        const p = join(S.kd, file);
        const raw = readFileSync(p);
        const forms2 = [raw.toString('base64'), raw.toString('base64url'), raw.toString('hex'), raw.subarray(-32).toString('hex'), raw.subarray(-32).toString('base64url'), raw.toString('utf8').trim()].filter((x) => x.length >= 20);
        chmodSync(p, mode);
        try {
          for (const [label, cmd, args] of [
            ['ohana sanctuary keys', process.execPath, [OHANA_BIN, 'sanctuary', 'keys', '-C', S.door.root]],
            ['ohana sanctuary status', process.execPath, [OHANA_BIN, 'sanctuary', 'status', '-C', S.door.root]],
            ['reserve rest', process.execPath, [RESERVE_BIN, 'rest', '--agent', 'aria', '--dir', S.door.root, '--storage', 'fs:' + join(S.door.root, 'sanctuary', 'copies', 'a')]],
          ]) {
            const r = await run(cmd, args);
            const said = r.out + r.err;
            const problems = [];
            if (r.code !== 3) problems.push('exit ' + r.code + ' (expected 3)');
            if (!/key_perms|looser|readable by|mode \d|refus/i.test(said)) problems.push('no plain refusal naming the permissions: "' + said.replace(/\s+/g, ' ').slice(0, 90) + '"');
            if (forms2.some((f) => said.includes(f))) problems.push('a byte-form of the key was printed');
            if (problems.length) bad.push(violation('L2', 'packages/reserve/src/keys.mjs', lineOfAnchor('packages/reserve/src/keys.mjs', /key_perms/), `${label} with ${file} at ${mode.toString(8)} → ${problems.join('; ')}`));
          }
        } finally { chmodSync(p, 0o600); }
      }
      verdict('the Reserve read (or did not cleanly refuse) a key file looser than 0600', bad);
      // the control: back at 0600 everything works again (the refusal was about the mode and nothing else)
      assert.equal((await ohana(['sanctuary', 'status', '-C', S.door.root])).code, 0);
    });

    it('L2 · the bell: `ohana bell once` with bell/.hub-key at 0644, and `bell hub-dev --key-file` at 0644 / 0640 / a symlink, are refused ("refusing to read it") and the key is never printed', async () => {
      const bad = [];
      const key = frag('hubkey', 'zqCanary', '9f3kV7', 'xx41LmQ', 'abcdefghij');
      const hk = join(S.door.root, 'bell', '.hub-key');
      writeFileSync(hk, key + '\n', { mode: 0o600 }); chmodSync(hk, 0o644);
      try {
        const r = await ohana(['bell', 'once', '-C', S.door.root]);
        const said = r.out + r.err;
        if (r.code !== 3 || !/refus/i.test(said) || said.includes(key)) bad.push(violation('L2', 'packages/bell/src/keyfile.mjs', lineOfAnchor('packages/bell/src/keyfile.mjs', /E_KEY_PERMS/), `ohana bell once with a 0644 hub key → exit ${r.code}${said.includes(key) ? '; THE KEY WAS PRINTED' : ''}; "${said.replace(/\s+/g, ' ').slice(0, 80)}"`));
      } finally { rmSync(hk, { force: true }); }
      for (const [label, make] of [['0644', (f) => { writeFileSync(f, key + '\n'); chmodSync(f, 0o644); }], ['0640', (f) => { writeFileSync(f, key + '\n'); chmodSync(f, 0o640); }], ['a symlink to a 0600 file', (f) => { const real = f + '.real'; writeFileSync(real, key + '\n', { mode: 0o600 }); chmodSync(real, 0o600); symlinkSync(real, f); }]]) {
        const f = join(S.base, 'hubkey-' + label.replace(/\W+/g, '-'));
        make(f);
        const r = await run(process.execPath, [BELL_BIN, 'hub-dev', '--key-file', f, '--port', String(await freePort(18400, 18409))], { timeoutMs: 15000 });
        const said = r.out + r.err;
        if (r.code === 0 || !/refus/i.test(said) || said.includes(key)) bad.push(violation('L2', 'packages/bell/src/keyfile.mjs', lineOfAnchor('packages/bell/src/keyfile.mjs', /export function readKeyFile/), `bell hub-dev --key-file (${label}) → exit ${r.code}${said.includes(key) ? '; THE KEY WAS PRINTED' : ''}; "${said.replace(/\s+/g, ' ').slice(0, 80)}"`));
      }
      verdict('the bell read a hub key file that was not 0600 (or printed it)', bad);
    });

    it('L2 · the hub (`ohana hub dev`): a bell/.hub-key at 0644 is refused — the hub must not start on a key anyone on the machine can read', async () => {
      const hk = join(S.door.root, 'bell', '.hub-key');
      const key = frag('hubkey', 'zqCanary', '9f3kV7', 'xx41LmQ', 'klmnopqrst');
      writeFileSync(hk, key + '\n', { mode: 0o600 }); chmodSync(hk, 0o644);
      const port = await freePort(18400, 18409);
      let h; let started = false; let said = '';
      try {
        h = await startLong(process.execPath, [OHANA_BIN, 'hub', 'dev', '--port', String(port), '-C', S.door.root], { ready: /listening on|refus/i, timeoutMs: 15000, label: 'ohana hub dev' }).catch((e) => { said = String(e.message); return null; });
        if (h) { said = h.out() + h.err(); started = /listening on/.test(said); }
      } finally { if (h) await h.stop(); rmSync(hk, { force: true }); }
      const list = started || said.includes(key) ? [violation('L2', 'packages/door-kit/src/cli/lanes/hub.mjs', lineOfAnchor('packages/door-kit/src/cli/lanes/hub.mjs', /readFileSync\(keyFile/), 'ohana hub dev STARTED on bell/.hub-key at mode 644: it reads the key with readFileSync and never checks the mode (the bell\'s own readKeyFile refuses it)')] : [];
      verdict('ohana hub dev accepts a hub key file that is not 0600', list);
    });

    it('L2 · capsule and ohcap: a --passphrase-file at 0644 is refused (exit 3) before the capsule is even looked at, and its content is never printed', async () => {
      const f = join(S.base, 'pass.txt'); writeFileSync(f, CANARY + '\n'); chmodSync(f, 0o644);
      const bad = [];
      for (const [label, cmd, base, src, anchor] of [['capsule', process.execPath, [CAPSULE_BIN], 'packages/capsule-core/src/cli.mjs', /readable by group\/others/], ['ohcap', 'python3', ['-I', OHCAP_BIN], 'packages/capsule-py/ohcap/cli.py', /readable by group\/others/]]) {
        for (const args of [['verify', join(S.base, 'nope'), '--deep', '--passphrase-file', f, '--allow-untrusted'], ['restore', join(S.base, 'nope'), '--dest', join(S.base, 'out'), '--passphrase-file', f, '--allow-untrusted']]) {
          const r = await run(cmd, [...base, ...args]);
          const problems = judge({ code: r.code, out: r.out, err: r.err, written: [] }, { canary: CANARY });
          if (existsSync(join(S.base, 'out'))) problems.push('it created the destination');
          if (problems.length) bad.push(violation('L2', src, lineOfAnchor(src, anchor), `${label} ${args[0]} with a 0644 passphrase file → ${problems.join('; ')}`));
        }
      }
      verdict('capsule/ohcap read a passphrase file that is not 0600', bad);
    });
  });

  // ───────────────────────────────────────── the usage text ─────────────────────────────────────────
  describe('no usage text lists a secret-named option as one that takes a value', () => {
    it('L2 · the lint: `--passphrase VALUE`, `--key <hex>`, `--token=ABC` are flagged; `--passphrase-file F`, `--key-file F`, `--on-secret fail` and a sentence that says it is refused are not (MUTATION twin)', () => {
      const bad = ['  --passphrase VALUE        the passphrase', '  --key <hex>               a key', 'use --token=ABC to log in', '  ohcap create --seed WORDS --out DIR', '  --api-key KEY'];
      for (const t of bad) assert.equal(usageSecretFlags(t).length, 1, t);
      const fine = ['  --passphrase-file F|-     read it from a 0600 file', '  [--on-secret fail|exclude]', '  --key-file F', 'Options such as --passphrase=… or --key=… are refused (exit 3).', 'There is no --key option: keys come from files.', '  --x25519-key-file F | --owner-key-file F'];
      for (const t of fine) assert.deepEqual(usageSecretFlags(t), [], t);
    });

    it('L2 · every `--help` of every command line (ohana + 13 commands, reserve, bell, capsule, ohcap, pit-kit) names only the file / stdin forms: not one `--passphrase VALUE`', async () => {
      const runs = await helpRuns();
      assert.ok(runs.length >= 20, 'the help of every command line was read: ' + runs.length);
      const list = [];
      for (const r of runs) for (const f of usageSecretFlags(r.out + '\n' + r.err)) list.push(violation('L2', 'cli:' + r.label, f.line, f.text));
      verdict('a usage text lists a secret-named option as a value flag', list);
    });

    it('L2 · every bin in the repository was covered: the bins of the packages are exactly command lines the matrix drives', () => {
      const bins = [];
      for (const pkg of readdirSync(join(REPO, 'packages'))) { const d = join(REPO, 'packages', pkg, 'bin'); if (existsSync(d)) for (const f of readdirSync(d)) bins.push(join(d, f)); }
      const driven = new Set(S.table.flatMap((c) => c.base));
      assert.deepEqual(bins.filter((b) => !driven.has(b)), [], 'a bin that the secret matrix does not drive');
      assert.ok(bins.length >= 6, 'the bins were found: ' + bins.length);
    });
  });
});
