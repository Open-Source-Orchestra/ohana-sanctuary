// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana hub dev | deploy — wired to packages/bell and templates/hub-worker.
//   dev     a LOCAL hub (the visitor + agent API of pit-chat-protocol) on 127.0.0.1:18400–18409 — loopback only, nothing leaves the machine.
//           The hub's agent key is a 0600 file (bell/.hub-key, created if missing, never printed; a looser file is refused, exit 3, never read). Ctrl-C stops it.
//   deploy  writes the Cloudflare Worker template into hub/ (worker.js, wrangler.example.jsonc, LICENSE, NOTICE, package.json) — and NOTHING else.
//           Deploying is the owner's hands: copy wrangler.example.jsonc to wrangler.jsonc, set AGENT_KEY with `wrangler secret put`, `wrangler deploy`.
import { readFileSync, existsSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { parseFlags, usage, CliError } from '../args.mjs';
import { packageDir, privateDir, privateFile } from '../io.mjs';
import { requireProject, resolveRoot, runBuild, failFromBuild, finish, registryChains, ensureGitignore } from '../project.mjs';
import { loadBell, bellError } from './bell.mjs';
import { validateConfig } from '../../kit/config.mjs';
import { EXIT } from '../../kit/constants.mjs';

const SPEC = { bool: ['dry-run', 'check', 'help'], string: ['dir', 'port', 'origin', 'key-file'], alias: { '-h': 'help', '-C': 'dir' } };
const TEMPLATE = () => join(packageDir(), '..', '..', 'templates', 'hub-worker');
const FILES = ['worker.js', 'wrangler.example.jsonc', 'LICENSE', 'NOTICE', 'package.json'];

/** The Cloudflare Worker template (templates/hub-worker) as Map<hub/<file>, text>, or null while it is not built. Copied verbatim, never edited. */
export function hubTemplate() {
  if (!existsSync(join(TEMPLATE(), 'worker.js'))) return null;
  return new Map(FILES.map((f) => ['hub/' + f, readFileSync(join(TEMPLATE(), f), 'utf8')]));
}

export async function cmdHub(argv, ctx) {
  const [sub, ...rest] = argv;
  if (!sub || sub === '--help' || sub === '-h') { ctx.line(HUB_HELP); return EXIT.OK; }
  if (sub !== 'dev' && sub !== 'deploy') throw usage('unknown hub command "' + sub + '" (try: dev, deploy)');
  const { flags } = parseFlags(rest, SPEC);
  if (flags.help) { ctx.line(HUB_HELP); return EXIT.OK; }
  const root = resolveRoot(ctx, flags.dir);
  const raw = requireProject(root);
  const v = validateConfig(raw, { chains: registryChains() });
  if (!v.ok) failFromBuild(v);
  const cfg = v.config;

  if (sub === 'deploy') {
    const extra = hubTemplate();
    if (!extra) throw new CliError(EXIT.USAGE, 'the hub-worker template is not built yet (templates/hub-worker/)');
    // the template is copied verbatim; the plan prints it like every other change (and only it: the frame and the surfaces are untouched)
    const run = runBuild(ctx, root, raw, { level: 0, surfaces: false, packs: false, extraFiles: extra });
    if (!run.result.ok) failFromBuild(run.result);
    run.result.files = new Map([...extra]);
    run.result.warnings = [];
    run.result.notes = ['Nothing was deployed. Copy hub/wrangler.example.jsonc to hub/wrangler.jsonc, edit every value for your door, then — your hands, your account — `wrangler secret put AGENT_KEY` and `wrangler deploy`. Put the https:// address of the deployed hub in chat.hub (chat.mode "worker") and run `ohana door add`.'];
    return finish(ctx, root, run.result, flags, { verb: 'hub deploy' });
  }

  // dev
  let H;
  try { H = await import(pathToFileURL(join(packageDir(), '..', 'bell', 'src', 'hub-local.mjs')).href); } catch (e) { throw new CliError(EXIT.USAGE, 'package bell is not built yet — `ohana hub dev` needs it'); }
  const keyFile = resolve(root, flags['key-file'] || 'bell/.hub-key');
  // DOOR-1: the key lives in a REAL folder and is a plain file — a `bell -> assets` link from a stranger's checkout would put it in a published place
  const inside = keyFile.startsWith(root + sep) ? keyFile.slice(root.length + 1) : null;
  const insideDir = inside !== null && inside.includes('/') ? inside.slice(0, inside.lastIndexOf('/')) : null;
  if (inside !== null) { if (insideDir) privateDir(root, insideDir); privateFile(root, inside); }
  let agentKey;
  if (existsSync(keyFile)) {
    // LAW L2: a key file anyone on this machine can read is REFUSED, not read — the bell's own reader (0600 or tighter, ours, a plain file, no link, bounded)
    const B = await loadBell();
    try { agentKey = B.readKeyFile(keyFile); } catch (e) { throw bellError(e) || e; }
  } else {
    agentKey = randomBytes(32).toString('hex');
    if (inside !== null) ensureGitignore(root, cfg);   // the key is listed as private BEFORE it exists
    if (insideDir) privateDir(root, insideDir, { create: true }); else mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
    writeFileSync(keyFile, agentKey + '\n', { mode: 0o600, flag: 'wx' }); chmodSync(keyFile, 0o600);
  }
  const port = flags.port === undefined || flags.port === 'auto' ? 'auto' : Number(flags.port);
  const origins = flags.origin ? [flags.origin] : [cfg.site.origin];
  const hub = await H.createHubLocal({ port, agentKey, allowedOrigins: origins });
  ctx.line('hub-local listening on ' + hub.url + ' (loopback only; the agent key is in ' + keyFile.replace(root + '/', '') + ', never printed)');
  if (cfg.chat.hub && cfg.chat.hub.replace(/\/+$/, '') !== hub.url) ctx.line(ctx.paint('yellow', 'note') + ' chat.hub in ohana.config.json is ' + cfg.chat.hub + ' but this hub listens on ' + hub.url + ' — `ohana bell` reads chat.hub: set it to ' + hub.url + ' (then `ohana door add`), or free the port and run `ohana hub dev --port 18400`');
  ctx.line('for local development only: the frame never carries this address to visitors (chat.mode "local" emits no chat item) — Ctrl-C stops it');
  await new Promise((done) => { const stop = () => hub.close().then(done, done); process.once('SIGINT', stop); process.once('SIGTERM', stop); });
  return EXIT.OK;
}

export const HUB_HELP = `ohana hub dev [--port auto|N] [--origin URL] [--key-file F] [-C dir]   a local hub on 127.0.0.1:18400–18409 (loopback only; the key is a 0600 file, never printed)
ohana hub deploy [-C dir] [--dry-run|--check]                              write the Cloudflare Worker template into hub/ (never deploys: that is the owner's hands)`;
