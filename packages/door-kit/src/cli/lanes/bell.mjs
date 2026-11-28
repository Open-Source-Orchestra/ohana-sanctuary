// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana bell run | once — the bell of packages/bell, over the REAL Reserve of this door (spec/bell-0.1.md).
//   once  one poll round per hub, every message it brought finished, the Reserve ticked (idle agents rest), the beacon pushed, exit — for cron and supervisors
//   run   poll every hub until `touch bell/STOP`, Ctrl-C or SIGTERM: in-flight lines finish, then a clean exit
// The bell's configuration is bell/bell.config.json (generated from ohana.config.json by `ohana init --full` / `ohana door add`; tune it by hand — the kit keeps your values).
// Keys: the hub's agent key is the 0600 file named by key_file (bell/.hub-key); the Reserve's keys are files under sanctuary/keys/ (+ --passphrase-file). Never argv.
// The bell speaks only fixed text and counts; visitor words never reach this command's output. Nothing here deploys, publishes or spends.
import { existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFlags, usage, refuse, CliError } from '../args.mjs';
import { packageDir, privateFile } from '../io.mjs';
import { requireProject, resolveRoot, refresh, failFromBuild, registryChains } from '../project.mjs';
import { validateConfig } from '../../kit/config.mjs';
import { EXIT } from '../../kit/constants.mjs';
import { openReserve, publicViewFile } from './sanctuary.mjs';

const SPEC = { bool: ['help', 'json'], string: ['dir', 'config', 'passphrase-file'], alias: { '-h': 'help', '-C': 'dir' } };

export async function loadBell() {
  try { return await import(pathToFileURL(join(packageDir(), '..', 'bell', 'src', 'index.mjs')).href); }
  catch (e) { throw new CliError(EXIT.USAGE, 'package bell is not built yet — `ohana bell` needs it (see docs/STATUS.md)'); }
}

/** The bell's own refusals → exit codes: a law (a key in the clear, a second consumer, a loose key file, a secret in the config) is 3; a bad config 2; the rest 1. */
export function bellError(e) {
  if (e instanceof CliError) return e;
  const code = e && e.code;
  const msg = String((e && e.message) || e).split('\n')[0].slice(0, 300);
  if (code === 'E_CONFIG') return new CliError(/secret|https|loopback|"full"|only the owner/i.test(msg) ? EXIT.LAW : EXIT.USAGE, (/secret|https|loopback|"full"|only the owner/i.test(msg) ? 'refused: ' : 'the bell configuration is not valid: ') + msg);
  if (code === 'E_BELL_LOCKED') return new CliError(EXIT.LAW, 'refused: ' + msg + ' (one consumer per queue — law L12)');
  if (typeof code === 'string' && code.startsWith('E_KEY')) return new CliError(EXIT.LAW, 'refused: ' + msg + ' (the hub key is a file readable by you alone: chmod 600; never an argument)');
  if (code === 'E_RESERVE') return new CliError(EXIT.CHECK, msg);
  return null;
}

/** → { path, rel } of the bell configuration, which must live inside the project. */
export function bellConfigPath(root, cfg, flag) {
  const rel = flag || cfg.chat.bell || 'bell/bell.config.json';
  const abs = resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + sep)) throw refuse('refused: the bell configuration must be inside the project folder');
  return { path: abs, rel: abs.slice(root.length + 1) };
}

