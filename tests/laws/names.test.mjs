// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L20 — WRITE "Open Source Orchestra" IN FULL (the names law, 31 Oct). Prose never says "OSO"; the code may abbreviate identifiers. Test id: laws/names.
//   · every prose file of the repository and the human-facing strings of every non-test source (descriptions, labels, tips, help text, JSON) are scanned for the bare token \bOSO\b (case-sensitive:
//     OSOFrames, osoframes/0.1, oso-… slugs and OSO_… environment names never match) and for mis-spellings: "Open source orchestra", "Open-Source Orchestra", "OpenSourceOrchestra"
//   · the text of a GENERATED door (every file) and every line the command lines print are scanned the same way
//   · the credit line  Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)  is present, unbroken, in the repository NOTICE,
//     in the door's NOTICE-ohana-sanctuary and in every agents/<slug>/NOTICE the kit writes
//   · a QUOTATION of Shaka's own words stays verbatim (LEFTY F-19, "an open source orchestra frame" in BLUEPRINT §0): a blockquote that opens and closes with a quotation mark and is signed `— Shaka …`, or a “curly-quoted” span
//     on a line that names him, is not judged; prose, an unsigned blockquote and the signature itself still are
// MUTATION TWINS: "OSO DAO hall" in prose is flagged, "OSOFrames" is accepted, a NOTICE without (or with a wrapped) credit line is flagged. OHANA_LAWS_COLLECT=1 prints
// every violation as `LAW-L20 <path>:<line> <text>` and does not fail.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../lib/env.mjs';
import { textFiles } from '../lib/walk.mjs';
import { linesOf, emittedGroups, makeAllow, settle, note, segmentsOf, reportStale } from '../lib/lint-core.mjs';
import { CREDIT_LINE, nameProblems, creditProblems, lintNames, quotedLines, maskInlineQuotes, quotationOf } from '../lib/lint-names.mjs';
import { livedDoor, helpRuns, doorTextFiles } from '../lib/lint-door.mjs';
import { CREDIT_LINE as KIT_CREDIT_LINE } from '../../packages/door-kit/src/kit/constants.mjs';

// Identifiers and URLs never match by construction; the one exception is the vendored frame, whose own UI strings carry the abbreviation (exact paths, one sentence). An entry is { path, rule: 'L20', re, why }.
const ALLOW = makeAllow([
  { paths: ['packages/door-kit/vendor/frames/frames.js', 'packages/door-kit/vendor/frames/frames/universe.json', 'packages/door-kit/src/kit/frames-data.mjs', 'door:public/vendor/frames/frames.js', 'door:public/vendor/frames/frames/universe.json'], rule: 'L20', re: /\bOSO\b/,
    why: 'the vendored Open Source Orchestra Frames, byte for byte (hash-pinned, AGPL-3.0-or-later §7(b)): its own chat desk is labelled with the abbreviation in the frame\'s UI strings and the kit may not change those bytes (frames-data.mjs is generated from them) — revisit with frames v0.2' },
  { path: 'docs/FEEDBACK-OHANA-REVIEW-2026-12-05.md', rule: 'L20', re: /^### OSO$|hand them off to OSO/,
    why: 'the ʻohana review of 5 Dec 2026, copied verbatim (docs/CREDITS.md says so): "OSO" there is the signing name of one reviewing agent (a heading and one hand-off sentence), not the orchestra abbreviated; the kit\'s own words in that file are none' },
]);

after(() => reportStale('L20', ALLOW));

