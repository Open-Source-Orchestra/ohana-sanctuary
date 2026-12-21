// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// 🔺 Memory in thirds — the PURE half of the page's section (no DOM: every render takes the page's `h`, so tests/site/thirds.test.mjs builds trees in Node).
//   providersView(json)         the cloud-provider registry (data/providers.json = packages/reserve/src/adapters/providers.json) checked and turned into chips:
//                               kind, display, class (private-cloud | public-network); the STATUS of the chips is READ from data/status.json (cloudStatusOf), never typed
//   demoHashes · demoVerdict    the three shelf tiles (home · swarm · filecoin), each holding bytes A, bytes B or nothing, the anchor knowing A or not →
//                               the REAL verdictOf (vendor/reserve/adapters/thirds-verdict.mjs, copied byte for byte by tools/build-site.mjs) says the word
//   replayVectors               spec/vectors/thirds-v1.json (data/vectors/thirds-v1.json) replayed through that same verdictOf, exactly as packages/reserve/test/thirds-vectors.test.mjs
//                               compares them; the pass count is COMPUTED here (law L17: never a number we cannot prove)
//   WORDS                       the plain words under each verdict — what the kit does, and honestly what is not built yet (the repair receipts, the pause for care)
export const SPEC = 'ohana-thirds/0.1';
export const PROVIDERS_SPEC = 'ohana-cloud-providers/0.2'; // 0.2 (21 Dec 2026): `classes` named in the registry, `presets` (storj through the s3 driver); the provider rows are unchanged in shape
export const REPO_URL = 'https://github.com/Open-Source-Orchestra/ohana-sanctuary';

export const THIRDS = Object.freeze([
  { id: 'home', emoji: '🏠', name: 'HOME', what: 'your own machine or machines — one or many databases, still ONE vote', temp: 'hot · read first, written first' },
  { id: 'swarm', emoji: '🐝', name: 'SWARM', what: 'public, content-addressed — the address is the hash of the bytes', temp: 'warm · the public shelf' },
  { id: 'filecoin', emoji: '🪙', name: 'FILECOIN', what: 'cold — proof of storage, paid per deal', temp: 'cold · fetched only when the two cheap copies disagree' },
]);
export const COPY_STATES = Object.freeze(['A', 'B', 'missing']);
export const STATE_WORDS = Object.freeze({ A: 'bytes A', B: 'bytes B', missing: 'no copy' });
export const nextState = (s) => COPY_STATES[(COPY_STATES.indexOf(s) + 1) % COPY_STATES.length];

/** The plain words under each verdict. Honest: the adapter decides and repairs; the Reserve's receipt for a repair and the "paused for care" wake are not wired yet (spec §5). */
export const WORDS = Object.freeze({
  CANONICAL_3: { short: 'every third agrees', long: 'All three copies hold the same bytes: the memory is canonical by every third. Nothing to repair.' },
  CANONICAL_2_REPAIRING: { short: 'two thirds agree · the odd one heals', long: 'A unique hash reaches the quorum. The third that disagrees or is missing is rewritten from the two that agree, and the repair report names it (the Reserve’s signed receipt for a repair is not wired yet).' },
  CANONICAL_ANCHORED_REPAIRING: { short: 'no quorum · the anchor names a copy that is present', long: 'No two thirds agree, but the anchor — the clock outside the house — names a hash one of the copies holds. That copy is canonical and the others heal from it. The anchor can never make absent bytes canonical.' },
  DISPUTED: { short: 'the copies disagree · nothing decides', long: 'Two kinds of evidence disagree, or no copy wins. Nothing is overwritten: the copies are a human’s to judge. In the design the agent wakes paused for care; that wiring is not built yet.' },
  LOST: { short: 'fewer copies than the quorum · no anchor', long: 'Too few copies to decide and no anchor to break the silence: nothing can be rebuilt from here, and nothing is overwritten.' },
});

