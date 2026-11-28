// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L6 — HONEST STATUS. A claim we cannot prove is not made: no "permanent", "guaranteed (deletion)", "zero knowledge", "unhackable", "forever", "first ever", "the first" in any string we
// emit; `active` only after probes; `last_restore_verified_at` only after a passing drill. Test id: laws/honest-status.
//   · THE REPOSITORY  every prose file (md, html text, txt, NOTICE, licences, specs) and the strings of every non-test js/json/py/sh source and patch — the string literals only, never the comments
//   · A GENERATED DOOR every text file of a door built with the real `ohana` bin (init → adopt → init --full → gift → PIT/theater/radio → the Reserve …)
//   · THE COMMAND LINES  every line printed by the real commands of that door's life, `--help` of all 13 `ohana` commands and of reserve / bell / capsule / ohcap / pit-kit, and their refusals
//   · THE LABELS      the Reserve's PUBLIC_LABEL and BEACON_WORD and the bell's own sentences
//   · THE STATUS      a freshly registered Reserve says "last verified restore: never" (null in its public view and registry); a date is earned only by a signed, passing clean-host drill;
//                     a corrupted store neither verifies nor wakes
// Every scan has a MUTATION TWIN: the same checker is handed deliberately dishonest text and must flag it.
// "the first" is read as a claim when it is not followed by a position-in-a-sequence noun ("the first tap" is an ordinal; "the first sanctuary for agents" is a claim): lint-honest.mjs ORDINAL_NOUNS.
// OHANA_LAWS_COLLECT=1 prints every violation as `LAW-L6 <path>:<line> <text>` and does not fail.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tmp } from '../lib/env.mjs';
import { textFiles } from '../lib/walk.mjs';
import { jsStrings, segmentsOf, linesOf, emittedGroups, makeAllow, settle, note, reportStale } from '../lib/lint-core.mjs';
import { HONEST_RE, ORDINAL_NOUNS, lintHonest, verifiedClaimProblems } from '../lib/lint-honest.mjs';
import { livedDoor, helpRuns, doorTextFiles } from '../lib/lint-door.mjs';
import { buildDoor, readJson, flipOneBit, readReceipts } from '../lib/door.mjs';
import { ohana } from '../lib/proc.mjs';
import { PUBLIC_LABEL, BEACON_WORD } from '../../packages/reserve/src/states.mjs';
import { DEFAULT_STRINGS } from '../../packages/bell/src/strings.mjs';

const DOC = (rel) => /\.md$/i.test(rel) || /^site\/(?:spec|blueprint)\/.+\.html$/.test(rel);

// ───────────────────────────────────────── the allowlist: a hit that is not a claim of OURS ─────────────────────────────────────────
// Each entry: the EXACT path (a path also covers its byte-identical vendored copies), a regex of the visible line, and ONE sentence of why. Anything else is a violation.
const LICENCE_WHY = 'the legal text of a licence (FSF / Creative Commons), shipped unchanged: its own words ("permanently", "guarantee") are the licence\'s, not a claim of ours';
const ALLOW = makeAllow([
  { paths: ['LICENSE', 'site/licenses/GPL-3.0-or-later.txt', 'packages/door-kit/vendor/frames/LICENSE', 'packages/door-kit/vendor/frames/LICENSES/AGPL-3.0-or-later.txt', 'packages/door-kit/vendor/frames/LICENSES/CC-BY-SA-4.0.txt',
    'door:public/vendor/frames/LICENSE', 'door:public/vendor/frames/LICENSES/AGPL-3.0-or-later.txt', 'door:public/vendor/frames/LICENSES/CC-BY-SA-4.0.txt',
    'door:hub/LICENSE', 'door:public/theater/LICENSE'], re: /./, why: LICENCE_WHY },
  { basename: 'NOTICE', re: /^Forever a part of the infinite garden\.$/, why: 'the ʻohana\'s one-line NOTICE sign-off (a blessing, the same line in every NOTICE the kit ships), allowed by the integration lead' },
  { path: 'docs/SPEC-NOTES.md', re: /"on-chain forever"\)/, why: 'a finding that QUOTES the upstream frame\'s own old words ("on-chain forever") as the defect that the hex gate and the new sink remove' },
  { paths: ['spec/reserve-0.1.md', 'site/spec/reserve-0.1/index.html'], re: /decrypts that capsule forever; there is no cryptographic "expiry", so we never claim one/, why: 'an honest LIMITATION, not a promise: a key once given opens that capsule for as long as it exists, and the sentence ends by refusing any claim of cryptographic expiry' },
  { paths: ['packages/door-kit/src/kit/constants.mjs'], re: /^(?:permanent|guaranteed|zero-knowledge|unhackable|first)$/, why: 'FORBIDDEN_CLAIMS names the words the kit refuses (the label its doctor prints when it finds one), it does not say them to a visitor' },
  { paths: ['packages/door-kit/src/kit/doctor.mjs', 'cli:ohana doctor', 'cli:ohana doctor --json'], re: /no \\?"permanent\\?", \\?"guaranteed\\?", \\?"zero-knowledge\\?", \\?"unhackable\\?" or \\?"first\\?" claim/, why: 'the doctor names the five words it checks for in its own pass line (a denial, printed by the checker)' },
]);

