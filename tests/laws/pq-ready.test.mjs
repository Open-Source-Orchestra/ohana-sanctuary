// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L26 — POST-QUANTUM READY, HONESTLY (Shaka's order, 21 Dec 2026; spec/capsule-0.2.md; docs/PQ.md). Test id: laws/pq-ready.
//   (i)   every private wrap the Reserve writes with post-quantum keys is the hybrid `hybrid-x25519-mlkem768`: a Reserve on hybrid keys (initKeys' default) rests an agent and the capsule
//         holds ONE hybrid wrap and no `x25519` wrap; capsule-core refuses an x25519 recipient beside a hybrid owner (`bad-recipient`); OwnerKeys refuses a hybrid owner with a classical recovery key.
//   (ii)  a hybrid signature is valid only when BOTH halves verify — in all three implementations (Node, the browser module run in Node, the Python CLI): the committed KAT verifies; flip the
//         Ed25519 half → red; flip the ML-DSA-65 half → red. MUTATION TWINS: a copy of capsule-core whose verifyDetachedDetail ignores the ML-DSA half (or the Ed25519 half) passes the flipped
//         KAT — and the judge of this law flags it; the same for a copy of the browser module. Without ML-DSA at run time the Python twin says `pq-unsupported`, never ok.
//   (iii) no public text of this repository says "quantum-proof", "quantum-safe", "completely safe" or "unhackable" about our work (a pure lint over docs/, spec/, site/, every README and the
//         package texts; a mutation fixture proves the lint can fail). 0.1 capsules still verify (`legacy` under a hybrid anchor).
// OHANA_LAWS_COLLECT=1 prints every violation as `LAW-L26 <path>:<line> <text>` and does not fail.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { REPO, tmp } from '../lib/env.mjs';
import { repoFiles, readText, isProse } from '../lib/walk.mjs';
import { linesOf, settle, violation, isTestPath } from '../lib/lint-core.mjs';
import * as cc from '../../packages/capsule-core/src/index.mjs';
import * as cw from '../../site/js/capsule-web.mjs';
import * as reserveImpl from '../../packages/reserve/src/index.mjs';
import { miniWorld } from '../lib/reserve-mini.mjs';
const { initKeys, OwnerKeys } = reserveImpl;

const KAT_DIR = join(REPO, 'spec/vectors/capsule-0.2');
const KAT = JSON.parse(readFileSync(join(KAT_DIR, 'kat-capsule.json'), 'utf8'));
const OHCAP = join(REPO, 'packages/capsule-py/bin/ohcap');
const PQ = cc.pqAvailable();
const hex = (h) => Buffer.from(h, 'hex');
const classes = (v) => [...new Set(v.errors.map((e) => e.class))].sort();

