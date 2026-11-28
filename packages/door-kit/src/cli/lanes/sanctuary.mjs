// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana sanctuary init | keys | register | status | rest | wake | drill   and   ohana failover --to <runtime> — wired to packages/reserve (and capsule-core).
//   init      creates the owner's key files (0600, under sanctuary/keys/, never printed) and registers the agents of this door (= keys + register)
//   register  registers agents/<slug>/ in the Reserve. THE PUBLIC PACK IS MAPPED INTO THE RESERVE'S SANDBOX LAYOUT BY ONE FUNCTION —
//             deriveSandbox() in src/kit/sandbox.mjs (SOUL.md agent.yaml fork.json BOOT.md NOTICE → core/…; project-packs/<door>/ derived) — never by hand
//   keys      creates the keys if they are missing and shows the PUBLIC keys only
//   status    the state of every agent, and the last restore that a drill actually verified
//   rest      snapshot → copies → clean-host restore drill → (owner-approved) reclaim → a signed receipt;   wake: the owner wakes an agent;   drill: a clean-host restore drill
//   failover  restore the agent on another runtime of sanctuary.runtimes (a laptop, any OpenAI-compatible server): the blackout button
// Secrets never travel in argv: keys are files, a passphrase is a file (--passphrase-file). Nothing here deploys, publishes or spends.
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, resolve, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { usage, refuse, CliError } from '../args.mjs';
import { loadProject, loadPackDir, packageDir, privateDir, assertPrivateLayout } from '../io.mjs';
import { requireProject, resolveRoot, refresh, failFromBuild, registryChains, ensureGitignore } from '../project.mjs';
import { validateConfig, webPath, hostOf } from '../../kit/config.mjs';
import { jsonText } from '../../kit/agents.mjs';
import { deriveSandbox } from '../../kit/sandbox.mjs';
import { normalizeRel, capsulePathProblem } from '../../kit/path.mjs';
import { EXIT } from '../../kit/constants.mjs';

const VALUE = new Set(['dir', 'agent', 'passphrase-file', 'approve-reclaim', 'door', 'face', 'project', 'hydrate', 'session', 'to']);
const BOOL = new Set(['json', 'help', 'dry-run', 'check', 'blackout']);
const imp = async (pkg, rel) => import(pathToFileURL(join(packageDir(), '..', pkg, 'src', rel)).href);

function parse(argv) {
  const pos = []; const f = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h') { f.help = true; continue; }
    if (a === '-C') { f.dir = argv[++i]; continue; }
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const eq = a.indexOf('='); const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
    if (BOOL.has(name)) { f[name] = true; continue; }
    if (!VALUE.has(name)) throw usage('unknown option --' + name);
    const val = eq > 0 ? a.slice(eq + 1) : argv[++i];
    if (val === undefined) throw usage('--' + name + ' needs a value');
    f[name] = val;
  }
  return { pos, f };
}

/** The Reserve package and its capsule bridge (exit 2 with a plain sentence while they are not built). */
export async function loadReservePackage() {
  try { return { R: await imp('reserve', 'index.mjs'), bridge: await imp('reserve', 'capsule-bridge.mjs') }; }
  catch (e) { throw new CliError(EXIT.USAGE, 'package reserve is not built yet — `ohana sanctuary` needs it (see docs/STATUS.md)'); }
}

/**
 * Put a Reserve together: the built-in "local" runtime plus the configured ones, every one on the SAME sandbox root (<dir>/sanctuary/sandboxes —
 * a restore is always into a NEW generation of one folder; the Reserve refuses a runtime with another root), and one fs copy per storage root.
 * `keyBase` anchors a runtime's key_file (a relative path of the project).
 */
export function assembleReserve({ R, bridge, dir, keys, storageRoots, runtimeDefs = [], keyBase }) {
  const sandboxRoot = join(dir, 'sanctuary', 'sandboxes');
  const runtimes = { local: R.createLocalRuntime({ sandboxRoot, scan: bridge.scanForSecrets }) };
  for (const rt of runtimeDefs) {
    if (rt.adapter === 'local') runtimes[rt.name] = R.createLocalRuntime({ sandboxRoot, scan: bridge.scanForSecrets, ...(rt.label ? { publicLabel: rt.label } : {}) });
    else runtimes[rt.name] = R.createOpenAIRuntime({ sandboxRoot, baseUrl: rt.base_url, model: rt.model, auth: rt.key_file ? 'bearer' : 'none', apiKeyFile: rt.key_file ? resolve(keyBase, normalizeRel(rt.key_file)) : null, allowNonLoopback: rt.allow_non_loopback === true, ...(rt.prices ? { prices: rt.prices } : {}), allowUnpriced: rt.allow_unpriced === true || (!rt.prices && /^http:\/\/(?:127\.0\.0\.1|localhost)/.test(rt.base_url)), ...(rt.label ? { publicLabel: rt.label } : {}) });
  }
  return R.createReserve({ dir, ownerKeys: keys.ownerKeys, refKey: keys.refKey, runtimes, storage: storageRoots.map((r, i) => R.createFsStorage({ root: r, name: 'fs-' + (i + 1) })) });
}

