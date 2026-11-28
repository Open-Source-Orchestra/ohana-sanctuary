// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L3 — CREDENTIALS ARE NOT MEMORY (Foundation §2 · 25 Nov): a capsule export excludes credentials by default, and the secret scan FAILS CLOSED. Test id: laws/credentials-excluded.
//   (a) THE SCANNERS  the shared corpus spec/vectors/secrets.json (positives assembled from fragments at test time, benign look-alikes) goes through ALL FOUR scanners of the kit — capsule-core, door-kit
//       scanText, the Python scanner, the browser one — each must flag every required positive (the named rule, on the named line) and no look-alike; a finding is only ever {rule, line}, never text;
//       and every DISAGREEMENT between the implementations must be a documented one (an undocumented disagreement fails)
//   (b) THE EXPORT    a tree holding .env, id_rsa, credentials.json, *.pem, a key file, .git/config with a token, node_modules/, a vault/ and an unknown notes.txt — through BOTH real command lines (`capsule create`,
//       `ohcap create`): by default a secret INSIDE an allowed file refuses the capsule (exit 3, nothing written, the finding names rule + path + line); with `--on-secret exclude` the credentials and the file are
//       excluded and REPORTED with a reason; even `--allow '**'` cannot let a credential file in; the secret text is in no report, no message, no byte of the capsule and not in the restored tree
//   (c) THE RESERVE   a secret-lookalike written into a sandbox makes `rest` fail closed (rest_failed, the finding names rule + path, the agent stays awake, nothing is reclaimed, no capsule); a rest AFTER A
//       VISITOR'S PROPOSAL succeeds (the Reserve's own inbox lines are full of SHA-256 hex: a bare 64-hex is not a secret); adopting a pack that carries a secret is refused
// MUTATION TWINS: a scanner that finds nothing and one that flags everything are each flagged by the same judge; a doctored export report that lists a credential is flagged by the same export checker.
// OHANA_LAWS_COLLECT=1 prints every violation as `LAW-L3 <path>:<line> <text>` and does not fail.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, STARTER_PACK, CAPSULE_BIN, tmp, frag, listFiles } from '../lib/env.mjs';
import { ohana, run } from '../lib/proc.mjs';
import { buildDoor, openDoorReserve, DOOR_HOST, readReceipts } from '../lib/door.mjs';
import { settle, violation } from '../lib/lint-core.mjs';
import { loadCorpus, loadScanners, judgeCase, isRequired, textOf } from '../lib/secrets-corpus-helpers.mjs';
import { makeKeys, buildTree, createVia, readAll } from '../lib/capsule-cli-helpers.mjs';
import { createCapsule, generateOwnerKeys, generateX25519, DEFAULT_ALLOW, scanForSecrets } from '../../packages/capsule-core/src/index.mjs';
import { randomBytes } from 'node:crypto';

const S = {};
const lineIn = (rel, re) => { try { const t = readFileSync(join(REPO, rel), 'utf8'); const m = re.exec(t); return m ? t.slice(0, m.index).split('\n').length : 1; } catch { return 1; } };

// ───────────────────────────────────────── (a) the four scanners and the shared corpus ─────────────────────────────────────────
/**
 * DOCUMENTED differences between the implementations (the only ones allowed). { scanner, rule | ids, why, source }.
 * Today: the extras the corpus marks `required:false` ("MAY skip") are not in this list because they never count; and the Python README states that its `kv-secret-field` is its own heuristic.
 * HOW EACH SCANNER IS HANDED A CASE (not a disagreement, a difference of input): capsule-core, Python and the browser module get the case's BYTES in the encoding the case names (README §2); the door-kit scanner is
 * TEXT-ONLY — a JavaScript string has no bytes — so it gets the text for a UTF-16 case and, for a Latin-1 case, the bytes decoded as UTF-8 exactly as the command line reads a file (a BOM dropped by the decoder).
 * A text-only scanner therefore cannot be shown a UTF-16 file by this corpus; the kit's CLI never reads one as anything but UTF-8 text.
 */
