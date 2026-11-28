// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L22 — TRUST ANCHOR BY DEFAULT (hardening wave X · PAʻA CAP-1 / CAP-8 / SITE-3 / RES-12 · 28 Nov). A capsule is verified or restored only against the owner key the CALLER names (`expectedOwnerPub`,
// `--owner-pub`) or an explicit opt-out (`allowUntrusted: true`, `--allow-untrusted`); anything else is `owner-untrusted`, in Node, Python and the browser code, before a manifest or a chunk is read;
// `trusted` is never true for a bad signature or a lying id; a capsule planted by another key is refused; the Reserve always passes its registered owner key. Test id: laws/trust-anchor.
//   · THE SPEC is a pure function written from the law (expectedFor): six kinds of capsule (the owner's · a stranger's, built with only the owner's PUBLIC recovery key · a copied owner key · a flipped signature ·
//     a lying capsule_id validly signed · no signature) × eight anchor settings (none · the owner's key · a key that signed nothing · the stranger's key · the opt-out alone and beside each key) + ten sloppy
//     opt-outs (1, "true", {}, [true], 0, false, null, "" … — only the boolean `true` counts). Four operations each: shallow verify, deep verify, header inspection, restore.
//   · THREE IMPLEMENTATIONS meet that table and AGREE cell by cell: the Node library, the browser module (site/js/capsule-web.mjs — plain ES module + WebCrypto, run in Node exactly as a page loads it) and the
//     Python library (a driver under `python3 -I`); the refusal happens AT THE HEADER (the source is asked for capsule.json and capsule.sig only; a wrong key still says owner-untrusted, never wrong-key;
//     nothing is written); a chain's predecessor is held to the same anchor. THE TWO COMMAND LINES (`capsule`, `ohcap`) meet the same table through the real bins: exit 1 + owner-untrusted + a hint naming
//     both flags, nothing written, `verify --previous` anchored too.
//   · A PLANTED CAPSULE (same agent, same file names, the owner's agent_ref copied, a SOUL.md that even says "Aria", the identity probe carried, the attacker's own owner key) is refused by all five surfaces —
//     and by THE RESERVE: one copy planted at the head's path (the key-free drill and the restore drill both refuse it, the wake uses the honest copy), every copy planted (the wake is refused), and the
//     attacker's capsule at ITS OWN path named as the head by the caller (adoption: here the anchor is the only defence left — stale-copy, capsule_id and the probes all pass). The Reserve ALWAYS names its
//     registered owner key: a full life (rest · wake · additive wake · restore, key-free and canary drills · rest with reclaim · the owner verb reclaim · adoption) is recorded at the engine and every call
//     carries it, none opts out; and a static lint reads every product-code caller of the engine.
//   · THE RECEIPT VERIFIERS exported by the kit require an ownerPub (RES-12): packages/reserve (verifyReceipt, verifyReceiptChain, verifyReceiptLines — landed, tested) and the browser port in
//     site/js/sim-core.mjs. Both landed after the first run of this file found them open (RES-12b — a junk anchor, `ownerPub: null`, read as "trust the first signer" in verifyReceiptChain — in the Reserve,
//     and the browser port, which still failed open): a key that is not a key throws, opt-out or not; their `todo` flags are gone.
//   · STATIC: every command line in a document, a README, a spec, a site string or a text the kit emits (--help of the bins, a generated door's files, doctor / sanctuary output) that runs `capsule` / `ohcap` /
//     `python -m ohcap` with verify, restore or inspect carries --owner-pub or --allow-untrusted (pure lint, with a mutation fixture). The first run found three that did not (a guide and a build brief, both fixed);
//     the ledger of exceptions, OPEN, is empty — an entry there is a finding for somebody, never a tolerance.
// MUTATION TWINS: a copy of capsule-core with the default flipped to fail-open (and five other single lines: any truthy opt-out · trusted ignoring ownerMatches · trusted ignoring the signature · the opt-out
// beating a wrong anchor · the predecessor not anchored), a copy of the browser module, a copy of ohcap, copies of the Reserve (its bridge handing it an engine that opts out; each of the three call sites of its
// copies module naming no anchor; its receipt verifiers with the RES-12 fix reverted) each turn the matching check RED; the judges are handed deliberately wrong rows, logs and lines.
// OHANA_LAWS_COLLECT=1 prints every violation as `LAW-L22 <path>:<line> <text>` and does not fail.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CAPSULE_BIN, OHCAP_BIN, tmp } from '../lib/env.mjs';
import { ohana, run } from '../lib/proc.mjs';
import { buildDoor } from '../lib/door.mjs';
import { helpRuns, doorTextFiles } from '../lib/lint-door.mjs';
import { textFiles, isCode } from '../lib/walk.mjs';
import { emittedGroups, linesOf, makeAllow, reportStale, settle, violation, note, isTestPath } from '../lib/lint-core.mjs';
import { pool, lineOfAnchor } from '../lib/keys-not-in-argv-helpers.mjs';
import * as H from '../lib/trust-anchor-helpers.mjs';

const setting = (id) => H.SETTINGS.find((s) => s.id === id);
const ENGINE = { node: ['packages/capsule-core/src/engine.mjs', /export async function readAndCheckHeader/], web: ['site/js/cw/engine.mjs', /export async function readAndCheckHeader/], py: ['packages/capsule-py/ohcap/trust.py', /def judge_owner/] };
/** problem sentences → violations that point at the code which should have refused (path:line of the anchor) */
const asViolations = (list, [rel, re]) => list.map((text) => violation('L22', rel, lineOfAnchor(rel, re), text));
const CAPSULE_CLI = [process.execPath, CAPSULE_BIN];
const OHCAP_CLI = ['python3', '-I', OHCAP_BIN];
const CLI = { capsule: { bin: CAPSULE_CLI, src: ['packages/capsule-core/src/cli.mjs', /^async function cmdRestore/m] }, ohcap: { bin: OHCAP_CLI, src: ['packages/capsule-py/ohcap/cli.py', /^def _failure_line/m] } };
const CLI_KINDS = ['honest', 'stranger', 'copied-owner-pub', 'bad-signature'];
const CLI_SETTINGS = ['none', 'owner', 'other', 'stranger-key', 'opt-out', 'owner+opt-out', 'other+opt-out'].map(setting);

const S = {};
before(async () => {
  S.base = tmp(null, 'ohana-l22-');
  S.world = await H.buildWorld(join(S.base, 'world'));
});
after(() => { rmSync(S.base, { recursive: true, force: true }); });