/**
 * Open this door's Reserve: the owner's keys (files), the configured storage copies, and every runtime of sanctuary.runtimes (plus the built-in "local").
 * `needKeys: false` only loads the package (used by `keys`/`init` before the keys exist).
 */
export async function openReserve(root, cfg, { passphraseFile, needKeys = true } = {}) {
  const { R, bridge } = await loadReservePackage();
  if (normalizeRel(cfg.sanctuary.dir) !== 'sanctuary') throw usage('the Reserve keeps its state under sanctuary/ — set sanctuary.dir to "sanctuary" in ohana.config.json');
  if (!cfg.sanctuary.enabled) throw usage('sanctuary.enabled is false in ohana.config.json');
  assertPrivateLayout(root, cfg);   // DOOR-1: no link anywhere in the private tree (a checkout can ship `sanctuary -> assets`) — before a key is read or written
  const pf = passphraseFile ? resolve(root, passphraseFile) : undefined;
  if (!needKeys) return { R, reserve: null, pf, keys: null };
  if (!existsSync(join(root, 'sanctuary', 'keys'))) throw usage('no owner keys yet (sanctuary/keys/ does not exist) — run `ohana sanctuary init` first; the keys are created as files, 0600, and never printed');
  const keys = await R.loadKeys(root, { passphraseFile: pf });
  const reserve = assembleReserve({ R, bridge, dir: root, keys, storageRoots: cfg.sanctuary.storage.map((s) => resolve(root, normalizeRel(s.root))), runtimeDefs: cfg.sanctuary.runtimes || [], keyBase: root });
  return { R, reserve, pf, keys };
}

/** The Reserve's public view as the file the door publishes (safe by construction; `ohana doctor` re-checks it). */
export const publicViewFile = (cfg, reserve) => new Map([[webPath(cfg, '.well-known/ohana-reserve.json'), jsonText(reserve.publicView())]]);

/**
 * Register the door's agents in the Reserve. Each public pack is mapped by deriveSandbox() (the ONE place), staged privately under
 * sanctuary/staging/<slug>/ (or `stageRoot`, an absolute folder) for the Reserve to copy into its sandbox, and the stage is removed.
 * → { registered, known, notes[] }
 */
