// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The operator (the Hedera account that pays for a topic and its messages) comes from the owner, by FILE or by FD — never argv, never an environment
// variable this code names, never a log line (law L2, the 28 Oct key-leak scar). The file must be a regular file (no symlink) at mode 0600 or stricter.
//
// File format, two lines (a `#` comment line is ignored; a JSON object with the same field names, lower-case, is accepted too):
//     ACCOUNT_ID=0.0.1234
//     PRIVATE_KEY=<hex: 64 raw bytes for ECDSA/Ed25519, or a DER string starting with 30…; a 0x prefix is tolerated>
//     KEY_TYPE=ecdsa            (optional: ecdsa | ed25519 | der; default ecdsa — the ʻohana's testnet accounts are ECDSA; DER is auto-detected from the 30… prefix)
//     EVM_ADDRESS=0x…(40 hex)   (optional: the address the ECDSA key derives to; when given, the key MUST derive to it — checked before any write; EVM_ALIAS= is the same field)
//     NETWORK=mainnet           (optional: testnet | previewnet | mainnet — the network this key is FOR; a write on another network is refused)
// The steward's mainnet file, as written in the vault on 5 Dec 2026: `ACCOUNT_ID=` (empty until the account is auto-created) · PRIVATE_KEY=0x<64 hex> · KEY_TYPE=ecdsa ·
// EVM_ALIAS=0x… · NETWORK=mainnet — parsed as accountId null, resolved from the mirror at write time.
// ACCOUNT_ID may be LEFT OUT for an ECDSA key (raw or DER): a mainnet account auto-created by sending HBAR to the key's EVM address gets its number only when the
// HBAR arrives, so the write half resolves the number from the public mirror by the address the key derives to (src/mainnet.mjs, lookupAccount). An Ed25519 key has
// no EVM address and always needs ACCOUNT_ID (https://docs.hedera.com/learn/core-concepts/accounts/auto-account-creation).
// What is returned never leaves this process: { accountId, privateKey, keyType, scrub } — `scrub(text)` blanks every form of the key out of any string before it is shown or logged.
// The key's own format (DER vs raw hex, ECDSA vs Ed25519) follows the SDK's PrivateKey.fromStringDer / fromStringECDSA / fromStringED25519:
//   https://docs.hedera.com/hedera/sdks-and-apis/sdks/keys/generate-a-new-key-pair (the docs' llms-full.txt, "PrivateKey.fromString…").
import { fstatSync, lstatSync, openSync, readFileSync, closeSync, constants } from 'node:fs';
import { AnchorError } from './envelope.mjs';

export const ACCOUNT_RE = /^\d+\.\d+\.\d+$/;
export const EVM_RE = /^0x[0-9a-fA-F]{40}$/;
const FILE_NETWORKS = Object.freeze(['testnet', 'previewnet', 'mainnet']); // the same three as readback.mjs NETWORKS
export const KEY_TYPES = Object.freeze(['ecdsa', 'ed25519', 'der']);
const HEX_RE = /^[0-9a-fA-F]+$/;

/** The flags a CLI must refuse: a secret in argv is visible to every process on the host. */
export const FORBIDDEN_ARGV = /^--?(?:operator-key|private-key|key|secret|passphrase|password|token|api-key|mnemonic|seed)(?:=|$)/i;
export function assertArgvHygiene(argv) {
  for (const a of argv) if (FORBIDDEN_ARGV.test(a)) throw new AnchorError('key_in_argv', `refusing: a key never travels in argv (${a.split('=')[0]}); use --operator-file <0600 file> or --operator-fd <n>`);
}

