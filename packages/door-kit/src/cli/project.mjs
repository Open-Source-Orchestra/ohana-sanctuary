// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// CLI plumbing shared by init / door / agent: read the config, run the pure kit, plan the changes against the disk, print, apply.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildKit } from '../kit/build.mjs';
import { unifiedDiff } from '../kit/diff.mjs';
import { DEFAULT_CHAINS, EXIT } from '../kit/constants.mjs';
import { loadProject, loadVendoredAssets, safeAbs, writeFiles, packageDir } from './io.mjs';
import { patchTextBlock } from '../kit/textblock.mjs';
import { gitignoreLines } from '../kit/surfaces.mjs';
import { CliError, usage, refuse } from './args.mjs';

export const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

export function deepMerge(a, b) {
  if (!isObj(a) || !isObj(b)) return b === undefined ? a : b;
  const out = { ...a };
  for (const k of Object.keys(b)) out[k] = isObj(a[k]) && isObj(b[k]) ? deepMerge(a[k], b[k]) : b[k];
  return out;
}

export function today(ctx) {
  const t = ctx.env && ctx.env.OHANA_TODAY;
  return t && /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : new Date().toISOString().slice(0, 10);
}

/** The CAIP-2 ids the gift registry knows (sibling package when built; otherwise the five defaults). */
export function registryChains() {
  const f = join(packageDir(), '..', 'gift-rail', 'registry', 'chains.json');
  try {
    const j = JSON.parse(readFileSync(f, 'utf8'));
    const ids = (j.chains || []).map((c) => c.caip2).filter((x) => typeof x === 'string');
    if (ids.length) return new Set(ids);
  } catch (e) { /* not built yet */ }
  return new Set(DEFAULT_CHAINS);
}

export function readJsonFile(path, what) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch (e) { throw usage('cannot read ' + what + ' (' + path + ')'); }
  try { return JSON.parse(text); } catch (e) { throw usage(what + ' is not valid JSON'); }
}

export function resolveRoot(ctx, dir) {
  const root = resolve(ctx.cwd, dir || '.');
  return root;
}

export function requireProject(root) {
  if (!existsSync(root) || !statSync(root).isDirectory()) throw usage('not a directory: ' + root);
  const cfg = join(root, 'ohana.config.json');
  if (!existsSync(cfg)) throw usage('no ohana.config.json in ' + root + ' — run `ohana init` first');
  return readJsonFile(cfg, 'ohana.config.json');
}

