// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana artist add|list|verify|shares — a seat in the Orchestra: `<slug>.<owner.ens>`, given by the owner of the parent name (law L21: the parent is YOUR owner.ens,
// never a default of ours). `add` appends a signed seat to orchestra/roster.json (Ed25519 by the owner key of sanctuary/keys/, the Reserve's receipt pattern), rewrites
// the public view public/.well-known/ohana-orchestra.json (slugs + count, nothing private) and prints the UNSIGNED calldata the owner's wallet would sign — always a
// dry run of the chain part; this kit signs nothing, sends nothing, holds no key in argv (laws L1, L2, L19). `verify` checks the roster against the owner's PUBLIC key
// (law L22: a named trust anchor); `--live` adds a keyless read of every seat through two public RPCs that must agree (packages/ens-names) — never a write.
// `shares --amount` prints the even gift of one round over the roster (GIFT-0.01-SPEC §3, 3 Dec 2026; packages/orchestra-roster/src/shares.mjs).
import { pathToFileURL } from 'node:url';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseFlags, usage, refuse, CliError } from '../args.mjs';
import { packageDir, safeAbs, privateFile } from '../io.mjs';
import { requireProject, resolveRoot } from '../project.mjs';
import { validateConfig } from '../../kit/config.mjs';
import { EXIT } from '../../kit/constants.mjs';
import { siblingBuilt } from './lanes.mjs';

const SPEC = { bool: ['help', 'json', 'dry-run', 'live', 'v2'], string: ['dir', 'addr', 'agents', 'resolver', 'owner', 'subregistry', 'role-bitmap', 'expiry', 'key-file', 'amount', 'rotate', 'rpc'], alias: { '-h': 'help', '-C': 'dir' } };
export const ROSTER_PATH = 'orchestra/roster.json';
export const PUBLIC_PATH = 'public/.well-known/ohana-orchestra.json';
const KEY_PATH = 'sanctuary/keys/owner-ed25519.pkcs8';   // the Reserve's owner key (packages/reserve/src/keys.mjs KEY_FILES.owner) — a file the owner holds, 0600
const PUB_PATH = 'sanctuary/keys/owner-ed25519.pub';
const nowIso = (ctx) => (ctx.env && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(ctx.env.OHANA_NOW || '') ? ctx.env.OHANA_NOW : new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'));

async function roster() {
  if (!siblingBuilt('orchestra-roster', 'src/index.mjs')) throw usage('package orchestra-roster is not built here — nothing to do');
  return import(pathToFileURL(join(packageDir(), '..', 'orchestra-roster', 'src', 'index.mjs')).href);
}
function project(ctx, flags) {
  const root = resolveRoot(ctx, flags.dir);
  const raw = requireProject(root);
  const probe = validateConfig(raw);
  if (!probe.ok) throw usage('ohana.config.json does not validate: ' + (probe.errors && probe.errors[0] ? String(probe.errors[0].message || probe.errors[0]).slice(0, 160) : 'see ohana doctor'));
  const parent = probe.config.owner.ens;
  if (!parent) throw usage('owner.ens is not set in ohana.config.json — the kit names no owner for you (law L21: forks pay themselves). Set your own ENS name there; seats are <slug>.<owner.ens>.');
  return { root, config: probe.config, parent };
}
/** The owner's Ed25519 secret key, from a 0600 file under the project (never argv — law L2). `--key-file` is a path, read as such. */
async function ownerKey(root, flags) {
  const rel = flags['key-file'] || KEY_PATH;
  const abs = privateFile(root, rel);
  if (abs === null) throw usage('no owner key at ' + rel + ' — run `ohana sanctuary init` (the Reserve writes sanctuary/keys/), or name the file with --key-file');
  const mode = statSync(abs).mode & 0o777;
  if (mode & 0o077) throw refuse('refused: ' + rel + ' is readable by others (mode ' + mode.toString(8) + '); a key file is 0600. Nothing was read.');
  const K = await import(pathToFileURL(join(packageDir(), '..', 'capsule-core', 'src', 'keys.mjs')).href);
  let secretKey; try { secretKey = K.loadOwnerSecretKey(readFileSync(abs)); } catch { throw refuse('refused: ' + rel + ' is not an Ed25519 PKCS#8 key file'); }
  return { secretKey, publicKey: K.publicKeyOf(secretKey) };
}
/** The owner's PUBLIC key (the trust anchor of `verify`): the .pub file beside the secret key, or --key-file's public half. */
async function ownerPub(root, flags) {
  if (flags['key-file']) return (await ownerKey(root, flags)).publicKey;
  const abs = privateFile(root, PUB_PATH);
  if (abs === null) throw usage('no owner public key at ' + PUB_PATH + ' — the roster is verified against the key YOU name, never against whoever signed it (law L22)');
  return readFileSync(abs, 'utf8').trim();
}
function readRoster(R, root) {
  const abs = safeAbs(root, ROSTER_PATH);
  if (lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink()) throw refuse('refused: ' + ROSTER_PATH + ' is a symbolic link');
  if (!existsSync(abs)) return null;
  return R.parseRoster(readFileSync(abs, 'utf8'));
}
function writeJson(root, rel, value) {
  const abs = safeAbs(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = abs + '.tmp-' + process.pid;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o644 });
  renameSync(tmp, abs);
}

