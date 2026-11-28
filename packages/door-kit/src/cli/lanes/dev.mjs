// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana dev — the whole door on loopback, in one command, WRITING NOTHING INTO YOUR PROJECT:
//   · your site folder on http://127.0.0.1:18410–18419 with the real frame; its chat and totem point at the local hub (an overlay in the response only)
//   · a local hub (hub-local, 127.0.0.1:18400–18409) with a throwaway key
//   · a THROWAWAY Reserve built from your agent packs (its own keys, two copies, the local deterministic brain) — your real keys, capsules and receipts are never touched
//   · the bell, in this process, polling that hub (zero model tokens: there is no model here)
//   · a SAMPLE VISITOR who rings once: hold-note → wake from the restored copy → an answer that says it comes from a machine
// Everything lives in a temp folder that is deleted on exit. Loopback only: nothing is deployed, published, posted or spent. --once runs the visitor and exits (0 only if the answer arrived).
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { parseFlags, usage, CliError } from '../args.mjs';
import { requireProject, resolveRoot, failFromBuild, registryChains } from '../project.mjs';
import { validateConfig, hostOf } from '../../kit/config.mjs';
import { devOverlay } from '../../kit/dataset.mjs';
import { EXIT } from '../../kit/constants.mjs';
import { loadBell, bellError } from './bell.mjs';
import { loadReservePackage, assembleReserve, registerAgents, asCliError } from './sanctuary.mjs';
import { startDoorServer, PREVIEW_PORTS } from '../devserver.mjs';

const SPEC = { bool: ['help', 'once', 'json', 'no-visitor'], string: ['dir', 'port', 'hub-port', 'say'], alias: { '-h': 'help', '-C': 'dir' } };
const SAY = 'Hello! Who are you — a person, or a machine? And what do you keep for this door?';
const HUB_PORTS = [18400, 18409];

function parsePort(v, [lo, hi], name) {
  if (v === undefined || v === 'auto') return 'auto';
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw usage(name + ' must be "auto" or a port between ' + lo + ' and ' + hi + ' (the dev servers live in their own range; loopback only)');
  return n;
}

