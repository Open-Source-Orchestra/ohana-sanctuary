// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// THIRDS storage adapter — Layer B (TRUTH) of "memory in thirds" (Shaka, 20 Dec 2026: "always build the agent memory sanctuary in thirds … a two layer
// consensus mechanism"; refined 21 Dec 2026: "Swarm and Filecoin have to reach consensus to update; one cannot verify a change solo … so the user's node can
// change while the three-layer sanctuary lives on"). Specs spec/thirds-0.1.md (the verdict) and spec/thirds-0.2.md (the roles); law L25.
//
// TWO KINDS OF PLACES (v0.2, spec/thirds-0.2.md §1):
//   * the TRIANGLE — named SIDES that VOTE, one vote each: the design's three are `swarm` (public shelf), `filecoin` (cold proof of storage) and a pluggable
//     `third` (Storj — Shaka's call, 21 Dec 2026: Swarm · Filecoin · Storj; Arweave considered, not wired) — three public networks with three different economies, which is what a quorum is for.
//     A side may hold one OR MANY member adapters (replicas): its answer is the hash a majority of its answering members agree on (members that disagree without
//     a majority make the side ABSTAIN, members that all lack the object make it MISSING — no vote either way), so ten replicas of one network are one vote;
//   * the MIRRORS — the owner's own places (a disk, Google Drive, Notion, an S3-compatible bucket, one or many): written on EVERY put, read FIRST (cheap, fast),
//     repaired FROM the triangle when they disagree — NEVER the reverse — and worth ZERO votes: a mirror lives in the owner's failure domain (same card, same
//     laptop, same account takeover); a mirror that could vote would let a compromised home outvote a network. Mirrors may be added or removed between sessions
//     with no effect on any verdict (test: drop two mirrors → every verdict unchanged).
//   The v0.1 form `{ thirds: { home: [...], swarm, filecoin } }` still works as the LEGACY ROLES (every named third votes, home included); describe() says so and
//   points to the triangle form. Both forms share every rule below.
//
// The rules, each with a test (test/thirds.test.mjs · test/thirds-roles.test.mjs · tests/laws/memory-in-thirds.test.mjs · spec/vectors/thirds-v1.json and -v2.json
// replayed through verdictOf · writeState · mirrorPlan):
//   * two sides MUST NOT share one place (the same directory, one inside the other, the same bucket): `check()` compares every member's place() across sides with
//     places.mjs (RES-4) and refuses `bad_adapter`; it runs once, lazily, before the first operation (the Reserve calls adapters lazily) — or explicitly;
//   * put(path, bytes) writes to every mirror, then to every side (in read order, every member of a side), and succeeds when ≥ `quorum` sides accepted (a side
//     accepts when a majority of its members did). The WRITE STATE (thirds-roles.mjs writeState) is COMPLETE (every side) · PENDING_COMPLETE (a quorum, the rest
//     named in `pending` and remembered — `pending()` lists them, `completePending()` rewrites the owed sides from the canonical bytes; the Reserve tick calls it)
//     · put_failed (below the quorum: ReserveError('put_failed') with the same per-side report in `details` — nothing hidden, the copies that were written included).
//     The quorum counts SIDES; mirrors are reported under `mirrors` and never counted. A member's failure is its error CLASS and the member's name, never its raw
//     message (a path or a provider's words stay out of reports). With fewer sides than the quorum the adapter is still built (describe() says
//     `quorum_reachable: false`) and every put is refused `put_failed`;
//   * every member's answer is COPIED before it is hashed (asBytes) and only that copy is ever returned or written on: a member that alters its buffer after
//     answering (or answers something that is not bytes) cannot change what the composite vouched for — it is an `error` vote, named;
//   * get(path) reads the mirrors first (their bytes are the cheap source when they match), then the sides in read order: swarm → filecoin → third (legacy: home →
//     swarm → filecoin). It re-hashes every copy and stops as soon as one hash is held by ≥ quorum sides and no unread side could overturn it — the remaining
//     sides are not fetched. WHEN AN ANCHOR IS WIRED (`anchored(sha256hex)`, the Hedera topic as the clock and tiebreaker, design §3: canonical = "≥ 2 of 3 AND
//     anchored") the winning hash is looked up as well: anchored → the stop stands; not anchored → every side is read and the anchor is asked about the other
//     hashes present — an anchored MINORITY against an unanchored quorum is DISPUTED (`quorum_contradicts_anchor`: two kinds of evidence disagree, a human looks),
//     an anchor that knows none of them decides nothing (the quorum stands: objects may predate the anchor), and with no unique quorum the anchored hash among the
//     copies present wins. Without an anchor the cheap path stays as it is — and two sides agreeing on wrong bytes outvote an honest third (the stated limit; the
//     anchor is the witness outside the house). A mirror's hash NEVER enters the verdict. DISPUTED → ReserveError('integrity', …) (bytes exist and disagree: a
//     tamper question); LOST (fewer copies than the quorum: sides offline or absent) → ReserveError('unavailable', …) (an outage is not a tamper verdict). In both
//     cases NO bytes are returned (law L25 iii). An object no side holds is `null` when no mirror holds it either — and LOST when only a mirror does: a working
//     copy is not memory of record;
//   * verify(prefix) → one verdict per object: CANONICAL_3 (every side agrees) · CANONICAL_2_REPAIRING (a unique hash reaches quorum, not every side) ·
//     CANONICAL_ANCHORED_REPAIRING (no quorum; the anchor named one of the copies present) · DISPUTED (copies disagree, nothing decides — or the anchor
//     contradicts the quorum) · LOST (fewer copies than the quorum and no anchor) — with every side's hash or null, every member's answer, every mirror's hash
//     and whether it agrees, and summary counts (mirrors that would be rewritten under `mirrors_to_repair`);
//   * repair(prefix) rewrites every minority or missing side copy from the canonical bytes (only the members that do not already hold them) and every mirror
//     that lacks them (thirds-roles.mjs mirrorPlan), and returns { repaired: [{ path, third, member, from } | { path, mirror, from }], refused: [...] }; a DISPUTED
//     or LOST object is NEVER written — not a side, not a mirror (its copies are a human's to judge); the canonical bytes come from a SIDE, never from a mirror —
//     the receipt of a repair is the Reserve's job (it gets this report back), the anchor lookup is injected (not wired to packages/hcs-anchor here);
//   * has(path) asks the mirrors first, then the sides; list(prefix) is the UNION over the SIDES (a side that cannot list does not hide the others; list() throws
//     only when EVERY side failed) — what only a mirror holds is not listed (not memory of record); listDetailed(prefix) says which side holds what and which
//     sides were unavailable. What a member LISTS is re-validated here (a valid storage path, under the asked prefix): entries that are not are COUNTED per side
//     under `rejected` and never reach verify()/repair() — one lying side cannot abort the truth tick for everyone nor widen a scoped repair onto another agent's
//     objects; uri(path) = `thirds:` + every side's uri joined by `|`; place() names ONE place per side (`places: [{ third, ids: [member place ids] }]`) and lists
//     the mirrors' ids apart (`mirrors`), so the Reserve counts copies per independent place; proof(base) is the minimum runway across the sides that implement it;
//   * relative, escape-proof paths (path.mjs) are checked HERE before any member is asked; there is NO delete — by the storage contract and law L5 (forgetting is key
//     destruction in the Reserve, spec/thirds-0.2.md §3, never a byte removed from a network).
// Layer A (ACCESS: the 2-of-3 of steward · agent · witness keys) is designed in the spec; the Reserve's forget flow (forget.mjs) enforces its 3-of-3 — this adapter
// does not check who is calling.
import { ReserveError, sha256Hex } from '../util.mjs';
import { placeOf, sharesPlace } from '../places.mjs';
import { asBytes, assertStorageAdapter, validateStoragePath, validateStoragePrefix } from './path.mjs';
import { VERDICTS, tally, verdictOf } from './thirds-verdict.mjs';
import { ROLES, TRIANGLE_ORDER, WRITE_STATES, DESIGN_SIDES, declaredVerdict, mirrorPlan, writeState } from './thirds-roles.mjs';