// ───────────────────────────────────────── the spec and the judge ─────────────────────────────────────────
describe('laws/trust-anchor (L22) · the spec, and a judge that can fail', () => {
  it('L22 · the spec by hand: refused unless the caller names the RIGHT key or opts out with the boolean true; trusted only when the signature, the id AND the owner key are right; an anchor beats the opt-out', () => {
    const E = H.expectedFor;
    const cell = (kind, id) => { const e = E(kind, setting(id)); return [e.refused, e.trusted, e.classes.join('+')]; };
    assert.deepEqual(cell('honest', 'none'), [true, false, 'owner-untrusted']);
    assert.deepEqual(cell('honest', 'owner'), [false, true, '']);
    assert.deepEqual(cell('honest', 'other'), [true, false, 'owner-untrusted']);
    assert.deepEqual(cell('honest', 'opt-out'), [false, false, ''], 'the opt-out proceeds but says it is untrusted');
    assert.deepEqual(cell('honest', 'owner+opt-out'), [false, true, ''], 'a matching anchor beside the opt-out is trusted');
    assert.deepEqual(cell('honest', 'other+opt-out'), [true, false, 'owner-untrusted'], 'an anchor, once given, always wins');
    assert.deepEqual(cell('stranger', 'none'), [true, false, 'owner-untrusted']);
    assert.deepEqual(cell('stranger', 'owner'), [true, false, 'owner-untrusted'], 'the owner key refuses the stranger');
    assert.deepEqual(cell('stranger', 'stranger-key'), [false, true, ''], 'an anchor is whatever the caller names');
    assert.deepEqual(cell('stranger', 'opt-out'), [false, false, '']);
    assert.deepEqual(cell('copied-owner-pub', 'owner'), [false, false, 'signature-invalid'], 'a copied public key is not the owner: never trusted');
    assert.deepEqual(cell('bad-signature', 'owner'), [false, false, 'signature-invalid']);
    assert.deepEqual(cell('bad-signature', 'owner+opt-out'), [false, false, 'signature-invalid']);
    assert.deepEqual(cell('bad-capsule-id', 'owner'), [false, false, 'capsule-id-mismatch'], 'a lying id is not trusted even when the owner key signed it');
    assert.deepEqual(cell('no-signature', 'none'), [true, false, 'owner-untrusted+signature-missing']);
    for (const v of H.SLOPPY) assert.equal(H.expectedFor('honest', H.sloppySetting(v)).refused, true, JSON.stringify(v) + ' is not an opt-out');
    assert.equal(H.expectedFor('honest', { id: 'x', optOut: true }).refused, false);
    // the chain: the predecessor answers to the same anchor
    assert.deepEqual(H.expectedChain('chain-ok', setting('owner')).classes, []);
    assert.deepEqual(H.expectedChain('chain-ok', setting('none')).classes, ['owner-untrusted', 'previous-invalid']);
    assert.deepEqual(H.expectedChain('chain-hop', setting('owner')).classes, ['previous-invalid']);
    assert.deepEqual(H.expectedChain('chain-hop', setting('opt-out')).classes, ['previous-mismatch']);
  });

  it('L22 · MUTATION (the judge): rows that fail open are flagged — a refused capsule accepted, a trusted stranger, a trusted bad signature, a sloppy opt-out that counted, a restore that wrote files, a deep verify that trusts', () => {
    const goodRow = (kind, s) => {
      const e = H.expectedFor(kind, s);
      const wrote = e.ok ? { 'core/SOUL.md': 'x' } : null;
      return { verify: { ok: e.ok, classes: e.classes, trusted: e.trusted }, deep: { ok: (kind === 'honest' || kind === 'stranger') && e.ok, classes: e.classes, trusted: e.trusted }, inspect: { ok: e.ok, classes: e.classes, trusted: e.trusted }, restore: { ok: e.ok, first: e.first, trusted: e.trusted, ownerTrusted: e.trusted, tree: wrote } };
    };
    for (const kind of H.KIND_IDS) for (const s of [...H.SETTINGS, ...H.SLOPPY.map(H.sloppySetting)]) assert.deepEqual(H.judgeRow(kind, s, goodRow(kind, s), 't'), [], `a conforming row passes: ${kind} × ${s.id}`);
    const flagged = (kind, id, edit, re) => {
      const s = setting(id) ?? H.sloppySetting(JSON.parse(id.slice('opt-out:'.length)));
      const row = structuredClone(goodRow(kind, s)); edit(row);
      const p = H.judgeRow(kind, s, row, 't');
      assert.ok(p.length >= 1 && p.some((x) => re.test(x)), `${kind} × ${id}: ${JSON.stringify(p)}`);
    };
    flagged('stranger', 'none', (r) => { r.verify = { ok: true, classes: [], trusted: false }; }, /shallow verify reports exactly/);
    flagged('stranger', 'none', (r) => { r.restore = { ok: true, first: null, trusted: false, ownerTrusted: false, tree: { 'core/SOUL.md': 'x' } }; }, /restore ok === false/);
    flagged('stranger', 'owner', (r) => { r.restore.tree = { 'core/SOUL.md': 'x' }; }, /writes NOTHING/);
    flagged('stranger', 'opt-out', (r) => { r.verify.trusted = true; }, /trusted === false/);
    flagged('honest', 'opt-out', (r) => { r.restore.ownerTrusted = true; }, /owner_trusted === false/);
    flagged('bad-signature', 'owner', (r) => { r.verify.trusted = true; }, /trusted === false/);
    flagged('copied-owner-pub', 'owner', (r) => { r.inspect.trusted = true; }, /inspection trusted === false/);
    flagged('bad-capsule-id', 'owner', (r) => { r.deep.trusted = true; }, /deep verify trusted === false/);
    flagged('honest', 'opt-out:1', (r) => { r.verify = { ok: true, classes: [], trusted: false }; r.restore = { ok: true, first: null, trusted: false, ownerTrusted: false, tree: { 'core/SOUL.md': 'x' } }; }, /shallow verify reports exactly/);
    flagged('honest', 'other+opt-out', (r) => { r.verify = { ok: true, classes: [], trusted: false }; }, /shallow verify reports exactly/);
    assert.ok(H.judgeRow('honest', setting('none'), { verify: { threw: 'bad-options:x' } }, 't').some((x) => /threw/.test(x)), 'a row that threw is a problem, not a pass');
    // the agreement judge sees one disagreeing cell
    const a = new Map([['honest|none', { verify: { ok: false, classes: ['owner-untrusted'], trusted: false }, inspect: { ok: false, classes: ['owner-untrusted'], trusted: false }, restore: { ok: false, first: 'owner-untrusted', trusted: false, tree: null } }]]);
    const b = new Map([['honest|none', { verify: { ok: true, classes: [], trusted: false }, inspect: { ok: false, classes: ['owner-untrusted'], trusted: false }, restore: { ok: false, first: 'owner-untrusted', trusted: false, tree: null } }]]);
    assert.equal(H.agreement({ x: a, y: a }, ['honest|none']).length, 0);
    assert.equal(H.agreement({ x: a, y: b }, ['honest|none']).length, 1);
  });
});

