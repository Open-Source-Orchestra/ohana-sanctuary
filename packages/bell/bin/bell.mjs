#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana-bell — run the bell, run a loopback hub, lay down the Worker template. Exit codes: 0 ok · 1 failed · 2 usage / not built yet · 3 refused by a law.
// Secrets never travel in argv: any --key=… / --passphrase=… / --token=… style argument is refused (exit 3). Keys are read from 0600 files.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createBell } from '../src/bell.mjs';
import { createHubLocal } from '../src/hub-local.mjs';
import { loadConfigFile } from '../src/config.mjs';
import { readKeyFile } from '../src/keyfile.mjs';
import { secretFlag, secretFlagMessage } from '../src/util.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = join(HERE, '..', '..', '..', 'templates', 'hub-worker');
const USAGE = `ohana-bell — the bell (spec/bell-0.1.md)

  ohana-bell run  --config bell.config.json --reserve-module <file.mjs>      poll every hub until STOP / SIGTERM
  ohana-bell once --config bell.config.json --reserve-module <file.mjs>      one poll round, finish every line, exit (cron)
  ohana-bell hub-dev [--port auto|N] [--origin URL]… [--key-file F] [--persist F] [--agent-name N] [--allow-nonloopback]
                                                                              a local hub on 127.0.0.1 (ports 18400–18409)
  ohana-bell hub-init <dir> [--force]                                         write worker.js + wrangler.example.jsonc + NOTICE for YOUR deploy (never deploys)

The reserve module exports  default async ({ dir, baseDir }) => reserve   (see src/reserve-interface.md).
Keys come from 0600 files (--key-file, or key_file in the config) — never from arguments or the environment.`;

const OPTIONS = { run: ['config', 'reserve-module', 'help'], once: ['config', 'reserve-module', 'help'], 'hub-dev': ['port', 'origin', 'key-file', 'persist', 'agent-name', 'allow-nonloopback', 'help'], 'hub-init': ['force', 'help'] };
const fail = (code, msg) => { process.stderr.write(msg + '\n'); process.exitCode = code; };
function parse(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (!t.startsWith('--')) { a._.push(t); continue; }
    const [k, inline] = t.slice(2).split(/=(.*)/s, 2);
    if (['allow-nonloopback', 'force', 'help'].includes(k)) { a[k] = true; continue; }
    const v = inline ?? argv[++i];
    if (v === undefined) return { usage: `--${k} needs a value` };
    if (k === 'origin') (a.origin ||= []).push(v); else a[k] = v;
  }
  return a;
}

async function main(argv) {
  // EVERY argument is judged before any command is read (L2): the command word itself is argv[0], so `--passphrase=… once` used to reach "unknown command" and be echoed back
  for (const t of argv) { const kind = secretFlag(t); if (kind) return fail(3, secretFlagMessage(kind)); }
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '--help' || cmd === 'help') { process.stdout.write(USAGE + '\n'); return; }
  const a = parse(rest);
  if (a.refused) return fail(3, a.refused);
  if (a.usage) return fail(2, a.usage);
  if (OPTIONS[cmd]) for (const k of Object.keys(a)) if (k !== '_' && !OPTIONS[cmd].includes(k)) return fail(2, `unknown option --${k} for ${cmd}`);
  if (a.help) { process.stdout.write(USAGE + '\n'); return; }

  if (cmd === 'hub-dev') {
    let agentKey;
    if (a['key-file']) {
      const path = resolve(a['key-file']);
      if (existsSync(path)) agentKey = readKeyFile(path);
      else { agentKey = randomBytes(32).toString('hex'); mkdirSync(dirname(path), { recursive: true, mode: 0o700 }); writeFileSync(path, agentKey + '\n', { mode: 0o600 }); chmodSync(path, 0o600); }
    }
    const port = a.port === undefined || a.port === 'auto' ? 'auto' : Number(a.port);
    const hub = await createHubLocal({ port, agentKey, allowedOrigins: a.origin || [], persistFile: a.persist ? resolve(a.persist) : null, agentName: a['agent-name'], allowNonLoopback: a['allow-nonloopback'] === true, logger: (l) => process.stderr.write(JSON.stringify(l) + '\n') });
    process.stdout.write(`hub-local listening on ${hub.url}${agentKey ? ' (key in ' + resolve(a['key-file']) + ')' : ' (a throwaway key was generated in memory)'}\n`);
    const down = async () => { await hub.close(); process.exit(0); };
    process.on('SIGINT', down); process.on('SIGTERM', down);
    await new Promise(() => {});
  }

  if (cmd === 'hub-init') {
    const dir = a._[0];
    if (!dir) return fail(2, 'hub-init needs a target directory');
    const target = resolve(dir);
    mkdirSync(target, { recursive: true });
    const files = [['worker.js', 'worker.js'], ['wrangler.example.jsonc', 'wrangler.example.jsonc'], ['NOTICE', 'NOTICE'], ['package.json', 'package.json']];
    for (const [, out] of files) if (existsSync(join(target, out)) && !a.force) return fail(3, `refusing to overwrite ${out} (use --force)`);
    for (const [src, out] of files) copyFileSync(join(TEMPLATE, src), join(target, out));
    process.stdout.write(`wrote worker.js, wrangler.example.jsonc, NOTICE and package.json to ${target}\nNothing was deployed. Copy wrangler.example.jsonc to wrangler.jsonc, edit every value for your door, then — your hands, your account — \`npx wrangler secret put AGENT_KEY\` and \`npx wrangler deploy\`.\n`);
    return;
  }

  if (cmd === 'run' || cmd === 'once') {
    if (!a.config) return fail(2, `${cmd} needs --config bell.config.json`);
    if (!a['reserve-module']) return fail(2, 'no Reserve was named: pass --reserve-module <file.mjs> (a module whose default export opens your Reserve). `ohana bell` in the door kit does this for you once packages/reserve is built.');
    const cfgPath = resolve(a.config);
    let cfg;
    try { cfg = loadConfigFile(cfgPath); } catch (e) { return fail(e.code === 'E_CONFIG' ? 3 : 1, String(e.message)); }
    let reserve;
    try { const mod = await import(pathToFileURL(resolve(a['reserve-module'])).href); reserve = await (mod.default ?? mod.openReserve)({ dir: cfg.reserve ? resolve(dirname(cfgPath), cfg.reserve) : null, baseDir: dirname(cfgPath) }); }
    catch (e) { return fail(2, 'the reserve module could not be opened (' + (e.code || e.name) + ')'); }
    const bell = createBell({ reserve, config: cfg, baseDir: dirname(cfgPath), log: (o) => process.stderr.write(JSON.stringify({ ts: new Date().toISOString(), ...o }) + '\n') });
    const stop = () => bell.stop();
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
    try {
      const r = cmd === 'run' ? await bell.run() : await bell.once();
      process.stdout.write(JSON.stringify({ ok: true, ...r }) + '\n');
    } catch (e) { return fail(e.code === 'E_BELL_LOCKED' ? 3 : e.code?.startsWith('E_KEY') ? 3 : 1, `${e.code || 'error'}: ${e.message}`); }
    return;
  }
  return fail(2, `unknown command — expected one of run · once · hub-dev · hub-init (nothing you typed is echoed back)\n\n${USAGE}`); // never echo argv: a secret typed in the wrong place must not come back out
}

main(process.argv.slice(2)).catch((e) => fail(1, `${e.code || e.name || 'error'}: ${e.message}`));