export async function cmdArtist(argv, ctx) {
  const [sub, ...rest] = argv;
  if (!sub || sub === '--help' || sub === '-h') { ctx.line(ARTIST_HELP); return EXIT.OK; }
  const { flags, positional } = parseFlags(rest, SPEC);
  if (flags.help) { ctx.line(ARTIST_HELP); return EXIT.OK; }
  if (sub === 'add') return add(flags, positional, ctx);
  if (sub === 'list') return list(flags, positional, ctx);
  if (sub === 'verify') return verify(flags, positional, ctx);
  if (sub === 'shares') return shares(flags, positional, ctx);
  throw usage('unknown artist command "' + String(sub).slice(0, 40) + '" (try: add, list, verify, shares)');
}

async function add(flags, positional, ctx) {
  if (positional.length !== 1) throw usage('artist add takes exactly one argument (<slug>)');
  const R = await roster();
  const slug = positional[0];
  const sc = R.checkSlug(slug); if (!sc.ok) throw usage('slug "' + slug.slice(0, 40) + '": ' + sc.reason);
  if (!flags.addr) throw usage('artist add needs --addr 0x… (the artist\'s PUBLIC wallet address, EIP-55 checksummed as their wallet shows it)');
  const ac = R.checkAddr(flags.addr); if (!ac.ok) throw usage(ac.reason);
  const agents = flags.agents === undefined ? [] : flags.agents.split(',').map((s) => s.trim()).filter(Boolean);
  const { root, parent } = project(ctx, flags);
  const key = await ownerKey(root, flags);
  const current = readRoster(R, root) || R.emptyRoster({ parent, signer: key.publicKey });
  if (current.parent !== parent) throw usage('the roster is for ' + current.parent + ' but owner.ens is ' + parent + ' — one roster per parent name');
  if (current.signer !== key.publicKey) throw refuse('refused: the roster was signed by another owner key; this key cannot append to it');
  const now = nowIso(ctx);
  let next;
  try { next = R.addSeat(current, { slug, addr: ac.addr, agents, now }, key.secretKey); } catch (e) { throw usage(String(e.message).replace(/^orchestra-roster: /, '')); }
  const seat = next.seats[next.seats.length - 1];
  const v = R.verifyRoster(next, { ownerPub: key.publicKey });
  if (!v.ok) throw new CliError(EXIT.CHECK, 'the roster did not verify after the append (' + v.problems[0] + ') — nothing was written');

  // the chain part: UNSIGNED calldata, printed as a dry run whatever the flags say — never sent (the owner of the parent name signs in their wallet)
  if (!flags.resolver) ctx.line('no --resolver: the wallet plan for ' + seat.name + ' needs the parent\'s resolver read at write time (`ohana-ens resolve ' + parent + '` shows it) — nothing is hard-coded, so no plan was printed. The seat is recorded; the name is not on chain until the owner signs.');
  else {
    let plan;
    try { plan = R.seatPlan({ parent, slug, addr: ac.addr, owner: flags.owner, resolver: flags.resolver, version: flags.v2 ? 'v2' : 'v1', subregistry: flags.subregistry, roleBitmap: flags['role-bitmap'] !== undefined ? BigInt(flags['role-bitmap']) : undefined, expiry: flags.expiry !== undefined ? BigInt(flags.expiry) : undefined }); }
    catch (e) { throw usage(String((e && e.message) || e).split('\n')[0].replace(/^(orchestra-roster|ens-names): /, '').slice(0, 300)); }
    ctx.line(R.dryRunText(plan));
    if (!flags.v2) ctx.line('A parent migrated to ENSv2 (the legacy registry shows owner 0x0 for it) needs --v2 --subregistry --role-bitmap --expiry, read and verified by the owner before signing.');
  }
  ctx.line('');
  if (flags['dry-run']) { ctx.line('dry run: seat ' + seat.name + ' → ' + seat.addr + ' (agents: ' + (agents.join(', ') || 'none') + ') would be seat ' + seat.seq + ' of ' + parent + '; nothing written.'); return EXIT.OK; }
  writeJson(root, ROSTER_PATH, next);
  writeJson(root, PUBLIC_PATH, R.publicView(next, { now }));
  ctx.line('seat ' + seat.seq + ': ' + seat.name + ' → ' + seat.addr + ' (agents: ' + (agents.join(', ') || 'none') + '), named ' + now + ', receipt ' + seat.id.slice(0, 16) + '… signed by the owner key');
  ctx.line('wrote ' + ROSTER_PATH + ' (' + next.seats.length + ' seat' + (next.seats.length === 1 ? '' : 's') + ') and ' + PUBLIC_PATH + ' (slugs + count only)');
  ctx.line('on chain: not read by this command — the owner of ' + parent + ' signs the transactions above in their wallet (or already has); `ohana artist verify --live` reads the name back through two public RPCs, keyless.');
  return EXIT.OK;
}