/** Does the project already hold the bell's configuration? Then every build keeps it in step with ohana.config.json (it never drifts; none creates it unasked below level 2). */
export function bellExists(snapshot, rawConfig) {
  const p = isObj(rawConfig) && isObj(rawConfig.chat) && typeof rawConfig.chat.bell === 'string' ? rawConfig.chat.bell.replace(/^\.\//, '') : 'bell/bell.config.json';
  return snapshot.files.has(p);
}

/** Run the pure builder against the project on disk. Returns { result, snapshot, vendored }. */
export function runBuild(ctx, root, rawConfig, { level, frames, extraFiles, snapshot: snap, surfaces, packs, facts, bell }) {
  const snapshot = snap || (existsSync(root) ? loadProject(root) : { files: new Map(), allPaths: new Set(), skipped: [] });
  const existing = new Map(snapshot.files);
  if (extraFiles) for (const [p, c] of extraFiles) existing.set(p, c);   // what a lane is about to write wins over what is on disk
  const wantsVendored = (frames || (isObj(rawConfig.frame) && rawConfig.frame.host)) === 'vendored';
  const vendored = wantsVendored ? loadVendoredAssets() : { assets: new Map(), version: null };
  const result = buildKit(rawConfig, { level, surfaces, packs, bell: bell !== undefined ? bell : (level >= 2 ? undefined : bellExists(snapshot, rawConfig)), facts, frames, existing, assets: vendored.assets, framesVersion: vendored.version || undefined, today: today(ctx), chains: registryChains() });
  return { result, snapshot, existing, vendored };
}

/** Do the agent surfaces already exist in this project? Then every command refreshes them (they must never drift); none creates them unasked. */
export function surfacesExist(snapshot, rawConfig) {
  const dir = isObj(rawConfig) && isObj(rawConfig.site) && typeof rawConfig.site.dir === 'string' && rawConfig.site.dir !== '.' ? rawConfig.site.dir.replace(/\/+$/, '') + '/' : '';
  return snapshot.files.has(dir + 'llms.txt') || snapshot.files.has(dir + '.well-known/ohana.json');
}

/**
 * Before the first private key is written, make sure the project's .gitignore lists the private places (the managed block, anchored: /sanctuary,
 * /bell/.hub-key …). Level-0 projects have no .gitignore yet, and `git add -A` must never be able to publish a key. → true when it wrote the file.
 */
export function ensureGitignore(root, cfg) {
  let existing = '';
  try { existing = readFileSync(safeAbs(root, '.gitignore'), 'utf8'); } catch (e) { if (e instanceof CliError) throw e; existing = ''; }
  const r = patchTextBlock(existing, { piece: 'gitignore', lines: gitignoreLines(cfg), style: 'hash' });
  if (r.status === 'refused') throw refuse('refused: .gitignore has ohana markers that are not in order — fix them by hand before keys are created (nothing was written)');
  if (!r.changed) return false;
  writeFiles(root, [{ path: '.gitignore', content: r.text }]);
  return true;
}

export function failFromBuild(result) {
  const lines = result.errors.map((e) => '  ' + (e.path ? e.path + ' — ' : '') + e.message);
  const code = result.refused || result.errors.some((e) => e.law) ? EXIT.LAW : EXIT.USAGE;
  throw new CliError(code, (code === EXIT.LAW ? 'refused by a law:\n' : 'the configuration is not valid:\n') + lines.join('\n'));
}

function diskText(root, path) {
  let abs;
  try { abs = safeAbs(root, path); } catch (e) { throw e; }
  if (!existsSync(abs)) return null;
  try { return readFileSync(abs, 'utf8'); } catch (e) { return null; }
}

/** Compare the build result with the disk → [{ path, kind: 'create'|'update'|'same', content, old }] */
export function planChanges(root, files) {
  const plan = [];
  for (const [path, content] of files) {
    const old = existsSync(root) ? diskText(root, path) : null;
    if (typeof content !== 'string') {
      // binary-safe: compare bytes
      let same = false;
      try { const abs = safeAbs(root, path); same = existsSync(abs) && Buffer.compare(readFileSync(abs), Buffer.from(content)) === 0; } catch (e) { same = false; }
      plan.push({ path, kind: same ? 'same' : (old === null ? 'create' : 'update'), content, old });
    } else plan.push({ path, kind: old === null ? 'create' : old === content ? 'same' : 'update', content, old });
  }
  return plan;
}

export function printPlan(ctx, plan, { verbose = false } = {}) {
  const sym = { create: '+', update: '~', same: '=' };
  for (const p of plan) {
    if (p.kind === 'same' && !verbose) continue;
    ctx.line(' ' + ctx.paint(p.kind === 'create' ? 'green' : p.kind === 'update' ? 'yellow' : 'dim', sym[p.kind]) + ' ' + p.path);
  }
  const same = plan.filter((p) => p.kind === 'same').length;
  if (same && !verbose) ctx.line(' ' + ctx.paint('dim', '= ' + same + ' file(s) already up to date'));
}

export function printDiffs(ctx, plan) {
  for (const p of plan) {
    if (p.kind === 'same') continue;
    const bin = typeof p.content !== 'string';
    ctx.line(bin ? '(binary or non-text) ' + p.path : unifiedDiff(p.kind === 'create' ? null : p.old, p.content, p.path).replace(/\n$/, ''));
  }
}

export function applyPlan(root, plan) {
  const todo = plan.filter((p) => p.kind !== 'same').map((p) => ({ path: p.path, content: p.content }));
  return writeFiles(root, todo);
}

/** Shared tail of init / door add: plan → (dry-run | check | write) → exit code. */
export function finish(ctx, root, result, flags, { verb }) {
  const plan = planChanges(root, result.files);
  const changes = plan.filter((p) => p.kind !== 'same');
  for (const w of result.warnings || []) ctx.line(ctx.paint('yellow', 'note') + ' ' + w.path + ' — ' + w.message);
  if (flags['dry-run']) {
    ctx.line(ctx.paint('bold', 'ohana ' + verb + ' --dry-run') + ' — ' + changes.length + ' change(s), nothing written');
    printDiffs(ctx, plan);
    for (const n of result.notes) ctx.line(ctx.paint('dim', '· ' + n));
    return EXIT.OK;
  }
  if (flags.check) {
    printPlan(ctx, plan);
    if (changes.length) { ctx.line(ctx.paint('yellow', changes.length + ' change(s) pending — run `ohana ' + verb + '`')); return EXIT.CHECK; }
    ctx.line(ctx.paint('green', 'up to date'));
    return EXIT.OK;
  }
  applyPlan(root, plan);
  printPlan(ctx, plan);
  for (const n of result.notes) ctx.line(ctx.paint('dim', '· ' + n));
  ctx.line(ctx.paint('green', changes.length ? 'done — ' + changes.length + ' file(s) written' : 'nothing to change — already up to date'));
  return EXIT.OK;
}

void refuse;

/**
 * After a sibling lane has written (or is about to write) files: rebuild the frame dataset and the agent surfaces so they say what the
 * project now contains — the 🌊 door, the theater and radio pieces, the x402 line. `extra` = Map<project path, content> the lane adds.
 */
export function refresh(ctx, root, raw, { extra, facts, flags, verb, notes }) {
  const snapshot = loadProject(root);
  const { result } = runBuild(ctx, root, raw, { level: 0, surfaces: surfacesExist(snapshot, raw), packs: false, extraFiles: extra, facts, snapshot });
  if (!result.ok) failFromBuild(result);
  if (extra) for (const [p, c] of extra) if (!result.files.has(p)) result.files.set(p, c);   // a lane page that the kit patched (the frame tag) keeps the patch
  if (notes) result.notes.unshift(...notes);
  return finish(ctx, root, result, flags, { verb });
}