export async function registerAgents(root, cfg, reserve, { only, stageRoot, minCopies } = {}) {
  const known = new Set(reserve.list().map((e) => e.slug));
  const notes = []; let registered = 0;
  const facts = { door: hostOf(cfg.site.origin), siteName: cfg.site.name, origin: cfg.site.origin, ownerName: cfg.owner.name, contact: cfg.owner.contact };
  for (const a of cfg.agents) {
    if (only && a.slug !== only) continue;
    if (known.has(a.slug)) continue;
    let pack; let unread = [];
    const packAbs = privateDir(root, normalizeRel(a.pack));   // DOOR-1: a pack folder that is itself a link is refused (exit 3), never read
    try { if (packAbs) { const lp = loadPackDir(packAbs); pack = lp.files; unread = lp.skipped; } else pack = null; } catch (e) { pack = null; }
    if (!pack || pack.size === 0) { notes.push('agent ' + a.slug + ' has no pack at ' + a.pack + '/ yet — run `ohana agent new ' + a.slug + '`'); continue; }
    const sb = deriveSandbox(pack, facts);
    if (sb.missingRequired.length) { notes.push('agent ' + a.slug + ': the pack lacks ' + sb.missingRequired.join(', ') + ' — nothing was registered (an agent without a soul does not start; without its lineage it is not registered)'); continue; }
    let fork; try { fork = JSON.parse(pack.get('fork.json')); } catch (e) { notes.push('agent ' + a.slug + ': fork.json is not valid JSON — nothing was registered'); continue; }
    const stage = join(stageRoot || privateDir(root, 'sanctuary/staging', { create: true }), a.slug);   // DOOR-1: a linked staging folder would make the next line delete outside the project
    rmSync(stage, { recursive: true, force: true });
    for (const [p, c] of sb.files) {
      // L4, defence in depth: deriveSandbox never maps a name with a dot-segment, an empty segment, a backslash or a control character — and a stager never trusts that: the target stays inside the stage
      const target = join(stage, p);
      if (capsulePathProblem(p) || !target.startsWith(stage + sep)) { rmSync(stage, { recursive: true, force: true }); throw refuse('refused: "' + p.slice(0, 80) + '" would leave the staging folder — nothing was registered'); }
      mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, c);
    }
    try {
      await reserve.register({ slug: a.slug, name: a.name, emoji: a.emoji, role: 'door steward', born: fork.born, lineage: fork.lineage, faces: [a.face], doors: [facts.door], srcDir: stage, policy: { rest: { idle_s: cfg.sanctuary.rest.idle_s, min_copies: minCopies ?? cfg.sanctuary.rest.min_copies } } });
    } finally { rmSync(stage, { recursive: true, force: true }); }
    registered++;
    for (const u of unread) notes.push('agent ' + a.slug + ': ' + u + ' was not read, so it is not in the Reserve');
    if (sb.missing.length) notes.push('agent ' + a.slug + ': the pack has no ' + sb.missing.join(', ') + ' (optional; registered without)');
    if (sb.derived.length) notes.push('agent ' + a.slug + ': derived ' + sb.derived.join(', ') + ' (the public facts of this door; the pack had no project pack)');
    for (const s of sb.skipped) notes.push('agent ' + a.slug + ': ' + s.path + ' is not part of the Reserve layout (' + s.reason + ')');
  }
  return { registered, known: known.size, notes };
}

