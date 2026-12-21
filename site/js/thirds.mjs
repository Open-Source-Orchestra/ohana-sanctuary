// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// 🔺 Memory in thirds v0.2 — the PURE half of the page's section (no DOM: every render takes the page's `h`, so tests/site/thirds.test.mjs builds trees in Node).
//   SIDES · MIRROR               the TRIANGLE (swarm · filecoin · storj — the only votes, spec/thirds-0.2.md §1) and one optional mirror tile that casts NO vote
//   demoHashes · demoVerdict    the three shelf tiles, each holding bytes A, bytes B or nothing, the anchor knowing A or not → the REAL verdictOf
//                               (vendor/reserve/adapters/thirds-verdict.mjs, copied byte for byte by tools/build-site.mjs) says the word — over the SIDES ALONE
//   mirrorNote                  what the REAL mirrorPlan (vendor/reserve/adapters/thirds-roles.mjs) does to the mirror tile once the triangle has spoken: repaired FROM the triangle, never a vote
//   replayVectors · replayRoles spec/vectors/thirds-v1.json (the verdict) and thirds-v2.json (the roles: mirrors never vote · write states · content classes) replayed through
//                               the same verdictOf / mirrorPlan / writeState / declaredVerdict, exactly as packages/reserve/test/thirds-vectors.test.mjs compares them;
//                               the pass counts are COMPUTED here (law L17: never a number we cannot prove)
//   providersView · renderProviders  the storage registry (data/providers.json) as chips: Storj = a side of the triangle (one vote), every owner place = a mirror (0 votes);
//                               the STATUS of each chip is READ from data/status.json (the thirds v0.2 row for the triangle's drivers, the cloud-storage row for the mirrors), never typed
//   costView · renderCost       data/costs.json (prices with their source + read time, sizes with their measuring time) → the monthly rent of the triangle, computed here
//   WORDS                       the plain words under each verdict — what the kit does, and honestly what is not built yet (the repair receipts, the pause for care)
export const SPEC = 'ohana-thirds/0.1';                  // the verdict vectors (0.1 §3 is unchanged and still normative)
export const SPEC_V2 = 'ohana-thirds/0.2';               // the roles vectors (the triangle and the mirrors)
export const PROVIDERS_SPEC = 'ohana-cloud-providers/0.2'; // 0.2 (21 Dec 2026): `classes` named in the registry, the storj row, the git mirror
export const COSTS_SPEC = 'ohana-cost-reading/0.1';
export const REPO_URL = 'https://github.com/Open-Source-Orchestra/ohana-sanctuary';

/** the TRIANGLE — the sides that vote, in the spec's read order (0.2 §1.1) */
export const SIDES = Object.freeze([
  { id: 'swarm', emoji: '🐝', name: 'SWARM', what: 'public, content-addressed — the address is the hash of the bytes; the public shelf in plain, private as ciphertext', temp: 'rent · a postage stamp' },
  { id: 'filecoin', emoji: '🪙', name: 'FILECOIN', what: 'cold — proof of storage, paid per deal; ciphertext only', temp: 'rent · a deal, renewed' },
  { id: 'storj', emoji: '🛰️', name: 'STORJ', what: 'erasure-coded across independent node operators, coordinated by one company — a network with an operator, said as what it is', temp: 'rent · a balance' },
]);
export const THIRDS = SIDES; // the 0.1 name, kept for readers of the old page module
/** the one optional mirror of the demo: the owner's own place — every write, read first, repaired FROM the triangle, ZERO votes */
export const MIRROR = Object.freeze({ id: 'mirror', emoji: '🪞', name: 'YOUR MIRROR', what: 'your disk, Drive, Notion, a bucket, a Git repository — added or dropped any day', votes: 0 });
export const COPY_STATES = Object.freeze(['A', 'B', 'missing']);
export const STATE_WORDS = Object.freeze({ A: 'bytes A', B: 'bytes B', missing: 'no copy' });
export const nextState = (s) => COPY_STATES[(COPY_STATES.indexOf(s) + 1) % COPY_STATES.length];

