// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L18 — SYNTHETIC UNTIL BLESSED: the pure checkers. Demo and tests use only synthetic agents; real ʻohana memory, people and wallet KEYS never enter the repository or the demo.
//   secretFindings()      the repository's own scanner (capsule-core scanForSecrets) over a text, with one honest refinement: the two ASSIGNMENT heuristics (env-secret-assignment, kv-secret-field,
//                         bearer-token) fire on harmless identifiers in SOURCE code (`secretKey: loadKey(...)`), so in code files they count only when the line also holds a quoted literal of
//                         ≥ 12 key-like characters or is a bare NAME=value line. Provider-shaped rules (AWS, GitHub, JWT, PEM, hex keys, mnemonics …) always count.
//   originatorNeedles()   the ORIGINATOR's real payment surfaces (wallet, ENS names, rail URLs) — spelled from fragments, cross-checked against packages/door-kit's own constant
//   shieldHits()          the FAMILY SHIELD: words and adjacent word pairs of a text, hashed with SHA-256, against a set of hashes. The names themselves are NOT in any file of the repository.
//   emailProblems(), phoneProblems()    real-looking personal data; only synthetic domains (example.*, *.invalid, *.test, localhost, 127.x, noreply) pass
//   syntheticMarkProblems()  every agent pack in templates/ and every fixture in tests/ says it is synthetic
//   demoPathProblems()    a demo script imports nothing, and names no absolute path, outside the repository (but the staged preview, a scratch folder and its own output)
import { createHash } from 'node:crypto';
import { dirname, normalize, join, isAbsolute } from 'node:path';
import { tokenize } from './lint-core.mjs';
import { frag } from './env.mjs';