/** the verdict rule itself lives in thirds-verdict.mjs (pure, copied into the preview site by tools/build-site.mjs); the roles in thirds-roles.mjs; re-exported here so every importer keeps its path */
export { VERDICTS, verdictOf };
export { ROLES, TRIANGLE_ORDER, WRITE_STATES, DESIGN_SIDES, writeState, mirrorPlan, declaredVerdict };

export const THIRDS_SPEC = 'ohana-thirds/0.2';
export const LEGACY_SPEC = 'ohana-thirds/0.1';
/** the v0.1 read order (cheap and fast first) — the LEGACY roles, where the home third votes; any other third follows in the order given */
export const READ_ORDER = Object.freeze(['home', 'swarm', 'filecoin']);
const THIRD_NAME = /^[a-z][a-z0-9-]{0,31}$/;
const DEPRECATION = `${LEGACY_SPEC} roles: every named third votes, the owner's HOME included. ${THIRDS_SPEC} (spec/thirds-0.2.md) gives the vote to three public networks only and makes the owner's places MIRRORS with no vote — build with { triangle: { swarm, filecoin, third }, mirrors: [...] }`;

/** A side's ONE answer from its members' answers: majority hash among the members that answered; a tie → abstain; none → missing. Pure; tested through the adapter. */
export function thirdAnswer(members) {
  const ranked = tally(members.map((m) => m.hash));
  if (ranked.length === 0) return { hash: null, status: members.some((m) => m.error) ? 'error' : 'missing' };
  if (ranked.length > 1 && ranked[1][1] === ranked[0][1]) return { hash: null, status: 'abstain' };
  return { hash: ranked[0][0], status: 'ok' };
}

