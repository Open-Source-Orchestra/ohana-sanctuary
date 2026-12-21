// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web conformance runner: replays every check of spec/vectors/ (README §1–§2) against capsule-web.mjs, in whatever
// JavaScript environment imports it — Node (tests/site/capsule-web.test.mjs, one test per row) or a Chromium page (the
// Sanctuary site's "run the vectors in your browser" button). No node: imports, no Buffer, no fetch: the caller passes the
// two parsed JSON documents.
//
//     const rows = await runConformance({ vectors, secrets, log });   // [{ name, ok, detail }]
//
// `vectors` = spec/vectors/capsule-v1.json (parsed) · `secrets` = spec/vectors/secrets.json (parsed) · `log(row)` optional: it is called
// after every row with that row's `{name, ok, detail}` (String(row) is a one-line text such as "✓ name — detail").
// Every row is independent: a failing row never stops the others. All data in the vectors is synthetic.
//
// This file DRIVES createCapsule with the deterministic §13.7 random stream (sha256-ctr, README §1.1). That stream exists
// only here and in tests — never in capsule-web.mjs or cw/*.mjs, which draw from crypto.getRandomValues alone.
import * as cw from './capsule-web.mjs';
import { capsuleAad, chunkKey, chunkNonce, chunkAad, manifestKey, manifestAad, passphraseBytes, scryptKey, hkdf } from './cw/crypto.mjs';
import { x25519Derive, x25519PublicOf } from './cw/keys.mjs';
import { wrapAad } from './cw/wrap.mjs';
import { openCapsuleManifest } from './cw/engine.mjs';

const { hex, b64u, utf8, fromUtf8, sha256, sha256Hex } = cw;

// ── small helpers (browser-safe) ──

function fromBase64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const be64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n)); return b; };
const bytesEq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