export async function cmdSanctuary(argv, ctx) {
  const { pos, f } = parse(argv);
  const [sub] = pos;
  if (f.help || !sub) { ctx.line(HELP); return f.help ? EXIT.OK : EXIT.USAGE; }
  if (!['init', 'keys', 'register', 'status', 'rest', 'wake', 'drill'].includes(sub)) throw usage('unknown sanctuary command "' + sub + '" (try: init, keys, register, status, rest, wake, drill)');
  const root = resolveRoot(ctx, f.dir);
  const raw = requireProject(root);
  const v = validateConfig(raw, { chains: registryChains() });
  if (!v.ok) failFromBuild(v);
  const cfg = v.config;
  const say = (human, data) => ctx.line(f.json ? JSON.stringify(data) : human);
  const need = () => { if (!f.agent) throw usage('--agent <slug> is required'); return f.agent; };

  try {
    if (sub === 'keys' || sub === 'init') {
      const { R, pf } = await openReserve(root, cfg, { passphraseFile: f['passphrase-file'], needKeys: false });
      if (ensureGitignore(root, cfg)) ctx.line(ctx.paint('dim', '· .gitignore now lists the private places (/sanctuary, /bell/.hub-key …) — before any key exists'));
      const k = await R.initKeys(root, { passphraseFile: pf });
      say((k.created ? 'created' : 'already there') + ': owner public key ' + k.ownerKeys.publicKey + ' · recovery public key ' + k.ownerKeys.recoveryPublicKey + ' (the secret halves stay in sanctuary/keys/, mode 0600 — back them up: lose every key and the memory is gone)', { created: k.created, owner_public_key: k.ownerKeys.publicKey, recovery_public_key: k.ownerKeys.recoveryPublicKey });
      if (sub === 'keys') return EXIT.OK;
    }
    const { reserve } = await openReserve(root, cfg, { passphraseFile: f['passphrase-file'] });
    if (sub === 'init' || sub === 'register') {
      if (sub === 'register' && f.agent && !cfg.agents.some((a) => a.slug === f.agent)) throw usage('agent "' + f.agent + '" is not on this door — add it first (`ohana agent new ' + f.agent + '` or `ohana agent adopt <pack>`)');
      const r = await registerAgents(root, cfg, reserve, { only: sub === 'register' ? f.agent : undefined });
      for (const n of r.notes) ctx.line(ctx.paint('yellow', 'note') + ' ' + n);
      ctx.line(r.registered + ' agent(s) registered in the Reserve; ' + r.known + ' already there');
      if (sub === 'register' && f.agent && !reserve.list().some((e) => e.slug === f.agent)) throw new CliError(EXIT.CHECK, 'agent "' + f.agent + '" was not registered (see the notes above)');
      return refresh(ctx, root, raw, { extra: publicViewFile(cfg, reserve), flags: {}, verb: 'sanctuary ' + sub });
    }
    if (sub === 'status') {
      const list = reserve.list().filter((e) => !f.agent || e.slug === f.agent);
      say(list.map((e) => e.slug + '\t' + e.state + '\tlast verified restore: ' + (e.last_restore_verified_at ?? 'never')).join('\n') || '(no agents registered — run `ohana sanctuary init`)', list.map((e) => ({ slug: e.slug, state: e.state, last_restore_verified_at: e.last_restore_verified_at })));
      return EXIT.OK;
    }
    let code = EXIT.OK;
    if (sub === 'rest') {
      const r = await reserve.rest(need(), { approveReclaim: f['approve-reclaim'] ? { scope: f['approve-reclaim'] } : undefined });
      say(r.type + ' #' + r.seq + ' · copies ok ' + r.copies.filter((c) => c.ok).length + '/' + r.copies.length + (r.reclaim ? ' · reclaimed ' + r.reclaim.bytes + ' bytes' : ''), { type: r.type, seq: r.seq, id: r.id });
      code = r.type === 'rested' ? EXIT.OK : EXIT.CHECK;
    } else if (sub === 'wake') {
      const hydrate = f.hydrate || 'full';
      const req = reserve.makeWakeRequest({ agent: need(), from: { kind: 'owner', id: 'cli' }, door: f.door ?? null, face: f.face ?? null, project: f.project ?? null, hydrate, session: f.session ?? null });
      const r = await reserve.wake(req);
      say((r.already_active ? 'already awake' : 'woke') + ' (' + hydrate + ')' + (r.receipt ? ' · receipt #' + r.receipt.seq : ''), { already_active: Boolean(r.already_active), receipt: r.receipt ? { seq: r.receipt.seq, id: r.receipt.id } : null });
    } else if (sub === 'drill') {
      const r = await reserve.drill(need());
      say('drill ' + (r.drill && r.drill.ok ? 'passed' : 'FAILED') + ' (#' + r.seq + ')', { type: r.type, seq: r.seq, ok: !!(r.drill && r.drill.ok) });
      code = r.drill && r.drill.ok ? EXIT.OK : EXIT.CHECK;
    }
    const wrote = await refresh(ctx, root, raw, { extra: publicViewFile(cfg, reserve), flags: {}, verb: 'sanctuary ' + sub });
    return code || wrote;
  } catch (e) { throw await asCliError(e); }
}