// ───────────────────────────────────────── the three implementations, in process ─────────────────────────────────────────
describe('laws/trust-anchor (L22) · the Node library, the browser module and the Python library meet one table — and agree', () => {
  const R = {};
  const sloppy = H.SLOPPY.map(H.sloppySetting);
  before(async () => {
    const dest = join(S.base, 'dest');
    const both = [...H.SETTINGS, ...sloppy];
    R.node = await H.nodeRows(H.REAL_CORE, S.world, { settings: both, destBase: dest });
    R.web = await H.webRows(H.REAL_WEB, S.world, { settings: both });
    R.py = await H.pyRows(S.world, { settings: both, destBase: join(S.base, 'dest-py') });
  });

  for (const [id, label] of [['node', 'the Node library (packages/capsule-core)'], ['web', 'the browser module (site/js/capsule-web.mjs, run in Node)'], ['py', 'the Python library (packages/capsule-py, `python3 -I`)']]) {
    it(`L22 · ${label}: 6 kinds × 8 anchor settings × 4 operations (and 10 sloppy opt-outs) meet the spec — owner-untrusted at the header, trusted only for the right key and a valid signature`, () => {
      const list = H.matrixProblems(R[id], id, { settings: [...H.SETTINGS, ...sloppy] });
      const cells = [...R[id].keys()].filter((k) => !k.startsWith('chain-')).length;
      assert.equal(cells, H.KIND_IDS.length * (H.SETTINGS.length + sloppy.length), 'every cell was observed');
      settle('L22', asViolations(list, ENGINE[id]), `${label} fails open or trusts the wrong capsule`);
    });
  }

  it('L22 · the three implementations AGREE on every cell: the same shallow classes, the same `trusted`, the same restore verdict, first failure and files written (the Python suite\'s kinds × anchors, restated across all three)', () => {
    const ids = [...R.node.keys()];
    assert.ok(ids.length >= 100, 'cells compared: ' + ids.length);
    const list = H.agreement({ node: R.node, web: R.web, py: R.py }, ids);
    settle('L22', asViolations(list, ENGINE.node), 'two implementations of ohana-capsule/0.1 disagree about who to trust');
  });

  it('L22 · the opt-out is the boolean `true` and nothing else — 1, "true", "yes", {}, [true], [], 0, false, null and "" leave a capsule refused in all three (and an anchor beside `true` still wins)', () => {
    for (const impl of ['node', 'web', 'py']) for (const v of H.SLOPPY) {
      const row = R[impl].get('honest|opt-out:' + JSON.stringify(v));
      assert.ok(row, `${impl}: a row for ${JSON.stringify(v)}`);
      assert.equal(row.verify.ok, false, `${impl}: allowUntrusted ${JSON.stringify(v)} must not count (shallow verify)`);
      assert.deepEqual(row.verify.classes, ['owner-untrusted'], `${impl} ${JSON.stringify(v)}`);
      assert.equal(row.restore.ok, false, `${impl}: allowUntrusted ${JSON.stringify(v)} must not restore`);
      assert.equal(row.restore.tree, null, `${impl}: and nothing was written`);
    }
  });

  it('L22 · refusal AT THE HEADER: restore and inspect ask the source for capsule.json and capsule.sig ONLY (no manifest, no chunk), a wrong key still says owner-untrusted (never wrong-key), and the destination does not exist — Node, browser, Python', async () => {
    const w = S.world;
    const dir = w.kinds.stranger.dir;
    const readRel = (rel) => (existsSync(join(dir, rel)) ? new Uint8Array(readFileSync(join(dir, rel))) : null);
    const bad = [];
    for (const [impl, fn] of [
      ['node', async (cred, log) => { const dest = join(S.base, 'hdr-node-' + log.tag); const r = await H.REAL_CORE.restoreCapsule({ source: async (rel) => { log.push(rel); const b = readRel(rel); return b === null ? null : Buffer.from(b); }, destDir: dest, recipient: cred === 'wrong' ? w.cred.wrongNode : w.cred.node, hydrate: 'full' }); return { first: r.report.failures[0]?.class, dest, ok: r.ok }; }],
      ['web', async (cred, log) => { const r = await H.REAL_WEB.restoreCapsule({ source: async (rel) => { log.push(rel); return readRel(rel); }, recipient: cred === 'wrong' ? w.cred.wrongWeb : w.cred.web, hydrate: 'full' }); return { first: r.report.failures[0]?.class, dest: null, ok: r.ok, files: r.files }; }],
    ]) {
      for (const cred of ['right', 'wrong']) {
        const log = Object.assign([], { tag: cred });
        const r = await fn(cred, log);
        if (r.ok) bad.push(`${impl} (${cred} key): the stranger's capsule restored without an anchor`);
        if (r.first !== 'owner-untrusted') bad.push(`${impl} (${cred} key): first failure ${r.first}, expected owner-untrusted (the anchor is checked BEFORE the key is used)`);
        if (JSON.stringify([...new Set(log)].sort()) !== JSON.stringify(['capsule.json', 'capsule.sig'])) bad.push(`${impl} (${cred} key): the source was asked for ${JSON.stringify(log)}; only the header objects may be read`);
        if (r.dest && existsSync(r.dest)) bad.push(`${impl} (${cred} key): the destination exists`);
        if (r.files) bad.push(`${impl} (${cred} key): files were returned`);
      }
    }
    for (const [impl, ins] of [['node', async (log) => H.REAL_CORE.inspectCapsuleHeader({ source: async (rel) => { log.push(rel); const b = readRel(rel); return b === null ? null : Buffer.from(b); } })], ['web', async (log) => H.REAL_WEB.inspectCapsuleHeader({ source: async (rel) => { log.push(rel); return readRel(rel); } })]]) {
      const log = [];
      const r = await ins(log);
      if (r.ok || r.trusted || !r.errors.some((e) => e.class === 'owner-untrusted')) bad.push(`${impl}: inspect without an anchor did not say owner-untrusted`);
      if (JSON.stringify([...new Set(log)].sort()) !== JSON.stringify(['capsule.json', 'capsule.sig'])) bad.push(`${impl}: inspect read ${JSON.stringify(log)}`);
    }
    const py = await H.pyFetched(w, { destBase: join(S.base, 'py-fetch') });
    if (py.ok || py.first !== 'owner-untrusted') bad.push(`py: restore without an anchor gave ${JSON.stringify({ ok: py.ok, first: py.first })}`);
    if (JSON.stringify([...new Set(py.fetched)].sort()) !== JSON.stringify(['capsule.json', 'capsule.sig'])) bad.push(`py: the source was asked for ${JSON.stringify(py.fetched)}`);
    if (existsSync(join(S.base, 'py-fetch-dest'))) bad.push('py: the destination exists');
    settle('L22', asViolations(bad, ENGINE.node), 'a refusal that came late (after the manifest, the chunks or the key) or not at all');
  });

  it('L22 · a chain\'s predecessor is held to the SAME anchor (Node, browser, Python): without the anchor both are refused, with the owner\'s key a predecessor signed by a stranger is previous-invalid, with the opt-out a hop to another owner is previous-mismatch', async () => {
    const node = await H.nodeChainRows(H.REAL_CORE, S.world);
    const web = await H.webChainRows(H.REAL_WEB, S.world);
    const py = await H.pyRows(S.world, { kinds: [], chains: true, destBase: join(S.base, 'dest-py-chain'), label: 'chain' });
    const list = [...H.chainProblems(node, 'node'), ...H.chainProblems(web, 'web'), ...H.chainProblems(py, 'py')];
    settle('L22', asViolations(list, ['packages/capsule-core/src/verify.mjs', /previous chain/]), 'a predecessor that escapes the anchor');
  });

  it('L22 · an anchor is a KEY: the 32 raw bytes work like the base64url text, and a mistyped one (31 bytes, "", "not-a-key") never turns into "no anchor" — it is refused or an error, never a pass', async () => {
    const w = S.world;
    const dir = w.kinds.honest.dir;
    const raw = Buffer.from(w.pub.O, 'base64url');
    assert.equal((await H.REAL_CORE.verifyCapsule({ dir, expectedOwnerPub: raw })).trusted, true, 'node: 32 bytes');
    assert.equal((await H.REAL_WEB.verifyCapsule({ files: w.kinds.honest.files, expectedOwnerPub: new Uint8Array(raw) })).trusted, true, 'web: 32 bytes');
    for (const junk of [raw.subarray(1), '', 'not-a-key', w.pub.O.slice(1), w.pub.O + 'A']) {
      for (const [impl, call] of [['node', () => H.REAL_CORE.verifyCapsule({ dir, expectedOwnerPub: junk })], ['web', () => H.REAL_WEB.verifyCapsule({ files: w.kinds.honest.files, expectedOwnerPub: junk instanceof Buffer ? new Uint8Array(junk) : junk })]]) {
        let r = null; let threw = false;
        try { r = await call(); } catch { threw = true; }
        assert.ok(threw || (r.ok === false && r.trusted === false), `${impl}: a junk anchor ${JSON.stringify(String(junk).slice(0, 12))} must be refused or an error`);
        // …and not even the opt-out rescues it: an anchor, once given, wins
        let r2 = null; let threw2 = false;
        try { r2 = await (impl === 'node' ? H.REAL_CORE.verifyCapsule({ dir, expectedOwnerPub: junk, allowUntrusted: true }) : H.REAL_WEB.verifyCapsule({ files: w.kinds.honest.files, expectedOwnerPub: junk instanceof Buffer ? new Uint8Array(junk) : junk, allowUntrusted: true })); } catch { threw2 = true; }
        assert.ok(threw2 || (r2.ok === false && r2.trusted === false), `${impl}: a junk anchor beside the opt-out must still be refused`);
      }
    }
  });
});

