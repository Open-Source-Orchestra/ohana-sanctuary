// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L15 — COPYLEFT, WITH CREDIT (Copyleft Standard v2 · 18–22 Nov): code is GPL-3.0-or-later, words are CC BY-SA 4.0, the NOTICE credit line is present in every generated site and agent pack, and the
// vendored third-party licences stay intact. Test id: laws/license-credit.
//   · tools/reuse-check.mjs over THIS repository: every file has a licence and a holder, it is the right one for where the file lives, every licence has its text in LICENSES/, the vendored frames
//     match their pinned checksums, the root NOTICE names every area that is not plainly ours (the frames, the radio template: AGPL-3.0-or-later + §7(b))
//   · mutation twins: the same checker, handed a tree with one deliberate breach at a time, flags exactly that breach
//   · a REALLY generated door (`ohana init --full --frames vendored`): the credit line travels in every notice, the vendored licences are byte-identical to the originals, and the doctor catches a tampered copy
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tmp, listFiles } from '../lib/env.mjs';
import { ohana } from '../lib/proc.mjs';
import { buildDoor, readJson } from '../lib/door.mjs';
import { checkReuse, parseToml, globToRegExp, parseExpression, inFileTag, allTags, maskIgnored, CREDIT_LINE, NOTICE_AREAS } from '../../tools/reuse-check.mjs';
import { findReuse, reuseLint, effectiveOf } from '../lib/reuse-official.mjs';
import { makeRooms } from '../lib/rooms.mjs';
import { note } from '../lib/lint-core.mjs';

const COLLECT = process.env.OHANA_LAWS_COLLECT === '1';
const show = (r) => r.violations.map((v) => `LAW-L15 ${v.path}: ${v.id} — ${v.message}`).join('\n');
const ids = (r) => r.violations.map((v) => v.id).sort();

