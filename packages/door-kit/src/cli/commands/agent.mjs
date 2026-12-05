// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana agent adopt <pack-dir|slug> | new <slug> | name <slug> — put an agent on the door without ever breaking its lineage (law L14);
// `name` gives the pack its ENS field (<slug>.<owner.ens>) and prints the UNSIGNED calldata the owner's wallet would sign (packages/ens-names; always a dry run of the chain part).
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseFlags, usage, refuse, CliError } from '../args.mjs';
import { loadPackDir, loadProject } from '../io.mjs';
import { requireProject, resolveRoot, runBuild, failFromBuild, finish, today, isObj, surfacesExist } from '../project.mjs';
import { adoptAgentPack, newAgentPack, readIdentity, SLUG_RE, slugify } from '../../kit/agents.mjs';
import { deriveSandbox } from '../../kit/sandbox.mjs';
import { validateConfig, hostOf } from '../../kit/config.mjs';
import { EXIT } from '../../kit/constants.mjs';
import { cmdAgentName, AGENT_NAME_HELP } from './agent-name.mjs';

const SPEC = { bool: ['dry-run', 'check', 'help', 'exclude-flagged'], string: ['dir', 'as', 'slug', 'name', 'emoji'], alias: { '-h': 'help', '-C': 'dir' } };

function addAgentToConfig(raw, agent) {
  const agents = Array.isArray(raw.agents) ? raw.agents.map((a) => ({ ...a })) : [];
  if (agents.some((a) => a.slug === agent.slug)) return { raw, added: false };
  const first = agents.length === 0;
  agents.push({ slug: agent.slug, pack: 'agents/' + agent.slug, name: agent.name, emoji: agent.emoji, face: agent.slug, default: first });
  return { raw: { ...raw, agents }, added: true };
}

