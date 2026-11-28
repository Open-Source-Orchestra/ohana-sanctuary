// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// scan — the secret-and-PII lookalike scanner for everything pit-kit writes into a served folder.
// Fails closed (law L2 / L3 spirit): a key, a token, an email nobody configured, a phone number, an absolute path from
// the author's machine, or an IP address in a public file is a finding. Findings are REDACTED: they say what and where,
// never the value itself, so a scan can be pasted into a chat or a log without leaking what it found.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const MAX_SCAN = 8 * 1024 * 1024;
const RESERVED_EMAIL_DOMAINS = /@(?:example\.(?:com|org|net|invalid)|[a-z0-9.-]*\.invalid|[a-z0-9.-]*\.test|localhost)$/i;
const HASH_CONTEXT = /(?:sha-?256|sha-?512|hash|digest|checksum|integrity|etag)["']?\s*[:=]?\s*["']?[^\n]{0,8}$/i;

// The email lookalike, found in ONE pass: for every "@", the run of address characters just before it and the domain just after it.
// (As a single pattern — [A-Za-z0-9._%+-]+@… — every start inside a long run of address characters re-reads the whole run to
// discover there is no "@" at its end: 100 kB of "a" took 9 seconds, 200 kB over half a minute. Same matches, same order.)
const LOCAL_CHAR = /[A-Za-z0-9._%+-]/;
const DOMAIN = /[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/y;
function* findEmails(line) {
  let floor = 0; // the end of the previous address: the next one cannot start before it
  for (let at = line.indexOf('@'); at >= 0; at = line.indexOf('@', at + 1)) {
    let start = at; while (start > floor && LOCAL_CHAR.test(line[start - 1])) start--;
    if (start === at) continue; // nothing before the "@"
    DOMAIN.lastIndex = at + 1;
    const d = DOMAIN.exec(line);
    if (!d) continue;
    const end = at + 1 + d[0].length;
    yield { index: start, text: line.slice(start, end) };
    floor = end; at = end - 1; // the loop's increment lands on the next "@" at or after the end
  }
}
function* execAll(re, line) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(line))) { yield { index: m.index, text: m[0] }; if (m.index === re.lastIndex) re.lastIndex++; }
}

export const RULES = [
  { id: 'private-key-block', kind: 'secret', re: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY(?: BLOCK)?-----/g },
  { id: 'aws-access-key', kind: 'secret', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { id: 'github-token', kind: 'secret', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g },
  { id: 'api-key-sk', kind: 'secret', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { id: 'slack-token', kind: 'secret', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { id: 'jwt', kind: 'secret', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g },
  { id: 'bearer-token', kind: 'secret', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/g },
  { id: 'telegram-bot-token', kind: 'secret', re: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g },
  { id: 'eth-private-key', kind: 'secret', re: /\b0x[0-9a-fA-F]{64}\b/g },
  { id: 'hex-secret-64', kind: 'secret', re: /(?<![0-9a-fA-Fx])[0-9a-fA-F]{64}(?![0-9a-fA-F])/g, skipIf: (line, idx) => HASH_CONTEXT.test(line.slice(Math.max(0, idx - 60), idx)) },
  { id: 'secret-assignment', kind: 'secret', re: /\b(?:pass(?:word|phrase)?|secret|api[_-]?key|private[_-]?key|mnemonic|seed[_ -]?phrase|access[_-]?token|auth[_-]?token)\b["']?\s*[:=]\s*["']?(?!<|\$\{|\{\{|your|example|changeme|xxx|\*\*\*|null|none|false|true|\[)[^\s"',;]{8,}/gi },
  { id: 'email', kind: 'pii', find: findEmails, skipIfMatch: (m, opts) => RESERVED_EMAIL_DOMAINS.test(m) || opts.allowEmails.has(m.toLowerCase()) },
  { id: 'phone-number', kind: 'pii', re: /(?<![\w.])(?:\+\d[\d\s().-]{8,16}\d|\(\d{3}\)\s*\d{3}-\d{4})(?![\w])/g },
  { id: 'absolute-local-path', kind: 'pii', re: /(?<![\w.])(?:\/(?:home|Users|root|workspace|shared|mnt|tmp|var\/folders)\/[^\s"'<>)]+|[A-Za-z]:\\(?:Users|Documents)\\[^\s"'<>)]+)/g },
  { id: 'ipv4-address', kind: 'pii', re: /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])/g, skipIfMatch: (m) => /^(?:127\.|0\.0\.0\.0|255\.255\.255\.255|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/.test(m) }
];

const redact = (kind, id, m) => {
  if (id === 'email') { const [u, d] = m.split('@'); return `${u.slice(0, 1)}***@${d}`; }
  if (id === 'absolute-local-path') return `${m.split('/').slice(0, 2).join('/')}/…`;
  return `${m.slice(0, 4)}…(${m.length} characters)`;
};

/**
 * scanText(text, { file, allowEmails:[…] }) → [{ rule, kind:'secret'|'pii', file, line, col, excerpt }]
 * `allowEmails` are addresses the owner configured on purpose (the takedown contact).
 */
export function scanText(text, { file = '', allowEmails = [] } = {}) {
  const opts = { allowEmails: new Set(allowEmails.map((e) => String(e).toLowerCase())) };
  const out = [];
  if (String(text).length > MAX_SCAN) return [{ rule: 'too-large-to-scan', kind: 'secret', file, line: 0, col: 0, excerpt: `${String(text).length} characters` }]; // fail closed: never "clean" because it was too big to look at
  const lines = String(text).split('\n');
  lines.forEach((line, i) => {
    for (const r of RULES) {
      for (const { index, text: hit } of r.find ? r.find(line) : execAll(r.re, line)) {
        if (r.skipIf && r.skipIf(line, index)) continue;
        if (r.skipIfMatch && r.skipIfMatch(hit, opts)) continue;
        out.push({ rule: r.id, kind: r.kind, file, line: i + 1, col: index + 1, excerpt: redact(r.kind, r.id, hit) });
      }
    }
  });
  return out;
}

/** scanFiles(root, rels, { allowEmails }) → findings across files; unreadable ⇒ a finding too (fail closed) */
export async function scanFiles(root, rels, opts = {}) {
  const out = [];
  for (const rel of rels) {
    let txt;
    try { txt = await readFile(join(root, rel), 'utf8'); } catch (e) { out.push({ rule: 'unreadable', kind: 'secret', file: rel, line: 0, col: 0, excerpt: e.code || 'error' }); continue; }
    out.push(...scanText(txt, { file: rel, ...opts }));
  }
  return out;
}
export const formatFindings = (fs) => fs.map((f) => `${f.file}:${f.line}:${f.col} ${f.kind}/${f.rule} ${f.excerpt}`).join('\n');
