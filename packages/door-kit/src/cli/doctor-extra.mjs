// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The doctor checks that need the DISK or the sibling packages (the pure ones live in src/kit/doctor.mjs):
//   bell.config      the bell's OWN strict parser (packages/bell) accepts bell/bell.config.json — no secret value, https or literal-loopback hubs, paths, ranges
//   reserve.states   the public view's states are the labels the REAL Reserve (packages/reserve) writes; door-kit's own list has not drifted from it
//   keys.perms       private key files are readable by their owner alone (bell/.hub-key, sanctuary/keys/*, a runtime key_file) — modes only, contents are never read
//   lanes.packages   the sibling packages this project's files rely on are present (so `ohana bell|sanctuary|dev|failover` can run here)
//   private.layout   (DOOR-1) sanctuary/, bell/ and every pack folder are REAL folders — a checkout can ship `sanctuary -> assets`, and git keeps links —
//                    and no key material (*.pkcs8, ref.key, .hub-key …) lies anywhere but inside them (exit 3: names only, contents are never read)
//   ens.names        every pack with an `ens:` field names exactly <slug>.<owner.ens> (offline); with OHANA_LIVE=1 (or OHANA_ENS_FIXTURES=<recorded answers>) the name is READ through
//                    packages/ens-names on two RPCs that must agree — keyless, never a write; a name that holds nothing yet is a warning, RPCs that disagree are a failure
// Results have the same shape as the pure checks: { id, title, status: pass|fail|warn|skip, exit, message, details[] }. Nothing here prints or reads a secret.
import { existsSync, statSync, readdirSync, lstatSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { packageDir, assertPrivateLayout } from './io.mjs';
import { validateConfig } from '../kit/config.mjs';
import { normalizeRel } from '../kit/path.mjs';
import { PUBLIC_STATES } from '../kit/doctor.mjs';
import { readFileSync } from 'node:fs';

const R = (id, title, status, message, extra = {}) => ({ id, title, status, exit: status === 'fail' ? (extra.exit || 1) : 0, message, details: extra.details || [] });
const sib = (pkg, ...p) => join(packageDir(), '..', pkg, ...p);
const have = (pkg, entry) => existsSync(sib(pkg, entry));
const loose = (st) => (st.mode & 0o077) !== 0;
const modeText = (st) => '0' + (st.mode & 0o777).toString(8);

export async function cliDoctorChecks(root, snap, opts = {}) {
  const out = [];
  const text = snap.files.get('ohana.config.json');
  let raw = null;
  try { raw = JSON.parse(text); } catch (e) { return out; }
  const v = validateConfig(raw, { chains: opts.chains });
  if (!v.ok) return out;
  const cfg = v.config;
  const bellRel = normalizeRel(cfg.chat.bell) || 'bell/bell.config.json';
  const bellAbs = join(root, bellRel);
  const bellText = snap.files.get(bellRel);
  const viewRel = (cfg.site.dir && cfg.site.dir !== '.' ? normalizeRel(cfg.site.dir) + '/' : '') + '.well-known/ohana-reserve.json';
  const viewText = snap.files.get(viewRel);
  const hasSanctuary = existsSync(join(root, 'sanctuary')) || typeof viewText === 'string';

  // ── the bell's own parser ──
  if (typeof bellText === 'string') {
    if (!have('bell', 'src/config.mjs')) out.push(R('bell.config', 'the bell reads its configuration', 'skip', 'package bell is not built here, so only the kit\'s own checks ran on ' + bellRel));
    else {
      try {
        const B = await import(pathToFileURL(sib('bell', 'src', 'index.mjs')).href);
        const c = B.loadConfigFile(bellAbs);
        const agentSlugs = new Set(cfg.agents.map((a) => a.slug));
        const stray = c.hubs.flatMap((h) => [h.default, ...Object.values(h.faces)]).filter((s) => !agentSlugs.has(s));
        out.push(stray.length
          ? R('bell.config', 'the bell reads its configuration', 'fail', 'the bell accepts ' + bellRel + ', but it routes to agent(s) this door does not have: ' + [...new Set(stray)].join(', '), { details: ['run `ohana door add` — the kit regenerates the routing from ohana.config.json'] })
          : R('bell.config', 'the bell reads its configuration', 'pass', 'the bell\'s own strict parser accepts ' + bellRel + ' (' + c.hubs.length + ' hub, door ' + c.hubs[0].door + ', default agent ' + c.hubs[0].default + ')'));
      } catch (e) {
        const msg = String((e && e.message) || e).split('\n')[0].slice(0, 300);
        const law = /secret|https|loopback|"full"|only the owner/i.test(msg);
        out.push(R('bell.config', 'the bell reads its configuration', 'fail', msg, { exit: law ? 3 : 1 }));
      }
    }
  }

  // ── the public view against the REAL Reserve's labels ──
  if (typeof viewText === 'string') {
    if (!have('reserve', 'src/states.mjs')) out.push(R('reserve.states', 'public states match the Reserve', 'skip', 'package reserve is not built here, so the states were checked against the kit\'s own list only'));
    else {
      try {
        const S = await import(pathToFileURL(sib('reserve', 'src', 'states.mjs')).href);
        const real = new Set(Object.values(S.PUBLIC_LABEL));
        const drift = PUBLIC_STATES.filter((x) => !real.has(x)).concat([...real].filter((x) => !PUBLIC_STATES.includes(x)));
        let j = null; try { j = JSON.parse(viewText); } catch (e) { j = null; }
        const bad = j && Array.isArray(j.agents) ? j.agents.filter((a) => !real.has(a && a.state)).map((a) => String(a && a.state).slice(0, 40)) : [];
        if (bad.length) out.push(R('reserve.states', 'public states match the Reserve', 'fail', bad.length + ' state(s) in ' + viewRel + ' are not labels the Reserve writes: ' + bad.join(', ')));
        else if (drift.length) out.push(R('reserve.states', 'public states match the Reserve', 'warn', 'door-kit\'s list of public states differs from the Reserve\'s: ' + drift.join(', ') + ' — update src/kit/doctor.mjs PUBLIC_STATES'));
        else out.push(R('reserve.states', 'public states match the Reserve', 'pass', 'every state is one of the Reserve\'s own public labels, and door-kit\'s list agrees with it'));
      } catch (e) { out.push(R('reserve.states', 'public states match the Reserve', 'warn', 'could not load packages/reserve (' + String((e && e.code) || (e && e.name) || 'error') + ')')); }
    }
  }

  // ── key files are private (modes only; contents are never read) ──
  const bad = []; let seen = 0;
  const probe = (abs, rel, { dir = false, pub = false } = {}) => {
    let st; try { st = statSync(abs); } catch (e) { return; }
    seen++;
    if (!pub && loose(st)) bad.push(rel + ' is ' + modeText(st) + ' — ' + (dir ? 'a key folder must be 0700' : 'a private key file must be 0600'));
  };
  if (typeof bellText === 'string') {
    let b = null; try { b = JSON.parse(bellText); } catch (e) { b = null; }
    for (const h of (b && Array.isArray(b.hubs) ? b.hubs : [])) if (h && typeof h.key_file === 'string') { const abs = resolve(dirname(bellAbs), h.key_file); if (abs.startsWith(root + sep)) probe(abs, abs.slice(root.length + 1)); else probe(abs, '(a key file outside the project)'); }
  }
  const keys = join(root, 'sanctuary', 'keys');
  if (existsSync(keys)) {
    probe(keys, 'sanctuary/keys', { dir: true });
    try { for (const f of readdirSync(keys)) probe(join(keys, f), 'sanctuary/keys/' + f, { pub: f.endsWith('.pub') }); } catch (e) { /* unreadable folder: the Reserve will say so */ }
  }
  for (const r of cfg.sanctuary.runtimes || []) if (r.key_file) probe(resolve(root, normalizeRel(r.key_file)), normalizeRel(r.key_file));
  if (bad.length) out.push(R('keys.perms', 'private key files are private', 'fail', bad.length + ' key file(s) are readable by others', { exit: 3, details: bad.concat(['chmod 600 the files (700 the folder); if they were ever shared, rotate them — a key that others could read is not a secret any more']) }));
  else if (seen) out.push(R('keys.perms', 'private key files are private', 'pass', seen + ' key file(s) checked: owner-only (modes only; contents are never read)'));

  // ── DOOR-1 · the private places are real folders, and no key material lies outside them ──
  try {
    assertPrivateLayout(root, cfg);
    out.push(R('private.layout', 'private places are real folders', 'pass', 'sanctuary/, bell/ and every pack folder are real folders (no symbolic link on the way)'));
  } catch (e) {
    out.push(R('private.layout', 'private places are real folders', 'fail', String((e && e.message) || e).split('\n')[0].slice(0, 300), { exit: 3 }));
  }
  const strays = privateKeyStrays(root, normalizeRel(cfg.sanctuary.dir) || 'sanctuary', (normalizeRel(cfg.chat.bell) || 'bell/bell.config.json').split('/').slice(0, -1).join('/') || 'bell');
  if (strays.length) out.push(R('private.strays', 'no key material outside the private folders', 'fail', strays.length + ' file(s) look like private keys and lie outside sanctuary/ and bell/', { exit: 3, details: strays.slice(0, 12).concat(['move them into the git-ignored folder (or delete them); if they were ever committed or served, rotate the keys: a key that others could read is not a secret any more']) }));
  else out.push(R('private.strays', 'no key material outside the private folders', 'pass', 'no *.pkcs8, ref.key or .hub-key outside sanctuary/ and bell/ (names only; contents are never read)'));

  // ── the sibling packages this project relies on ──
  const needs = [];
  if (typeof bellText === 'string') needs.push(['bell', 'src/index.mjs'], ['reserve', 'src/index.mjs']);
  else if (hasSanctuary) needs.push(['reserve', 'src/index.mjs']);
  if (needs.length) {
    const missing = needs.filter(([p, e]) => !have(p, e)).map(([p]) => p);
    out.push(missing.length
      ? R('lanes.packages', 'the packages behind your lanes are here', 'warn', 'not built here: ' + missing.join(', ') + ' — `ohana ' + (missing.includes('bell') ? 'bell|dev' : 'sanctuary|failover') + '` will say so and exit 2')
      : R('lanes.packages', 'the packages behind your lanes are here', 'pass', needs.map(([p]) => 'packages/' + p).join(' + ') + ' found'));
  }
  // ── ENS: the pack's name ↔ the configuration, and (read-only, on request) ↔ the chain ──
  out.push(...await ensNameChecks(root, snap, cfg, opts.env || {}));
  return out;
}

/** `ens: "<name>"` of an agent.yaml (double-quoted, single-quoted or plain), or null. */
export function packEnsName(agentYaml) {
  const m = /^ens:[ \t]*(?:"([^"\n]*)"|'([^'\n]*)'|([^\s#]+))[ \t]*$/m.exec(typeof agentYaml === 'string' ? agentYaml : '');
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}

