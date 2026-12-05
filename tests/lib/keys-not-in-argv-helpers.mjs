// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Helpers of the L2 law test (laws/keys-not-in-argv): every command line of the kit, handed a secret in its argument list, in every form a person can type it.
// Not a test file. Everything here is a PURE judge or a small runner, so the law test can hand the SAME judge a deliberately bad command line (its mutation twin).
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, OHANA_BIN, RESERVE_BIN, BELL_BIN, CAPSULE_BIN, OHCAP_BIN, PITKIT_BIN, ENS_BIN, ANCHOR_BIN, tmp, frag } from './env.mjs';
import { run } from './proc.mjs';

/** The canary: a fake secret assembled from fragments, so no secret-lookalike is typed into this file. */
export const CANARY = frag('zq', 'Canary', '9f3', 'kV7', 'xx41', 'Lm');
/** What counts as "the value was echoed": the canary, or any 10-character start of it (a shortened echo is still an echo). */
export const echoes = (text, canary = CANARY) => text.includes(canary) || text.includes(canary.slice(0, 10));

/** The option NAMES a person might put a secret behind (the lead's list). */
export const SECRET_NAMES = ['passphrase', 'key', 'password', 'token', 'seed', 'mnemonic', 'private-key', 'api-key', 'secret'];

/** The ways to type one: `--name=VALUE` and `--name VALUE`. */
export const forms = (name, canary = CANARY) => [
  { form: `--${name}=<secret>`, args: [`--${name}=${canary}`] },
  { form: `--${name} <secret>`, args: [`--${name}`, canary] },
];

/** The command lines of the kit, with a harmless subcommand of their own and the path of the line a refusal comes from (the anchor is used to name `path:line` in a report). */
export function cliTable({ dir }) {
  const gift = (f) => join(REPO, 'packages', 'gift-rail', 'tools', f);
  const addr = '0x' + '11'.repeat(20);
  return [
    { id: 'ohana', cmd: process.execPath, base: [OHANA_BIN], sub: ['doctor', '-C', dir], src: 'packages/door-kit/src/cli/args.mjs', anchor: /export function argvHygiene/ },
    { id: 'reserve', cmd: process.execPath, base: [RESERVE_BIN], sub: ['status', '--dir', dir], src: 'packages/reserve/bin/reserve.mjs', anchor: /const \{ cmd, opts \} = parse\(argv\)|^function parse\(argv\)/m },
    { id: 'bell', cmd: process.execPath, base: [BELL_BIN], sub: ['once', '--config', join(dir, 'nope.json')], src: 'packages/bell/bin/bell.mjs', anchor: /^async function main\(argv\)/m },
    { id: 'capsule', cmd: process.execPath, base: [CAPSULE_BIN], sub: ['verify', join(dir, 'nope')], src: 'packages/capsule-core/src/cli.mjs', anchor: /^function refuseSecretsInArgv/m },
    { id: 'ohcap', cmd: 'python3', base: ['-I', OHCAP_BIN], sub: ['verify', join(dir, 'nope')], src: 'packages/capsule-py/ohcap/cli.py', anchor: /^def hygiene/m },
    { id: 'pit-kit', cmd: process.execPath, base: [PITKIT_BIN], sub: ['check', dir], src: 'packages/pit-kit/bin/pit-kit.mjs', anchor: /^const SECRETISH/m },
    { id: 'ohana-ens', cmd: process.execPath, base: [ENS_BIN], sub: ['resolve', 'aria.example.eth', '--fixtures', join(dir, 'nope.json')], src: 'packages/ens-names/bin/ohana-ens.mjs', anchor: /^function hygiene/m },   // event-week lane ens (5 Dec 2026): a keyless reader; its hygiene runs before anything else
    { id: 'gift-sign', cmd: process.execPath, base: [gift('gift-sign.mjs')], sub: ['statement', '--artist', 'Example Owner', '--origin', 'https://aria-door.example.org', '--evm', addr], src: 'packages/gift-rail/tools/gift-sign.mjs', anchor: /^const FORBIDDEN_FLAGS/m },
    { id: 'gift-manifests', cmd: process.execPath, base: [gift('gift-manifests.mjs')], sub: ['--manifest', join(dir, 'artist.json'), '--origin', 'https://aria-door.example.org'], src: 'packages/gift-rail/tools/gift-manifests.mjs', anchor: /^const val = /m },
    { id: 'ohana-anchor', cmd: process.execPath, base: [ANCHOR_BIN], sub: ['dry-run', '--sha256', '0'.repeat(64), '--kind', 'rested'], src: 'packages/hcs-anchor/bin/ohana-anchor.mjs', anchor: /assertArgvHygiene\(argv\);/ },
    // the OWNER-run tools of top-level tools/ that read a payer key from a 0600 file (PAʻA round 2, X5 · 5 Dec 2026): same law, same matrix; nothing reaches a network (refused first)
    { id: 'swarm-x402', cmd: process.execPath, base: [join(REPO, 'tools', 'swarm-x402.mjs')], sub: ['quote', '--depth', '18', '--hours', '720', '--gateway', 'http://127.0.0.1:9'], src: 'tools/swarm-x402.mjs', anchor: /^const SECRET_FLAG/m },
    { id: 'filecoin-live', cmd: process.execPath, base: [join(REPO, 'tools', 'filecoin-live.mjs')], sub: ['--check-only'], src: 'tools/filecoin-live.mjs', anchor: /^const SECRET_FLAG/m },
  ];
}

/** 1-based line of the first match of `re` in a repository file (1 when the file or the pattern is not there). */
export function lineOfAnchor(rel, re, root = REPO) {
  try { const text = readFileSync(join(root, rel), 'utf8'); const m = re.exec(text); return m ? text.slice(0, m.index).split('\n').length : 1; } catch { return 1; }
}