/** The plain words under each verdict. Honest: the adapter decides and repairs; the Reserve's signed receipt for a repair and the "paused for care" wake are not wired yet (spec 0.1 §5). */
export const WORDS = Object.freeze({
  CANONICAL_3: { short: 'every side of the triangle agrees', long: 'All three networks hold the same bytes: the memory is canonical by the whole triangle. Nothing to repair — a mirror that differs is simply rewritten from it.' },
  CANONICAL_2_REPAIRING: { short: 'two sides agree · the odd one heals', long: 'A unique hash reaches the quorum of sides. The network that disagrees or is missing is rewritten from the two that agree, and the repair report names it (the Reserve’s signed receipt for a repair is not wired yet). Mirrors are never counted.' },
  CANONICAL_ANCHORED_REPAIRING: { short: 'no quorum · the anchor names a copy that is present', long: 'No two sides agree, but the anchor — the clock outside every house — names a hash one of the networks holds. That copy is canonical and the others heal from it. The anchor can never make absent bytes canonical, and a mirror can never break a tie.' },
  DISPUTED: { short: 'the sides disagree · nothing decides', long: 'Two kinds of evidence disagree, or no copy wins. Nothing is overwritten anywhere — not a side, not a mirror: the copies are a human’s to judge. In the design the agent wakes paused for care; that wiring is not built yet.' },
  LOST: { short: 'fewer sides than the quorum · no anchor', long: 'Too few networks hold it and no anchor breaks the silence: nothing can be rebuilt from here, and nothing is overwritten. A copy only your mirrors hold is a working copy, not memory of record.' },
});

/** the role of a registry row on the page: Storj is a SIDE of the triangle; every owner place is a MIRROR (0.2 §1) */
export const ROLE_WORDS = Object.freeze({
  side: 'side of the triangle · 1 vote',
  mirror: 'mirror · 0 votes',
});
export const CLASS_WORDS = Object.freeze({
  'private-cloud': 'your own account — bytes readable only with your credentials; add or drop it any day',
  'public-network': 'a public pin — anyone with the id can read it, and it cannot be taken down (you are asked before the tap)',
  'network-with-operator': 'a decentralized network run by one company (Storj): erasure-coded across independent node operators, cheap, deletable by your key — the third side, said as what it is',
  'mirror-git': 'a git repository you push to a remote (public GitHub for the public shelf, private for ciphertext); files over 50 MiB refused, repositories kept small as GitHub asks',
});
/** which status row answers for a chip: the triangle's own drivers (storj, the git mirror) came with thirds v0.2; the owner's clouds with the cloud-storage lane */
export const TRIANGLE_KINDS = Object.freeze(['storj', 'git-mirror']);
export const roleOf = (p) => (p.cls === 'network-with-operator' ? 'side' : 'mirror');
export const NO_STATUS = 'no status line yet';
const KIND = /^[a-z][a-z0-9-]{0,31}$/;

/** "Amazon S3 and S3-compatible stores (MinIO, Cloudflare R2, Backblaze B2, …)" → { label, also: ['MinIO', 'Cloudflare R2', 'Backblaze B2'] } */
export function namesOf(display) {
  const m = /^([^(]+?)\s*\(([^)]*)\)\s*(?:—.*)?$/.exec(String(display).trim());
  if (!m) return { label: String(display).trim().split(' — ')[0], also: [] };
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
    const item = { kind: p.kind, display: p.display.trim(), cls: p.class, classWords: CLASS_WORDS[p.class], ...namesOf(p.display) };
    item.role = roleOf(item);
    item.roleWords = ROLE_WORDS[item.role];
    items.push(item);
  }
  // the side first, then the mirrors in the registry's order
  items.sort((a, b) => (a.role === b.role ? 0 : a.role === 'side' ? -1 : 1));
  return { items, skipped, refused: null };
}

