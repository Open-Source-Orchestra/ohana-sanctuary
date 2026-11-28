// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// Secret scanner (spec §9): default-deny, fail-closed, and it NEVER returns, logs or throws the secret text —
// a finding is `{ rule, line }` (plus `path` when the caller supplied one). Every rule is specified in
// spec/vectors/README.md (regular expressions and algorithms) so an independent implementation can match it; the
// conformance corpus is spec/vectors/secrets.json. Heuristic by nature: it catches what it can name, it does not
// prove absence. Memory is bounded by the text itself: nothing is allocated per line (PAʻA CAP-3 / CAP-4).
import { isAscii } from 'node:buffer';
import { asBuffer } from './bytes.mjs';

/** The rules of spec §9 (normative: every implementation fires them on the corpus). */
export const RULE_IDS = Object.freeze([
  'pem-private-key', 'aws-access-key', 'github-token', 'slack-token', 'stripe-live-key', 'anthropic-key',
  'openai-key', 'google-api-key', 'jwt', 'telegram-bot-token', 'url-basic-auth', 'env-secret-assignment',
  'hex-private-key', 'mnemonic-12-24', 'kv-secret-field', 'recovery-key',
]);

/** Extra rules (spec §9: "implementations MAY add"). Not part of the conformance minimum. */
export const EXTRA_RULE_IDS = Object.freeze(['bearer-token']);

const MAX_PER_RULE = 1000;
const ENV_HEAD = 8192;       // only the first 8192 characters of a line are examined by the env rule (NAME=value starts the line)
const KV_VALUE_MAX = 4096;   // a kv value is read up to this many characters
const MNEMONIC_WINDOW = 2000;

