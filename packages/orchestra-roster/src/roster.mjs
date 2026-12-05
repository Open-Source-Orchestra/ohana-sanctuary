// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Orchestra roster — who holds a seat `<slug>.<parent>`, given by the parent name's owner. A seat is a signed, hash-linked receipt (the Reserve's
// `ohana-receipt/0.1` pattern: id = sha256(canonical(without id, sig)), sig = Ed25519 over a domain prefix ‖ canonical(with id), by the OWNER key of the
// sanctuary keys). Pure functions: nothing here reads a disk, signs a transaction or talks to a network. Fail closed: a bad slug, a duplicate seat, an address
// without its EIP-55 checksum, a receipt that does not verify ⇒ a RangeError with a plain reason, never a half-written roster.
// The parent name is the OWNER'S (`owner.ens` of their door; law L21: forks pay themselves — this file names no owner).
import { canonicalize } from '../../capsule-core/src/canonical.mjs';
import { signDetached, verifyDetached, publicKeyOf } from '../../capsule-core/src/keys.mjs';
import { b64u } from '../../capsule-core/src/bytes.mjs';
import { createHash } from 'node:crypto';
import { isAddress, toChecksumAddress } from '../../gift-rail/src/address.mjs';
import { checkName } from '../../ens-names/src/names.mjs';

export const ROSTER_SPEC = 'ohana-orchestra-roster/0.1';
export const SEAT_SPEC = 'ohana-seat/0.1';
export const PUBLIC_SPEC = 'ohana-orchestra-public/0.1';
/** a seat's slug: lower-case a–z, 0–9 and "-", 1–32 characters, no leading or trailing "-" (the label of `<slug>.<parent>`) */
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
export const PARENT_RE = /^(?:[a-z0-9-]{1,63}\.)+eth$/;
const SIG_PREFIX = Buffer.from(SEAT_SPEC + '/sig\n', 'utf8');
const SEAT_FIELDS = ['spec', 'seq', 'slug', 'name', 'addr', 'named_at', 'agents', 'prev', 'signer', 'id', 'sig'];
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const HEX64 = /^[0-9a-f]{64}$/;
const B64U_RE = /^[A-Za-z0-9_-]+$/;
const MAX_AGENTS = 2; // the even gift funds "their first two agents' compute" (GIFT-0.01-SPEC §1, 3 Dec 2026) — more are not refused as agents, they are refused as funded slots

const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');
const refuse = (m) => new RangeError('orchestra-roster: ' + m);

/** { ok, reason } for a slug. */
export function checkSlug(slug) {
  if (typeof slug !== 'string') return { ok: false, reason: 'a slug is a string' };
  if (slug.length > 32) return { ok: false, reason: 'a slug is at most 32 characters (got ' + slug.length + ')' };
  if (!SLUG_RE.test(slug)) return { ok: false, reason: 'a slug is lower-case a–z, 0–9 and "-", never starting or ending with "-"' };
  return { ok: true };
}
/** { ok, reason, addr } for an address: EIP-55 checksummed, never all-lower-case (that carries no checksum). */
export function checkAddr(addr) {
  if (typeof addr !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(addr)) return { ok: false, reason: 'an address is 0x + 40 hex characters' };
  if (!isAddress(addr, { requireChecksum: true })) return { ok: false, reason: 'the address does not carry its EIP-55 checksum (all-lower-case carries none) — paste it as your wallet shows it' };
  return { ok: true, addr: toChecksumAddress(addr) };
}
export function checkParent(parent) {
  if (typeof parent !== 'string' || !PARENT_RE.test(parent)) return { ok: false, reason: 'the parent is a lower-case ENS name ending in .eth (your own — owner.ens)' };
  const c = checkName(parent);
  return c.ok ? { ok: true, parent: c.name } : c;
}
function checkAgents(agents) {
  if (agents === undefined) return [];
  if (!Array.isArray(agents)) throw refuse('agents is a list of slugs');
  const out = [];
  for (const a of agents) { const c = checkSlug(a); if (!c.ok) throw refuse('agent "' + String(a).slice(0, 40) + '": ' + c.reason); if (out.includes(a)) throw refuse('agent "' + a + '" is listed twice'); out.push(a); }
  if (out.length > MAX_AGENTS) throw refuse('the even gift funds the compute of at most ' + MAX_AGENTS + ' agents per seat (GIFT-0.01-SPEC §1); list at most ' + MAX_AGENTS);
  return out;
}

