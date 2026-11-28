// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L17 — NEVER A NUMBER WE CANNOT PROVE (the door-count law, 15 Nov): counts and statuses come from live registries and tests; static text never embeds a count of doors, agents, repos,
// chains, artists, songs … Test id: laws/no-static-counts.
//   · every prose file of the repository, the strings of every non-test source, and every text file of a GENERATED door are scanned for "<number> <counted noun>" (digits and spelled-out
//     numbers). A SPECIFICATION is not a count ("≤ 32 agents", "exactly one default agent", "one door per agent", "15 visitor lines"): lint-counts.mjs says exactly which shapes pass.
//   · THE REGISTRY IS SPECIAL: any number a document puts next to chains / networks / mainnet / test must EQUAL a number computed from packages/gift-rail/registry/chains.json
//     (total, mainnet, test networks, per-status counts) — so a stale "28 mainnet" fails the day the registry says 29. docs/STATUS.md's gift-rail row must be exactly what
//     `packages/gift-rail/tools/registry-counts.mjs` computes.
//   · THE SITE: site/index.html and site/js hold no count of their own; its numbers come from site/data/*.json, and site/data/chains.json + status.json agree with the registry.
// Every scan has a MUTATION TWIN (a deliberately wrong text through the SAME checker). OHANA_LAWS_COLLECT=1 prints every violation as `LAW-L17 <path>:<line> <text>` and does not fail.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../lib/env.mjs';
import { textFiles } from '../lib/walk.mjs';
import { linesOf, emittedGroups, makeAllow, settle, note, segmentsOf, reportStale } from '../lib/lint-core.mjs';
import { countClaims, registryNumbers, chainNumberProblems, lintCounts } from '../lib/lint-counts.mjs';
import { doorTextFiles } from '../lib/lint-door.mjs';
import { buildDoor } from '../lib/door.mjs';
import { makeRooms } from '../lib/rooms.mjs';
import { tmp } from '../lib/env.mjs';
import { loadRegistry } from '../../packages/gift-rail/src/registry-node.mjs';
import { statusCounts } from '../../packages/gift-rail/src/registry.mjs';
import { statusRow, ROW_PREFIX } from '../../packages/gift-rail/tools/registry-counts.mjs';
import { rmSync } from 'node:fs';

const REG = loadRegistry();
const COUNTS = statusCounts(REG);
const NUMS = registryNumbers(COUNTS);

// ───────────────────────────────────────── the allowlist: a number that is not a claim about how big we are ─────────────────────────────────────────
const ALLOW = makeAllow([
  { paths: ['packages/door-kit/vendor/frames/frames/universe.json', 'packages/door-kit/src/kit/frames-data.mjs', 'door:public/vendor/frames/frames/universe.json'], rule: 'count', re: /Six agents of the ʻohana/,
    why: 'the vendored frames\' universe dataset, byte for byte (hash-pinned): the tip of the ʻohana\'s own six-faced totem, text of the frame\'s UI — not a count this kit publishes, never merged into a fork\'s dataset (a fork extends "minimal"; law L21) — revisit with frames v0.2' },
  { path: 'packages/bell/README.md', rule: 'count', re: /twelve agents burned a month of quota in 55 minutes/, why: 'a dated INCIDENT (the 14 Aug 2026 scar that made the bell), a fact about the past and not a count of anything we run today' },
  { path: 'docs/SPEC-NOTES.md', rule: 'count', re: /the bell never has two doors inside one agent at once/, why: 'a design statement about the compartment gate ("never two doors at once"): a cardinality of the rule, not a count of doors that exist' },
  { path: 'packages/bell/src/reserve-interface.md', rule: 'count', re: /messages from two doors that share an agent never overlap/, why: 'a design statement about the compartment gate: what happens when two doors share one agent, not a count of doors' },
]);

after(() => reportStale('L17', ALLOW));

