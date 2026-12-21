// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L18 — SYNTHETIC UNTIL BLESSED (the Sanctuary reservation, 25 Nov): demo and tests use only synthetic agents; real ʻohana memory, people and wallet KEYS never enter the repository or
// the demo. Test id: laws/synthetic-only. Over EVERY text file of the repository (tests/lib/walk.mjs):
//   (a) SECRETS      the repository's own scanner (capsule-core scanForSecrets) finds nothing but the deliberate fakes, each on an exact-path allowlist with its reason and a check that it IS fake
//   (b) THE ORIGINATOR'S PAYMENT SURFACES (wallet, ENS names, rails) appear only in the exact-path allowlist of L21 tripwire files (tests, the kit's constants, the vendored frames, one
//       proposal patch, one doc naming the finding) — each allowlisted file must still hold one (a stale entry fails), and the needle is spelled from fragments here
//   (c) THE FAMILY SHIELD  no word and no adjacent word pair of any file hashes (SHA-256) to a forbidden name: the names are in NO file of this repository, only their hashes are, here
//   (d) PERSONAL DATA  e-mail addresses only at synthetic domains (example.*, *.invalid, *.test, localhost, 127.x, noreply) + the project's two public inboxes; no phone numbers
//   (e) every agent pack in templates/ and every fixture in tests/ SAYS it is synthetic
//   (f) the demo imports and names nothing outside the repository (but the staged preview, a scratch folder and its own output)
// MUTATION TWIN: one fixture holding a fake key, the originator's wallet, a (decoy) family name and a real-looking e-mail address goes through the SAME checkers and is flagged by every one.
// OHANA_LAWS_COLLECT=1 prints every violation as `LAW-L18 <path>:<line> <text>` and does not fail. The text of a secret, a name or an address of the shield is never printed.
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { frag, REPO } from '../lib/env.mjs';
import { textFiles } from '../lib/walk.mjs';
import { makeAllow, settle, note, violation, reportStale } from '../lib/lint-core.mjs';
import { secretFindings, fakeEvidence, originatorNeedles, originatorHits, FAMILY_HASHES, shieldHits, emailProblems, phoneProblems, syntheticMarkProblems, demoPathProblems } from '../lib/lint-synthetic.mjs';
import { scanForSecrets } from '../../packages/capsule-core/src/index.mjs';
import { ORIGINATOR } from '../../packages/door-kit/src/kit/constants.mjs';

const ALL = () => textFiles(() => true, { maxBytes: 8 * 1024 * 1024 });
const NEEDLES = originatorNeedles(ORIGINATOR);