function parseText(text) {
  const t = text.replace(/^﻿/, '').trim();
  let fields = {};
  if (t.startsWith('{')) {
    let j;
    try { j = JSON.parse(t); } catch { throw new AnchorError('bad_operator_file', 'operator file is not valid JSON'); }
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new AnchorError('bad_operator_file', 'operator file JSON must be an object');
    fields = { ACCOUNT_ID: j.account_id, PRIVATE_KEY: j.private_key, KEY_TYPE: j.key_type, EVM_ADDRESS: j.evm_address, EVM_ALIAS: j.evm_alias, NETWORK: j.network };
  } else {
    for (const raw of t.split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq < 1) throw new AnchorError('bad_operator_file', 'operator file lines are KEY=value');
      const k = line.slice(0, eq).trim().toUpperCase();
      if (!['ACCOUNT_ID', 'PRIVATE_KEY', 'KEY_TYPE', 'EVM_ADDRESS', 'EVM_ALIAS', 'NETWORK'].includes(k)) throw new AnchorError('bad_operator_file', `unknown operator field ${k}`);
      if (k in fields) throw new AnchorError('bad_operator_file', `duplicate operator field ${k}`);
      fields[k] = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
  const accountId = fields.ACCOUNT_ID === undefined || fields.ACCOUNT_ID === null || fields.ACCOUNT_ID === '' ? null : fields.ACCOUNT_ID;
  if (accountId !== null && (typeof accountId !== 'string' || !ACCOUNT_RE.test(accountId))) throw new AnchorError('bad_operator_file', 'ACCOUNT_ID must look like 0.0.1234');
  const blank = (v) => v === undefined || v === null || v === '';
  const evmA = blank(fields.EVM_ADDRESS) ? null : String(fields.EVM_ADDRESS);
  const evmB = blank(fields.EVM_ALIAS) ? null : String(fields.EVM_ALIAS);
  for (const v of [evmA, evmB]) if (v !== null && !EVM_RE.test(v)) throw new AnchorError('bad_operator_file', 'EVM_ADDRESS / EVM_ALIAS must be 0x followed by 40 hex characters');
  if (evmA !== null && evmB !== null && evmA.toLowerCase() !== evmB.toLowerCase()) throw new AnchorError('bad_operator_file', 'EVM_ADDRESS and EVM_ALIAS disagree');
  const evmAddress = evmA ?? evmB;
  const network = blank(fields.NETWORK) ? null : String(fields.NETWORK).toLowerCase();
  if (network !== null && !FILE_NETWORKS.includes(network)) throw new AnchorError('bad_operator_file', `NETWORK must be one of ${FILE_NETWORKS.join(' | ')}`);
  let privateKey = fields.PRIVATE_KEY;
  if (typeof privateKey !== 'string' || !privateKey) throw new AnchorError('bad_operator_file', 'PRIVATE_KEY is missing');
  if (privateKey.startsWith('0x') || privateKey.startsWith('0X')) privateKey = privateKey.slice(2);
  if (!HEX_RE.test(privateKey) || privateKey.length % 2 !== 0) throw new AnchorError('bad_operator_file', 'PRIVATE_KEY must be hex (raw 32 bytes or DER)');
  let keyType = fields.KEY_TYPE === undefined || fields.KEY_TYPE === null || fields.KEY_TYPE === '' ? null : String(fields.KEY_TYPE).toLowerCase();
  if (keyType !== null && !KEY_TYPES.includes(keyType)) throw new AnchorError('bad_operator_file', `KEY_TYPE must be one of ${KEY_TYPES.join(' | ')}`);
  const looksDer = privateKey.length > 64 && privateKey.startsWith('30');
  if (keyType === null) keyType = looksDer ? 'der' : 'ecdsa';
  if (keyType !== 'der' && privateKey.length !== 64) throw new AnchorError('bad_operator_file', `a raw ${keyType} key is 32 bytes (64 hex characters); a DER key says KEY_TYPE=der or starts with 30`);
  if (keyType === 'der' && !looksDer) throw new AnchorError('bad_operator_file', 'a DER key starts with 30 and is longer than 64 hex characters');
  if (accountId === null && keyType === 'ed25519') throw new AnchorError('bad_operator_file', 'ACCOUNT_ID is required for an Ed25519 key (only an ECDSA key has an EVM address to resolve the account by)');
  return { accountId, privateKey: privateKey.toLowerCase(), keyType, evmAddress: evmAddress === null ? null : evmAddress.toLowerCase(), network };
}

function assertPrivateMode(st, what) {
  if (!st.isFile()) throw new AnchorError('key_perms', `refusing ${what}: not a regular file`);
  if ((st.mode & 0o077) !== 0) throw new AnchorError('key_perms', `refusing ${what}: mode ${(st.mode & 0o777).toString(8)} is readable by others; chmod 600 it`);
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) throw new AnchorError('key_perms', `refusing ${what}: owned by another user`);
}

/** A scrubber for everything that may be printed: every encoding of the key becomes [key]. */
export function makeScrubber(secrets) {
  const forms = new Set();
  for (const s of secrets) {
    if (typeof s !== 'string' || s.length < 16) continue;
    forms.add(s); forms.add(s.toUpperCase()); forms.add(`0x${s}`);
    try { const b = Buffer.from(s, 'hex'); forms.add(b.toString('base64')); forms.add(b.toString('base64url')); if (b.length > 32) { forms.add(b.subarray(-32).toString('hex')); } } catch { /* not hex */ }
  }
  const list = [...forms].filter((f) => f.length >= 16).sort((a, b) => b.length - a.length);
  return (text) => { let out = String(text); for (const f of list) out = out.split(f).join('[key]'); return out; };
}

/**
 * Read the operator from a 0600 file (`file`) or an inherited file descriptor (`fd`, e.g. 0 for stdin or 3 for `3<file`). Exactly one of the two.
 * Refuses: both or neither · a symlink · a non-regular file · mode with any group/other bit · another user's file · a malformed body.
 */
export function readOperator({ file, fd } = {}) {
  const hasFile = file !== undefined && file !== null;
  const hasFd = fd !== undefined && fd !== null;
  if (hasFile === hasFd) throw new AnchorError('bad_operator_source', 'give exactly one of --operator-file <path> or --operator-fd <n>');
  let text;
  if (hasFile) {
    if (typeof file !== 'string' || !file.startsWith('/')) throw new AnchorError('bad_operator_source', 'operator file must be an absolute path');
    let st;
    try { st = lstatSync(file); } catch { throw new AnchorError('bad_operator_source', 'operator file not found'); }
    if (st.isSymbolicLink()) throw new AnchorError('key_perms', 'refusing operator file: a symlink (open the real file)');
    assertPrivateMode(st, 'operator file');
    const h = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try { assertPrivateMode(fstatSync(h), 'operator file'); text = readFileSync(h, 'utf8'); } finally { closeSync(h); }
  } else {
    if (!Number.isInteger(fd) || fd < 0) throw new AnchorError('bad_operator_source', 'operator fd must be a non-negative integer');
    let st;
    try { st = fstatSync(fd); } catch { throw new AnchorError('bad_operator_source', `fd ${fd} is not open`); }
    if (st.isFile()) assertPrivateMode(st, `fd ${fd}`); // a pipe or a terminal has no mode to check
    text = readFileSync(fd, 'utf8');
  }
  const op = parseText(text);
  return { ...op, scrub: makeScrubber([op.privateKey]) };
}