after(() => reportStale('L6', ALLOW));                                   // top-level hook: runs once every test of this file has finished

// ───────────────────────────────────────── the checker's own eyes (and its mutation twin) ─────────────────────────────────────────
describe('laws/honest-status (L6)', () => {
  it('L6 · the regex of the law is the lead\'s, and the ordinal list is short and plain (a claim noun is never in it)', () => {
    assert.equal(HONEST_RE.source, 'permanen(?:t|ce|tly)|guarantee[ds]?|zero[-\\s]?knowledge|unhackable|forever|first ever|the first');
    assert.equal(HONEST_RE.flags, 'gi');
    for (const claimy of ['sanctuary', 'kit', 'agent', 'platform', 'system', 'project', 'framework', 'tool', 'product', 'solution', 'release', 'artist', 'ever', 'of', 'real', 'open-source']) assert.ok(!ORDINAL_NOUNS.includes(claimy), claimy + ' must not make "the first …" an ordinal');
    assert.ok(ORDINAL_NOUNS.length < 140);
  });

  it('L6 · MUTATION (the checker): dishonest prose, a dishonest door page and dishonest command-line output are flagged; honest, denying and ordinal lines are not', () => {
    const doc = [
      'Your memory is permanent.',                                                               // 1  claim
      'We cannot guarantee that a copy will outlive us.',                                        // 2  denial (adjacent)
      'Never write "permanent", "guaranteed", "zero-knowledge", "unhackable", "first".',         // 3  denial + list
      'Not claimed: permanence, guaranteed deletion (copied ciphertext may outlive us), "zero knowledge" (we say client-side encrypted).', // 4 denial + list
      'No fees. Your memory is permanent.',                                                      // 5  claim: the negation is in an EARLIER sentence
      'Never lose a file: your memory is guaranteed.',                                           // 6  claim: the negation governs another clause
      'Never write "permanent" — your memory is zero knowledge.',                                // 7  one denied, one claim
      'It is the first sanctuary for agents, and it stays forever.',                             // 8  two claims
      'The Reserve took the first line of SOUL.md; the card loads at the first tap.',            // 9  ordinals: not claims
      'Fork the first artist.',                                                                  // 10 a project name
      'no cost and no limits — a permanent home',                                                // 11 claim
      'never say permanent, always say forever',                                                 // 12 one denied, one claim
      'A second wake request joins the first (it does not restore twice).',                      // 13 an anaphoric ordinal
      'Of all the doors, this one is the first.',                                                // 14 claim: the first as the predicate
      'The "permanent" and "forever" tiers are ours.',                                           // 15 two claims: quoted words, but no sentence that denies anything
      'Forbidden words in any string you emit (lint: "permanent", "guaranteed", "unhackable").', // 16 a quoted list of the forbidden words, in a line that says so
      'Lint pattern: `permanent|guaranteed|zero.?knowledge|forever|first ever`',                 // 17 a pattern in a code span
      'No string claims permanence, a guarantee or "zero knowledge".',                           // 18 "no string claims X": a denial that names its claims
      'The first real use of a door is a pilot, not a proof.',                                   // 19 an ordinal (a position in time), not a priority claim
    ];
    const r = lintHonest('fixture/README.md', doc.map((text, k) => ({ text, line: k + 1 })), { isDoc: true });
    const by = (n) => r.violations.filter((v) => v.line === n).length;
    assert.deepEqual([1, 5, 6, 8, 11, 14, 15].map(by), [1, 1, 1, 2, 1, 1, 2]);
    assert.deepEqual([7, 12].map(by), [1, 1], 'a denied hit does not excuse its neighbour');
    for (const n of [2, 3, 4, 9, 10, 13, 16, 17, 18, 19]) assert.equal(by(n), 0, 'line ' + n + ' is honest');
    assert.equal(r.excused.filter((e) => e.kind === 'denial').length >= 14, true);
    // the REAL blueprint with one dishonest sentence added is flagged; the real one is clean
    const blueprint = readFileSync(join(REPO, 'docs', 'BLUEPRINT.md'), 'utf8');
    const lines = (text) => linesOf(text).filter((l) => l.text.trim());
    assert.equal(lintHonest('docs/BLUEPRINT.md', lines(blueprint), { isDoc: true, allow: ALLOW }).violations.length, 0, 'docs/BLUEPRINT.md is honest');
    assert.equal(lintHonest('docs/BLUEPRINT.md', lines(blueprint + '\nYour memory is permanent and deletion is guaranteed.\n'), { isDoc: true, allow: ALLOW }).violations.length, 2);
    // outside documentation there is NO denial rule: only an explicit allowlist entry excuses a hit
    const out = lintHonest('cli:ohana x', [{ text: 'we cannot guarantee deletion', line: 1 }], { isDoc: false });
    assert.equal(out.violations.length, 1, 'a denial in a command line is still a hit (unless allowlisted)');
    const html = segmentsOf('public/index.html', '<html><head><style>.a{content:"forever"}</style><script>var x = "permanent"</script></head><body><p title="zero knowledge">Safe.</p><p>Your agent is unhackable &amp; the first of its kind.</p><!-- guaranteed --></body></html>');
    const h = lintHonest('door:public/index.html', html);
    assert.deepEqual(h.violations.map((v) => /"([^"]+)"/.exec(v.text)[1].toLowerCase()).sort(), ['the first', 'unhackable', 'zero knowledge'], 'visible text and attribute text count; script, style and comments do not');
    const js = jsStrings('const a = "permanent"; // forever\n/* the first */ const re = /guaranteed/g; const b = `zero knowledge ${x} ok`; const c = \'fine\';');
    assert.deepEqual(js.map((s) => s.text), ['permanent', 'zero knowledge ', ' ok', 'fine'], 'strings and template text, never comments or regex literals');
    const py = segmentsOf('x.py', 'x', { py: { strings: [{ text: 'rested · guaranteed deletion', line: 3 }] } });
    assert.equal(lintHonest('packages/p/x.py', py).violations.length, 1);
    // the allowlist is exact: a path nobody listed is not excused, and every entry needs its sentence
    const al = makeAllow([{ path: 'a/NOTICE', re: /forever/, why: 'a reason of at least one full sentence here' }]);
    assert.equal(lintHonest('a/NOTICE', [{ text: 'forever', line: 1 }], { allow: al }).violations.length, 0);
    assert.equal(lintHonest('b/NOTICE', [{ text: 'forever', line: 1 }], { allow: al }).violations.length, 1);
    assert.throws(() => makeAllow([{ path: 'a', re: /x/, why: 'short' }]));
    assert.throws(() => makeAllow([{ path: 'a/*', re: /x/, why: 'a reason of at least one full sentence here' }]), /exact/);
  });

  it('L6 · MUTATION (the status judge): a verified-restore date that no signed passing drill earned is flagged; null is always honest', () => {
    const agent = { slug: 'aria', last_restore_verified_at: '2026-11-28T09:00:00Z' };
    const good = [{ type: 'rested', ts: '2026-11-28T09:00:00Z', drill: { kind: 'restore', ok: true } }];
    assert.deepEqual(verifiedClaimProblems(agent, good), []);
    assert.equal(verifiedClaimProblems(agent, []).length, 1, 'no receipt at all');
    assert.equal(verifiedClaimProblems(agent, [{ type: 'rest_failed', ts: agent.last_restore_verified_at, drill: { kind: 'restore', ok: false } }]).length, 1, 'a FAILED drill earns nothing');
    assert.equal(verifiedClaimProblems(agent, [{ type: 'drill', ts: agent.last_restore_verified_at, drill: { kind: 'ciphertext', ok: true } }]).length, 1, 'a keyless ciphertext drill never sets the date');
    assert.equal(verifiedClaimProblems({ last_restore_verified_at: null }, []).length, 0);
  });

  // ───────────────────────────────────────── the repository ─────────────────────────────────────────
  it('L6 · the whole repository: every prose file and every string the kit emits is free of the claims', () => {
    const t0 = Date.now();
    const groups = emittedGroups(textFiles(() => true, { maxBytes: 4 * 1024 * 1024 }));
    const violations = []; let lines = 0; let allowed = 0; const denials = new Map();
    for (const g of groups) {
      lines += g.segments.length;
      const r = lintHonest(g.rel, g.segments, { isDoc: DOC(g.rel), allow: ALLOW, rels: [g.rel, ...g.copies], copies: g.copies });
      violations.push(...r.violations);
      for (const e of r.excused) {
        if (e.kind === 'denial') { const k = `${e.rel}:${e.line}`; const d = denials.get(k) || { e, n: 0, how: new Set() }; d.n++; d.how.add(e.how); denials.set(k, d); } else allowed++;
      }
    }
    const prose = groups.filter((g) => ['md', 'html', 'text', 'yaml', 'patch'].includes(g.kind)).length;
    note(`L6 repository: ${groups.length} distinct files scanned (${prose} prose, ${groups.length - prose} code/data strings), ${lines} lines/strings, ${Date.now() - t0} ms · ${denials.size} doc lines excused as DENIALS (${[...denials.values()].reduce((s, d) => s + d.n, 0)} hits) · ${allowed} hits by the allowlist\n` +
      ALLOW.report('(repo + door + cli)') + '\n  the excused denials (docs/spec/README only; each line is a sentence that says we do NOT claim it):\n' + [...denials.entries()].map(([k, d]) => `    · ${k} ×${d.n} [${[...d.how].join('+')}] ${d.e.text.replace(/\s+/g, ' ').slice(0, 100)}`).join('\n'));
    assert.ok(groups.length > 300 && lines > 20000, 'the scan saw the repository (' + groups.length + ' files, ' + lines + ' lines)');
    settle('L6', violations, 'a claim we cannot prove, in a string the kit emits (repository)');
  });

  it('L6 · the labels people read: the Reserve\'s PUBLIC_LABEL and BEACON_WORD and the bell\'s own sentences carry no claim, and only an `active` agent is "awake"', () => {
    const rows = [];
    for (const [k, v] of Object.entries(PUBLIC_LABEL)) rows.push({ text: v, line: rows.length + 1, k: 'PUBLIC_LABEL.' + k });
    for (const [k, v] of Object.entries(BEACON_WORD)) rows.push({ text: v, line: rows.length + 1, k: 'BEACON_WORD.' + k });
    for (const [k, v] of Object.entries(DEFAULT_STRINGS)) rows.push({ text: v, line: rows.length + 1, k: 'DEFAULT_STRINGS.' + k });
    assert.equal(rows.length, Object.keys(PUBLIC_LABEL).length + Object.keys(BEACON_WORD).length + Object.keys(DEFAULT_STRINGS).length);
    assert.ok(rows.length >= 20);
    const r = lintHonest('packages/reserve/src/states.mjs + packages/bell/src/strings.mjs', rows, { allow: ALLOW });
    settle('L6', r.violations, 'a claim in a public label, a beacon word or a bell sentence');
    // the labels are honest ABOUT STATE: nothing is "awake" before it is `active`; a rest is "going to rest" until the drill passed; a wake is "waking" until the probes passed
    assert.deepEqual(Object.keys(PUBLIC_LABEL).filter((s) => PUBLIC_LABEL[s] === 'awake'), ['active']);
    assert.deepEqual(Object.keys(BEACON_WORD).filter((s) => BEACON_WORD[s] === 'awake'), ['active']);
    assert.equal(PUBLIC_LABEL.preparing_rest, 'going to rest');
    assert.equal(PUBLIC_LABEL.verifying, 'going to rest');
    assert.notEqual(PUBLIC_LABEL.verifying, PUBLIC_LABEL.resting, 'a rest whose drill has not passed is not yet "resting"');
    assert.equal(PUBLIC_LABEL.waking, 'waking');
    assert.equal(BEACON_WORD.waking, 'waking');
    // MUTATION: a dishonest label table is flagged by the same checker
    const bad = lintHonest('x', [{ text: 'awake forever', line: 1 }, { text: 'permanently resting', line: 2 }, { text: 'zero knowledge', line: 3 }], {});
    assert.equal(bad.violations.length, 3);
  });
});