// ───────────────────────────────────────── allowlists (exact paths · a regex of the line · one sentence) ─────────────────────────────────────────
const FAKE_ENV = new RegExp(frag('ARIA_DEMO', '_API_KEY=aria'));                      // spelled from fragments: this file holds no secret-lookalike whole
const FAKE_URL_AUTH = /:\/\/[^\s'"/:@]*:[^\s'"/@]+@[\w.-]*(?:example|127\.0\.0\.1)/;
const ALLOW_SECRET = makeAllow([
  { paths: ['templates/agent-pack-starter/memory/hot/DUMMY-SECRET-for-scanner-proof.txt', 'packages/door-kit/src/kit/agents.mjs', 'site/vendor/door-kit/agents.mjs'], rule: 'secret', re: FAKE_ENV,
    why: 'the ONE deliberate fake of the starter pack (its own text says "This file is FAKE"), there to prove the scanner refuses a pack — plus the kit module that writes it and that module\'s copy on the site' },
  { paths: ['spec/vectors/capsule-v1.json', 'site/data/vectors/capsule-v1.json'], rule: 'secret', re: /./, perFile: 8,
    why: 'conformance vectors: key material derived from PUBLIC labels (SHA-256 of "ohana-capsule/0.1/vectors/v1/<role>") — spec/vectors/README.md: "every value is synthetic", it protects nothing; exactly this many lines per file, so a new one is reviewed' },
  { paths: ['spec/vectors/secrets.json', 'site/data/vectors/secrets.json'], rule: 'secret', re: /./, perFile: 9,
    why: 'the scanner\'s own conformance corpus: positives built from made-up words and labels — every value is synthetic; exactly this many lines per file, so a new one is reviewed' },
  { path: 'site/js/capsule-web-conformance.mjs', rule: 'secret', re: /x25519Secret: hex\.decode\(K\.keys\.recipient_x25519_secret_hex\), mlkemSeed: hex\.decode\(K\.keys\.recipient_mlkem768_seed_hex\)/,
    why: 'the 0.2 conformance rows build a hybrid credential from the FIELD NAMES of the known-answer vectors (hex.decode of a document field) — no value is on the line; the vectors themselves derive from public labels' },
  { paths: ['spec/vectors/capsule-0.2/kat-capsule.json', 'site/data/vectors/capsule-0.2/kat-capsule.json'], rule: 'secret', re: /./, perFile: 5,
    why: 'the post-quantum known-answer vectors (ohana-capsule/0.2): every seed, secret and PKCS#8 derives from a PUBLIC label (SHA-256 of "ohana-capsule/0.2/vectors/v1/<role>") — spec/vectors/README.md §3, it protects nothing; exactly this many lines per file, so a new one is reviewed' },
  { paths: ['packages/gift-rail/test/ask402.test.mjs', 'packages/gift-rail/test/registry.test.mjs', 'packages/pit-kit/test/templates.test.mjs', 'packages/door-kit/test/facts-consent.test.mjs', 'packages/door-kit/test/csp.test.mjs', 'tests/site/capsule-web.test.mjs', 'docs/SPEC-NOTES.md'], rule: 'secret', re: FAKE_URL_AUTH,
    why: 'a made-up URL with credentials at a reserved example host, typed as the INPUT of a test that proves the kit refuses credentials in a URL (and the one doc line that quotes it)' },
  { path: 'tests/site/browser/s-wizard.mjs', rule: 'secret', re: /abandon abandon abandon/,
    why: 'the BIP-39 specification\'s own all-zero-entropy test mnemonic ("abandon … about"), public since BIP-39 and never a real wallet seed — typed whole, so reported to the integration lead as a candidate for frag()' },
  { path: 'tests/site/capsule-web.test.mjs', rule: 'secret', re: /AKIASENTINEL/,
    why: 'a sentinel string (AKIA + the word SENTINEL twice) that a test plants to prove the scanner never echoes it; real AWS key ids are random, this one spells a word — typed whole, so reported as a candidate for frag()' },
  { path: 'tests/laws/keys-not-in-argv.test.mjs', rule: 'secret', re: /FAKE_SEED = \['abandon', 'ability'/,
    why: 'a fake seed of the first BIP-39 words in alphabetical order, joined at run time: a public word list, never a wallet\'s seed' },
  { paths: ['site/js/cw/recovery.mjs', 'tests/site/capsule-web.test.mjs'], rule: 'secret', re: /RK1/i,
    why: 'the FORMAT of the kit\'s recovery key shown with made-up symbols (a comment; and tests of the formatter fed all-zero or sequential bytes) — no key of any capsule' },
]);
const ALLOW_ORIGINATOR = makeAllow([
  { paths: ['packages/door-kit/test/build.test.mjs', 'packages/door-kit/test/config.test.mjs', 'packages/door-kit/test/dataset.test.mjs', 'packages/door-kit/test/doctor.test.mjs', 'packages/door-kit/test/frames-l21.test.mjs', 'packages/door-kit/test/secrets.test.mjs', 'packages/door-kit/test/security-l21.test.mjs', 'tests/site/browser/s-wizard.mjs', 'tests/site/guards.test.mjs'],
    rule: 'originator', re: /./, why: 'an L21 tripwire test: it names the originator\'s surface in order to prove that no generated file, dataset or rail ever carries it' },
  { paths: ['packages/door-kit/src/kit/constants.mjs', 'site/vendor/door-kit/constants.mjs'], rule: 'originator', re: /./, why: 'ORIGINATOR: the constant that every L21 guard (doctor, build, dataset, the wizard) compares the generated files against; the site copy is its vendored twin' },
  { paths: ['packages/door-kit/src/kit/frames-data.mjs', 'site/vendor/door-kit/frames-data.mjs'], rule: 'originator', re: /./, why: 'GENERATED: the frames datasets embedded for validation and merging; the kit extends "minimal", never the universe (the L21 dataset tests prove it)' },
  { paths: ['packages/door-kit/vendor/frames/frames.js', 'packages/door-kit/vendor/frames/frames/universe.json', 'site/vendor/frames/frames.js', 'site/vendor/frames/frames/universe.json'], rule: 'originator', re: /./,
    why: 'the vendored frames, byte for byte: the upstream gift piece hard-wires the ʻohana wallet (SPEC-NOTES F-2 / F-13); the kit never emits a gift:true door and doctor.l21 proves it' },
  { paths: ['packages/gift-rail/proposals/frames-gift-v2.patch', 'packages/gift-rail/proposals/frames-gift-v2.on-hotfix.patch', 'packages/gift-rail/test/fixtures/frames/gift.v0.1.12.js', 'packages/gift-rail/test/fixtures/frames/gift.v1-hotfix.js'], rule: 'originator', re: /./, why: 'the proposal (two patches, one per frames base) that REMOVES the hard-wired wallet from the frames gift piece, and the two verbatim pieces it is tested against (the tripwire fixtures: frames main v0.1.12 and the hotfix branch)' },
  { path: 'docs/FRAMES-V02-HANDOFF.md', rule: 'originator', re: /publicinform\.com|devconpit\.com|blessingpool\.com|osoartist\.eth/, why: 'the frames v0.2 hand-off note names the ʻohana\'s OWN doors and its ENS name as the places the branch was compared on and the card that stays byte for byte for them — a document in the originator\'s repository, not a file a fork receives' },
  { paths: ['docs/EVENT-WEEK-SPRINT.md', 'docs/EVENT-WEEK-BRIEFS.md'], rule: 'originator', re: /osoartist\.eth/, why: 'a verbatim record of the event-week plan/brief (5 Dec 2026); it names the ʻohana\'s own name as the live test case of the ens lane, not as a default a fork receives' },
  { path: 'docs/SPEC-NOTES.md', rule: 'originator', re: /· F-(?:2|13) ·/, why: 'documents findings F-2 and F-13 (the frames gift piece hard-wires the ʻohana wallet) by naming the rail, never an address' },
  { path: 'docs/FEEDBACK-OHANA-REVIEW-2026-12-05.md', rule: 'originator', re: /osoartist\.eth/, why: 'the ʻohana review of 5 Dec 2026, copied verbatim (docs/CREDITS.md): the reviewers name the ʻohana\'s own steward name as the one they want shown on a gift receipt — a document in the originator\'s repository, not a file a fork receives; the kit\'s ens-row.mjs takes the name from the door\'s own config' },
]);
const OK_EMAILS = ['aloha@myagentohana.com', 'contribute@opensourceorchestra.org'];
const ALLOW_PII = makeAllow([
  { path: 'packages/even-gift/tests/golden/ledger-golden.json', rule: 'phone', re: /[0-9]+\.[0-9]{6}/, why: 'a USDC amount rendered with six decimals (micro-units, e.g. a lane total) in a synthetic golden ledger: an amount string of the engine, not a phone number' },
  { path: 'docs/SPEC-NOTES.md', rule: 'email', re: /V1's "always consent@publicinform\.com/, why: 'the PIT Standard\'s own contact address, quoted in the note that explains why a fork must NEVER inherit it (the kit presets no contact: a fork\'s takedowns go to the fork\'s own owner)' },
  { paths: ['spec/vectors/secrets.json', 'site/data/vectors/secrets.json'], rule: 'email', re: /git@github\.com/, why: 'the SSH remote syntax of a git URL (user "git" at a host) inside a secret-scanner vector: a protocol user name, not a person' },
  { paths: ['anuenue', 'hoa', 'honu', 'iole', 'kaha', 'kai', 'ki', 'kumu', 'lapaki', 'lehua', 'po', 'puka'].map((id) => `packages/wallet-friends/art/${id}.svg`).concat(['packages/wallet-friends/src/art.mjs', 'site/vendor/wallet-friends/src/art.mjs']), rule: 'phone',
    re: /<(?:path|polygon|polyline|ellipse|circle|rect|g|svg)\b|\b(?:d|points)="/,
    why: 'SVG drawing coordinates of the wallet friends (5 Dec 2026): three numbers of a 0 0 200 200 viewBox in a row are the geometry of an original character, not a phone number; src/art.mjs is those same drawings folded into one module by tools/build-art.mjs' },
  { paths: ['anoano', 'heleuma', 'inoa', 'kaaak', 'kani', 'mahiai', 'mele', 'mushaka', 'nalu', 'pono', 'waihona'].map((id) => `packages/ohana-family/art/${id}.svg`).concat(['packages/ohana-family/family.js', 'site/vendor/ohana-family/family.js']), rule: 'phone',
    re: /<(?:path|polygon|polyline|ellipse|circle|rect|g|svg|use)\b|\b(?:d|points)="/,
    why: 'SVG drawing coordinates of the ʻohana family (5 Dec 2026; + MuShaKa the Muse songbird, 9 Dec 2026): three numbers of a drawing\'s viewBox in a row are the geometry of an original character (or of the surf agent, reused as drawn), not a phone number; family.js is those drawings and the wallet friends\' folded into one script by packages/ohana-family/tools/build.mjs' },
  { paths: ['packages/hcs-anchor/README.md', 'packages/hcs-anchor/verify/receipts/live-anchor-2026-12-05.json', 'packages/hcs-anchor/verify/receipts/live-anchor-mainnet-2026-12-06.json'], rule: 'email', re: /\b0\.0\.[0-9]+@[0-9]{10}\.[0-9]{9}\b/,
    why: 'a Hedera transaction id (`<account>@<seconds>.<nanos>`, e.g. the operator account at a consensus-clock instant) in the live testnet evidence of 5 Dec 2026 and the mainnet evidence of 6 Dec 2026: the network\'s own identifier format, not an e-mail address' },
  { paths: ['packages/pit-kit/test/consent-flow.test.mjs', 'packages/pit-kit/test/scan.test.mjs'], rule: 'phone', re: new RegExp(frag('\\+66 81 2', '34 5678')), why: 'a made-up number (the digits count up 1-2-3-4-5-6-7-8) typed as the INPUT of a test that proves pit-kit refuses phone numbers in captions' },
]);
const ALLOW_DEMO = makeAllow([
  { path: 'demo/record.mjs', rule: 'demo', re: /^\/shared\/public\/sanctuary-preview$/, why: 'the STAGED PREVIEW (public, noindex, synthetic by construction) that the recorder films: a read-only input' },
  { path: 'demo/record.mjs', rule: 'demo', re: /^\/workspace\/sanctuary-fork-2026-11-28\/video$/, why: 'the folder the recorder writes its video to: an output, nothing is read from it' },
  { paths: ['demo/record.mjs', 'demo/run-demo.mjs'], rule: 'demo', re: /^\/workspace(?:\/tmp)?$/, why: 'the shared container\'s scratch base (/workspace/tmp), where every test and demo keeps its temp folders' },
]);

after(() => reportStale('L18', ALLOW_SECRET, ALLOW_ORIGINATOR, ALLOW_PII, ALLOW_DEMO));

describe('laws/synthetic-only (L18)', () => {
  it('L18 · the originator\'s wallet is spelled from fragments here, and it is the kit\'s own constant (a drifted constant fails, loudly)', () => {
    assert.equal(frag('0x2596', '5899f4600b3A', 'A5362ee4f34be95E5E62c934').toLowerCase(), String(ORIGINATOR.wallet).toLowerCase());
    assert.equal(frag('osoartist', '.eth'), ORIGINATOR.ens);
    assert.ok(ORIGINATOR.rails.length >= 3, 'the rails of the originator are named by the kit');
    assert.ok(NEEDLES.filter((n) => n.id === 'rail').length === ORIGINATOR.rails.length);
    assert.equal(FAMILY_HASHES.length, 6);
    assert.ok(FAMILY_HASHES.every((h) => /^[0-9a-f]{64}$/.test(h)));
  });

  it('L18 · MUTATION (the checkers): one fixture with a fake key, the originator\'s wallet, a (decoy) family name and a real-looking address is flagged by every checker', () => {
    // a fake AWS key, assembled from fragments so no secret-lookalike is typed whole into this file
    const fakeKey = frag('AKIA', 'QZ7M3PLK', '9TV2XH4W');
    const wallet = frag('0x2596', '5899f4600b3A', 'A5362ee4f34be95E5E62c934');
    const decoyName = frag('zz', 'qux', 'family');                                   // NOT a real name: the real ones are only hashes; the machinery is what is proven here
    const decoyHashes = new Set([createHash('sha256').update(decoyName).digest('hex'), createHash('sha256').update('barbaz').digest('hex')]);
    const email = frag('someone.real', '@', 'gmail', '.com');
    const phone = frag('+44 ', '7700 ', '900123');
    const fixture = [`aws = ${fakeKey}`, `pay to ${wallet}`, `thanks to ${decoyName[0].toUpperCase() + decoyName.slice(1)} and the Bar Baz house`, `mail ${email} or call ${phone}`, 'all good here'].join('\n');
    const lines = fixture.split('\n');
    assert.deepEqual(secretFindings('fixture.txt', fixture, scanForSecrets).map((f) => f.line), [1], 'the scanner flags the fake key (line 1) and not the rest');
    assert.deepEqual(lines.map((l) => originatorHits(l, NEEDLES).length > 0), [false, true, false, false, false], 'the wallet is flagged');
    assert.deepEqual(lines.map((l) => shieldHits(l, decoyHashes) > 0), [false, false, true, false, false], 'a hashed name — alone or as two adjacent words joined — is flagged');
    assert.ok(shieldHits('Bar Baz', decoyHashes) >= 1, 'two adjacent words joined');
    assert.ok(shieldHits('BarBaz house', decoyHashes) >= 1, 'camelCase');
    assert.deepEqual(lines.map((l) => emailProblems(l).length), [0, 0, 0, 1, 0], 'a real-looking address is flagged');
    assert.deepEqual(lines.map((l) => phoneProblems(l).length), [0, 0, 0, 1, 0], 'a phone number is flagged');
    // …and the honest cases pass through the same checkers
    for (const ok of ['someone@example.org', 'takedown@alex.example.org', 'a@example.invalid', 'x@host.test', 'me@localhost', 'p@127.0.0.1', 'noreply@anything.dev', 'a@b.c', 'logo@2x.png', 'aloha@myagentohana.com']) assert.deepEqual(emailProblems(ok, OK_EMAILS), [], ok);
    assert.equal(emailProblems('aloha@myagentohana.com').length, 1, 'a public inbox is allowed only by the EXACT-address list');
    assert.deepEqual(phoneProblems('call 555-0142 or 2026-11-28 10:00 or 127.0.0.1'), []);
    // the fixture-level checks: a pack that does not say it is synthetic, a fixture without the word, a demo that reaches out
    const packs = syntheticMarkProblems([
      { rel: 'templates/p/SOUL.md', text: 'I keep the door of Example Door for Example Owner.' }, { rel: 'templates/p/agent.yaml', text: 'name: P' }, { rel: 'templates/p/README.md', text: 'A friendly pack.' },
      { rel: 'templates/p/memory/facts/a.md', text: 'Aria likes tea.' }, { rel: 'tests/fixtures/real.json', text: '{"a":1}' }, { rel: 'tests/fixtures/ok.json', text: '{"note":"Synthetic lines"}' },
    ]);
    assert.deepEqual(packs.map((p) => p.rel), ['templates/p/README.md', 'templates/p/memory/facts/a.md', 'tests/fixtures/real.json']);
    const demo = demoPathProblems('demo/run-demo.mjs', "import fs from 'node:fs';\nimport a from '../packages/x/src/a.mjs';\nimport b from '/workspace/MEMORY.md';\nimport c from '../../outside/x.mjs';\nconst r = await import('/shared/kb/secret.mjs');\nconst p = '/workspace/vault/key';\n// '/workspace/in/a/comment'");
    assert.deepEqual(demo.map((d) => d.line), [3, 4, 5, 6], 'an absolute or escaping import, a dynamic import, a path in the real workspace — once each');
    // the REAL status page with one fake key line added is flagged (and the real one has none)
    const status = readFileSync(join(REPO, 'docs', 'STATUS.md'), 'utf8');
    assert.deepEqual(secretFindings('docs/STATUS.md', status, scanForSecrets), []);
    assert.equal(secretFindings('docs/STATUS.md', status + '\nKEY ' + fakeKey + '\n', scanForSecrets).length, 1);
    // the fakeness evidence demanded of every allowlisted secret is itself checked: a line with no marker is not "evidence"
    assert.equal(fakeEvidence('src/a.mjs', 'const k = "' + fakeKey + '"'), false);
    assert.equal(fakeEvidence('templates/x/DUMMY-SECRET.txt', 'K=1'), true);
  });

  it('L18 · an exact-count allowlist entry (perFile) is a change detector: a line more or fewer than its number, in any of its paths, is reported — and one line counted twice counts once', () => {
    const al = makeAllow([{ paths: ['a/vec.json', 'b/vec.json'], rule: 'secret', re: /./, perFile: 2, why: 'a conformance vector whose every value is synthetic, counted exactly so a new line is reviewed' }]);
    al.match(['a/vec.json'], 'x', 'secret', 1); al.match(['a/vec.json'], 'y', 'secret', 2); al.match(['a/vec.json'], 'y again', 'secret', 2);
    al.match(['b/vec.json'], 'x', 'secret', 1);
    assert.deepEqual(al.drift(), [{ path: 'b/vec.json', expected: 2, got: 1 }], 'b is one short; a is exact');
    al.match(['a/vec.json'], 'w', 'secret', 3);
    assert.deepEqual(al.drift().map((d) => d.path).sort(), ['a/vec.json', 'b/vec.json'], 'a is now one over');
    assert.throws(() => makeAllow([{ path: 'a/vec.json', re: /./, perFile: 0, why: 'a reason of at least one full sentence here' }]), /perFile/);
  });

  it('L18 (a) · no secret-lookalike anywhere in the repository but the deliberate fakes (each on the exact-path allowlist, each checked to BE fake)', () => {
    const t0 = Date.now(); const files = ALL();
    const violations = []; let scanned = 0; let allowed = 0;
    for (const { rel, text } of files) {
      scanned++;
      const lines = text.split('\n');
      for (const f of secretFindings(rel, text, scanForSecrets)) {
        const lt = lines[f.line - 1] || '';
        const e = ALLOW_SECRET.match([rel], lt, 'secret', f.line);
        if (e) { allowed++; assert.ok(fakeEvidence(rel, lt), `${rel}:${f.line}: an allowlisted secret must show it is fake (in its path or its line)`); continue; }
        violations.push(violation('L18', rel, f.line, `${f.rule} — a secret-lookalike (the text is withheld)`));
      }
    }
    for (const d of ALLOW_SECRET.drift()) violations.push(violation('L18', d.path, 0, `(a) an exact-count allowlist entry excused ${d.got} lines, the entry says ${d.expected}: review the change, then change the number`));
    note(`L18 (a) secrets: ${scanned} text files, ${Date.now() - t0} ms · ${allowed} findings on the allowlist\n` + ALLOW_SECRET.report('(secrets)'));
    assert.ok(scanned > 300, 'the whole repository was scanned');
    settle('L18', violations, '(a) a secret-lookalike');
  });

  it('L18 (b) · the originator\'s wallet, ENS names and rails appear only in the exact-path allowlist of L21 tripwire files — and every allowlisted file still holds one', () => {
    const files = ALL(); const violations = []; const holders = new Set();
    for (const { rel, text } of files) {
      text.split('\n').forEach((l, k) => {
        const hits = originatorHits(l, NEEDLES);
        if (!hits.length) return;
        holders.add(rel);
        if (ALLOW_ORIGINATOR.match([rel], l, 'originator')) return;
        violations.push(violation('L18', rel, k + 1, `the originator's payment surface (${[...new Set(hits.map((h) => h.id))].join(', ')}) outside the L21 tripwire files`));
      });
    }
    note(`L18 (b): ${holders.size} files name an originator payment surface · ${ALLOW_ORIGINATOR.count()} lines allowlisted\n` + ALLOW_ORIGINATOR.report('(originator)'));
    settle('L18', violations, "(b) the originator's payment surface");
  });

  it('L18 (c) · the family shield: no word and no adjacent word pair of any file of the repository hashes to a forbidden name', () => {
    const files = ALL(); const memo = new Map(); const set = new Set(FAMILY_HASHES);
    const violations = []; let words = 0;
    for (const { rel, text } of files) {
      text.split('\n').forEach((l, k) => { words += 1; if (shieldHits(l, set, memo) > 0) violations.push(violation('L18', rel, k + 1, '(c) a name the family shield forbids — the name is never printed')); });
    }
    note(`L18 (c) shield: ${files.length} files, ${words} lines, ${memo.size} distinct words/pairs hashed against ${set.size} hashes`);
    assert.ok(files.length > 300 && memo.size > 5000);
    settle('L18', violations, '(c) the family shield');
  });

  it('L18 (d) · no real-looking personal data: e-mail addresses only at synthetic domains (plus the two public inboxes), no phone numbers', () => {
    const files = ALL(); const violations = [];
    for (const { rel, text } of files) {
      text.split('\n').forEach((l, k) => {
        for (const a of emailProblems(l, OK_EMAILS)) { if (ALLOW_PII.match([rel], l, 'email')) continue; violations.push(violation('L18', rel, k + 1, `(d) an e-mail address at a real domain: ${a}`)); }
        for (const p of phoneProblems(l)) { if (ALLOW_PII.match([rel], l, 'phone')) continue; violations.push(violation('L18', rel, k + 1, `(d) a phone number: ${p}`)); }
      });
    }
    note('L18 (d)\n' + ALLOW_PII.report('(personal data)'));
    settle('L18', violations, '(d) real-looking personal data');
  });

  it('L18 (e) · every agent pack in templates/ and every fixture in tests/ says it is synthetic', () => {
    const files = ALL();
    const packs = files.filter((f) => /^templates\/[^/]+\/SOUL\.md$/.test(f.rel));
    assert.ok(packs.length >= 1, 'there is an agent pack to check');
    assert.ok(files.some((f) => /^tests\/fixtures\//.test(f.rel)), 'there is a fixture to check');
    const problems = syntheticMarkProblems(files);
    settle('L18', problems.map((p) => violation('L18', p.rel, 1, '(e) ' + p.why)), '(e) a pack or fixture that does not say it is synthetic');
  });

  it('L18 (f) · the demo imports and names nothing outside the repository (but the staged preview, a scratch folder and its own output)', () => {
    const demo = ALL().filter((f) => /^demo\/.+\.(?:mjs|js)$/.test(f.rel));
    const violations = [];
    for (const { rel, text } of demo) {
      for (const d of demoPathProblems(rel, text)) {
        if (ALLOW_DEMO.match([rel], d.spec, 'demo')) continue;
        violations.push(violation('L18', rel, d.line, `(f) ${d.why}: ${d.spec}`));
      }
    }
    note(`L18 (f): ${demo.length} demo script(s) scanned: ${demo.map((d) => d.rel).join(', ') || '(none yet)'}\n` + ALLOW_DEMO.report('(demo)'));
    settle('L18', violations, '(f) the demo reaches outside the repository');
  });
});
