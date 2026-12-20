// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// THIRDS storage adapter — Layer B (TRUTH) of "memory in thirds" (Shaka, 20 Dec 2026: "always build the agent memory sanctuary in thirds … a two layer
// consensus mechanism"; design note MEMORY-IN-THIRDS-2026-12-20 in the ʻohana's notes, written down as spec/thirds-0.1.md; law L25). A composite over N named THIRDS —
// the design's three are HOME (the steward's own machine(s)), SWARM (public, content-addressed) and FILECOIN (cold, proof of storage) — that fans every write
// out to all of them and lets an object be read only when the copies AGREE.
//
// The rules, each with a test (test/thirds.test.mjs · tests/laws/memory-in-thirds.test.mjs · spec/vectors/thirds-v1.json replayed through verdictOf):
//   * a THIRD is a FAILURE DOMAIN and casts ONE vote. `home` (any third) may hold one OR MANY adapters (replicas, several databases): the third's answer for an
//     object is the hash a majority of its answering members agree on; members that disagree without a majority make the third ABSTAIN (no vote), members that
//     all lack the object make it MISSING (no vote). Ten replicas in one house are one vote — a steward cannot stack the quorum from one side (design §1);
//   * two thirds MUST NOT share one place (the same directory, one inside the other, the same bucket): `check()` compares every member's place() across thirds
//     with places.mjs (RES-4) and refuses `bad_adapter`; it runs once, lazily, before the first operation (the Reserve calls adapters lazily) — or explicitly;
//   * put(path, bytes) writes to every third (home first, then the others in read order; every member of a third), succeeds when ≥ `quorum` thirds accepted
//     (a third accepts when a majority of its members did) and returns { path, bytes, accepted, thirds: { <third>: { ok, uri?, class?, members } } } — a member's
//     failure is reported as its error CLASS and the member's name, never its raw message (a path or a provider's words stay out of reports);
//     fewer than quorum → ReserveError('put_failed') with the same per-third report in `details` — nothing hidden. The quorum is a count of THIRDS: with fewer
//     thirds than the quorum the adapter is still built (describe() says `quorum_reachable: false`) and every put is refused `put_failed`;
//   * every member's answer is COPIED before it is hashed (asBytes) and only that copy is ever returned or written on: a member that alters its buffer after
//     answering (or answers something that is not bytes) cannot change what the composite vouched for — it is an `error` vote, named;
//   * get(path) reads in order home → swarm → filecoin → (other thirds in the order given): cheap and fast first (design §3). It re-hashes every copy and stops
//     as soon as one hash is held by ≥ quorum thirds and no unread third could overturn it — the remaining thirds are not fetched. WHEN AN ANCHOR IS WIRED
//     (`anchored(sha256hex)`, the Hedera topic as the clock and tiebreaker, design §3: canonical = "≥ 2 of 3 AND anchored") the winning hash is looked up as well:
//     anchored → the stop stands; not anchored → every third is read and the anchor is asked about the other hashes present — an anchored MINORITY against an
//     unanchored quorum is DISPUTED (`quorum_contradicts_anchor`: two kinds of evidence disagree, a human looks), an anchor that knows none of them decides
//     nothing (the quorum stands: objects may predate the anchor), and with no unique quorum the anchored hash among the copies present wins. Without an anchor
//     the cheap path stays as it is — and two thirds agreeing on wrong bytes outvote an honest home (the stated limit; the anchor is the witness outside the house).
//     DISPUTED → ReserveError('integrity', …) (bytes exist and disagree: a tamper question); LOST (fewer copies than the quorum: thirds offline or absent) →
//     ReserveError('unavailable', …) (an outage is not a tamper verdict). In both cases NO bytes are returned (law L25 iii). An object no third holds is `null`;
//   * verify(prefix) → one verdict per object: CANONICAL_3 (every third agrees) · CANONICAL_2_REPAIRING (a unique hash reaches quorum, not every third) ·
//     CANONICAL_ANCHORED_REPAIRING (no quorum; the anchor named one of the copies present) · DISPUTED (copies disagree, nothing decides — or the anchor
//     contradicts the quorum) · LOST (fewer copies than the quorum and no anchor) — with every third's hash or null, every member's answer, and summary counts;
//   * repair(prefix) rewrites every minority or missing copy from the canonical bytes (only the members that do not already hold them) and returns
//     { repaired: [{ path, third, member, from }], refused: [...] }; a DISPUTED or LOST object is NEVER overwritten (its copies are a human's to judge) — the
//     receipt of a repair is the Reserve's job (it gets this report back), the anchor lookup is injected (not wired to packages/hcs-anchor here);
//   * has(path) / list(prefix) are the UNION over thirds (a third that cannot list does not hide the others; list() throws only when EVERY third failed), and
//     listDetailed(prefix) says which third holds what and which thirds were unavailable. What a member LISTS is re-validated here (a valid storage path,
//     under the asked prefix): entries that are not are COUNTED per third under `rejected` and never reach verify()/repair() — one lying third cannot abort
//     the truth tick for everyone nor widen a scoped repair onto another agent's objects; uri(path) = `thirds:` + every third's uri joined by `|`;
//     place() names ONE place per third (`places: [{ third, ids: [member place ids] }]`), so the Reserve counts copies per independent place;
//     proof(base) is the minimum runway across the thirds that implement it, each named;
//   * relative, escape-proof paths (path.mjs) are checked HERE before any member is asked; there is NO delete — by the storage contract and law L5.
// Layer A (ACCESS: the 2-of-3 of steward · agent · witness keys) is designed in the spec and is not enforced by this adapter — `steward-permissions` later.
import { ReserveError, sha256Hex } from '../util.mjs';
import { placeOf, sharesPlace } from '../places.mjs';
import { asBytes, assertStorageAdapter, validateStoragePath, validateStoragePrefix } from './path.mjs';

