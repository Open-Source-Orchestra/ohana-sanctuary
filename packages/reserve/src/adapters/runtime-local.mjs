// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Runtime adapter `local`: a directory + the deterministic evidence brain. Offline; used by the tests and the demo.
// It applies only the tiny, validated file effects the brain asks for (a learned fact, a proposal line, a task flip):
// nothing from a restored capsule is ever executed, imported or spawned.
import { createBrain } from './brain-local.mjs';
import { assertRuntimeAdapter, createSandboxOps, makeHandle, newHandleId } from './runtime-common.mjs';
import { loadScope, allTasks } from '../scope.mjs';
import { ReserveError, isoSecond, makeClock, sha256Hex } from '../util.mjs';
import { readFileSafe, writeFileSafe } from '../sandbox.mjs';

const P = '(?:project-packs/[a-z0-9][a-z0-9._-]{0,63}/)?';
const EFFECT_PATHS = {
  write: new RegExp(`^${P}memory/learned/[0-9a-f]{12}\\.md$`),
  append_jsonl: new RegExp(`^${P}inbox/proposals\\.jsonl$`),
  replace: new RegExp(`^${P}tasks/[A-Za-z0-9_.-]{1,60}\\.json$`),
};

/** Apply the brain's effects inside `dir`. Returns {applied:[index], skipped:[{index, why}]}. */
export async function applyEffects(dir, effects) {
  const applied = [];
  const skipped = [];
  for (let i = 0; i < effects.length; i++) {
    const e = effects[i];
    const re = EFFECT_PATHS[e?.op];
    if (!re || typeof e.path !== 'string' || !re.test(e.path)) throw new ReserveError('bad_effect', 'the brain asked for a file operation that is not allowed');
    if (e.op === 'write') {
      if (await readFileSafe(dir, e.path)) { skipped.push({ index: i, why: 'exists' }); continue; }
      await writeFileSafe(dir, e.path, e.data);
    } else if (e.op === 'append_jsonl') {
      const cur = (await readFileSafe(dir, e.path))?.toString('utf8') ?? '';
      const lines = cur.split('\n').filter(Boolean);
      if (lines.some((l) => { try { return JSON.parse(l).id === e.dedupe_key; } catch { return false; } })) { skipped.push({ index: i, why: 'duplicate' }); continue; }
      if (lines.length >= (e.max_lines ?? 200)) { skipped.push({ index: i, why: 'full' }); continue; }
      // RES-5: a session id is the visitor's to choose, but ONE session can only leave a few notes, and the door only so many per hour. The old lines stay: the newest is refused.
      const recs = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const sess = e.record?.session_ref;
      if (e.max_per_session && sess && recs.filter((r) => r.session_ref === sess).length >= e.max_per_session) { skipped.push({ index: i, why: 'session_full' }); continue; }
      if (e.max_per_hour) {
        const at = Date.parse(e.record?.t);
        const recent = recs.filter((r) => { const t = Date.parse(r.t); return !Number.isFinite(t) || !Number.isFinite(at) || (at - t < 3_600_000 && t - at < 3_600_000); }).length;
        if (recent >= e.max_per_hour) { skipped.push({ index: i, why: 'rate' }); continue; }
      }
      await writeFileSafe(dir, e.path, JSON.stringify(e.record) + '\n', { append: true });
    } else if (e.op === 'replace') {
      const cur = await readFileSafe(dir, e.path);
      if (!cur || sha256Hex(cur) !== e.expect_sha256) { skipped.push({ index: i, why: 'changed' }); continue; }
      await writeFileSafe(dir, e.path, e.data);
    }
    applied.push(i);
  }
  return { applied, skipped };
}