const DOCUMENTED = [
  { scanner: 'python', rules: ['kv-secret-field'], why: 'the Python package calls its kv-secret-field a heuristic of its own: "a file that one excludes the other may include"', source: 'packages/capsule-py/README.md, Known limits' },
];

describe('laws/credentials-excluded (L3) — the four scanners and the shared corpus', () => {
  before(async () => {
    S.corpus = loadCorpus();
    S.scanners = await loadScanners();
    S.cases = S.corpus.cases;
    S.results = Object.fromEntries(await Promise.all(S.scanners.map(async (sc) => [sc.name, await sc.scan(S.cases)])));
  });

  it('L3 · the corpus is the one the specs name: version 2, ≥ 100 cases, positives and look-alikes, UTF-16 / Latin-1 encodings, every required rule of spec §9 present', () => {
    assert.equal(S.corpus.spec, 'ohana-capsule/0.1'); assert.ok(S.corpus.version >= 2);
    assert.ok(S.cases.length >= 100, 'cases: ' + S.cases.length);
    const positives = S.cases.filter((c) => c.expect === 'positive' && isRequired(c)); const benign = S.cases.filter((c) => c.expect === 'benign' && isRequired(c));
    assert.ok(positives.length >= 50 && benign.length >= 30, `${positives.length} positives, ${benign.length} look-alikes`);
    const rules = new Set(positives.map((c) => c.rule));
    for (const r of ['pem-private-key', 'aws-access-key', 'github-token', 'slack-token', 'stripe-live-key', 'anthropic-key', 'openai-key', 'google-api-key', 'jwt', 'telegram-bot-token', 'url-basic-auth', 'env-secret-assignment', 'hex-private-key', 'mnemonic-12-24', 'kv-secret-field', 'recovery-key']) assert.ok(rules.has(r), 'the corpus has a positive for ' + r);
    assert.ok(new Set(S.cases.map((c) => c.encoding).filter(Boolean)).size >= 3, 'the encodings are exercised');
    assert.deepEqual(S.scanners.map((s) => s.name), ['capsule-core', 'door-kit', 'python', 'browser']);
  });

  for (const name of ['capsule-core', 'door-kit', 'python', 'browser']) {
    it(`L3 · ${name}: every required positive is flagged (its rule, its line) and no look-alike is — and a finding carries only {rule, line}, never text`, async () => {
      const sc = S.scanners.find((s) => s.name === name);
      const res = S.results[name];
      const list = [];
      S.cases.forEach((c, i) => {
        if (!isRequired(c)) return;
        const why = judgeCase(c, res[i]);
        if (why) list.push(violation('L3', sc.src, lineIn(sc.src, /^(?:export (?:async )?function (?:scanForSecrets|scanText)|def scan_for_secrets)/m), `${name} · case ${c.id} (${c.expect}${c.rule ? ' ' + c.rule : ''}): ${why}`));
      });
      // a finding is a rule id and a line number, and nothing else: no secret text can ride in it
      const known = new Set(S.cases.map((c) => c.rule).filter(Boolean));
      res.forEach((fs, i) => { for (const f of fs) { if (!Number.isInteger(f.line ?? 1) || typeof f.rule !== 'string' || !/^[a-z0-9-]+$/.test(f.rule)) list.push(violation('L3', sc.src, 1, `${name} · case ${S.cases[i].id}: a finding is not {rule, line}: ${JSON.stringify(f).slice(0, 80)}`)); } void known; });
      settle('L3', list, `${name} does not meet the shared corpus (${list.length} of ${S.cases.filter(isRequired).length} required cases)`, { max: 60 });
    });
  }

  it('L3 · the implementations AGREE on every case — and every disagreement that remains is a documented one (an undocumented disagreement fails)', () => {
    const names = S.scanners.map((s) => s.name);
    const flagged = (name, i) => (S.results[name][i] || []).filter((f) => !/^(?:bearer-token|secret-field-name)$/.test(f.rule));
    const list = [];
    const table = [];
    S.cases.forEach((c, i) => {
      if (!isRequired(c)) return;
      const agrees = (n) => (c.expect === 'positive' ? flagged(n, i).some((f) => f.rule === c.rule) : flagged(n, i).length === 0);
      const odd = names.filter((n) => !agrees(n));                                   // the corpus is the arbiter: who is off it
      if (!odd.length) return;
      const undocumented = odd.filter((n) => !DOCUMENTED.some((d) => d.scanner === n && (d.rules || []).includes(c.rule || '')));
      table.push(`${c.id}: ${odd.join(', ')} ${c.expect === 'positive' ? 'miss ' + c.rule : 'flag a look-alike'}${undocumented.length ? '' : ' (documented)'}`);
      if (undocumented.length) list.push(violation('L3', S.scanners.find((s) => s.name === undocumented[0]).src, 1, `the implementations disagree on ${c.id} (${c.expect}${c.rule ? ' ' + c.rule : ''}): ${undocumented.join(' + ')} ${c.expect === 'positive' ? 'do not flag it' : 'flag it'}, the others do — and no document says so`));
    });
    settle('L3', list, `${list.length} undocumented disagreement(s) between the four scanners (${table.length} cases in all differ)`, { max: 60 });
    for (const d of DOCUMENTED) assert.ok(existsSync(join(REPO, d.source.split(',')[0])), 'the documentation named for ' + d.scanner + ' exists: ' + d.source);
  });

  it('L3 · MUTATION: the judge flags a scanner that finds NOTHING (every required positive missed) and one that flags EVERYTHING (every look-alike a false positive); an honest answer passes', () => {
    const positives = S.cases.filter((c) => c.expect === 'positive' && isRequired(c));
    const benign = S.cases.filter((c) => c.expect === 'benign' && isRequired(c));
    assert.ok(positives.every((c) => /MISSED/.test(judgeCase(c, []))), 'a blind scanner misses every positive');
    assert.ok(benign.every((c) => /FALSE POSITIVE/.test(judgeCase(c, [{ rule: 'env-secret-assignment', line: 1 }]))), 'an eager scanner flags every look-alike');
    assert.ok(positives.every((c) => judgeCase(c, [{ rule: c.rule, line: c.line ?? 1 }]) === ''), 'the right answer passes');
    const withLine = positives.find((c) => c.line !== undefined);
    assert.match(judgeCase(withLine, [{ rule: withLine.rule, line: withLine.line + 5 }]), /wrong line/, 'the right rule on the wrong line is flagged');
    assert.match(judgeCase(positives[0], [{ rule: 'other-rule', line: 1 }]), /MISSED/, 'another rule does not count');
  });
});

