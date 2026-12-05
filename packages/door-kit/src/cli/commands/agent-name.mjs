// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana agent name <slug> — every steward has a name: `<slug>.<owner.ens>`. Writes the `ens:` field into the pack's agent.yaml (idempotent; --dry-run prints the diff and
// writes nothing) and, through packages/ens-names, prints the UNSIGNED calldata the owner's wallet would sign — always a dry run; this kit signs nothing, sends nothing,
// holds no key (laws L1, L2, L19). The owner's name comes from THEIR config (`owner.ens`): the kit names no owner for a fork (law L21).
import { pathToFileURL } from 'node:url';
import { parseFlags, usage, CliError } from '../args.mjs';
import { loadProject, packageDir } from '../io.mjs';
import { requireProject, resolveRoot, runBuild, failFromBuild, finish, surfacesExist } from '../project.mjs';
import { SLUG_RE } from '../../kit/agents.mjs';
import { validateConfig } from '../../kit/config.mjs';
import { EXIT } from '../../kit/constants.mjs';
import { siblingBuilt } from './lanes.mjs';
import { join } from 'node:path';

const SPEC = { bool: ['dry-run', 'check', 'help', 'v2', 'no-create'], string: ['dir', 'resolver', 'agent-addr', 'agent-owner', 'web', 'subregistry', 'role-bitmap', 'expiry'], alias: { '-h': 'help', '-C': 'dir' } };
const ENS_RE = /^(?:[a-z0-9-]{1,63}\.)+eth$/;

/** Put `ens: "<name>"` into an agent.yaml: replace the line when there is one, else add it after `slug:`. Pure; keeps everything else byte for byte. */
export function withEnsField(yaml, name) {
  const line = 'ens: ' + JSON.stringify(name);
  if (/^ens:.*$/m.test(yaml)) return yaml.replace(/^ens:.*$/m, line);
  if (/^slug:.*$/m.test(yaml)) return yaml.replace(/^(slug:.*)$/m, '$1\n' + line);
  return yaml.replace(/\n?$/, '\n') + line + '\n';
}

export async function cmdAgentName(argv, ctx) {
  const { flags, positional } = parseFlags(argv, SPEC);
  if (flags.help) { ctx.line(AGENT_NAME_HELP); return EXIT.OK; }
  if (positional.length !== 1) throw usage('agent name takes exactly one argument (<slug>)');
  if (flags['dry-run'] && flags.check) throw usage('choose --dry-run or --check, not both');
  const slug = positional[0];
  if (!SLUG_RE.test(slug)) throw usage('the slug must be 2–24 characters of a–z, 0–9 and "-" (no leading or trailing "-")');
  const root = resolveRoot(ctx, flags.dir);
  const raw = requireProject(root);
  const snapshot = loadProject(root);
  const probe = validateConfig(raw);
  if (!probe.ok) failFromBuild({ errors: probe.errors, refused: probe.refused });
  const config = probe.config;
  const agent = config.agents.find((a) => a.slug === slug);
  if (!agent) throw usage('agent "' + slug + '" is not configured on this door (ohana agent new|adopt first)');
  const yamlPath = (agent.pack || 'agents/' + slug).replace(/\/+$/, '') + '/agent.yaml';
  const yaml = snapshot.files.get(yamlPath);
  if (typeof yaml !== 'string') throw usage('no ' + yamlPath + ' — the pack is not on disk');
  const ownerEns = config.owner.ens;
  if (!ownerEns) throw usage('owner.ens is not set in ohana.config.json — the kit names no owner for you (law L21: forks pay themselves). Set your own ENS name there, then run this again.');
  if (!ENS_RE.test(ownerEns)) throw usage('owner.ens must be a lower-case name ending in .eth');
  const name = slug + '.' + ownerEns;

  const extra = new Map([[yamlPath, withEnsField(yaml, name)]]);
  const notes = [yamlPath + (yaml === extra.get(yamlPath) ? ' already names ' : ' names ') + name + ' (the pack\'s ens field)'];

  // the chain part: UNSIGNED calldata through packages/ens-names, printed as a dry run whatever the flags say — never sent
  if (!siblingBuilt('ens-names', 'src/index.mjs')) notes.push('package ens-names is not built here: the pack field is set, the wallet plan is not printed');
  else {
    const E = await import(pathToFileURL(join(packageDir(), '..', 'ens-names', 'src', 'index.mjs')).href);
    const c = E.checkName(name);
    if (!c.ok) throw new CliError(EXIT.USAGE, 'refused: ' + name + ' — ' + c.reason);
    if (!flags.resolver) notes.push('no --resolver: the wallet plan needs the owner\'s resolver address read at write time (`ohana-ens resolve ' + ownerEns + '` shows it) — nothing is hard-coded, so no plan was printed');
    else {
      const agentOwner = flags['agent-owner'] || flags['agent-addr'];
      if (!flags['no-create'] && !agentOwner) throw usage('creating the name needs --agent-owner 0x… (or --agent-addr) — pass --no-create when the name already exists');
      let plan;
      try {
        plan = E.planSteward({ name, version: flags.v2 ? 'v2' : 'v1', agentOwner, agentAddress: flags['agent-addr'], resolver: flags.resolver, web: config.site.origin, records: {}, create: !flags['no-create'], subregistry: flags.subregistry, roleBitmap: flags['role-bitmap'] !== undefined ? BigInt(flags['role-bitmap']) : undefined, expiry: flags.expiry !== undefined ? BigInt(flags.expiry) : undefined });
      } catch (e) { throw new CliError(EXIT.USAGE, String((e && e.message) || e).split('\n')[0].slice(0, 300)); }
      ctx.line(E.dryRunText(plan));
      ctx.line('');
    }
  }
  const surfaces = surfacesExist(snapshot, raw);
  const { result } = runBuild(ctx, root, raw, { level: 0, surfaces, packs: false, extraFiles: extra, snapshot });
  if (!result.ok) failFromBuild(result);
  for (const [p, cnt] of extra) result.files.set(p, cnt);
  result.notes.unshift(...notes);
  return finish(ctx, root, result, flags, { verb: 'agent name' });
}

export const AGENT_NAME_HELP = `ohana agent name <slug> [--resolver 0x…] [--agent-addr 0x…] [--agent-owner 0x…] [--v2 --subregistry 0x… --role-bitmap N --expiry UNIX] [--no-create] [--dry-run | --check] [-C dir]
  Names the steward <slug>.<owner.ens> (owner.ens from YOUR ohana.config.json — never a default of ours) and writes \`ens:\` into agents/<slug>/agent.yaml (idempotent).
  With --resolver (the owner's resolver, read at write time) it prints the UNSIGNED transactions the owner's wallet would sign: create the subname, set its address and
  its agent records (agent-context · agent-endpoint[web], the ENSIP-26 draft keys). Always a dry run of the chain part: this tool signs nothing and sends nothing.
  \`ohana doctor\` checks the field offline; OHANA_LIVE=1 reads the name through two public RPCs that must agree (keyless).`;
