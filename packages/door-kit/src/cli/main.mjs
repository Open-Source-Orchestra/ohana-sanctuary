// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The `ohana` command line. Exit codes: 0 ok · 1 check failed / changes pending · 2 usage · 3 refused by a law.
// No colour unless stdout is a terminal (and NO_COLOR is unset). No stack traces. Secrets never travel in argv (law L2).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CliError, argvHygiene } from './args.mjs';
import { packageDir } from './io.mjs';
import { cmdInit, INIT_HELP } from './commands/init.mjs';
import { cmdDoor, DOOR_HELP } from './commands/door.mjs';
import { cmdAgent, AGENT_HELP } from './commands/agent.mjs';
import { cmdDoctor, DOCTOR_HELP } from './commands/doctor.mjs';
import { cmdArtist, ARTIST_HELP } from './commands/artist.mjs';
import { LANES, cmdLane } from './commands/lanes.mjs';
import { EXIT } from '../kit/constants.mjs';

const ANSI = { red: 31, green: 32, yellow: 33, dim: 2, bold: 1 };

// TERMINAL SAFETY. A file name from a stranger's checkout, a line of a stranger's SOUL.md or a field of a stranger's config is DATA, and some of it reaches a message (found while
// hardening the sandbox mapper: `agent adopt` echoed "a<ESC>[2Jb.md" — the owner's terminal would have cleared). Every line the CLI prints passes through here: C0/C1 controls (but not
// newline and tab), DEL, line/paragraph separators and bidi marks become a visible \uXXXX escape (which is also a valid escape inside a JSON string, so --json output still parses to
// the same value); the only escape sequences that pass are the colours `paint` itself writes (ESC [ 0|1|2|31|32|33 m).
const TERMINAL_UNSAFE = /(\u001b\[(?:0|1|2|31|32|33)m)|[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
export const terminalSafe = (s) => String(s).replace(TERMINAL_UNSAFE, (m, own) => own || '\\u' + m.charCodeAt(0).toString(16).padStart(4, '0'));

function makeCtx(io) {
  const out = io.stdout || process.stdout;
  const err = io.stderr || process.stderr;
  const env = io.env || process.env;
  const isTTY = io.isTTY !== undefined ? io.isTTY : !!out.isTTY;
  const color = isTTY && !env.NO_COLOR && env.TERM !== 'dumb';
  return {
    cwd: io.cwd || process.cwd(),
    env,
    isTTY,
    color,
    line: (s = '') => { out.write(terminalSafe(s) + '\n'); },
    errLine: (s = '') => { err.write(terminalSafe(s) + '\n'); },
    paint: (c, s) => (color && ANSI[c] ? '\u001b[' + ANSI[c] + 'm' + s + '\u001b[0m' : s),
  };
}

export const HELP = `ohana — give any front door an Open Source Orchestra frame (the ʻOhana Sanctuary Door Kit)

  ohana init [dir] …          write ohana.config.json and the kit (level 0: --frame-only · default · --full)
  ohana door add …            inject/refresh the frame tag and dataset in every *.html (--dry-run | --check)
  ohana agent new|adopt …     put an agent on the door; lineage is appended, never broken (--as <slug> adopts beside an existing one)
  ohana doctor [--json]       everything checkable offline
  ohana artist add|list|verify|shares   a seat in the Orchestra: <slug>.<owner.ens>, a signed roster, the unsigned calldata the owner's wallet signs, the even gift
  ohana gift|pit|theater|radio|sanctuary|bell|hub|failover|dev …   the sibling packages (exit 2 with a plain sentence when one is not built here)
  ohana bell once|run         the bell: wakes a sleeping agent only when a visitor rings · ohana failover --to <runtime>: the blackout button
  ohana dev [--once]          the whole door on loopback in one command (writes nothing into your project)

  exit codes: 0 ok · 1 check failed / changes pending · 2 usage · 3 refused by a law
  keys, seeds and passphrases are never accepted on the command line; the kit only ever handles PUBLIC addresses.
  Nothing is deployed, published, posted or spent by this tool.   ohana <command> --help for details.`;

const HELPS = { init: INIT_HELP, door: DOOR_HELP, agent: AGENT_HELP, doctor: DOCTOR_HELP, artist: ARTIST_HELP };

export async function main(argv, io = {}) {
  const ctx = makeCtx(io);
  try {
    const h = argvHygiene(argv);
    if (h) {
      throw new CliError(EXIT.LAW, 'refused: ' + h.flag + ' would put a ' + (h.why === 'flag' ? 'secret' : 'secret-looking value') + ' in the process list (law L2). Keys and passphrases come from the owner by FILE or file descriptor (--key-file, --passphrase-file), never from the command line. Nothing was read or written.');
    }
    const [cmd, ...rest] = argv;
    if (!cmd) { ctx.line(HELP); return EXIT.USAGE; }
    if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
      if (rest[0] && LANES[rest[0]]) return await cmdLane(rest[0], ['--help'], ctx);
      ctx.line(rest[0] && HELPS[rest[0]] ? HELPS[rest[0]] : HELP);
      return EXIT.OK;
    }
    if (cmd === '--version' || cmd === '-v') {
      const pj = JSON.parse(readFileSync(join(packageDir(), 'package.json'), 'utf8'));
      ctx.line('ohana ' + pj.version + ' (door-kit · spec ohana-door/0.1)');
      return EXIT.OK;
    }
    if (cmd === 'init') return await cmdInit(rest, ctx);
    if (cmd === 'door') return await cmdDoor(rest, ctx);
    if (cmd === 'agent') return await cmdAgent(rest, ctx);
    if (cmd === 'doctor') return await cmdDoctor(rest, ctx);
    if (cmd === 'artist') return await cmdArtist(rest, ctx);
    if (LANES[cmd]) return await cmdLane(cmd, rest, ctx);
    throw new CliError(EXIT.USAGE, 'unknown command "' + String(cmd).slice(0, 40) + '" (try: ohana --help)');
  } catch (e) {
    if (e instanceof CliError) {
      ctx.errLine('ohana: ' + e.message);
      return e.exitCode;
    }
    // never a stack trace unless asked (and never an environment dump)
    ctx.errLine('ohana: internal error — ' + String((e && e.message) || e).split('\n')[0].slice(0, 200) + ' (set OHANA_DEBUG=1 for the stack)');
    if (ctx.env.OHANA_DEBUG) ctx.errLine(String(e && e.stack));
    return EXIT.CHECK;
  }
}