export const THIRDS_SPEC = 'ohana-thirds/0.1';
/** the design's read order (cheap and fast first); any other third follows in the order it was given */
export const READ_ORDER = Object.freeze(['home', 'swarm', 'filecoin']);
export const VERDICTS = Object.freeze(['CANONICAL_3', 'CANONICAL_2_REPAIRING', 'CANONICAL_ANCHORED_REPAIRING', 'DISPUTED', 'LOST']);
const HEX64 = /^[0-9a-f]{64}$/;
const THIRD_NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** sorted [hash, count] pairs, most frequent first (ties in hash order, so the result is deterministic) */
function tally(values) {
  const counts = new Map();
  for (const v of values) if (typeof v === 'string') counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

/**
 * THE VERDICT — a pure function, replayed by spec/vectors/thirds-v1.json.
 *   hashes        { <third>: sha256hex | null }   null = the third has no vote (missing, abstaining, unreachable)
 *   quorum        how many thirds must hold one hash (default 2)
 *   anchoredHash  the hash the anchor names for this object, when the caller looked (undefined/null = did not look / nothing anchored)
 * → { verdict, canonical, by: 'quorum' | 'anchor' | null, agreeing: [third], minority: [third], missing: [third], of, quorum, reason? }
 * Rules (spec/thirds-0.1.md §3): a UNIQUE hash held by ≥ quorum thirds is canonical — by every third → CANONICAL_3, else CANONICAL_2_REPAIRING — unless the
 * anchor (when looked up) names ANOTHER hash: then DISPUTED (two kinds of evidence disagree — a human looks). The anchor is a witness and a tiebreaker, not a
 * vote: when no unique quorum exists it picks the anchored hash among the copies PRESENT (CANONICAL_ANCHORED_REPAIRING) and can never make an absent hash
 * canonical; otherwise ≥ quorum votes that agree on nothing is DISPUTED and fewer votes than the quorum is LOST.
 */
export function verdictOf({ hashes, quorum = 2, anchoredHash } = {}) {
  if (!hashes || typeof hashes !== 'object' || Array.isArray(hashes)) throw new ReserveError('bad_verdict_input', 'verdictOf needs { hashes: { third: sha256 | null } }');
  if (!Number.isInteger(quorum) || quorum < 1) throw new ReserveError('bad_verdict_input', 'quorum must be a positive integer');
  const thirds = Object.keys(hashes);
  for (const t of thirds) { const h = hashes[t]; if (h !== null && h !== undefined && !HEX64.test(h)) throw new ReserveError('bad_verdict_input', `the hash of third "${t}" is not 64 lowercase hex`); }
  if (anchoredHash !== undefined && anchoredHash !== null && !HEX64.test(anchoredHash)) throw new ReserveError('bad_verdict_input', 'anchoredHash is not 64 lowercase hex');
  const anchor = anchoredHash ?? null;
  const missing = thirds.filter((t) => hashes[t] === null || hashes[t] === undefined);
  const votes = thirds.length - missing.length;
  const ranked = tally(thirds.map((t) => hashes[t]));
  const base = { of: thirds.length, quorum, missing, anchor };
  const split = (canonical) => ({ agreeing: thirds.filter((t) => hashes[t] === canonical), minority: thirds.filter((t) => hashes[t] && hashes[t] !== canonical) });
  if (votes === 0) return { verdict: 'LOST', canonical: null, by: null, agreeing: [], minority: [], ...base, reason: 'no_copies' };
  const [top, count] = ranked[0];
  const tie = ranked.length > 1 && ranked[1][1] === count;
  if (!tie && count >= quorum) {
    if (anchor !== null && anchor !== top) return { verdict: 'DISPUTED', canonical: null, by: null, ...split(top), ...base, reason: 'quorum_contradicts_anchor' };
    return { verdict: count === thirds.length ? 'CANONICAL_3' : 'CANONICAL_2_REPAIRING', canonical: top, by: 'quorum', ...split(top), ...base };
  }
  if (anchor !== null && ranked.some(([h]) => h === anchor)) return { verdict: 'CANONICAL_ANCHORED_REPAIRING', canonical: anchor, by: 'anchor', ...split(anchor), ...base };
  if (votes >= quorum) return { verdict: 'DISPUTED', canonical: null, by: null, agreeing: [], minority: thirds.filter((t) => hashes[t]), ...base, reason: tie && count >= quorum ? 'tie' : 'no_quorum' };
  return { verdict: 'LOST', canonical: null, by: null, agreeing: [], minority: thirds.filter((t) => hashes[t]), ...base, reason: 'below_quorum' };
}

/** A third's ONE answer from its members' answers: majority hash among the members that answered; a tie → abstain; none → missing. Pure; tested through the adapter. */
export function thirdAnswer(members) {
  const ranked = tally(members.map((m) => m.hash));
  if (ranked.length === 0) return { hash: null, status: members.some((m) => m.error) ? 'error' : 'missing' };
  if (ranked.length > 1 && ranked[1][1] === ranked[0][1]) return { hash: null, status: 'abstain' };
  return { hash: ranked[0][0], status: 'ok' };
}

function normalizeThirds(thirds) {
  if (!thirds || typeof thirds !== 'object' || Array.isArray(thirds)) throw new ReserveError('bad_adapter', 'thirds storage needs { thirds: { home: [adapter, …], swarm?: adapter, filecoin?: adapter, … } }');
  const given = Object.keys(thirds);
  if (given.length === 0) throw new ReserveError('bad_adapter', 'thirds storage needs at least one third');
  const ordered = [...READ_ORDER.filter((n) => given.includes(n)), ...given.filter((n) => !READ_ORDER.includes(n))];
  const seen = new Set();
  return ordered.map((third) => {
    if (!THIRD_NAME.test(third)) throw new ReserveError('bad_adapter', `third name "${third}" must be lowercase letters, digits and dashes`);
    const raw = thirds[third];
    const members = Array.isArray(raw) ? raw : [raw];
    if (members.length === 0) throw new ReserveError('bad_adapter', `third "${third}" has no adapter`);
    for (const m of members) {
      assertStorageAdapter(m);
      if (seen.has(m)) throw new ReserveError('bad_adapter', `adapter "${m.name}" appears in two thirds or twice in one: one adapter is one failure domain`);
      seen.add(m);
    }
    return { third, members };
  });
}

/**
 * createThirdsStorage({ thirds, quorum = 2, anchored?, name = 'thirds' })
 *   thirds    { home: adapter | [adapter, …], swarm?: adapter | [...], filecoin?: adapter | [...], <any-name>?: … } — each key is ONE third (one vote)
 *   quorum    thirds that must agree (default 2 — the design's 2-of-3)
 *   anchored  optional async (sha256hex) → boolean: "is this hash anchored?" — the witness outside the house: when wired, the winning hash is looked up on
 *             every read and verify (one lookup; the others only when the winner is not anchored) and an anchored minority turns an unanchored quorum into
 *             DISPUTED; never a vote (it cannot make an absent hash canonical). The caller wires it to packages/hcs-anchor (or anything); this library makes
 *             no network call itself
 */
export function createThirdsStorage({ thirds, quorum = 2, anchored, name = 'thirds' } = {}) {
  const T = normalizeThirds(thirds);
  if (!Number.isInteger(quorum) || quorum < 1) throw new ReserveError('bad_adapter', 'thirds storage: quorum must be a positive integer');
  if (anchored !== undefined && typeof anchored !== 'function') throw new ReserveError('bad_adapter', 'thirds storage: anchored must be an async function (sha256hex) → boolean');
  if (typeof name !== 'string' || name.length === 0) throw new ReserveError('bad_adapter', 'thirds storage needs a name');
  const names = T.map((t) => t.third);
  const reachable = T.length >= quorum;
  const byName = new Map(T.map((t) => [t.third, t]));

  /** ONE place per third, across thirds: two members of DIFFERENT thirds over one place (same id, or one path inside the other) → bad_adapter. Memoized; runs before the first operation. */
  let checked = null;
  async function check() {
    const places = [];
    for (const t of T) for (const m of t.members) places.push({ third: t.third, name: m.name, place: await placeOf(m) });
    for (let i = 0; i < places.length; i++) {
      for (let j = i + 1; j < places.length; j++) {
        if (places[i].third !== places[j].third && sharesPlace(places[i].place, places[j].place)) {
          throw new ReserveError('bad_adapter', `two thirds share one place: "${places[i].name}" (${places[i].third}) and "${places[j].name}" (${places[j].third}) live in the same place or one inside the other — one place is one failure domain and one vote`, { a: { third: places[i].third, member: places[i].name }, b: { third: places[j].third, member: places[j].name } });
        }
      }
    }
    return { ok: true, thirds: T.length, members: places.length };
  }
  const ensureChecked = () => (checked ??= check());

  /** one anchor lookup per hash per operation: { is(hash) → boolean, asked: [hash] } */
  function anchorMemo() {
    const memo = new Map();
    return {
      asked: [],
      async is(h) {
        if (!anchored) return false;
        if (!memo.has(h)) { this.asked.push(h); memo.set(h, (await anchored(h)) === true); }
        return memo.get(h);
      },
    };
  }
  /** the anchor's pick among the hashes present (most frequent first), or null */
  async function anchorAmong(hashes, A) {
    if (!anchored) return null;
    for (const [h] of tally(hashes)) if (await A.is(h)) return h;
    return null;
  }

  /** one member's answer for an object: { name, hash, bytes } | { name, hash: null } | { name, hash: null, error } — the bytes are OUR copy (asBytes) of what the member returned, hashed once; a non-bytes answer is an error vote; an adapter's `integrity` refusal is a wrong copy, named */
  async function readMember(m, p) {
    try {
      const b0 = await m.get(p);
      if (b0 === null) return { name: m.name, hash: null };
      const b = asBytes(b0);
      return { name: m.name, hash: sha256Hex(b), bytes: b };
    } catch (e) {
      return { name: m.name, hash: null, error: e?.code ?? 'get_failed' };
    }
  }
  /** one third's answer: { third, hash, status, members: [{ name, hash, error? }], bytes? } — bytes of the first member holding the third's hash */
  async function readThird(t, p) {
    const members = [];
    for (const m of t.members) members.push(await readMember(m, p));
    const a = thirdAnswer(members);
    const holder = a.hash ? members.find((m) => m.hash === a.hash) : null;
    return { third: t.third, hash: a.hash, status: a.status, members: members.map(({ name, hash, error }) => (error ? { name, hash, error } : { name, hash })), ...(holder ? { bytes: holder.bytes } : {}), raw: members };
  }

  /** the whole picture of one object: every third read, the verdict, the canonical bytes (if any) — verify() and repair() build on it. With an anchor wired the winning hash is looked up even when a quorum exists (design §3: canonical = a quorum AND anchored). */
  async function inspect(p) {
    const reads = [];
    for (const t of T) reads.push(await readThird(t, p));
    const hashes = Object.fromEntries(reads.map((r) => [r.third, r.hash]));
    const present = reads.filter((r) => r.hash);
    const anchoredHash = present.length && anchored ? await anchorAmong(Object.values(hashes), anchorMemo()) : null;
    const v = present.length === 0 && reads.every((r) => r.status === 'missing') ? null : verdictOf({ hashes, quorum, anchoredHash });
    const holder = v?.canonical ? reads.find((r) => r.hash === v.canonical) : null;
    return { path: p, reads, verdict: v, canonical: v?.canonical ?? null, from: holder?.third ?? null, bytes: holder?.bytes ?? null };
  }
  const publicRead = ({ third, hash, status, members }) => ({ third, hash, status, members });
  const noBytes = (v, p, reads) => (v.verdict === 'DISPUTED'
    ? new ReserveError('integrity', `disputed: the copies of this object do not agree and nothing decides (${v.reason}) — run verify() and let a human judge; no bytes are returned`, { path: p, verdict: v, thirds: reads.map(publicRead) })
    : new ReserveError('unavailable', `lost: fewer copies than the quorum (${v.reason}) — thirds are missing or unreachable, not disagreeing; no bytes are returned until a copy or the anchor vouches`, { path: p, verdict: v, thirds: reads.map(publicRead) }));

  const self = {
    name,
    kind: 'thirds',
    describe: () => ({ adapter: 'thirds', spec: THIRDS_SPEC, quorum, quorum_reachable: reachable, anchored: typeof anchored === 'function', thirds: Object.fromEntries(T.map((t) => [t.third, t.members.map((m) => m.describe())])) }),
    /** one place per third across thirds, or bad_adapter — run once before the first operation; callable by the Reserve at start → { ok, thirds, members } */
    check: () => ensureChecked(),
    /** ONE place per third; the composite's own id is derived from every member's place, so two thirds adapters over the same members are one place */
    async place() {
      const places = [];
      for (const t of T) {
        const ids = [];
        for (const m of t.members) {
          if (typeof m.place === 'function') { try { const p = await m.place(); ids.push(p && typeof p.id === 'string' && p.id ? p.id : `describe:${JSON.stringify(m.describe())}`); continue; } catch { /* its describe() stands for it */ } }
          ids.push(`describe:${JSON.stringify(m.describe())}`);
        }
        places.push({ third: t.third, ids });
      }
      return { id: `thirds:${T.length}:${sha256Hex(JSON.stringify(places)).slice(0, 16)}`, places };
    },
    async put(path, bytes) {
      const p = validateStoragePath(path);
      const b = asBytes(bytes);
      await ensureChecked();
      const report = {};
      let accepted = 0;
      for (const t of T) {
        const members = [];
        for (const m of t.members) {
          try { await m.put(p, b); members.push({ name: m.name, ok: true, uri: m.uri(p) }); } catch (e) {
            if (e instanceof ReserveError && (e.code === 'path_escape' || e.code === 'bad_bytes')) throw e;
            members.push({ name: m.name, ok: false, class: e?.code ?? 'put_failed' }); // the class and the member's name only — never a provider's or a path's words
          }
        }
        const good = members.filter((m) => m.ok);
        const ok = good.length * 2 > members.length;
        if (ok) accepted++;
        const failed = members.filter((m) => !m.ok);
        report[t.third] = { ok, ...(good.length ? { uri: good.map((m) => m.uri).join('+') } : {}), ...(failed.length ? { class: failed[0].class } : {}), members };
      }
      const out = { path: p, bytes: b.length, accepted, quorum, thirds: report };
      if (accepted < quorum) throw new ReserveError('put_failed', `only ${accepted} of ${T.length} thirds accepted the write (quorum ${quorum}${reachable ? '' : ' — unreachable with ' + T.length + ' third' + (T.length === 1 ? '' : 's')})`, out);
      return out;
    },
    async get(path) {
      const p = validateStoragePath(path);
      await ensureChecked();
      const A = anchorMemo();
      const reads = [];
      for (let i = 0; i < T.length; i++) {
        reads.push(await readThird(T[i], p));
        const ranked = tally(reads.map((r) => r.hash));
        if (ranked.length === 0) continue;
        const remaining = T.length - i - 1;
        const second = ranked.length > 1 ? ranked[1][1] : 0;
        if (ranked[0][1] >= quorum && ranked[0][1] > second + remaining) {
          // lazily: the unread thirds could not overturn this — and, with an anchor wired, the winner must be anchored for the stop to stand (else read on, then ask about the rest)
          if (!anchored || await A.is(ranked[0][0])) break;
        }
      }
      if (reads.length === T.length && reads.every((r) => r.status === 'missing')) return null;
      const hashes = Object.fromEntries(reads.map((r) => [r.third, r.hash]));
      const anchoredHash = anchored ? await anchorAmong(Object.values(hashes), A) : null;
      const v = verdictOf({ hashes, quorum, anchoredHash });
      if (!v.canonical) throw noBytes(v, p, reads);
      return Buffer.from(reads.find((r) => r.hash === v.canonical).bytes);
    },
    async has(path) {
      const p = validateStoragePath(path);
      await ensureChecked();
      for (const t of T) for (const m of t.members) { try { if (await m.has(p)) return true; } catch { /* a member that cannot answer does not hide the others */ } }
      return false;
    },
    async list(prefix = '') {
      const d = await self.listDetailed(prefix);
      if (d.unavailable.length === T.length) throw new ReserveError('list_failed', `no third could list "${d.prefix}": ${d.unavailable.map((u) => `${u.third} (${u.class})`).join(', ')}`);
      return d.paths.map((x) => x.path);
    },
    /** → { prefix, paths: [{ path, held_by: [third], missing_from: [third] }], unavailable: [{ third, class }], rejected: [{ third, n }] } — a third that cannot list is named, never hidden; what a member lists is re-validated (a storage path under the prefix) and the rest is counted, never used */
    async listDetailed(prefix = '') {
      const pre = validateStoragePrefix(prefix);
      await ensureChecked();
      const inScope = (x) => { if (typeof x !== 'string') return false; try { if (validateStoragePath(x) !== x) return false; } catch { return false; } return pre === '' || x === pre || x.startsWith(pre + '/'); };
      const held = new Map();
      const unavailable = [];
      const rejected = [];
      for (const t of T) {
        const union = new Set();
        let failures = 0; let cls = null; let bad = 0;
        for (const m of t.members) {
          let listed;
          try { listed = await m.list(pre); } catch (e) { failures++; cls = e?.code ?? 'list_failed'; continue; }
          if (!Array.isArray(listed)) { failures++; cls = 'bad_listing'; continue; }
          for (const x of listed) { if (inScope(x)) union.add(x); else bad++; }
        }
        if (bad) rejected.push({ third: t.third, n: bad });
        if (failures === t.members.length) { unavailable.push({ third: t.third, class: cls }); continue; }
        for (const x of union) { if (!held.has(x)) held.set(x, new Set()); held.get(x).add(t.third); }
      }
      const paths = [...held.keys()].sort().map((path) => ({ path, held_by: names.filter((n) => held.get(path).has(n)), missing_from: names.filter((n) => !held.get(path).has(n)) }));
      return { prefix: pre, paths, unavailable, rejected };
    },
    uri(path) {
      const p = validateStoragePath(path);
      return 'thirds:' + T.map((t) => t.members.map((m) => m.uri(p)).join('+')).join('|');
    },
    /** min runway across the thirds that implement proof(); each named; thirds without proof() are listed, not assumed */
    async proof(base) {
      const pre = validateStoragePrefix(base);
      await ensureChecked();
      const per = {};
      const not_reported = [];
      let ok = true; let min = null;
      for (const t of T) {
        const withProof = t.members.filter((m) => typeof m.proof === 'function');
        if (withProof.length === 0) { not_reported.push(t.third); continue; }
        for (const m of withProof) {
          let p;
          try { p = await m.proof(pre); } catch (e) { p = { ok: false, class: e?.code ?? 'proof_failed' }; }
          const entry = { ok: p?.ok === true, ...(Number.isInteger(p?.runway_days) ? { runway_days: p.runway_days } : {}), ...(p?.class ? { class: p.class } : {}) };
          per[t.third] = t.members.length === 1 ? entry : { ...(per[t.third] ?? { ok: true }), ok: (per[t.third]?.ok ?? true) && entry.ok, members: [...(per[t.third]?.members ?? []), { name: m.name, ...entry }] };
          if (!entry.ok) ok = false;
          if (Number.isInteger(entry.runway_days)) min = min === null ? entry.runway_days : Math.min(min, entry.runway_days);
        }
      }
      return { ok, ...(min !== null ? { runway_days: min } : {}), thirds: per, not_reported };
    },
    /** → { prefix, objects: [{ path, verdict, canonical, by, agreeing, minority, missing, reason?, thirds: [{ third, hash, status, members }] }], summary: { total, <VERDICT>: n }, unavailable, rejected } */
    async verify(prefix = '') {
      const d = await self.listDetailed(prefix);
      const objects = [];
      const summary = Object.fromEntries([['total', d.paths.length], ...VERDICTS.map((v) => [v, 0])]);
      for (const { path: p } of d.paths) {
        const x = await inspect(p);
        const v = x.verdict ?? verdictOf({ hashes: Object.fromEntries(x.reads.map((r) => [r.third, r.hash])), quorum });
        summary[v.verdict]++;
        objects.push({ path: p, verdict: v.verdict, canonical: v.canonical, by: v.by, agreeing: v.agreeing, minority: v.minority, missing: v.missing, ...(v.reason ? { reason: v.reason } : {}), thirds: x.reads.map(publicRead) });
      }
      return { prefix: d.prefix, quorum, objects, summary, unavailable: d.unavailable, rejected: d.rejected };
    },
    /** → { prefix, repaired: [{ path, third, member, from }], refused: [{ path, verdict?, third?, member?, reason, class? }], summary, unavailable, rejected } — DISPUTED and LOST objects are never written */
    async repair(prefix = '') {
      const d = await self.listDetailed(prefix);
      const repaired = []; const refused = [];
      for (const { path: p } of d.paths) {
        const x = await inspect(p);
        if (!x.canonical) { refused.push({ path: p, verdict: x.verdict?.verdict ?? 'LOST', reason: 'no canonical bytes: the copies disagree or are too few — a human judges, nothing is overwritten' }); continue; }
        for (const r of x.reads) {
          const t = byName.get(r.third);
          for (let i = 0; i < t.members.length; i++) {
            if (r.raw[i].hash === x.canonical) continue; // this member already holds the canonical bytes: not touched
            try { await t.members[i].put(p, Buffer.from(x.bytes)); repaired.push({ path: p, third: r.third, member: t.members[i].name, from: x.from }); } catch (e) {
              refused.push({ path: p, third: r.third, member: t.members[i].name, reason: 'the member refused the rewrite', class: e?.code ?? 'put_failed' });
            }
          }
        }
      }
      return { prefix: d.prefix, repaired, refused, summary: { objects: d.paths.length, repaired: repaired.length, refused: refused.length }, unavailable: d.unavailable, rejected: d.rejected };
    },
    // test affordance (not part of the adapter contract): the normalized thirds, in read order
    _thirds: T.map((t) => ({ third: t.third, members: t.members })),
  };
  return self;
}