async function list(flags, positional, ctx) {
  if (positional.length) throw usage('artist list takes no argument');
  const R = await roster();
  const { root, parent } = project(ctx, flags);
  const r = readRoster(R, root);
  if (flags.json) { ctx.line(JSON.stringify(r ? R.publicView(r, { now: nowIso(ctx) }) : { parent, count: 0, slugs: [] })); return EXIT.OK; }
  if (!r || !r.seats.length) { ctx.line('no seat yet under ' + parent + ' (' + ROSTER_PATH + ' is ' + (r ? 'empty' : 'absent') + ')'); return EXIT.OK; }
  ctx.line(r.seats.length + ' seat' + (r.seats.length === 1 ? '' : 's') + ' under ' + r.parent + ':');
  for (const s of r.seats) ctx.line('  ' + String(s.seq).padStart(3) + '  ' + s.name.padEnd(40) + ' ' + s.addr + '  named ' + s.named_at + (s.agents.length ? '  agents: ' + s.agents.join(', ') : ''));
  return EXIT.OK;
}

async function verify(flags, positional, ctx) {
  if (positional.length) throw usage('artist verify takes no argument');
  const R = await roster();
  const { root, parent } = project(ctx, flags);
  const r = readRoster(R, root);
  if (!r) { ctx.line('no roster at ' + ROSTER_PATH + ' — nothing to verify (0 seats under ' + parent + ')'); return EXIT.OK; }
  const pub = await ownerPub(root, flags);
  const v = R.verifyRoster(r, { ownerPub: pub });
  const out = { parent: r.parent, count: v.count, ok: v.ok, trusted: v.trusted, problems: v.problems, publicView: null, live: null };
  // the public view must say exactly what the roster says
  const pabs = safeAbs(root, PUBLIC_PATH);
  if (existsSync(pabs)) { try { const p = JSON.parse(readFileSync(pabs, 'utf8')); const want = R.publicView(r, { now: p.updated_at || '1970-01-01T00:00:00Z' }); out.publicView = JSON.stringify({ ...p, updated_at: 0 }) === JSON.stringify({ ...want, updated_at: 0 }) ? 'matches' : 'DRIFTED'; if (out.publicView !== 'matches') out.problems.push(PUBLIC_PATH + ' does not say what the roster says (re-run artist add, or restore it)'); } catch { out.publicView = 'unreadable'; out.problems.push(PUBLIC_PATH + ' is not JSON'); } }
  else out.publicView = 'absent';
  if (flags.live && r.seats.length) {
    if (!siblingBuilt('ens-names', 'src/index.mjs')) throw usage('--live needs packages/ens-names');
    const E = await import(pathToFileURL(join(packageDir(), '..', 'ens-names', 'src', 'index.mjs')).href);
    const rpcs = flags.rpc ? flags.rpc.split(',') : undefined;
    const transport = E.liveTransport();
    out.live = [];
    for (const s of r.seats) {
      const res = await E.resolveSteward(s.name, { transport, ...(rpcs ? { rpcs } : {}) });
      const row = { name: s.name, verdict: res.verdict, blocks: res.rpcs.map((x) => x.block) };
      if (res.verdict === 'agree') { row.status = res.status; row.addr = res.addr; row.onChain = res.status === 'resolved' ? (String(res.addr).toLowerCase() === s.addr.toLowerCase() ? 'resolves to the seat\'s address' : 'RESOLVES TO ANOTHER ADDRESS') : 'not on chain yet (' + res.status + ')'; if (row.onChain.startsWith('RESOLVES TO ANOTHER')) out.problems.push(s.name + ' resolves to ' + res.addr + ', not to the seat\'s ' + s.addr); }
      else row.onChain = res.verdict === 'disagree' ? 'the two RPCs disagree (' + res.differs.join(', ') + ') — no value' : 'unavailable (' + (res.errors || []).join('; ').slice(0, 160) + ')';
      out.live.push(row);
    }
  }
  const ok = out.problems.length === 0;
  if (flags.json) ctx.line(JSON.stringify({ ...out, ok }));
  else {
    ctx.line((ok ? '[pass] ' : '[FAIL] ') + 'roster of ' + r.parent + ': ' + v.count + ' seat' + (v.count === 1 ? '' : 's') + ', ' + (v.trusted ? 'every receipt signed by the owner key you named, chain intact' : 'NOT trusted') + '; public view ' + out.publicView);
    for (const p of out.problems) ctx.line('  - ' + p);
    if (out.live) for (const l of out.live) ctx.line('  live ' + l.name + ': ' + l.onChain + ' (two RPCs, blocks ' + l.blocks.join(' / ') + ', verdict ' + l.verdict + ')');
    if (!flags.live) ctx.line('  the chain was not read (offline); --live reads every seat through two public RPCs that must agree, keyless');
  }
  return ok ? EXIT.OK : EXIT.CHECK;
}

