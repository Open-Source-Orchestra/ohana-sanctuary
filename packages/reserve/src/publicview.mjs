// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The public view (spec §2): generated from the registry, never hand-edited, safe to publish. It is built field by field from an allowlist —
// never by spreading an entry — so a new private field can never leak by accident. It needs no key and no storage.
import { PUBLIC_LABEL } from './states.mjs';
import { isoSecond } from './util.mjs';

const ANCHOR_STATES = ['pending', 'anchored', 'failed'];
/** The anchor of the latest receipt (packages/hcs-anchor): `anchor` none | pending | anchored | failed, and where — field by field, the public facts of a public topic only (never the error). */
function anchorOf(e) {
  const a = e.anchor;
  if (!a || typeof a !== 'object' || !ANCHOR_STATES.includes(a.state)) return { anchor: 'none', anchor_ref: null };
  return {
    anchor: a.state,
    anchor_ref: {
      network: typeof a.network === 'string' ? a.network : null, topic: typeof a.topic === 'string' ? a.topic : null,
      sequence: Number.isInteger(a.sequence) ? a.sequence : null, consensus_timestamp: typeof a.consensus_timestamp === 'string' ? a.consensus_timestamp : null,
      receipt_id: typeof a.receipt_id === 'string' && /^[0-9a-f]{64}$/.test(a.receipt_id) ? a.receipt_id : null,
    },
  };
}

export function buildPublicView(registry, nowMs) {
  const agents = registry ? Object.keys(registry.agents).sort().map((slug) => {
    const e = registry.agents[slug];
    return {
      name: e.name, emoji: e.emoji, role: e.role, state: PUBLIC_LABEL[e.state], last_restore_verified_at: e.last_restore_verified_at,
      lineage_root: e.lineage[0] ?? null, faces: [...e.faces], ...anchorOf(e),
    };
  }) : [];
  return { spec: 'ohana-reserve/0.1', generated: isoSecond(nowMs), agents };
}
