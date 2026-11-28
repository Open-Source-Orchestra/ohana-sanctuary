// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The ONLY facilitator client that can reach a real network, and it is OFF by default (L16: no spend without a specific bless).
// `createHttpFacilitator({url})` returns an object whose verify/settle THROW LiveSettlementDisabled — without calling fetch —
// unless the owner passes `allowLive: true`. The hub/ask rail additionally refuses to be built around it without liveSettlement.
// Live settlement needs the owner's explicit approval and a funded TEST wallet; nothing in this kit turns it on by itself.

export class LiveSettlementDisabled extends Error {
  constructor(message = 'live settlement is OFF: pass allowLive:true (the owner\'s explicit approval) to talk to a real facilitator') { super(message); this.name = 'LiveSettlementDisabled'; }
}

export function createHttpFacilitator({ url, allowLive = false, fetchImpl, timeoutMs = 20000 } = {}) {
  let base;
  try { base = new URL(url); } catch { throw new TypeError('createHttpFacilitator: url must be a URL'); }
  const loopback = base.hostname === '127.0.0.1' || base.hostname === 'localhost';
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback)) throw new TypeError('createHttpFacilitator: https only (http on loopback for local tests)');
  if (base.username || base.password || base.search || base.hash) throw new TypeError('createHttpFacilitator: no credentials, query or fragment in the facilitator URL');
  const root = base.href.replace(/\/$/, '');
  const guard = () => { if (allowLive !== true) throw new LiveSettlementDisabled(); };
  async function post(path, body) {
    guard();
    const f = fetchImpl || globalThis.fetch;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await f(root + path, { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return await res.json();
    } finally { clearTimeout(timer); }
  }
  return {
    isMock: false,
    url: root,
    async supported() { guard(); const f = fetchImpl || globalThis.fetch; const res = await f(root + '/supported'); return res.json(); },
    verify: (paymentPayload, paymentRequirements) => post('/verify', { x402Version: paymentPayload && paymentPayload.x402Version, paymentPayload, paymentRequirements }),
    settle: (paymentPayload, paymentRequirements) => post('/settle', { x402Version: paymentPayload && paymentPayload.x402Version, paymentPayload, paymentRequirements }),
  };
}