export const CLASS_WORDS = Object.freeze({
  'private-cloud': 'private cloud · your own account, read only with your credentials',
  'public-network': 'public network · anyone with the id can read the pin',
  'network-with-operator': 'a decentralized network run by one company (Storj): erasure-coded across independent node operators, cheap, deletable by your key — a third side of the triangle, said as what it is',
  'mirror-git': 'a git repository you push to a remote (public GitHub for the public shelf, private for ciphertext): a mirror with no vote; files over 50 MiB refused, repositories kept small as GitHub asks',
});
export const NO_STATUS = 'no status line yet';
const KIND = /^[a-z][a-z0-9-]{0,31}$/;

/** "Amazon S3 and S3-compatible stores (MinIO, Cloudflare R2, Backblaze B2, …)" → { label, also: ['MinIO', 'Cloudflare R2', 'Backblaze B2'] } */
export function namesOf(display) {
  const m = /^([^(]+?)\s*\(([^)]*)\)\s*$/.exec(String(display).trim());
  if (!m) return { label: String(display).trim(), also: [] };
  return { label: m[1].trim(), also: m[2].split(/,\s*/).map((s) => s.trim()).filter((s) => s && s !== '…') };
}

/** the registry → chips; a row without a kind, a display or a known class is counted and left out — the page shows how many, never a half row */
export function providersView(input) {
  let doc;
  try { doc = typeof input === 'string' ? JSON.parse(input) : input; } catch { return { items: [], skipped: 0, refused: 'the registry is not JSON' }; }
  if (!doc || typeof doc !== 'object' || doc.spec !== PROVIDERS_SPEC || !Array.isArray(doc.providers)) return { items: [], skipped: 0, refused: `not an ${PROVIDERS_SPEC} registry` };
  const items = [];
  let skipped = 0;
  for (const p of doc.providers) {
    if (!p || typeof p !== 'object' || typeof p.kind !== 'string' || !KIND.test(p.kind) || typeof p.display !== 'string' || !p.display.trim() || !Object.hasOwn(CLASS_WORDS, p.class)) { skipped += 1; continue; }
    items.push({ kind: p.kind, display: p.display.trim(), cls: p.class, classWords: CLASS_WORDS[p.class], ...namesOf(p.display) });
  }
  return { items, skipped, refused: null };
}

/** the status of the cloud adapter, READ from data/status.json (the row of docs/STATUS.md whose Part names "cloud storage"); nothing typed */
export function cloudStatusOf(status) {
  const row = status && Array.isArray(status.rows) ? status.rows.find((r) => /cloud storage/i.test(String(r.part))) : null;
  return row ? { label: String(row.state_label || NO_STATUS), cls: String(row.state_class || 'other'), text: String(row.state_text || '') } : { label: NO_STATUS, cls: 'other', text: '' };
}
/** the status of the thirds adapter, the same way (the row whose Part begins "thirds") */
export function thirdsStatusOf(status) {
  const row = status && Array.isArray(status.rows) ? status.rows.find((r) => /^thirds\b/i.test(String(r.part))) : null;
  return row ? { label: String(row.state_label || NO_STATUS), cls: String(row.state_class || 'other'), text: String(row.state_text || '') } : { label: NO_STATUS, cls: 'other', text: '' };
}
const OK = new Set(['production', 'tested', 'existing']);
export const pillClass = (cls) => (OK.has(cls) ? 'ok' : cls === 'spec' || cls === 'in-progress' || cls === 'built' ? 'gold' : 'dim');