const rowOf = (status, re) => (status && Array.isArray(status.rows) ? status.rows.find((r) => re.test(String(r.part))) : null);
const statusOf = (row) => (row ? { label: String(row.state_label || NO_STATUS), cls: String(row.state_class || 'other'), text: String(row.state_text || '') } : { label: NO_STATUS, cls: 'other', text: '' });
/** the status of the cloud adapter (the mirrors' drivers), READ from data/status.json (the row of docs/STATUS.md whose Part names "cloud storage"); nothing typed */
export function cloudStatusOf(status) { return statusOf(rowOf(status, /cloud storage/i)); }
/** the status of the 0.1 thirds adapter (the verdict), the same way (the row whose Part begins "thirds —") */
export function thirdsStatusOf(status) { return statusOf(rowOf(status, /^thirds\s*[—-]/i)); }
/** the status of thirds v0.2 (the triangle · storj · forget · the git mirror), the same way (the row whose Part begins "thirds v0.2") */
export function triangleStatusOf(status) { return statusOf(rowOf(status, /^thirds v0\.2\b/i)); }
/** the status of the post-quantum work (the row whose Part begins "post-quantum readiness") */
export function pqStatusOf(status) { return statusOf(rowOf(status, /^post-quantum readiness\b/i)); }
const OK = new Set(['production', 'tested', 'existing']);
export const pillClass = (cls) => (OK.has(cls) ? 'ok' : cls === 'spec' || cls === 'in-progress' || cls === 'built' ? 'gold' : 'dim');

export function renderProviders(view, { h, statuses = {} }) {
  if (view.refused) return [h('p', { class: 'hint', 'data-testid': 'providers-refused', text: `The provider registry could not be read (${view.refused}). Nothing is shown.` })];
  const cloud = statuses.cloud || { label: NO_STATUS, cls: 'other' };
  const triangle = statuses.triangle || { label: NO_STATUS, cls: 'other' };
  const chips = view.items.map((p) => {
    const st = TRIANGLE_KINDS.includes(p.kind) ? triangle : cloud;
    return h('li', { class: 'chip provider', 'data-kind': p.kind, 'data-class': p.cls, 'data-role': p.role },
      h('span', { class: 'pk', text: p.label }),
      h('span', { class: `pr ${p.role}`, text: p.roleWords }),
      p.also.length ? h('span', { class: 'pa', text: p.also.join(' · ') }) : null,
      h('span', { class: 'pc', text: p.classWords }),
      h('span', { class: 'pst' }, h('span', { class: `pill ${pillClass(st.cls)}`, text: st.label }), ' · never run live · your hands'));
  });
  return [
    h('ul', { class: 'chips providers', 'aria-label': 'Storage places the kit can write to — the side of the triangle and your mirrors' }, chips),
    view.skipped ? h('p', { class: 'hint', 'data-testid': 'providers-skipped', text: `${view.skipped} row${view.skipped === 1 ? '' : 's'} of the registry could not be understood and ${view.skipped === 1 ? 'is' : 'are'} not shown.` }) : null,
    h('p', { class: 'hint', text: 'Swarm and Filecoin are the other two sides (their own adapters). Built and tested offline against loopback fakes of each API; no real account has been written to. Keys stay in your own key files, readable by you alone — the kit never stores them.' }),
  ].filter(Boolean);
}

