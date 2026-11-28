// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// What a woken agent may read for ONE ask — the in-memory twin of packages/reserve/src/scope.mjs (which reads a sandbox DIRECTORY with
// node:fs). Same compartments, same limits, same parsing, so the deterministic brain (a byte-for-byte copy of the reserve's brain-local.mjs)
// behaves exactly as it does in the Reserve. tests/site/scope-parity.test.mjs builds the same tree on disk and in memory and compares the
// two loaders' output field by field.
//   · a visitor sees `core/` plus the single project pack of the door it came through; only the owner sees the root and other packs
//   · restored files are DATA: they are read and parsed, never executed, never imported
import { sha256Hex } from '../vendor/door-kit/bytes.mjs';

export const SCOPE_LIMITS = Object.freeze({ maxFilesPerKind: 200, maxFileBytes: 256 * 1024, maxFacts: 600, maxSoulBytes: 64 * 1024 });
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const dec = new TextDecoder('utf-8');
const text = (b) => dec.decode(b);

/** @param {Map<string,Uint8Array>} files  the sandbox: path → bytes */
export function loadScope(files, { project = null, actor = 'visitor', agent = {} } = {}) {
  const read = (rel, maxBytes = SCOPE_LIMITS.maxFileBytes) => { const b = files.get(rel); return b && b.length <= maxBytes ? b : null; };
  const listDir = (rel) => {
    const prefix = rel ? `${rel}/` : '';
    const seen = new Map();
    for (const p of files.keys()) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      if (rest === '') continue;
      const i = rest.indexOf('/');
      if (i < 0) seen.set(rest, { name: rest, dir: false, file: true });
      else if (!seen.has(rest.slice(0, i))) seen.set(rest.slice(0, i), { name: rest.slice(0, i), dir: true, file: false });
    }
    return [...seen.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  };
  const listFilesRec = (rel, suffix, depth = 4, out = []) => {
    if (out.length >= SCOPE_LIMITS.maxFilesPerKind) return out;
    for (const e of listDir(rel)) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.dir && depth > 0) listFilesRec(r, suffix, depth - 1, out);
      else if (e.file && e.name.endsWith(suffix) && out.length < SCOPE_LIMITS.maxFilesPerKind) out.push(r);
    }
    return out;
  };
  const jsonOf = (b) => { try { return JSON.parse(text(b)); } catch { return null; } };
  const cleanLine = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  // HTML comments are markup, not words — the SAME rule as packages/reserve/src/scope.mjs (integration findings I-1/I-2): an SPDX header is neither a tagline nor a fact
  const stripHtmlComments = (x) => String(x).replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  const parseFacts = (t, source) => {
    t = stripHtmlComments(t);
    const facts = [];
    let para = [];
    const flush = () => {
      const x = para.join(' ').replace(/\s+/g, ' ').trim();
      para = [];
      if (x.length >= 3) facts.push({ id: sha256Hex(x).slice(0, 12), text: x.slice(0, 600), source });
    };
    for (const raw of t.split(/\r?\n/)) {
      const line = raw.trim();
      if (line === '' || line.startsWith('#') || line === '---') { flush(); continue; }
      if (/^[-*]\s+/.test(line)) { flush(); para = [line.replace(/^[-*]\s+/, '')]; flush(); continue; }
      para.push(line);
    }
    flush();
    return facts;
  };

  // identity
  const soulBuf = read('core/SOUL.md', SCOPE_LIMITS.maxSoulBytes);
  let soul = null;
  if (soulBuf) {
    const t = text(soulBuf);
    // a leading HTML comment (the SPDX line every kit-written SOUL.md starts with) is not a tagline — now the Reserve's loader says so too (docs/SPEC-NOTES.md G-1, fixed by task I)
    const tagline = cleanLine(stripHtmlComments(t).split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#') && !l.startsWith('>') && !l.startsWith('---')) ?? '', 240);
    const forkBuf = files.get('core/fork.json');
    const fork = forkBuf ? jsonOf(forkBuf) : null;
    const lineage = Array.isArray(fork?.lineage) ? fork.lineage.filter((x) => typeof x === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(x)).slice(0, 24) : [];
    soul = { name: cleanLine(agent.name ?? '', 80), emoji: cleanLine(agent.emoji ?? '', 16), role: cleanLine(agent.role ?? '', 120), text: t, tagline, lineage, sha256: sha256Hex(soulBuf) };
  }

  const projName = typeof project === 'string' && project.startsWith('project:') ? project.slice('project:'.length) : null;
  const present = listDir('project-packs').filter((e) => e.dir && NAME_RE.test(e.name)).map((e) => e.name);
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
    for (const rel of listFilesRec(at('memory'), '.md')) {
      const buf = read(rel);
      if (buf) for (const f of parseFacts(text(buf), rel)) if (facts.length < SCOPE_LIMITS.maxFacts) facts.push(f);
    }
    for (const e of listDir(at('skills'))) {
      if (!e.dir || !NAME_RE.test(e.name) || skills.length >= SCOPE_LIMITS.maxFilesPerKind) continue;
      const path = at(`skills/${e.name}/skill.json`);
      const buf = read(path);
      if (!buf) continue;
      skills.push({ name: e.name, path, spec: jsonOf(buf), hash: sha256Hex(buf) });
    }
    for (const e of listDir(at('tasks'))) {
      if (!e.file || !e.name.endsWith('.json') || tasks.length >= SCOPE_LIMITS.maxFilesPerKind) continue;
      const path = at(`tasks/${e.name}`);
      const buf = read(path);
      const t = buf ? jsonOf(buf) : null;
      if (!t || typeof t !== 'object') continue;
      tasks.push({
        raw: t, hash: sha256Hex(buf), id: cleanLine(t.id ?? e.name.slice(0, -5), 40), title: cleanLine(t.title ?? '', 160),
        status: ['open', 'in_progress', 'waiting', 'done'].includes(t.status) ? t.status : 'open',
        waiting_on: t.waiting_on == null ? null : cleanLine(t.waiting_on, 60),
        handoff: typeof t.handoff === 'string' && t.handoff.trim() ? cleanLine(t.handoff, 240) : null, path,
      });
    }
  }
  return { soul, facts, skills, tasks, roots, present };
}

