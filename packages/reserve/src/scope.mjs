// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// What a woken agent may read for ONE ask, assembled from the restored sandbox. Compartments are enforced here:
//  · a visitor (anything that is not explicitly the owner) sees `core/` plus the single project pack of the door it came through
//  · only the owner sees the sandbox root (the `rest` group) and other projects' packs
// Restored files are DATA: they are read and parsed, never executed, never imported.
import { sha256Hex } from './util.mjs';
import { listDirEntries, readFileSafe } from './sandbox.mjs';

export const SCOPE_LIMITS = Object.freeze({ maxFilesPerKind: 200, maxFileBytes: 256 * 1024, maxFacts: 600, maxSoulBytes: 64 * 1024 });
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const listDir = (dir, rel) => listDirEntries(dir, rel);

async function listFilesRec(dir, rel, suffix, depth = 4, out = []) {
  if (out.length >= SCOPE_LIMITS.maxFilesPerKind) return out;
  for (const e of await listDir(dir, rel)) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.dir && depth > 0) await listFilesRec(dir, r, suffix, depth - 1, out);
    else if (e.file && e.name.endsWith(suffix) && out.length < SCOPE_LIMITS.maxFilesPerKind) out.push(r);
  }
  return out;
}

/** Names of project packs physically present in the sandbox (names only; no content). */
export async function presentProjects(dir) {
  return (await listDir(dir, 'project-packs')).filter((e) => e.dir && NAME_RE.test(e.name)).map((e) => e.name);
}

// HTML comments are markup, not words (integration findings I-1/I-2, docs/INTEGRATION-ISSUES.md): every file the Door Kit writes opens with an
// `<!-- SPDX-License-Identifier … -->` line, which must never become a tagline or a "remembered fact". An unterminated comment runs to the end.
export const stripHtmlComments = (text) => String(text).replace(/<!--[\s\S]*?(?:-->|$)/g, '');

function parseFacts(text, source) {
  text = stripHtmlComments(text);
  const facts = [];
  let para = [];
  const flush = () => {
    const t = para.join(' ').replace(/\s+/g, ' ').trim();
    para = [];
    if (t.length >= 3) facts.push({ id: sha256Hex(t).slice(0, 12), text: t.slice(0, 600), source });
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line === '---') { flush(); continue; }
    if (/^[-*]\s+/.test(line)) { flush(); para = [line.replace(/^[-*]\s+/, '')]; flush(); continue; }
    para.push(line);
  }
  flush();
  return facts;
}

const jsonOf = (buf) => { try { return JSON.parse(buf.toString('utf8')); } catch { return null; } };
const cleanLine = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

export async function loadSoul(dir, agent = {}) {
  const buf = await readFileSafe(dir, 'core/SOUL.md', { maxBytes: SCOPE_LIMITS.maxSoulBytes });
  if (!buf) return null;
  const text = buf.toString('utf8');
  const tagline = cleanLine(stripHtmlComments(text).split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#') && !l.startsWith('>') && !l.startsWith('---')) ?? '', 240);
  const fork = jsonOf((await readFileSafe(dir, 'core/fork.json')) ?? Buffer.from('null'));
  const lineage = Array.isArray(fork?.lineage) ? fork.lineage.filter((x) => typeof x === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(x)).slice(0, 24) : [];
  return {
    name: cleanLine(agent.name ?? '', 80),
    emoji: cleanLine(agent.emoji ?? '', 16),
    role: cleanLine(agent.role ?? '', 120),
    text,
    tagline,
    lineage,
    sha256: sha256Hex(buf),
  };
}

/**
 * Assemble the readable scope for one ask.
 * @param {string} dir sandbox directory (the agent's restored files)
 * @param {{project?:string|null, actor?:string, agent?:object}} opts  project = "project:<name>" or null
 */
export async function loadScope(dir, { project = null, actor = 'visitor', agent = {} } = {}) {
  const soul = await loadSoul(dir, agent);
  const projName = typeof project === 'string' && project.startsWith('project:') ? project.slice('project:'.length) : null;
  const present = await presentProjects(dir);
  const roots = [];
  if (actor === 'owner') {
    roots.push('');
    if (projName) { if (present.includes(projName)) roots.push(`project-packs/${projName}`); } else for (const p of present) roots.push(`project-packs/${p}`);
  } else if (projName && present.includes(projName) && NAME_RE.test(projName)) roots.push(`project-packs/${projName}`);

  const facts = [];
  const skills = [];
  const tasks = [];
  for (const root of roots) {
    const at = (p) => (root ? `${root}/${p}` : p);
    for (const rel of await listFilesRec(dir, at('memory'), '.md')) {
      const buf = await readFileSafe(dir, rel, { maxBytes: SCOPE_LIMITS.maxFileBytes }).catch(() => null);
      if (buf) for (const f of parseFacts(buf.toString('utf8'), rel)) if (facts.length < SCOPE_LIMITS.maxFacts) facts.push(f);
    }
    for (const e of await listDir(dir, at('skills'))) {
      if (!e.dir || !NAME_RE.test(e.name) || skills.length >= SCOPE_LIMITS.maxFilesPerKind) continue;
      const path = at(`skills/${e.name}/skill.json`);
      const buf = await readFileSafe(dir, path, { maxBytes: SCOPE_LIMITS.maxFileBytes }).catch(() => null);
      if (!buf) continue;
      skills.push({ name: e.name, path, spec: jsonOf(buf), hash: sha256Hex(buf) });
    }
    for (const e of await listDir(dir, at('tasks'))) {
      if (!e.file || !e.name.endsWith('.json') || tasks.length >= SCOPE_LIMITS.maxFilesPerKind) continue;
      const path = at(`tasks/${e.name}`);
      const buf = await readFileSafe(dir, path, { maxBytes: SCOPE_LIMITS.maxFileBytes }).catch(() => null);
      const t = buf ? jsonOf(buf) : null;
      if (!t || typeof t !== 'object') continue;
      tasks.push({
        raw: t,
        hash: sha256Hex(buf),
        id: cleanLine(t.id ?? e.name.slice(0, -5), 40),
        title: cleanLine(t.title ?? '', 160),
        status: ['open', 'in_progress', 'waiting', 'done'].includes(t.status) ? t.status : 'open',
        waiting_on: t.waiting_on == null ? null : cleanLine(t.waiting_on, 60),
        handoff: typeof t.handoff === 'string' && t.handoff.trim() ? cleanLine(t.handoff, 240) : null,
        path,
      });
    }
  }
  return { soul, facts, skills, tasks, roots, present };
}

/** Every task file in the sandbox (all roots) — used by the Reserve to decide whether a rest is allowed. */
export async function allTasks(dir) {
  const scope = await loadScope(dir, { actor: 'owner' });
  return scope.tasks;
}
