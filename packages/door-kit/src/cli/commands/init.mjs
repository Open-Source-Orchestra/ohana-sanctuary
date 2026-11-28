// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana init [dir] — write ohana.config.json and the level-0 / level-1 / full kit. Interactive-free: flags, --config, --yes.
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseFlags, usage } from '../args.mjs';
import { loadProject } from '../io.mjs';
import { deepMerge, isObj, readJsonFile, runBuild, failFromBuild, finish } from '../project.mjs';
import { starterSiteFiles } from '../../kit/starter.mjs';
import { hubTemplate } from '../lanes/hub.mjs';
import { webPath, hostOf, datasetPathFor } from '../../kit/config.mjs';
import { EXIT, WALLET_FAMILIES } from '../../kit/constants.mjs';

export const INIT_SPEC = {
  bool: ['yes', 'frame-only', 'full', 'starter', 'dry-run', 'check', 'help', 'csp', 'no-csp'],
  string: ['config', 'frames', 'name', 'origin', 'emoji', 'accent', 'lang', 'owner', 'description', 'agent', 'agent-name', 'agent-emoji', 'hub', 'chains', 'site-dir', 'base', 'dir', ...WALLET_FAMILIES],
  alias: { '-y': 'yes', '-h': 'help', '-C': 'dir' },
};

const titleCase = (s) => String(s).replace(/[-_.]+/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase()).trim();