/** An empty roster for one parent name, signed by one owner key (b64u public). */
export function emptyRoster({ parent, signer }) {
  const p = checkParent(parent); if (!p.ok) throw refuse(p.reason);
  if (typeof signer !== 'string' || signer.length !== 43 || !B64U_RE.test(signer)) throw refuse('signer is the owner\'s Ed25519 public key (43 base64url characters)');
  return { spec: ROSTER_SPEC, parent: p.parent, signer, seats: [] };
}

const withoutIdSig = (r) => { const { id: _i, sig: _s, ...rest } = r; return rest; };
const withoutSig = (r) => { const { sig: _s, ...rest } = r; return rest; };
const sigMessage = (withId) => Buffer.concat([SIG_PREFIX, canonicalize(withId)]);

/**
 * Give a seat: returns a NEW roster with the seat appended (the input is not touched). `secretKey` is the owner's Ed25519 private KeyObject (from the sanctuary keys);
 * its public key must equal the roster's signer. `now` is an RFC 3339 UTC second. Refuses a bad slug, a duplicate slug or address, a non-checksummed address, more than
 * two agents, a key that is not the roster's signer. Nothing is sent anywhere: the on-chain name is the owner's wallet's work (see calldata.mjs).
 */
export function addSeat(roster, { slug, addr, agents, now }, secretKey) {
  assertRosterShape(roster);
  const s = checkSlug(slug); if (!s.ok) throw refuse('slug "' + String(slug).slice(0, 40) + '": ' + s.reason);
  const a = checkAddr(addr); if (!a.ok) throw refuse(a.reason);
  if (!ISO_RE.test(String(now))) throw refuse('now must be an RFC 3339 UTC second (YYYY-MM-DDTHH:MM:SSZ)');
  const ag = checkAgents(agents);
  if (roster.seats.some((x) => x.slug === slug)) throw refuse('"' + slug + '" already holds a seat (one seat per name)');
  if (roster.seats.some((x) => x.addr.toLowerCase() === a.addr.toLowerCase())) throw refuse('the address ' + a.addr + ' already holds a seat as "' + roster.seats.find((x) => x.addr.toLowerCase() === a.addr.toLowerCase()).slug + '" (one seat per wallet)');
  if (publicKeyOf(secretKey) !== roster.signer) throw refuse('this key is not the roster\'s signer — the roster is signed by one owner key');
  const name = slug + '.' + roster.parent;
  const nc = checkName(name); if (!nc.ok) throw refuse(nc.reason);
  const last = roster.seats[roster.seats.length - 1] || null;
  const body = { spec: SEAT_SPEC, seq: roster.seats.length + 1, slug, name, addr: a.addr, named_at: String(now), agents: ag, prev: last ? last.id : null, signer: roster.signer };
  const id = sha256Hex(canonicalize(body));
  const withId = { ...body, id };
  const seat = { ...withId, sig: signDetached(secretKey, sigMessage(withId)) };
  return { ...roster, seats: [...roster.seats, seat] };
}

function assertRosterShape(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw refuse('the roster is not an object');
  if (r.spec !== ROSTER_SPEC) throw refuse('unknown roster spec');
  const p = checkParent(r.parent); if (!p.ok) throw refuse(p.reason);
  if (typeof r.signer !== 'string' || r.signer.length !== 43) throw refuse('roster.signer malformed');
  if (!Array.isArray(r.seats)) throw refuse('roster.seats is a list');
}

/**
 * Verify a roster against the owner key the caller NAMES (`ownerPub`, b64u) — law L22: a trust anchor by default. Returns { ok, trusted, problems[], count }.
 * Every seat: exact fields, spec, seq = position, name = slug.parent, checksummed address, id recomputed, signature by the named key, prev links the chain,
 * no duplicate slug or address. `ok` is false on the first lie; `trusted` is true only when every signature is by the named key.
 */
