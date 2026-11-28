// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The commands that belong to sibling packages (Phase 2 of task F). Until a sibling package is built, the command says so and exits 2
// — never a stack trace. WIRED lists what is connected to a real package (all of them, since run 2: gift · pit · theater · radio · sanctuary ·
// bell · hub · failover · dev).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { usage, CliError } from '../args.mjs';
import { packageDir } from '../io.mjs';
import { EXIT } from '../../kit/constants.mjs';

export const LANES = {
  gift: { pkg: 'gift-rail', entry: 'src/manifest.mjs', subs: ['config', 'verify', 'sign'] },
  pit: { pkg: 'pit-kit', entry: 'src/index.mjs', subs: ['init', 'check'] },
  theater: { pkg: 'pit-kit', entry: 'src/index.mjs', subs: ['init', 'add'] },
  radio: { pkg: 'pit-kit', entry: 'src/index.mjs', subs: ['init', 'add'] },
  sanctuary: { pkg: 'reserve', entry: 'src/index.mjs', subs: ['init', 'register', 'rest', 'wake', 'drill', 'status', 'keys'] },
  bell: { pkg: 'bell', entry: 'src/bell.mjs', subs: ['run', 'once'] },
  hub: { pkg: 'bell', entry: 'src/hub-local.mjs', subs: ['dev', 'deploy'] },
  failover: { pkg: 'reserve', entry: 'src/index.mjs', subs: [] },
  dev: { pkg: 'bell', entry: 'src/bell.mjs', subs: [] },
};
// `dev` and `bell` need the Reserve too (the bell wakes real agents); `failover` is the Reserve's own operation
const ALSO = { bell: [['reserve', 'src/index.mjs']], dev: [['reserve', 'src/index.mjs']] };

export function siblingBuilt(pkg, entry) {
  return existsSync(join(packageDir(), '..', pkg, entry));
}

/** The set of commands wired to a built sibling package in this release of the door kit. */
export const WIRED = new Set(['gift', 'pit', 'theater', 'radio', 'sanctuary', 'hub', 'bell', 'failover', 'dev']);

export async function cmdLane(name, argv, ctx) {
  const lane = LANES[name];
  const [sub] = argv;
  if (lane.subs.length && sub && !sub.startsWith('-') && !lane.subs.includes(sub)) throw usage('unknown ' + name + ' command "' + sub + '" (try: ' + lane.subs.join(', ') + ')');
  if (!siblingBuilt(lane.pkg, lane.entry)) throw new CliError(EXIT.USAGE, 'package ' + lane.pkg + ' is not built yet — `ohana ' + name + '` needs it (see docs/STATUS.md)');
  for (const [pkg, entry] of ALSO[name] || []) if (!siblingBuilt(pkg, entry)) throw new CliError(EXIT.USAGE, 'package ' + pkg + ' is not built yet — `ohana ' + name + '` needs it (see docs/STATUS.md)');
  if (!WIRED.has(name)) throw new CliError(EXIT.USAGE, 'package ' + lane.pkg + ' is built, but `ohana ' + name + '` is not wired to it in this release of the door kit yet');
  if (name === 'gift') return (await import('../lanes/gift.mjs')).cmdGift(argv, ctx);
  if (name === 'pit' || name === 'theater' || name === 'radio') return (await import('../lanes/pit.mjs')).cmdPit(name, argv, ctx);
  if (name === 'sanctuary') return (await import('../lanes/sanctuary.mjs')).cmdSanctuary(argv, ctx);
  if (name === 'hub') return (await import('../lanes/hub.mjs')).cmdHub(argv, ctx);
  if (name === 'bell') return (await import('../lanes/bell.mjs')).cmdBell(argv, ctx);
  if (name === 'failover') return (await import('../lanes/sanctuary.mjs')).cmdFailover(argv, ctx);
  if (name === 'dev') return (await import('../lanes/dev.mjs')).cmdDev(argv, ctx);
  throw new CliError(EXIT.USAGE, '`ohana ' + name + '` is not wired yet');
}