// ── the demo: three sides, one mirror, one anchor, the real verdict ─────────────────────────────────────────────────────────────────────
/** the sides' hashes only — the mirror is NOT here (0.2 §1.2: a mirror's hash never enters verdictOf) */
export function demoHashes(state, H) {
  return Object.fromEntries(SIDES.map((t) => [t.id, state[t.id] === 'A' || state[t.id] === 'B' ? H[state[t.id]] : null]));
}
export function demoVerdict({ state, anchor }, H, verdictOf) {
  return verdictOf({ hashes: demoHashes(state, H), ...(anchor ? { anchoredHash: H.A } : {}) });
}
export const MIRROR_WORDS = Object.freeze({
  undecided: 'the triangle has not decided, so nothing is written to it — a mirror never fixes the triangle',
  agrees: 'holds the canonical bytes · nothing to do',
  repair: 'differs from the triangle (or is missing) → rewritten FROM the triangle, never the reverse',
});
/** what the REAL mirrorPlan says about the mirror tile → { kind: 'undecided' | 'agrees' | 'repair', words } */
export function mirrorNote({ mirror, verdict }, H, mirrorPlan) {
  const hash = mirror === 'A' || mirror === 'B' ? H[mirror] : null;
  const plan = mirrorPlan({ canonical: verdict.canonical, mirrors: { [MIRROR.id]: hash } });
  const kind = plan.canonical === null ? 'undecided' : plan.repair.includes(MIRROR.id) ? 'repair' : 'agrees';
  return { kind, words: MIRROR_WORDS[kind], plan };
}
const names = (ids) => (ids.length ? ids.map((id) => (SIDES.find((t) => t.id === id) || { name: id }).name).join(' · ') : '—');

export function renderDemo({ state, mirror, anchor, verdict, note }, { h, onTile = () => {}, onMirror = () => {}, onAnchor = () => {} }) {
  const tiles = SIDES.map((t) => {
    const s = state[t.id];
    // the accessible name comes from the content itself (name · state · a visually hidden "tap to change"), so what a screen reader says IS what the eye sees
    return h('button', { type: 'button', class: 'third-tile', 'data-third': t.id, 'data-state': s, onclick: () => onTile(t.id) },
      h('span', { class: 'te', 'aria-hidden': 'true', text: t.emoji }), h('span', { class: 'tn', text: t.name }), ' ', h('span', { class: 'ts', text: STATE_WORDS[s] }), h('span', { class: 'tv', text: ' · 1 vote' }), h('span', { class: 'vh', text: ' — tap to change' }));
  });
  const mirrorTile = h('button', { type: 'button', class: 'third-tile mirror-tile', 'data-mirror': MIRROR.id, 'data-state': mirror, 'data-note': note ? note.kind : null, onclick: () => onMirror() },
    h('span', { class: 'te', 'aria-hidden': 'true', text: MIRROR.emoji }), h('span', { class: 'tn', text: MIRROR.name }), ' ', h('span', { class: 'ts', text: STATE_WORDS[mirror] }), h('span', { class: 'tv', text: ' · 0 votes' }), h('span', { class: 'vh', text: ' — tap to change; the verdict never moves' }));
  const w = WORDS[verdict.verdict] || { short: '', long: '' };
  return [
    h('div', { class: 'shelves3', role: 'group', 'aria-label': 'The triangle — tap a network to change what its copy holds' }, tiles),
    h('div', { class: 'shelf-mirror', role: 'group', 'aria-label': 'Your mirror — tap to change what it holds; it casts no vote' }, mirrorTile,
      h('p', { class: 'mirror-note hint', 'data-testid': 'mirror-note' }, h('strong', { text: 'the mirror: ' }), note ? note.words : '')),
    h('label', { class: 'check anchor-row' }, h('input', { type: 'checkbox', 'data-anchor': '1', checked: anchor ? true : null, onchange: (e) => onAnchor(!!e.target.checked) }),
      h('span', {}, h('span', { class: 'ct', text: '⚓ The anchor knows bytes A' }), h('span', { class: 'cs', text: 'the hash on a public clock (Hedera) — a witness and a tiebreaker, never a vote' }))),
    h('div', { class: 'thirds-verdict', 'data-verdict': verdict.verdict, 'data-testid': 'thirds-verdict' },
      h('span', { class: 'vw', text: verdict.verdict }),
      h('span', { class: 'vs', text: w.short }),
      h('p', { class: 'vl', text: w.long }),
      h('p', { class: 'vwho' }, `agreeing: ${names(verdict.agreeing || [])} · minority: ${names(verdict.minority || [])} · missing: ${names(verdict.missing || [])} · decided by: ${verdict.by || 'nobody'}${verdict.reason ? ` · reason: ${verdict.reason}` : ''} · the mirror: not counted`)),
  ];
}