export function verifyRoster(roster, { ownerPub } = {}) {
  const problems = [];
  if (typeof ownerPub !== 'string' || ownerPub.length !== 43 || !B64U_RE.test(ownerPub)) return { ok: false, trusted: false, problems: ['owner-untrusted: pass the owner public key you trust ({ ownerPub }) — a roster is never checked against whoever signed it'], count: 0 };
  try { assertRosterShape(roster); } catch (e) { return { ok: false, trusted: false, problems: [e.message], count: 0 }; }
  if (roster.signer !== ownerPub) problems.push('the roster names a signer that is not the owner key you trust');
  const slugs = new Set(); const addrs = new Set();
  let prev = null; let trusted = problems.length === 0;
  roster.seats.forEach((s, i) => {
    const at = 'seat ' + (i + 1) + (s && s.slug ? ' (' + String(s.slug).slice(0, 40) + ')' : '');
    if (!s || typeof s !== 'object' || Array.isArray(s)) { problems.push(at + ': not an object'); trusted = false; return; }
    const keys = Object.keys(s);
    for (const k of keys) if (!SEAT_FIELDS.includes(k)) problems.push(at + ': unknown field "' + k + '"');
    for (const k of SEAT_FIELDS) if (!(k in s)) problems.push(at + ': missing field "' + k + '"');
    if (problems.length) { trusted = false; return; }
    if (s.spec !== SEAT_SPEC) problems.push(at + ': unknown seat spec');
    if (s.seq !== i + 1) problems.push(at + ': seq ' + s.seq + ' is not its position ' + (i + 1));
    const sc = checkSlug(s.slug); if (!sc.ok) problems.push(at + ': ' + sc.reason);
    if (s.name !== s.slug + '.' + roster.parent) problems.push(at + ': name is not <slug>.<parent>');
    const ac = checkAddr(s.addr); if (!ac.ok || ac.addr !== s.addr) problems.push(at + ': ' + (ac.reason || 'address not in its checksummed form'));
    if (!ISO_RE.test(s.named_at)) problems.push(at + ': named_at is not an RFC 3339 UTC second');
    try { checkAgents(s.agents); } catch (e) { problems.push(at + ': ' + e.message); }
    if (s.prev !== prev) problems.push(at + ': prev does not link the previous seat (the chain is broken)');
    if (s.signer !== ownerPub) { problems.push(at + ': signed by a key that is not the owner key you trust'); trusted = false; }
    if (!HEX64.test(s.id) || sha256Hex(canonicalize(withoutIdSig(s))) !== s.id) problems.push(at + ': id does not match the seat (the seat was altered)');
    if (!verifyDetached(ownerPub, sigMessage(withoutSig(s)), s.sig)) { problems.push(at + ': signature does not verify under the owner key'); trusted = false; }
    if (slugs.has(s.slug)) problems.push(at + ': duplicate slug'); slugs.add(s.slug);
    if (addrs.has(String(s.addr).toLowerCase())) problems.push(at + ': duplicate address'); addrs.add(String(s.addr).toLowerCase());
    prev = s.id;
  });
  return { ok: problems.length === 0, trusted: trusted && problems.length === 0, problems, count: roster.seats.length };
}

/** The public view (`/.well-known/ohana-orchestra.json`): the parent, the slugs and their count, when it was written. No addresses, no receipts, no keys. */
export function publicView(roster, { now }) {
  assertRosterShape(roster);
  if (!ISO_RE.test(String(now))) throw refuse('now must be an RFC 3339 UTC second');
  return { spec: PUBLIC_SPEC, parent: roster.parent, count: roster.seats.length, slugs: roster.seats.map((s) => s.slug), names: roster.seats.map((s) => s.name), updated_at: String(now), note: 'Seats in the Open Source Orchestra: each slug is a name under the parent, given by the parent\'s owner. Addresses are read from ENS, not from this file. Written by a machine, and it says so.' };
}

/** Parse a roster file's text: strict JSON, then the shape. */
export function parseRoster(text) {
  let v; try { v = JSON.parse(text); } catch { throw refuse('the roster file is not JSON'); }
  assertRosterShape(v);
  return v;
}
export const b64uPublic = (secretKey) => publicKeyOf(secretKey);
export { b64u };