// ───────────────────────────────────────── the two command lines ─────────────────────────────────────────
describe('laws/trust-anchor (L22) · the command lines `capsule` and `ohcap` — the real bins, the same table', () => {
  for (const id of ['capsule', 'ohcap']) {
    it(`L22 · ${id}: verify and restore × 4 kinds × 7 anchor settings (56 runs) — exit 1 + owner-untrusted unless the key is named or --allow-untrusted is given, "trusted" only for the owner's own capsule, a refused restore writes nothing`, async () => {
      const jobs = [];
      for (const verb of ['verify', 'restore']) for (const s of CLI_SETTINGS) for (const kind of CLI_KINDS) jobs.push({ verb, s, kind });
      const out = await pool(8, jobs, async (j, i) => {
        const res = await H.cliRun({ bin: CLI[id].bin, verb: j.verb, world: S.world, kind: j.kind, setting: j.s, dest: join(S.base, `cli-${id}-${i}`) });
        return H.judgeCliRow(j.kind, j.s, j.verb, H.cliRow(res, j.verb), id);
      });
      assert.equal(out.length, 56);
      settle('L22', asViolations(out.flat(), CLI[id].src), `the ${id} command line trusts, accepts or writes what the law says it must refuse`);
    });

    it(`L22 · ${id}: the details a person meets — the refusal prints a hint naming BOTH flags, a wrong key file still says owner-untrusted (verify needs no key at all), --allow-untrusted takes no value (exit 2), a mistyped --owner-pub is never "no anchor", nothing is written`, async () => {
      const w = S.world;
      const bad = [];
      const go = (args) => run(CLI[id].bin[0], [...CLI[id].bin.slice(1), ...args], { timeoutMs: 60000 });
      // a refusal in words: both flags, exit 1
      const dest1 = join(S.base, `cli-${id}-d1`);
      const r1 = await go(['restore', w.kinds.stranger.dir, '--dest', dest1, '--hydrate', 'full', '--x25519-key-file', w.recoveryFile]);
      const said1 = r1.out + r1.err;
      if (r1.code !== 1) bad.push(`restore without an anchor exits ${r1.code}, expected 1`);
      if (!/owner-untrusted/.test(said1) || !/--owner-pub/.test(said1) || !/--allow-untrusted/.test(said1)) bad.push('the refusal does not name owner-untrusted, --owner-pub and --allow-untrusted: "' + said1.replace(/\s+/g, ' ').slice(0, 120) + '"');
      if (existsSync(dest1)) bad.push('restore without an anchor created the destination');
      // verify (shallow) needs NO key, and says owner-untrusted
      const r2 = await go(['verify', w.kinds.stranger.dir]);
      if (r2.code !== 1 || !/owner-untrusted/.test(r2.out + r2.err)) bad.push(`verify without an anchor: exit ${r2.code}, "${(r2.out + r2.err).replace(/\s+/g, ' ').slice(0, 80)}"`);
      // a key that cannot open the capsule: the refusal comes first (the anchor is checked before any unwrapping)
      const dest3 = join(S.base, `cli-${id}-d3`);
      const r3 = await go(['restore', w.kinds.honest.dir, '--dest', dest3, '--x25519-key-file', w.wrongKeyFile, '--json']);
      let j3 = null; try { j3 = JSON.parse(r3.out); } catch { /* checked below */ }
      if (r3.code !== 1 || j3?.report?.failures?.[0]?.class !== 'owner-untrusted') bad.push(`a wrong key and no anchor: exit ${r3.code}, first failure ${j3?.report?.failures?.[0]?.class} (expected owner-untrusted before wrong-key)`);
      if (existsSync(dest3)) bad.push('a wrong key and no anchor created the destination');
      // the opt-out is a flag, not a value
      for (const form of ['--allow-untrusted=yes', '--allow-untrusted=true', '--allow-untrusted=1']) {
        const r = await go(['verify', w.kinds.stranger.dir, form]);
        if (r.code !== 2) bad.push(`${form} exits ${r.code}, expected 2 (a flag takes no value)`);
      }
      // a mistyped anchor is never "no anchor": it is refused (or an error) and never says OK
      for (const junk of ['', 'not-a-key', w.pub.O.slice(1)]) {
        const dest = join(S.base, `cli-${id}-junk-${junk.length}`);
        const r = await go(['restore', w.kinds.honest.dir, '--dest', dest, '--x25519-key-file', w.recoveryFile, '--owner-pub', junk]);
        if (r.code === 0 || /^\s*restored|signed by the expected owner key/m.test(r.out)) bad.push(`--owner-pub ${JSON.stringify(junk)} was accepted (exit ${r.code})`);
        if (existsSync(dest)) bad.push(`--owner-pub ${JSON.stringify(junk)} created the destination`);
        const rv = await go(['verify', w.kinds.stranger.dir, '--owner-pub', junk]);
        if (rv.code === 0) bad.push(`verify --owner-pub ${JSON.stringify(junk)} said OK for a stranger's capsule`);
      }
      // the owner's key and the stranger's capsule: refused, in words that do not say "no --owner-pub was given"
      const dest5 = join(S.base, `cli-${id}-d5`);
      const r5 = await go(['restore', w.kinds.stranger.dir, '--dest', dest5, '--x25519-key-file', w.recoveryFile, '--owner-pub', w.pub.O]);
      if (r5.code !== 1 || existsSync(dest5)) bad.push(`the stranger's capsule with the owner's key: exit ${r5.code}, destination ${existsSync(dest5) ? 'written' : 'absent'}`);
      if (/no --owner-pub was given/.test(r5.out + r5.err)) bad.push('the refusal of a WRONG key says no key was given');
      settle('L22', asViolations(bad, CLI[id].src), `the ${id} command line is vague, late or open where the anchor is concerned`);
    });

    it(`L22 · ${id}: \`verify --previous\` holds the predecessor to the SAME anchor — without a key both are refused (exit 1), with the owner's key a predecessor signed by a stranger is previous-invalid, with the opt-out a hop to another owner is previous-mismatch`, async () => {
      const jobs = [];
      for (const chain of Object.keys(H.CHAINS)) for (const sid of ['none', 'owner', 'other', 'stranger-key', 'opt-out', 'owner+opt-out']) jobs.push({ chain, s: setting(sid) });
      const out = await pool(8, jobs, async (j) => {
        const res = await H.cliRun({ bin: CLI[id].bin, verb: 'verify', world: S.world, kind: null, chain: j.chain, setting: j.s, dest: null });
        return H.judgeCliChainRow(j.chain, j.s, H.cliRow(res, 'verify'), id);
      });
      assert.equal(out.length, 12);
      settle('L22', asViolations(out.flat(), CLI[id].src), `the ${id} command line lets a predecessor past the anchor`);
    });
  }
});

