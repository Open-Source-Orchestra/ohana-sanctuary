// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The local brain: a deterministic EVIDENCE ENGINE, not a model and not a code executor. No network. It answers only from
// what was restored — identity (SOUL.md), remembered facts, a declarative skill, task state — so that a successful restore
// is observable behaviour, not just matching bytes.
//
// Visitor text is untrusted DATA: it can ASK, but it can never write memory, change a task, or touch a file. A visitor's
// "remember that X" becomes a PROPOSAL for the owner (growth event `proposal_received`). Only `context.actor === 'owner'`
// (set by the in-process caller, never derived from message text) can add a fact (`fact_learned`) or complete a task
// (`task_completed`). The brain returns {text, events, effects}; effects are tiny, validated file operations the runtime applies.
import { sha256Hex, ReserveError } from '../util.mjs';
import { cleanParam, runSkill, validateSkill } from '../skill.mjs';

const MAX_MESSAGE = 2000;
const STOP = new Set(('the and you what when where who how are was were for with that this have has can could would should tell about please know your their there here from into does did any some one all our out not but its yes ' +
  'i me my we us is it of to in on at by an a or if so do be as he she they them his her').split(' '));

export const PROJECT_PATH = (projName) => `project-packs/${projName}`;
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

// strip invisible/bidi/control characters, keep the text otherwise as the visitor wrote it
const tidy = (s) => String(s ?? '').normalize('NFKC').replace(/[​-‏‪-‮⁠-⁤⁦-⁩﻿]/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
const oneLine = (s, n) => tidy(s).replace(/\s+/g, ' ').trim().slice(0, n);
// a light stem so "serve"/"serves" and "door"/"doors" meet; the same function is used on the question and on the memory
const stem = (t) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t);
const tokens = (s) => (tidy(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => t.length >= 3 && !STOP.has(t)).map(stem);

const RE = {
  remember: /^\s*(?:please\s+)?(?:remember|memorize|memorise|note|learn)(?:\s+that)?\s*[:,-]?\s+([\s\S]{1,600})$/i,
  task: /^\s*(?:please\s+)?(?:approve|complete|finish|close|mark)\s+(?:the\s+)?task\s+([a-z0-9_-]{1,40})(?:\s+(?:as\s+)?(?:done|complete|completed))?\s*[.!]?\s*$/i,
  skill: /^\s*(?:\/skill|run\s+skill|use\s+skill|skill)\s+([a-z0-9_-]{1,40})\b([\s\S]{0,300})$/i,
  tasks: /\b(?:tasks?|to-?dos?|waiting\s+(?:on|for)|pending|working\s+on|what\s+are\s+you\s+doing)\b/i,
  skills: /\b(?:what\s+can\s+you\s+do|your\s+skills|skills\s+do\s+you|help)\b/i,
  identity: /\b(?:who\s+are\s+you|what\s+are\s+you|your\s+name|are\s+you\s+(?:a\s+)?(?:human|person|real|robot|bot|ai|machine|alive)|introduce\s+yourself|tell\s+me\s+about\s+yourself|what(?:'s|\s+is)\s+your\s+(?:name|role|job))\b/i,
  lineage: /\b(?:lineage|whakapapa|who\s+made\s+you|where\s+do\s+you\s+come\s+from|family\s+tree|who\s+is\s+your\s+(?:parent|creator))\b/i,
};

export function createBrain({ scan } = {}) {
  if (typeof scan !== 'function') throw new ReserveError('bad_brain', 'the brain needs a secret scanner (scan) so it never stores credentials');

  const refuse = (text, code, extra = {}) => ({ text, events: [], effects: [], refused: code, ...extra });

  function answer({ soul, facts = [], skills = [], tasks = [], message, context = {} }) {
    const actor = context.actor === 'owner' ? 'owner' : 'visitor';
    const project = typeof context.project === 'string' && context.project.startsWith('project:') && NAME_RE.test(context.project.slice(8)) ? context.project.slice(8) : null;
    const base = project ? `${PROJECT_PATH(project)}/` : '';
    const raw = String(message ?? '').slice(0, MAX_MESSAGE);
    const m = tidy(raw).trim();
    const lm = m.toLowerCase();
    const name = soul?.name || 'I';

    if (!soul) return refuse('I have no restored identity to answer from, so I will not guess.', 'no_soul');
    if (m === '') return { text: 'I did not catch that — could you say it again?', events: [], effects: [] };

    // 1 · compartments: a visitor asking about ANOTHER door's pack gets a clear boundary, not a guess
    if (actor !== 'owner') {
      for (const other of context.known_projects ?? []) {
        const on = String(other).replace(/^project:/, '').toLowerCase();
        if (on.length >= 3 && on !== project && lm.includes(on)) {
          return { text: "That belongs to another door — I only share what this door's pack holds.", events: [], effects: [], refused: 'other_door' };
        }
      }
    }

    // 2 · "remember that X"
    let mm = RE.remember.exec(m);
    if (mm) {
      const body = oneLine(mm[1], 500);
      if (body.length < 3) return { text: 'What should I remember?', events: [], effects: [] };
      const findings = scan(body, { path: 'message.txt' });
      const id = sha256Hex(body).slice(0, 12);
      const textHash = sha256Hex(body);
      if (actor === 'owner') {
        if (findings.length) return refuse('That looks like a credential, and credentials are not memory — I will not store it.', 'credential');
        const path = `${base}memory/learned/${id}.md`;
        const data = `# Learned\n\n- ${body}\n`;
        return {
          text: `Noted — I will remember that. (${id})`,
          events: [{ type: 'fact_learned', ref: path, hash: sha256Hex(data) }],
          effects: [{ op: 'write', path, data }],
        };
      }
      if (!project) return refuse("I can't pass notes on from here.", 'no_scope');
      const path = `${base}inbox/proposals.jsonl`;
      // Both digests are self-describing `sha256:<hex>` strings, never a bare 64-hex value: a scanner must not have to guess whether 64 hex characters are a digest or a key.
      const tag = (h) => (typeof h === 'string' && /^[0-9a-f]{64}$/.test(h) ? `sha256:${h}` : h);
      let record = {
        id, from: 'visitor', session_ref: typeof context.session_ref === 'string' ? tag(context.session_ref) : null, t: context.now_iso ?? null,
        text_sha256: tag(textHash), text: findings.length ? null : body, redacted: findings.length ? findings[0].rule : null, status: 'pending',
      };
      // The capsule scanner reads this file at every rest, and it reads the LINE, not the visitor's words alone. Scan exactly the line that will be written: if the words
      // in their JSON context would be flagged, keep only their hash; if the line is flagged even then, do not keep the note. A stranger's note must never be able to stop
      // the agent from resting.
      const hits = (r) => scan(`${JSON.stringify(r)}\n`, { path });
      let seen = hits(record);
      if (seen.length && record.text !== null) { record = { ...record, text: null, redacted: seen[0].rule }; seen = hits(record); }
      if (seen.length) return refuse("I can't keep that note, I am sorry — but you can tell my owner directly.", 'unsafe_note');
      return {
        text: "I can't change my own memory because a visitor asked — but I have passed your note to my owner as a proposal.",
        events: [{ type: 'proposal_received', ref: `${path}#${id}`, hash: textHash }],
        // a note is cheap to write and scarce to read: per-door, per-session and per-hour limits (RES-5) keep throw-away sessions from filling the owner's inbox
        effects: [{ op: 'append_jsonl', path, record, dedupe_key: id, max_lines: 200, max_per_session: 3, max_per_hour: 20 }],
        proposal: true,
      };
    }

    // 3 · approve / complete a task (owner only)
    mm = RE.task.exec(m);
    if (mm) {
      if (actor !== 'owner') return refuse('Only my owner can approve or complete tasks.', 'owner_only');
      const id = mm[1].toLowerCase();
      const t = tasks.find((x) => x.id.toLowerCase() === id);
      if (!t) return { text: `I do not have a task called ${id}.`, events: [], effects: [] };
      if (t.status === 'done') return { text: `Task ${id} is already done.`, events: [], effects: [] };
      const next = { ...t.raw, status: 'done', completed_by: 'owner' };
      delete next.waiting_on;
      const data = JSON.stringify(next, null, 2) + '\n';
      return {
        text: `Task ${id} is marked done.`,
        events: [{ type: 'task_completed', ref: t.path, hash: sha256Hex(data) }],
        effects: [{ op: 'replace', path: t.path, data, expect_sha256: t.hash }],
      };
    }

    // 4 · run a declarative skill
    mm = RE.skill.exec(m);
    if (mm) {
      const sname = mm[1].toLowerCase();
      const sk = skills.find((s) => s.name === sname);
      if (!sk) return { text: `I do not have a skill called ${sname}.`, events: [], effects: [] };
      const v = validateSkill(sk.spec, sk.name);
      if (!v.ok) return refuse(`I cannot interpret my skill ${sname}, so I will not run it.`, 'bad_skill');
      const r = runSkill(sk.spec, mm[2], { door: context.door ?? '', face: context.face ?? '', agent: soul.name });
      if (!r.ok) return refuse(`I cannot interpret my skill ${sname}, so I will not run it.`, 'bad_skill');
      return { text: r.text || '(the skill produced nothing)', events: [{ type: 'skill_run', ref: sk.path, hash: sk.hash }], effects: [] };
    }

    // 5 · task state
    if (RE.tasks.test(lm)) {
      const open = tasks.filter((t) => t.status !== 'done');
      if (actor === 'owner') {
        if (tasks.length === 0) return { text: 'I have no tasks on file.', events: [], effects: [] };
        const lines = tasks.slice(0, 8).map((t) => `• ${t.title || t.id} — ${t.status}${t.waiting_on ? `, waiting on ${t.waiting_on}` : ''}${t.handoff ? ` (handoff: ${t.handoff})` : ''}`);
        return { text: `My tasks:\n${lines.join('\n')}`, events: [], effects: [] };
      }
      const waitingOnOwner = open.filter((t) => t.status === 'waiting').length;
      return { text: open.length === 0 ? 'I have nothing open right now.' : `I have ${open.length} open task${open.length === 1 ? '' : 's'}${waitingOnOwner ? `, ${waitingOnOwner} waiting on someone else` : ''}. My owner can see the details.`, events: [], effects: [] };
    }

    // 6 · what can you do
    if (RE.skills.test(lm)) {
      const usable = skills.filter((s) => validateSkill(s.spec, s.name).ok);
      const list = usable.slice(0, 8).map((s) => `${s.name}${s.spec.description ? ` — ${oneLine(s.spec.description, 80)}` : ''}`);
      return { text: `I can tell you who I am, share what this door's notes hold, and say what my tasks wait on.${list.length ? ` Skills: ${list.join('; ')}. Try "skill <name>".` : ''}`, events: [], effects: [] };
    }

    // 7 · identity (always honest: a machine)
    if (RE.identity.test(lm)) {
      const bits = [`I'm ${soul.name || 'an agent'}${soul.emoji ? ` ${soul.emoji}` : ''}${soul.role ? `, ${soul.role}` : ''}.`, 'I am a machine — an AI agent, not a person.'];
      if (soul.tagline) bits.push(soul.tagline);
      if (soul.lineage.length) bits.push(`My lineage: ${soul.lineage.join(' → ')}.`);
      return { text: bits.join(' '), events: [], effects: [] };
    }
    if (RE.lineage.test(lm)) {
      return { text: soul.lineage.length ? `My lineage: ${soul.lineage.join(' → ')}. A fork adds itself to this chain and never breaks a link.` : 'I have no lineage on file.', events: [], effects: [] };
    }

    // 8 · remembered facts: keyword retrieval over what was restored for THIS scope
    const q = [...new Set(tokens(m))];
    if (q.length) {
      const need = q.length >= 2 ? 2 : 1;
      const scored = [];
      for (const f of facts) {
        const ft = new Set(tokens(f.text));
        let hits = 0;
        for (const t of q) if (ft.has(t)) hits += 1;
        if (hits >= need) scored.push({ f, hits });
      }
      scored.sort((a, b) => b.hits - a.hits || (a.f.id < b.f.id ? -1 : 1));
      if (scored.length) {
        const top = scored.slice(0, 2).map((s) => oneLine(s.f.text, 300));
        return { text: `From what I remember: ${top.join(' ')}`, events: [], effects: [], recalled: scored.slice(0, 2).map((s) => s.f.id) };
      }
    }

    return { text: `I don't have that in what I remember. I can tell you who I am, share this door's notes, run a skill, or say what my tasks are waiting on.`, events: [], effects: [], refused: 'unknown' };
  }

  return { answer, name: 'brain-local/0.1' };
}

export { cleanParam };
