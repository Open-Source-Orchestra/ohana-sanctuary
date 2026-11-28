// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · the RECOVERY KEY: a raw 32-byte key a person can write on paper. It is an ordinary `raw` wrap of the
// capsule (kid "recovery-1"); this file only turns the 32 bytes into text a human can copy without a mistake, and back.
//
//   RK1-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-CCCC
//        └──────────── 52 Crockford base32 symbols = the 32 bytes (+ 4 zero padding bits) ──────────┘ └ check ┘
//
// The check group (4 symbols = 20 bits) is a polynomial checksum modulo the prime 1048573 over the 52 data symbols:
//     c = Σ (v_i + 1)·37^(51-i)  (mod 1048573),   written as 4 base32 symbols.
// Because the modulus is prime and the base is neither 0 nor 1, it CERTAINLY detects every single wrong symbol and every
// swap of two neighbouring (different) symbols — not just "probably" — and any other typo with probability ≈ 1 − 2^-20.
// Crockford's alphabet has no I, L, O, U: o→0, i/l→1 when reading; the letter U is refused. Case, spaces, dashes and line
// breaks are ignored when reading. The key is the CALLER'S secret: messages here never echo what was typed.
//
// Honest limit: this is the paper copy of a key. Whoever holds the text can open the capsule; whoever loses every key
// loses the capsule — nothing here can recover it.
import { CapsuleError } from './errors.mjs';
import { systemRng } from './crypto.mjs';

export const RECOVERY_PREFIX = 'RK1';
export const RECOVERY_KID = 'recovery-1';
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const DATA_SYMBOLS = 52; // ceil(256 / 5)
const CHECK_SYMBOLS = 4;
const MOD = 1048573; // the largest prime below 2^20
const BASE = 37;
const VALUE = new Int8Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i++) VALUE[ALPHABET.charCodeAt(i)] = i;

const bad = (msg) => new CapsuleError('bad-key', msg);
const HELP = ' Please check it against what you saved.';

function encode32(key) {
  let bits = 0;
  let acc = 0;
  const out = [];
  for (let i = 0; i < key.length; i++) {
    acc = (acc << 8) | key[i];
    bits += 8;
    while (bits >= 5) { out.push((acc >> (bits - 5)) & 31); bits -= 5; }
    acc &= (1 << bits) - 1;
  }
  if (bits > 0) out.push((acc << (5 - bits)) & 31); // 256 bits → 51 full symbols + 1 bit, padded with 4 zero bits
  return out;
}

function checkOf(values) {
  let c = 0;
  for (const v of values) c = (c * BASE + v + 1) % MOD;
  return [(c >> 15) & 31, (c >> 10) & 31, (c >> 5) & 31, c & 31];
}

const symbols = (values) => values.map((v) => ALPHABET[v]).join('');

/** 32 key bytes → `RK1-XXXX-…-CCCC` (14 groups of 4 after the prefix; the last group is the check). */
export function formatRecoveryKey(key32) {
  if (!(key32 instanceof Uint8Array) || key32.length !== 32) throw bad('A recovery key is made from exactly 32 bytes.');
  const data = encode32(key32);
  const all = symbols([...data, ...checkOf(data)]);
  const groups = [];
  for (let i = 0; i < all.length; i += 4) groups.push(all.slice(i, i + 4));
  return `${RECOVERY_PREFIX}-${groups.join('-')}`;
}

/**
 * Text → the 32 key bytes. Case-insensitive; ignores spaces, dashes and line breaks; O→0, I/L→1; refuses U.
 * A wrong length, an unknown character or a failed check is a CapsuleError('bad-key') with a kind message that never
 * contains what was typed.
 */
export function parseRecoveryKey(text) {
  if (typeof text !== 'string') throw bad(`A recovery key is a line of text that starts with ${RECOVERY_PREFIX}-. Please paste it exactly as it was shown.`);
  if (text.length > 4096) throw bad(`That is far too long to be a recovery key (it starts with ${RECOVERY_PREFIX}- and has 14 groups of 4 characters).`);
  let s = text.replace(/[\s\-­‐-―−​-‍⁠﻿]/g, '');
  for (let i = 0; i < s.length; i++) { // only plain ASCII letters/digits: an accented or look-alike letter is a typo, never silently mapped
    if (s.charCodeAt(i) > 127) throw bad(`That recovery key contains a character a recovery key never has (only plain letters and digits are used).${HELP}`);
  }
  s = s.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1');
  for (let i = 0; i < s.length; i++) {
    if (VALUE[s.charCodeAt(i)] < 0) throw bad(`That recovery key contains a character a recovery key never has (the letter U and all punctuation are not used).${HELP}`);
  }
  const want = DATA_SYMBOLS + CHECK_SYMBOLS;
  if (s.length === want + RECOVERY_PREFIX.length) {
    if (!s.startsWith(RECOVERY_PREFIX)) throw bad(`A recovery key starts with ${RECOVERY_PREFIX}-.${HELP}`);
    s = s.slice(RECOVERY_PREFIX.length);
  } else if (s.length !== want) {
    throw bad(`That is not the right length for a recovery key: after “${RECOVERY_PREFIX}-” there are 14 groups of 4 characters.${HELP}`);
  }
  const values = Array.from(s, (ch) => VALUE[ch.charCodeAt(0)]);
  const data = values.slice(0, DATA_SYMBOLS);
  const check = checkOf(data);
  let same = true;
  for (let i = 0; i < CHECK_SYMBOLS; i++) if (values[DATA_SYMBOLS + i] !== check[i]) same = false;
  if (!same) throw bad(`That recovery key does not pass its built-in check: a character is probably wrong, or two neighbouring characters are swapped.${HELP}`);
  // back to bytes (big-endian); the 4 padding bits of the last symbol must be zero
  const key = new Uint8Array(32);
  let acc = 0;
  let bits = 0;
  let o = 0;
  for (const v of data) {
    acc = (acc << 5) | v;
    bits += 5;
    while (bits >= 8 && o < 32) { key[o++] = (acc >> (bits - 8)) & 255; bits -= 8; }
    acc &= (1 << bits) - 1;
  }
  if (o !== 32 || acc !== 0) { key.fill(0); throw bad(`That recovery key does not pass its built-in check.${HELP}`); }
  return key;
}

/** A fresh recovery key: `key` (use it as a `raw` recipient with `kid`), and `text` (what to show once and ask to save). */
export function newRecoveryKey() {
  const key = systemRng(32);
  return { key, kid: RECOVERY_KID, text: formatRecoveryKey(key) };
}