// ───────────────────────────────────────── (iii) the words: a pure lint ─────────────────────────────────────────
/** The claims the law forbids about OUR work (case-insensitive). "post-quantum safe"/"quantum-resistant" are allowed only as part of a sentence that DENIES them (see denies). */
export const PQ_CLAIM_RE = /quantum[-\s]?proof|quantum[-\s]?safe|quantum[-\s]?resistant|quantum[-\s]?secure|quantum[-\s]?immune|completely[-\s]safe|unhackable|unbreakable|future[-\s]?proof|immune\s+to|safe\s+(?:against|from)\s+(?:a\s+)?quantum|post-quantum[-\s]secure|100\s?%[-\s]?(?:safe|secure)/gi; // widened on PAʻA's PQ-7 (21 Dec 2026)
const DENY_RE = /\b(?:not|never|no|nothing|nobody|neither|nor|without|cannot|can['’]t|do not|don['’]t|does not|doesn['’]t|is not|isn['’]t|are not|aren['’]t|forbid\w*|refuse\w*|avoid\w*|instead of|rather than)\b/i;
/** Problems in one text: [{ line, text }]. A hit on a line (or the line before) that denies the claim — the law and its lint naming the forbidden words — is not a claim. */
export function pqClaimProblems(text) {
  const out = [];
  const lines = linesOf(text);
  lines.forEach(({ text: t, line }, i) => {
    PQ_CLAIM_RE.lastIndex = 0;
    for (let m; (m = PQ_CLAIM_RE.exec(t));) {
      const before = t.slice(Math.max(0, m.index - 160), m.index);
      const after = t.slice(m.index + m[0].length, m.index + m[0].length + 60);
      const prev = i > 0 ? lines[i - 1].text.slice(-120) : '';
      const quoted = /["“'`][^"”'`]{0,3}$/.test(before) && /^[^"”'`]{0,3}["”'`]/.test(after); // the word in quotes: "quantum-proof" (we never say …)
      if (DENY_RE.test(before) || DENY_RE.test(after) || (quoted && DENY_RE.test(prev + ' ' + t))) continue;
      out.push({ line, text: t.trim().slice(0, 160), word: m[0] });
    }
  });
  return out;
}
/** Which files the lint reads: prose and specs everywhere, every site text, the package READMEs and API docs, the templates' texts — never tests, never vendored copies of other people's words. */
const inScope = (rel) => !isTestPath(rel) && !/(?:^|\/)node_modules\//.test(rel) && !/^site\/vendor\//.test(rel) && !/^packages\/door-kit\/vendor\//.test(rel) && !/^LICENSES?\b|\/LICENSES?\//.test(rel)
  && (isProse(rel) || /^(?:docs|spec|site)\//.test(rel) && /\.(?:md|html|json|mjs|js|txt)$/.test(rel));

describe('laws/pq-ready (L26) · (iii) the words', () => {
  it('L26 · the lint can fail: a dishonest fixture is flagged, a denial is not, the law table is not', () => {
    assert.deepEqual(pqClaimProblems('Our capsule is quantum-proof.\nWe are quantum safe now.\nIt is completely safe and unhackable.').map((p) => p.word.toLowerCase()), ['quantum-proof', 'quantum safe', 'completely safe', 'unhackable']);
    assert.deepEqual(pqClaimProblems('A quantum-resistant vault.\nQuantum-secure memory, future-proof and immune to Shor.\nSafe against quantum attack.').map((p) => p.word.toLowerCase()), ['quantum-resistant', 'quantum-secure', 'future-proof', 'immune to', 'safe against quantum'], 'PAʻA PQ-7: the wider net');
    assert.deepEqual(pqClaimProblems('We do not call it quantum-resistant or future-proof; nothing is immune to a break.'), [], 'denials still pass');
    assert.deepEqual(pqClaimProblems('We never say "quantum-proof" or "completely safe".\nnot quantum-safe, post-quantum ready — hybrid classical + NIST FIPS 203/204.\nnothing here is unhackable.'), []);
    assert.deepEqual(pqClaimProblems(readFileSync(join(REPO, 'docs/LAWS.md'), 'utf8')), [], 'the law row names the words it forbids');
    assert.deepEqual(pqClaimProblems(readFileSync(join(REPO, 'docs/PQ.md'), 'utf8')), []);
    assert.deepEqual(pqClaimProblems(readFileSync(join(REPO, 'spec/capsule-0.2.md'), 'utf8')), []);
  });

  it('L26 · no public text of the repository claims "quantum-proof", "quantum-safe", "completely safe" or "unhackable" about our work', () => {
    const violations = [];
    for (const rel of repoFiles()) {
      if (!inScope(rel)) continue;
      let text;
      try { text = readText(rel); } catch { continue; }
      if (text === null || text === undefined) continue;
      for (const p of pqClaimProblems(text)) violations.push(violation('L26', rel, p.line, `${p.word}: ${p.text}`));
    }
    settle('L26', violations, 'post-quantum claims the law forbids');
  });
});

// ───────────────────────────────────────── (i) hybrid wraps only ─────────────────────────────────────────
describe('laws/pq-ready (L26) · (i) a post-quantum owner writes hybrid wraps only', { skip: PQ ? false : 'this Node has no ML-KEM-768 / ML-DSA-65' }, () => {
  it('L26 · capsule-core refuses an x25519 recipient beside a hybrid owner (bad-recipient) and a hybrid recipient beside a classical owner (bad-options)', async () => {
    const base = tmp(null, 'ohana-l26-core-'); const src = join(base, 'src'); mkdirSync(join(src, 'core'), { recursive: true }); writeFileSync(join(src, 'core/SOUL.md'), '# Aria\n');
    const pq = cc.generateOwnerKeys({ pq: true });
    const common = { srcDir: src, outDir: join(base, 'out'), agent: { slug: 'aria', name: 'Aria', born: '2026-11-28', lineage: ['aria'] }, policy: { allow: ['core/**'] }, refKey: randomBytes(32) };
    await assert.rejects(cc.createCapsule({ ...common, ownerSecretKey: pq.secretKey, recipients: [{ type: 'x25519', kid: 'r', publicKey: cc.generateX25519().publicKey }] }), (e) => e.class === 'bad-recipient');
    await assert.rejects(cc.createCapsule({ ...common, ownerSecretKey: cc.generateOwnerKeys().secretKey, recipients: [{ type: cc.HYBRID_WRAP_TYPE, kid: 'h', ...cc.generateHybridRecipient().keys }] }), (e) => e.class === 'bad-options');
    rmSync(base, { recursive: true, force: true });
  });

  it('L26 · OwnerKeys refuses a hybrid owner with a classical-only recovery key; createRecipients() of a hybrid bundle is the hybrid type alone', async () => {
    const pq = cc.generateOwnerKeys({ pq: true }); const x = cc.generateX25519();
    assert.throws(() => new OwnerKeys({ publicKey: pq.publicKey, secretKey: pq.secretKey, recovery: { publicKey: x.publicKey, secretKey: x.secretKey } }), (e) => e.code === 'bad_keys');
    const dir = tmp(null, 'ohana-l26-keys-');
    const k = await initKeys(dir);
    assert.equal(k.pq, true); assert.deepEqual(k.ownerKeys.createRecipients().map((r) => r.type), [cc.HYBRID_WRAP_TYPE]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('L26 · a Reserve on its default (hybrid) keys rests an agent: the capsule is ohana-capsule/0.2 with ONE hybrid wrap and no x25519 wrap; its receipt is ohana-receipt/0.2', async () => {
    const w = await miniWorld(reserveImpl);
    try {
      assert.equal(w.reserve.ownerKeys?.pq ?? true, true);
      const r = await w.reserve.rest('aria');
      assert.equal(r.ok ?? true, true, JSON.stringify(r));
      const registry = JSON.parse(await readFile(join(w.dir, 'sanctuary/reserve/registry.json'), 'utf8'));
      const e = registry.agents.aria;
      const hdrPath = join(w.roots[0], 'capsules', e.agent_ref, `${e.head.seq}-${e.head.capsule_id}`, 'capsule.json');
      const h = JSON.parse(await readFile(hdrPath, 'utf8'));
      assert.equal(h.spec, cc.SPEC_02); assert.equal(h.sig_alg, cc.HYBRID_SIG_ALG); assert.equal(h.owner_id, registry.owner_pub);
      assert.deepEqual(h.wrapped_keys.map((x) => x.type), [cc.HYBRID_WRAP_TYPE], 'one hybrid wrap, never x25519 alone');
      const receipts = (await readFile(join(w.dir, 'sanctuary/reserve/receipts/aria.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
      assert.ok(receipts.length >= 1 && receipts.every((rc) => rc.spec === 'ohana-receipt/0.2' && rc.sig_alg === cc.HYBRID_SIG_ALG && rc.signer === registry.owner_pub));
    } finally {
      rmSync(w.dir, { recursive: true, force: true });
    }
  });
});

// ───────────────────────────────────────── (ii) both halves, in three implementations, with mutation twins ─────────────────────────────────────────
function katFiles(sigOverride) {
  const m = new Map();
  const cf = KAT.capsule_files;
  m.set('capsule.json', Buffer.from(cf['capsule.json'], 'utf8'));
  m.set('capsule.sig', Buffer.from(sigOverride ?? cf['capsule.sig'], 'latin1'));
  m.set('manifest.enc', Buffer.from(cf['manifest.enc'], 'base64'));
  for (const [name, b64] of Object.entries(cf.chunks)) m.set(`chunks/${name}.chunk`, Buffer.from(b64, 'base64'));
  return m;
}
async function materialize(files, dir) {
  await mkdir(join(dir, 'chunks'), { recursive: true });
  for (const [rel, bytes] of files) await writeFile(join(dir, rel), bytes);
  return dir;
}
const flipSig = (off) => { const raw = Buffer.from(cc.b64u.decode(KAT.capsule_files['capsule.sig'])); raw[off] ^= 1; return cc.b64u.encode(raw); };
const ED_FLIP = flipSig(3); const ML_FLIP = flipSig(64 + 100);

/** The verdicts of one Node-style engine on the three signatures: [{ok, classes}] for good, ed-flipped, ml-flipped. */
async function nodeVerdicts(engine, base) {
  const out = [];
  for (const [label, sig] of [['good', undefined], ['ed', ED_FLIP], ['ml', ML_FLIP]]) {
    const dir = await materialize(katFiles(sig), join(base, label));
    const v = await engine.verifyCapsule({ dir, expectedOwnerPub: KAT.keys.owner_id });
    out.push({ ok: v.ok && v.trusted, classes: classes(v) });
  }
  return out;
}
async function webVerdicts(mod) {
  const out = [];
  for (const sig of [undefined, ED_FLIP, ML_FLIP]) {
    const files = katFiles(sig); for (const [k, v] of files) files.set(k, new Uint8Array(v));
    const v = await mod.verifyCapsule({ files, expectedOwnerPub: KAT.keys.owner_id });
    out.push({ ok: v.ok && v.trusted, classes: classes(v) });
  }
  return out;
}
/** THE JUDGE: a pure function — an implementation is sound iff the good KAT is ok and BOTH flipped halves are signature-invalid. */
export function bothHalvesProblems(verdicts) {
  const p = [];
  if (!verdicts[0].ok) p.push(`the committed KAT does not verify (${verdicts[0].classes.join(', ')})`);
  if (verdicts[1].ok || !verdicts[1].classes.includes('signature-invalid')) p.push('a flipped Ed25519 half was NOT refused as signature-invalid');
  if (verdicts[2].ok || !verdicts[2].classes.includes('signature-invalid')) p.push('a flipped ML-DSA-65 half was NOT refused as signature-invalid');
  return p;
}

describe('laws/pq-ready (L26) · (ii) both halves must verify — Node, the browser module, the Python CLI; mutation twins', { skip: PQ ? false : 'this Node has no ML-KEM-768 / ML-DSA-65' }, () => {
  const S = {};
  before(() => { S.base = tmp(null, 'ohana-l26-'); });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });

  it('L26 · the judge by hand: sound verdicts pass; "ignores ML-DSA", "ignores Ed25519" and "refuses everything" are each named', () => {
    const ok = { ok: true, classes: [] }; const inv = { ok: false, classes: ['signature-invalid'] };
    assert.deepEqual(bothHalvesProblems([ok, inv, inv]), []);
    assert.deepEqual(bothHalvesProblems([ok, inv, ok]), ['a flipped ML-DSA-65 half was NOT refused as signature-invalid']);
    assert.deepEqual(bothHalvesProblems([ok, ok, inv]), ['a flipped Ed25519 half was NOT refused as signature-invalid']);
    assert.equal(bothHalvesProblems([inv, inv, inv]).length, 1);
  });

  it('L26 · Node (capsule-core): the KAT verifies; each flipped half is signature-invalid and the message names the half', async () => {
    const v = await nodeVerdicts(cc, join(S.base, 'node'));
    assert.deepEqual(bothHalvesProblems(v), []);
  });

  it('L26 · the browser module (site/js/capsule-web.mjs, run in Node): the same three verdicts', async () => {
    assert.deepEqual(bothHalvesProblems(await webVerdicts(cw)), []);
  });

  it('L26 · PQ-8 (PAʻA): where this Node has ML-KEM-768 / ML-DSA-65, its WebCrypto MUST too — a WICG "Modern Algorithms" draft rename would make the browser twin refuse every 0.2 capsule (honestly, but silently): this row FAILS, never skips, the day that lands', async () => {
    const sup = await cw.pqSupport();
    assert.deepEqual(sup, { mldsa65: true, mlkem768: true, ok: true }, `node:crypto has the algorithms but the Node-hosted WebCrypto twin lost them: ${JSON.stringify(sup)} — the draft moved (algorithm names, raw-seed, encapsulateBits/decapsulateBits); cw/pq.mjs must follow`);
  });

  it('L26 · the Python CLI (ohcap, python3 -I): the KAT verifies with the backend; each flipped half is signature-invalid; WITHOUT the backend it is pq-unsupported and exit 1 — never ok', async () => {
    const probe = spawnSync('python3', ['-I', '-c', 'import cryptography, pytest'], { encoding: 'utf8' });
    if (probe.status !== 0) return void console.log('  (Python prerequisites missing: the Python half of L26 is skipped here, declared)');
    const run = (dir, env = {}) => spawnSync('python3', ['-I', OHCAP, 'verify', dir, '--owner-pub', KAT.keys.owner_id, '--json'], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
    const hasBackend = spawnSync('python3', ['-I', '-c', 'import pqcrypto'], { encoding: 'utf8' }).status === 0;
    const dirs = {};
    for (const [label, sig] of [['good', undefined], ['ed', ED_FLIP], ['ml', ML_FLIP]]) dirs[label] = await materialize(katFiles(sig), join(S.base, 'py-' + label));
    if (hasBackend) {
      const good = run(dirs.good); assert.equal(good.status, 0, good.stdout + good.stderr); assert.equal(JSON.parse(good.stdout).trusted, true);
      for (const label of ['ed', 'ml']) { const r = run(dirs[label]); assert.equal(r.status, 1, label); assert.ok((r.stdout + r.stderr).includes('signature-invalid'), label + ': ' + r.stdout + r.stderr); }
    } else console.log('  (pqcrypto not installed: the with-backend half is skipped here, declared)');
    // without the backend: a sitecustomize that hides pqcrypto — the honest refusal
    const hide = join(S.base, 'hide'); mkdirSync(hide, { recursive: true });
    writeFileSync(join(hide, 'sitecustomize.py'), "import sys\nclass _Block:\n    def find_spec(self, name, path=None, target=None):\n        if name == 'pqcrypto' or name.startswith('pqcrypto.'):\n            raise ImportError('hidden for the L26 test')\n        return None\nsys.meta_path.insert(0, _Block())\n");
    const r = spawnSync('python3', ['-s', OHCAP, 'verify', dirs.good, '--owner-pub', KAT.keys.owner_id, '--json'], { encoding: 'utf8', env: { PATH: process.env.PATH, PYTHONPATH: hide } });
    assert.equal(r.status, 1, 'without ML-DSA the capsule is not ok: ' + r.stdout + r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.trusted, false); assert.ok(out.errors.some((e) => e.class === 'pq-unsupported'), JSON.stringify(out.errors));
  });

  it('L26 · MUTATION TWINS: a capsule-core whose verifyDetachedDetail drops the ML-DSA check (or the Ed25519 check) passes the flipped KAT, and the judge flags it; the same for the browser module', async (t) => {
    const twin = async (label, srcRel, edits) => {
      const dir = join(S.base, 'twin-' + label);
      cpSync(join(REPO, srcRel), dir, { recursive: true, filter: (p) => !/node_modules|\/test\//.test(p) });
      for (const [file, from, to] of edits) {
        const p = join(dir, file); const s = readFileSync(p, 'utf8');
        assert.ok(s.includes(from), `${label}: anchor not found in ${file}: ${from.slice(0, 60)}`);
        writeFileSync(p, s.replace(from, to));
      }
      return dir;
    };
    // Node: keys.mjs — the hybrid verdict ignoring one half
    const nodeMl = await twin('node-ml', 'packages/capsule-core', [['src/keys.mjs', 'return { ok: ed && ml, alg: HYBRID_SIG_ALG, ed25519: ed, mldsa65: ml };', 'return { ok: ed, alg: HYBRID_SIG_ALG, ed25519: ed, mldsa65: ml };']]);
    const nodeEd = await twin('node-ed', 'packages/capsule-core', [['src/keys.mjs', 'return { ok: ed && ml, alg: HYBRID_SIG_ALG, ed25519: ed, mldsa65: ml };', 'return { ok: ml, alg: HYBRID_SIG_ALG, ed25519: ed, mldsa65: ml };']]);
    const mMl = await import(pathToFileURL(join(nodeMl, 'src/index.mjs')).href);
    const mEd = await import(pathToFileURL(join(nodeEd, 'src/index.mjs')).href);
    assert.deepEqual(bothHalvesProblems(await nodeVerdicts(mMl, join(S.base, 'v-node-ml'))), ['a flipped ML-DSA-65 half was NOT refused as signature-invalid']);
    assert.deepEqual(bothHalvesProblems(await nodeVerdicts(mEd, join(S.base, 'v-node-ed'))), ['a flipped Ed25519 half was NOT refused as signature-invalid']);
    // the browser module: site/js is copied whole (its cw/ imports are relative)
    const webMl = await twin('web-ml', 'site/js', [['cw/keys.mjs', 'return { ok: ed && ml, alg: HYBRID_SIG_ALG, ed25519: ed, mldsa65: ml };', 'return { ok: ed, alg: HYBRID_SIG_ALG, ed25519: ed, mldsa65: ml };']]);
    const webEd = await twin('web-ed', 'site/js', [['cw/keys.mjs', 'return { ok: ed && ml, alg: HYBRID_SIG_ALG, ed25519: ed, mldsa65: ml };', 'return { ok: ml, alg: HYBRID_SIG_ALG, ed25519: ed, mldsa65: ml };']]);
    const wMl = await import(pathToFileURL(join(webMl, 'capsule-web.mjs')).href);
    const wEd = await import(pathToFileURL(join(webEd, 'capsule-web.mjs')).href);
    assert.deepEqual(bothHalvesProblems(await webVerdicts(wMl)), ['a flipped ML-DSA-65 half was NOT refused as signature-invalid']);
    assert.deepEqual(bothHalvesProblems(await webVerdicts(wEd)), ['a flipped Ed25519 half was NOT refused as signature-invalid']);
    t.diagnostic('four mutants, each caught by name');
  });

  it('L26 · 0.1 still: the classical vectors verify in Node and in the browser module, and a 0.1 capsule under its owner\'s hybrid bundle is `legacy: true`', async () => {
    const V1 = JSON.parse(readFileSync(join(REPO, 'spec/vectors/capsule-v1.json'), 'utf8'));
    const files = new Map(); files.set('capsule.json', Buffer.from(V1.capsule_files['capsule.json'])); files.set('capsule.sig', Buffer.from(V1.capsule_files['capsule.sig'])); files.set('manifest.enc', Buffer.from(V1.capsule_files['manifest.enc'], 'base64'));
    for (const [n, b] of Object.entries(V1.capsule_files.chunks)) files.set(`chunks/${n}.chunk`, Buffer.from(b, 'base64'));
    const dir = await materialize(files, join(S.base, 'v1'));
    const v = await cc.verifyCapsule({ dir, expectedOwnerPub: V1.keys.owner_pub }); assert.equal(v.trusted, true); assert.equal(v.sig_alg, 'ed25519'); assert.equal(v.legacy, false);
    const bundle = { ed25519_pub: V1.keys.owner_pub, mldsa65_pub: cc.generateOwnerKeys({ pq: true }).keys.mldsa65_pub };
    const lv = await cc.verifyCapsule({ dir, expectedOwnerPub: bundle }); assert.equal(lv.trusted, true); assert.equal(lv.legacy, true);
    for (const [k, b] of files) files.set(k, new Uint8Array(b));
    const wv = await cw.verifyCapsule({ files, expectedOwnerPub: bundle }); assert.equal(wv.trusted, true); assert.equal(wv.legacy, true);
  });
});