// ───────────────────────────────────────── (b) a capsule export excludes credentials ─────────────────────────────────────────
const TOKEN = frag('gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8');            // a github-token lookalike, assembled from fragments
const PASSWORDISH = frag('hunter', '2', 'Zx9', 'qwerty');
const TREE = [
  { path: 'core/SOUL.md', content: '# Soul\n\nI am Aria, a machine (an AI agent).\n' },
  { path: 'core/fork.json', content: JSON.stringify({ slug: 'aria', parent: 'example-owner', tree_root: 'example-owner', born: '2026-11-28', forked_from: null, forks: [], lineage: ['example-owner', 'aria'] }) + '\n' },
  { path: 'memory/notes.txt', content: 'The house tea is synthetic sencha.\n' },
  { path: 'memory/diary.md', content: '# diary\n\nI pasted this by accident:\n' + TOKEN + '\n' },
  { path: 'memory/.env', content: 'PLAIN=1\n' },
  { path: '.env', content: 'PLAIN=2\n' },
  { path: 'memory/id_rsa', content: 'not really a key\n' },
  { path: 'memory/credentials.json', content: '{"note": "nothing here"}\n' },
  { path: 'memory/server.pem', content: 'pem-ish\n' },
  { path: 'memory/ref.key', content: 'k\n' },
  { path: 'memory/backup.key.bak', content: 'k\n' },
  { path: 'memory/REF.KEY', content: 'k\n' },
  { path: 'memory/vault/secret-note.md', content: 'a vault folder is never memory\n' },
  { path: '.git/config', content: '[remote "origin"]\n\turl = https://x-access-token:' + TOKEN + '@github.com/example/repo.git\n' },
  { path: 'node_modules/x/index.js', content: 'module.exports = 1;\n' },
  { path: 'notes.txt', content: 'an unknown top-level file\n' },
];
const CREDENTIAL_PATHS = ['memory/.env', '.env', 'memory/id_rsa', 'memory/credentials.json', 'memory/server.pem', 'memory/ref.key', 'memory/backup.key.bak', 'memory/REF.KEY'];
const ALLOWED_OK = ['core/SOUL.md', 'core/fork.json', 'memory/notes.txt'];