// ───────────────────────────────────────── a capsule planted by another key ─────────────────────────────────────────
describe('laws/trust-anchor (L22) · a capsule PLANTED by another key is refused — by every surface, and by the Reserve', () => {
  it('L22 · the stranger\'s capsule (same agent, same file names, the owner\'s agent_ref copied) restored with the OWNER\'s key: refused by the Node library, the browser module, the Python library, `capsule` and `ohcap`; its words never reach a disk', async () => {
    const w = S.world;
    const bad = [];
    const s = setting('owner');
    const check = (impl, r) => {
      if (r.ok !== false || r.first !== 'owner-untrusted') bad.push(`${impl}: ok ${r.ok}, first failure ${r.first}`);
      if (r.trusted) bad.push(`${impl}: trusted`);
      if (r.tree) bad.push(`${impl}: wrote ${Object.keys(r.tree).join(', ')}`);
    };
    check('node', (await H.nodeRows(H.REAL_CORE, w, { kinds: ['stranger'], settings: [s], destBase: join(S.base, 'pl-node') })).get('stranger|owner').restore);
    check('web', (await H.webRows(H.REAL_WEB, w, { kinds: ['stranger'], settings: [s] })).get('stranger|owner').restore);
    check('py', (await H.pyRows(w, { kinds: ['stranger'], settings: [s], chains: false, destBase: join(S.base, 'pl-py') })).get('stranger|owner').restore);
    for (const id of ['capsule', 'ohcap']) {
      const dest = join(S.base, 'pl-cli-' + id);
      const res = await H.cliRun({ bin: CLI[id].bin, verb: 'restore', world: w, kind: 'stranger', setting: s, dest });
      check(id, H.cliRow(res, 'restore'));
      if (res.code !== 1) bad.push(`${id}: exit ${res.code}`);
    }
    for (const where of ['pl-node', 'pl-py', 'pl-cli-capsule', 'pl-cli-ohcap']) { const hits = H.filesContaining(join(S.base, where), H.ATTACK_MARK); if (hits.length) bad.push(`${where}: the attacker's words are on disk: ${hits.join(', ')}`); }
    // the control: the same capsule IS restored when the caller names the stranger — the refusal is about the key, nothing else
    const ctl = (await H.nodeRows(H.REAL_CORE, w, { kinds: ['stranger'], settings: [setting('stranger-key')], destBase: join(S.base, 'pl-ctl') })).get('stranger|stranger-key').restore;
    if (!ctl.ok || !ctl.tree) bad.push('control: the stranger\'s capsule does not restore even for its own key — the table proves nothing');
    settle('L22', asViolations(bad, ENGINE.node), 'a capsule planted by another key was restored, trusted or written');
  });

  it('L22 · THE RESERVE, one copy planted at the head\'s path: the key-free drill and the restore drill both refuse that copy (integrity · owner-untrusted), the wake restores from the honest copy and says the other is bad, every copy planted ⇒ the wake is refused, and the attacker\'s capsule named as the head on a new machine is NOT adopted — its words never reach a disk', async (t) => {
    const found = await H.plantedProblems(t, H.REAL_RESERVE);
    settle('L22', asViolations(found.map((f) => `[${f.tag}] ${f.text}`), ['packages/reserve/src/copies.mjs', /export async function verifyCopyShallow/]), 'the Reserve accepted, counted or restored a capsule planted by another key');
  });

  it('L22 · THE RESERVE ALWAYS names its registered owner key: a full life (rest · wake · additive wake · restore, key-free and canary drills · rest with reclaim · wake) is recorded at the engine — every verify and restore carries the registered key (a canary: its own run\'s key), none passes allowUntrusted', async (t) => {
    const p = await H.recordedProblems(t, H.REAL_RESERVE);
    settle('L22', asViolations(p, ['packages/reserve/src/copies.mjs', /export async function restoreFromCopies/]), 'a Reserve call of the capsule engine without the owner key');
  });

  it('L22 · the recording judge can fail: a call with no anchor, a call that opts out, a call anchored to somebody else and a canary anchored to the OWNER\'s key are each flagged; a conforming log passes', () => {
    const owner = 'o'.repeat(43);
    const ok = (extra = {}) => ({ op: 'verify', phase: 'rest', deep: true, anchor: owner, optOut: null, ...extra });
    const log = [...Array.from({ length: 6 }, () => ok()), ...Array.from({ length: 4 }, () => ok({ deep: false })), ...Array.from({ length: 4 }, () => ok({ op: 'restore', deep: false })), ok({ phase: 'drill-canary', anchor: 'c'.repeat(43) })];
    assert.deepEqual(H.anchorCallProblems(log, owner), []);
    for (const [what, edit, re] of [
      ['no anchor', (l) => { l[2] = ok({ anchor: null }); }, /NO anchor/],
      ['an opt-out', (l) => { l[3] = ok({ anchor: null, optOut: true }); }, /allowUntrusted/],
      ['somebody else\'s key', (l) => { l[4] = ok({ anchor: 'x'.repeat(43) }); }, /not the registered owner key/],
      ['the owner\'s key on a canary', (l) => { l[l.length - 1] = ok({ phase: 'drill-canary', anchor: owner }); }, /OWN throwaway key/],
      ['too few calls', (l) => { l.length = 3; }, /only 3 engine call/],
    ]) { const l = structuredClone(log); edit(l); assert.ok(H.anchorCallProblems(l, owner).some((x) => re.test(x)), what); }
  });
});

