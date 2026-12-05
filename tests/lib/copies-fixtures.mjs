// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Synthetic proof files for the library's 🌊 network copies (lane library-copies, 5–6 Dec 2026): the SHAPES that the copy driver
// (tools/sanctuary-copy.mjs: `{ written_at, network, …out }`) and the hcs-anchor CLI (`anchor --json` / `verify --json`) write, filled with
// made-up references — sha-256 of fixed synthetic strings. Nothing here was ever on any network; the times are fixed so the output is byte-stable.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pieceCidOf } from '../../packages/reserve/src/piece-cid.mjs';
import { cidOfBytes } from '../../packages/reserve/src/cid.mjs';

export const sha = (s) => createHash('sha256').update(s).digest('hex');
export const GATEWAY = 'https://api.gateway.ethswarm.org';
export const TOPIC_MAIN = '0.0.9000001';  // made up — not a real topic
export const TOPIC_TEST = '0.0.9000002';  // made up — not a real topic
const AGENT = 'synthetic-agent-ref-0001';
const CAPSULE = 'syn-capsule-0001';
/** the driver writes its index as JSON.stringify(x, null, 1) + '\n' (tools/sanctuary-copy.mjs) */
export const indexText = (x) => JSON.stringify(x, null, 1) + '\n';

export function swarmBundleIndex() {
  const tar = Buffer.from('synthetic public tar — no memory, no person');
  const reference = sha('synthetic swarm bundle reference');
  return { written_at: '2026-12-06T02:41:07.512Z', network: 'swarm', reference, sha256: sha(tar), cid: cidOfBytes(tar).cid, bytes: 18944, files: 12, manifest_sha256: sha('synthetic file list'),
    proof: { reference, retrievable: true, gateway: GATEWAY, tries: 2, repushed: 1 } };
}

function capsuleObjects() {
  const base = `capsules/${AGENT}/000001-${CAPSULE}`;
  return ['capsule.json', 'capsule.sig', `chunks/${sha('c1')}.chunk`, `chunks/${sha('c2')}.chunk`, 'manifest.enc'].sort().map((p, i) => {
    const bytes = Buffer.alloc([700, 64, 16384, 9216, 512][i] ?? 300, i + 1);
    return { path: `${base}/${p}`, bytes };
  });
}

export function swarmCapsuleIndex() {
  const objs = capsuleObjects();
  const copies = objs.map((o) => ({ path: o.path, reference: sha(`swarm ${o.path}`), cid: cidOfBytes(o.bytes).cid, bytes: o.bytes.length }));
  return { written_at: '2026-12-06T02:58:31.004Z', network: 'swarm', capsule_id: CAPSULE, objects: copies.length, bytes: copies.reduce((a, c) => a + c.bytes, 0), copies, proofs: copies.length, verified_from: GATEWAY };
}

export function filecoinCapsuleIndex(extra = {}) {
  const objs = capsuleObjects();
  const copies = objs.map((o) => ({ path: o.path, pieceCid: pieceCidOf(o.bytes.length < 127 ? Buffer.concat([o.bytes, Buffer.alloc(127 - o.bytes.length)]) : o.bytes), cid: cidOfBytes(o.bytes).cid, bytes: o.bytes.length }));
  return { written_at: '2026-12-06T03:20:12.250Z', network: 'filecoin', chain: 'mainnet', capsule_id: CAPSULE, objects: copies.length, bytes: copies.reduce((a, c) => a + c.bytes, 0), copies, ...extra };
}

/** `ohana-anchor anchor --json` (a live submit) for one sha-256 */
export function anchorResult({ network, topic, sequence, digest, kind = 'copy', consensus = '1796526072.123456789' }) {
  const ascii = `ohatag/0.1 ${kind} sha256:${digest}`;
  return { dry_run: false, action: 'anchor', network, topic, bytes_ascii: ascii, bytes_base64: Buffer.from(ascii).toString('base64'), bytes_length: ascii.length, operator_account: '0.0.9999999',
    hashscan: `https://hashscan.io/${network}/topic/${topic}`, fee: 'the network fee of one TopicMessageSubmitTransaction, paid by the operator account in HBAR',
    sequence, status: 'SUCCESS', transaction_id: '0.0.9999999-1796526070-000000000' /* the mirror's dash form of a transaction id (payer-seconds-nanos) */, running_hash: sha('running'), consensus_timestamp: consensus, mirror_url: `https://${network}.mirrornode.hedera.com/api/v1/topics/${topic}/messages/${sequence}` };
}

/** `ohana-anchor verify --json` with verdict ANCHORED */
export function verifyResult({ network, topic, sequence, digest, kind = 'copy', consensus = '1796525045.000000001' }) {
  return { verdict: 'ANCHORED', topic_id: topic, network, sha256: digest, kind, scanned_messages: 3, window_truncated: false, scan_window: { truncated: false, newest_seq: sequence, oldest_seq: 1 },
    anchors: [{ sequence_number: sequence, consensus_timestamp: consensus, payer_account_id: '0.0.9999999', running_hash: sha('rh') }] };
}

/**
 * Write the three index files + two anchor files into `dir`:
 *   swarm bundle (public, mainnet) ← anchored on Hedera TESTNET (verify --json over its tar's sha-256)
 *   swarm capsule (synthetic, mainnet) ← anchored on Hedera MAINNET (anchor --json over its index file)
 *   filecoin capsule (synthetic, mainnet) ← no anchor
 */
export function writeFixtures(dir) {
  const p = (n) => join(dir, n);
  const sb = swarmBundleIndex(); const sc = swarmCapsuleIndex(); const fc = filecoinCapsuleIndex();
  writeFileSync(p('swarm-bundle.index.json'), indexText(sb));
  writeFileSync(p('swarm-capsule.index.json'), indexText(sc));
  writeFileSync(p('filecoin-capsule.index.json'), indexText(fc));
  const scDigest = sha(indexText(sc));
  writeFileSync(p('anchor-mainnet.json'), JSON.stringify(anchorResult({ network: 'mainnet', topic: TOPIC_MAIN, sequence: 3, digest: scDigest }), null, 2) + '\n');
  writeFileSync(p('verify-testnet.json'), JSON.stringify(verifyResult({ network: 'testnet', topic: TOPIC_TEST, sequence: 7, digest: sb.sha256 }), null, 2) + '\n');
  writeFileSync(p('swarm-capsule.index.json.partial.json'), indexText({ written_at: '2026-12-06T02:50:00.000Z', network: 'swarm', status: 'UNPROVEN — the run failed; these were pushed but not proven retrievable', error: 'NOT RETRIEVABLE', pushed_references: [sha('x')], index: {} }));
  return { swarmBundle: p('swarm-bundle.index.json'), swarmCapsule: p('swarm-capsule.index.json'), filecoinCapsule: p('filecoin-capsule.index.json'),
    anchorMainnet: p('anchor-mainnet.json'), verifyTestnet: p('verify-testnet.json'), partial: p('swarm-capsule.index.json.partial.json'), sb, sc, fc, scDigest };
}