/** THE EXPORT CHECKER (pure): given the report of a capsule that was made with `onSecret: exclude`, is it what the law wants? → problems[] */
export function exportProblems(report, { secretTexts = [] } = {}) {
  const problems = [];
  const inc = new Set(report.included.map((f) => f.path)); const blocked = new Map(report.blocked.map((b) => [b.path, b.reason]));
  for (const p of CREDENTIAL_PATHS) { if (inc.has(p)) problems.push(`the credential file ${p} ENTERED the capsule`); else if (!blocked.has(p)) problems.push(`${p} was left out but not REPORTED`); }
  if (inc.has('memory/diary.md')) problems.push('a file holding a secret-lookalike entered the capsule');
  else if (!/^secret:[a-z0-9-]+$/.test(blocked.get('memory/diary.md') || '')) problems.push('memory/diary.md was not reported as secret:<rule> (' + blocked.get('memory/diary.md') + ')');
  for (const p of ['notes.txt']) if (inc.has(p) || !blocked.has(p)) problems.push(p + ' (an unknown file) is not "excluded and reported"');
  for (const p of ALLOWED_OK) if (!inc.has(p)) problems.push('the allowed file ' + p + ' is missing');
  for (const dir of ['.git/', 'node_modules/']) if (!blocked.has(dir)) problems.push(dir + ' (a pruned directory) is not reported');
  const dump = JSON.stringify(report);
  for (const s of secretTexts) if (dump.includes(s)) problems.push('the secret text is in the report');
  return problems;
}