export function createLocalRuntime({ sandboxRoot, scan, brain, autoHandoff = false, clock, publicLabel = 'a small deterministic brain on the owner’s own machine' } = {}) {
  const ops = createSandboxOps({ sandboxRoot });
  const now = makeClock(clock);
  const theBrain = brain ?? createBrain({ scan });
  const handles = new Map();

  const rt = {
    name: 'local',
    kind: 'local',
    publicLabel,
    sandboxRoot: ops.root,
    provision: (a) => ops.provision(a),
    async start({ slug, dir, hydrate, project = null, agent = {} }) {
      if (!(await ops.soulPresent(dir))) throw new ReserveError('no_soul', 'the sandbox has no core/SOUL.md; an agent without a soul does not start');
      const h = makeHandle({ id: newHandleId(), runtime: 'local', slug, dir, hydrate, project, agent, startedAt: isoSecond(now()) });
      handles.set(h.id, h);
      return h;
    },
    async ask(handle, { text, context = {}, budget } = {}) {
      const h = handles.get(handle?.id);
      if (!h) throw new ReserveError('stale_handle', 'this runtime handle is not running');
      const t0 = Date.now();
      const actor = context.actor === 'owner' ? 'owner' : 'visitor';
      const scope = await loadScope(h.dir, { project: context.project ?? null, actor, agent: h.agent });
      const known = Array.isArray(context.known_projects) ? context.known_projects : scope.present;
      const out = theBrain.answer({
        soul: scope.soul, facts: scope.facts, skills: scope.skills, tasks: scope.tasks, message: text,
        context: { ...context, actor, known_projects: known, now_iso: isoSecond(now()) },
      });
      const { applied, skipped } = await applyEffects(h.dir, out.effects ?? []);
      let reply = out.text;
      const droppedEvents = new Set();
      for (const s of skipped) {
        const eff = out.effects[s.index];
        if (eff.op === 'append_jsonl' && s.why === 'full') reply = "My owner's inbox is full right now, so I could not keep your note. Please try again later.";
        if (eff.op === 'append_jsonl' && s.why === 'duplicate') reply = 'I already passed that note to my owner.';
        if (eff.op === 'append_jsonl' && s.why === 'session_full') reply = 'I have already passed several notes from this conversation to my owner, so I cannot keep more right now.';
        if (eff.op === 'append_jsonl' && s.why === 'rate') reply = 'My owner has had a lot of notes lately, so I cannot keep yours right now. Please try again a little later.';
        if (eff.op === 'replace' && s.why === 'changed') reply = 'That task changed while I was looking — please ask again.';
        for (let k = 0; k < (out.events ?? []).length; k++) if (out.events[k].ref === eff.path || out.events[k].ref.startsWith(`${eff.path}#`)) droppedEvents.add(k);
      }
      void applied;
      const events = (out.events ?? []).filter((_e, k) => !droppedEvents.has(k)).map(({ type, ref, hash }) => ({ type, ref, hash }));
      void budget;
      return { text: reply, events, usage: { turns: 1, ms: Date.now() - t0, cost_cents: 0 }, refused: out.refused ?? null };
    },
    async stop(handle) { handles.delete(handle?.id); },
    reclaim: (a) => ops.reclaim(a),
    async health(handle) {
      const h = handles.get(handle?.id);
      if (!h) return { ok: false, detail: 'handle is not running' };
      return (await ops.soulPresent(h.dir)) ? { ok: true, detail: 'sandbox present, identity file readable' } : { ok: false, detail: 'identity file is missing' };
    },
    _handles: handles,
  };
  if (autoHandoff) {
    rt.handoff = async (handle) => {
      const h = handles.get(handle?.id);
      if (!h) throw new ReserveError('stale_handle', 'this runtime handle is not running');
      let written = 0;
      for (const t of await allTasks(h.dir)) {
        if (t.status !== 'in_progress' || t.handoff) continue;
        const data = JSON.stringify({ ...t.raw, handoff: 'paused for rest; resume on the next wake' }, null, 2) + '\n';
        await writeFileSafe(h.dir, t.path, data);
        written += 1;
      }
      return { written };
    };
  }
  return assertRuntimeAdapter(rt);
}
