// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana door add [--dry-run|--check] — inject/refresh the frame tag and dataset in every *.html (idempotent, marker blocks).
import { parseFlags, usage } from '../args.mjs';
import { requireProject, resolveRoot, runBuild, failFromBuild, finish, deepMerge, surfacesExist } from '../project.mjs';
import { loadProject } from '../io.mjs';
import { EXIT } from '../../kit/constants.mjs';

const SPEC = { bool: ['dry-run', 'check', 'help', 'csp', 'no-csp'], string: ['frames', 'dir', 'config'], alias: { '-h': 'help', '-C': 'dir' } };

export async function cmdDoor(argv, ctx) {
  const [sub, ...rest] = argv;
  if (!sub || sub === '--help' || sub === '-h') { ctx.line(DOOR_HELP); return EXIT.OK; }
  if (sub !== 'add') throw usage('unknown door command "' + sub + '" (try: ohana door add)');
  const { flags, positional } = parseFlags(rest, SPEC);
  if (flags.help) { ctx.line(DOOR_HELP); return EXIT.OK; }
  if (positional.length) throw usage('door add takes no arguments (use -C <dir> to name the project)');
  if (flags['dry-run'] && flags.check) throw usage('choose --dry-run or --check, not both');
  const root = resolveRoot(ctx, flags.dir);
  let raw = requireProject(root);
  if (flags.frames) {
    if (!/^(?:cdn|vendored)$/.test(flags.frames)) throw usage('--frames must be "cdn" or "vendored"');
    raw = deepMerge(raw, { frame: { host: flags.frames } });
  }
  if (flags.csp && flags['no-csp']) throw usage('choose --csp or --no-csp, not both');
  if (flags.csp) raw = deepMerge(raw, { frame: { csp: 'all' } });
  if (flags['no-csp']) raw = deepMerge(raw, { frame: { csp: 'off' } });
  const snapshot = loadProject(root);
  const { result } = runBuild(ctx, root, raw, { level: 0, surfaces: surfacesExist(snapshot, raw), packs: false, frames: flags.frames, snapshot });
  if (!result.ok) failFromBuild(result);
  const refused = Object.entries(result.report.pages).filter(([, r]) => r.status === 'refused');
  const code = finish(ctx, root, result, flags, { verb: 'door add' });
  if (code === EXIT.OK && refused.length && !flags['dry-run']) {
    // pages that cannot be parsed safely are left untouched: report it as a failed check, never as success
    ctx.line(ctx.paint('yellow', refused.length + ' page(s) could not be patched safely: ' + refused.map(([p, r]) => p + ' (' + r.reason + ')').join(', ')));
    return EXIT.CHECK;
  }
  if (code === EXIT.CHECK) return code;
  if (flags.check && refused.length) return EXIT.CHECK;
  return code;
}

export const DOOR_HELP = `ohana door add [-C dir] [--frames cdn|vendored] [--csp | --no-csp] [--dry-run | --check]
  Writes the frame dataset (frames/doors/<host>.json) and puts ONE <script> tag, between marker comments, before </body> in every page.
  Run it twice: the second run changes nothing. Pages it cannot parse safely are left untouched and reported (exit 1).
  The ʻŌlelo lang.js tag, if a page has one, is never touched; a frame tag you wrote by hand is left alone.
  The theater and radio pages carry a Content-Security-Policy block; the kit writes the policy the frame can run under into it (script-src 'self' + the frames host, style-src 'unsafe-inline' for the frame's own styles,
  connect-src the hub — no 'unsafe-eval', no inline script, no wildcard). --csp does the same for EVERY page that wears the frame (your own inline scripts would be blocked); --no-csp leaves every policy alone.`;