export function renderProviders(view, { h, status = { label: NO_STATUS, cls: 'other' } }) {
  if (view.refused) return [h('p', { class: 'hint', 'data-testid': 'providers-refused', text: `The provider registry could not be read (${view.refused}). Nothing is shown.` })];
  const chips = view.items.map((p) => h('li', { class: 'chip provider', 'data-kind': p.kind, 'data-class': p.cls },
    h('span', { class: 'pk', text: p.label }),
    p.also.length ? h('span', { class: 'pa', text: p.also.join(' · ') }) : null,
    h('span', { class: 'pc', text: p.classWords }),
    h('span', { class: 'pst' }, h('span', { class: `pill ${pillClass(status.cls)}`, text: status.label }), ' · never run live · your hands')));
  return [
    h('ul', { class: 'chips providers', 'aria-label': 'Cloud providers the home third can ride on' }, chips),
    view.skipped ? h('p', { class: 'hint', 'data-testid': 'providers-skipped', text: `${view.skipped} row${view.skipped === 1 ? '' : 's'} of the registry could not be understood and ${view.skipped === 1 ? 'is' : 'are'} not shown.` }) : null,
    h('p', { class: 'hint', text: 'Built and tested offline against loopback fakes of each API; no real account has been written to. Keys stay in your own key files, readable by you alone — the kit never stores them.' }),
  ].filter(Boolean);
}

// ── the demo: three shelves, one anchor, the real verdict ──────────────────────────────────────────────────────────────────────────
export function demoHashes(state, H) {
  return Object.fromEntries(THIRDS.map((t) => [t.id, state[t.id] === 'A' || state[t.id] === 'B' ? H[state[t.id]] : null]));
}
export function demoVerdict({ state, anchor }, H, verdictOf) {
  return verdictOf({ hashes: demoHashes(state, H), ...(anchor ? { anchoredHash: H.A } : {}) });
}
const names = (ids) => (ids.length ? ids.map((id) => (THIRDS.find((t) => t.id === id) || { name: id }).name).join(' · ') : '—');

export function renderDemo({ state, anchor, verdict }, { h, onTile = () => {}, onAnchor = () => {} }) {
  const tiles = THIRDS.map((t) => {
    const s = state[t.id];
    // the accessible name comes from the content itself (name · state · a visually hidden "tap to change"), so what a screen reader says IS what the eye sees
    return h('button', { type: 'button', class: 'third-tile', 'data-third': t.id, 'data-state': s, onclick: () => onTile(t.id) },
      h('span', { class: 'te', 'aria-hidden': 'true', text: t.emoji }), h('span', { class: 'tn', text: t.name }), ' ', h('span', { class: 'ts', text: STATE_WORDS[s] }), h('span', { class: 'vh', text: ' — tap to change' }));
  });
  const w = WORDS[verdict.verdict] || { short: '', long: '' };
  return [
    h('div', { class: 'shelves3', role: 'group', 'aria-label': 'The three thirds — tap a shelf to change what its copy holds' }, tiles),
    h('label', { class: 'check anchor-row' }, h('input', { type: 'checkbox', 'data-anchor': '1', checked: anchor ? true : null, onchange: (e) => onAnchor(!!e.target.checked) }),
      h('span', {}, h('span', { class: 'ct', text: '⚓ The anchor knows bytes A' }), h('span', { class: 'cs', text: 'the hash on a public clock — a witness and a tiebreaker, never a vote' }))),
    h('div', { class: 'thirds-verdict', 'data-verdict': verdict.verdict, 'data-testid': 'thirds-verdict' },
      h('span', { class: 'vw', text: verdict.verdict }),
      h('span', { class: 'vs', text: w.short }),
      h('p', { class: 'vl', text: w.long }),
      h('p', { class: 'vwho' }, `agreeing: ${names(verdict.agreeing || [])} · minority: ${names(verdict.minority || [])} · missing: ${names(verdict.missing || [])} · decided by: ${verdict.by || 'nobody'}${verdict.reason ? ` · reason: ${verdict.reason}` : ''}`)),
  ];
}

// ── the vectors, replayed by the same function ────────────────────────────────────────────────────────────────────────────────────
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