describe('laws/no-static-counts (L17)', () => {
  it('L17 · MUTATION (the checker): "451 public doors", "we keep 12 agents", a spelled-out count and a wrong chain count are flagged; specifications are not', () => {
    const bad = ['Our public doors: 451 public doors wear the frame.', 'we keep 12 agents', 'Twelve agents burned a month of quota.', 'a hundred artists', 'More than 450+ doors', 'The kit supports 33 networks.', 'about 4 096 visitors a day'];
    for (const l of bad) assert.equal(countClaims(l).length >= 1, true, l);
    const spec = ['at most 24 agents per door', '≤ 32 agents', 'exactly one default agent', 'one door per agent', '15 visitor lines per session per minute', 'two copies of every capsule', 'CAIP-2 networks', '1. Visitor taps the chat pill', 'see RES-1, DOOR-1, DOOR-11', 'up to 12 agents', 'a 2026 chain tip'];
    for (const l of spec) assert.equal(countClaims(l).length, 0, 'a specification passes: ' + l);
    // through the full linter, with a registry that says 29 mainnet / 40 total, a document that says 28 mainnet is flagged
    const wrongCounts = { ...COUNTS, mainnetTotal: 29, mainnet: { ...COUNTS.mainnet, 'verified-direct': 17 } };
    const stale = lintCounts('docs/STATUS.md', linesOf('registry: 40 chains (28 mainnet · 12 test networks)'), { nums: registryNumbers(wrongCounts) });
    assert.equal(stale.violations.length, 1, '28 mainnet is stale when the registry says 29: ' + JSON.stringify(stale.violations));
    assert.match(stale.violations[0].text, /28 mainnet/);
    const fresh = lintCounts('docs/STATUS.md', linesOf('registry: 40 chains (28 mainnet · 12 test networks)'), { nums: NUMS });
    assert.deepEqual(fresh.violations, [], 'the same sentence is true against the live registry');
    assert.equal(chainNumberProblems('we support 41 chains', NUMS).length, 1);
    assert.equal(chainNumberProblems('13 test networks and 27 mainnet', NUMS).length, 2);
    assert.equal(chainNumberProblems('41 chains and 12 test networks', { ...NUMS, total: 41 }).length, 0);
    // the REAL readme with one line added is flagged; the real one is clean
    const readme = readFileSync(join(REPO, 'README.md'), 'utf8');
    assert.deepEqual(lintCounts('README.md', linesOf(readme), { nums: NUMS }).violations, [], 'README.md embeds no count');
    assert.equal(lintCounts('README.md', linesOf(readme + '\n451 public doors wear the frame.\n'), { nums: NUMS }).violations.length, 1);
    // a generated-door text and a site script hold the same rule
    assert.equal(lintCounts('door:public/index.html', segmentsOf('public/index.html', '<p>Join our 451 public doors.</p><script>var n = "12 agents"</script>')).violations.length, 1, 'script text is not words; the paragraph is');
    assert.equal(lintCounts('site/js/app.js', segmentsOf('site/js/app.js', "el.textContent = '12 agents live now';")).violations.length, 1);
    assert.equal(lintCounts('site/js/app.js', segmentsOf('site/js/app.js', "el.textContent = `${n} agents`; // 12 agents in a comment")).violations.length, 0, 'a count that comes from data is not static');
    // an allowlist entry is exact: another path with the same words is still a violation
    const al = makeAllow([{ path: 'a/README.md', rule: 'count', re: /twelve agents/, why: 'a dated incident, not a current count of anything' }]);
    assert.equal(lintCounts('a/README.md', linesOf('twelve agents burned it'), { allow: al }).violations.length, 0);
    assert.equal(lintCounts('b/README.md', linesOf('twelve agents burned it'), { allow: al }).violations.length, 1);
  });

  it('L17 · the registry numbers are computed, not typed: the library, the command line and docs/STATUS.md agree', () => {
    // the numbers this test holds documents to are the registry's own
    const cli = JSON.parse(JSON.stringify(COUNTS));
    assert.equal(cli.total, REG.chains.length);
    assert.equal(cli.mainnetTotal + cli.testnetTotal, cli.total, 'mainnet + test networks = total');
    assert.equal(Object.values(cli.all).reduce((a, b) => a + b, 0), cli.total, 'per-status counts add up');
    for (const s of Object.keys(cli.all)) assert.equal(cli.mainnet[s] + cli.testnet[s], cli.all[s], s + ': mainnet + test = all');
    assert.equal(cli.mainnetTotal, REG.chains.filter((c) => !c.testnet).length);
    // docs/STATUS.md: the gift-rail row IS what registry-counts computes (its state cell), and it names the command that computes it
    const status = readFileSync(join(REPO, 'docs', 'STATUS.md'), 'utf8').split('\n');
    const row = status.find((l) => l.startsWith(ROW_PREFIX));
    assert.ok(row, 'docs/STATUS.md has the gift-rail row');
    const cells = (l) => l.split(' | ').map((c) => c.trim());
    const expected = cells(statusRow(REG))[1];
    assert.equal(cells(row)[1], expected, 'docs/STATUS.md gift-rail row is stale — run: node packages/gift-rail/tools/registry-counts.mjs --update-status docs/STATUS.md');
    assert.match(cells(row)[2], /registry-counts\.mjs/, 'the evidence names the command that computes the counts');
    // MUTATION: a row typed by hand with one wrong number is not what the tool computes
    assert.notEqual(cells(row.replace(String(cli.mainnetTotal) + ' mainnet', String(cli.mainnetTotal + 1) + ' mainnet'))[1], expected);
    assert.equal(chainNumberProblems(row, NUMS).length, 0, 'every number the row puts next to chains / mainnet / test is computed');
  });

  it('L17 · the whole repository: no prose file and no string of any non-test source embeds a count (and every chain number is the registry\'s)', () => {
    const t0 = Date.now();
    const groups = emittedGroups(textFiles(() => true, { maxBytes: 4 * 1024 * 1024 }));
    const violations = []; let lines = 0; let excused = 0;
    for (const g of groups) {
      if (/(?:^|\/)LICENSE|^site\/licenses\/|\/LICENSES\//.test(g.rel)) continue;                    // legal texts: their numbers are the licence's
      lines += g.segments.length;
      const r = lintCounts(g.rel, g.segments, { allow: ALLOW, nums: NUMS, rels: [g.rel, ...g.copies], copies: g.copies });
      violations.push(...r.violations); excused += r.excused.length;
    }
    note(`L17 repository: ${groups.length} distinct files, ${lines} lines/strings, ${Date.now() - t0} ms · ${excused} excused by the allowlist\n` + ALLOW.report('(L17)'));
    assert.ok(groups.length > 300 && lines > 20000, 'the scan saw the repository (' + groups.length + ' files)');
    settle('L17', violations, 'a count in static text (or a chain number the registry does not compute)');
  });

  it('L17 · the site: site/index.html and site/js hold no count of their own; its data files are the registry\'s numbers', () => {
    const files = textFiles((rel) => rel === 'site/index.html' || /^site\/js\//.test(rel));
    assert.ok(files.length >= 15, 'site/index.html and site/js/** were found (' + files.length + ')');
    const groups = emittedGroups(files, () => true);
    const violations = []; let lines = 0;
    for (const g of groups) { lines += g.segments.length; violations.push(...lintCounts(g.rel, g.segments, { allow: ALLOW, nums: NUMS, rels: [g.rel, ...g.copies] }).violations); }
    note(`L17 site: ${groups.length} files (index.html + js), ${lines} strings/lines`);
    settle('L17', violations, 'the site page or script carries its own count (it must read site/data/*.json)');
    // the data the site reads is the registry's: the same chains, the same computed counts
    const chains = JSON.parse(readFileSync(join(REPO, 'site', 'data', 'chains.json'), 'utf8'));
    assert.deepEqual(statusCounts(chains), COUNTS, 'site/data/chains.json is stale against the registry — run: node tools/build-site.mjs');
    const st = JSON.parse(readFileSync(join(REPO, 'site', 'data', 'status.json'), 'utf8'));
    assert.equal(st.gift.total, COUNTS.total, 'site/data/status.json: total — run: node tools/build-status.mjs');
    assert.equal(st.gift.mainnets, COUNTS.mainnetTotal);
    assert.equal(st.gift.testnets, COUNTS.testnetTotal);
    assert.deepEqual(st.gift.by_status, COUNTS.all);
    // MUTATION: the same comparison on a registry with one chain added is a difference
    assert.notDeepEqual(statusCounts({ ...chains, chains: [...chains.chains, { ...chains.chains[0], caip2: 'eip155:99999999', chain_id: 99999999 }] }), COUNTS);
    // and the site's own words about the gift rail name the numbers by status, never by hand: every number in the status rows is one the registry computes
    for (const r of st.rows) assert.deepEqual(chainNumberProblems(r.state_text || '', NUMS), [], r.part);
  });
});

describe('laws/no-static-counts (L17) · a generated door', () => {
  let base; let root;
  before(async () => {
    base = tmp(null, 'ohana-l17-');
    const d = await buildDoor(base);
    await makeRooms(d.root, d.owner, join(base, 'scratch'));
    root = d.root;
  });
  after(() => base && rmSync(base, { recursive: true, force: true }));

  it('L17 · every text file a door holds (pages, llms.txt, ohana.json, agent packs, notices, gift page, PIT, theater, radio) embeds no count', () => {
    const files = doorTextFiles(root).map((f) => ({ rel: 'door:' + f.rel, text: f.text }));
    const groups = emittedGroups(files, (rel) => !/\/LICENSES?(?:\/|$)/.test(rel) && !/vendor\/frames\/LICENSE/.test(rel));
    const violations = []; let lines = 0;
    for (const g of groups) {
      lines += g.segments.length;
      // a door's registry slice (gift/chains.json) is DATA read by the card, and every other file is held to the plain rule: no registry exemption for generated text
      violations.push(...lintCounts(g.rel, g.segments, { allow: ALLOW, rels: [g.rel, ...g.copies], copies: g.copies }).violations);
    }
    note(`L17 door: ${groups.length} distinct files, ${lines} lines/strings`);
    assert.ok(groups.length > 60 && lines > 2000, 'the door is not empty (' + groups.length + ' files)');
    settle('L17', violations, 'a count in a file of a generated door');
  });

  it('L17 · the starter pack and the site template (what every fork starts from) embed no count either', () => {
    const files = textFiles((rel) => /^templates\/(?:agent-pack-starter|site-starter)\//.test(rel));
    assert.ok(files.length >= 10);
    const groups = emittedGroups(files, () => true);
    const violations = groups.flatMap((g) => lintCounts(g.rel, g.segments, { allow: ALLOW, rels: [g.rel, ...g.copies] }).violations);
    settle('L17', violations, 'a count in a template');
  });
});