// ───────────────────────────────────────── secrets ─────────────────────────────────────────
export const HEURISTIC_RULES = new Set(['env-secret-assignment', 'kv-secret-field', 'bearer-token']);
const CODE_EXT = /\.(?:mjs|js|cjs|py|sh)$/i;
const QUOTED_KEYLIKE = /["'`](?![-./])(?=[A-Za-z0-9+=_-]*\d)(?=[A-Za-z0-9+=_-]*[A-Za-z])[A-Za-z0-9+=_-]{16,}["'`]/;     // a quoted run of ≥ 16 key characters with letters AND digits (never a flag, a path or a name)
const BARE_ENV_LINE = /^\s*[A-Z][A-Z0-9_]{3,}=\S{6,}\s*$/;

/** Findings of the repository's own scanner for one file: [{ rule, line }] (never the text). `scan` = scanForSecrets. */
export function secretFindings(rel, text, scan) {
  const lines = text.split('\n');
  const out = [];
  for (const f of scan(text, { path: rel })) {
    if (HEURISTIC_RULES.has(f.rule) && (CODE_EXT.test(rel) || !/\.[A-Za-z0-9]+$/.test(rel) && /^#!/.test(text))) {
      const l = lines[f.line - 1] || '';
      if (!(QUOTED_KEYLIKE.test(l) || BARE_ENV_LINE.test(l))) continue;                       // an identifier in source code, not a secret in a string
    }
    out.push({ rule: f.rule, line: f.line });
  }
  return out;
}

/** Is there evidence in the path or the line that a flagged secret is a fake (a made-up value, a test input, a vector, an XXXX placeholder)? */
export const fakeEvidence = (rel, line) => /fake|dummy|demo|synthetic|sentinel|example|vectors?\b|test|made[- ]?up|placeholder|public label/i.test(rel + ' ' + line) || /XXXX/.test(line);

// ───────────────────────────────────────── the originator's payment surfaces ─────────────────────────────────────────
/** [{ id, needle (lower-case) }] — the wallet and the ENS names are spelled from fragments here, so this file never holds them whole; the rails come from the kit's own ORIGINATOR constant. */
export function originatorNeedles(ORIGINATOR) {
  const wallet = frag('0x2596', '5899f4600b3A', 'A5362ee4f34be95E5E62c934').toLowerCase();
  const needles = [
    { id: 'wallet', needle: wallet },
    { id: 'ens', needle: frag('osoartist', '.eth') },
    { id: 'ens-retired', needle: frag('shakalei', '.eth') },
    { id: 'ens-retired', needle: frag('myagentohana', '.eth') },
    { id: 'ens-planned', needle: frag('shakaleikaumaka', '.eth') },
    { id: 'ens-planned', needle: frag('shakaohana', '.eth') },
  ];
  for (const r of ORIGINATOR.rails || []) needles.push({ id: 'rail', needle: String(r).toLowerCase() });
  if (ORIGINATOR.wallet) needles.push({ id: 'wallet', needle: String(ORIGINATOR.wallet).toLowerCase() });
  if (ORIGINATOR.ens) needles.push({ id: 'ens', needle: String(ORIGINATOR.ens).toLowerCase() });
  return needles;
}
/** The needles one line holds: [{ id }] (ids only; a line is never echoed whole). */
export const originatorHits = (line, needles) => { const l = line.toLowerCase(); return needles.filter((n) => l.includes(n.needle)).map((n) => ({ id: n.id })); };

// ───────────────────────────────────────── the family shield ─────────────────────────────────────────
/** SHA-256 (hex) of six lower-case tokens, in the order the integration lead named them. The tokens are in no file of this repository: only these hashes. */
export const FAMILY_HASHES = Object.freeze([
  'b4d02e2460d370291fa0fc80127d1d7b30fa3cd7ceaf134383ef9829448946ac',
  '9fbb8412cdc93b8c5919da05fe115ab04af1b15acc0e14c91d025b249a88f268',
  '0d2c690e7dd5f94780383e9dfa1f4def044319104ad16ab15e45eeb2a8dfc81b',
  'db04653ecbd55eee6045d45f23b31d0c2b9300170678cab84d33e94a82282116',
  '8f5e262b9f060aa8907654c66b1de003015c38cb4ca03e0c28ac88e60131b7c0',
  '00370b08124d5c44679e54180a47f33bae6e1cb35988f5037f63f009d6204e9a',
]);
const sha = (t) => createHash('sha256').update(t).digest('hex');
/**
 * Does this line contain a word, or two adjacent words joined, whose SHA-256 is in the set? Words are runs of letters (camelCase is split too), lower-cased.
 * → number of hits (never the word). `memo` (a Map) keeps a big scan fast.
 */
export function shieldHits(line, hashes = new Set(FAMILY_HASHES), memo = new Map()) {
  const isHit = (w) => { let r = memo.get(w); if (r === undefined) { r = hashes.has(sha(w)); memo.set(w, r); } return r; };
  let n = 0;
  const words = [];
  for (const raw of line.split(/[^\p{L}]+/u)) {
    if (!raw) continue;
    const parts = raw.split(/(?<=\p{Ll})(?=\p{Lu})/u);                                       // FooBar → Foo, Bar  (and the whole word too)
    if (parts.length > 1) for (const p of parts) words.push(p.toLowerCase());
    words.push(raw.toLowerCase());
  }
  for (let k = 0; k < words.length; k++) { if (isHit(words[k])) n++; if (k + 1 < words.length && isHit(words[k] + words[k + 1])) n++; }
  return n;
}

// ───────────────────────────────────────── real-looking personal data ─────────────────────────────────────────
const EMAIL = /(?<![A-Za-z0-9._%+-])([A-Za-z0-9][A-Za-z0-9._%+-]*)@([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+)/g;
const FILE_TLD = /^(?:png|jpe?g|gif|svg|webp|ico|css|m?js|json|md|html?|txt|wav|mp[34]|vtt|webm|ogg|avif|woff2?)$/i;
const SYNTHETIC_DOMAIN = /(?:^|\.)(?:example\.(?:org|com|net)|example|invalid|test|localhost)$|^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/i;
/** Email addresses of a line that are not at a synthetic domain: [address]. (A single-letter top-level domain does not exist: "a@b.c" is a placeholder.) `okExact` = exact addresses allowed. */
export function emailProblems(line, okExact = []) {
  const out = [];
  for (const m of line.matchAll(EMAIL)) {
    const [addr, local, domain] = m; const tld = domain.split('.').pop();
    if (FILE_TLD.test(tld) || tld.length < 2 || SYNTHETIC_DOMAIN.test(domain) || /^no-?reply$/i.test(local)) continue;
    if (okExact.includes(addr.toLowerCase())) continue;
    out.push(addr);
  }
  return out;
}
const PHONE = /(?<![\w.:/#-])(?:\+\d{1,3}[ .-]?)?\(?\d{2,4}\)?[ .-]\d{3,6}(?:[ .-]\d{2,4})?(?![\w.-])/g;
/** Phone-number-shaped strings of a line (9–15 digits, grouped), minus dates and the reserved fictional 555-01xx range: [number]. */
export function phoneProblems(line) {
  const out = [];
  for (const m of line.matchAll(PHONE)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 15) continue;
    if (/^\d{4}[ .-]\d{2}[ .-]\d{2}/.test(m[0]) || /555[ .-]?01\d\d/.test(m[0])) continue;
    out.push(m[0]);
  }
  return out;
}

// ───────────────────────────────────────── packs and fixtures say they are synthetic ─────────────────────────────────────────
export const SYNTHETIC_WORD = /synthetic|made[- ]?up|invented|fictional|\bfake\b|placeholder/i;
/**
 * `files` = [{ rel, text }] of the whole repository. Every agent pack under templates/ (a folder with SOUL.md and agent.yaml) must have a README that says it is synthetic and memory files
 * that do; its SOUL names a made-up door and owner. Every fixture in tests/fixtures/ says it is synthetic. → [{ rel, why }]
 */
export function syntheticMarkProblems(files) {
  const by = new Map(files.map((f) => [f.rel, f.text]));
  const out = [];
  const packs = [...by.keys()].filter((r) => /^templates\/[^/]+\/SOUL\.md$/.test(r) && by.has(r.replace(/SOUL\.md$/, 'agent.yaml'))).map((r) => r.replace(/\/SOUL\.md$/, ''));
  for (const p of packs) {
    const readme = by.get(p + '/README.md');
    if (!readme || !SYNTHETIC_WORD.test(readme)) out.push({ rel: p + '/README.md', why: 'an agent pack that does not say it is synthetic (made up) in its README' });
    const memory = [...by.keys()].filter((r) => r.startsWith(p + '/memory/'));
    if (!memory.length) out.push({ rel: p + '/memory/', why: 'an agent pack with no memory files to inspect' });
    for (const r of memory) if (!SYNTHETIC_WORD.test(by.get(r))) out.push({ rel: r, why: 'a memory file of an agent pack that does not say it is synthetic / made up / fake' });
    if (!/Example (?:Door|Owner)/.test(by.get(p + '/SOUL.md'))) out.push({ rel: p + '/SOUL.md', why: 'the SOUL does not name a made-up door and owner ("Example Door", "Example Owner")' });
  }
  for (const r of [...by.keys()].filter((x) => /^tests\/fixtures\//.test(x))) if (!SYNTHETIC_WORD.test(by.get(r))) out.push({ rel: r, why: 'a fixture that does not say it is synthetic (made up)' });
  return out.sort((a, b) => (a.rel < b.rel ? -1 : 1));
}

// ───────────────────────────────────────── the demo imports nothing from the ʻohana's real world ─────────────────────────────────────────
/**
 * Paths a demo script reaches for: every import specifier (static, dynamic, require) and every string literal that starts with /workspace or /shared.
 * → [{ line, spec, kind: 'import' | 'path', why }] for the ones that point OUTSIDE the repository (`rel` = the script's repo-relative path).
 */
export function demoPathProblems(rel, text) {
  const toks = tokenize(text);
  const out = [];
  const outside = (spec) => {
    if (/^(?:node:|[a-z@][\w@./-]*$)/.test(spec) && !spec.startsWith('.')) return false;      // node: builtins and bare package names
    if (spec.startsWith('file://')) spec = decodeURIComponent(spec.slice(7));
    const abs = isAbsolute(spec) ? normalize(spec) : normalize(join('/repo', dirname(rel), spec));
    return isAbsolute(spec) ? true : !abs.startsWith('/repo/');
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.k === 'id' && (t.v === 'import' || t.v === 'require' || t.v === 'createRequire')) {
      const n = toks[i + 1]; const spec = n && n.k === 'p' && n.v === '(' && toks[i + 2] && toks[i + 2].k === 'str' ? toks[i + 2].v : n && n.k === 'str' ? n.v : null;
      if (spec !== null && outside(spec)) out.push({ line: t.line, spec, kind: 'import', why: 'an import that leaves the repository' });
      if (t.v === 'import' && spec === null) { for (let j = i + 1; j < Math.min(toks.length, i + 40); j++) if (toks[j].k === 'id' && toks[j].v === 'from' && toks[j + 1] && toks[j + 1].k === 'str') { if (outside(toks[j + 1].v)) out.push({ line: toks[j + 1].line, spec: toks[j + 1].v, kind: 'import', why: 'an import that leaves the repository' }); break; } }
    }
    if ((t.k === 'str' || t.k === 'tpl') && /^\/(?:workspace|shared)(?:\/|$)/.test(t.v)) out.push({ line: t.line, spec: t.v, kind: 'path', why: 'a path in the ʻohana\'s real workspace' });
  }
  const seen = new Set();
  return out.filter((d) => { const k = d.line + '|' + d.spec; if (seen.has(k)) return false; seen.add(k); return true; });
}