/** the kit's own LOCAL adapters: a disk under the owner's hand. A 0.2 SIDE is a public network; the owner's disk is a MIRROR (PAʻA TRI-13). `mem` is a test double and stays allowed (every suite votes with it). */
const LOCAL_ADAPTERS = new Set(['fs']);
function adapterKindOf(m) { try { const d = m.describe(); return d && typeof d.adapter === 'string' ? d.adapter : null; } catch { return null; } }

function normalizeSides(sides, order, what, seen, { localSides = true } = {}) {
  if (!sides || typeof sides !== 'object' || Array.isArray(sides)) throw new ReserveError('bad_adapter', `thirds storage needs ${what}`);
  const given = Object.keys(sides);
  if (given.length === 0) throw new ReserveError('bad_adapter', 'thirds storage needs at least one third');
  const ordered = [...order.filter((n) => given.includes(n)), ...given.filter((n) => !order.includes(n))];
  return ordered.map((third) => {
    if (!THIRD_NAME.test(third)) throw new ReserveError('bad_adapter', `third name "${third}" must be lowercase letters, digits and dashes`);
    const raw = sides[third];
    const members = Array.isArray(raw) ? raw : [raw];
    if (members.length === 0) throw new ReserveError('bad_adapter', `third "${third}" has no adapter`);
    for (const m of members) {
      assertStorageAdapter(m);
      if (seen.has(m)) throw new ReserveError('bad_adapter', `adapter "${m.name}" appears in two thirds or twice in one: one adapter is one failure domain`);
      if (!localSides && LOCAL_ADAPTERS.has(adapterKindOf(m))) throw new ReserveError('bad_adapter', `adapter "${m.name}" (${adapterKindOf(m)}) is the owner's own disk and cannot be a SIDE of the triangle (${third}): a side is a public network with its own operator; the owner's places are mirrors — put it under mirrors, or pass allowLocalSides: true (tests only)`, { third, member: m.name, reason: 'local_side' });
      seen.add(m);
    }
    return { third, members };
  });
}

function normalizeMirrors(mirrors, seen) {
  if (!Array.isArray(mirrors)) throw new ReserveError('bad_adapter', 'thirds storage: mirrors must be an array of storage adapters (the owner\'s own places; zero votes)');
  for (const m of mirrors) {
    assertStorageAdapter(m);
    if (seen.has(m)) throw new ReserveError('bad_adapter', `adapter "${m.name}" is both a side of the triangle and a mirror, or a mirror twice: a place is one thing`);
    seen.add(m);
  }
  return [...mirrors];
}