/** Rules that are a single regular expression; flags must include `g`. */
export const SIMPLE_RULES = Object.freeze([
  ['pem-private-key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g],
  ['aws-access-key', /(?<![A-Za-z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|ABIA|ACCA)[0-9A-Z]{16}(?![A-Za-z0-9])/g],
  ['github-token', /(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})(?![A-Za-z0-9_])/g],
  ['slack-token', /(?<![A-Za-z0-9])(?:xox[abprs]-[A-Za-z0-9-]{10,}|xapp-\d-[A-Za-z0-9]+-\d+-[A-Za-z0-9]+)/g],
  ['stripe-live-key', /(?<![A-Za-z0-9_])[sr]k_live_[0-9A-Za-z]{16,}/g],
  ['anthropic-key', /(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{20,}/g],
  ['openai-key', /(?<![A-Za-z0-9_-])(?:sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}|sk-[A-Za-z0-9]{20,}T3BlbkFJ[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{48}(?![A-Za-z0-9]))/g],
  ['google-api-key', /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g],
  ['jwt', /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
  ['telegram-bot-token', /(?<![A-Za-z0-9])[0-9]{8,10}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/g],
  // the kit's own raw key text: `RK1-XXXX-…-CCCC` — 14 groups of 4 Crockford symbols; separators are dashes, blanks or line breaks (case and spacing are ignored when it is read back)
  ['recovery-key', /(?<![A-Za-z0-9])RK1[-\s]{1,3}(?:[0-9A-Za-z]{4}[-\s]{1,3}){13}[0-9A-Za-z]{4}(?![A-Za-z0-9])/gi],
]);

const BEARER_RE = /(?<![A-Za-z0-9])(?:Proxy-)?Authorization[ \t]*[:=][ \t]*["']?(?:Bearer|Basic|Token)[ \t]+[A-Za-z0-9._~+\/=-]{20,}/gi;
const URL_AUTH_RE = /(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]{1,15}:\/\/[^\s/:@]{0,128}:([^\s/@]{1,256})@[^\s/]{1,256}/g;
const URL_PASSWORD_PLACEHOLDER = /^(?:password|passwd|pass|pwd|secret|changeme|change-me|example|your[-_]?password|\*+|x{3,}|\.{3,}|<[^>]*>|\$\{[^}]*\}|\{[^}]*\}|%[sd]|\[[^\]]*\])$/i;

// env-secret-assignment: `NAME=value` at the start of a line. NAME qualifies by substring (the spec's list, widened) or by whole word.
const ENV_LINE_RE = /^[ \t]*(?:export[ \t]+|set[ \t]+)?([A-Za-z_][A-Za-z0-9_.-]{0,127})[ \t]*=(?!=)[ \t]*(.*)$/;
const ENV_NAME_RE = /(SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|PRIVATE|API_?KEY|(?:ENCRYPTION|SIGNING|SESSION|MASTER|ACCESS)_?KEY)/i;
const ENV_NAME_STRONG_RE = /(SECRET|PASSWORD|PASSWD|PASSPHRASE|PRIVATE|API_?KEY|(?:ENCRYPTION|SIGNING|SESSION|MASTER|ACCESS)_?KEY)/i;
const ENV_NAME_WORDS = new Set(['PASS', 'PWD', 'AUTH', 'CREDENTIAL', 'CREDENTIALS']);
const ENV_BENIGN_LAST = new Set(['LIMIT', 'COUNT', 'BUDGET', 'MAX', 'MIN', 'SIZE', 'TTL', 'LENGTH', 'USAGE', 'TYPE', 'URL', 'URI', 'PATH', 'FILE', 'ENDPOINT', 'NAME', 'TIMEOUT', 'EXPIRES', 'EXPIRY', 'FORMAT', 'MODE', 'ENABLED', 'DISABLED', 'METHOD', 'PROVIDER', 'SCHEME', 'REALM', 'HEADER', 'REQUIRED']);
const ENV_PLACEHOLDER_WORDS = new Set(['true', 'false', 'null', 'none', 'nil', 'undefined', 'yes', 'no', 'on', 'off', 'changeme', 'change-me', 'change_me', 'example', 'redacted', 'placeholder', 'todo', 'tbd']);

// kv-secret-field: `key: value` anywhere (YAML, JSON, minified JSON), found from the key words.
const KV_KEYWORD_G = /password|passwd|passphrase|secret|api[_-]?key|private[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|(?:encryption|signing|session|master)[_-]?key/gi;

// hex-private-key: 64 hex characters (with or without 0x) are a key ONLY by their label. A bare 64-hex is a SHA-256 far more often than a key
// (the Reserve's own session_ref / text_sha256 / prev / root are): alone, or after a hash-like word, it never fires.
const HEX64_RE = /(?<![0-9A-Za-z])(?:0x)?[0-9a-fA-F]{64}(?![0-9A-Za-z])/g;
const HEX_BENIGN_TOKEN = /^(?:tx|txid|txhash|hash|blockhash|block|digest|commit|pub|pubkey|public|publickey|address|addr|ref|id|prev|root|sha\d*)$/;
const HEX_SECRET_SUBSTR = /(?:priv|secret|seed|mnemonic|key|passphrase)/;

const MNEMONIC_LABEL_RE = /(?<![A-Za-z0-9])(?:seed(?:[ \t]+phrase)?|mnemonic|recovery[ \t]+phrase)(?![A-Za-z0-9])/gi;
const MNEMONIC_MIN_WORDS = 12;

// ───────────────────────── decoding: the READINGS of a file (spec §9) ─────────────────────────
//
// A scanner that picks ONE reading of the bytes can be told which one to pick: two bytes (FF FE) in front of ASCII text made the old reader decode the whole file as UTF-16 and see
// nothing. So the scan is the UNION of the findings of every reading that could plausibly be meant — the same rule in every implementation (spec/vectors/README.md §2):
//   0. a leading byte-order mark (EF BB BF · FF FE · FE FF) is not text: the bytes after it are what is read;
//   1. the BYTE reading — UTF-8 when the bytes are valid UTF-8 (so `à` is one character, not C3 A0, whose A0 is whitespace to a Latin-1 reader), else Latin-1 (one byte, one character);
//   2. the LATIN-1 reading too, when reading 1 was UTF-8 and the bytes are not all ASCII (a character count that differs between the two readings can hide a value);
//   3. when the bytes hold a NUL: the UTF-16LE and the UTF-16BE reading (an ASCII character is a NUL next to a byte in UTF-16, so a file without any NUL cannot hide an ASCII secret in UTF-16).
// A string is its own and only reading (a leading U+FEFF is dropped). One reading is alive at a time, so memory stays near one copy of the file besides the bytes.

const UTF8_FATAL = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** The bytes after a leading byte-order mark (EF BB BF, FF FE or FE FF); the input itself when there is none. */
function afterBom(b) {
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.subarray(3);
  if (b.length >= 2 && ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff))) return b.subarray(2);
  return b;
}