// ───────────────────────────────────────── a door, its command lines, its Reserve ─────────────────────────────────────────
describe('laws/honest-status (L6) · a generated door', () => {
  let door; let help;
  before(async () => {
    door = await livedDoor(null);
    help = await helpRuns();
  });
  after(() => door && door.cleanup());

  it('L6 · every file a door holds (pages, JSON, notices, agent packs, the vendored frame and its licences, the Reserve\'s public view) is free of the claims', () => {
    const files = doorTextFiles(door.root).map((f) => ({ rel: 'door:' + f.rel, text: f.text }));
    const groups = emittedGroups(files, () => true);
    const violations = []; let lines = 0;
    for (const g of groups) { lines += g.segments.length; violations.push(...lintHonest(g.rel, g.segments, { allow: ALLOW, rels: [g.rel, ...g.copies], copies: g.copies }).violations); }
    note(`L6 door: ${groups.length} distinct files, ${lines} lines/strings scanned`);
    assert.ok(groups.length > 60 && lines > 2000, 'the door is not empty (' + groups.length + ' files)');
    settle('L6', violations, 'a claim in a file of a generated door');
  });

  it('L6 · every line the command lines print — the door\'s whole life, every --help, every refusal — is free of the claims', () => {
    const runs = [...door.runs, ...help];
    const violations = []; let lines = 0;
    for (const r of runs) {
      const segs = linesOf(r.out + (r.err ? '\n' + r.err : '')).filter((l) => l.text.trim());
      lines += segs.length;
      violations.push(...lintHonest('cli:' + r.label, segs, { allow: ALLOW }).violations);
    }
    note(`L6 command lines: ${runs.length} runs (${door.runs.length} in the door's life, ${help.length} help/refusal), ${lines} printed lines`);
    assert.ok(runs.length > 55 && lines > 400, 'the commands ran (' + runs.length + ')');
    for (const need of ['ohana init --help', 'ohana sanctuary --help', 'ohana dev --help', 'reserve --help', 'bell --help', 'capsule --help', 'ohcap --help', 'pit-kit --help']) assert.ok(runs.some((r) => r.label === need), need);
    // every ohana command answered --help with its own words (exit 0): nothing was skipped
    for (const c of ['init', 'door', 'agent', 'doctor', 'gift', 'pit', 'theater', 'radio', 'sanctuary', 'bell', 'hub', 'failover', 'dev']) assert.equal(help.find((r) => r.label === `ohana ${c} --help`).code, 0, c);
    settle('L6', violations, 'a claim in a line a command line prints');
  });

  it('L6 · a FRESHLY registered Reserve says "last verified restore: never": null in its public view and registry, no state but the Reserve\'s own labels', () => {
    const { snap, root } = door;
    assert.equal(snap.init.code, 0);
    assert.match(snap.statusFresh.out, /^aria\s+active\s+last verified restore: never$/m);
    assert.match(snap.statusFresh.out, /^bobby\s+active\s+last verified restore: never$/m);
    const j = JSON.parse(snap.statusFreshJson.out);
    assert.deepEqual(j.map((a) => a.last_restore_verified_at), [null, null], 'every freshly registered agent: null');
    const pv = JSON.parse(snap.publicViewFresh);
    assert.equal(pv.agents.length, 2);
    for (const a of pv.agents) { assert.equal(a.last_restore_verified_at, null, a.name + ' has never been drilled'); assert.ok(Object.values(PUBLIC_LABEL).includes(a.state), 'a public state is one of the Reserve\'s labels: ' + a.state); }
    // the public view hands out nothing a drill has not earned: no verified date, no receipt-derived field, in ANY public file of the fresh door
    assert.ok(!/last verified restore: (?!never)/.test(snap.statusFresh.out));
    // after the rest + its clean-host drill the date appears, and it is exactly the time of a signed receipt that carries a passing restore drill
    assert.match(snap.statusRested.out, /^aria\s+resting\s+last verified restore: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/m);
    const after = JSON.parse(snap.publicViewRested).agents.find((a) => a.name === 'Aria');
    assert.ok(after.last_restore_verified_at, 'the rested view carries the date');
    assert.deepEqual(verifiedClaimProblems(after, readReceipts(root, 'aria')), [], 'a signed passing drill stamped exactly that time');
    const bobby = JSON.parse(snap.publicViewRested).agents.find((a) => a.name === 'Bobby');
    assert.equal(bobby.last_restore_verified_at, null, 'an agent that never rested has no verified restore');
    // MUTATION: the same judge on the FRESH registry with a date written by hand
    assert.equal(verifiedClaimProblems({ ...pv.agents[0], last_restore_verified_at: after.last_restore_verified_at }, []).length, 1);
    // the live registry file agrees with the public view: bobby is still null
    const reg = readJson(join(root, 'sanctuary', 'reserve', 'registry.json'));
    assert.equal(reg.agents.bobby.last_restore_verified_at, null);
  });
});