/**
 * createThirdsStorage({ triangle, mirrors = [], quorum = 2, anchored?, name = 'thirds', pending = [] })   — the v0.2 roles
 * createThirdsStorage({ thirds, quorum = 2, anchored?, name = 'thirds', pending = [] })                   — the v0.1 (legacy) roles, kept working
 *   triangle  { swarm?: adapter | [adapter, …], filecoin?: …, third?: …, <any-name>?: … } — each key is ONE voting side (one vote); the design's three names read first
 *   mirrors   [adapter, …] — the owner's own places: every write, read first, repaired from the triangle, ZERO votes; add or remove them freely between sessions
 *   thirds    { home: adapter | [adapter, …], swarm?: …, filecoin?: …, … } — legacy: every named third votes (home included); describe() carries a deprecation note
 *   quorum    sides that must agree (default 2 — the design's 2-of-3)
 *   anchored  optional async (sha256hex) → boolean: "is this hash anchored?" — the witness outside the house: when wired, the winning hash is looked up on
 *             every read and verify (one lookup; the others only when the winner is not anchored) and an anchored minority turns an unanchored quorum into
 *             DISPUTED; never a vote (it cannot make an absent hash canonical). The caller wires it to packages/hcs-anchor (or anything); this library makes
 *             no network call itself
 *   pending   optional plain array the owner persists (like an index): the puts that reached a quorum but not every side, finished by completePending()
 *   allowLocalSides  (triangle roles) false by default: the kit's `fs` adapter — the owner's own disk — is refused as a SIDE (`bad_adapter`, reason `local_side`; it belongs
 *             under `mirrors`); true only in tests
 */