/** UTF-16 text of a byte run (an odd trailing byte is dropped; an unpaired surrogate stays what it is — no rule can tell it from U+FFFD). */
function utf16Text(b, bigEndian) {
  const even = b.subarray(0, b.length & ~1);
  if (!bigEndian) return even.toString('utf16le');
  const swapped = Buffer.from(even);
  swapped.swap16();
  return swapped.toString('utf16le');
}

/** Every text the input is scanned as, one at a time (a generator: the previous reading can be collected before the next is made). */
export function* readingsForScan(input) {
  if (typeof input === 'string') {
    yield input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
    return;
  }
  const body = afterBom(asBuffer(input, 'scan input'));
  let text;
  let utf8 = true;
  try {
    text = UTF8_FATAL.decode(body);
  } catch {
    utf8 = false;
    text = body.toString('latin1');
  }
  yield text;
  text = null;
  if (utf8 && !isAscii(body)) yield body.toString('latin1');
  if (body.includes(0)) {
    yield utf16Text(body, false);
    yield utf16Text(body, true);
  }
}

// ───────────────────────── lines (no per-line arrays; indexOf runs at memchr speed) ─────────────────────────

/**
 * Walks the line breaks of a text: CRLF, LF or a lone CR. `peek()` returns the position of the next break at or after `pos` (or -1) and sets
 * `len`; `advance()` moves past it. The positions of the next LF and CR are cached, so the whole walk is linear however few (or many) there are.
 */
class LineBreaks {
  constructor(text, from = 0) {
    this.text = text;
    this.pos = from;
    this.lf = text.indexOf('\n', from);
    this.cr = text.indexOf('\r', from);
    this.at = -1;
    this.len = 0;
  }

  peek() {
    if (this.lf !== -1 && this.lf < this.pos) this.lf = this.text.indexOf('\n', this.pos);
    if (this.cr !== -1 && this.cr < this.pos) this.cr = this.text.indexOf('\r', this.pos);
    const { lf, cr } = this;
    if (lf === -1 && cr === -1) { this.at = -1; return -1; }
    if (cr === -1 || (lf !== -1 && lf < cr)) { this.at = lf; this.len = 1; } else { this.at = cr; this.len = this.text.charCodeAt(cr + 1) === 10 ? 2 : 1; }
    return this.at;
  }

  advance() {
    this.pos = this.at + this.len;
  }
}

/** 1-based line of a character index. Lines end at CRLF, LF or a lone CR. Advances a cursor, so ascending queries cost one pass in total. */
class LineCounter {
  constructor(text) {
    this.text = text;
    this.reset();
  }

  reset() {
    this.line = 1;
    this.breaks = new LineBreaks(this.text, 0);
  }

  lineAt(idx) {
    if (idx < this.breaks.pos) this.reset();
    for (;;) {
      const at = this.breaks.peek();
      if (at === -1 || at >= idx) break;
      this.line++;
      this.breaks.advance();
    }
    return this.line;
  }
}

const isNameChar = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 46 || c === 45;
const isBlank = (c) => c === 32 || c === 9;
const isWs = (c) => c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12;

// ───────────────────────── shared helpers ─────────────────────────

function envNameQualifies(name) {
  if (ENV_NAME_RE.test(name)) return true;
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase().split(/[_.-]+/).some((w) => ENV_NAME_WORDS.has(w));
}

function envNameIsBenign(name) {
  const last = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase().split(/[_.-]+/).filter(Boolean).pop();
  return ENV_BENIGN_LAST.has(last);
}