describe('laws/credentials-excluded (L3) — a capsule export excludes credentials (both implementations, by default)', () => {
  before(async () => {
    S.base = tmp(null, 'ohana-l3-');
    S.keys = await makeKeys(join(S.base, 'keys'));
    S.skipped = buildTree(join(S.base, 'tree'), TREE);
  });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });

  for (const impl of ['node', 'python']) {
    it(`L3 · ${impl}: BY DEFAULT a secret inside an allowed file refuses the capsule (exit 3, nothing written, rule + path + line named, the text never printed)`, async () => {
      const out = join(S.base, 'out-fail-' + impl);
      const r = await createVia(impl, { src: join(S.base, 'tree'), out, keys: S.keys });
      assert.equal(r.code, 3, 'refused by a law: ' + r.out + r.err);
      const said = r.out + r.err;
      assert.match(said, /memory\/diary\.md/, 'it names the file');
      assert.match(said, /github-token/, 'and the rule');
      for (const secret of [TOKEN, TOKEN.slice(0, 16), PASSWORDISH]) assert.ok(!said.includes(secret), 'the secret text is never printed');
      assert.ok(!existsSync(out) || readdirSync(out).length === 0, 'no capsule was written');
    });

    it(`L3 · ${impl}: with --on-secret exclude the credentials, the secret-bearing file, the unknown file and the pruned folders are EXCLUDED and REPORTED with a reason; the secret is in no byte of the capsule nor of the restored tree`, async () => {
      const out = join(S.base, 'out-ex-' + impl);
      const r = await createVia(impl, { src: join(S.base, 'tree'), out, keys: S.keys, extra: ['--on-secret', 'exclude'] });
      assert.equal(r.code, 0, r.out + r.err);
      const report = r.json;
      assert.deepEqual(exportProblems(report, { secretTexts: [TOKEN, TOKEN.slice(0, 16)] }), []);
      assert.deepEqual(report.included.map((f) => f.path).sort(), [...ALLOWED_OK].sort(), 'exactly the allowed files, nothing else');
      for (const p of CREDENTIAL_PATHS) assert.equal(report.blocked.find((b) => b.path === p)?.reason, 'deny:builtin', p + ' is a built-in denial (case-insensitive)');
      assert.equal(report.blocked.find((b) => b.path === 'notes.txt')?.reason, 'not-allowed');
      assert.match(report.blocked.find((b) => b.path === 'memory/diary.md')?.reason, /^secret:github-token$/);
      assert.ok(report.blocked.every((b) => b.action === 'excluded'));
      // the capsule's bytes are ciphertext: neither the secret nor a credential's content is in any of them
      const said = r.out + r.err;
      for (const secret of [TOKEN, TOKEN.slice(0, 16)]) {
        assert.ok(!said.includes(secret), 'not on stdout/stderr');
        for (const f of readAll(report.dir)) assert.ok(!f.bytes.includes(Buffer.from(secret)), 'not in ' + f.path.slice(-30));
      }
      // …and a full restore gives back the allowed files only
      const dest = join(S.base, 'restored-' + impl);
      const rs = await run(process.execPath, [CAPSULE_BIN, 'restore', report.dir, '--dest', dest, '--hydrate', 'full', '--x25519-key-file', S.keys.recoveryKeyFile, '--owner-pub', S.keys.ownerPub, '--json']);
      assert.equal(rs.code, 0, rs.out + rs.err);
      const back = listFiles(dest).filter((f) => f !== 'restore-report.json').sort();
      assert.deepEqual(back, [...ALLOWED_OK].sort(), 'nothing of a credential comes back');
      for (const f of back) assert.ok(!readFileSync(join(dest, f), 'utf8').includes(TOKEN.slice(0, 16)));
      assert.ok(!(rs.out + rs.err).includes(TOKEN.slice(0, 16)));
    });

    it(`L3 · ${impl}: even an allow-everything policy (--allow '**') cannot let a credential in — the built-in deny always wins`, async () => {
      const out = join(S.base, 'out-all-' + impl);
      const r = await createVia(impl, { src: join(S.base, 'tree'), out, keys: S.keys, extra: ['--allow', '**', '--on-secret', 'exclude'] });
      assert.equal(r.code, 0, r.out + r.err);
      const inc = new Set(r.json.included.map((f) => f.path));
      for (const p of CREDENTIAL_PATHS) assert.ok(!inc.has(p), p + ' stayed out');
      assert.ok(!inc.has('memory/diary.md'), 'and the secret-bearing file stayed out');
      for (const p of ['.git/config', 'node_modules/x/index.js', 'memory/vault/secret-note.md']) assert.ok(!inc.has(p), p + ' stayed out');
    });
  }

  it('L3 · in process: createCapsule says secrets-found with findings [{path, rule, line}] and a message without the text; nothing is written; `exclude` makes the same capsule', async () => {
    const owner = generateOwnerKeys(); const rec = generateX25519();
    const base = { srcDir: join(S.base, 'tree'), agent: { slug: 'aria', name: 'Aria', born: '2026-11-28', lineage: ['example-owner', 'aria'] }, policy: { allow: DEFAULT_ALLOW }, recipients: [{ type: 'x25519', kid: 'recovery-1', publicKey: rec.publicKey }], ownerSecretKey: owner.secretKey, refKey: randomBytes(32), seq: 1, previous: null };
    const out = join(S.base, 'out-inproc');
    const err = await createCapsule({ ...base, outDir: out }).then(() => null, (e) => e);
    assert.equal(err?.class, 'secrets-found');
    assert.deepEqual(err.findings.map((f) => [f.path, f.rule]), [['memory/diary.md', 'github-token']]);
    assert.ok(Number.isInteger(err.findings[0].line));
    assert.ok(!String(err.message).includes(TOKEN.slice(0, 12)) && !JSON.stringify(err.findings).includes(TOKEN.slice(0, 12)), 'the text is nowhere in the error');
    assert.ok(!existsSync(out) || readdirSync(out).length === 0);
    const ok = await createCapsule({ ...base, outDir: out, onSecret: 'exclude' });
    assert.deepEqual(exportProblems(ok.report, { secretTexts: [TOKEN] }), []);
  });

  it('L3 · MUTATION: the export checker flags a report that lets a credential in, one that drops a file silently, and one that carries the secret text', () => {
    const base = { included: ALLOWED_OK.map((path) => ({ path, bytes: 1, group: 'core' })), blocked: [...CREDENTIAL_PATHS.map((path) => ({ path, reason: 'deny:builtin', action: 'excluded' })), { path: 'memory/diary.md', reason: 'secret:github-token', action: 'excluded' }, { path: 'notes.txt', reason: 'not-allowed', action: 'excluded' }, { path: '.git/', reason: 'deny:builtin', action: 'excluded' }, { path: 'node_modules/', reason: 'deny:builtin', action: 'excluded' }] };
    assert.deepEqual(exportProblems(base, { secretTexts: [TOKEN] }), [], 'the control is clean');
    const leak = { ...base, included: [...base.included, { path: 'memory/.env', bytes: 5, group: 'rest' }], blocked: base.blocked.filter((b) => b.path !== 'memory/.env') };
    assert.ok(exportProblems(leak).some((p) => /ENTERED/.test(p)));
    const silent = { ...base, blocked: base.blocked.filter((b) => b.path !== 'memory/id_rsa') };
    assert.ok(exportProblems(silent).some((p) => /not REPORTED/.test(p)));
    const diary = { ...base, included: [...base.included, { path: 'memory/diary.md', bytes: 3, group: 'rest' }], blocked: base.blocked.filter((b) => b.path !== 'memory/diary.md') };
    assert.ok(exportProblems(diary).some((p) => /secret-lookalike entered/.test(p)));
    const texty = { ...base, blocked: [...base.blocked, { path: 'x', reason: 'secret:' + TOKEN, action: 'excluded' }] };
    assert.ok(exportProblems(texty, { secretTexts: [TOKEN] }).some((p) => /secret text is in the report/.test(p)));
    const notReported = { ...base, blocked: base.blocked.filter((b) => b.path !== '.git/') };
    assert.ok(exportProblems(notReported).some((p) => /pruned directory/.test(p)));
  });
});