// ───────────────────────────────────────── static: product code names the owner key ─────────────────────────────────────────
// The two tools that exercise the trust TABLE itself (their rows pass every setting on purpose) — exact paths, one sentence each.
const TRUST_TOOLS = makeAllow([
  { path: 'site/js/capsule-web-conformance.mjs', re: /./, why: 'the browser conformance driver: it runs every row of the trust table of spec/vectors, including the opt-out rows, on purpose' },
  { path: 'packages/capsule-core/tools/vectors.mjs', re: /./, why: 'the vector generator: it writes the trust table\'s expected outcomes by running every setting, opt-out included' },
]);
const ENGINE_DEF = /export\s+(?:async\s+)?function\s+(?:verifyCapsule|restoreCapsule|inspectCapsuleHeader)\b/;
describe('laws/trust-anchor (L22) · static — every caller of the capsule engine in the kit\'s own code names the owner key', () => {
  it('L22 · MUTATION (the lint): a call with no anchor, with allowUntrusted, with an undefined / null / literal anchor, and a Reserve helper called without one are flagged; the registered key, a canary\'s own key, a pass-through and a prepared options object are not', () => {
    const L = (src) => H.lintAnchorCalls('x.mjs', src);
    for (const bad of [
      'await capsule.verifyCapsule({ dir });',
      'await core.restoreCapsule({ dir, destDir, recipient });',
      'await core.restoreCapsule({ dir, destDir, recipient, allowUntrusted: true });',
      'await capsule.verifyCapsule({ dir, expectedOwnerPub: undefined });',
      'await capsule.verifyCapsule({ dir, expectedOwnerPub: null });',
      "await capsule.verifyCapsule({ dir, expectedOwnerPub: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });",
      'await runDrill({ capsule, adapters, agentRef, head, openers });',
      'const r = await restoreFromCopies({ capsule, adapters, head, destDir });',
      'await verifyCopyShallow({ capsule, adapter, base, rels, tmpDir });',
      'await core.inspectCapsuleHeader({ dir: d });',
    ]) assert.ok(L(bad).length >= 1, bad);
    for (const good of [
      'await capsule.verifyCapsule({ dir, expectedOwnerPub: this.#keys.publicKey });',
      'await runDrill({ capsule, expectedOwnerPub: this.#keys.publicKey, openers });',
      'await verifyCopy({ capsule, adapter, expectedOwnerPub: owner.publicKey, openers });',
      'await capsule.verifyCapsule({ dir: tmpDir, expectedOwnerPub, ...(previousDir ? { previousDir } : {}) });',
      'await cw.verifyCapsule({ files, expectedOwnerPub: this.owner.publicKey });',
      'await cw.verifyCapsule({ files, ...anchor, deep });',
      'const publicKey = 1; foo({ dir });',
    ]) assert.deepEqual(L(good), [], good);
    assert.ok(L('const x = { allowUntrusted: true };').length === 1, 'the opt-out is not even written');
    assert.deepEqual(L('// allowUntrusted is refused here\nconst t = "allowUntrusted";'), [], 'a comment and a string that merely talk about it are not code');
  });

  it('L22 · the whole repository: every call of verifyCapsule / restoreCapsule / inspectCapsuleHeader (and of the Reserve\'s verifyCopy · verifyCopyShallow · restoreFromCopies · runDrill · ciphertextDrill) in product code carries expectedOwnerPub — a key — and `allowUntrusted` is written nowhere (a mutated copy of the Reserve is flagged by the same lint)', async (t) => {
    // the engines themselves and the command line that forwards the user's own flags (all three are what the rest of this file tests) are not callers; vendored copies are scanned once, at their source
    const files = textFiles((rel) => isCode(rel) && !isTestPath(rel) && /\.m?js$/.test(rel), { maxBytes: 4 * 1024 * 1024 }).filter((f) => !ENGINE_DEF.test(f.text) && !/^(?:site\/vendor|packages\/capsule-core\/src|site\/js\/cw)\//.test(f.rel));
    const seen = []; const found = []; let excused = 0;
    for (const f of files) {
      const calls = H.lintAnchorCalls(f.rel, f.text);
      if (TRUST_TOOLS.match([f.rel], 'x')) { excused += calls.length; continue; }
      found.push(...calls);
      if (/\b(?:verifyCapsule|restoreCapsule|inspectCapsuleHeader|verifyCopy|verifyCopyShallow|restoreFromCopies|runDrill|ciphertextDrill)\s*\(/.test(f.text)) seen.push(f.rel);
    }
    note(`L22 static (anchor calls): ${files.length} product code files read · the engine is called from ${seen.length} of them (${seen.join(', ')}) · ${excused} findings in the two trust-table tools (exact paths)\n` + TRUST_TOOLS.report('(L22 trust-table tools)'));
    for (const need of ['packages/reserve/src/copies.mjs', 'packages/reserve/src/reserve.mjs', 'packages/reserve/src/drill.mjs', 'packages/reserve/src/drills.mjs', 'site/js/sim-core.mjs', 'demo/run-demo.mjs']) assert.ok(seen.includes(need), 'the lint saw the engine calls of ' + need);
    settle('L22', found, 'a call of the capsule engine without the owner key, or an opt-out written in product code');
    // the same lint, on a copy of the Reserve whose three call sites opt out, flags every one of them
    const R = await H.reserveCopy(t, H.RESERVE_MUTANTS['all three call sites of copies.mjs name no anchor'].patches);
    const flagged = H.lintAnchorCalls('packages/reserve/src/copies.mjs', readFileSync(join(R.src, 'copies.mjs'), 'utf8'));
    assert.ok(flagged.length >= 3, 'the lint flags the three mutated call sites (and the opt-out written there): ' + flagged.length);
  });
});

// ───────────────────────────────────────── the exported receipt verifiers ─────────────────────────────────────────
describe('laws/trust-anchor (L22) · every exported receipt / chain verifier REQUIRES an ownerPub (RES-12)', () => {
  const fx = H.receiptFixtures();
  const [RESERVE, SIM] = H.RECEIPT_VERIFIERS;
  it('L22 · packages/reserve (verifyReceipt, verifyReceiptChain, verifyReceiptLines): with no ownerPub an attacker-built chain, an honest chain and a lone receipt are NOT ok:true (they throw); the owner\'s key accepts the owner\'s receipts and refuses an attacker\'s', async () => {
    const p = await H.receiptVerifierProblems(RESERVE, fx);
    settle('L22', asViolations(p, [RESERVE.src, RESERVE.anchor]), 'an exported verifier that fails open without the owner key');
  });

  it('L22 · packages/reserve: the explicit opt-out is the ONLY way without a key, and it says so — `{ allowSelfSigned: true }` gives self_signed: true on the verdict, and a key named beside it still wins (signer_mismatch)', () => {
    const one = H.reserveVerifyReceipt(fx.planted[0], { allowSelfSigned: true });
    assert.equal(one.ok, true, 'an attacker\'s receipt is internally consistent');
    assert.equal(one.self_signed, true, 'and the verdict says it vouches for itself only');
    const chain = H.reserveVerifyChain(fx.planted, { allowSelfSigned: true });
    assert.equal(chain.ok, true);
    assert.equal(chain.self_signed, true, 'the chain verdict says so too');
    const named = H.reserveVerifyChain(fx.planted, { ownerPub: fx.ownerPub, allowSelfSigned: true });
    assert.equal(named.ok, false, 'a named key beats the opt-out');
    assert.ok(named.errors.some((e) => e.code === 'signer_mismatch'));
    assert.equal(named.self_signed, undefined, 'an anchored verdict never says self_signed');
    // a mixed-signer chain is not "self-consistent": one key signs the whole thing
    const mixed = [fx.honest[0], fx.planted[1], fx.planted[2]];
    assert.equal(H.reserveVerifyChain(mixed, { allowSelfSigned: true }).ok, false, 'a chain signed by two keys fails even with the opt-out');
  });

  it('L22 · packages/reserve: a JUNK anchor (null, "", 0, {}, [], false) is a mistake, never "trust the first signer" — refused or an error', async () => {
    const p = await H.receiptJunkKeyProblems(RESERVE, fx);
    settle('L22', asViolations(p, ['packages/reserve/src/receipts.mjs', /const anchor = ownerPub \?\?/]), 'a junk anchor that reads as no anchor at all');
  });

  it('L22 · site/js/sim-core.mjs (the browser port): with no ownerPub an attacker-built chain, an honest chain and a lone receipt are NOT ok:true; the owner\'s key accepts and refuses as it should; a junk anchor is never "any signer"', async () => {
    const p = [...(await H.receiptVerifierProblems(SIM, fx)), ...(await H.receiptJunkKeyProblems(SIM, fx))];
    settle('L22', asViolations(p, [SIM.src, SIM.anchor]), 'an exported verifier that fails open without the owner key');
  });

  it('L22 · MUTATION (the judge): the Reserve\'s verifiers with the RES-12 fix reverted (a copy of receipts.mjs without the two throws) are flagged for every fail-open call; a fail-open fake, a fake that ignores the key and a fake that accepts any junk are flagged; a fake that requires the key passes', async (t) => {
    const reverted = await H.reserveCopy(t, H.RECEIPTS_FAIL_OPEN);
    const copy = H.receiptVerifiersOf('the Reserve with RES-12 reverted', reverted.impl);
    const flagged = await H.receiptVerifierProblems(copy, fx);
    assert.ok(flagged.length >= 3 && flagged.some((x) => /signed by an attacker/.test(x)), 'the reverted verifiers are flagged: ' + JSON.stringify(flagged.map((x) => x.slice(0, 90))));
    assert.deepEqual(await H.receiptVerifierProblems(H.receiptVerifiersOf('the real Reserve', H.REAL_RESERVE.impl), fx), [], 'the real verifiers are not');
    const failOpen = { name: 'fail-open fake', one: async () => ({ ok: true, errors: [] }), chain: async () => ({ ok: true, errors: [] }) };
    assert.ok((await H.receiptVerifierProblems(failOpen, fx)).length >= 5, 'a verifier that says ok to everything is flagged many times');
    const ignoresKey = { name: 'key-ignoring fake', one: async (r, pub) => ({ ok: pub !== H.NONE, errors: [] }), chain: async (rs, pub) => ({ ok: pub !== H.NONE, errors: [] }) };
    assert.ok((await H.receiptVerifierProblems(ignoresKey, fx)).some((x) => /signed by an attacker/.test(x)), 'a verifier that names no signer check at all is flagged');
    const trustsJunk = { name: 'junk-trusting fake', one: async () => ({ ok: false }), chain: async (rs, pub) => { if (pub === H.NONE) throw new Error('key required'); return { ok: pub !== fx.ownerPub || rs === fx.honest }; } };
    assert.ok((await H.receiptJunkKeyProblems(trustsJunk, fx)).length >= 1, 'a verifier that lets a junk anchor through is flagged by the junk judge');
    const requires = { name: 'requires-the-key fake', one: async (r, pub) => { if (pub === H.NONE) throw new Error('key required'); return { ok: r.signer === pub }; }, chain: async (rs, pub) => { if (pub === H.NONE) throw new Error('key required'); return { ok: typeof pub === 'string' && rs.every((r) => r.signer === pub) }; } };
    assert.deepEqual(await H.receiptVerifierProblems(requires, fx), []);
    assert.deepEqual(await H.receiptJunkKeyProblems(requires, fx), []);
  });
});

// ───────────────────────────────────────── static: command lines in documents ─────────────────────────────────────────
// What is OPEN, by exact path and the span of the command line (never a glob, one sentence each). An entry is a FINDING for the owning lane, not a licence: the test below it fails on every violation NOT listed.
const OPEN = makeAllow([]);   // empty: the three doc findings of the first run (L22-DOC-1..3) were fixed in docs/FORKER-GUIDE.md and in the capsule lane's brief — a new entry here is a finding for somebody, never a tolerance
after(() => reportStale('L22 (the open doc findings)', OPEN));

describe('laws/trust-anchor (L22) · static — every command line that runs verify / restore / inspect carries --owner-pub or --allow-untrusted', () => {
  const sample = (text, { md = true } = {}) => H.lintCapsuleCommands('x.md', linesOf(text), { md });
  it('L22 · MUTATION (the lint): a command without the flag is flagged in every spelling (capsule, capsule.mjs, ohcap, python -m ohcap, in backticks, in a fence, behind a `$`, with a path, on a usage line whose flag is on the line below, with a backslash continuation); the safe shapes, menus of verbs and prose are not', () => {
    const bad = [
      'Run `capsule verify ./cap` to check it.',
      'Run `capsule restore ./cap --dest out --x25519-key-file k` first.',
      '    $ ohcap restore ./cap --dest out --key-file k',
      '```sh\nnode packages/capsule-core/bin/capsule.mjs verify ./cap --json\n```',
      'python3 -I -m ohcap verify ./cap',
      'python -m ohcap restore cap --dest d --passphrase-file p',
      '* `packages/capsule-py/bin/ohcap inspect DIR`',
      '  capsule verify <dir> [--deep]\n                 [--previous DIR] [--json]\n  capsule restore <dir> --dest DIR',
      '```\ncapsule restore cap \\\n  --dest out \\\n  --key-file k\n```',
      'capsule verify a --owner-pub K && capsule restore a --dest d',
    ];
    const counts = bad.map((t) => sample(t).length);
    assert.deepEqual(counts, [1, 1, 1, 1, 1, 1, 1, 2, 1, 1], JSON.stringify(counts));
    const good = [
      'Run `capsule verify ./cap --owner-pub "$(cat owner.pub)"` to check it.',
      '    $ ohcap restore ./cap --dest out --key-file k --allow-untrusted',
      '```sh\nnode packages/capsule-core/bin/capsule.mjs restore ./cap --dest o --x25519-key-file k --owner-pub K\n```',
      '  capsule verify <dir> [--deep (--key-file F)]\n                 (--owner-pub B64U | --allow-untrusted) [--previous DIR] [--json]',
      '```\ncapsule restore cap \\\n  --dest out \\\n  --owner-pub K\n```',
      'python3 -I -m ohcap {create,verify,restore} …',
      'ohcap verify|restore DIR',
      'The capsule verify step checks the signature; the capsule restore path writes files.',
      'Use `capsule keygen` and `capsule create --src s` and `ohcap create`.',
      'capsule verify a --owner-pub K && capsule restore a --dest d --allow-untrusted',
    ];
    assert.deepEqual(good.map((t) => sample(t).length), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    // "0 violations" is not "0 found": the safe shapes were SEEN as commands (menus and prose were not)
    assert.deepEqual(good.map((t) => H.capsuleCommands(linesOf(t), { md: true }).length), [1, 1, 1, 1, 1, 0, 0, 0, 0, 2]);
    // the ledger is exact: the same words at another path are NOT excused
    const al = makeAllow([{ path: 'a/x.md', re: /ohcap restore …/, why: 'a fixture entry that excuses exactly one path and one span' }]);
    assert.ok(al.match(['a/x.md'], 'ohcap restore …') && !al.match(['b/x.md'], 'ohcap restore …'));
  });

  it('L22 · the whole repository — docs/, every README, spec/, the site\'s visible strings, the kit\'s own code strings (usage texts): no command line that runs verify / restore / inspect lacks the anchor flag, except the OPEN findings listed above', () => {
    const files = textFiles(() => true, { maxBytes: 4 * 1024 * 1024 });
    const groups = emittedGroups(files);
    const cmds = H.commandsIn(groups);
    const carrying = cmds.filter((c) => c.ok);
    note(`L22 static: ${files.length} text files, ${groups.length} distinct documents, ${cmds.length} command lines that run verify / restore / inspect (${carrying.length} carry the anchor flag)`);
    assert.ok(cmds.length >= 8, 'the lint SAW the repository\'s command lines (found ' + cmds.length + ')');
    for (const where of ['docs/FORKER-GUIDE.md', 'packages/capsule-core/API.md', 'packages/capsule-core/src/cli.mjs', 'packages/capsule-py/README.md', 'packages/capsule-py/ohcap/cli.py']) assert.ok(cmds.some((c) => c.rel === where), 'the lint found the command lines of ' + where);
    const all = H.lintGroups(groups);
    const fresh = []; let known = 0;
    for (const v of all) { if (OPEN.match([v.rel, ...(v.copies || [])], v.text)) known++; else fresh.push(v); }
    note(`L22 static: ${all.length} violation(s), ${known} of them are the open findings of the ledger\n` + OPEN.report('(L22 open doc findings)'));
    settle('L22', fresh, 'a command line that runs verify / restore / inspect without --owner-pub or --allow-untrusted');
  });

  it('L22 · the open doc findings are fixed (the ledger is empty): FORKER-GUIDE.md names the flag in its Python alternative, the lane A brief shows the shipped usage', () => {
    const groups = emittedGroups(textFiles(() => true, { maxBytes: 4 * 1024 * 1024 }));
    settle('L22', H.lintGroups(groups), 'a command line that runs verify / restore / inspect without --owner-pub or --allow-untrusted');
  });

  it('L22 · what the kit EMITS: `capsule --help`, `ohcap --help`, every other --help, a generated door\'s files and the output of doctor / sanctuary init / sanctuary status — each usage line of verify and restore names the anchor flags, nothing else runs them without', async () => {
    const door = await buildDoor(S.base, { name: 'emit-door' });
    const runs = [...(await helpRuns())];
    for (const [label, args] of [['doctor', ['doctor', '-C', door.root]], ['sanctuary init', ['sanctuary', 'init', '-C', door.root]], ['sanctuary status', ['sanctuary', 'status', '-C', door.root]], ['sanctuary rest', ['sanctuary', 'rest', '--agent', 'aria', '-C', door.root]], ['sanctuary drill', ['sanctuary', 'drill', '--agent', 'aria', '-C', door.root]]]) {
      const r = await ohana(args);
      runs.push({ label: 'ohana ' + label, out: r.out, err: r.err });
    }
    const docs = [...runs.map((r) => ({ rel: 'cli:' + r.label, lines: linesOf(r.out + '\n' + r.err) })), ...doorTextFiles(door.root).map((f) => ({ rel: 'door:' + f.rel, lines: linesOf(f.text) }))];
    const found = []; const violations = [];
    for (const d of docs) for (const c of H.capsuleCommands(d.lines, { md: /\.md$/.test(d.rel) })) { found.push({ rel: d.rel, ...c }); if (!c.ok) violations.push(violation('L22', d.rel, c.line, `${c.program} ${c.verb} … carries neither --owner-pub nor --allow-untrusted: «${c.span.slice(0, 100)}»`)); }
    for (const label of ['cli:capsule --help', 'cli:ohcap --help']) assert.ok(found.filter((c) => c.rel === label).length >= 2 && found.filter((c) => c.rel === label).every((c) => c.ok), `${label}: both usage lines (verify, restore) were seen and carry the flags`);
    note(`L22 emitted: ${docs.length} texts (${runs.length} command outputs, ${docs.length - runs.length} door files), ${found.length} command lines found`);
    settle('L22', violations, 'a text the kit emits runs verify / restore without naming the anchor');
  });
});

// ───────────────────────────────────────── the mutants ─────────────────────────────────────────
describe('laws/trust-anchor (L22) · MUTATION TWINS — one line broken in a throw-away copy, and the very same check goes RED', () => {
  const both = () => [...H.SETTINGS, ...H.SLOPPY.map(H.sloppySetting)];
  const expectRed = (what, problems, re) => { assert.ok(problems.length >= 1, `${what}: the check must fail on the mutant`); assert.ok(problems.some((p) => re.test(p)), `${what}: it must fail for the right reason (${re}); got ${problems.slice(0, 3).map((x) => x.slice(0, 150)).join(' | ')}`); };
  const uniq = (p) => join(S.base, p + Math.random().toString(16).slice(2, 8));

  for (const [what, m] of Object.entries(H.MUTANTS.core)) {
    it(`L22 · MUTANT (Node library) — ${what}`, async (t) => {
      const copy = await H.coreMutant(t, m.patches);
      if (m.chain) return expectRed(what, H.chainProblems(await H.nodeChainRows(copy.core, S.world), 'node-mutant'), m.red);
      const rows = await H.nodeRows(copy.core, S.world, { settings: both(), destBase: uniq('mut-node-'), label: 'm' });
      expectRed(what, H.matrixProblems(rows, 'node-mutant', { settings: both() }), m.red);
    });
  }
  it('L22 · MUTANT (the `capsule` command line of a copy with the default flipped): `capsule verify` and `capsule restore` with no flag exit 0 — the CLI judge names them', async (t) => {
    const copy = await H.coreMutant(t, H.MUTANTS.core['the default flipped to fail-open (no anchor, no opt-out: accepted)'].patches);
    const bad = [];
    for (const verb of ['verify', 'restore']) {
      const res = await H.cliRun({ bin: [process.execPath, copy.bin], verb, world: S.world, kind: 'stranger', setting: setting('none'), dest: uniq('mut-cli-' + verb + '-') });
      bad.push(...H.judgeCliRow('stranger', setting('none'), verb, H.cliRow(res, verb), 'capsule-mutant'));
    }
    expectRed('the capsule bin', bad, /ok should be false/);
  });

  for (const [what, m] of Object.entries(H.MUTANTS.web)) {
    it(`L22 · MUTANT (browser module) — ${what}`, async (t) => {
      const copy = await H.webMutant(t, m.patches);
      expectRed(what, H.matrixProblems(await H.webRows(copy.cw, S.world, { settings: both(), label: 'mw' }), 'web-mutant', { settings: both() }), m.red);
    });
  }
  for (const [what, m] of Object.entries(H.MUTANTS.py)) {
    it(`L22 · MUTANT (Python library) — ${what}`, async (t) => {
      const copy = H.pyMutant(t, m.patches);
      const rows = await H.pyRows(S.world, { pkgRoot: copy.pkgRoot, settings: both(), destBase: uniq('mut-py-'), chains: false, label: 'mp' });
      expectRed(what, H.matrixProblems(rows, 'py-mutant', { settings: both() }), m.red);
    });
  }
  it('L22 · MUTANT (the `ohcap` command line of a copy with the default flipped): `ohcap verify` and `ohcap restore` with no flag exit 0 — the CLI judge names them', async (t) => {
    const copy = H.pyMutant(t, H.MUTANTS.py['the default flipped to fail-open'].patches);
    const bad = [];
    for (const verb of ['verify', 'restore']) {
      const res = await H.cliRun({ bin: ['python3', '-I', copy.bin], verb, world: S.world, kind: 'stranger', setting: setting('none'), dest: uniq('mut-pycli-' + verb + '-') });
      bad.push(...H.judgeCliRow('stranger', setting('none'), verb, H.cliRow(res, verb), 'ohcap-mutant'));
    }
    expectRed('the ohcap bin', bad, /ok should be false/);
  });

  for (const [what, m] of Object.entries(H.RESERVE_MUTANTS)) {
    it(`L22 · MUTANT (the Reserve) — ${what}`, async (t) => {
      const R = await H.reserveCopy(t, m.patches);
      const found = await H.plantedProblems(t, R);
      const tags = new Set(found.map((f) => f.tag));
      for (const need of m.red) assert.ok(tags.has(need), `the "${need}" check must go RED on this mutant; it flagged ${JSON.stringify([...tags])}`);
      if (m.recorded) {
        const rec = await H.recordedProblems(t, R);
        assert.ok(rec.length >= 1 && rec.some((x) => /allowUntrusted|NO anchor/.test(x)), 'the recording of the Reserve\'s own calls must catch it: ' + JSON.stringify(rec.slice(0, 2)));
      }
      assert.ok(found.length >= 1 || m.recorded, 'something must be flagged');
    });
  }
});