export async function cmdBell(argv, ctx) {
  const [sub, ...rest] = argv;
  if (!sub || sub === '--help' || sub === '-h') { ctx.line(BELL_HELP); return sub ? EXIT.OK : EXIT.USAGE; }
  if (sub !== 'run' && sub !== 'once') throw usage('unknown bell command "' + sub + '" (try: run, once)');
  const { flags, positional } = parseFlags(rest, SPEC);
  if (flags.help) { ctx.line(BELL_HELP); return EXIT.OK; }
  if (positional.length) throw usage('bell ' + sub + ' takes options only');
  const root = resolveRoot(ctx, flags.dir);
  const raw = requireProject(root);
  const v = validateConfig(raw, { chains: registryChains() });
  if (!v.ok) failFromBuild(v);
  const cfg = v.config;
  const B = await loadBell();
  const { path, rel } = bellConfigPath(root, cfg, flags.config);
  if (!existsSync(path)) throw usage('no bell configuration at ' + rel + ' — set chat.hub in ohana.config.json (an https:// hub, or http://127.0.0.1:<port> from `ohana hub dev`) and run `ohana door add`, or `ohana init --full --hub <url>`');
  let bcfg;
  try { bcfg = B.loadConfigFile(path); } catch (e) { throw bellError(e) || e; }
  // DOOR-1: a hub key that lives in the project is a plain file in a real folder (the folders themselves are checked by openReserve below)
  for (const h of bcfg.hubs) if (h.key_file.startsWith(root + sep)) privateFile(root, h.key_file.slice(root.length + 1));

  // a checkout is somebody's input (DOOR-1's model): the hub key is sent to the address in THIS configuration, so say where, before the first request
  if (!flags.json) ctx.line(ctx.paint('dim', '· the hub key (' + bcfg.hubs.map((h) => h.key_file.startsWith(root + sep) ? h.key_file.slice(root.length + 1) : 'a key file outside the project').join(', ') + ') is sent only to ' + [...new Set(bcfg.hubs.map((h) => h.url))].join(', ') + ' — check that address is yours (a configuration from a stranger\'s checkout can name any hub)'));
  const { reserve } = await openReserve(root, cfg, { passphraseFile: flags['passphrase-file'] });
  let bell;
  const onSignal = () => { if (bell) bell.stop(); };
  let r;
  try {
    bell = B.createBell({ reserve, config: bcfg, baseDir: dirname(path), log: (o) => ctx.errLine(JSON.stringify({ ts: new Date().toISOString(), ...o })) });
    process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);
    r = sub === 'run' ? await bell.run() : await bell.once();
  } catch (e) {
    await reserve.close().catch(() => {});
    throw bellError(e) || e;
  } finally {
    process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal);
  }
  // the bell fires `touch` at the Reserve without waiting for it: let that last write land before the Reserve is closed and the command returns
  await new Promise((done) => setTimeout(done, 120));
  const s = r.stats || {};
  const answers = Math.max(0, (s.replies ?? 0) - (s.hold_notes ?? 0) - (s.soft_acks ?? 0) - (s.refusals ?? 0));   // `replies` counts every line the bell posted
  const line = sub === 'once'
    ? 'bell once · ' + (r.hubs ?? 0) + ' hub(s) · ' + (r.messages ?? 0) + ' message(s) · ' + answers + ' answer(s) · ' + (s.hold_notes ?? 0) + ' hold-note(s) · ' + (s.wakes ?? 0) + ' wake(s) · ' + (s.refusals ?? 0) + ' refusal(s) · ' + (s.errors ?? 0) + ' error(s)' + (r.stopped ? ' · stopped: ' + r.stopped : '')
    : 'bell stopped (' + (r.stopped || 'stop') + ') · every in-flight line finished';
  if (flags.json) ctx.line(JSON.stringify({ ok: true, mode: sub, stopped: r.stopped || null, hubs: r.hubs ?? null, messages: r.messages ?? null, answers, stats: s }));
  else ctx.line(ctx.paint('bold', line));
  // the door's public view follows the truth: an agent woke, or rested (--json: this part stays silent, the exit code carries it)
  const extra = publicViewFile(cfg, reserve);
  await reserve.close().catch(() => {});
  return refresh(flags.json ? { ...ctx, line: () => {} } : ctx, root, raw, { extra, flags: {}, verb: 'bell ' + sub });
}

export const BELL_HELP = `ohana bell once [--config F] [--passphrase-file F] [-C dir] [--json]   one poll round, every line finished, idle agents rested, exit (cron)
ohana bell run  [--config F] [--passphrase-file F] [-C dir] [--json]   poll every hub until \`touch bell/STOP\`, Ctrl-C or SIGTERM
  The bell wakes a sleeping agent ONLY when a real visitor rings — polling costs zero model tokens. Config: bell/bell.config.json (the kit keeps your tuning).
  The hub's key is the 0600 file named by key_file (bell/.hub-key), the Reserve's keys are files under sanctuary/keys/ — never arguments.
  exit 0 ok · 1 failed · 2 usage · 3 refused by a law (a loose key file, a second bell on the same queue, a secret in the config)`;
