// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A terminal transcript with its volatile parts removed, so that two runs of a deterministic story compare equal and a golden file can be kept in the repository:
// hash fragments, opaque keys and references, ports, durations, timestamps and every NUMBER (counts drift when a package gains a file; the demo's claims, not its digits, are the contract).
// Section markers (`=== 03 · REST ===`) keep their numbers.
export function normalizeTranscript(text) {
  return String(text)
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => {
      if (/^=== \d\d · /.test(line)) return line.replace(/\s=+$/, ' ===');
      return line
        .replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:<port>')
        // a key is shown after its LABEL: random base64url has no digit one time in forty, so the shape rule below alone is not enough (the label rule is what keeps two runs equal)
        .replace(/\b(agent_ref|owner_pub|capsule_id|recovery_pub)(\s+)\S+/g, '$1$2<key>')
        .replace(/\boid1:[A-Za-z0-9_-]+…?/g, '<key>') // a hybrid owner's identity (owner_id, spec capsule-0.2 §2), typed by its prefix — differs per run like any key
        .replace(/\b(x25519|ed25519)\/\S+/gi, '$1/<key>')
        .replace(/\b\d{4}-\d\d-\d\dT[\d:.]+Z?\b/g, '<time>')
        .replace(/[0-9a-f]{8,}…?/g, '<hex>')
        .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{14,}…?/g, '<key>')
        .replace(/(?<![A-Za-z0-9.-])(?!127\.0\.0\.1)\d[\d,.]*/g, 'N')            // counts drift; digits that belong to a name (SHA-256, Ed25519, x25519, oc1) and the loopback address stay
        .replace(/\s+$/, '');
    })
    .join('\n');
}
