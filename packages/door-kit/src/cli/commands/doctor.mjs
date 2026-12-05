// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana doctor [--json] [--audit] — everything checkable offline, in one command.
import { existsSync } from 'node:fs';
import { parseFlags, usage } from '../args.mjs';
import { loadProject } from '../io.mjs';
import { resolveRoot, today, registryChains } from '../project.mjs';
import { cliDoctorChecks } from '../doctor-extra.mjs';
import { buildDoctorChecks, summarize } from '../../kit/doctor.mjs';
import { EXIT } from '../../kit/constants.mjs';

const SPEC = { bool: ['json', 'audit', 'help'], string: ['dir'], alias: { '-h': 'help', '-C': 'dir' } };
const TAG = { pass: '[pass]', fail: '[FAIL]', warn: '[warn]', skip: '[skip]' };
const COLOR = { pass: 'green', fail: 'red', warn: 'yellow', skip: 'dim' };

export async function cmdDoctor(argv, ctx) {
  const { flags, positional } = parseFlags(argv, SPEC);
  if (flags.help) { ctx.line(DOCTOR_HELP); return EXIT.OK; }
  if (positional.length) throw usage('doctor takes no arguments (use -C <dir> to name the project)');
  const root = resolveRoot(ctx, flags.dir);
  if (!existsSync(root)) throw usage('not a directory: ' + root);
  const snap = loadProject(root);
  const results = buildDoctorChecks(snap.files, { today: today(ctx), chains: registryChains(), allPaths: snap.allPaths });
  // the checks that need the disk or the sibling packages: the bell's own parser, the Reserve's own labels, key-file modes, the packages themselves
  results.push(...await cliDoctorChecks(root, snap, { chains: registryChains(), env: ctx.env }));

  if (flags.audit) {
    const { runAudit } = await import('../../audit/frame-audit.mjs').catch(() => ({ runAudit: null }));
    if (!runAudit) throw usage('the browser audit is not available in this install');
    results.push(await runAudit(root, snap, ctx));
  }

  const sum = summarize(results);
  const missing = results.find((r) => r.id === 'config.present' && r.status === 'fail');
  const exit = missing ? EXIT.USAGE : sum.exit;
  if (flags.json) {
    ctx.line(JSON.stringify({ ok: sum.ok, exit, summary: { pass: sum.pass, fail: sum.fail, warn: sum.warn, skip: sum.skip }, results }, null, 2));
    return exit;
  }
  ctx.line(ctx.paint('bold', 'ohana doctor'));
  for (const r of results) {
    ctx.line(ctx.paint(COLOR[r.status], TAG[r.status]) + ' ' + r.title + ' — ' + r.message);
    if (r.status !== 'pass') for (const d of r.details || []) ctx.line('       · ' + d);
  }
  ctx.line('');
  ctx.line(results.length + ' checks: ' + sum.pass + ' pass · ' + sum.warn + ' warn · ' + sum.fail + ' fail · ' + sum.skip + ' skipped' + (exit ? ' → exit ' + exit : ' → all clear'));
  return exit;
}

export const DOCTOR_HELP = `ohana doctor [-C dir] [--json] [--audit]
  Offline checks: configuration · secrets · frame dataset (schema, merged) · law L21 (forks pay themselves) · the tag once per page ·
  vendored frame intact · second run changes nothing · links · notices and credit · agent lineage · agent surfaces · honest wording ·
  the Reserve's public view (spec §2: only public fields, nothing private) · the bell's configuration read by the bell's OWN parser ·
  key files are owner-only (modes only) · the sibling packages behind your lanes are present · every pack's ENS field is <slug>.<owner.ens> (the chain
  is read only with OHANA_LIVE=1: two public RPCs that must agree, keyless, through packages/ens-names).
  exit 0 all clear · 1 a check failed · 2 not an ohana project · 3 refused by a law (secrets, wallet checksum, L21, lineage …)
  --audit  also run the frame audit in a headless browser (desktop + 390 px: no covered text, no overlap, one ✕); needs Playwright.`;