/** The sample visitor: rings the hub like a browser would, then reads what the bell answers. Returns facts only (no key, no path). */
export async function sampleVisitor(hubUrl, { say = SAY, timeoutMs = 30000, session = 'dev-' + randomBytes(5).toString('hex') } = {}) {
  const t0 = Date.now();
  const post = await fetch(hubUrl + '/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session, text: say }) });
  const sent = await post.json().catch(() => ({}));
  if (!post.ok) return { sent: false, status: post.status, hold: null, answer: null };
  let after = Number(sent.seq) || 0; let hold = null; let answer = null;
  while (Date.now() - t0 < timeoutMs && !answer) {
    const r = await fetch(hubUrl + '/poll?session=' + encodeURIComponent(session) + '&after=' + after + '&wait=2').then((x) => x.json()).catch(() => ({ messages: [] }));
    for (const m of r.messages || []) {
      after = Math.max(after, Number(m.seq) || 0);
      if (m.role !== 'agent') continue;
      if (m.holdNote) hold = hold || String(m.text || '');
      else if (!m.sleepNote && !m.throttleNote && !answer) answer = String(m.text || '');
    }
  }
  return { sent: true, hold, answer, ms: Date.now() - t0, machine: answer ? /machine|AI agent/i.test(answer) : false };
}

export async function cmdDev(argv, ctx) {
  const { flags, positional } = parseFlags(argv, SPEC);
  if (flags.help) { ctx.line(DEV_HELP); return EXIT.OK; }
  if (positional.length) throw usage('dev takes options only');
  const root = resolveRoot(ctx, flags.dir);
  const raw = requireProject(root);
  const v = validateConfig(raw, { chains: registryChains() });
  if (!v.ok) failFromBuild(v);
  const cfg = v.config;
  if (!cfg.agents.length) throw usage('no agent on this door yet — run `ohana agent new <slug>` first (`ohana dev` rings one)');
  const portN = parsePort(flags.port, PREVIEW_PORTS, '--port');
  const hubPortN = parsePort(flags['hub-port'], HUB_PORTS, '--hub-port');
  const B = await loadBell();
  const { R, bridge } = await loadReservePackage();
  const defAgent = cfg.agents.find((a) => a.default) || cfg.agents[0];
  const host = hostOf(cfg.site.origin);
  const say = flags.say === undefined ? SAY : String(flags.say).slice(0, 400);

  const t0 = Date.now();
  const dbg = (m) => { if (ctx.env.OHANA_DEBUG) ctx.errLine('[dev +' + (Date.now() - t0) + 'ms] ' + m); };
  const T = mkdtempSync(join(ctx.env.TMPDIR || tmpdir(), 'ohana-dev-'));
  const closers = [];
  const logs = [];
  let overlay = null;
  const out = (human, data) => ctx.line(flags.json ? JSON.stringify(data) : human);
  const result = { ok: false, door: null, hub: null, agent: defAgent.slug, hold_note: false, answer: false, machine: false, ms: null };
  try {
    // 1 · the door preview (the overlay is filled in once the hub has an address)
    const web = cfg.site.dir && cfg.site.dir !== '.' ? resolve(root, cfg.site.dir) : root;
    dbg('start');
    const server = await startDoorServer({ webRoot: web, base: cfg.site.base || '/', overlay: () => overlay, port: portN });
    closers.push(() => server.close());
    // 2 · the local hub, with a throwaway key (the project's own bell/.hub-key is never read or written)
    const hubKey = randomBytes(32).toString('hex');
    const hub = await B.createHubLocal({ port: hubPortN, agentKey: hubKey, allowedOrigins: [server.origin, 'http://localhost:' + server.port], agentName: defAgent.name, agentEmoji: defAgent.emoji });
    closers.push(() => hub.close());
    overlay = devOverlay(cfg, hub.url);
    dbg('hub up');
    result.door = server.url; result.hub = hub.url;

    // 3 · a throwaway Reserve from the packs: keys, two copies, the local brain; every agent registered, then put to rest (so the visitor's ring is a COLD start)
    const keys = await R.initKeys(T);
    const reserve = assembleReserve({ R, bridge, dir: T, keys, storageRoots: [join(T, 'copies', 'a'), join(T, 'copies', 'b')], runtimeDefs: [], keyBase: T });
    closers.push(() => reserve.close());
    let reg;
    try { reg = await registerAgents(root, cfg, reserve, { stageRoot: join(T, 'stage'), minCopies: Math.min(cfg.sanctuary.rest.min_copies, 2) }); } catch (e) { throw await asCliError(e); }
    for (const n of reg.notes) ctx.line(flags.json ? JSON.stringify({ event: 'note', message: n }) : ctx.paint('yellow', 'note') + ' ' + n);
    dbg('registered');
    const live = reserve.list();
    if (!live.length) throw usage('no agent could be registered from its pack — fix the notes above (`ohana agent new <slug>` writes a valid pack)');
    for (const e of live) {
      let r;
      try { r = await reserve.rest(e.slug); } catch (err) { throw await asCliError(err); }
      if (r.type !== 'rested') throw new CliError(EXIT.CHECK, 'the dev Reserve could not put ' + e.slug + ' to rest (' + r.type + ') — `ohana sanctuary drill` shows why on your own Reserve');
    }

    dbg('rested');
    // 4 · the bell, in this process
    const keyFile = join(T, 'hub.key');
    writeFileSync(keyFile, hubKey + '\n', { mode: 0o600 }); chmodSync(keyFile, 0o600);
    const faces = {};
    for (const a of cfg.agents) faces[a.face] = a.slug;
    const bcfg = {
      spec: 'ohana-bell/0.1',
      hubs: [{ id: 'main', url: hub.url, key_file: keyFile, door: host, default: defAgent.slug, faces, wake: { hydrate: 'project', budget: { max_turns: 6, max_ms: 8000, max_cost_cents: 50 } }, soft_ack_ms: 60000, idle_rest_s: cfg.sanctuary.rest.idle_s }],
      poll: { wait_s: 2, backoff_ms: [200, 500, 1000] }, limits: { wakes_per_hour: 30, messages_per_session_per_min: 15 },
      stop_file: join(T, 'STOP'), cursor_dir: join(T, 'cursors'), beacon: { interval_ms: 1000 }, tick_ms: 1000, typing_refresh_ms: 2000,
    };
    let bell; let done;
    try {
      bell = B.createBell({ reserve, config: bcfg, baseDir: T, log: (o) => { logs.push(JSON.stringify(o)); if (logs.length > 40) logs.shift(); } });
      done = bell.run(); done.catch(() => {});
    } catch (e) { throw bellError(e) || e; }
    closers.push(async () => { bell.stop(); await Promise.race([done.catch(() => {}), new Promise((r) => setTimeout(r, 8000))]); });

    out('ohana dev — the whole door on loopback; nothing leaves this machine and nothing is written into your project\n'
      + '  door   ' + server.url + '   (your pages, wearing the frame; the chat and the totem talk to the local hub, in this preview only)\n'
      + '  hub    ' + hub.url + '   (hub-local; its key is a throwaway file, deleted on exit)\n'
      + '  agent  ' + defAgent.name + ' ' + defAgent.emoji + ' — an AI agent, a machine; rested in a throwaway Reserve built from agents/' + defAgent.slug + '/ (your real keys and capsules are not touched)'
      + (overlay ? '' : '\n  note   frame.pieces has no "chat" or "totem", so the page shows no chat piece'), { event: 'up', door: server.url, hub: hub.url, agent: defAgent.slug });

    // 5 · the sample visitor
    let visit = null;
    if (!flags['no-visitor']) {
      visit = await sampleVisitor(hub.url, { say });
      result.hold_note = Boolean(visit.hold); result.answer = Boolean(visit.answer); result.machine = visit.machine; result.ms = visit.ms ?? null;
      if (!flags.json) {
        ctx.line('sample visitor ▸ ' + JSON.stringify(say));
        if (visit.hold) ctx.line('  the door    ▸ ' + visit.hold.replace(/\s+/g, ' ').slice(0, 200) + '   (a hold-note: the bell is waking ' + defAgent.name + ')');
        if (visit.answer) ctx.line('  ' + (defAgent.name + ' ' + defAgent.emoji).padEnd(11) + ' ▸ ' + visit.answer.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim().slice(0, 400));
        else ctx.line(ctx.paint('red', '  no answer within 30 s') + ' — the bell\'s last log lines:\n' + logs.slice(-6).map((l) => '    ' + l).join('\n'));
      }
    }
    dbg('visitor done');
    result.ok = flags['no-visitor'] ? true : Boolean(result.answer && result.machine);
    if (flags.once) {
      if (flags.json) ctx.line(JSON.stringify({ event: 'done', ...result }));
      else ctx.line(result.ok ? ctx.paint('green', 'dev --once: the visitor rang, ' + defAgent.name + ' woke from the restored copy, answered, and said it is a machine') : ctx.paint('red', 'dev --once: the round trip did not complete'));
      return result.ok ? EXIT.OK : EXIT.CHECK;
    }
    out('open ' + server.url + ' in a browser and talk to ' + defAgent.name + ' through the real frame · Ctrl-C stops everything and deletes the throwaway files', { event: 'ready' });
    await new Promise((stop) => { const h = () => stop(); process.once('SIGINT', h); process.once('SIGTERM', h); closers.push(() => { process.off('SIGINT', h); process.off('SIGTERM', h); }); });
    return EXIT.OK;
  } catch (e) {
    throw (e instanceof CliError ? e : await asCliError(e));
  } finally {
    dbg('teardown');
    for (const c of closers.reverse()) { try { await c(); } catch (e) { /* teardown is best effort */ } }
    // the bell fires `touch` at the Reserve without waiting for it: let a last write land (or fail) before the throwaway folder goes — twice, to be sure
    await new Promise((r) => setTimeout(r, 250));
    rmSync(T, { recursive: true, force: true });
    await new Promise((r) => setTimeout(r, 50));
    rmSync(T, { recursive: true, force: true });
    dbg('removed');
  }
}

export const DEV_HELP = `ohana dev [--once] [--no-visitor] [--say TEXT] [--port auto|18410-18419] [--hub-port auto|18400-18409] [--json] [-C dir]
  The whole door on loopback, writing NOTHING into your project: your site on 127.0.0.1:18410–18419 with the real frame (its chat and totem point at
  the local hub — in the preview response only, never in a file), a local hub, a throwaway Reserve built from your agent packs (its own keys; your real
  ones are not touched), the bell, and a sample visitor who rings once: hold-note → the agent wakes from its restored copy → an answer that says it is a machine.
  --once   run the visitor and exit (0 only if the answer came back)      --no-visitor   skip the sample visitor
  Frames load from your frame.host setting (cdn needs the network in YOUR browser; --frames vendored in \`ohana init\` works offline).`;
