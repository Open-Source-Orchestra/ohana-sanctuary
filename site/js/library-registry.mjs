// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The library's view of a family registry — pure, no DOM, so Node can test it. Two shapes are read the same way:
//   wallet-friends/0.1   { friends: { id: { name, kind, emoji, personality, teaches: [lessonId…] } } }                  (data/friends.json, today)
//   ohana-family/0.1     { members: { id: { name, kind, emoji, personality, lesson, pages: [door…], art: 'wallet-friends:kujo' | 'ohana-family:…' } } }
// (packages/ohana-family, lane `family`, 5 Dec 2026 — its members carry their own one-line lesson and the doors they belong to).
// `lessons` is wallet-friends' lessons.json (id → the line the friend says); a member with its own `lesson` needs none.

/** @returns {{ id: string, name: string, kind: string, emoji: string, personality: string, lesson: string, artId: string|null }[]} in registry order */
export function membersOf(manifest, { lessons = null, page = 'sanctuary' } = {}) {
  if (!manifest || typeof manifest !== 'object') throw new Error('library: a registry object is required');
  const says = new Map(((lessons && lessons.lessons) || []).map((l) => [l.id, l.says || (Array.isArray(l.body) && l.body[0]) || l.title || '']));
  const src = manifest.members && typeof manifest.members === 'object' ? manifest.members : manifest.friends && typeof manifest.friends === 'object' ? manifest.friends : null;
  if (!src) throw new Error('library: the registry has neither members nor friends');
  const out = [];
  for (const [id, m] of Object.entries(src)) {
    if (!m || typeof m !== 'object' || typeof m.name !== 'string') continue;
    if (Array.isArray(m.pages) && page && !m.pages.includes(page)) continue; // ohana-family: only the members of this door
    const lesson = typeof m.lesson === 'string' && m.lesson.trim() ? m.lesson.trim()
      : (Array.isArray(m.teaches) ? m.teaches.map((t) => says.get(t)).find((s) => s && s.trim()) : '') || String(m.personality || '').trim();
    // wallet-friends: every friend's art is mountable (its `art` is a file path inside that package); ohana-family: only `wallet-friends:<id>` art is, today
    const artId = manifest.members ? (typeof m.art === 'string' && m.art.startsWith('wallet-friends:') ? m.art.slice('wallet-friends:'.length) : null) : id;
    out.push({ id, name: m.name, kind: String(m.kind || ''), emoji: String(m.emoji || '✨'), personality: String(m.personality || ''), lesson, artId });
  }
  if (!out.length) throw new Error('library: the registry holds no member for this door');
  return out;
}

/** The shelf of the i-th member: capsules alternate public / private in registry order — no bias toward any one character. */
export const shelfOf = (i) => (i % 2 === 0 ? 'public' : 'private');