export function createThirdsStorage({ thirds, triangle, mirrors = [], quorum = 2, anchored, name = 'thirds', pending = [], allowLocalSides = false } = {}) {
  if (thirds !== undefined && triangle !== undefined) throw new ReserveError('bad_adapter', 'thirds storage: give either { triangle, mirrors } (v0.2 roles) or { thirds } (legacy roles), not both');
  if (typeof allowLocalSides !== 'boolean') throw new ReserveError('bad_adapter', 'thirds storage: allowLocalSides must be true or false');
  const roles = triangle !== undefined ? 'triangle' : 'legacy';
  const seen = new Set();
  const T = roles === 'triangle'
    ? normalizeSides(triangle, TRIANGLE_ORDER, '{ triangle: { swarm: adapter, filecoin: adapter, third: adapter, … }, mirrors: [adapter, …] }', seen, { localSides: allowLocalSides })
    : normalizeSides(thirds, READ_ORDER, '{ thirds: { home: [adapter, …], swarm?: adapter, filecoin?: adapter, … } } or { triangle: { … }, mirrors: [...] }', seen);
  const M = normalizeMirrors(mirrors, seen);
  if (!Number.isInteger(quorum) || quorum < 1) throw new ReserveError('bad_adapter', 'thirds storage: quorum must be a positive integer');
  if (anchored !== undefined && typeof anchored !== 'function') throw new ReserveError('bad_adapter', 'thirds storage: anchored must be an async function (sha256hex) → boolean');
  if (typeof name !== 'string' || name.length === 0) throw new ReserveError('bad_adapter', 'thirds storage needs a name');
  if (!Array.isArray(pending)) throw new ReserveError('bad_adapter', 'thirds storage: pending must be an array (the owner persists it)');
  for (const e of pending) { if (!e || typeof e !== 'object' || typeof e.path !== 'string' || !/^[0-9a-f]{64}$/.test(String(e.sha256)) || !Array.isArray(e.sides)) throw new ReserveError('bad_adapter', 'thirds storage: a pending entry is { path, sha256, sides: [third names] }'); validateStoragePath(e.path); }
  const names = T.map((t) => t.third);
  const reachable = T.length >= quorum;
  const byName = new Map(T.map((t) => [t.third, t]));

  /**
   * ONE place per side, across sides: two members of DIFFERENT sides over one place (same id, or one path inside the other) → bad_adapter; and NO MIRROR on a side's place
   * (PAʻA TRI-5: two adapter objects over one directory passed the object check while the `forgotten` receipt named a side as the owner's to wipe) → bad_adapter.
   * Memoized; runs before the first operation.
   */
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
    for (const m of M) {
      const place = await placeOf(m);
      for (const s of places) {
        if (sharesPlace(place, s.place)) throw new ReserveError('bad_adapter', `a mirror shares a place with a side: mirror "${m.name}" and "${s.name}" (${s.third}) live in the same place or one inside the other — a mirror is the owner's to wipe, a side is never; one place cannot be both`, { mirror: m.name, side: { third: s.third, member: s.name } });
      }
    }
    return { ok: true, thirds: T.length, members: places.length, ...(M.length ? { mirrors: M.length } : {}) };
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
  /** one side's answer: { third, hash, status, members: [{ name, hash, error? }], bytes? } — bytes of the first member holding the side's hash */
  async function readThird(t, p) {
    const members = [];
    for (const m of t.members) members.push(await readMember(m, p));
    const a = thirdAnswer(members);
    const holder = a.hash ? members.find((m) => m.hash === a.hash) : null;
    return { third: t.third, hash: a.hash, status: a.status, members: members.map(({ name, hash, error }) => (error ? { name, hash, error } : { name, hash })), ...(holder ? { bytes: holder.bytes } : {}), raw: members };
  }
  /** every mirror's answer for an object (read first, cheap): [{ name, hash, status, bytes? }] — never a vote */
  async function readMirrors(p) {
    const out = [];
    for (const m of M) { const r = await readMember(m, p); out.push({ name: r.name, hash: r.hash, status: r.error ? 'error' : r.hash ? 'ok' : 'missing', ...(r.error ? { error: r.error } : {}), ...(r.bytes ? { bytes: r.bytes } : {}) }); }
    return out;
  }
  const publicMirror = ({ name, hash, status, error }, canonical) => ({ name, hash, status, ...(error ? { error } : {}), agrees: canonical ? hash === canonical : null });

  /** the whole picture of one object: every side read, the verdict (sides only), the canonical bytes (from a SIDE, if any), the mirrors' answers — verify() and repair() build on it. With an anchor wired the winning hash is looked up even when a quorum exists (design §3: canonical = a quorum AND anchored). */
  async function inspect(p) {
    const reads = [];
    for (const t of T) reads.push(await readThird(t, p));
    const hashes = Object.fromEntries(reads.map((r) => [r.third, r.hash])); // the SIDES alone: a mirror's hash never enters the verdict
    const present = reads.filter((r) => r.hash);
    const anchoredHash = present.length && anchored ? await anchorAmong(Object.values(hashes), anchorMemo()) : null;
    const v0 = present.length === 0 && reads.every((r) => r.status === 'missing') ? null : verdictOf({ hashes, quorum, anchoredHash });
    const v = v0 && roles === 'triangle' ? declaredVerdict(v0, T.length) : v0; // a triangle (a content class) that declares fewer than three networks never claims CANONICAL_3
    const holder = v?.canonical ? reads.find((r) => r.hash === v.canonical) : null;
    const mirrorsRead = await readMirrors(p);
    return { path: p, reads, verdict: v, canonical: v?.canonical ?? null, from: holder?.third ?? null, bytes: holder?.bytes ?? null, mirrors: mirrorsRead };
  }
  const publicRead = ({ third, hash, status, members }) => ({ third, hash, status, members });
  const noBytes = (v, p, reads, mirrorsRead = []) => (v.verdict === 'DISPUTED'
    ? new ReserveError('integrity', `disputed: the copies of this object do not agree and nothing decides (${v.reason}) — run verify() and let a human judge; no bytes are returned`, { path: p, verdict: v, thirds: reads.map(publicRead), ...(M.length ? { mirrors: mirrorsRead.map((m) => publicMirror(m, null)) } : {}) })
    : new ReserveError('unavailable', `lost: fewer copies than the quorum (${v.reason}) — thirds are missing or unreachable, not disagreeing; no bytes are returned until a copy or the anchor vouches`, { path: p, verdict: v, thirds: reads.map(publicRead), ...(M.length ? { mirrors: mirrorsRead.map((m) => publicMirror(m, null)) } : {}) }));

  /** write one object to the members of one side → { ok, uri?, class?, members } */
  async function writeSide(t, p, b) {
    const members = [];
    for (const m of t.members) {
      try { await m.put(p, b); members.push({ name: m.name, ok: true, uri: m.uri(p) }); } catch (e) {
        if (e instanceof ReserveError && (e.code === 'path_escape' || e.code === 'bad_bytes')) throw e;
        members.push({ name: m.name, ok: false, class: e?.code ?? 'put_failed' }); // the class and the member's name only — never a provider's or a path's words
      }
    }
    const good = members.filter((m) => m.ok);
    const ok = good.length * 2 > members.length;
    const failed = members.filter((m) => !m.ok);
    return { ok, ...(good.length ? { uri: good.map((m) => m.uri).join('+') } : {}), ...(failed.length ? { class: failed[0].class } : {}), members };
  }

  const self = {
    name,
    kind: 'thirds',
    describe: () => ({
      adapter: 'thirds', spec: roles === 'triangle' ? THIRDS_SPEC : LEGACY_SPEC, roles, quorum, quorum_reachable: reachable, sides_declared: T.length, design_sides: DESIGN_SIDES, anchored: typeof anchored === 'function',
      ...(roles === 'triangle' ? { triangle: Object.fromEntries(T.map((t) => [t.third, t.members.map((m) => m.describe())])) } : { thirds: Object.fromEntries(T.map((t) => [t.third, t.members.map((m) => m.describe())])), deprecation: DEPRECATION }),
      mirrors: M.map((m) => m.describe()), pending: pending.length,
    }),
    /** one place per side across sides, or bad_adapter — run once before the first operation; callable by the Reserve at start → { ok, thirds, members, mirrors } */
    check: () => ensureChecked(),
    /** ONE place per side; the composite's own id is derived from every SIDE member's place (two thirds adapters over the same sides are one place — mirrors come and go and change no verdict, so they are listed apart) */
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
      const mirrorIds = [];
      for (const m of M) { try { const p = typeof m.place === 'function' ? await m.place() : null; mirrorIds.push(p && typeof p.id === 'string' && p.id ? p.id : `describe:${JSON.stringify(m.describe())}`); } catch { mirrorIds.push(`describe:${JSON.stringify(m.describe())}`); } }
      return { id: `thirds:${T.length}:${sha256Hex(JSON.stringify(places)).slice(0, 16)}`, places, mirrors: mirrorIds };
    },
    async put(path, bytes) {
      const p = validateStoragePath(path);
      const b = asBytes(bytes);
      await ensureChecked();
      // the mirrors first: the owner's working copies take every write; a mirror's failure is reported and never counted
      const mirrorsReport = [];
      for (const m of M) {
        try { await m.put(p, b); mirrorsReport.push({ name: m.name, ok: true, uri: m.uri(p) }); } catch (e) {
          if (e instanceof ReserveError && (e.code === 'path_escape' || e.code === 'bad_bytes')) throw e;
          mirrorsReport.push({ name: m.name, ok: false, class: e?.code ?? 'put_failed' });
        }
      }
      const report = {};
      let accepted = 0;
      for (const t of T) {
        const r = await writeSide(t, p, b);
        const ok = r.ok;
        if (ok) accepted++;
        report[t.third] = r;
      }
      // the write state against the DESIGN (triangle roles): every declared side accepting is COMPLETE only when three are declared — fewer is COMPLETE_OF_DECLARED, said in the result, never COMPLETE (PAʻA TRI-6)
      const state = writeState({ accepted, of: T.length, quorum, ...(roles === 'triangle' ? { design: DESIGN_SIDES } : {}) });
      const owed = T.filter((t) => !report[t.third].ok).map((t) => t.third);
      const out = {
        path: p, bytes: b.length, accepted, quorum, state, declared: T.length, design_sides: DESIGN_SIDES, thirds: report, ...(M.length ? { mirrors: mirrorsReport } : {}),
        ...(state === 'PENDING_COMPLETE' ? { pending: owed } : {}), ...(roles === 'triangle' && T.length < DESIGN_SIDES ? { note: 'fewer_than_three_declared' } : {}),
      };
      if (accepted < quorum) throw new ReserveError('put_failed', `only ${accepted} of ${T.length} thirds accepted the write (quorum ${quorum}${reachable ? '' : ' — unreachable with ' + T.length + ' third' + (T.length === 1 ? '' : 's')})`, out);
      if (state === 'PENDING_COMPLETE') {
        const sha = sha256Hex(b);
        const i = pending.findIndex((e) => e.path === p);
        const entry = { path: p, sha256: sha, sides: owed };
        if (i >= 0) pending[i] = entry; else pending.push(entry);
      } else {
        const i = pending.findIndex((e) => e.path === p);
        if (i >= 0) pending.splice(i, 1);
      }
      return out;
    },
    /** the puts that reached a quorum but not every side: [{ path, sha256, sides }] (copies; the owner persists the array given at construction) */
    pending: () => pending.map((e) => ({ path: e.path, sha256: e.sha256, sides: [...e.sides] })),
    /**
     * Finish what a put left owed (the Reserve tick calls this): for every pending object whose canonical bytes the triangle still vouches for (a quorum, and the
     * anchor when wired), the owed sides are written from a SIDE's canonical copy. → { completed: [{ path, sides }], still_pending: [{ path, sides, reason }], superseded: [path] }
     * An object whose canonical hash is no longer the one the put wrote is `superseded` (a later version owns the path) and forgotten here; one whose triangle has
     * no canonical hash stays pending (`no_canonical`); a side that refuses again stays owed, with the class.
     */
    async completePending() {
      await ensureChecked();
      const completed = []; const still = []; const superseded = [];
      for (const e of [...pending]) {
        const x = await inspect(e.path);
        if (!x.canonical) { still.push({ path: e.path, sides: [...e.sides], reason: 'no_canonical' }); continue; }
        if (x.canonical !== e.sha256) { superseded.push(e.path); pending.splice(pending.indexOf(e), 1); continue; }
        const left = [];
        for (const side of e.sides) {
          const t = byName.get(side);
          if (!t) continue; // a side that no longer exists is nobody's debt
          const r = await writeSide(t, e.path, Buffer.from(x.bytes));
          if (!r.ok) left.push(side);
        }
        if (left.length) { e.sides = left; still.push({ path: e.path, sides: [...left], reason: 'side_refused' }); } else { pending.splice(pending.indexOf(e), 1); completed.push({ path: e.path, sides: [...e.sides] }); }
      }
      return { completed, still_pending: still, superseded };
    },
    async get(path) {
      const p = validateStoragePath(path);
      await ensureChecked();
      const A = anchorMemo();
      const mirrorsRead = await readMirrors(p); // first: the cheap copies — bytes, never votes
      const reads = [];
      for (let i = 0; i < T.length; i++) {
        reads.push(await readThird(T[i], p));
        const ranked = tally(reads.map((r) => r.hash));
        if (ranked.length === 0) continue;
        const remaining = T.length - i - 1;
        const second = ranked.length > 1 ? ranked[1][1] : 0;
        if (ranked[0][1] >= quorum && ranked[0][1] > second + remaining) {
          // lazily: the unread sides could not overturn this — and, with an anchor wired, the winner must be anchored for the stop to stand (else read on, then ask about the rest)
          if (!anchored || await A.is(ranked[0][0])) break;
        }
      }
      if (reads.length === T.length && reads.every((r) => r.status === 'missing')) {
        if (!mirrorsRead.some((m) => m.hash)) return null;
        throw noBytes(verdictOf({ hashes: Object.fromEntries(reads.map((r) => [r.third, r.hash])), quorum }), p, reads, mirrorsRead); // only a mirror holds it: LOST (no_copies) — a working copy is not memory of record
      }
      const hashes = Object.fromEntries(reads.map((r) => [r.third, r.hash]));
      const anchoredHash = anchored ? await anchorAmong(Object.values(hashes), A) : null;
      const v = verdictOf({ hashes, quorum, anchoredHash });
      if (!v.canonical) throw noBytes(v, p, reads, mirrorsRead);
      const mirror = mirrorsRead.find((m) => m.hash === v.canonical);
      return Buffer.from((mirror ?? reads.find((r) => r.hash === v.canonical)).bytes);
    },
    async has(path) {
      const p = validateStoragePath(path);
      await ensureChecked();
      for (const m of M) { try { if (await m.has(p)) return true; } catch { /* a mirror that cannot answer hides nothing */ } }
      for (const t of T) for (const m of t.members) { try { if (await m.has(p)) return true; } catch { /* a member that cannot answer does not hide the others */ } }
      return false;
    },
    async list(prefix = '') {
      const d = await self.listDetailed(prefix);
      if (d.unavailable.length === T.length) throw new ReserveError('list_failed', `no third could list "${d.prefix}": ${d.unavailable.map((u) => `${u.third} (${u.class})`).join(', ')}`);
      return d.paths.map((x) => x.path);
    },
    /** → { prefix, paths: [{ path, held_by: [third], missing_from: [third] }], unavailable: [{ third, class }], rejected: [{ third, n }] } — over the SIDES; a side that cannot list is named, never hidden; what a member lists is re-validated (a storage path under the prefix) and the rest is counted, never used */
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
    /** min runway across the sides that implement proof(); each named; sides without proof() are listed, not assumed */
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
    /** → { prefix, quorum, objects: [{ path, verdict, canonical, by, agreeing, minority, missing, reason?, thirds: [{ third, hash, status, members }], mirrors?: [{ name, hash, status, agrees }] }], summary: { total, <VERDICT>: n, mirrors_to_repair? }, unavailable, rejected } */
    async verify(prefix = '') {
      const d = await self.listDetailed(prefix);
      const objects = [];
      const summary = Object.fromEntries([['total', d.paths.length], ...VERDICTS.map((v) => [v, 0]), ...(M.length ? [['mirrors_to_repair', 0]] : [])]);
      for (const { path: p } of d.paths) {
        const x = await inspect(p);
        const v = x.verdict ?? (roles === 'triangle' ? declaredVerdict(verdictOf({ hashes: Object.fromEntries(x.reads.map((r) => [r.third, r.hash])), quorum }), T.length) : verdictOf({ hashes: Object.fromEntries(x.reads.map((r) => [r.third, r.hash])), quorum }));
        summary[v.verdict]++;
        const plan = M.length ? mirrorPlan({ canonical: v.canonical, mirrors: Object.fromEntries(x.mirrors.map((m) => [m.name, m.hash])) }) : null;
        if (plan) summary.mirrors_to_repair += plan.repair.length;
        objects.push({ path: p, verdict: v.verdict, canonical: v.canonical, by: v.by, agreeing: v.agreeing, minority: v.minority, missing: v.missing, ...(v.reason ? { reason: v.reason } : {}), ...(v.declared !== undefined ? { declared: v.declared } : {}), thirds: x.reads.map(publicRead), ...(M.length ? { mirrors: x.mirrors.map((m) => publicMirror(m, v.canonical)) } : {}) });
      }
      return { prefix: d.prefix, quorum, objects, summary, unavailable: d.unavailable, rejected: d.rejected };
    },
    /** → { prefix, repaired: [{ path, third, member, from } | { path, mirror, from }], refused: [{ path, verdict?, third?, member?, mirror?, reason, class? }], summary, unavailable, rejected } — DISPUTED and LOST objects are never written, on any side or mirror; a mirror is never the source */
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
        // the mirrors: rewritten FROM the triangle's canonical bytes (x.bytes come from a side), never the reverse
        const plan = mirrorPlan({ canonical: x.canonical, mirrors: Object.fromEntries(x.mirrors.map((m) => [m.name, m.hash])) });
        for (const m of M) {
          if (!plan.repair.includes(m.name)) continue;
          try { await m.put(p, Buffer.from(x.bytes)); repaired.push({ path: p, mirror: m.name, from: x.from }); } catch (e) {
            refused.push({ path: p, mirror: m.name, reason: 'the mirror refused the rewrite', class: e?.code ?? 'put_failed' });
          }
        }
      }
      return { prefix: d.prefix, repaired, refused, summary: { objects: d.paths.length, repaired: repaired.length, refused: refused.length }, unavailable: d.unavailable, rejected: d.rejected };
    },
    /** read-only, for the Reserve's `forgotten` receipt: what each MIRROR holds under a prefix → [{ mirror, place, objects }] — the triangle's sides are not asked (they are never anyone's to wipe) */
    async mirrorsHolding(prefix = '') {
      const pre = validateStoragePrefix(prefix);
      const out = [];
      for (const m of M) {
        let objects = null; let place = null;
        try { objects = (await m.list(pre)).length; } catch { objects = null; }
        try { const p = typeof m.place === 'function' ? await m.place() : null; place = p && typeof p.id === 'string' ? p.id : null; } catch { place = null; }
        out.push({ mirror: m.name, place, objects, note: 'the owner\'s working copy: noise now — wipe it by hand to save money; the kit holds no deletion verb (law L5)' });
      }
      return out;
    },
    // test affordances (not part of the adapter contract): the normalized sides in read order, the mirrors, the roles
    _thirds: T.map((t) => ({ third: t.third, members: t.members })),
    _mirrors: [...M],
    _roles: roles,
  };
  return self;
}