export async function cmdAgent(argv, ctx) {
  const [sub, ...rest] = argv;
  if (!sub || sub === '--help' || sub === '-h') { ctx.line(AGENT_HELP); return EXIT.OK; }
  if (sub === 'name') return cmdAgentName(rest, ctx);
  if (sub !== 'adopt' && sub !== 'new') throw usage('unknown agent command "' + sub + '" (try: adopt, new, name)');
  const { flags, positional } = parseFlags(rest, SPEC);
  if (flags.help) { ctx.line(AGENT_HELP); return EXIT.OK; }
  if (positional.length !== 1) throw usage('agent ' + sub + ' takes exactly one argument (' + (sub === 'new' ? '<slug>' : '<pack-dir|slug>') + ')');
  if (flags['dry-run'] && flags.check) throw usage('choose --dry-run or --check, not both');
  const root = resolveRoot(ctx, flags.dir);
  let raw = requireProject(root);
  const snapshot = loadProject(root);
  const probe = validateConfig(raw);
  if (!probe.ok) failFromBuild({ errors: probe.errors, refused: probe.refused });
  const config = probe.config;
  const extra = new Map();
  const notes = [];

  if (sub === 'new') {
    const slug = positional[0];
    if (!SLUG_RE.test(slug)) throw usage('the slug must be 2–24 characters of a–z, 0–9 and "-" (no leading or trailing "-")');
    const name = flags.name || slug.replace(/-/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
    const emoji = flags.emoji || config.site.emoji;
    if (config.agents.some((a) => a.slug === slug)) throw usage('agent "' + slug + '" is already configured');
    const dir = 'agents/' + slug;
    if ([...snapshot.files.keys()].some((k) => k.startsWith(dir + '/'))) throw refuse('refused: ' + dir + '/ already exists — a new agent never overwrites a soul or its lineage');
    for (const [p, c] of newAgentPack({ slug, name, emoji, ownerName: config.owner.name, siteName: config.site.name, born: today(ctx) })) extra.set(dir + '/' + p, c);
    raw = addAgentToConfig(raw, { slug, name, emoji }).raw;
    notes.push('created ' + dir + '/ (SOUL.md says plainly that ' + name + ' is a machine)');
  } else {
    const arg = positional[0];
    const asDir = resolve(ctx.cwd, arg);
    const onSecret = flags['exclude-flagged'] ? 'exclude' : 'fail';
    if (existsSync(asDir) && statSync(asDir).isDirectory()) {
      const { files: src, skipped } = loadPackDir(asDir);
      if (flags.as !== undefined && flags.slug !== undefined && flags.as !== flags.slug) throw usage('--as and --slug name the same thing (the slug this door gives the adopted agent); pass one of them');
      const asSlug = flags.as !== undefined ? flags.as : flags.slug;
      if (asSlug !== undefined && !SLUG_RE.test(asSlug)) throw usage('--as takes a slug of 2–24 characters of a–z, 0–9 and "-" (no leading or trailing "-")');
      const r = adoptAgentPack(src, { slug: asSlug, today: today(ctx), existing: snapshot.files, onSecret });
      if (!r.ok) throw new CliError(r.errors.some((e) => e.law) ? EXIT.LAW : EXIT.USAGE, 'agent adopt refused:\n' + r.errors.map((e) => '  ' + e.message).join('\n'));
      for (const [p, c] of r.files) extra.set(p, c);
      for (const n of r.notes) notes.push(n);
      for (const s of skipped) notes.push('not copied: ' + s);
      if (!r.already) {
        // the Reserve's sandbox layout is DERIVED from the pack by ONE rule (src/kit/sandbox.mjs); say what `ohana sanctuary register` will stage
        const pack = new Map();
        for (const [p, c] of r.files) if (p.startsWith('agents/' + r.slug + '/')) pack.set(p.slice(('agents/' + r.slug + '/').length), c);
        const sb = deriveSandbox(pack, { door: hostOf(config.site.origin), siteName: config.site.name, origin: config.site.origin, ownerName: config.owner.name, contact: config.owner.contact });
        notes.push('the Reserve will see this pack as ' + [...sb.mapped.map((m) => m.to), ...sb.derived.map((d) => d + ' (derived)')].join(' · ') + (sb.skipped.length ? ' — not mapped: ' + sb.skipped.map((x) => x.path).join(', ') + ' (outside the capsule policy)' : '') + (sb.missing.length ? ' — the pack lacks ' + sb.missing.join(', ') : ''));
      }
      const id = readIdentity(src.get('agent.yaml'), r.slug, config.site.emoji);
      raw = addAgentToConfig(raw, { slug: r.slug, name: id.name, emoji: id.emoji }).raw;
    } else if (SLUG_RE.test(arg) && [...snapshot.files.keys()].some((k) => k.startsWith('agents/' + arg + '/'))) {
      if (flags.as !== undefined || flags.slug !== undefined) throw usage('--as renames a pack folder you adopt; "' + arg + '" is already under agents/ (registering it keeps its slug)');
      const y = snapshot.files.get('agents/' + arg + '/agent.yaml');
      const id = readIdentity(y, arg, config.site.emoji);
      const r = addAgentToConfig(raw, { slug: arg, name: id.name, emoji: id.emoji });
      raw = r.raw;
      notes.push(r.added ? 'registered the existing pack agents/' + arg + '/ on this door' : 'agents/' + arg + '/ is already registered');
    } else throw usage('"' + arg + '" is neither a pack folder nor a pack already under agents/');
  }

  // surfaces follow the project: refreshed when they exist (the new agent appears in ohana.json), never created behind the owner's back
  const surfaces = surfacesExist(snapshot, raw);
  const { result } = runBuild(ctx, root, raw, { level: 0, surfaces, packs: false, extraFiles: extra, snapshot });
  if (!result.ok) failFromBuild(result);
  for (const [p, c] of extra) result.files.set(p, c);
  result.notes.unshift(...notes);
  // never rewrite files of an existing pack: keep only what is new or what the kit itself owns
  void join; void isObj; void slugify;
  return finish(ctx, root, result, flags, { verb: 'agent ' + sub });
}

export const AGENT_HELP = `ohana agent new <slug> [--name N] [--emoji E] [-C dir]       a fresh agent pack under agents/<slug>/ (SOUL.md says it is a machine)
ohana agent adopt <pack-dir|slug> [--as NEW-SLUG] [--exclude-flagged] [-C dir]
  Copies a public agent pack into agents/<slug>/ and APPENDS your link to its fork.json lineage (never rewrites a link; a broken chain is refused, exit 3).
  The slug is the pack's own unless you pass --as. If agents/<slug>/ already holds an agent with ANOTHER lineage, adopting is refused (exit 3, law L14:
  history is never rewritten) — adopt it under a new slug with --as <new-slug>. (--slug is the same flag, kept for older scripts.)
  The adopt report says how the Reserve will see the pack: SOUL.md agent.yaml fork.json BOOT.md NOTICE → core/…; project-packs/<door>/ derived when the pack has none.
  Secret-lookalikes make the adoption fail by default (reasons only, never the text); --exclude-flagged leaves those files out and says so.
  <slug> alone registers a pack that is already under agents/.   --dry-run prints the diff · --check exits 1 when anything would change
${AGENT_NAME_HELP}`;