// ── the tiny, validated file effects the brain may ask for (port of runtime-local.mjs applyEffects) ──
const P = '(?:project-packs/[a-z0-9][a-z0-9._-]{0,63}/)?';
const EFFECT_PATHS = {
  write: new RegExp(`^${P}memory/learned/[0-9a-f]{12}\\.md$`),
  append_jsonl: new RegExp(`^${P}inbox/proposals\\.jsonl$`),
  replace: new RegExp(`^${P}tasks/[A-Za-z0-9_.-]{1,60}\\.json$`),
};
const enc = new TextEncoder();

/** Apply the brain's effects to the in-memory sandbox. Returns {applied:[index], skipped:[{index, why}]}; throws if the brain asks for anything not allowed. */
export function applyEffects(files, effects) {
  const applied = [];
  const skipped = [];
  for (let i = 0; i < effects.length; i++) {
    const e = effects[i];
    const re = EFFECT_PATHS[e && e.op];
    if (!re || typeof e.path !== 'string' || !re.test(e.path)) throw new Error('the brain asked for a file operation that is not allowed');
    if (e.op === 'write') {
      if (files.has(e.path)) { skipped.push({ index: i, why: 'exists' }); continue; }
      files.set(e.path, enc.encode(e.data));
    } else if (e.op === 'append_jsonl') {
      const cur = files.has(e.path) ? text(files.get(e.path)) : '';
      const lines = cur.split('\n').filter(Boolean);
      if (lines.some((l) => { try { return JSON.parse(l).id === e.dedupe_key; } catch { return false; } })) { skipped.push({ index: i, why: 'duplicate' }); continue; }
      if (lines.length >= (e.max_lines ?? 200)) { skipped.push({ index: i, why: 'full' }); continue; }
      files.set(e.path, enc.encode(cur + JSON.stringify(e.record) + '\n'));
    } else if (e.op === 'replace') {
      const cur = files.get(e.path);
      if (!cur || sha256Hex(cur) !== e.expect_sha256) { skipped.push({ index: i, why: 'changed' }); continue; }
      files.set(e.path, enc.encode(e.data));
    }
    applied.push(i);
  }
  return { applied, skipped };
}