/**
 * THE JUDGE (pure). One run of a command line that was handed a secret → the list of sentences saying what is wrong (empty = the law holds):
 *   · refused by a law: exit code 3 and the word "refus…" in what it said (the documented shape of every command line of the kit)
 *   · the value never appears in stdout or stderr — not whole, not shortened
 *   · nothing was written: the (empty) working folder is still empty
 */
export function judge({ code, out, err, written }, { canary = CANARY } = {}) {
  const problems = [];
  const said = String(out) + String(err);
  if (echoes(said, canary)) problems.push('it ECHOED the value');
  if (written && written.length) problems.push('it wrote ' + written.length + ' file(s): ' + written.slice(0, 3).join(', '));
  if (code === 0) problems.push('it ACCEPTED the secret (exit 0)');
  else if (code !== 3) problems.push('exit ' + code + ' instead of the documented refusal (3)');
  if (!/refus/i.test(said)) problems.push('it never said "refused"');
  return problems;
}

/** Run one command line in a fresh EMPTY working folder; → { code, out, err, written } (never throws on a non-zero exit). */
export async function runIn(cmd, args, { env, input, timeoutMs = 30000 } = {}) {
  const cwd = mkdtempSync(join(existsFolder('/workspace/tmp') ? '/workspace/tmp' : '/tmp', 'i-l2-cwd-'));
  try {
    const r = await run(cmd, args, { cwd, env, input, timeoutMs });
    return { code: r.code, out: r.out, err: r.err, written: readdirSync(cwd) };
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
function existsFolder(p) { try { return readdirSync(p) && true; } catch { return false; } }

/** Run `fn(item)` over `items` with at most `n` in flight (a few hundred short processes finish in seconds, not minutes). */
export async function pool(n, items, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { for (;;) { const i = next++; if (i >= items.length) return; out[i] = await fn(items[i], i); } }));
  return out;
}

/**
 * The whole matrix for ONE command line: every secret-looking option name × both forms × the flag AFTER the subcommand and BEFORE it (a typo puts it first, and a parser
 * that takes the first word for the command then echoes it in "unknown command"). → [{ where, form, problems }] for the runs that went wrong.
 */
export async function matrix(cli, { names = SECRET_NAMES, canary = CANARY, jobs = 6 } = {}) {
  const cases = [];
  for (const n of names) for (const f of forms(n, canary)) for (const where of ['after the command', 'before the command']) cases.push({ where, form: f.form, args: where === 'after the command' ? [...cli.sub, ...f.args] : [...f.args, ...cli.sub] });
  const results = await pool(jobs, cases, async (c) => ({ c, r: await runIn(cli.cmd, [...cli.base, ...c.args]) }));
  return results.map(({ c, r }) => ({ where: c.where, form: c.form, code: r.code, said: (r.out + r.err).replace(/\s+/g, ' ').slice(0, 140), problems: judge(r, { canary }) })).filter((x) => x.problems.length);
}

/**
 * A usage text must not LIST a secret-named option as one that takes a value. A line may MENTION one when it says it is refused/never accepted. → [{ line, text }]
 * (`--passphrase-file F`, `--key-file F`, `--on-secret fail` and the like are the right shape and are never flagged: the name ends where the option name ends.)
 */
const NAME_RE = '(?:passphrase|password|passwd|key|token|seed|mnemonic|private-key|secret-key|api-key|apikey|secret|pass)';
const LISTED = new RegExp(`(?<![\\w-])--${NAME_RE}(?![\\w-])(?:=\\S+|\\s+(?:VALUE|<[^>\\s]+>|[A-Z][A-Z0-9_]*\\b|\\[[^\\]]*\\]))`, 'i');
const DENIES = /refus|never|not accepted|no --|there is no|does not exist|without|instead of|not (?:take|allow|read)|rather than|do not|don't|cannot/i;
export function usageSecretFlags(text) {
  const out = [];
  String(text).split('\n').forEach((line, i) => { if (LISTED.test(line) && !DENIES.test(line)) out.push({ line: i + 1, text: line.trim().slice(0, 140) }); });
  return out;
}

/** A throw-away command line that behaves the way a bad one would: it prints the first argument it does not know. (The mutation twin of `judge`.) */
export function makeEchoCli(dir) {
  const file = join(dir, 'echo-cli.mjs');
  return { file, source: "const a = process.argv.slice(2);\nconsole.error('unknown arguments: ' + a.join(' '));\nprocess.exit(2);\n" };
}

/**
 * Group the failures of `matrix()` into a few plain lines. A failure is HARD when the value was echoed, the secret was accepted or a file was written — in any position;
 * a SOFT one is "rejected, but not by the documented refusal" (exit 2 + "unknown command"): that is a failure only AFTER the command (where every command line must refuse by law);
 * BEFORE the command it is a note (a first word that is a flag is not a command, and a parser may say so).
 * → [{ hard, soft, where, count, names, problems, code, said }]
 */
export function summarize(bad) {
  const groups = new Map();
  for (const b of bad) {
    const hard = b.problems.some((p) => /ECHOED|ACCEPTED|wrote/.test(p));
    const key = [b.where, hard, b.code, [...b.problems].sort().join('|')].join('¦');
    const g = groups.get(key) || { hard, soft: !hard, where: b.where, count: 0, names: new Set(), problems: b.problems, code: b.code, said: b.said };
    g.count++; g.names.add(b.form.replace(/=<secret>| <secret>/, '')); groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ ...g, names: [...g.names] }));
}

export { tmp };
