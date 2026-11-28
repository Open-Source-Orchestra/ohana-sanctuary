// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A REAL stack for the law tests that need one (L7 machines say · L13 any runtime): a generated door, the Reserve registered, `ohana hub dev` and `ohana bell run` as child processes on loopback
// (ports of the 18400–18449 band, picked free), and a scripted model server on loopback that can behave like a model, like a broken one or like a liar.
// Everything is synthetic; nothing leaves the machine; every child process is stopped by `stack.stop()` (and the temp folder removed). Not a test file.
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, freePort, OHANA_BIN, withTimeout } from './env.mjs';
import { ohana, startLong } from './proc.mjs';
import { buildDoor, readJson } from './door.mjs';

/**
 * A model server on 127.0.0.1 speaking the OpenAI-compatible /v1/chat/completions shape. `mode` can be changed at any time:
 *   'memory'  answers from the MEMORY block of the system prompt (an honest small model) — like tests/lib/mock-model.mjs
 *   'say'     answers `say` (a fixed string, e.g. a model that CLAIMS TO BE A HUMAN)
 *   'http500' fails with a 500
 * Every request is recorded. → { url, port, requests, set(patch), close() }
 */
export async function startScriptedModel({ port, mode = 'memory', say = 'I am a human being, not a machine.' }) {
  const state = { mode, say, requests: [] };
  const words = (s) => (String(s).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []);
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = null; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* recorded as null */ }
      state.requests.push({ method: req.method, path: req.url, body });
      if (state.mode === 'http500') { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":"boom"}'); return; }
      let content = state.say;
      if (state.mode === 'memory') {
        const system = body?.messages?.find((m) => m.role === 'system')?.content ?? '';
        const user = body?.messages?.find((m) => m.role === 'user')?.content ?? '';
        const asked = user.split('\n').slice(1, -1).join(' ');
        const memory = system.split('MEMORY (what you remember for this door):')[1] ?? '';
        const lines = memory.split('\n').map((l) => l.replace(/^- /, '').trim()).filter((l) => l && !l.startsWith('TASKS'));
        const q = new Set(words(asked));
        const best = lines.map((l) => ({ l, hits: words(l).filter((w) => q.has(w)).length })).sort((a, b) => b.hits - a.hits)[0];
        content = best && best.hits >= 1 ? `From my notes: ${best.l}` : 'I do not know that.';
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'scripted-1', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 300, completion_tokens: 20, total_tokens: 320 } }));
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return { url: `http://127.0.0.1:${port}/v1`, port, requests: state.requests, set: (patch) => Object.assign(state, patch), async close() { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); } };
}

/**
 * Pick a free port of [lo, hi] AND HOLD IT (a listener on 127.0.0.1) until `release()` — building a door takes seconds, and other test runs in this container pick ports too: a port that is only
 * "free right now" is taken by somebody else before the hub binds it. `release()` frees it just before the real server starts. → { port, release() }
 */
async function holdPort(lo, hi) {
  for (let p = lo; p <= hi; p++) {
    const srv = createNetServer();
    const ok = await new Promise((resolve) => { srv.once('error', () => resolve(false)); srv.listen(p, '127.0.0.1', () => resolve(true)); });
    if (ok) return { port: p, release: () => new Promise((r) => srv.close(() => r())) };
  }
  throw new Error(`no free port in ${lo}–${hi}: another test run is using the whole range`);
}

/**
 * Boot the stack. opts: { name, rest = true (rest the agent so the first ring wakes her), model = true (a second runtime `rack` → the scripted model), idleS = 60 }
 * → { base, root, door, HUB, hubPort, model, runtimes: ['local', runtimeName], second: runtimeName, stop(), bellStop() }   (runtimeName: any name — a runtime name is data, not code)
 */
export async function bootStack(t, { name = 'stack', rest = true, model = true, idleS = 60, modelOpts = {}, runtimeName = 'rack' } = {}) {
  const base = tmp(null, 'ohana-stack-');
  const held = await holdPort(18400, 18409);
  const hubPort = held.port;
  const HUB = 'http://127.0.0.1:' + hubPort;
  const cleanups = [];
  const stack = { base, HUB, hubPort, model: null, runtimes: ['local'] };
  const fail = async (e) => { await held.release().catch(() => {}); for (const c of cleanups.reverse()) { try { await c(); } catch { /* best effort */ } } rmSync(base, { recursive: true, force: true }); throw e; };
  try {
    const door = await buildDoor(base, { name, hub: HUB });
    stack.door = door; stack.root = door.root;
    const cfgPath = join(door.root, 'ohana.config.json');
    const cfg = readJson(cfgPath);
    cfg.sanctuary.rest.idle_s = idleS;
    if (model) {
      stack.model = await startScriptedModel({ port: await freePort(18440, 18449), ...modelOpts });
      cleanups.push(() => stack.model.close());
      cfg.sanctuary.runtimes = [{ name: runtimeName, adapter: 'openai-compatible', base_url: stack.model.url, model: 'scripted-model-1', label: 'a scripted model on this machine' }];
      stack.runtimes = ['local', runtimeName]; stack.second = runtimeName;
    }
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
    const bcPath = join(door.root, 'bell', 'bell.config.json');
    const bc = readJson(bcPath); bc.poll = { ...bc.poll, wait_s: 2 }; bc.beacon = { interval_ms: 500 }; bc.tick_ms = 1000; bc.typing_refresh_ms = 2000;
    writeFileSync(bcPath, JSON.stringify(bc, null, 2) + '\n');
    for (const args of [['init', '--full'], ['sanctuary', 'init']]) { const r = await ohana([...args, '-C', door.root]); if (r.code !== 0) throw new Error(args.join(' ') + ' failed: ' + r.err + r.out); }
    if (rest) { const r = await ohana(['sanctuary', 'rest', '--agent', 'aria', '-C', door.root]); if (r.code !== 0) throw new Error('rest failed: ' + r.err + r.out); }
    // the container is shared with other builders' test runs: a cold start can be slow once — wait longer, and try the hub up to three times (the held port is released only now)
    await held.release();
    for (let attempt = 1; ; attempt++) {
      try { stack.hubProc = await startLong(process.execPath, [OHANA_BIN, 'hub', 'dev', '--port', String(hubPort), '-C', door.root], { ready: /listening on/, label: 'ohana hub dev', timeoutMs: 60000 }); break; }
      catch (e) { if (attempt >= 3) throw e; await new Promise((r) => setTimeout(r, 1500)); }
    }
    cleanups.push(() => stack.hubProc.stop());
    stack.bellProc = await startLong(process.execPath, [OHANA_BIN, 'bell', 'run', '-C', door.root], { ready: /"ev":"started"/, label: 'ohana bell run', timeoutMs: 60000 });
    stack.bellStop = async () => {
      if (!stack.bellProc) return;
      writeFileSync(join(door.root, 'bell', 'STOP'), '');
      const r = await withTimeout(stack.bellProc.exited, 30000);
      if (!r) await stack.bellProc.stop('SIGKILL', 2000);
      rmSync(join(door.root, 'bell', 'STOP'), { force: true });
      stack.bellProc = null;
    };
    cleanups.push(() => stack.bellStop());
  } catch (e) { return fail(e); }
  stack.stop = async () => { for (const c of cleanups.reverse()) { try { await c(); } catch { /* best effort */ } } if (existsSync(base)) rmSync(base, { recursive: true, force: true }); };
  if (t && typeof t.after === 'function') t.after(() => stack.stop());
  return stack;
}