describe('laws/names (L20)', () => {
  it('L20 · the credit line is the one the integration lead wrote, and it is the kit\'s own constant', () => {
    assert.equal(CREDIT_LINE, 'Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)');
    assert.equal(KIT_CREDIT_LINE, CREDIT_LINE, 'packages/door-kit/src/kit/constants.mjs CREDIT_LINE drifted from the law');
  });

  it('L20 · MUTATION (the checker): "OSO DAO hall" is flagged, OSOFrames and friends are accepted, mis-spellings are flagged, a NOTICE without the credit is flagged', () => {
    const flagged = [
      ['the OSO DAO hall', 'abbreviation'], ['Talk to OSO', 'abbreviation'], ['OSO-LAB is a museum piece', 'abbreviation'], ['(OSO)', 'abbreviation'],
      ['an open source orchestra frame', 'spelling'], ['Open source orchestra', 'spelling'], ['Open-Source Orchestra', 'spelling'], ['OPEN SOURCE ORCHESTRA', 'spelling'], ['OpenSourceOrchestra is great', 'joined'],
    ];
    for (const [text, kind] of flagged) { const p = nameProblems(text); assert.equal(p.length >= 1 && p[0].kind === kind, true, text + ' → ' + JSON.stringify(p)); }
    const accepted = [
      'window.OSOFrames', 'frame: "osoframes/0.1"', 'oso-dao-meet and oso-storytelling', 'OSO_AGENT_KEY', 'import OSOFrames from x', 'https://github.com/Open-Source-Orchestra/frames', 'see https://opensourceorchestra.org/OSO',
      'Open Source Orchestra', "Open Source Orchestra's frames", 'the Open Source Orchestra ʻohana', 'Open-Source-Orchestra/frames · AGPL-3.0-or-later', '@open-source-orchestra/x', 'built by Open Source Orchestra: Shaka Lei Kaumaka',
      'https://frames.opensourceorchestra.org/schema/frame-0.1.json',
    ];
    for (const text of accepted) assert.deepEqual(nameProblems(text), [], text);
    // through the full linter, per file type
    const prose = lintNames('docs/X.md', linesOf('The reference OSO DAO hall.\nOpen Source Orchestra is the name.\nwindow.OSOFrames is an identifier.'));
    assert.deepEqual(prose.violations.map((v) => v.line), [1]);
    assert.equal(lintNames('door:public/index.html', segmentsOf('public/index.html', '<p>Powered by OSO</p><script>var OSOFrames = 1; // OSO</script>')).violations.length, 1, 'visible HTML text counts; script text does not');
    assert.equal(lintNames('packages/x/src/a.mjs', segmentsOf('packages/x/src/a.mjs', "const label = 'Talk to OSO'; // OSO is fine in a comment\nconst id = 'osoframes/0.1';")).violations.length, 1, 'a string a person reads counts; the comment and the identifier do not');
    assert.equal(lintNames('site/data/parts.json', segmentsOf('site/data/parts.json', '{"part": "theater (OSO DAO hall)", "where": "Open-Source-Orchestra/frames"}')).violations.length, 1);
    // the REAL readme with one line added is flagged; the real one is clean
    const readme = readFileSync(join(REPO, 'README.md'), 'utf8');
    assert.deepEqual(lintNames('README.md', linesOf(readme)).violations, [], 'README.md says Open Source Orchestra in full');
    assert.equal(lintNames('README.md', linesOf(readme + '\nThe OSO DAO hall is a reference.\n')).violations.length, 1);
    // the credit line
    assert.deepEqual(creditProblems('NOTICE — x\n\n' + CREDIT_LINE + '\n\nmore'), []);
    assert.equal(creditProblems('NOTICE — x\n\nBuilt on Sanctuary by OSO').length, 1, 'missing');
    assert.match(creditProblems(CREDIT_LINE.replace(' by Open', '\nby Open'))[0], /wrapped/, 'wrapped across lines is not unbroken');
    assert.equal(creditProblems(CREDIT_LINE.replace('Open Source Orchestra', 'Open source Orchestra')).length, 1, 'a changed name is not the credit line');
    assert.equal(creditProblems(undefined).length, 1);
    // an allowlist entry is exact
    const al = makeAllow([{ path: 'a.md', rule: 'L20', re: /OSO DAO/, why: 'the title of a document that is quoted verbatim and says so itself' }]);
    assert.equal(lintNames('a.md', linesOf('the OSO DAO hall'), { allow: al }).violations.length, 0);
    assert.equal(lintNames('b.md', linesOf('the OSO DAO hall'), { allow: al }).violations.length, 1);
  });

  it('L20 · MUTATION (quotations): Shaka\'s own words stay verbatim — a signed blockquote (Markdown and HTML) and a curly-quoted span that names him are exempt; the same words as prose, an unsigned blockquote, a badly signed one are still flagged (LEFTY F-19)', () => {
    const SAID = 'an open source orchestra frame';                       // his casing, as he wrote it (the L20 spelling check would flag it in prose)
    const verdict = (kind, text, rel = 'x.' + kind) => lintNames(rel, segmentsOf(rel, text), { quoted: quotedLines(kind, text) }).violations.length;
    // Markdown
    const signed = `## 0 · The ask, in his words\n\n> "lets give their own front doors ${SAID} for\n> orchestrating their agents!" — Shaka, 28 Nov 2026, 10:38 Chiang Mai\n\nAfter.\n`;
    assert.deepEqual([...quotedLines('md', signed)], [3, 4], 'both lines of the signed quotation');
    assert.equal(verdict('md', signed), 0, 'a signed quotation of his words is exempt');
    assert.equal(verdict('md', `We give doors ${SAID} for all.\n`), 1, 'the same words as prose are flagged');
    assert.equal(verdict('md', `> We give doors ${SAID} for all.\n`), 1, 'an unsigned blockquote is not his words: flagged');
    assert.equal(verdict('md', `> "we give doors ${SAID}" — somebody else\n`), 1, 'a quotation signed by somebody else is not his: flagged');
    assert.ok(verdict('md', `> "we give doors ${SAID}" — Shaka at the OSO DAO hall\n`) >= 2, 'the signature is judged: an abbreviation in it is flagged, and the whole block loses the exemption (his words are judged again too)');
    assert.equal(verdict('md', `> "we give doors ${SAID}"\n`), 1, 'a quotation with no signature is flagged (it could be anybody)');
    assert.equal(quotationOf('"a" — Shaka'), true); assert.equal(quotationOf('“a”— Shaka, 28 Nov'), true); assert.equal(quotationOf('a — Shaka'), false); assert.equal(quotationOf('"" — Shaka'), false);
    // HTML (the page rendered from it)
    const html = `<h2>0</h2>\n<blockquote><p>&quot;give doors ${SAID} for all&quot; — Shaka, 28 Nov 2026</p></blockquote>\n<p>after</p>`;
    assert.equal(verdict('html', html), 0, 'the rendered blockquote is exempt');
    assert.equal(verdict('html', `<p>give doors ${SAID} for all</p>`), 1);
    assert.equal(verdict('html', `<blockquote><p>give doors ${SAID} for all</p></blockquote>`), 1, 'an unsigned HTML blockquote is flagged');
    // inline: between curly quotes, on a line that names him
    assert.equal(maskInlineQuotes(`Shaka wrote “give doors ${SAID}” once.`).includes('orchestra'), false, 'his span is blanked');
    assert.equal(verdict('md', `Shaka wrote “give doors ${SAID}” once.\n`), 0);
    assert.equal(verdict('md', `Somebody wrote “give doors ${SAID}” once.\n`), 1, 'a line that does not name him keeps the check');
    assert.equal(verdict('md', `Shaka said “hello” and then the OSO DAO hall opened.\n`), 1, 'outside his span the check stays on, even on his line');
    // the REAL documents: the BLUEPRINT keeps his casing verbatim, and its rendered page too — and both pass
    const bp = readFileSync(join(REPO, 'docs', 'BLUEPRINT.md'), 'utf8');
    assert.ok(bp.includes(`${SAID} for`), 'BLUEPRINT §0 quotes him verbatim, capital letters and all');
    assert.equal(verdict('md', bp, 'docs/BLUEPRINT.md'), 0);
    const page = readFileSync(join(REPO, 'site', 'blueprint', 'index.html'), 'utf8');
    assert.ok(page.includes(SAID), 'the rendered blueprint page quotes him verbatim too');
    assert.equal(verdict('html', page, 'site/blueprint/index.html'), 0);
    // …and without the exemption the real quotation WOULD be flagged (the twin that proves the exemption is what keeps it quiet)
    assert.ok(lintNames('docs/BLUEPRINT.md', segmentsOf('docs/BLUEPRINT.md', bp)).violations.length >= 1, 'with the exemption off, the verbatim quotation is flagged');
  });

  it('L20 · the whole repository: no prose file, no human-facing string says "OSO" or mis-spells Open Source Orchestra', () => {
    const t0 = Date.now();
    const groups = emittedGroups(textFiles(() => true, { maxBytes: 4 * 1024 * 1024 }));
    const violations = []; let lines = 0;
    for (const g of groups) {
      lines += g.segments.length;
      violations.push(...lintNames(g.rel, g.segments, { allow: ALLOW, rels: [g.rel, ...g.copies], copies: g.copies, quoted: quotedLines(g.kind, g.text) }).violations);
    }
    note(`L20 repository: ${groups.length} distinct files, ${lines} lines/strings, ${Date.now() - t0} ms`);
    assert.ok(groups.length > 300 && lines > 20000, 'the scan saw the repository (' + groups.length + ' files)');
    settle('L20', violations, 'the abbreviation or a mis-spelling of Open Source Orchestra in prose or a human-facing string (repository)');
  });

  it('L20 · the repository NOTICE and every NOTICE of a template carry the credit line', () => {
    const notice = readFileSync(join(REPO, 'NOTICE'), 'utf8');
    assert.deepEqual(creditProblems(notice), [], 'NOTICE');
    // the templates the kit hands out each carry a NOTICE; the agent pack's one is the credit of every fork of it
    const pack = readFileSync(join(REPO, 'templates', 'agent-pack-starter', 'NOTICE'), 'utf8');
    assert.deepEqual(creditProblems(pack), [], 'templates/agent-pack-starter/NOTICE');
    for (const t of readdirSync(join(REPO, 'templates'))) {
      const rel = join('templates', t, 'NOTICE');
      let text = null; try { text = readFileSync(join(REPO, rel), 'utf8'); } catch (e) { text = null; }
      if (text !== null) assert.ok(/Open Source Orchestra/.test(text) && !nameProblems(text).length, rel + ' names Open Source Orchestra in full');
    }
  });
});