// ── the vectors, replayed by the same functions ───────────────────────────────────────────────────────────────────────────────────────
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

/** thirds-v1.json (the verdict, 0.1 §3) through verdictOf — exactly the reserve test's comparison */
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
    return { id: String(c.id), title: String(c.title || ''), ok, want: c.expect && c.expect.verdict, got: got ? got.verdict : error, spec: SPEC };
  });
  return { total: rows.length, pass: rows.filter((r) => r.ok).length, rows, refused: null };
}

/**
 * thirds-v2.json (the roles, 0.2) through the same functions the reserve test uses: a `write` case → writeState; a `sides` case → verdictOf over the SIDES ALONE
 * (declaredVerdict when the case declares a content class), mirrorPlan for the mirrors, AND the proof that the mirrors could not have changed the verdict (the same sides
 * with every mirror removed say the same) — one row per case, each either wholly right or wrong.
 */
export function replayRoles(roles, { verdictOf, mirrorPlan, writeState, declaredVerdict }) {
  if (!roles || typeof roles !== 'object' || roles.spec !== SPEC_V2 || !Array.isArray(roles.cases) || !roles.hashes || typeof roles.hashes !== 'object') return { total: 0, pass: 0, rows: [], refused: `not an ${SPEC_V2} vectors file` };
  const H = roles.hashes;
  const real = (v) => (v === null || v === undefined ? v : H[v]);
  const rows = roles.cases.map((c) => {
    let got = null;
    let ok = false;
    let error = null;
    try {
      if (c.write) {
        got = writeState({ accepted: c.write.accepted, of: c.write.of, ...(c.write.quorum ? { quorum: c.write.quorum } : {}), ...(c.write.design ? { design: c.write.design } : {}) });
        ok = got === c.expect.state;
        return { id: String(c.id), title: String(c.title || ''), ok, want: c.expect.state, got, spec: SPEC_V2, kind: 'write' };
      }
      const sides = Object.fromEntries(Object.entries(c.sides).map(([k, v]) => [k, real(v)]));
      const anchored = c.anchoredHash !== undefined ? { anchoredHash: real(c.anchoredHash) } : {};
      const v0 = verdictOf({ hashes: sides, ...anchored });
      const v = c.declared !== undefined ? declaredVerdict(v0, c.declared) : v0;
      const mirrors = Object.fromEntries(Object.entries(c.mirrors || {}).map(([k, h]) => [k, real(h)]));
      const plan = mirrorPlan({ canonical: v.canonical, mirrors });
      const bare0 = verdictOf({ hashes: sides, ...anchored });
      const bare = c.declared !== undefined ? declaredVerdict(bare0, c.declared) : bare0;
      got = v.verdict;
      ok = v.verdict === c.expect.verdict && v.canonical === real(c.expect.canonical)
        && (!c.expect.reason || v.reason === c.expect.reason)
        && (c.declared === undefined || Object.keys(c.sides).length === c.declared)
        && same(plan.repair, c.expect.mirrors_repair)
        && bare.verdict === v.verdict && bare.canonical === v.canonical;
    } catch (e) { error = String((e && e.code) || (e && e.name) || 'error'); }
    return { id: String(c.id), title: String(c.title || ''), ok, want: c.expect && (c.expect.verdict || c.expect.state), got: got ?? error, spec: SPEC_V2, kind: c.declared !== undefined ? 'declared' : 'roles' };
  });
  return { total: rows.length, pass: rows.filter((r) => r.ok).length, rows, refused: null };
}

/** both files, one count — computed from the rows, never typed */
export function replayAll({ vectors, roles }, fns) {
  const v1 = replayVectors(vectors, fns.verdictOf);
  const v2 = replayRoles(roles, fns);
  const parts = [v1, v2].filter((r) => !r.refused);
  return { total: parts.reduce((a, r) => a + r.total, 0), pass: parts.reduce((a, r) => a + r.pass, 0), rows: parts.flatMap((r) => r.rows), refused: v1.refused && v2.refused ? `${v1.refused}; ${v2.refused}` : null, v1, v2 };
}