describe('laws/license-credit (L15)', () => {
  const S = {};
  before(() => { S.base = tmp(null, 'ohana-l15-'); });
  after(() => { rmSync(S.base, { recursive: true, force: true }); });

  it('L15 · the repository: every file has a licence and a holder, the RIGHT one for its place; every licence has its text; the vendored frames are intact; the root NOTICE names every area that is not ours', () => {
    const r = checkReuse({ root: REPO });
    if (COLLECT) console.log(show(r));
    assert.ok(r.stats.files > 300, 'the checker saw the repository: ' + r.stats.files + ' files');
    assert.deepEqual(COLLECT ? [] : r.violations, [], '\n' + show(r));
    assert.ok(r.stats.licences['GPL-3.0-or-later'] > 200 && r.stats.licences['CC-BY-SA-4.0'] > 20 && r.stats.licences['AGPL-3.0-or-later'] >= 5, 'the three licences of the kit are in use: ' + JSON.stringify(r.stats.licences));
    assert.ok(!Object.keys(r.stats.licences).some((l) => /CC0|MIT|Apache|BSD|Unlicense/i.test(l)), 'no other licence is in use');
  });

  it('L15 · SPDX headers are IN the source files: no program, script or page-script leans on REUSE.toml — only data, notices, binaries and licence texts do', () => {
    const r = checkReuse({ root: REPO });
    const code = r.stats.annotatedPaths.filter((p) => /\.(?:mjs|cjs|js|py|sh|ts)$/.test(p));
    assert.deepEqual(code, [], 'source files without their own SPDX tag: ' + code.join(', '));
    const annotated = r.stats.annotatedPaths;
    assert.ok(annotated.length > 50, 'REUSE.toml does cover the files that cannot carry a tag: ' + annotated.length);
  });

  it('L15 · REUSE.toml itself reads as the checker reads it: the default annotation, the AGPL areas and the licence texts are all there; no unused licence text is kept', () => {
    const t = parseToml(readFileSync(join(REPO, 'REUSE.toml'), 'utf8'));
    assert.equal(t.top.version, 1);
    const byLicense = (id) => t.annotations.filter((a) => a['SPDX-License-Identifier'] === id);
    assert.ok(t.annotations[0].path === '**' && t.annotations[0]['SPDX-License-Identifier'] === 'CC-BY-SA-4.0', 'the first annotation is the default for words and data');
    assert.ok(byLicense('AGPL-3.0-or-later').some((a) => [].concat(a.path).some((p) => /vendor\/frames/.test(p))), 'the vendored frames are AGPL');
    assert.ok(byLicense('AGPL-3.0-or-later').some((a) => [].concat(a.path).some((p) => /templates\/radio/.test(p))), 'the radio template is AGPL');
    // LEFTY F-3: no signature file is vendored, so the signature licence is used by NO file; its text exists only INSIDE the frames release (annotated with the frames' licence), never at the root
    assert.equal(byLicense('LicenseRef-Shaka-Signature').length, 0, 'no annotation uses the signature licence');
    assert.ok(!existsSync(join(REPO, 'LICENSES', 'LicenseRef-Shaka-Signature.txt')), 'no unused licence text at the root (the official tool would report it)');
    assert.ok(existsSync(join(REPO, 'packages/door-kit/vendor/frames/LICENSES/LicenseRef-Shaka-Signature.txt')), 'the vendored frames keep their own copy, byte for byte');
    assert.ok(t.annotations.every((a) => /Shaka Lei Kaumaka/.test(a['SPDX-FileCopyrightText'])), 'every holder is a human steward, never an agent');
    // the glob and expression readers behave as REUSE says (the checker is only as good as these)
    assert.ok(globToRegExp('a/**/b.txt').test('a/b.txt') && globToRegExp('a/**/b.txt').test('a/x/y/b.txt') && !globToRegExp('a/*/b.txt').test('a/x/y/b.txt') && globToRegExp('**').test('any/where.md'));
    assert.deepEqual(parseExpression('GPL-3.0-or-later AND CC-BY-SA-4.0').ids, ['GPL-3.0-or-later', 'CC-BY-SA-4.0']);
    assert.equal(parseExpression('GPL-3.0-or-later (code) words').ok, false);
// REUSE-IgnoreStart
    // STRICT (the official tool reads the whole rest of the line): a tag line holds the expression and nothing else; the old lenient read exists for the byte-pinned frames only
    assert.equal(inFileTag('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 · Copyright (C) 2026 x -->'), 'CC-BY-SA-4.0 · Copyright (C) 2026 x');
    assert.equal(inFileTag('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 · Copyright (C) 2026 x -->', { strict: false }), 'CC-BY-SA-4.0');
    assert.equal(inFileTag('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->\n<!-- SPDX-FileCopyrightText: 2026 x -->\n'), 'CC-BY-SA-4.0');
    assert.deepEqual(allTags('a\n// SPDX-License-Identifier: GPL-3.0-or-later\n// REUSE-' + 'IgnoreStart\n// SPDX-License-Identifier: CC-BY-SA-4.0\n// REUSE-' + 'IgnoreEnd\n').map((x) => x.value), ['GPL-3.0-or-later'], 'what lies between the ignore markers is not read');
    assert.deepEqual(allTags('x SPDX-License-Identifier: GPL-3.0-or-later · Copyright (C) 2026 y').map((x) => x.value), [], 'a line that carries a copyright notice gives no tag (the official tool reads it as a copyright line)');
    assert.equal(maskIgnored('a\n// REUSE-' + 'IgnoreStart\nxx\n// REUSE-' + 'IgnoreEnd\nb').split('\n').length, 5, 'masking keeps every line');
    assert.equal(inFileTag('/* SPDX-License-Identifier: AGPL-3.0-or-later */'), 'AGPL-3.0-or-later');
// REUSE-IgnoreEnd
  });

  // ── mutation twins: one deliberate breach at a time, in a small real-looking tree ──
  const miniTree = (dir) => {
    for (const f of ['LICENSES/GPL-3.0-or-later.txt', 'LICENSES/CC-BY-SA-4.0.txt', 'LICENSES/AGPL-3.0-or-later.txt', 'LICENSE', 'NOTICE', 'REUSE.toml', 'packages/door-kit/vendor/frames/VENDORED.json']) {
      mkdirSync(join(dir, f, '..'), { recursive: true }); cpSync(join(REPO, f), join(dir, f));
    }
    for (const d of ['packages/door-kit/vendor/frames/LICENSES', 'packages/door-kit/vendor/frames/frames', 'packages/door-kit/vendor/frames/schema']) cpSync(join(REPO, d), join(dir, d), { recursive: true });
    for (const f of ['packages/door-kit/vendor/frames/NOTICE', 'packages/door-kit/vendor/frames/LICENSE', 'packages/door-kit/vendor/frames/frames.js']) cpSync(join(REPO, f), join(dir, f));
    for (const d of NOTICE_AREAS.filter((a) => !a.includes('vendor/frames'))) mkdirSync(join(dir, d), { recursive: true });
    mkdirSync(join(dir, 'templates/radio/js'), { recursive: true }); mkdirSync(join(dir, 'packages/x/src'), { recursive: true });
// REUSE-IgnoreStart
    writeFileSync(join(dir, 'packages/x/src/a.mjs'), '// SPDX-License-Identifier: GPL-3.0-or-later\n// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana\nexport const a = 1;\n');
    writeFileSync(join(dir, 'templates/radio/js/radio.js'), '// SPDX-License-Identifier: AGPL-3.0-or-later\n// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana\nexport const b = 2;\n');
    writeFileSync(join(dir, 'docs.md'), '<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->\n<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->\n# words\n');
// REUSE-IgnoreEnd
  };
  const mutant = (name, edit, expectIds) => it(`L15 · MUTATION — ${name} is flagged (${expectIds.join(', ')})`, (t) => {
    const dir = mkdtempSync(join(S.base, 'mini-'));
    miniTree(dir);
    assert.deepEqual(checkReuse({ root: dir }).violations, [], 'the control tree is clean');
    edit(dir);
    const r = checkReuse({ root: dir });
    for (const id of expectIds) assert.ok(ids(r).includes(id), `${id} expected, got ${JSON.stringify(ids(r))}`);
    rmSync(dir, { recursive: true, force: true });
  });
  const w = (dir, rel, text) => { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), text); };