/** The ENS doctor check (see the header). Never writes, never signs; touches the network only when env.OHANA_LIVE === '1'. */
export async function ensNameChecks(root, snap, cfg, env) {
  const packs = cfg.agents.map((a) => ({ slug: a.slug, name: packEnsName(snap.files.get((normalizeRel(a.pack) || 'agents/' + a.slug) + '/agent.yaml')) })).filter((p) => p.name !== null);
  if (!packs.length) return [];
  const bad = packs.filter((p) => !cfg.owner.ens || p.name !== p.slug + '.' + cfg.owner.ens);
  if (bad.length) return [R('ens.names', 'steward names follow the owner', 'fail', bad.length + ' pack(s) carry an ens field that is not <slug>.<owner.ens>' + (cfg.owner.ens ? '' : ' (owner.ens is not set in ohana.config.json)'), { details: bad.map((p) => 'agents/' + p.slug + ': ' + p.name) })];
  const live = env.OHANA_LIVE === '1'; const fixture = env.OHANA_ENS_FIXTURES;
  if (!live && !fixture) return [R('ens.names', 'steward names follow the owner', 'pass', packs.length + ' pack(s) name <slug>.' + cfg.owner.ens + '; the chain was not read (offline) — OHANA_LIVE=1 reads each name through two public RPCs that must agree, keyless')];
  if (!have('ens-names', 'src/index.mjs')) return [R('ens.names', 'steward names follow the owner', 'skip', 'package ens-names is not built here, so the names were checked against the configuration only')];
  try {
    const E = await import(pathToFileURL(sib('ens-names', 'src', 'index.mjs')).href);
    const transport = live ? E.liveTransport() : E.fixtureTransport(JSON.parse(readFileSync(fixture, 'utf8')));
    const details = []; let fails = 0; let empties = 0;
    for (const p of packs) {
      const r = await E.resolveSteward(p.name, { transport });
      if (r.verdict !== 'agree') { fails++; details.push(p.name + ': ' + r.verdict + ' — ' + (r.refused || (r.errors || []).join(' · ')) + ' (refused: one answer is not a fact)'); continue; }
      if (r.status !== 'resolved') { empties++; details.push(p.name + ': ' + r.status + ' at blocks ' + r.rpcs.map((x) => x.block).join('/') + ' — the owner\'s wallet has not written this name yet'); continue; }
      details.push(p.name + ': addr ' + (r.addr || '(none)') + ' · agent-context ' + (r.texts['agent-context'] ? 'set' : 'not set') + ' · blocks ' + r.rpcs.map((x) => x.block).join('/'));
    }
    const src = live ? 'two public RPCs (live, keyless)' : 'recorded answers';
    if (fails) return [R('ens.names', 'steward names follow the owner', 'fail', fails + ' name(s) could not be read with agreement from ' + src, { details })];
    if (empties) return [R('ens.names', 'steward names follow the owner', 'warn', empties + ' of ' + packs.length + ' name(s) hold nothing on chain yet (' + src + ')', { details })];
    return [R('ens.names', 'steward names follow the owner', 'pass', packs.length + ' name(s) resolve with agreement on ' + src, { details })];
  } catch (e) {
    return [R('ens.names', 'steward names follow the owner', 'fail', 'the chain read failed: ' + String((e && e.message) || e).split('\n')[0].slice(0, 200))];
  }
}

/** File names that only the sanctuary's keys and the bell's hub key carry. */
const KEY_NAMES = /(?:\.pkcs8$|^ref\.key$|^\.hub-key$|^owner-ed25519|^recovery-x25519)/i;
/** Walk the project (never through a link, never into .git / node_modules / the two private folders) and name key-shaped files. Bounded. */
export function privateKeyStrays(root, sanctuaryDir, bellDir) {
  const found = []; let n = 0;
  const skip = new Set(['.git', 'node_modules', sanctuaryDir, bellDir]);
  const walk = (abs, rel) => {
    let names; try { names = readdirSync(abs); } catch (e) { return; }
    for (const name of names) {
      if (++n > 20000) return;
      const p = rel ? rel + '/' + name : name;
      if (skip.has(p)) continue;
      let st; try { st = lstatSync(join(abs, name)); } catch (e) { continue; }
      if (st.isSymbolicLink()) { if (KEY_NAMES.test(name)) found.push(p + ' (a symbolic link)'); continue; }
      if (st.isDirectory()) { walk(join(abs, name), p); continue; }
      if (KEY_NAMES.test(name)) found.push(p);
    }
  };
  walk(root, '');
  return found.sort();
}