function same(actual, expected, what) {
  if (actual === expected) return;
  if (typeof actual === 'string' && typeof expected === 'string') {
    let i = 0;
    while (i < actual.length && i < expected.length && actual[i] === expected[i]) i++;
    throw new Error(`${what}: differs at index ${i} (got ${actual.length} chars, want ${expected.length})`);
  }
  throw new Error(`${what}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
}
const sameJson = (actual, expected, what) => same(JSON.stringify(actual), JSON.stringify(expected), what);
const sameBytes = (actual, expected, what) => {
  if (!bytesEq(actual, expected)) throw new Error(`${what}: bytes differ (got ${actual.length} bytes, want ${expected.length})`);
};
const sortedCls = (errors) => [...new Set(errors.map((e) => e.class))].sort();

/** Deterministic stream of README §1.1: block_j = SHA-256(seed ‖ be64(j)); rng(n) = the next n bytes. Precomputed (WebCrypto is async). */
async function makeStream(seedHex, totalBytes) {
  const seed = hex.decode(seedHex);
  const blocks = Math.ceil(totalBytes / 32) + 2;
  const parts = [];
  for (let j = 0; j < blocks; j++) parts.push(await sha256(cw.concat(seed, be64(j))));
  const stream = cw.concat(...parts);
  let pos = 0;
  const draws = [];
  const rng = (n) => {
    if (pos + n > stream.length) throw new Error('the deterministic stream ran out: create drew more than the vectors document');
    const out = stream.slice(pos, pos + n);
    pos += n;
    draws.push(n);
    return out;
  };
  return { rng, draws, consumed: () => pos };
}

function contentBytes(c) {
  if ('utf8' in c) return utf8(c.utf8);
  if ('hex' in c) return hex.decode(c.hex);
  if ('repeat' in c) return utf8(c.repeat.repeat(c.times));
  if ('parts' in c) return utf8(c.parts.map((p) => (typeof p === 'string' ? p : p.repeat.repeat(p.times))).join(''));
  throw new Error('bad content spec in the vectors');
}
const assemble = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.repeat.repeat(p.times))).join('');
// secrets.json v2: a case's text is ENCODED as the case says (no `encoding` ⇒ UTF-8; `utf16le` / `utf16be` without a BOM; `utf16le-bom` = FF FE + UTF-16LE; `latin1` = one byte per character) and the
// scan of exactly those bytes must report the rule. A plain UTF-8 case is also scanned as the string itself.
function utf16Bytes(text, { bigEndian = false, bom = false } = {}) {
  const out = new Uint8Array((bom ? 2 : 0) + text.length * 2);
  let o = 0;
  if (bom) { out[o++] = 0xff; out[o++] = 0xfe; }
  for (let i = 0; i < text.length; i++) {
    const u = text.charCodeAt(i);
    out[o++] = bigEndian ? u >> 8 : u & 0xff;
    out[o++] = bigEndian ? u & 0xff : u >> 8;
  }
  return out;
}
function caseInputs(c) {
  const text = assemble(c.parts);
  switch (c.encoding ?? 'utf8') {
    case 'utf8': return [['text', text], ['UTF-8 bytes', utf8(text)]];
    case 'latin1': return [['Latin-1 bytes', Uint8Array.from(text, (ch) => { if (ch.charCodeAt(0) > 0xff) throw new Error('a latin1 case holds a character above U+00FF'); return ch.charCodeAt(0); })]];
    case 'utf16le': return [['UTF-16LE bytes', utf16Bytes(text)]];
    case 'utf16be': return [['UTF-16BE bytes', utf16Bytes(text, { bigEndian: true })]];
    case 'utf16le-bom': return [['UTF-16LE bytes with a BOM', utf16Bytes(text, { bom: true })]];
    default: throw new Error(`unknown corpus encoding "${c.encoding}"`);
  }
}

/** capsule_files {capsule.json, capsule.sig, manifest.enc (base64), chunks:{name: base64}} → Map of capsule objects */
function filesMapOf(cf) {
  const m = new Map();
  m.set('capsule.json', utf8(cf['capsule.json']));
  m.set('capsule.sig', utf8(cf['capsule.sig']));
  m.set('manifest.enc', fromBase64(cf['manifest.enc']));
  for (const [name, b64] of Object.entries(cf.chunks)) m.set(`chunks/${name}.chunk`, fromBase64(b64));
  return m;
}

function openerOf(r) {
  if (r.type === 'passphrase') return { type: 'passphrase', kid: r.kid, passphrase: r.passphrase };
  if (r.type === 'x25519') return { type: 'x25519', kid: r.kid, secret: hex.decode(r.recipient_secret_hex) };
  return { type: 'raw', kid: r.kid, key: hex.decode(r.key_hex) };
}
function creatorOf(r) {
  if (r.type === 'passphrase') return { type: 'passphrase', kid: r.kid, passphrase: r.passphrase };
  if (r.type === 'x25519') return { type: 'x25519', kid: r.kid, publicKey: r.recipient_public };
  return { type: 'raw', kid: r.kid, key: hex.decode(r.key_hex) };
}

async function treeOf(files) {
  const out = {};
  for (const [p, b] of files) out[p] = await sha256Hex(b);
  return out;
}
const sortedEntries = (o) => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

function mutate(files, n) {
  const m = new Map(files);
  if (n.op === 'replace') {
    const text = fromUtf8(m.get(n.file));
    const i = text.indexOf(n.find);
    if (i < 0) throw new Error(`${n.id}: the text to replace is not in ${n.file}`);
    m.set(n.file, utf8(text.slice(0, i) + n.replace + text.slice(i + n.find.length)));
  } else if (n.op === 'flip') {
    const b = m.get(n.file).slice();
    b[n.byte] ^= n.mask;
    m.set(n.file, b);
  } else if (n.op === 'append') {
    m.set(n.file, cw.concat(m.get(n.file), utf8(n.text)));
  } else if (n.op === 'delete') {
    m.delete(n.file);
  } else if (n.op === 'add') {
    m.set(n.file, utf8(n.text));
  } else if (n.op === 'swap') {
    const [a, b] = n.files;
    const A = m.get(a);
    const B = m.get(b);
    m.set(a, B);
    m.set(b, A);
  } else {
    throw new Error(`unknown negative op ${n.op}`);
  }
  return m;
}

/**
 * @param {{vectors:object, secrets?:object, log?:(line:string)=>void}} o
 * @returns {Promise<{name:string, ok:boolean, detail:string}[]>}
 */
export async function runConformance({ vectors, secrets, pq, log } = {}) {
  const rows = [];
  const say = typeof log === 'function' ? log : () => {};
  const row = async (name, fn) => {
    let r;
    try {
      const detail = await fn();
      r = { name, ok: true, detail: typeof detail === 'string' ? detail : '' };
    } catch (e) {
      r = { name, ok: false, detail: e && e.message ? String(e.message) : String(e) };
    }
    rows.push(r);
    const line = `${r.ok ? '✓' : '✗'} ${name}${r.detail ? ` — ${r.detail}` : ''}`;
    say(Object.defineProperty({ ...r }, 'toString', { value: () => line })); // the row {name, ok, detail}; String(row) is a one-line text
    return r.ok;
  };

  await row('platform: WebCrypto has SHA-256, HKDF, HMAC, AES-256-GCM, Ed25519 and X25519 (known-answer checks)', async () => {
    const p = await cw.platformCheck();
    if (!p.ok) throw new Error(`missing: ${p.missing.join(', ')}`);
    return `secure context: ${p.secureContext}`;
  });

  if (!vectors || typeof vectors !== 'object') {
    await row('vectors: capsule-v1.json was given', async () => { throw new Error('no vectors object passed to runConformance'); });
  } else {
    await runVectorRows(vectors, row);
  }
  if (!secrets || typeof secrets !== 'object') {
    await row('secrets: secrets.json was given', async () => { throw new Error('no secrets corpus passed to runConformance'); });
  } else {
    await runSecretRows(secrets, row);
  }
  // ohana-capsule/0.2 — the post-quantum known-answer vectors (OPTIONAL document: a page that does not pass them gets no 0.2 rows, never a silent pass of anything)
  if (pq && typeof pq === 'object' && pq.capsule && pq.signature) await runPqRows({ ...pq, v1: pq.v1 ?? vectors ?? null }, row); // the 0.1 vectors ride along for the typed-anchor row
  return rows;
}

/** The KAT recipient's hybrid credential — SYNTHETIC by construction: every seed derives from a PUBLIC label (spec/vectors/README.md §3), a fake that protects nothing. */
const katCredential = (K) => ({ type: 'hybrid-x25519-mlkem768', x25519Secret: hex.decode(K.keys.recipient_x25519_secret_hex), mlkemSeed: hex.decode(K.keys.recipient_mlkem768_seed_hex), mlkemPub: K.keys.recipient.mlkem768_pub }); // synthetic known-answer vector: fake seeds from public labels

/**
 * The 0.2 rows: honest about the platform before anything else. Where this WebCrypto has ML-DSA-65 and ML-KEM-768 the KAT capsule is verified (both halves), unwrapped (both secrets) and
 * restored, and every committed mutation is refused; where it lacks them, the rows prove the REFUSAL (`pq-unsupported`, never a classical-only pass) — and say so.
 */
async function runPqRows(P, row) {
  const K = P.capsule; const S = P.signature;
  const sup = await cw.pqSupport();
  await row(`0.2 · platform: WebCrypto ML-DSA-65 ${sup.mldsa65 ? 'available' : 'MISSING'}, ML-KEM-768 ${sup.mlkem768 ? 'available' : 'MISSING'} — ${sup.ok ? 'the post-quantum rows run here' : 'this browser cannot judge a post-quantum capsule: the twin refuses it (pq-unsupported), it never passes it by its Ed25519 half'}`, async () => `${sup.ok ? 'post-quantum ready — hybrid classical + NIST FIPS 203/204' : 'honest refusal below'}`);
  const files = filesMapOf(K.capsule_files);
  const anchor = K.keys.owner_id;
  await row('0.2 · header: the KAT header is read (sig_alg hybrid-ed25519-mldsa65, owner bundle, owner_id = sha256 of the bundle, a hybrid wrap beside a passphrase wrap)', async () => {
    const h = JSON.parse(fromUtf8(files.get('capsule.json')));
    same(h.spec, 'ohana-capsule/0.2', 'spec'); same(h.sig_alg, 'hybrid-ed25519-mldsa65', 'sig_alg');
    same(await cw.ownerIdOf(h.owner), h.owner_id, 'owner_id'); same(h.owner_id, anchor, 'the KAT owner_id');
    same(cw.isOwnerId(h.owner_id) && h.owner_id.startsWith('oid1:') && h.owner_id.length === 48, true, 'an owner_id is typed by its shape: "oid1:" + 43 (never the 43 characters of an Ed25519 key — PAʻA PQ-1)');
    sameJson(h.wrapped_keys.map((w) => w.type), K.expected.wrap_types, 'wrap types');
  });
  if (!sup.ok) {
    await row('0.2 · refusal: verify says pq-unsupported (and is not ok, not trusted)', async () => {
      const v = await cw.verifyCapsule({ files, expectedOwnerPub: anchor });
      if (v.ok || v.trusted) throw new Error('a post-quantum capsule passed on a platform without ML-DSA-65');
      if (!v.errors.some((e) => e.class === 'pq-unsupported')) throw new Error(`expected pq-unsupported, got ${sortedCls(v.errors).join(', ')}`);
    });
    await row('0.2 · refusal: restore with the hybrid key says pq-unsupported and writes nothing', async () => {
      const r = await cw.restoreCapsule({ files, recipient: katCredential(K), expectedOwnerPub: anchor, hydrate: 'full' });
      if (r.ok) throw new Error('restored on a platform without ML-KEM-768');
      if (!r.report.failures.some((f) => f.class === 'pq-unsupported')) throw new Error(`expected pq-unsupported, got ${r.report.failures.map((f) => f.class).join(', ')}`);
    });
    return;
  }
  await row('0.2 · verify: the KAT capsule verifies — both halves — under the owner_id anchor and under the bundle anchor; the Ed25519 half alone is owner-untrusted', async () => {
    const v = await cw.verifyCapsule({ files, expectedOwnerPub: anchor });
    if (!v.ok || !v.trusted) throw new Error(`verify: ${sortedCls(v.errors).join(', ') || 'untrusted'}`);
    same(v.sig_alg, 'hybrid-ed25519-mldsa65', 'sig_alg');
    const v2 = await cw.verifyCapsule({ files, expectedOwnerPub: K.keys.owner });
    if (!v2.trusted) throw new Error('the bundle anchor did not trust the capsule');
    const v3 = await cw.verifyCapsule({ files, expectedOwnerPub: K.keys.owner.ed25519_pub });
    sameJson(sortedCls(v3.errors), ['owner-untrusted'], 'ed25519 half alone');
  });
  await row('0.2 · restore: the hybrid recipient (X25519 scalar + ML-KEM-768 seed) opens the KAT and every file matches its sha-256; the passphrase beside it opens too', async () => {
    const r = await cw.restoreCapsule({ files, recipient: katCredential(K), expectedOwnerPub: anchor, hydrate: 'full' });
    if (!r.ok) throw new Error(`restore: ${r.report.failures.map((f) => f.class).join(', ')}`);
    for (const [path, sha] of Object.entries(K.expected.files)) same(await cw.sha256Hex(r.files.get(path)), sha, path);
    same(r.report.spec, 'ohana-capsule/0.2', 'report spec');
    const p = await cw.restoreCapsule({ files, recipient: { type: 'passphrase', passphrase: K.keys.passphrase }, expectedOwnerPub: anchor });
    if (!p.ok) throw new Error('the passphrase wrap did not open');
  });
  await row('0.2 · wrong keys: a foreign hybrid key and a half-right key (one correct half) are wrong-key — both secrets are needed', async () => {
    const otherX = hex.decode(K.wrong_keys.other_x25519_secret_hex); const otherKem = hex.decode(K.wrong_keys.other_mlkem768_seed_hex);
    const goodX = hex.decode(K.keys.recipient_x25519_secret_hex); const goodKem = hex.decode(K.keys.recipient_mlkem768_seed_hex);
    for (const [label, x25519Secret, mlkemSeed] of [['foreign', otherX, otherKem], ['right x25519, other kem', goodX, otherKem], ['other x25519, right kem', otherX, goodKem]]) {
      const r = await cw.restoreCapsule({ files, recipient: { ...katCredential(K), x25519Secret, mlkemSeed }, expectedOwnerPub: anchor });
      if (r.ok) throw new Error(`${label}: opened`);
      sameJson(r.report.failures.map((f) => f.class), ['wrong-key'], label);
    }
  });
  const sigRaw = cw.b64u.decode(K.capsule_files['capsule.sig']);
  for (const [label, off] of [['ed25519 half', 3], ['ml-dsa-65 half', 64 + 100]]) {
    await row(`0.2 · negative: one flipped bit in the ${label} of capsule.sig is signature-invalid (both halves must verify)`, async () => {
      const bad = new Uint8Array(sigRaw); bad[off] ^= 1;
      const f2 = new Map(files); f2.set('capsule.sig', utf8(cw.b64u.encode(bad)));
      const v = await cw.verifyCapsule({ files: f2, expectedOwnerPub: anchor });
      sameJson(sortedCls(v.errors), ['signature-invalid'], label);
    });
  }
  await row('0.2 · negative: an 86-character (Ed25519-only) capsule.sig on a 0.2 header is signature-malformed', async () => {
    const f2 = new Map(files); f2.set('capsule.sig', utf8(K.capsule_files['capsule.sig'].slice(0, 86)));
    sameJson(sortedCls((await cw.verifyCapsule({ files: f2, expectedOwnerPub: anchor })).errors), ['signature-malformed'], 'truncated');
  });
  // PAʻA PQ-6: the committed wrap and signature mutations — in place (verify) and, for the wrap records, at the DATA LAYER with the right key (no signature check hides what the record does)
  const header0 = JSON.parse(fromUtf8(files.get('capsule.json')));
  const mutateHeader = (n) => {
    const h = JSON.parse(JSON.stringify(header0));
    const hyb = h.wrapped_keys.find((w) => w.type === 'hybrid-x25519-mlkem768');
    if (n.op === 'transplant-hybrid-wrap') h.wrapped_keys[h.wrapped_keys.indexOf(hyb)] = { ...n.record };
    else if (n.op === 'relabel-kid') hyb.kid = n.kid;
    else if (n.op === 'foreign-kem-ct') hyb.kem_ct = n.kem_ct;
    return h;
  };
  for (const n of K.negative.filter((x) => ['transplant-hybrid-wrap', 'relabel-kid', 'foreign-kem-ct', 'truncate-sig-by-one', 'splice-mldsa65-from-other-message'].includes(x.op))) {
    await row(`0.2 · negative: ${n.op} — ${n.note} → ${n.expect.join(' + ')}${n.expect_unwrap ? `; the data layer alone says ${n.expect_unwrap}` : ''}`, async () => {
      const f2 = new Map(files);
      let h = header0;
      if (n.op === 'truncate-sig-by-one') f2.set('capsule.sig', utf8(K.capsule_files['capsule.sig'].slice(0, -1)));
      else if (n.op === 'splice-mldsa65-from-other-message') f2.set('capsule.sig', utf8(n.signature));
      else { h = mutateHeader(n); f2.set('capsule.json', cw.canonicalize(h)); }
      sameJson(sortedCls((await cw.verifyCapsule({ files: f2, expectedOwnerPub: anchor })).errors), n.expect, 'in place');
      if (n.expect_detail) { const d = await cw.verifyDetachedDetail(K.keys.owner, cw.concat(utf8('ohana-capsule/0.2/sig\n'), cw.canonicalize(h)), n.signature); for (const [k, v] of Object.entries(n.expect_detail)) same(d[k], v, `detail ${k}`); }
      if (n.expect_restore) { const r = await cw.restoreCapsule({ files: f2, recipient: katCredential(K), expectedOwnerPub: anchor }); sameJson(r.report.failures.map((f) => f.class), n.expect_restore, 'restore'); }
      if (n.expect_unwrap) {
        let cls = null;
        try { await openCapsuleManifest(cw.mapSource(f2), h, katCredential(K)); } catch (e) { cls = e.class; }
        same(cls, n.expect_unwrap, 'data layer');
        if (n.expect_unwrap === 'manifest-decrypt-failed') { const cdk = await cw.unwrapCdk(h.wrapped_keys, katCredential(K)); same(cdk.length, 32, 'the transplanted record unwraps — to the OTHER capsule\'s key'); cdk.fill(0); }
        else { let c2 = null; try { await cw.unwrapCdk(h.wrapped_keys, katCredential(K)); } catch (e) { c2 = e.class; } same(c2, 'wrong-key', 'unwrap'); }
      }
    });
  }
  await row('0.2 · keys: the recipient key in its three PKCS#8 encodings (PAʻA PQ-4) — seed ‖ expanded (what the kit writes) and seed-only open here, the public half DERIVED from the expanded key when present (PQ-5); expandedKey-only is refused out loud (WebCrypto imports a seed)', async () => {
    const enc = K.keys.recipient_mlkem768_pkcs8_encodings;
    const x25519Secret = hex.decode(K.keys.recipient_x25519_secret_hex);
    const both = cw.mlkemPkcs8Parts(hex.decode(enc.seed_priv_hex)); same(both.seed.length, 64, 'seed'); same(both.expanded.length, 2400, 'expanded');
    same(cw.b64u.encode(cw.mlkemPublicOfExpanded(both.expanded)), K.keys.recipient.mlkem768_pub, 'the public key inside the expanded key');
    const r1 = await cw.restoreCapsule({ files, recipient: { type: 'hybrid-x25519-mlkem768', x25519Secret, mlkemPkcs8: hex.decode(enc.seed_priv_hex) }, expectedOwnerPub: anchor, hydrate: 'full' }); // no mlkemPub: derived
    if (!r1.ok) throw new Error(`seed ‖ expanded: ${r1.report.failures.map((f) => f.class).join(', ')}`);
    const r2 = await cw.restoreCapsule({ files, recipient: { type: 'hybrid-x25519-mlkem768', x25519Secret, mlkemPkcs8: hex.decode(enc.seed_only_hex), mlkemPub: K.keys.recipient.mlkem768_pub }, expectedOwnerPub: anchor }); // seed-only: the public half must be given
    if (!r2.ok) throw new Error(`seed-only: ${r2.report.failures.map((f) => f.class).join(', ')}`);
    let cls = null; try { await cw.restoreCapsule({ files, recipient: { type: 'hybrid-x25519-mlkem768', x25519Secret, mlkemPkcs8: hex.decode(enc.seed_only_hex) }, expectedOwnerPub: anchor }); } catch (e) { cls = e.class; }
    same(cls, 'bad-recipient', 'seed-only without mlkemPub is a refusal, never a guess');
    cls = null; try { await cw.restoreCapsule({ files, recipient: { type: 'hybrid-x25519-mlkem768', x25519Secret, mlkemPkcs8: hex.decode(enc.priv_only_hex) }, expectedOwnerPub: anchor }); } catch (e) { cls = e.class; }
    same(cls, 'bad-key', 'expandedKey-only: honest refusal (no seed to import)');
  });
  await row('0.2 · foreign (PAʻA PQ-6): PQClean (pqcrypto) encapsulated to the KAT recipient — this WebCrypto decapsulates to the same 32 bytes; PQClean\'s ML-DSA-65 signature of the KAT message verifies here', async () => {
    const F = K.foreign;
    const ss = await cw.mlkemDecapsulate(hex.decode(K.keys.recipient_mlkem768_seed_hex), cw.b64u.decode(F.kem_to_recipient.ciphertext_b64u));
    same(hex.encode(ss), F.kem_to_recipient.decapsulates_to_hex, 'kem_to_recipient');
    const other = await cw.mlkemDecapsulate(hex.decode(K.wrong_keys.other_mlkem768_seed_hex), cw.b64u.decode(F.kem_to_recipient.ciphertext_b64u));
    if (hex.encode(other) === F.kem_to_recipient.decapsulates_to_hex) throw new Error('another key decapsulated to the same secret');
    const fs = S.must_verify_foreign;
    same(await cw.mldsaVerify(cw.b64u.decode(fs.mldsa65_pub), utf8(S.message_utf8), cw.b64u.decode(fs.signature)), true, 'PQClean signed, WebCrypto verifies');
    same(await cw.mldsaVerify(cw.b64u.decode(S.owner.mldsa65_pub), utf8(S.message_utf8), cw.b64u.decode(fs.signature)), false, 'not under the KAT owner');
  });
  await row('0.2 · anchors are TYPED BY SHAPE (PAʻA PQ-1): the 0.1 vectors capsule is owner-untrusted under a hybrid owner_id, legacy under a bundle whose Ed25519 half is its owner, refused with acceptLegacy:false (PQ-2); the KAT is owner-untrusted under its own Ed25519 half; junk is bad-options', async () => {
    if (!P.v1) return 'no 0.1 vectors handed in: the typed-anchor row needs capsule-v1.json too';
    const v1 = filesMapOf(P.v1.capsule_files);
    sameJson(sortedCls((await cw.verifyCapsule({ files: v1, expectedOwnerPub: anchor })).errors), ['owner-untrusted'], '0.1 under an owner_id');
    const bundle = { ed25519_pub: P.v1.keys.owner_pub, mldsa65_pub: K.keys.owner.mldsa65_pub };
    const lv = await cw.verifyCapsule({ files: v1, expectedOwnerPub: bundle }); same(lv.trusted && lv.legacy === true, true, '0.1 under the upgraded owner\'s bundle is legacy');
    const closed = await cw.verifyCapsule({ files: v1, expectedOwnerPub: bundle, acceptLegacy: false }); sameJson(sortedCls(closed.errors), ['owner-untrusted'], 'acceptLegacy: false'); same(closed.trusted, false, 'closed');
    same((await cw.verifyCapsule({ files, expectedOwnerPub: bundle, acceptLegacy: false })).trusted === false, true, 'a stranger\'s bundle does not anchor the KAT');
    same((await cw.verifyCapsule({ files, expectedOwnerPub: K.keys.owner, acceptLegacy: false })).trusted, true, 'the 0.2 capsule is untouched by the policy');
    for (const junk of ['oid1:' + 'x'.repeat(43), 'oid2:' + anchor.slice(5), anchor.slice(5, 20), { ed25519_pub: K.keys.owner.ed25519_pub }]) {
      // the twin reports a caller's misuse as a bad-options ENTRY (verify never throws for a capsule; here it is the option) — never as "no anchor"
      let cls = null; try { const v = await cw.verifyCapsule({ files, expectedOwnerPub: junk }); cls = v.trusted ? 'trusted' : (v.errors.find((e) => e.class === 'bad-options') ?? v.errors[0])?.class ?? null; } catch (e) { cls = e.class; }
      same(cls, 'bad-options', `junk anchor ${JSON.stringify(junk).slice(0, 20)}`);
    }
  });
  await row('0.2 · signature KAT: the committed hybrid signature verifies; each committed mutation is refused and names the half that failed', async () => {
    const msg = utf8(S.message_utf8);
    const d = await cw.verifyDetachedDetail(S.owner, msg, S.signature);
    sameJson({ ok: d.ok, ed25519: d.ed25519, mldsa65: d.mldsa65 }, { ok: true, ed25519: true, mldsa65: true }, 'the KAT signature');
    same(await cw.ownerIdOf(S.owner), S.owner_id, 'owner_id');
    for (const m of S.must_refuse) {
      const r = await cw.verifyDetachedDetail(m.against === 'owner_id' ? S.owner_id : S.owner, msg, m.signature);
      if (r.ok) throw new Error(`${m.case}: verified`);
      for (const [k, v] of Object.entries(m.expect)) same(r[k], v, `${m.case}: ${k}`);
    }
    const legacy = await cw.verifyDetachedDetail(S.legacy.ed25519_pub, msg, S.legacy.signature);
    same(legacy.ok && legacy.alg === 'ed25519', true, 'the legacy Ed25519 signature verifies under its own key');
    same(await cw.verifyDetached(S.owner, msg, S.legacy.signature), false, 'and never under the hybrid bundle');
  });
}

async function runVectorRows(V, row) {
  const E = V.expected;
  const totalDraw = V.rng.draws.reduce((a, d) => a + d.n, 0);
  const stream = await makeStream(V.rng.seed_hex, totalDraw);

  // ── the random stream ──
  for (const d of V.rng.draws) {
    await row(`rng: sha256-ctr stream reproduces the draw "${d.label}" (${d.n} bytes)`, async () => {
      const got = hex.encode(stream.rng(d.n));
      same(got, d.hex, `draw ${d.label}`);
    });
  }
  const check = await makeStream(V.rng.seed_hex, totalDraw);
  await row('rng: draw sizes follow spec §13.7 (cdk, salt, manifest nonce, then per recipient in header order)', async () => {
    const want = [32, 16, 12];
    for (const r of V.recipients) want.push(...(r.type === 'passphrase' ? [16, 12] : r.type === 'x25519' ? [32, 12] : [12]));
    sameJson(V.rng.draws.map((d) => d.n), want, 'draw sizes');
  });

  // ── keys ──
  const owner = await cw.ownerKeyFromSeed(hex.decode(V.keys.owner_seed_hex));
  const refKey = hex.decode(V.keys.ref_key_hex);
  await row('keys: owner_pub = Ed25519 public key of owner_seed (RFC 8032)', async () => same(owner.publicKey, V.keys.owner_pub, 'owner_pub'));
  await row('keys: agent_ref = b64u(HMAC-SHA256(ref_key, "ohana-agent:aria")[0:16])', async () => same(await cw.agentRefFor('aria', refKey), V.keys.agent_ref, 'agent_ref'));
  const x = V.recipients.find((r) => r.type === 'x25519');
  await row('keys: the x25519 recipient public key = X25519(secret, 9) (RFC 7748)', async () => {
    const k = await cw.x25519KeyFromSecret(hex.decode(x.recipient_secret_hex));
    same(k.publicKey, x.recipient_public, 'recipient_public');
  });

  // ── create (byte-exact) ──
  const entries = V.inputs.tree.map((e) => (e.symlink !== undefined ? { path: e.path, symlink: e.symlink } : { path: e.path, bytes: contentBytes(e.content), mode: e.mode }));
  const createWith = (rng) => cw.createCapsule({
    files: entries, agent: V.inputs.agent, policy: V.inputs.policy, onSecret: V.inputs.on_secret,
    recipients: V.recipients.map(creatorOf), owner, refKey, seq: V.inputs.seq, previous: V.inputs.previous,
    growth: V.inputs.growth, probes: V.inputs.probes, now: V.inputs.created, chunkSize: V.inputs.chunk_size, rng,
  });
  let made = null;
  const ok = await row('create: createCapsule runs on the vector inputs with the deterministic stream', async () => {
    made = await createWith(check.rng);
    return `${made.files.size} objects`;
  });
  if (ok) {
    await row('create: the stream was consumed exactly (no more and no fewer random bytes than the vectors document)', async () => {
      same(check.consumed(), totalDraw, 'bytes drawn');
      sameJson(check.draws, V.rng.draws.map((d) => d.n), 'draw sizes in order');
    });
    await row('create: capsule.json is byte-exact', async () => same(fromUtf8(made.files.get('capsule.json')), E.header_text, 'capsule.json'));
    await row('create: capsule.sig is byte-exact', async () => same(fromUtf8(made.files.get('capsule.sig')), E.capsule_sig, 'capsule.sig'));
    await row('create: capsule_id', async () => same(made.capsuleId, E.capsule_id, 'capsule_id'));
    await row('create: sha-256 of manifest.enc and its length', async () => {
      const mb = made.files.get('manifest.enc');
      same(await sha256Hex(mb), E.manifest_enc_sha256, 'manifest.enc sha-256');
      same(mb.length, E.manifest_enc_bytes, 'manifest.enc bytes');
    });
    await row('create: the decrypted manifest is byte-exact canonical JSON', async () => {
      const raw = { type: 'raw', key: hex.decode(V.recipients.find((r) => r.type === 'raw').key_hex) };
      const o = await openCapsuleManifest(cw.mapSource(made.files), made.header, raw);
      o.cdk.fill(0);
      same(fromUtf8(cw.canonicalize(o.manifest)), E.manifest_text, 'manifest text');
    });
    await row(`create: chunk file names in global chunk order (${E.chunk_count} chunks)`, async () => {
      const names = [...made.files.keys()].filter((n) => n.startsWith('chunks/')).map((n) => n.slice(7, -6));
      same(made.header.chunks.count, E.chunk_count, 'chunks.count');
      sameJson(names.sort(), [...E.chunk_names].sort(), 'chunk names');
    });
    await row('create: report.included (manifest order)', async () => sameJson(made.report.included, E.included, 'included'));
    await row('create: report.blocked (sorted by path, reason) — .env, .git/ pruned once, symlink, *.tmp, aws key, not-allowed', async () => sameJson(made.report.blocked, E.blocked, 'blocked'));
    await row('create: EVERY capsule object is byte-exact (capsule.json, capsule.sig, manifest.enc and every chunk)', async () => {
      const want = filesMapOf(V.capsule_files);
      same(made.files.size, want.size, 'object count');
      for (const [name, b] of want) {
        const got = made.files.get(name);
        if (!got) throw new Error(`missing object ${name.slice(0, 20)}`);
        sameBytes(got, b, name.slice(0, 20));
      }
      return `${want.size} objects`;
    });
    await row('create: determinism — same inputs and same stream give the same capsule; a different stream gives a different one', async () => {
      const again = await createWith((await makeStream(V.rng.seed_hex, totalDraw)).rng);
      same(again.capsuleId, made.capsuleId, 'second run');
      const other = await createWith((await makeStream(hex.encode(await sha256(utf8('another seed'))), totalDraw)).rng);
      if (other.capsuleId === made.capsuleId) throw new Error('a different stream produced the same capsule');
    });
  }

  // ── intermediates (the places to look when a byte differs) ──
  const I = E.intermediates;
  const hdr = cw.parseStrict(E.header_text);
  const salt = b64u.decode(hdr.salt);
  const ownerPub = b64u.decode(hdr.owner_pub);
  await row('intermediates: capsule_aad = SHA-256("ohana-capsule/0.1" ‖ salt ‖ owner_pub ‖ be64(seq))', async () => same(hex.encode(await capsuleAad(salt, ownerPub, hdr.seq)), I.capsule_aad_hex, 'capsule_aad'));
  await row('intermediates: manifest key (HKDF) and manifest AAD', async () => {
    const cdk = hex.decode(I.cdk_hex);
    same(hex.encode(await manifestKey(cdk)), I.manifest_key_hex, 'manifest key');
    same(hex.encode(manifestAad(hex.decode(I.capsule_aad_hex))), I.manifest_aad_hex, 'manifest aad');
  });
  await row('intermediates: chunk 0 key, nonce and AAD', async () => {
    const cdk = hex.decode(I.cdk_hex);
    same(hex.encode(await chunkKey(cdk, 0)), I.chunk_0.key_hex, 'chunk key');
    same(hex.encode(chunkNonce(0)), I.chunk_0.nonce_hex, 'chunk nonce');
    same(hex.encode(chunkAad(hex.decode(I.capsule_aad_hex), 0, E.chunk_count)), I.chunk_0.aad_hex, 'chunk aad');
  });
  for (const w of I.wraps) {
    await row(`intermediates: ${w.type} wrap "${w.kid}" — AAD`, async () => same(hex.encode(wrapAad(w.kid)), w.aad_hex, 'wrap aad'));
    if (w.type === 'passphrase') {
      const rec = V.recipients.find((r) => r.kid === w.kid);
      const wr = hdr.wrapped_keys.find((k) => k.kid === w.kid);
      await row('intermediates: the passphrase is NFC-normalized before scrypt (the vector stores it decomposed on purpose)', async () => {
        if (rec.passphrase === rec.passphrase.normalize('NFC')) throw new Error('the vector passphrase is expected to be stored decomposed');
        same(hex.encode(passphraseBytes(rec.passphrase)), w.passphrase_nfc_utf8_hex, 'NFC UTF-8 bytes');
      });
      await row('intermediates: passphrase wrap KEK = scrypt(NFC passphrase, wrap salt; N=32768 r=8 p=1) — pure-JS scrypt', async () => {
        const kek = await scryptKey(passphraseBytes(rec.passphrase), b64u.decode(wr.salt));
        same(hex.encode(kek), w.kek_hex, 'scrypt KEK');
      });
    } else if (w.type === 'x25519') {
      await row('intermediates: x25519 wrap — shared secret and KEK = HKDF(shared ‖ E ‖ R, "ohana-capsule/0.1/wrap/x25519")', async () => {
        const wr = hdr.wrapped_keys.find((k) => k.kid === w.kid);
        const R = b64u.decode(x.recipient_public);
        const E_ = b64u.decode(wr.eph);
        const eph = hex.decode(w.ephemeral_secret_hex);
        same(hex.encode(await x25519PublicOf(eph)), hex.encode(E_), 'ephemeral public key');
        const shared = await x25519Derive(eph, R);
        same(hex.encode(shared), w.shared_hex, 'shared secret');
        same(hex.encode(await hkdf(cw.concat(shared, E_, R), 'ohana-capsule/0.1/wrap/x25519', 32)), w.kek_hex, 'KEK');
        same(hex.encode(await x25519Derive(hex.decode(x.recipient_secret_hex), E_)), w.shared_hex, 'the recipient derives the same shared secret');
      });
    } else {
      await row('intermediates: raw wrap — the KEK is the 32-byte key itself', async () => same(V.recipients.find((r) => r.kid === w.kid).key_hex, w.kek_hex, 'raw KEK'));
    }
  }

  // ── verify ──  (the trust anchor is mandatory — spec §13.6: every ordinary operation below runs with expectedOwnerPub = keys.owner_pub; the `trust` and `stranger` rows test the anchor itself)
  const files = filesMapOf(V.capsule_files);
  const anchor = { expectedOwnerPub: V.keys.owner_pub };
  await row('verify: shallow (no key) — header, capsule_id, signature, manifest hash, every chunk file name, chunk count', async () => {
    const v = await cw.verifyCapsule({ files, ...anchor });
    sameJson(v.errors, [], 'errors');
    same(v.capsuleId, E.capsule_id, 'capsule_id');
    same(v.trusted, true, 'trusted: valid signature, valid id, and the expected owner key');
  });
  await row('verify: trusted only when the expected owner key matches (and owner-untrusted otherwise)', async () => {
    const good = await cw.verifyCapsule({ files, expectedOwnerPub: V.keys.owner_pub });
    same(good.ok && good.trusted, true, 'trusted');
    const stranger = await cw.ownerKeyFromSeed(await sha256(utf8('some other owner')));
    const bad = await cw.verifyCapsule({ files, expectedOwnerPub: stranger.publicKey });
    sameJson(sortedCls(bad.errors), ['owner-untrusted'], 'classes');
    same(bad.trusted, false, 'trusted');
  });
  for (const r of V.recipients) {
    await row(`verify: deep with the ${r.type} credential (manifest, every chunk, every file hash)`, async () => {
      const v = await cw.verifyCapsule({ files, ...anchor, deep: { recipient: openerOf(r) } });
      sameJson(v.errors, [], 'errors');
      same(v.deep, true, 'deep');
    });
  }
  await row('verify: inspectCapsuleHeader reads only capsule.json and capsule.sig', async () => {
    const seen = [];
    const base = cw.mapSource(files);
    const h = await cw.inspectCapsuleHeader({ source: async (rel) => { seen.push(rel); return base(rel); }, expectedOwnerPub: V.keys.owner_pub });
    same(h.ok && h.trusted, true, 'ok and trusted');
    sameJson(seen, ['capsule.json', 'capsule.sig'], 'objects requested');
  });

  // ── restore: every recipient × every hydration, byte-exact report ──
  const rawOpen = openerOf(V.recipients.find((r) => r.type === 'raw'));
  for (const r of V.recipients) {
    for (const exp of V.restores) {
      await row(`restore: ${r.type} wrap · hydrate ${exp.hydrate}${exp.project ? `(${exp.project})` : ''} — exact files and byte-exact restore-report`, async () => {
        const res = await cw.restoreCapsule({ files, hydrate: exp.hydrate, project: exp.project ?? undefined, recipient: openerOf(r), ...anchor, now: V.inputs.restore_now });
        if (!res.ok) throw new Error(`restore failed: ${JSON.stringify(res.report.failures)}`);
        sameJson(sortedEntries(await treeOf(res.files)), sortedEntries(exp.files), 'restored files (path → sha-256)');
        same(res.reportText, exp.report_text, 'restore-report.json text (owner_trusted:true — the anchor matched)');
        same(res.kept, true, 'kept');
        same(res.trusted, true, 'trusted');
      });
    }
  }
  await row('restore: the restored bytes are exactly the bytes of the source tree (not just their hashes)', async () => {
    const res = await cw.restoreCapsule({ files, hydrate: 'full', recipient: rawOpen, ...anchor, now: V.inputs.restore_now });
    if (!res.ok) throw new Error(`restore failed: ${JSON.stringify(res.report.failures)}`);
    for (const [p, b] of res.files) {
      const src = V.inputs.tree.find((t) => t.path === p);
      if (!src) throw new Error(`restored a path that is not in the tree: ${p}`);
      sameBytes(b, contentBytes(src.content), p);
    }
  });
  await row('restore: modes are `mode & 0o755 | 0o600` (core/run.sh stays executable, the rest 0o644)', async () => {
    const res = await cw.restoreCapsule({ files, hydrate: 'core', recipient: rawOpen, ...anchor, now: V.inputs.restore_now });
    if (!res.ok) throw new Error(`restore failed: ${JSON.stringify(res.report.failures)}`);
    same(res.modes.get('core/run.sh'), 0o755, 'run.sh');
    same(res.modes.get('core/SOUL.md'), 0o644, 'SOUL.md');
  });

  // ── selective restore: a counting source proves only the needed chunk files are requested ──
  const manifest = JSON.parse(E.manifest_text);
  const chunkName = (i) => `chunks/${E.chunk_names[i]}.chunk`;
  for (const exp of V.restores) {
    await row(`selective: hydrate ${exp.hydrate} requests only capsule.json, capsule.sig, manifest.enc and the needed chunks — each once`, async () => {
      const counting = cw.countingSource(cw.mapSource(files));
      const res = await cw.restoreCapsule({ source: counting.source, hydrate: exp.hydrate, project: exp.project ?? undefined, recipient: rawOpen, ...anchor, now: V.inputs.restore_now });
      if (!res.ok) throw new Error('restore failed');
      const wanted = manifest.groups.filter((g) => g.kind === 'core' || exp.hydrate === 'full' || (exp.hydrate === 'project' && g.name === `project:${exp.project}`)).flatMap((g) => g.chunks.map(chunkName));
      sameJson([...counting.calls].sort(), ['capsule.json', 'capsule.sig', 'manifest.enc', ...wanted].sort(), 'objects requested');
      same(new Set(counting.calls).size, counting.calls.length, 'each object at most once');
      const notWanted = manifest.chunk_ct_sha256.length - wanted.length;
      return `${wanted.length} of ${manifest.chunk_ct_sha256.length} chunks (${notWanted} never requested)`;
    });
  }

  // ── the trust anchor (spec §4, §13.6 — PAʻA CAP-1, CAP-8; SITE-3): six cases and the attack ──
  for (const t of V.trust ?? []) {
    await row(`trust: ${t.id} — verify ${t.expect.verify_ok ? 'accepts' : 'refuses'}, restore ${t.expect.restore_ok ? 'accepts' : 'refuses'} (${t.expected_owner_pub === null ? 'no anchor' : t.expected_owner_pub === V.keys.owner_pub ? 'the owner key' : 'another key'}${t.allow_untrusted ? ', opt-out' : ''})`, async () => {
      const opts = {};
      if (t.expected_owner_pub !== null) opts.expectedOwnerPub = t.expected_owner_pub;
      if (t.allow_untrusted) opts.allowUntrusted = true;
      const v = await cw.verifyCapsule({ files, ...opts });
      same(v.ok, t.expect.verify_ok, 'verify.ok');
      sameJson(sortedCls(v.errors), [...t.expect.verify_classes].sort(), 'verify classes');
      same(v.trusted, t.expect.trusted, 'trusted');
      const res = await cw.restoreCapsule({ files, hydrate: 'core', recipient: rawOpen, now: V.inputs.restore_now, ...opts });
      same(res.ok, t.expect.restore_ok, 'restore.ok');
      if (t.expect.restore_ok) same(res.report.owner_trusted, t.expect.restore_owner_trusted, 'report.owner_trusted');
      else {
        same(res.report.failures[0].class, t.expect.restore_failure_class, 'restore failure class');
        same(res.files, null, 'nothing is returned (restore_writes:false)');
      }
    });
  }
  await row('trust: only the boolean `true` is an opt-out — "yes", 1 and "true" are not', async () => {
    for (const v of ['yes', 1, 'true', {}, [], 0]) {
      const res = await cw.restoreCapsule({ files, hydrate: 'core', recipient: rawOpen, allowUntrusted: v, now: V.inputs.restore_now });
      same(res.ok, false, `allowUntrusted:${JSON.stringify(v)} is not an opt-out`);
      same(res.report.failures[0].class, 'owner-untrusted', 'class');
    }
  });
  await row('trust: the refusal comes at the header — no manifest and no chunk is requested', async () => {
    const counting = cw.countingSource(cw.mapSource(files));
    const res = await cw.restoreCapsule({ source: counting.source, hydrate: 'full', recipient: rawOpen, now: V.inputs.restore_now });
    same(res.report.failures[0].class, 'owner-untrusted', 'class');
    sameJson(counting.calls, ['capsule.json', 'capsule.sig'], 'objects requested');
  });
  await row('trust: a bad signature is `signature-invalid` and never trusted — even with the owner key that is in the header (that key is public)', async () => {
    const m = new Map(files);
    const sig = new Uint8Array(m.get('capsule.sig'));
    sig[0] = sig[0] === 65 ? 66 : 65; // one letter of the signature: still 86 canonical base64url characters
    m.set('capsule.sig', sig);
    const v = await cw.verifyCapsule({ files: m, ...anchor });
    same(v.ok, false, 'verify.ok');
    same(v.trusted, false, 'trusted (signature invalid)');
    sameJson(sortedCls(v.errors), ['signature-invalid'], 'classes');
    const res = await cw.restoreCapsule({ files: m, hydrate: 'core', recipient: rawOpen, ...anchor, now: V.inputs.restore_now });
    same(res.report.failures[0].class, 'signature-invalid', 'restore failure class (checked before the anchor)');
    same(res.trusted, false, 'restore trusted');
  });
  if (V.stranger) {
    const X = V.stranger;
    const sFiles = filesMapOf(X.capsule_files);
    const recovery = openerOf(V.recipients.find((r) => r.kid === X.recipient_kid));
    await row('stranger: (CAP-1) a capsule someone else built for the owner\'s PUBLIC recovery key is valid, signed by THEIR key — and is never restored as the owner\'s', async () => {
      const shallow = await cw.verifyCapsule({ files: sFiles, allowUntrusted: true });
      same(shallow.ok, true, 'shallow verify with the opt-out passes (it is structurally and cryptographically valid)');
      same(shallow.trusted, false, 'but it is not trusted');
      for (const [label, opts, exp] of [['no anchor', {}, X.expect.no_anchor], ['the owner key as the anchor', { expectedOwnerPub: V.keys.owner_pub }, X.expect.with_the_owners_key]]) {
        const res = await cw.restoreCapsule({ files: sFiles, hydrate: 'full', recipient: recovery, now: V.inputs.restore_now, ...opts });
        same(res.ok, exp.ok, `${label}: ok`);
        same(res.report.failures[0].class, exp.failure_class, `${label}: failure class`);
        same(res.files, null, `${label}: nothing returned`);
      }
      const accepted = await cw.restoreCapsule({ files: sFiles, hydrate: 'full', recipient: recovery, allowUntrusted: true, now: V.inputs.restore_now });
      same(accepted.ok, X.expect.allow_untrusted.ok, 'with the explicit opt-out it restores');
      same(accepted.report.owner_trusted, X.expect.allow_untrusted.owner_trusted, 'and says owner_trusted:false');
      same(sFiles.size > 0 && (await cw.verifyCapsule({ files: sFiles, expectedOwnerPub: X.stranger_owner_pub })).trusted, true, 'the stranger\'s own key trusts it (as it must: it is theirs)');
    });
  }

  // ── negative: tamper operations ──
  for (const n of V.negative) {
    await row(`negative: ${n.id} → verify classes ${JSON.stringify(n.verify_classes)}, restore ${n.restore_failure_class ?? 'succeeds'}`, async () => {
      const m = mutate(files, n);
      const v = await cw.verifyCapsule({ files: m, ...anchor });
      same(v.ok, false, 'verify.ok');
      sameJson(sortedCls(v.errors), [...n.verify_classes].sort(), 'verify classes');
      const res = await cw.restoreCapsule({ files: m, hydrate: 'full', recipient: rawOpen, ...anchor, now: V.inputs.restore_now });
      if (n.restore_failure_class === null) {
        same(res.ok, true, 'restore ignores a stray file (verify flags it)');
      } else {
        same(res.ok, false, 'restore.ok');
        same(res.report.failures[0].class, n.restore_failure_class, 'restore failure class');
        same(res.files, null, 'files (no partial plaintext)');
      }
    });
  }
  const pass = V.recipients.find((r) => r.type === 'passphrase');
  const wrongCredentials = [
    ['a wrong passphrase', { type: 'passphrase', passphrase: 'pässword ʻohana' }],
    ['a wrong raw key', { type: 'raw', key: new Uint8Array(32).fill(7) }],
    ['a wrong x25519 key', { type: 'x25519', secret: new Uint8Array(32).fill(5) }],
  ];
  for (const [label, rec] of wrongCredentials) {
    await row(`negative: ${label} → wrong-key, one uniform message, no files`, async () => {
      const res = await cw.restoreCapsule({ files, hydrate: 'full', recipient: rec, ...anchor, now: V.inputs.restore_now });
      same(res.ok, false, 'ok');
      same(res.report.failures[0].class, 'wrong-key', 'class');
      same(res.files, null, 'files');
    });
  }
  await row('negative: a capsule from another owner key is refused when an owner key is expected (owner-untrusted), no files', async () => {
    const stranger = await cw.ownerKeyFromSeed(await sha256(utf8('some other owner')));
    const res = await cw.restoreCapsule({ files, hydrate: 'full', recipient: rawOpen, expectedOwnerPub: stranger.publicKey, now: V.inputs.restore_now });
    same(res.report.failures[0].class, 'owner-untrusted', 'class');
    same(res.files, null, 'files');
  });
  await row('negative: composed (NFC), decomposed (NFD) and as-stored forms of the passphrase are the same passphrase', async () => {
    const p = pass.passphrase;
    if (p === p.normalize('NFC')) throw new Error('the vector passphrase is expected to be stored decomposed');
    for (const form of [p.normalize('NFC'), p.normalize('NFD')]) {
      const res = await cw.restoreCapsule({ files, hydrate: 'core', recipient: { type: 'passphrase', passphrase: form }, ...anchor, now: V.inputs.restore_now });
      same(res.ok, true, `restore with a ${[...form].length}-code-point form`);
    }
  });

  // ── hostile: forged but correctly signed capsules with malicious manifests ──
  for (const h of V.hostile) {
    await row(`hostile: ${h.name} — valid cryptographically, refused at restore (${h.expect.restore_failure_class}), nothing returned, deep verify says so too`, async () => {
      const hf = filesMapOf(h.capsule_files);
      const shallow = await cw.verifyCapsule({ files: hf, ...anchor });
      same(shallow.ok, true, 'shallow verify of a forged-but-valid capsule');
      const res = await cw.restoreCapsule({ files: hf, hydrate: 'full', recipient: rawOpen, ...anchor, now: V.inputs.restore_now });
      same(res.ok, false, 'restore.ok');
      same(res.report.failures[0].class, h.expect.restore_failure_class, 'restore failure class');
      same(res.files, null, 'files');
      const deep = await cw.verifyCapsule({ files: hf, ...anchor, deep: { recipient: rawOpen } });
      if (!deep.errors.some((e) => e.class === h.expect.deep_verify_has_class)) throw new Error(`deep verify did not report ${h.expect.deep_verify_has_class}: ${JSON.stringify(sortedCls(deep.errors))}`);
    });
  }
}

async function runSecretRows(S, row) {
  const cases = S.cases ?? [];
  await row(`secrets: the corpus has cases (${cases.length}) covering every §9 rule with positives and benign look-alikes`, async () => {
    const positives = new Set(cases.filter((c) => c.expect === 'positive').map((c) => c.rule));
    const missing = cw.RULE_IDS.filter((id) => !positives.has(id));
    if (missing.length) throw new Error(`no positive case for: ${missing.join(', ')}`);
    if (cases.filter((c) => c.expect === 'benign').length < 25) throw new Error('fewer than 25 benign cases');
    return `${positives.size} rules`;
  });
  for (const c of cases) {
    await row(`secrets: ${c.expect} · ${c.id}${c.rule ? ` (${c.rule}${c.line ? ` @ line ${c.line}` : ''})` : ''}`, async () => {
      for (const [label, input] of caseInputs(c)) {
        const found = cw.scanForSecrets(input);
        for (const f of found) sameJson(Object.keys(f).sort(), ['line', 'rule'], `a finding on ${label} is only {rule, line}`);
        if (c.expect === 'positive') {
          const hit = found.filter((f) => f.rule === c.rule);
          if (hit.length === 0) throw new Error(`rule ${c.rule} did not fire on ${label} (got ${JSON.stringify(found)})`);
          if (c.line !== undefined && !hit.some((f) => f.line === c.line)) throw new Error(`expected line ${c.line} on ${label}, got ${JSON.stringify(hit)}`);
        } else if (found.length !== 0) {
          throw new Error(`false positive on ${label}: ${JSON.stringify(found)}`);
        }
      }
    });
  }
  await row('secrets: createCapsule refuses a file with a secret (secrets-found: path, rule, line only) and, with onSecret:"exclude", blocks it as secret:<rule>', async () => {
    const owner = await cw.ownerKeyFromSeed(await sha256(utf8('conformance owner')));
    const key = ['AK', 'IA', 'FAKE0000', 'FAKE0000'].join('');
    const files = new Map([['core/SOUL.md', utf8('I am Aria.\n')], ['memory/notes.md', utf8(`line one\nmy key ${key}\n`)]]);
    const base = { files, agent: { slug: 'aria', name: 'Aria', born: '2026-11-28', lineage: ['aria'] }, policy: { allow: ['core/**', 'memory/**'] }, recipients: [{ type: 'raw', kid: 'k', key: new Uint8Array(32).fill(3) }], owner, refKey: new Uint8Array(32).fill(4), now: '2026-11-28T04:00:00Z' };
    let err = null;
    try {
      await cw.createCapsule(base);
    } catch (e) {
      err = e;
    }
    if (!err || err.class !== 'secrets-found') throw new Error('createCapsule did not refuse');
    sameJson(err.findings, [{ path: 'memory/notes.md', rule: 'aws-access-key', line: 2 }], 'findings');
    if (err.message.includes(key) || err.message.includes(key.slice(4))) throw new Error('the error text contains the secret');
    const ex = await cw.createCapsule({ ...base, onSecret: 'exclude' });
    sameJson(ex.report.blocked, [{ path: 'memory/notes.md', reason: 'secret:aws-access-key', action: 'excluded' }], 'blocked');
  });
}