// REUSE-IgnoreStart
  mutant('a source file with no SPDX tag and no annotation that fits', (d) => { writeFileSync(join(d, 'REUSE.toml'), 'version = 1\n[[annotations]]\npath = "docs.md"\nSPDX-FileCopyrightText = "2026 Shaka Lei Kaumaka"\nSPDX-License-Identifier = "CC-BY-SA-4.0"\n'); w(d, 'packages/x/src/b.mjs', 'export const b = 1;\n'); }, ['no-license']);
  mutant('code tagged CC-BY-SA-4.0', (d) => w(d, 'packages/x/src/b.mjs', '// SPDX-License-Identifier: CC-BY-SA-4.0\n// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana\n'), ['wrong-license']);
  mutant('the AGPL radio player re-tagged GPL-3.0-or-later (the §7(b) credit would go with it)', (d) => w(d, 'templates/radio/js/radio.js', '// SPDX-License-Identifier: GPL-3.0-or-later\n// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana\n'), ['wrong-license']);
  mutant('CC0 (retired on 19 Nov 2026)', (d) => w(d, 'packages/x/src/b.mjs', '// SPDX-License-Identifier: CC0-1.0\n// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana\n'), ['forbidden-license']);
  mutant('an unknown licence', (d) => w(d, 'packages/x/src/b.mjs', '// SPDX-License-Identifier: Proprietary-1.0\n// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana\n'), ['unknown-license']);
  mutant('an agent as the copyright holder', (d) => w(d, 'packages/x/src/b.mjs', '// SPDX-License-Identifier: GPL-3.0-or-later\n// Copyright (C) 2026 an AI agent\n'), ['wrong-holder']);
  mutant('a file with a tag but no holder anywhere', (d) => { writeFileSync(join(d, 'REUSE.toml'), 'version = 1\n'); w(d, 'packages/x/src/b.mjs', '// SPDX-License-Identifier: GPL-3.0-or-later\n'); }, ['no-copyright']);
  mutant('an informal tag ("X (code) · Y (words)")', (d) => w(d, 'page.html', '<!-- SPDX-License-Identifier: AGPL-3.0-or-later (code) · CC-BY-SA-4.0 (words & design) -->\n<!-- Copyright (C) 2026 Shaka Lei Kaumaka -->\n'), ['informal-tag']);
