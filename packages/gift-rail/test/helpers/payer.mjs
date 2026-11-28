// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Test helper: an AGENT payer (a synthetic key) that answers an accepts[] entry the way an x402 client does —
// sign an EIP-3009 authorization, wrap it in the wire payload, base64 it for PAYMENT-SIGNATURE. Synthetic keys only.
import { randomBytes } from 'node:crypto';
import { buildTransferWithAuthorizationTypedData } from '../../src/eip712.mjs';
import { makeAuthorization, toWirePayload, toWireRequirements, v1AliasMap } from '../../src/x402.mjs';
import { toBase64, bytesToHex } from '../../src/bytes.mjs';
import { loadRegistry } from '../../src/registry-node.mjs';
import { createMockFacilitator } from '../../src/mock-facilitator.mjs';
import { verifyOwnerManifest, resolveRecipients } from '../../src/wallets.mjs';
import { signedManifest, forkOwner } from './synthetic.mjs';

export const nonce32 = () => bytesToHex(randomBytes(32));

export const REGISTRY = loadRegistry();

/** a verified fork owner (stranger to the ʻohana) for https://fork.example */
export function forkRecipients(origin = 'https://fork.example', signer = forkOwner(), extraWallets = {}) {
  const manifest = signedManifest({ signer, origin, artist: 'Fork Artist', extraWallets });
  const v = verifyOwnerManifest(manifest, { origin });
  if (!v.ok) throw new Error('test setup: synthetic manifest must verify: ' + v.reasons);
  return { recipients: resolveRecipients(v), manifest, signer, origin };
}

/** sign an authorization for accepts[] entry `accept`; returns { header, payload, authorization, signature } */
export function pay({ signer, accept, nowMs = Date.now(), nonce = nonce32(), version = 2, paymentId, timeoutSec = 300, amount, registry = REGISTRY, to }) {
  const row = registry.chains.find((c) => c.caip2 === accept.network);
  const token = row.tokens.find((t) => t.address.toLowerCase() === accept.asset.toLowerCase());
  const auth = makeAuthorization({ from: signer.address, to: to || accept.payTo, amount: amount ?? accept.amount, nowSec: nowMs / 1000, timeoutSec, nonce });
  const typed = buildTransferWithAuthorizationTypedData({ domain: { name: token.eip712.name, version: token.eip712.version, chainId: row.chain_id, verifyingContract: token.address }, message: auth });
  const signature = signer.signTypedData(typed);
  const v1Network = Object.entries(v1AliasMap(registry)).find(([, caip]) => caip === accept.network)?.[0];
  const payload = toWirePayload({ version, entry: accept, authorization: auth, signature, v1Network, paymentId, resource: { url: accept.resource || 'https://fork.example/ask', description: 'test', mimeType: 'application/json' } });
  return { header: toBase64(JSON.stringify(payload)), payload, authorization: auth, signature, requirements: toWireRequirements(accept, { version, v1Network }) };
}

export function mockWorld({ now = () => Date.now(), registry = REGISTRY } = {}) {
  const facilitator = createMockFacilitator({ registry, now });
  return { facilitator, registry };
}
