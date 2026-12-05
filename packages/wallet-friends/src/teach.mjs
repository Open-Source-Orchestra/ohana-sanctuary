// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// wallet-friends · teach.mjs — every friend teaches. The words live in src/lessons.json (shared: JoKuFr's five lessons and the scam test,
// plus gas and positive-sum); a friend carries the lesson ids listed under `teaches` in friends.json. Pure helpers are exported for Node
// tests; the DOM renderers are in-flow sections (law L9) and never fetch anything.
//   lessonsFor(friend, lessons)         → the friend's lessons, in the friend's order
//   looksLikeSeedAsk(text)              → true when a line of text asks for a seed phrase / private key (the shield trigger)
//   renderLessons(el, {lessons, ids, friend, api}) · renderScamTest(el, {lessons, api}) · watchSeedAsk(root, onAsk)

export const SEED_ASK_RE = /(?:seed|recovery|secret|backup|mnemonic)\s*(?:phrase|words?|key)|(?:12|24)\s*(?:secret\s*)?words|private\s*key|restore\s+your\s+(?:wallet|memory)|verify\s+your\s+(?:wallet|words|phrase)|enter\s+your\s+(?:phrase|words)/i;
export const looksLikeSeedAsk = (text) => typeof text === 'string' && SEED_ASK_RE.test(text);

export function lessonsFor(friend, lessons) {
  const byId = new Map((lessons.lessons || []).map((l) => [l.id, l]));
  return (friend.teaches || []).map((id) => byId.get(id)).filter(Boolean);
}

/** Shape check for lessons.json — fail closed, used by the tests and by anyone extending the words. */
export function checkLessons(lessons) {
  const p = [];
  if (!lessons || lessons.schema !== 'wallet-friends-lessons/0.1') p.push('schema');
  if (!lessons || typeof lessons.line !== 'string' || !/positive-sum/.test(lessons.line)) p.push('line');
  if (!lessons || !Array.isArray(lessons.lessons) || lessons.lessons.length < 5) p.push('at least the five lessons of the fox');
  const ids = new Set();
  for (const l of (lessons && lessons.lessons) || []) {
    if (!l.id || ids.has(l.id)) p.push(`lesson id missing or repeated: ${l.id}`); ids.add(l.id);
    if (typeof l.title !== 'string' || !l.title) p.push(`${l.id}: title`);
    if (!Array.isArray(l.body) || l.body.length < 1 || l.body.some((s) => typeof s !== 'string' || !s)) p.push(`${l.id}: body`);
    if (typeof l.says !== 'string' || !l.says) p.push(`${l.id}: says`);
    const q = l.quiz;
    if (!q || typeof q.q !== 'string' || !Array.isArray(q.options) || q.options.length < 2) p.push(`${l.id}: quiz`);
    else if (q.options.filter((o) => o.correct === true).length !== 1) p.push(`${l.id}: exactly one correct option`);
  }
  for (const id of ['wallet', 'seed', 'key', 'signing', 'gas', 'positivesum']) if (!ids.has(id)) p.push(`lesson "${id}" missing`);
  const s = lessons && lessons.scam;
  for (const k of ['title', 'intro', 'popupText', 'verdict', 'shieldLine']) if (!s || typeof s[k] !== 'string' || !s[k]) p.push(`scam.${k}`);
  if (s && !looksLikeSeedAsk(s.popupText)) p.push('scam.popupText must itself look like a seed ask (the shield trigger is tested on it)');
  return p;
}

const h = (doc, tag, attrs = {}, children = []) => {
  const el = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'text') el.textContent = v; else if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of [].concat(children)) if (c) el.append(c);
  return el;
};

/**
 * Render a friend's lessons in flow. `api` (from mountFriend) cheers on a right answer and waves on a wrong one.
 *   { lessons, friend, ids?, api?, doc?, live? }  ids defaults to friend.teaches
 */