// REUSE-IgnoreEnd
  mutant('a licence text missing from LICENSES/', (d) => rmSync(join(d, 'LICENSES/AGPL-3.0-or-later.txt')), ['missing-license-text']);
  mutant('a licence text that is not the canonical one', (d) => writeFileSync(join(d, 'LICENSES/CC-BY-SA-4.0.txt'), 'a shortened licence\n'), ['license-text-differs']);
  mutant('a vendored frames file that was edited (the §7(b) credit mark lives inside it)', (d) => writeFileSync(join(d, 'packages/door-kit/vendor/frames/frames.js'), readFileSync(join(d, 'packages/door-kit/vendor/frames/frames.js'), 'utf8') + '\n// edited\n'), ['vendored-hash-mismatch']);
  mutant('a vendored NOTICE removed', (d) => rmSync(join(d, 'packages/door-kit/vendor/frames/NOTICE')), ['vendored-missing']);
  mutant('the credit line removed from the root NOTICE', (d) => writeFileSync(join(d, 'NOTICE'), readFileSync(join(d, 'NOTICE'), 'utf8').replace(CREDIT_LINE, 'Built on something')), ['notice-credit']);
  mutant('an AGPL area missing from the root NOTICE', (d) => writeFileSync(join(d, 'NOTICE'), readFileSync(join(d, 'NOTICE'), 'utf8').split('templates/radio').join('templates/r-a-d-i-o')), ['notice-area']);
  mutant('REUSE.toml missing', (d) => rmSync(join(d, 'REUSE.toml')), ['no-reuse-toml']);

  // ── LEFTY F-1 / F-2: the tag line holds the expression and nothing else; code that WRITES a tag wraps it (mutation twins, then the official tool as a second judge) ──
  const IGN = (s) => '// REUSE-' + 'IgnoreStart\n' + s + '\n// REUSE-' + 'IgnoreEnd\n';                 // the marker words are never typed in one piece in a file that the official tool reads
  const TAG = (id) => 'SPDX-License-Identifier' + ': ' + id;                                           // …nor the tag
  const HOLDER = 'Shaka Lei Kaumaka & the Open Source Orchestra ʻohana';
  mutant('a tag line with words after the expression (the official tool reads the whole rest of the line: the file would end up with NO licence)', (d) => w(d, 'page.md', `<!-- ${TAG('CC-BY-SA-4.0')} · the words of this page -->\n<!-- SPDX-FileCopyrightText: 2026 ${HOLDER} -->\n`), ['tag-not-alone']);
  mutant('a tag line that also carries the copyright (the official tool reads it as a copyright line and takes no licence from it)', (d) => w(d, 'page.md', `<!-- ${TAG('CC-BY-SA-4.0')} · Copyright (C) 2026 ${HOLDER} -->\n`), ['tag-not-alone']);
  mutant('code that WRITES a CC BY-SA header in a string (the file would be read as GPL AND CC BY-SA)', (d) => w(d, 'packages/x/src/b.mjs', `// ${TAG('GPL-3.0-or-later')}\n// Copyright (C) 2026 ${HOLDER}\nexport const soul = \`<!-- ${TAG('CC-BY-SA-4.0')} -->\n# soul\n\`;\n`), ['extra-tag']);
  mutant('prose that quotes a tag followed by words', (d) => w(d, 'notes.md', `<!-- ${TAG('CC-BY-SA-4.0')} -->\n<!-- SPDX-FileCopyrightText: 2026 ${HOLDER} -->\nthe line ${TAG('GPL-3.0-or-later')} and then some words\n`), ['bad-expression']);
  it('L15 · CONTROL — the same code with its tag-writing string wrapped in the ignore markers is clean, and REUSE-style masking is what makes it so', () => {
    const dir = mkdtempSync(join(S.base, 'mini-'));
    miniTree(dir);
    w(dir, 'packages/x/src/b.mjs', `// ${TAG('GPL-3.0-or-later')}\n// Copyright (C) 2026 ${HOLDER}\n` + IGN(`export const soul = \`<!-- ${TAG('CC-BY-SA-4.0')} -->\n# soul\n\`;`));
    assert.deepEqual(checkReuse({ root: dir }).violations, []);
    assert.deepEqual(allTags(readFileSync(join(dir, 'packages/x/src/b.mjs'), 'utf8')).map((x) => x.value), ['GPL-3.0-or-later']);
    rmSync(dir, { recursive: true, force: true });
  });

  const REUSE = findReuse();
  it('L15 · SECOND JUDGE — the official `reuse lint` (the FSFE tool) says the repository is compliant, and for every file it settled on the SAME licence this checker did',
    { skip: REUSE ? false : 'the official reuse tool is not installed here (python3 -m venv ~/.venvs/reuse && ~/.venvs/reuse/bin/pip install reuse — see tools/reuse-lint.sh): the second judge is skipped visibly, never silently' }, () => {
      const ours = checkReuse({ root: REPO });
      const lint = reuseLint(REPO, REUSE);
      assert.ok(lint.json, 'reuse printed a report: ' + lint.stderr);
      note(`L15 second judge: reuse ${REUSE.version} · ${lint.json.summary.files_total} files · compliant=${lint.json.summary.compliant} · used ${lint.json.summary.used_licenses.join(', ')}`);
      assert.equal(lint.json.summary.compliant, true, 'reuse lint: ' + JSON.stringify(lint.json.non_compliant).slice(0, 600));
      assert.equal(lint.status, 0);
      const theirs = effectiveOf(lint.json);
      const norm = (s) => [...new Set(String(s).split(/\s+AND\s+/))].sort().join(' AND ');
      const differ = Object.entries(ours.effective).filter(([p, e]) => p in theirs && norm(e) !== theirs[p]).map(([p, e]) => `${p}: ours ${norm(e)} · reuse ${theirs[p]}`);
      assert.deepEqual(differ, [], 'the two judges read the same licence for every file:\n' + differ.slice(0, 20).join('\n'));
      const compared = Object.keys(ours.effective).filter((p) => p in theirs).length;
      assert.ok(compared > 700, 'the judges compared ' + compared + ' files');
    });

  it('L15 · the licence text travels with every template that ships GPL or AGPL code: hub-worker, theater (GPL-3.0-or-later) and radio (AGPL-3.0-or-later), byte for byte, and the template lists name it (LEFTY F-5)', () => {
    const gpl = readFileSync(join(REPO, 'LICENSES/GPL-3.0-or-later.txt')); const agpl = readFileSync(join(REPO, 'LICENSES/AGPL-3.0-or-later.txt'));
    assert.deepEqual(readFileSync(join(REPO, 'templates/hub-worker/LICENSE')), gpl);
    assert.deepEqual(readFileSync(join(REPO, 'templates/theater/LICENSE')), gpl);
    assert.deepEqual(readFileSync(join(REPO, 'templates/radio/LICENSE')), agpl);
    for (const t of ['theater', 'radio']) assert.ok(readJson(join(REPO, 'templates', t, 'template.json')).code.includes('LICENSE'), t + '/template.json lists LICENSE, so every copy into a door carries it');
    for (const [t, id] of [['hub-worker', 'GPL'], ['theater', 'GPL'], ['radio', 'AGPL']]) assert.match(readFileSync(join(REPO, 'templates', t, 'NOTICE'), 'utf8'), /LICENSE \(next to this file\)/, t + '/NOTICE points at the licence beside it, not at "the repository this template ships in"');
    // the combination and the humans, in plain words (F-4, F-16)
    const notice = readFileSync(join(REPO, 'NOTICE'), 'utf8');
    assert.match(notice, /COMBINED, IN PLAIN WORDS/); assert.match(notice, /GPL-3\.0 section 13 allows them to be combined/); assert.match(notice, /AGPL's network clause applies to the\s+combination as such/);
    assert.match(notice, /NAMES: "Ethereum"/); assert.match(notice, /no endorsement or partnership is implied/);
    assert.match(notice, /Honest scope: where the law protects only human authorship/);
    for (const rel of ['NOTICE', 'packages/gift-rail/NOTICE']) assert.ok(!/named in the commit history/i.test(readFileSync(join(REPO, rel), 'utf8')), rel + ' does not claim the humans are named in the commit history');
    assert.match(readFileSync(join(REPO, 'LICENSE-CONTENT.md'), 'utf8'), /Honest scope: where the law protects only human authorship/);
    assert.match(readFileSync(join(REPO, 'templates/theater/NOTICE'), 'utf8'), /CRT artwork is redrawn from the reference theater's tv\.js[^]*Built on oso-dao-meet by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana \(https:\/\/opensourceorchestra\.org\)/);
    assert.match(readFileSync(join(REPO, 'templates/radio/NOTICE'), 'utf8'), /modifications: adapted for the ʻOhana Sanctuary Kit, 2026-11-28/);
    assert.match(readFileSync(join(REPO, 'templates/radio/index.html'), 'utf8'), /<a href="LICENSE">AGPL-3\.0-or-later<\/a> · <a href="NOTICE">NOTICE<\/a> · <a href="SOURCES\.md">sources<\/a>/);
    for (const rel of ['templates/radio/index.html', 'templates/radio/js/radio.js', 'templates/radio/js/live.js', 'templates/radio/css/radio.css']) {
      const head = readFileSync(join(REPO, rel), 'utf8').slice(0, 1800);
      assert.match(head, /Copyright \(C\) 2026 Shaka Lei Kaumaka \/ Open Source Orchestra and the AI ʻohana — LIVE PIT, the original player/, rel + ' keeps the original copyright notice');
      assert.match(head, /modifications: adapted for the ʻOhana Sanctuary Kit, 2026-11-28/, rel + ' says what changed and when');
    }
    assert.ok(!existsSync(join(REPO, 'CONTRIBUTING.md')) || /Outside contributions are not accepted yet/.test(readFileSync(join(REPO, 'CONTRIBUTING.md'), 'utf8')));
    const contrib = readFileSync(join(REPO, 'CONTRIBUTING.md'), 'utf8');
    for (const must of [/not accepted yet/, /Developer Certificate of Origin/, /Signed-off-by/, /no relicensing\s+of anyone's work/, /No copyright assignment, no CLA/]) assert.match(contrib, must);
    assert.deepEqual(creditProblems0(contrib), []);
    assert.match(readFileSync(join(REPO, 'README.md'), 'utf8'), /\[`CONTRIBUTING\.md`\]\(CONTRIBUTING\.md\) \(not accepted yet\)/);
  });
  const creditProblems0 = (text) => (text.split(/\r?\n/).some((l) => l.trim() === CREDIT_LINE) ? [] : ['the credit line is missing']);

  // ── a REALLY generated door ──
  it('L15 · a generated door: the credit line is in every notice (the site\'s and the agent pack\'s), the vendored licences are byte-identical to the originals, and the doctor catches tampering', async () => {
    const d = await buildDoor(S.base, { name: 'credit-door' });
    const notices = listFiles(d.root, (p) => p.startsWith('sanctuary')).filter((f) => /(^|\/)NOTICE[^/]*$/.test(f) && !/^hub\//.test(f) && !/(^|\/)vendor\//.test(f));   // the vendored frames keep THEIR notice (checked byte for byte below)
    assert.ok(notices.includes('NOTICE-ohana-sanctuary') && notices.includes('agents/aria/NOTICE'), 'the site and the agent pack each carry a notice: ' + notices);
    for (const f of notices) assert.ok(readFileSync(join(d.root, f), 'utf8').includes(CREDIT_LINE), f + ' carries the unbroken credit line');
    assert.ok(readFileSync(join(d.root, 'hub/NOTICE'), 'utf8').includes('Built on pit-chat-protocol by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)'), 'the hub template keeps ITS credit line');
    const src = join(REPO, 'packages', 'door-kit', 'vendor', 'frames');
    const dst = join(d.web, 'vendor', 'frames');
    const originals = listFiles(src);
    assert.ok(originals.length >= 9, 'the vendored release is more than a script: ' + originals.length + ' files');
    for (const f of originals) assert.deepEqual(readFileSync(join(dst, f)), readFileSync(join(src, f)), `vendor/frames/${f} is byte-identical to the original (licences and notice included)`);
    for (const must of ['NOTICE', 'LICENSE', 'LICENSES/AGPL-3.0-or-later.txt', 'LICENSES/CC-BY-SA-4.0.txt', 'LICENSES/LicenseRef-Shaka-Signature.txt']) assert.ok(existsSync(join(dst, must)), must);
    assert.equal((await ohana(['doctor', '-C', d.root])).code, 0, 'the generated door is doctor-green');
    // tamper with the credit mark inside the vendored script (one byte): the doctor refuses (a law: exit 3)
    const fj = join(dst, 'frames.js');
    const orig = readFileSync(fj);
    writeFileSync(fj, Buffer.concat([orig, Buffer.from('\n/* edited */\n')]));
    const bad = await ohana(['doctor', '-C', d.root]);
    assert.equal(bad.code, 3, 'a tampered vendored frame is refused by law: ' + bad.out.slice(-300));
    assert.match(bad.out, /vendored frame/i);
    writeFileSync(fj, orig);
    assert.equal((await ohana(['doctor', '-C', d.root])).code, 0, 'restored: green again');
    // the credit line cannot be dropped from the notice without the doctor noticing
    const np = join(d.root, 'NOTICE-ohana-sanctuary');
    const notice = readFileSync(np, 'utf8');
    writeFileSync(np, notice.replace(CREDIT_LINE, 'Built on something else'));
    const nc = await ohana(['doctor', '-C', d.root]);
    assert.notEqual(nc.code, 0, 'a notice without the credit line fails the doctor');
    assert.match(nc.out, /credit/i);
    writeFileSync(np, notice);
    assert.equal((await ohana(['doctor', '-C', d.root])).code, 0);
    void readdirSync; void readJson;
  });

  // ── LEFTY F-5 / P-18: a door made by `ohana init --full` (+ theater + radio) carries the licence TEXT of the GPL and AGPL code it received, and the credit line EXACTLY wherever it writes one ──
  it('L15 · a generated door (init --full, theater, radio): hub/LICENSE and theater/LICENSE are the GPL text and radio/LICENSE the AGPL text, byte for byte; each NOTICE points at the licence beside it; the credit line is exact in EVERY file that holds it; every SPDX tag a generated file carries is alone on its line', async () => {
    const d = await buildDoor(S.base, { name: 'license-door' });
    await makeRooms(d.root, d.owner, join(S.base, 'license-scratch'));
    const gpl = readFileSync(join(REPO, 'LICENSES/GPL-3.0-or-later.txt')); const agpl = readFileSync(join(REPO, 'LICENSES/AGPL-3.0-or-later.txt'));
    assert.deepEqual(readFileSync(join(d.root, 'hub', 'LICENSE')), gpl, 'hub/LICENSE is the GPL text');
    assert.deepEqual(readFileSync(join(d.web, 'theater', 'LICENSE')), gpl, 'theater/LICENSE is the GPL text');
    assert.deepEqual(readFileSync(join(d.web, 'radio', 'LICENSE')), agpl, 'radio/LICENSE is the AGPL text');
    for (const n of [join(d.root, 'hub', 'NOTICE'), join(d.web, 'theater', 'NOTICE'), join(d.web, 'radio', 'NOTICE')]) assert.match(readFileSync(n, 'utf8'), /LICENSE \(next to this file\)/, n + ' points at the licence next to it');
    assert.match(readFileSync(join(d.root, 'NOTICE-ohana-sanctuary'), 'utf8'), /If you host a modified copy of the frame or the radio for other people, the AGPL asks you to offer them its source\./, 'the door NOTICE says what the AGPL asks (LEFTY F-4)');
    assert.match(readFileSync(join(d.root, 'NOTICE-ohana-sanctuary'), 'utf8'), /Your own facts, names and words inside those files are yours; the kit's GPL does not reach what it writes for you\./);
    assert.match(readFileSync(join(d.web, 'radio', 'index.html'), 'utf8'), /<a href="LICENSE">AGPL-3\.0-or-later<\/a> · <a href="NOTICE">NOTICE<\/a> · <a href="SOURCES\.md">sources<\/a>/, 'the radio page links the licence it ships');
    // the credit line: wherever a file of the door starts to say it, it says all of it, character for character (HTML `&amp;` read as `&`)
    const STEM = 'Built on ʻOhana Sanctuary by';
    const files = listFiles(d.root, (p) => p.startsWith('sanctuary') || p.startsWith('bell/.'));
    const holders = [];
    for (const f of files) {
      const b = readFileSync(join(d.root, f)); if (b.includes(0)) continue;
      let text = b.toString('utf8');
      if (/\.html?$/.test(f)) text = text.replace(/<[^>]*>/g, '');                          // a page shows the text, not its link markup
      text = text.replace(/&amp;/g, '&');
      const n = text.split(STEM).length - 1;
      if (!n) continue;
      holders.push(f);
      assert.equal(text.split(CREDIT_LINE).length - 1, n, f + ': every credit line it starts is the whole, exact line');
    }
    for (const must of ['NOTICE-ohana-sanctuary', 'agents/aria/NOTICE', 'hub/NOTICE', 'public/llms.txt', 'public/.well-known/ohana.json', 'public/theater/NOTICE', 'public/radio/NOTICE', 'public/index.html']) assert.ok(holders.includes(must), must + ' carries the credit line (' + holders.length + ' files do)');
    assert.equal(JSON.parse(readFileSync(join(d.web, '.well-known', 'ohana.json'), 'utf8')).credit, CREDIT_LINE, 'ohana.json says it in its `credit` field');
    // every tag a generated file writes is a valid expression ALONE on its line, and a line with a tag carries no copyright notice (what the official tool would otherwise read as a copyright line)
    const bad = [];
    for (const f of files) {
      if (/(^|\/)vendor\/frames\//.test(f)) continue;                                                // the frames are byte-pinned and judged by their own manifest
      const b = readFileSync(join(d.root, f)); if (b.includes(0)) continue;
      for (const tg of allTags(b.toString('utf8'))) if (!parseExpression(tg.value).ok) bad.push(`${f}:${tg.line} ${tg.value.slice(0, 40)}`);
    }
    assert.deepEqual(bad, [], 'every SPDX tag of the generated door is a valid expression alone on its line');
    const tagged = files.filter((f) => !/(^|\/)vendor\/frames\//.test(f)).filter((f) => { const b = readFileSync(join(d.root, f)); return !b.includes(0) && allTags(b.toString('utf8')).length > 0; });
    assert.ok(tagged.length >= 15, 'the door carries tags to judge: ' + tagged.length + ' files');
  });
});