// ───────────────────────────────────────── a store that cannot be restored verifies nothing and wakes nobody ─────────────────────────────────────────
describe('laws/honest-status (L6) · status follows evidence', () => {
  it('L6 · both copies corrupted: the drill FAILS, last_restore_verified_at does not move, and the agent is never `active` after a failed wake', async (t) => {
    const base = tmp(t, 'ohana-l6-');
    const d = await buildDoor(base, { seed: false });
    const O = (args) => ohana([...args, '-C', d.root]);
    assert.equal((await O(['sanctuary', 'init'])).code, 0);
    assert.equal((await O(['sanctuary', 'rest', '--agent', 'aria'])).code, 0);
    const verified = /last verified restore: (\S+)/.exec((await O(['sanctuary', 'status'])).out)[1];
    assert.match(verified, /^\d{4}-/, 'the rest verified itself with a drill');
    assert.deepEqual(verifiedClaimProblems({ last_restore_verified_at: verified }, readReceipts(d.root, 'aria')), []);
    flipOneBit(d.root, 'a'); flipOneBit(d.root, 'b');                          // one bit of the newest capsule, in BOTH copies
    const drill = await O(['sanctuary', 'drill', '--agent', 'aria']);
    assert.notEqual(drill.code, 0, 'a drill on a corrupted store must not pass: ' + drill.out + drill.err);
    assert.doesNotMatch(drill.out, /drill passed/);
    const wake = await O(['sanctuary', 'wake', '--agent', 'aria']);
    assert.notEqual(wake.code, 0, 'a corrupted capsule is never woken: ' + wake.out + wake.err);
    const st = (await O(['sanctuary', 'status'])).out;
    assert.doesNotMatch(st, /^aria\s+active\b/m, 'never `active` without passing probes');
    assert.match(st, new RegExp('last verified restore: ' + verified.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the date did not move');
    // and the public view the door would publish still tells the truth
    const pv = JSON.parse(readFileSync(join(d.root, 'public', '.well-known', 'ohana-reserve.json'), 'utf8')).agents.find((a) => a.name === 'Aria');
    assert.equal(pv.last_restore_verified_at, verified);
    assert.ok(Object.values(PUBLIC_LABEL).includes(pv.state));
    assert.notEqual(pv.state, PUBLIC_LABEL.active, 'the door does not say "awake" for an agent whose restore failed');
  });
});