/** ohana failover --to <runtime> --agent <slug> [--hydrate core|project|full] [--project project:<door>] [--blackout] */
export async function cmdFailover(argv, ctx) {
  const { pos, f } = parse(argv);
  if (f.help) { ctx.line(HELP); return EXIT.OK; }
  if (pos.length) throw usage('failover takes options only (--to <runtime> --agent <slug>)');
  const root = resolveRoot(ctx, f.dir);
  const raw = requireProject(root);
  const v = validateConfig(raw, { chains: registryChains() });
  if (!v.ok) failFromBuild(v);
  const cfg = v.config;
  if (!f.to) throw usage('--to <runtime> is required (a name from sanctuary.runtimes in ohana.config.json, or "local")');
  if (!f.agent) throw usage('--agent <slug> is required');
  const names = ['local', ...(cfg.sanctuary.runtimes || []).map((r) => r.name)];
  if (!names.includes(f.to)) throw usage('no runtime "' + f.to + '" in sanctuary.runtimes (known: ' + names.join(', ') + ')');
  const hydrate = f.hydrate || 'project';
  if (!['core', 'project', 'full'].includes(hydrate)) throw usage('--hydrate must be core, project or full');
  const project = hydrate === 'project' ? (f.project || 'project:' + hostOf(cfg.site.origin)) : null;
  try {
    const { reserve } = await openReserve(root, cfg, { passphraseFile: f['passphrase-file'] });
    // Each command opens its own Reserve, so an awake agent has no live handle to ask "are you healthy?": the graceful path is therefore made
    // explicit here — rest first (snapshot, copies, drill: nothing is lost), then restore on the other runtime. `--blackout` skips the rest and
    // restores from the LAST capsule (the Reserve counts what was not in it).
    let rested = null;
    if (reserve.state(f.agent) === 'active' && !f.blackout) {
      rested = await reserve.rest(f.agent);
      if (rested.type !== 'rested') throw new CliError(EXIT.CHECK, 'the agent could not rest cleanly before the switch (' + rested.type + ') and nothing was changed — if its host is gone, `--blackout` restores it from the last capsule instead');
    }
    const r = await reserve.failover(f.agent, { toRuntime: f.to, hydrate, project, graceful: false });
    const fo = r.receipt && r.receipt.detail && r.receipt.detail.failover;
    const beacon = reserve.beacon().agents.find((b) => b.thinking_on);
    const how = rested ? 'graceful (rested first: nothing lost)' : fo && fo.mode === 'blackout' ? 'blackout (restored from the last capsule)' : 'the agent was resting';
    const line = 'failover #' + (r.receipt ? r.receipt.seq : '?') + ' · ' + how + ' · ' + (fo ? fo.from_runtime + ' → ' + f.to : '→ ' + f.to) + (fo && fo.unsnapshotted_growth_events ? ' · ' + fo.unsnapshotted_growth_events + ' growth event(s) were not in the last capsule' : '') + (beacon ? ' · the door now says: thinking on ' + beacon.thinking_on : '');
    ctx.line(f.json ? JSON.stringify({ receipt: r.receipt ? { seq: r.receipt.seq, id: r.receipt.id, type: r.receipt.type } : null, mode: rested ? 'graceful' : fo && fo.mode, from: fo && fo.from_runtime, to: f.to, unsnapshotted_growth_events: fo ? fo.unsnapshotted_growth_events : null }) : line);
    const extra = publicViewFile(cfg, reserve);
    await reserve.close().catch(() => {});
    return refresh(f.json ? { ...ctx, line: () => {} } : ctx, root, raw, { extra, flags: {}, verb: 'failover' });
  } catch (e) { throw await asCliError(e); }
}

/** Reserve errors → exit codes: a law (keys, reclaim approval, paths, owner) is 3, everything else a failed operation (1). */
export async function asCliError(e) {
  if (e instanceof CliError) return e;
  const R = await imp('reserve', 'index.mjs').catch(() => null);
  if (R && e instanceof R.ReserveError) {
    const law = ['key_perms', 'key_missing', 'keys_exist', 'keys_incomplete', 'reclaim_not_approved', 'reclaim_not_allowed', 'bad_approval', 'reclaim_refused', 'path_escape', 'owner_mismatch', 'network_off'].includes(e.code);
    const plain = {
      no_capsule: 'this agent has no capsule yet — rest it once first (`ohana sanctuary rest --agent <slug>`), then fail over',
      unknown_agent: 'no such agent in this Reserve — `ohana sanctuary status` lists them, `ohana sanctuary register` adds one',
      not_failoverable: e.message,
    }[e.code];
    return new CliError(law ? EXIT.LAW : EXIT.CHECK, (law ? 'refused: ' : '') + e.code + ': ' + (plain || e.message));
  }
  return e;
}

const HELP = `ohana sanctuary init [--passphrase-file F]      create the owner's keys (0600, never printed) and register this door's agents in the Reserve
ohana sanctuary register [--agent a]            register agents/<slug>/ — the public pack is mapped into the Reserve's sandbox layout by ONE function (core/SOUL.md, core/agent.yaml, core/fork.json, core/BOOT.md, core/NOTICE, project-packs/<door>/…)
ohana sanctuary keys                            create the keys if missing; show the PUBLIC keys only
ohana sanctuary status [--agent a] [--json]     awake · resting · …; "last verified restore" only ever comes from a passing drill
ohana sanctuary rest --agent a [--approve-reclaim synthetic-sandbox]     snapshot → every copy → clean-host restore drill → signed receipt (nothing is reclaimed without the owner's approval)
ohana sanctuary wake --agent a [--hydrate core|project|full] [--door d --face f --project project:x]
ohana sanctuary drill --agent a                 restore the latest capsule into a clean folder and run the probes
ohana failover --to <runtime> --agent a [--hydrate core|project|full] [--project project:<door>] [--blackout]     restore the agent on another runtime of sanctuary.runtimes (the blackout button)
  Keys are files, never argv. Lose every key and the memory is gone — keep a recovery copy. The public view is written to .well-known/ohana-reserve.json (safe to publish).`;