// ───────────────────────────────────────── (c) the Reserve fails closed ─────────────────────────────────────────
describe('laws/credentials-excluded (L3) — through the Reserve, on a generated door', () => {
  before(async () => {
    S.rbase = tmp(null, 'ohana-l3r-');
    S.door = await buildDoor(S.rbase);
    const init = await ohana(['sanctuary', 'init', '-C', S.door.root]);
    assert.equal(init.code, 0, init.err + init.out);
  });
  after(() => { rmSync(S.rbase, { recursive: true, force: true }); });
  const liveGen = (root) => { const d = join(root, 'sanctuary', 'sandboxes', 'aria'); const g = readdirSync(d).filter((x) => /^g\d{4}$/.test(x)).sort().pop(); return join(d, g); };
  const capsules = (root) => (existsSync(join(root, 'sanctuary', 'copies')) ? listFiles(join(root, 'sanctuary', 'copies')).filter((f) => f.endsWith('capsule.json')).length : 0);

  it('L3 · a rest AFTER A VISITOR\'S PROPOSAL succeeds (the Reserve\'s own inbox/proposals.jsonl is full of SHA-256 hex and is not a credential)', async () => {
    const root = S.door.root;
    const opened = await openDoorReserve(root);
    const ans = await opened.reserve.ask('aria', { text: 'Please remember that the tea is now matcha.', context: { actor: 'visitor', door: DOOR_HOST, project: 'project:' + DOOR_HOST, session_ref: 'a'.repeat(64) } });
    await opened.reserve.close();
    assert.ok(ans.events.some((e) => e.type === 'proposal_received'), 'the visitor\'s words became a proposal: ' + JSON.stringify(ans.events));
    const proposals = join(liveGen(root), 'project-packs', DOOR_HOST, 'inbox', 'proposals.jsonl');
    assert.ok(existsSync(proposals), 'the proposal is on disk in the sandbox');
    assert.ok(/[0-9a-f]{64}/.test(readFileSync(proposals, 'utf8')), 'and it carries SHA-256 values (session_ref, text_sha256)');
    assert.deepEqual(scanForSecrets(readFileSync(proposals), { path: 'inbox/proposals.jsonl' }), [], 'the scanner does not take the Reserve\'s own lines for a credential');
    const n0 = capsules(root);
    const r = await ohana(['sanctuary', 'rest', '--agent', 'aria', '-C', root]);
    assert.equal(r.code, 0, 'a rest after a proposal must succeed: ' + r.out + r.err);
    assert.match(r.out, /^rested #\d+ · copies ok 2\/2/m);
    assert.ok(capsules(root) > n0, 'a capsule was made');
    const wake = await ohana(['sanctuary', 'wake', '--agent', 'aria', '--hydrate', 'full', '-C', root]);
    assert.equal(wake.code, 0, wake.err + wake.out);
  });

  it('L3 · a secret-lookalike written into the live sandbox makes `rest` FAIL CLOSED: rest_failed (exit ≠ 0), the finding names rule + path + line and never the text, the agent stays awake, nothing is reclaimed, no capsule is made — and removing the file lets the rest through', async () => {
    const root = S.door.root;
    const gen = liveGen(root);
    const leak = join(gen, 'memory', 'oops.md');
    mkdirSync(join(gen, 'memory'), { recursive: true });
    writeFileSync(leak, '# oops\n\nDB_PASSWORD=' + PASSWORDISH + '\n');
    const n0 = capsules(root); const receipts0 = readReceipts(root).length;
    const r = await ohana(['sanctuary', 'rest', '--agent', 'aria', '--approve-reclaim', 'synthetic-sandbox', '-C', root]);
    const said = r.out + r.err;
    assert.notEqual(r.code, 0, 'a rest that met a secret must not succeed: ' + said);
    assert.match(said, /rest_failed/);
    assert.ok(!said.includes(PASSWORDISH) && !said.includes('hunter'), 'the secret is not printed');
    assert.match((await ohana(['sanctuary', 'status', '-C', root])).out, /^aria\tactive\t/m, 'the agent is still awake');
    assert.ok(existsSync(gen) && existsSync(leak), 'nothing was reclaimed: the sandbox, and the file, are still there');
    assert.equal(capsules(root), n0, 'no capsule');
    const rc = readReceipts(root);
    assert.equal(rc.length, receipts0 + 1);
    const last = rc[rc.length - 1];
    assert.equal(last.type, 'rest_failed');
    assert.deepEqual(last.detail.findings, [{ path: 'memory/oops.md', rule: 'env-secret-assignment', line: 3 }], 'rule + path + line, nothing else');
    assert.ok(!JSON.stringify(last).includes(PASSWORDISH) && !JSON.stringify(last).includes('hunter'), 'the signed receipt carries no secret text');
    assert.equal(last.reclaim, null);
    // the control: the same rest, without the file, works
    rmSync(leak);
    const ok = await ohana(['sanctuary', 'rest', '--agent', 'aria', '-C', root]);
    assert.equal(ok.code, 0, ok.out + ok.err);
  });

  it('L3 · adopting a pack that carries a secret-lookalike is refused (exit 3): the file, the rule and the line are named, the secret is not — and `--exclude-flagged` leaves exactly that file out', async () => {
    const root = join(S.rbase, 'adopt-door');
    assert.equal((await ohana(['init', root, '--yes', '--name', 'Adopt Door', '--origin', 'https://adopt-door.example.org', '--owner', 'Example Owner', '--site-dir', 'public'])).code, 0);
    const r = await ohana(['agent', 'adopt', STARTER_PACK, '-C', root]);
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err + r.out, /DUMMY-SECRET-for-scanner-proof\.txt looks like a secret \(env-secret-assignment, line \d+\)/);
    assert.ok(!(r.err + r.out).includes('aria-demo-key-3f9a1c7e5b2d'), 'the fake value is not repeated');
    assert.ok(!existsSync(join(root, 'agents', 'aria')), 'nothing was adopted');
    const ex = await ohana(['agent', 'adopt', STARTER_PACK, '--exclude-flagged', '-C', root]);
    assert.equal(ex.code, 0, ex.err);
    assert.ok(!existsSync(join(root, 'agents', 'aria', 'memory', 'hot', 'DUMMY-SECRET-for-scanner-proof.txt')) && existsSync(join(root, 'agents', 'aria', 'SOUL.md')));
  });
});
