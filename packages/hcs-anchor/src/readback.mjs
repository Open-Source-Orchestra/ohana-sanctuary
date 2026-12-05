// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The read half, keyless: a public mirror node hands anyone the bytes, the sequence number and the consensus timestamp of every message of a topic.
//   GET {mirror}/api/v1/topics/{topicId}/messages?limit=100&order=desc   → { messages: [{ sequence_number, consensus_timestamp, payer_account_id, running_hash, message (base64) }], links: { next } }
//   source: https://docs.hedera.com/api-reference/topics/list-topic-messages-by-id (the mirror node REST API; also in the docs' llms-full.txt)
//   hosts:  https://docs.hedera.com/hedera/sdks-and-apis/rest-api — "Hedera operates a free/public mirror node for testing and development" (mainnet.mirrornode.hedera.com · testnet.mirrornode.hedera.com · previewnet.mirrornode.hedera.com)
// Verdicts: ANCHORED · AMBIGUOUS (two anchors for one digest) · NOT_FOUND (the WHOLE topic was read) · NOT_FOUND_IN_WINDOW (the page cap stopped the scan: never "not anchored"
// over an unscanned topic — a status never says more than its proof, law L6) · MIRRORS_DISAGREE (a second mirror answered differently). Honest failures THROW (AnchorError).
// Same shapes and the same exit codes as the Python verifier (../verify/hcs_anchor.py): 0 anchored · 10 not found · 20 ambiguous · 30 honest failure. Stdlib only (global fetch).
import { AnchorError, buildAnchor, parseAnchor } from './envelope.mjs';

export const MIRRORS = Object.freeze({
  mainnet: 'https://mainnet.mirrornode.hedera.com',
  testnet: 'https://testnet.mirrornode.hedera.com',
  previewnet: 'https://previewnet.mirrornode.hedera.com',
});
export const NETWORKS = Object.freeze(Object.keys(MIRRORS));
export const DEFAULT_MAX_PAGES = 20; // 20 × 100 messages: a bounded window, reported as such
// Mirror nodes answer 403 to a bare default agent (measured 4 Dec 2026); we name ourselves honestly instead of impersonating a browser.
export const USER_AGENT = 'ohana-hcs-anchor/0.1 (+https://opensourceorchestra.org)';
export const TOPIC_RE = /^\d+\.\d+\.\d+$/;
export const EXIT = Object.freeze({ ANCHORED: 0, NOT_FOUND: 10, AMBIGUOUS: 20, ERROR: 30 });
const B64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** The page a judge clicks: HashScan, the public explorer — https://hashscan.io/{network}/topic/{topicId}. Pattern as used in the Hashgraph Online HCS tutorial (https://hol.org/docs/tutorials/getting-started/submit-your-first-hcs-message/) and in published testnet projects; checked 5 Dec 2026 (see README "HashScan"). */
export function hashscanTopicUrl(network, topic) {
  assertNetwork(network);
  assertTopic(topic);
  return `https://hashscan.io/${network}/topic/${topic}`;
}
/** The raw mirror-node URL of one message (JSON, keyless). */
export function mirrorMessageUrl(network, topic, sequence) {
  assertNetwork(network);
  assertTopic(topic);
  if (!Number.isInteger(sequence) || sequence < 1) throw new AnchorError('bad_sequence', 'sequence must be an integer ≥ 1');
  return `${MIRRORS[network]}/api/v1/topics/${topic}/messages/${sequence}`;
}

export function assertNetwork(network) { if (!NETWORKS.includes(network)) throw new AnchorError('bad_network', `network must be one of ${NETWORKS.join(' | ')}`); }
export function assertTopic(topic) { if (typeof topic !== 'string' || !TOPIC_RE.test(topic)) throw new AnchorError('bad_topic', 'topic must look like 0.0.1234'); }

