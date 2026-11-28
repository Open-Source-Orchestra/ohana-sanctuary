// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The face map (spec/bell-0.1.md §2). A visitor line from the frames totem starts with "🗿[face:<k>] " (k ≤ 24 chars of [a-z0-9_-]).
// The bell strips that ONE prefix and routes by faces[k] → agent slug. No prefix, or a face this hub does not know → the hub's default
// agent. A session is pinned to the first agent it reached, so one conversation never hops desks. Face keys are only ever looked up in a
// Map built from the owner's config — never used as a property name, a path, or a command.
import { FACE_RE, SLUG_RE } from './util.mjs';

/** the same prefix the frames chat piece writes (and the hub-worker/ask rail adds) */
export const FACE_PREFIX_RE = /^\s*🗿\[face:([a-z0-9_-]{1,24})\]\s*/i;

/** → { face: string|null, text }  (the prefix is removed once, at the very start, and nowhere else) */
export function parseFace(raw) {
  const text = String(raw ?? '');
  const m = FACE_PREFIX_RE.exec(text);
  if (!m) return { face: null, text };
  return { face: m[1].toLowerCase(), text: text.slice(m[0].length) };
}

/** Build the immutable routing table for one hub from its config entry. */
export function createFaceMap({ faces = {}, default: dflt }) {
  if (!SLUG_RE.test(String(dflt))) throw new Error('the default agent must be a slug');
  const map = new Map();
  for (const [k, slug] of Object.entries(faces)) {
    if (!FACE_RE.test(k) || k !== k.toLowerCase() || !SLUG_RE.test(String(slug))) throw new Error('faces must map [a-z0-9_-] keys to agent slugs');
    map.set(k, slug);
  }
  const faceOf = (slug) => { for (const [k, v] of map) if (v === slug) return k; return null; };
  return Object.freeze({
    default: dflt,
    has: (k) => map.has(k),
    entries: () => [...map.entries()],
    /** first face key that points at this agent (for the wake request's `face`), else null */
    faceOf,
    /**
     * route one line. `pinned` is the slug this session already talks to (or null).
     * → { slug, face, reason }  reason ∈ pinned | face | default | unknown-face
     */
    route(face, pinned) {
      if (pinned) return { slug: pinned, face: face && map.get(face) === pinned ? face : faceOf(pinned), reason: 'pinned' };
      if (face && map.has(face)) return { slug: map.get(face), face, reason: 'face' };
      return { slug: dflt, face: faceOf(dflt), reason: face ? 'unknown-face' : 'default' };
    },
  });
}