function envValueIsPlaceholder(rawValue, name) {
  const v = rawValue.trim();
  let inner;
  if (/^["'`]/.test(v)) {
    const q = v[0];
    const end = v.indexOf(q, 1);
    inner = end > 0 ? v.slice(1, end) : v.slice(1);
  } else {
    inner = v.split(/[\s#]/)[0];
  }
  inner = inner.replace(/[;,]+$/, '');
  if (inner === '') return true;
  if (/^\$\{?[A-Za-z_]\w*\}?$/.test(inner) || inner.includes('${') || inner.startsWith('$(') || inner.includes('`')) return true;
  if (/^<[^>]*>$/.test(inner) || /^\{\{.*\}\}$/.test(inner) || /^%[^%]*%$/.test(inner)) return true;
  if (/^[xX*•.\-_#]+$/.test(inner)) return true;
  if (ENV_PLACEHOLDER_WORDS.has(inner.toLowerCase())) return true;
  if (/^your[-_ ]/i.test(inner)) return true;
  if (/^(?:\.{0,2}\/|~\/|file:\/\/|[A-Za-z]:[\\/])/.test(inner)) return true;
  if (/^(?:op|vault|env|secretsmanager|ssm|kms|file|ref):/i.test(inner)) return true;
  if (/^\d{1,10}$/.test(inner) && ENV_NAME_RE.test(name) && !ENV_NAME_STRONG_RE.test(name)) return true;
  return false;
}

function kvValueLooksSecret(value) {
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) return false; // random-looking: mixes letters and digits
  if (/^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(value)) return false;        // an ENV_VAR_NAME, not a value
  if (/^[a-z][a-z0-9+.-]*:\/\/[^@]*$/i.test(value)) return false;      // a plain URL
  if (/^\$|^<|^\{\{|^%/.test(value)) return false;                    // reference / placeholder
  return true;
}

/** The label before a token: up to 48 characters of the same line, trailing delimiters stripped, the longest suffix of [A-Za-z0-9_ .-]; split into lowercase words. */
function labelWords(text, idx) {
  const win = text.slice(Math.max(0, idx - 48), idx);
  const nl = Math.max(win.lastIndexOf('\n'), win.lastIndexOf('\r'));
  const sameLine = nl >= 0 ? win.slice(nl + 1) : win;
  const stripped = sameLine.replace(/[\s:="'`(\[{,>]+$/, '');
  const m = /[A-Za-z0-9_ .\-]+$/.exec(stripped);
  const label = m ? m[0] : '';
  return label.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

// ───────────────────────── rules ─────────────────────────

function scanEnv(text, add) {
  const breaks = new LineBreaks(text, 0);
  let start = 0;
  for (;;) {
    const at = breaks.peek();
    const end = at === -1 ? text.length : at;
    // quick reject: the first non-blank character must start a NAME
    let i = start;
    while (i < end && isBlank(text.charCodeAt(i))) i++;
    if (i < end) {
      const c = text.charCodeAt(i);
      if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95) {
        const lim = Math.min(end, start + ENV_HEAD);
        const head = text.slice(start, lim);
        if (head.includes('=')) {
          const e = ENV_LINE_RE.exec(head);
          if (e && envNameQualifies(e[1]) && !envNameIsBenign(e[1]) && !envValueIsPlaceholder(e[2], e[1])) {
            if (!add('env-secret-assignment', start)) return;
          }
        }
      }
    }
    if (at === -1) break;
    breaks.advance();
    start = breaks.pos;
  }
}

/** `NAME: value` fields found from their key words: any length of line, every occurrence (minified JSON included). */
function scanKv(text, add) {
  KV_KEYWORD_G.lastIndex = 0;
  const n = text.length;
  for (let m; (m = KV_KEYWORD_G.exec(text)) !== null;) {
    const i = m.index;
    const j = i + m[0].length;
    // NAME: the run of [A-Za-z0-9_.-] around the keyword, at most 40 characters on each side
    let a = i;
    while (a > 0 && i - a < 40 && isNameChar(text.charCodeAt(a - 1))) a--;
    if (a > 0 && isNameChar(text.charCodeAt(a - 1))) continue; // the word is longer than 40 characters to the left
    let b = j;
    while (b < n && b - j < 40 && isNameChar(text.charCodeAt(b))) b++;
    if (b < n && isNameChar(text.charCodeAt(b))) continue;      // …or to the right
    // the NAME must follow the start of the text or one of: blank, line break, `{` `,` `[` — after an optional quote
    let p = a - 1;
    if (p >= 0 && (text[p] === '"' || text[p] === "'")) p--;
    if (p >= 0) {
      const ch = text.charCodeAt(p);
      if (!(isWs(ch) || ch === 123 || ch === 44 || ch === 91)) continue;
    }
    // optional quote, optional blanks, `:` (NOT `=`: that is the env rule), optional blanks, optional quote
    let q = b;
    if (q < n && (text[q] === '"' || text[q] === "'")) q++;
    while (q < n && isBlank(text.charCodeAt(q))) q++;
    if (q >= n || text[q] !== ':') continue;
    q++;
    while (q < n && isBlank(text.charCodeAt(q))) q++;
    if (q < n && (text[q] === '"' || text[q] === "'")) q++;
    // VALUE: up to the first whitespace, quote, comma or semicolon
    let r = q;
    while (r < n && r - q < KV_VALUE_MAX) {
      const ch = text.charCodeAt(r);
      if (isWs(ch) || ch === 34 || ch === 39 || ch === 44 || ch === 59) break;
      r++;
    }
    if (r - q < 8) continue;
    const name = text.slice(a, b);
    const value = text.slice(q, r);
    if (envNameIsBenign(name.replace(/[-.]/g, '_'))) continue;
    if (envValueIsPlaceholder(value, name) || !kvValueLooksSecret(value)) continue;
    if (!add('kv-secret-field', i)) return;
  }
}

function scanHex(text, add) {
  HEX64_RE.lastIndex = 0;
  for (let m; (m = HEX64_RE.exec(text)) !== null;) {
    const words = labelWords(text, m.index);
    if (words.some((t) => HEX_BENIGN_TOKEN.test(t))) continue;
    if (words.some((t) => HEX_SECRET_SUBSTR.test(t)) && !add('hex-private-key', m.index)) return;
  }
}

// mnemonic: separators are blanks, line breaks, list numbering and punctuation common in lists and JSON arrays:  space tab , ; : " ' ` [ ] ( ) { } < > = - . | and digits
const MN_SEP = new Uint8Array(128);
for (const ch of ' \t,;:"\'`[](){}<>=-.|0123456789') MN_SEP[ch.charCodeAt(0)] = 1;
const isMnSep = (c) => c < 128 && MN_SEP[c] === 1;
const isLetterCode = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);

/** Is text[k, t) a recovery-phrase word: 3 to 8 lowercase ASCII letters? */
function isMnWord(text, k, t) {
  if (t - k < 3 || t - k > 8) return false;
  for (let i = k; i < t; i++) {
    const c = text.charCodeAt(i);
    if (c < 97 || c > 122) return false;
  }
  return true;
}

/**
 * Words of a recovery phrase after a label: a run of 3–8 letter lowercase tokens. The label's own line may continue with prose (the run ends at
 * the first token that is not a word); later lines join the run only when the WHOLE line consists of such words (blank lines are skipped), so a
 * prose line after the phrase ends the run without adding to it. At most 2000 characters are read. Returns { count, end }.
 */
function mnemonicRun(text, from) {
  const limit = Math.min(text.length, from + MNEMONIC_WINDOW);
  let count = 0;
  let end = from;
  const lineEnd = (p) => { let k = p; while (k < limit) { const c = text.charCodeAt(k); if (c === 10 || c === 13) break; k++; } return k; };
  // the words of text[p, e) when the whole span is separators and valid words, else null
  const pureLine = (p, e) => {
    let words = 0;
    let k = p;
    while (k < e) {
      const c = text.charCodeAt(k);
      if (isMnSep(c)) { k++; continue; }
      if (!isLetterCode(c)) return null;
      let t = k + 1;
      while (t < e && isLetterCode(text.charCodeAt(t))) t++;
      if (!isMnWord(text, k, t)) return null;
      words++;
      k = t;
    }
    return words;
  };
  // the label's own line: count words until the first token that is not one. The end of the line is found on the way, never ahead of it: a label
  // that is followed by something that is not a word (`seed!seed!seed!…`) costs a step, not the whole window (16 MiB of that took 13 s when the line end was looked up first)
  let pos = from;
  let e;
  for (;;) {
    if (pos >= limit) { e = limit; break; }
    const c = text.charCodeAt(pos);
    if (c === 10 || c === 13) { e = pos; break; }
    if (isMnSep(c)) { pos++; continue; }
    if (!isLetterCode(c)) return { count, end };
    let t = pos + 1;
    while (t < limit && isLetterCode(text.charCodeAt(t))) t++;
    if (!isMnWord(text, pos, t)) return { count, end };
    count++;
    pos = t;
    end = t;
  }
  // following lines: blank lines are skipped, a pure word line joins the run, anything else ends it
  for (;;) {
    let p = e;
    if (p >= limit) break;
    p += text.charCodeAt(p) === 13 && text.charCodeAt(p + 1) === 10 ? 2 : 1;
    if (p >= limit) break;
    e = lineEnd(p);
    const w = pureLine(p, e);
    if (w === null) break;
    if (w > 0) { count += w; end = e; }
    if (e >= limit) break;
  }
  return { count, end };
}

function scanMnemonic(text, add) {
  MNEMONIC_LABEL_RE.lastIndex = 0;
  for (let m; (m = MNEMONIC_LABEL_RE.exec(text)) !== null;) {
    const from = m.index + m[0].length;
    const run = mnemonicRun(text, from);
    if (run.count >= MNEMONIC_MIN_WORDS && !add('mnemonic-12-24', m.index)) return;
    // resume after the words this run consumed: a label inside them would only see a shorter tail of the same run (CAP-16: linear time)
    if (run.count > 0 && run.end > MNEMONIC_LABEL_RE.lastIndex) MNEMONIC_LABEL_RE.lastIndex = run.end;
  }
}

/** One reading of one file: every rule, recorded into `found` (`${rule}:${line}` → finding; the same rule on the same line counts once, whichever reading saw it). */
function scanTextInto(text, found) {
  const lc = new LineCounter(text);
  const counts = new Map();
  /** records a finding; returns false once a rule has produced MAX_PER_RULE of them (the rule can stop scanning) */
  const add = (rule, idx) => {
    const n = (counts.get(rule) ?? 0) + 1;
    counts.set(rule, n);
    if (n > MAX_PER_RULE) return false;
    const line = lc.lineAt(idx);
    const k = `${rule}:${line}`;
    if (!found.has(k)) found.set(k, { rule, line });
    return true;
  };

  for (const [rule, re] of SIMPLE_RULES) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(text)) !== null;) {
      if (!add(rule, m.index)) break;
      if (m[0].length === 0) re.lastIndex++;
    }
  }

  URL_AUTH_RE.lastIndex = 0;
  for (let m; (m = URL_AUTH_RE.exec(text)) !== null;) {
    if (!URL_PASSWORD_PLACEHOLDER.test(m[1]) && !add('url-basic-auth', m.index)) break;
  }

  scanEnv(text, add);
  scanKv(text, add);

  BEARER_RE.lastIndex = 0;
  for (let m; (m = BEARER_RE.exec(text)) !== null;) if (!add('bearer-token', m.index)) break;

  scanHex(text, add);
  scanMnemonic(text, add);
}

/**
 * Scan text or bytes for secrets: the union of the findings of every reading of the input (`readingsForScan`; spec §9).
 * At most MAX_PER_RULE findings of one rule are taken from one reading.
 * @returns {{rule:string,line:number,path?:string}[]} sorted by line then rule; NEVER contains the matched text.
 */
export function scanForSecrets(input, { path } = {}) {
  const found = new Map();
  for (const text of readingsForScan(input)) scanTextInto(text, found);
  const out = [...found.values()].map((f) => (path === undefined ? f : { rule: f.rule, line: f.line, path }));
  return out.sort((a, b) => a.line - b.line || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));
}