export function replayVectors(vectors, verdictOf) {
  if (!vectors || typeof vectors !== 'object' || vectors.spec !== SPEC || !Array.isArray(vectors.cases) || !vectors.hashes || typeof vectors.hashes !== 'object') return { total: 0, pass: 0, rows: [], refused: `not an ${SPEC} vectors file` };
  const H = vectors.hashes;
  const real = (v) => (v === null || v === undefined ? v : H[v]);
  const rows = vectors.cases.map((c) => {
    let got = null;
    let ok = false;
    let error = null;
    try {
      const hashes = Object.fromEntries(Object.entries(c.hashes).map(([k, v]) => [k, real(v)]));
      const out = verdictOf({ hashes, ...(c.quorum ? { quorum: c.quorum } : {}), ...(c.anchoredHash !== undefined ? { anchoredHash: real(c.anchoredHash) } : {}) });
      const want = { ...c.expect, canonical: real(c.expect.canonical) };
      got = { verdict: out.verdict, canonical: out.canonical, by: out.by, agreeing: out.agreeing, minority: out.minority, missing: out.missing, ...(out.reason ? { reason: out.reason } : {}) };
      ok = same(got, want) && out.of === Object.keys(c.hashes).length && out.quorum === (c.quorum ?? 2);
    } catch (e) { error = String((e && e.code) || (e && e.name) || 'error'); }
    return { id: String(c.id), title: String(c.title || ''), ok, want: c.expect && c.expect.verdict, got: got ? got.verdict : error };
  });
  return { total: rows.length, pass: rows.filter((r) => r.ok).length, rows, refused: null };
}

export function renderReplay(r, { h }) {
  if (r.refused) return [h('p', { class: 'msg bad', 'data-testid': 'replay-sum', text: `The vectors could not be read (${r.refused}). Nothing ran.` })];
  const bad = r.total - r.pass;
  return [
    h('p', { class: `msg ${bad ? 'bad' : 'ok'} replay-sum`, 'data-testid': 'replay-sum', text: `${r.pass} of ${r.total} vectors agree with the spec${bad ? ` — ${bad} DISAGREE` : ''} · computed in this page by the kit’s own verdictOf, nothing sent` }),
    h('details', { class: 'evidence' }, h('summary', { text: 'Every case' }),
      h('ul', { class: 'conf-list', 'data-testid': 'replay-list' }, r.rows.map((row) => h('li', {}, h('span', { class: row.ok ? 'ok' : 'bad', text: row.ok ? '✓' : '✗' }), ' ', `${row.id} · ${row.title}`, row.ok ? '' : ` (wanted ${row.want}, got ${row.got})`)))),
  ];
}

/** the honest line under the section: every number READ from data/status.json (the last real test run, the reserve row), nothing typed */
export function testsLine(status, { h }) {
  const t = status && status.tests;
  const when = (iso) => (iso ? String(iso).replace('T', ' ').replace(/:\d\dZ$/, 'Z') : 'unknown time');
  const reserve = t && Array.isArray(t.rows) ? t.rows.find((r) => r.label === 'reserve' || String(r.label).startsWith('reserve ')) : null;
  const run = t
    ? `Built and tested offline — the last real run of the whole kit: ${t.pass} pass / ${t.fail} fail (${when(t.run_at)}, commit ${String(t.commit || '').slice(0, 7)})${reserve ? `; the reserve package alone ${reserve.pass ?? '?'} pass / ${reserve.fail} fail` : ''}.`
    : 'No test run is recorded in this build (run tools/build-status.mjs --run-tests).';
  return [
    h('p', { class: 'hint thirds-honest', 'data-testid': 'thirds-honest' }, run, ' No third-party copy has been written yet — the shelves on this page are synthetic. The code is in the kit: ',
      h('a', { href: REPO_URL, rel: 'noopener noreferrer', text: 'github.com/Open-Source-Orchestra/ohana-sanctuary' }), '.'),
  ];
}