export function renderLessons(el, o) {
  const doc = o.doc || el.ownerDocument;
  const list = o.ids ? o.ids.map((id) => o.lessons.lessons.find((l) => l.id === id)).filter(Boolean) : lessonsFor(o.friend, o.lessons);
  const root = h(doc, 'div', { class: 'wf-teach', 'data-wf': 'teach' });
  const who = (o.friend && (o.friend.emoji ? o.friend.emoji + ' ' : '') + o.friend.name) || 'Your friend';
  list.forEach((l, i) => {
    const note = h(doc, 'p', { class: 'wf-note', 'aria-live': 'polite' });
    const opts = l.quiz.options.map((opt) => h(doc, 'button', { type: 'button', class: 'wf-opt', text: opt.text, onclick: (ev) => {
      for (const b of ev.currentTarget.parentNode.children) b.removeAttribute('data-answer');
      ev.currentTarget.setAttribute('data-answer', opt.correct ? 'right' : 'wrong');
      note.textContent = opt.correct ? '✓ Yes.' : 'Not quite — look again.';
      if (o.api) { if (opt.correct) o.api.cheer(); else o.api.set('wave'); }
    } }));
    root.append(h(doc, 'section', { class: 'wf-lesson', 'aria-labelledby': `wf-l-${l.id}` }, [
      h(doc, 'p', { class: 'wf-eyebrow', text: `Lesson ${i + 1} of ${list.length}` }),
      h(doc, 'h3', { id: `wf-l-${l.id}`, text: l.title }),
      ...l.body.map((t) => h(doc, 'p', { text: t })),
      h(doc, 'div', { class: 'wf-says' }, [h(doc, 'span', { class: 'wf-who', text: who }), h(doc, 'p', { text: '“' + l.says + '”' })]),
      h(doc, 'div', { class: 'wf-quiz' }, [h(doc, 'p', { class: 'wf-q', text: l.quiz.q }), ...opts, note]),
    ]));
  });
  el.append(root);
  return root;
}

/** The scam test: a fake "restore" popup. Typing anything and pressing Continue puts the friend in the shield pose and shows the verdict. */
export function renderScamTest(el, o) {
  const doc = o.doc || el.ownerDocument;
  const s = o.lessons.scam;
  const input = h(doc, 'input', { type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: s.placeholder, id: 'wf-scamwords' });
  const verdict = h(doc, 'div', { class: 'wf-verdict', hidden: true, role: 'status' }, [h(doc, 'p', { text: s.verdict }), h(doc, 'p', { text: s.shieldLine })]);
  const go = h(doc, 'button', { type: 'button', class: 'wf-opt', text: s.button, onclick: () => {
    input.value = '';                                   // whatever was typed is dropped on the spot — this page keeps nothing
    verdict.hidden = false;
    if (o.api) o.api.shield();
    if (typeof o.onShield === 'function') o.onShield();
  } });
  const root = h(doc, 'section', { class: 'wf-scam', 'aria-labelledby': 'wf-scam-title', 'data-wf': 'scam' }, [
    h(doc, 'p', { class: 'wf-eyebrow', text: s.eyebrow }),
    h(doc, 'h3', { id: 'wf-scam-title', text: s.title }),
    h(doc, 'p', { text: s.intro }),
    h(doc, 'div', { class: 'wf-popup', role: 'group', 'aria-label': 'Simulated scam popup for teaching' }, [
      h(doc, 'div', { class: 'wf-bar' }, [h(doc, 'span', { class: 'wf-dot' }), h(doc, 'span', { text: s.popupBar })]),
      h(doc, 'p', { text: s.popupText }),
      h(doc, 'label', { class: 'wf-visually-hidden', for: 'wf-scamwords', text: '(type anything — never your real seed phrase)' }),
      input, go,
    ]),
    verdict,
  ]);
  el.append(root);
  return root;
}

/**
 * Watch a page for a seed-phrase ask appearing (added text, placeholders, labels) and call `onAsk(text)` once per sighting — the shield
 * trigger for a live page. Uses MutationObserver (no polling, no rAF). Returns a stop function.
 */
export function watchSeedAsk(root, onAsk, { MutationObserverImpl } = {}) {
  const MO = MutationObserverImpl || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
  if (!MO || !root) return () => {};
  const look = (node) => {
    if (!node) return;
    const t = (node.textContent || '') + ' ' + (node.getAttribute ? (node.getAttribute('placeholder') || '') + ' ' + (node.getAttribute('aria-label') || '') : '');
    if (looksLikeSeedAsk(t)) onAsk(t.trim().slice(0, 200));
  };
  const mo = new MO((muts) => { for (const m of muts) for (const n of m.addedNodes) look(n); });
  mo.observe(root, { childList: true, subtree: true });
  return () => mo.disconnect();
}