/** GET one mirror-node REST resource (JSON). Fails closed: anything but a 200 with a JSON object is an AnchorError. */
export async function mirrorGet(path, { network = 'mainnet', base = null, timeoutMs = 20_000, fetchImpl = globalThis.fetch } = {}) {
  if (base === null) assertNetwork(network);
  const root = (base ?? MIRRORS[network]).replace(/\/+$/, '');
  const url = `${root}${path}`;
  let res;
  try {
    res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
  } catch (e) {
    throw new AnchorError('mirror_unreachable', `mirror ${root} unreachable for ${path}: ${e?.name ?? 'error'}`);
  }
  if (res.status !== 200) throw new AnchorError('mirror_http', `mirror ${root} answered HTTP ${res.status} for ${path}`);
  let body;
  try { body = await res.json(); } catch { throw new AnchorError('mirror_bad_json', `mirror ${root} returned non-JSON for ${path}`); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AnchorError('mirror_bad_shape', `mirror ${root} returned a non-object for ${path}`);
  return body;
}

/**
 * Newest-first messages of one topic, following `links.next` for at most `maxPages` pages.
 * → { messages: [{ sequence_number, consensus_timestamp, payer_account_id, running_hash, raw: Buffer }], truncated, newest_seq, oldest_seq }
 * `truncated` is true when the page cap stopped us while the mirror still had more — a bounded scan must never be reported as the whole topic.
 */
export async function topicMessages(topic, { network = 'mainnet', base = null, limit = 100, maxPages = DEFAULT_MAX_PAGES, fetchImpl, timeoutMs } = {}) {
  assertTopic(topic);
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new AnchorError('bad_window', 'maxPages must be an integer ≥ 1');
  const out = [];
  let truncated = false;
  let path = `/api/v1/topics/${topic}/messages?limit=${limit}&order=desc`;
  for (let i = 0; i < maxPages; i++) {
    const page = await mirrorGet(path, { network, base, fetchImpl, timeoutMs });
    if (!Array.isArray(page.messages)) throw new AnchorError('mirror_bad_shape', 'mirror page has no messages array');
    for (const m of page.messages) {
      if (!m || typeof m !== 'object' || typeof m.message !== 'string' || !B64_RE.test(m.message)) continue; // an undecodable row is skipped, never fatal (the Python verifier does the same)
      out.push({ sequence_number: m.sequence_number, consensus_timestamp: m.consensus_timestamp, payer_account_id: m.payer_account_id, running_hash: m.running_hash, raw: Buffer.from(m.message, 'base64') });
    }
    const next = page.links && typeof page.links === 'object' ? page.links.next : null;
    if (!next || typeof next !== 'string') break;
    if (i === maxPages - 1) { truncated = true; break; }
    path = next.startsWith('/') ? next : `/${next.replace(/^\/+/, '')}`;
  }
  const seqs = out.map((m) => m.sequence_number).filter((s) => Number.isInteger(s));
  return { messages: out, truncated, newest_seq: seqs.length ? Math.max(...seqs) : null, oldest_seq: seqs.length ? Math.min(...seqs) : null };
}

const pick = (m) => ({ sequence_number: m.sequence_number, consensus_timestamp: m.consensus_timestamp, payer_account_id: m.payer_account_id, running_hash: m.running_hash });

/**
 * Find the anchor line for one digest in one topic. Same result shape as the Python verifier.
 * `secondBase`: a second mirror asked the same question; the consensus timestamps must agree by sequence number, else MIRRORS_DISAGREE (one lying mirror is the weakness of any keyless read).
 */
export async function verifyAnchor({ sha256, topic, kind = null, network = 'mainnet', base = null, secondBase = null, maxPages = DEFAULT_MAX_PAGES, fetchImpl, timeoutMs }) {
  if (typeof sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(sha256)) throw new AnchorError('bad_sha256', 'sha256 must be 64 hex characters');
  const digest = sha256.toLowerCase();
  const expected = kind ? buildAnchor(digest, kind) : null;
  const page = await topicMessages(topic, { network, base, maxPages, fetchImpl, timeoutMs });
  const hits = [];
  for (const m of page.messages) {
    const parsed = parseAnchor(m.raw);
    if (!parsed || parsed.sha256 !== digest) continue;
    if (kind && parsed.kind !== kind) continue;
    hits.push({ ...pick(m), kind: parsed.kind });
  }
  const verdict = hits.length ? (hits.length === 1 ? 'ANCHORED' : 'AMBIGUOUS') : (page.truncated ? 'NOT_FOUND_IN_WINDOW' : 'NOT_FOUND');
  const result = {
    verdict, topic_id: topic, network, sha256: digest, kind,
    scanned_messages: page.messages.length,
    scan_window: { truncated: page.truncated, newest_seq: page.newest_seq, oldest_seq: page.oldest_seq },
    anchors: hits,
    expected_bytes_ascii: expected ? expected.toString('ascii') : null,
    honest_note: 'an anchor proves the bytes existed at that consensus time; it does not prove authorship and it is not a backup of the payload',
  };
  if (secondBase && hits.length) {
    let other;
    try { other = (await topicMessages(topic, { network, base: secondBase, maxPages, fetchImpl, timeoutMs })).messages; } catch (e) { result.second_mirror = { error: `${e.code ?? 'error'}: ${e.message}` }; return result; }
    const otherHits = new Map();
    for (const m of other) { const p = parseAnchor(m.raw); if (p && p.sha256 === digest) otherHits.set(m.sequence_number, m.consensus_timestamp); }
    const agree = hits.every((h) => otherHits.get(h.sequence_number) === h.consensus_timestamp);
    result.second_mirror = { base: secondBase, agree, sequence_numbers_seen: [...otherHits.keys()].filter((k) => k !== null && k !== undefined).sort((a, b) => a - b) };
    if (!agree) result.verdict = 'MIRRORS_DISAGREE';
  }
  return result;
}

/** The process exit code of a verdict (the Python verifier's): 0 anchored · 10 not found (either kind) · 20 ambiguous · 30 anything else. */
export const verdictExit = (result) => ({ ANCHORED: EXIT.ANCHORED, NOT_FOUND: EXIT.NOT_FOUND, NOT_FOUND_IN_WINDOW: EXIT.NOT_FOUND, AMBIGUOUS: EXIT.AMBIGUOUS })[result?.verdict] ?? EXIT.ERROR;

/**
 * Compare a signed receipt chain with a topic: ONE bounded read of the topic, then every receipt's id is looked up.
 * `receipts` are already-verified receipt objects (verify the chain with packages/reserve's verifyReceiptLines and the owner key you trust FIRST; this function trusts nothing).
 * → { topic_id, network, scan_window, scanned_messages, receipts: [{ seq, type, id, verdict, anchor }], anchored, not_found, window_truncated }
 */
export async function compareChain(receipts, { topic, network = 'mainnet', base = null, maxPages = DEFAULT_MAX_PAGES, fetchImpl, timeoutMs }) {
  if (!Array.isArray(receipts)) throw new AnchorError('bad_chain', 'receipts must be an array');
  const page = await topicMessages(topic, { network, base, maxPages, fetchImpl, timeoutMs });
  const byDigest = new Map();
  for (const m of page.messages) { const p = parseAnchor(m.raw); if (p) { const l = byDigest.get(p.sha256) ?? []; l.push({ ...pick(m), kind: p.kind }); byDigest.set(p.sha256, l); } }
  const rows = receipts.map((r) => {
    const hits = (byDigest.get(String(r?.id).toLowerCase()) ?? []).filter((h) => h.kind === r.type);
    const verdict = hits.length ? (hits.length === 1 ? 'ANCHORED' : 'AMBIGUOUS') : (page.truncated ? 'NOT_FOUND_IN_WINDOW' : 'NOT_FOUND');
    return { seq: r?.seq ?? null, type: r?.type ?? null, id: r?.id ?? null, verdict, anchor: hits[0] ?? null };
  });
  return {
    topic_id: topic, network, scanned_messages: page.messages.length, window_truncated: page.truncated,
    scan_window: { truncated: page.truncated, newest_seq: page.newest_seq, oldest_seq: page.oldest_seq },
    receipts: rows, anchored: rows.filter((r) => r.verdict === 'ANCHORED').length, not_found: rows.filter((r) => r.verdict.startsWith('NOT_FOUND')).length,
  };
}