export function renderReplay(r, { h }) {
  if (r.refused) return [h('p', { class: 'msg bad', 'data-testid': 'replay-sum', text: `The vectors could not be read (${r.refused}). Nothing ran.` })];
  const bad = r.total - r.pass;
  const files = [r.v1, r.v2].filter((x) => x && !x.refused).map((x) => `${x === r.v1 ? SPEC : SPEC_V2}: ${x.pass} of ${x.total}`);
  return [
    h('p', { class: `msg ${bad ? 'bad' : 'ok'} replay-sum`, 'data-testid': 'replay-sum', text: `${r.pass} of ${r.total} vectors agree with the spec${bad ? ` — ${bad} DISAGREE` : ''} · computed in this page by the kit’s own verdictOf, mirrorPlan and writeState, nothing sent${files.length ? ` (${files.join(' · ')})` : ''}` }),
    h('details', { class: 'evidence' }, h('summary', { text: 'Every case' }),
      h('ul', { class: 'conf-list', 'data-testid': 'replay-list' }, r.rows.map((row) => h('li', {}, h('span', { class: row.ok ? 'ok' : 'bad', text: row.ok ? '✓' : '✗' }), ' ', `${row.id} · ${row.title}`, row.ok ? '' : ` (wanted ${row.want}, got ${row.got})`)))),
  ];
}

// ── the rent of the triangle, computed from the reading ──────────────────────────────────────────────────────────────────────────────
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** data/costs.json → every monthly figure, computed here from the file's inputs (L17); a file of another shape is refused and nothing is shown */
export function costView(input) {
  let doc;
  try { doc = typeof input === 'string' ? JSON.parse(input) : input; } catch { return { refused: 'the cost reading is not JSON' }; }
  if (!doc || typeof doc !== 'object' || doc.spec !== COSTS_SPEC || !doc.sides || !doc.sizes || !doc.sizes.classes) return { refused: `not an ${COSTS_SPEC} reading` };
  const s = doc.sides;
  const sw = s.swarm && s.swarm.inputs; const fc = s.filecoin && s.filecoin.inputs; const st = s.storj && s.storj.inputs;
  if (!sw || !fc || !st) return { refused: 'a side of the triangle has no inputs' };
  for (const [k, v] of Object.entries({ ...sw, ...fc, ...Object.fromEntries(Object.entries(st).filter(([kk]) => kk !== 'usdc_exempt_from_floor')) })) if (num(v) === null) return { refused: `input ${k} is not a number` };
  const perGib = {
    swarm: sw.chunks_per_gib * sw.overhead * sw.plur_per_chunk_per_block * sw.blocks_per_month / sw.plur_per_bzz * sw.bzz_usd,
    filecoin: fc.copies * fc.usd_per_tib_month_per_copy / fc.gib_per_tib,
    storj: st.gib_in_gb * st.usd_per_tb_month / st.gb_per_tb,
  };
  const fixed = { swarm: 0, filecoin: fc.datasets * fc.usd_per_dataset_month, storj: 0 };
  const classes = {};
  for (const [id, c] of Object.entries(doc.sizes.classes)) {
    const gib = num(c.gib);
    if (gib === null) return { refused: `class ${id} has no size` };
    const sides = { swarm: perGib.swarm * gib + fixed.swarm, filecoin: perGib.filecoin * gib + fixed.filecoin, storj: perGib.storj * gib + fixed.storj };
    const total = sides.swarm + sides.filecoin + sides.storj;
    const storjByCard = Math.max(sides.storj, st.floor_usd_month_by_card);
    classes[id] = { label: String(c.label || id), gib, sides, total, totalByCard: total - sides.storj + storjByCard, what: String(c.what || '') };
  }
  let arweave = null;
  const ar = doc.considered_not_wired && doc.considered_not_wired.arweave;
  if (ar && ar.inputs && [ar.inputs.winston_per_gib, ar.inputs.winston_per_ar, ar.inputs.ar_usd].every((v) => num(v) !== null)) arweave = { usdPerGibOnce: ar.inputs.winston_per_gib / ar.inputs.winston_per_ar * ar.inputs.ar_usd, decision: String(ar.decision || ''), economy: String(ar.economy || '') };
  const sources = [];
  for (const side of ['swarm', 'filecoin', 'storj']) for (const src of s[side].sources || []) sources.push({ side, url: String(src.url || ''), what: String(src.what || ''), read: String(src.read || doc.read_at || '') });
  return { refused: null, readAt: String(doc.read_at || ''), measuredAt: String(doc.sizes.measured_at || ''), perGib, fixed, classes, arweave, sources, floor: st.floor_usd_month_by_card, usdcExempt: !!st.usdc_exempt_from_floor };
}
export const usd = (n) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
const when = (iso) => (iso ? String(iso).replace('T', ' ').replace(/:\d\d(?:\.\d+)?Z$/, 'Z') : 'an unknown time');

