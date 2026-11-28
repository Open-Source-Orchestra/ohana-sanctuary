// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Small, pure guards of the wizard (no DOM, so Node tests them directly): what a value that arrives from the PAGE — the address bar, a text box — may be
// before it reaches the Door Kit. Born from PAʻA's white-box review of site/ (28 Nov 2026): SITE-1, SITE-5, SITE-8.
import { createSyntheticSigner } from '../vendor/gift-rail/demo-wallet.mjs';
import { looksLikePrivateKeyOrSeed } from '../vendor/door-kit/secrets.mjs';

// ── SITE-1 · synthetic wallets ─────────────────────────────────────────────────────────────────────────────────────────────────────
// The keys of these wallets are derived from PUBLIC seed strings: anyone can rebuild them (that is what makes them fine for a demo). A kit that PAYS one of
// them pays nobody (law L21 — forks pay themselves), so the wizard never writes a payable file, never writes the address as the owner's wallet and
// never zips either for a synthetic owner. Every seed this site uses for a wallet is listed here and nowhere else (tests/site/lint.test.mjs enforces it).
export const SYNTHETIC_SEEDS = Object.freeze({
  wizardOwner: 'ohana-wizard synthetic demo owner · nobody owns this wallet',
  railOwner: 'ohana-site synthetic demo owner · nobody owns this wallet',
  railGiver: 'ohana-site synthetic demo giver · nobody owns this wallet',
});
let cache = null;
export function syntheticAddresses() {
  if (!cache) cache = new Set(Object.values(SYNTHETIC_SEEDS).map((s) => createSyntheticSigner(s).address.toLowerCase()));
  return cache;
}
export const isSyntheticAddress = (a) => typeof a === 'string' && syntheticAddresses().has(a.trim().toLowerCase());

// ── SITE-5 · the `?today=` test hook ───────────────────────────────────────────────────────────────────────────────────────────────
// The date goes into the starter agent's agent.yaml and fork.json. A link to this page must not be able to choose what a stranger's files say, so the hook
// answers only on the machine you are sitting at (localhost), and only with a real calendar date. Everywhere else — and for anything else — today's date.
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
export function safeToday(search, hostname, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  if (!LOCAL_HOSTS.has(String(hostname || '').toLowerCase())) return today;
  const v = new URLSearchParams(search || '').get('today');
  if (v === null || !DATE.test(v)) return today;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? today : v;
}

// ── SITE-8 · free-text fields ──────────────────────────────────────────────────────────────────────────────────────────────────────
// A clipboard holding a key gets pasted into "Name of your door" more often than anywhere else. Whatever lands in a text field is published (llms.txt, the
// door manifest, the frame's dataset), so a value that looks like a raw private key or a seed phrase is cleared on sight, exactly as in the wallet fields.
export const SECRET_LOOKALIKE_MESSAGE = 'That looked like a private key or a seed phrase, so this page cleared it. Never paste those anywhere — a name, a web address and the other words here are published as they are.';
// A paste can arrive cut short (an old `maxlength` used to do it silently; a clipboard can too): a key or seed phrase that lost its end is still a secret. So besides
// the kit's exact rule, a run of 48+ hex digits (192 bits — more than a 40-digit PUBLIC address) anywhere, and a run of 11+ plain lowercase words (a seed phrase missing its
// last word or two), are refused.
const HEX_RUN = /(?:0x)?[0-9a-fA-F]{48,}/;
const PLAIN_WORD = /^[a-z]{3,8}$/;
export function looksSecret(v) {
  const s = String(v ?? '');
  if (looksLikePrivateKeyOrSeed(s) || HEX_RUN.test(s)) return true;
  const words = s.trim().split(/\s+/);
  return words.length >= 11 && words.slice(0, -1).every((w) => PLAIN_WORD.test(w));
}

/** The state the page shows to scripts (window.__wizard.state): an ALLOW-list of what the form had already published on the page — never a raw input, so a key the page
 *  cleared from a field cannot stay behind in a global (SITE-6), and a field added tomorrow is not exposed until someone decides it should be. */
const PUBLIC_KEYS = ['level', 'name', 'owner', 'origin', 'emoji', 'accent', 'languages', 'pieces', 'chains', 'dir', 'agentName', 'agentEmoji', 'hubMode', 'hub', 'frames'];
export function publicState(S) {
  const out = {};
  for (const k of PUBLIC_KEYS) if (k in S) out[k] = Array.isArray(S[k]) ? [...S[k]] : S[k];
  out.wallets = { ...(S.wallets || {}) };
  out.checks = {};
  for (const [fam, c] of Object.entries(S.checks || {})) out.checks[fam] = { ok: !!c.ok, empty: !!c.empty, kind: c.kind || null };
  out.cleared = Object.keys(S.cleared || {});
  return out;
}
