// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// THE ONE PLACE where a public agent pack becomes the Reserve's sandbox layout (law L14 keeps the pack's lineage; this file only maps paths).
//
//   agents/<slug>/ is the PUBLIC pack (Agent Pack v0.1: SOUL.md, agent.yaml, fork.json, BOOT.md, NOTICE at its root).
//   The Reserve's sandbox / capsule layout is DERIVED from it — never edited by hand, never the other way round:
//
//     SOUL.md agent.yaml fork.json BOOT.md NOTICE   →  core/<same name>                  (the soul: byte for byte)
//     MEMORY.seed.md                                →  memory/MEMORY.seed.md
//     memory/** skills/** tasks/** project-packs/** →  the same path
//     (no project-packs/<door>/ in the pack)        →  project-packs/<door>/memory/door.md   (DERIVED: public facts of this door, from ohana.config.json)
//         — under memory/ ON PURPOSE: a runtime reads a door's facts from <project pack>/memory/**/*.md only (reserve scope.mjs), so a door.md at the
//         pack's root would be written, encrypted, restored — and never read by any runtime (integration finding I-3, docs/INTEGRATION-ISSUES.md)
//     anything else (README.md, docs, …)            →  not mapped: outside the capsule policy; reported, never copied
//
// `ohana agent adopt` reports this mapping; `ohana sanctuary register` stages exactly this. A test round-trips it through
// adopt → register → rest → wake: the restored `core/` equals the pack's files byte for byte.
// PURE: no node:, no fs, no process.
import { isDeniedPath } from './agents.mjs';
import { capsulePathProblem } from './path.mjs';

export const SANDBOX_RULE = Object.freeze({
  core: Object.freeze(['SOUL.md', 'agent.yaml', 'fork.json', 'BOOT.md', 'NOTICE']),
  required: Object.freeze(['SOUL.md', 'fork.json']),   // an agent without a soul does not start; without its lineage it is not registered (L14). The rest is reported, never blocks
  seed: Object.freeze({ 'MEMORY.seed.md': 'memory/MEMORY.seed.md' }),
  keep: Object.freeze(['memory/', 'skills/', 'tasks/', 'project-packs/']),
  derived: 'project-packs/<door>/memory/door.md',
});

const PROJECT_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** The public facts of a door as the project pack the bell wakes an agent into (`project:<door>`). No wallet, no key, no private path. */
export function doorPackText({ door, siteName, origin, ownerName, contact }) {
  // REUSE-IgnoreStart  (the tags below are written INTO the derived door pack; they are not this file's own licence)
  return `<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
<!-- Derived by ohana from ohana.config.json: public facts of this door only. -->
# The door: ${siteName}

- Address: ${origin}
- Kept by: ${ownerName}
- Takedown first, questions second: ${contact || 'write to the owner of this door'}
- I am an AI agent (a machine) and I say so. I answer only for this door (${door}); what belongs to another door stays with it.
`;
  // REUSE-IgnoreEnd
}

/**
 * pack: Map<pack-relative path, text>. facts: { door, siteName, origin, ownerName, contact? }.
 * → { files: Map<sandbox path, text>, mapped: [{ from, to }], derived: [path], skipped: [{ path, reason }], missing: [core files the pack lacks],
 *     missingRequired: [the required ones among them (SOUL.md, fork.json) — registering is refused until they exist] }
 */
export function deriveSandbox(pack, facts) {
  const files = new Map(); const mapped = []; const skipped = []; const derived = []; const missing = [];
  const put = (from, to, text) => { files.set(to, text); mapped.push({ from, to }); };
  // the soul's own files first, in the rule's order; everything else by path — so the report, and the order of `files`, never depend on how the pack was read
  const rank = (p) => { const i = SANDBOX_RULE.core.indexOf(p); return i < 0 ? SANDBOX_RULE.core.length : i; };
  for (const [path, text] of [...pack].sort((a, b) => (rank(a[0]) - rank(b[0])) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    if (typeof text !== 'string') { skipped.push({ path, reason: 'not-text' }); continue; }
    const bad = capsulePathProblem(path);   // L4: a name with a dot-segment, an empty segment, a backslash, a control character … is never mapped (capsule-core would refuse it, and a stager must never join it)
    if (bad) { skipped.push({ path, reason: 'unsafe-path (' + bad + ')' }); continue; }
    if (isDeniedPath(path)) { skipped.push({ path, reason: 'denied-path' }); continue; }
    if (SANDBOX_RULE.core.includes(path)) put(path, 'core/' + path, text);
    else if (SANDBOX_RULE.seed[path]) put(path, SANDBOX_RULE.seed[path], text);
    else if (SANDBOX_RULE.keep.some((p) => path.startsWith(p))) put(path, path, text);
    else skipped.push({ path, reason: 'outside the capsule policy' });
  }
  for (const c of SANDBOX_RULE.core) if (!pack.has(c)) missing.push(c);
  const missingRequired = missing.filter((c) => SANDBOX_RULE.required.includes(c));
  const door = facts && facts.door;
  if (door && PROJECT_NAME.test(door) && ![...files.keys()].some((p) => p.startsWith('project-packs/' + door + '/'))) {
    const to = 'project-packs/' + door + '/memory/door.md';
    files.set(to, doorPackText(facts));
    derived.push(to);
  }
  return { files, mapped, derived, skipped, missing, missingRequired };
}