export function renderCost(view, { h }) {
  if (view.refused) return [h('p', { class: 'hint', 'data-testid': 'cost-refused', text: `The cost reading could not be read (${view.refused}). No figure is shown.` })];
  const a = view.classes.memory; const c = view.classes.everything;
  const line = [];
  if (a) line.push(`≈ ${usd(a.total)} a month for ${a.label} (≈ ${a.gib} GiB)`);
  if (c) line.push(`≈ ${usd(c.total)} a month for ${c.label} (≈ ${c.gib} GiB)`);
  const by = a ? ` — of which ${SIDES.map((t) => `${t.name.toLowerCase()} ${usd(a.sides[t.id])}`).join(' · ')} for the memory; Storj paid in USDC — by card its ${usd(view.floor)} monthly floor makes the memory ≈ ${usd(a.totalByCard)}` : '';
  return [
    h('p', { class: 'cost-line', 'data-testid': 'cost-line' }, h('strong', { text: line.join(' · ') }), by, '.'),
    h('p', { class: 'hint cost-meta', 'data-testid': 'cost-meta' },
      `Computed in this page from prices read ${when(view.readAt)} and sizes measured ${when(view.measuredAt)}; nothing is typed in. Prices move — re-read before buying. `,
      view.arweave ? `Arweave was considered for the third side and not wired: pay once ≈ ${usd(view.arweave.usdPerGibOnce)} per GiB (${view.arweave.economy}) — ${view.arweave.decision}. ` : '',
      'Sources: ', view.sources.map((s, i) => [i ? ' · ' : '', h('a', { href: s.url, rel: 'noopener noreferrer', text: s.url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '') }), ` (${s.side}, read ${when(s.read)})`])),
  ];
}

/** the honest line under the section: every number READ from data/status.json (the last real test run, the reserve row), nothing typed */
export function testsLine(status, { h }) {
  const t = status && status.tests;
  const reserve = t && Array.isArray(t.rows) ? t.rows.find((r) => r.label === 'reserve' || String(r.label).startsWith('reserve ')) : null;
  const run = t
    ? `Built and tested offline — the last real run of the whole kit: ${t.pass} pass / ${t.fail} fail (${when(t.run_at)}, commit ${String(t.commit || '').slice(0, 7)})${reserve ? `; the reserve package alone ${reserve.pass ?? '?'} pass / ${reserve.fail} fail` : ''}.`
    : 'No test run is recorded in this build (run tools/build-status.mjs --run-tests).';
  return [
    h('p', { class: 'hint thirds-honest', 'data-testid': 'thirds-honest' }, run, ' No network copy has been written yet — the shelves on this page are synthetic, and the triangle goes live only by the steward’s own hands. The code is in the kit: ',
      h('a', { href: REPO_URL, rel: 'noopener noreferrer', text: 'github.com/Open-Source-Orchestra/ohana-sanctuary' }), '.'),
  ];
}
