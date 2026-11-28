// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The public view (spec §2): generated from the registry, never hand-edited, safe to publish. It is built field by field from an allowlist —
// never by spreading an entry — so a new private field can never leak by accident. It needs no key and no storage.
import { PUBLIC_LABEL } from './states.mjs';
import { isoSecond } from './util.mjs';

export function buildPublicView(registry, nowMs) {
  const agents = registry ? Object.keys(registry.agents).sort().map((slug) => {
    const e = registry.agents[slug];
    return {
      name: e.name, emoji: e.emoji, role: e.role, state: PUBLIC_LABEL[e.state], last_restore_verified_at: e.last_restore_verified_at,
      lineage_root: e.lineage[0] ?? null, faces: [...e.faces],
    };
  }) : [];
  return { spec: 'ohana-reserve/0.1', generated: isoSecond(nowMs), agents };
}