async function shares(flags, positional, ctx) {
  if (positional.length) throw usage('artist shares takes no argument');
  if (flags.amount === undefined) throw usage('artist shares needs --amount <usdc> (the flow of one round, e.g. 10000 or 0.50)');
  const R = await roster();
  const { root } = project(ctx, flags);
  const r = readRoster(R, root) || { seats: [] };
  let g;
  try { g = R.evenGift(r, flags.amount, { rotate: flags.rotate !== undefined ? Number(flags.rotate) : 0 }); } catch (e) { throw usage(String(e.message).replace(/^orchestra-roster shares: /, '')); }
  if (flags.json) ctx.line(JSON.stringify(g, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  else ctx.line(R.sharesText(g));
  return EXIT.OK;
}

export const ARTIST_HELP = `ohana artist add <slug> --addr 0x… [--agents a,b] [--resolver 0x… [--owner 0x…] [--v2 --subregistry 0x… --role-bitmap N --expiry UNIX]] [--key-file F] [--dry-run] [-C dir]
ohana artist list [--json]  ·  ohana artist verify [--live [--rpc URL,URL]] [--json]  ·  ohana artist shares --amount <usdc> [--rotate N] [--json]
  A seat in the Orchestra is the name <slug>.<owner.ens> (owner.ens from YOUR ohana.config.json — never a default of ours), given by the owner of the parent name.
  add     appends a signed seat (Ed25519 by the owner key in sanctuary/keys/, hash-linked like the Reserve's receipts) to orchestra/roster.json, rewrites the public view
          public/.well-known/ohana-orchestra.json (slugs + count, nothing private) and, with --resolver, prints the UNSIGNED transactions the owner's wallet would sign:
          create the subname, set its address. Always a dry run of the chain part — this tool signs nothing and sends nothing. Refuses a bad slug (a–z0–9-, ≤ 32),
          a duplicate seat, an address without its EIP-55 checksum, more agents than the even gift funds (at most 2 agents).
  verify  checks every receipt against the owner PUBLIC key you hold (law L22) and the public view against the roster; --live reads each name through two public RPCs
          that must agree (keyless, read-only). exit 0 ok · 1 a problem.
  shares  the even gift of one round: 0.01 % of --amount split evenly over the seats, 70 % wallet / 30 % the compute of the first agent slots (at most 2 agents), in integers (GIFT-0.01-SPEC §3).`;