describe('laws/names (L20) · a generated door and its command lines', () => {
  let door; let help;
  before(async () => {
    [door, help] = await Promise.all([livedDoor(null), helpRuns()]);
  });
  after(() => door && door.cleanup());

  it('L20 · every file of a door says Open Source Orchestra in full, and every NOTICE the kit wrote carries the credit line unbroken', () => {
    const raw = doorTextFiles(door.root);
    const files = raw.map((f) => ({ rel: 'door:' + f.rel, text: f.text }));
    const groups = emittedGroups(files, () => true);
    const violations = []; let lines = 0;
    for (const g of groups) { lines += g.segments.length; violations.push(...lintNames(g.rel, g.segments, { allow: ALLOW, rels: [g.rel, ...g.copies], copies: g.copies, quoted: quotedLines(g.kind, g.text) }).violations); }
    note(`L20 door: ${groups.length} distinct files, ${lines} lines/strings`);
    assert.ok(groups.length > 60 && lines > 2000, 'the door is not empty (' + groups.length + ' files)');
    // the credit line: the door's own NOTICE-ohana-sanctuary and one NOTICE per agent pack (aria adopted from the starter, bobby made by `ohana agent new`)
    const get = (rel) => (raw.find((f) => f.rel === rel) || {}).text;
    assert.deepEqual(creditProblems(get('NOTICE-ohana-sanctuary')), [], 'NOTICE-ohana-sanctuary');
    const packs = readdirSync(join(door.root, 'agents'));
    assert.deepEqual(packs.sort(), ['aria', 'bobby']);
    for (const slug of packs) assert.deepEqual(creditProblems(get(`agents/${slug}/NOTICE`)), [], `agents/${slug}/NOTICE`);
    for (const rel of ['hub/NOTICE', 'public/theater/NOTICE', 'public/radio/NOTICE', 'public/vendor/frames/NOTICE']) assert.ok(get(rel) && !nameProblems(get(rel)).length, rel + ' names the orchestra in full');
    settle('L20', violations, 'the abbreviation or a mis-spelling of Open Source Orchestra in a file of a generated door');
  });

  it('L20 · every line the command lines print — the door\'s whole life, every --help, every refusal — says Open Source Orchestra in full', () => {
    const runs = [...door.runs, ...help];
    const violations = []; let lines = 0;
    for (const r of runs) {
      const segs = linesOf(r.out + (r.err ? '\n' + r.err : '')).filter((l) => l.text.trim());
      lines += segs.length;
      violations.push(...lintNames('cli:' + r.label, segs, { allow: ALLOW }).violations);
    }
    note(`L20 command lines: ${runs.length} runs, ${lines} printed lines`);
    assert.ok(runs.length > 55 && lines > 400, 'the commands ran (' + runs.length + ')');
    settle('L20', violations, 'the abbreviation or a mis-spelling of Open Source Orchestra in a line a command line prints');
  });
});