export function flagsToPartial(flags) {
  const p = {};
  const set = (path, v) => { let o = p; const ks = path.split('.'); for (const k of ks.slice(0, -1)) o = o[k] = o[k] || {}; o[ks[ks.length - 1]] = v; };
  if (flags.name !== undefined) set('site.name', flags.name);
  if (flags.origin !== undefined) set('site.origin', flags.origin);
  if (flags.emoji !== undefined) set('site.emoji', flags.emoji);
  if (flags.accent !== undefined) set('site.accent', flags.accent);
  if (flags.lang !== undefined) set('site.languages', flags.lang.split(',').map((s) => s.trim()).filter(Boolean));
  if (flags.description !== undefined) set('site.description', flags.description);
  if (flags['site-dir'] !== undefined) set('site.dir', flags['site-dir']);
  if (flags.base !== undefined) set('site.base', flags.base);
  if (flags.owner !== undefined) set('owner.name', flags.owner);
  for (const f of WALLET_FAMILIES) if (flags[f] !== undefined) set('owner.wallets.' + f, flags[f]);
  if (flags.frames !== undefined) {
    if (!/^(?:cdn|vendored)$/.test(flags.frames)) throw usage('--frames must be "cdn" or "vendored"');
    set('frame.host', flags.frames);
  }
  if (flags.csp && flags['no-csp']) throw usage('choose --csp or --no-csp, not both');
  if (flags.csp) set('frame.csp', 'all');
  if (flags['no-csp']) set('frame.csp', 'off');
  if (flags.hub !== undefined) {
    if (/^https:\/\//.test(flags.hub)) { set('chat.hub', flags.hub); set('chat.mode', 'worker'); }
    else if (/^http:\/\/(?:127\.0\.0\.1|localhost)/.test(flags.hub)) { set('chat.hub', flags.hub); set('chat.mode', 'local'); }
    else throw usage('--hub must be an https:// address (a deployed hub) or http://127.0.0.1:<port> (local development)');
  }
  if (flags.chains !== undefined) set('gift.chains', flags.chains.split(',').map((s) => s.trim()).filter(Boolean));
  return p;
}

export async function cmdInit(argv, ctx) {
  const { flags, positional } = parseFlags(argv, INIT_SPEC);
  if (flags.help) { ctx.line(INIT_HELP); return EXIT.OK; }
  if (positional.length > 1) throw usage('init takes at most one directory');
  if (flags['frame-only'] && flags.full) throw usage('choose --frame-only or --full, not both');
  if (flags['dry-run'] && flags.check) throw usage('choose --dry-run or --check, not both');
  const root = resolve(ctx.cwd, positional[0] || flags.dir || '.');
  if (existsSync(root) && !statSync(root).isDirectory()) throw usage('not a directory: ' + root);
  const level = flags['frame-only'] ? 0 : flags.full ? 2 : 1;

  const snapshot = existsSync(root) ? loadProject(root) : { files: new Map(), allPaths: new Set(), skipped: [] };
  let base = null;
  if (flags.config) base = readJsonFile(resolve(ctx.cwd, flags.config), '--config file');
  else if (snapshot.files.has('ohana.config.json')) { try { base = JSON.parse(snapshot.files.get('ohana.config.json')); } catch (e) { throw usage('ohana.config.json is not valid JSON'); } }
  if (base !== null && !isObj(base)) throw usage('the configuration must be a JSON object');

  const partial = flagsToPartial(flags);
  const notes = [];
  if (!base) {
    if (!flags.yes && !(flags.name && flags.origin)) throw usage('no ohana.config.json here: pass --name and --origin, or --yes to accept placeholders (non-interactive by design)');
    const dflt = { site: { name: titleCase(basename(root)) || 'Example Door', origin: 'https://example.org' }, owner: { name: 'Owner' } };
    if (!partial.site || !partial.site.name) notes.push('site name defaulted to "' + dflt.site.name + '" — pass --name');
    if (!partial.site || !partial.site.origin) notes.push('origin is the placeholder https://example.org — pass --origin before you publish');
    if (!partial.owner || !partial.owner.name) notes.push('owner name is the placeholder "Owner" — pass --owner');
    base = deepMerge({ spec: 'ohana-door/0.1' }, dflt);
    // DOOR-6 · safe by default: a NEW door vendors the hash-checked copy of the frame (no third-party code at page load); the CDN is an explicit `--frames cdn`
    if (!flags.frames) { base = deepMerge(base, { frame: { host: 'vendored' } }); notes.push('frames: vendored (the default) — no third-party code is loaded by your pages: a hash-checked copy of the frame lives in vendor/frames/ (`--frames cdn` loads it from the CDN instead; pin it, see `ohana doctor`)'); }
  }
  let raw = deepMerge(base, partial);
  // a new origin means a new dataset path, unless the owner pinned a different one
  if (partial.site && partial.site.origin && isObj(base.site) && isObj(raw.frame) && raw.frame.dataset === datasetPathFor(hostOf(base.site.origin))) {
    raw = { ...raw, frame: { ...raw.frame } };
    delete raw.frame.dataset;
  }
  if (level === 2 && !(Array.isArray(raw.agents) && raw.agents.length)) {
    const slug = flags.agent || 'aria';
    raw = { ...raw, agents: [{ slug, name: flags['agent-name'] || titleCase(slug), emoji: flags['agent-emoji'] || (raw.site && raw.site.emoji) || '🌺', default: true }] };
  }

  // a starter site, only into an empty site (never over someone's pages)
  let extra = null;
  if (flags.starter) {
    const sd = isObj(raw.site) && typeof raw.site.dir === 'string' ? raw.site.dir : '.';
    const hasPages = [...snapshot.files.keys()].some((p) => /\.html?$/i.test(p));
    if (hasPages) { if (!snapshot.files.has('ohana.config.json')) notes.push('--starter skipped: this folder already has HTML pages'); }
    else {
      extra = new Map();
      for (const [p, c] of starterSiteFiles({ name: (raw.site && raw.site.name) || 'Example Door' })) extra.set(webPath({ site: { dir: sd } }, p), c);
    }
  }

  // --full also lays down the hub's Worker template (hub/, verbatim, only where nothing is yet): the bell needs a hub, and the hub is YOUR deploy
  if (level === 2) {
    const tpl = hubTemplate();
    if (tpl) { extra = extra || new Map(); for (const [p, c] of tpl) if (!snapshot.files.has(p)) extra.set(p, c); notes.push('hub/ is the Cloudflare Worker template for YOUR hub — nothing is deployed (`ohana hub deploy` explains the steps; `ohana hub dev` runs one on loopback)'); }
    else notes.push('hub/ not written: the hub-worker template is not built yet');
  }

  const { result } = runBuild(ctx, root, raw, { level, frames: flags.frames, extraFiles: extra, snapshot });
  if (!result.ok) failFromBuild(result);
  if (extra) for (const [p, c] of extra) if (!result.files.has(p) && !snapshot.files.has(p)) result.files.set(p, c);
  result.notes.unshift(...notes);

  if (!flags['dry-run'] && !flags.check && !existsSync(root)) mkdirSync(root, { recursive: true });
  const code = finish(ctx, root, result, flags, { verb: 'init' });
  if (code === EXIT.OK && !flags['dry-run'] && !flags.check) {
    ctx.line('');
    ctx.line('the one tag (already in every page; paste it into pages you add later):');
    ctx.line('  ' + result.report.tag);
    ctx.line('next: `ohana doctor` proves it · `ohana door add --check` shows drift' + (level === 2 ? ' · `ohana dev` shows the whole door on loopback (writes nothing) · `ohana sanctuary init` makes YOUR keys' : '') + ' · nothing is deployed or published by the kit');
  }
  void join;
  return code;
}

export const INIT_HELP = `ohana init [dir] [options]            write ohana.config.json and the kit into dir (default: .)
  --frame-only | --full   level 0 (frame only) · level 2 (everything built so far); default: frame + agent surfaces
  --yes, -y               accept placeholders for anything not given (never prompts)
  --config FILE           start from this configuration file
  --frames cdn|vendored   load the frame from the CDN, or ship an unmodified copy in vendor/frames/
  --csp | --no-csp        also put a Content-Security-Policy <meta> on EVERY page that wears the frame (the theater and radio pages always get theirs) · or leave every policy alone
  --starter               write a 3-page sample site (only into a folder with no HTML pages)
  --name --origin --emoji --accent --lang a,b --owner --description --site-dir --base
  --evm --hedera --solana --sui …   PUBLIC wallet addresses only (never keys; keys are refused)
  --agent SLUG [--agent-name --agent-emoji]    the default agent for --full
  --hub URL               https:// hub (deployed) or http://127.0.0.1:<port> (local development)
  --dry-run               print the unified diff, write nothing        --check   exit 1 when anything would change`;
