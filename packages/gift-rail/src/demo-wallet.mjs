// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// ⚠ SYNTHETIC ONLY — A FAKE WALLET FOR TESTS AND DEMOS. NOT FOR REAL FUNDS.
//
// This is the ONE file in the kit that contains signing code. It exists so the gift rail can be exercised end to end
// (connect → verify token → sign EIP-3009 → settle on a mock facilitator → receipt) without a real wallet and without a
// network. Its keys are derived from a public seed string; its chains are in-memory dictionaries; it never opens a socket.
// Nothing here can move real money, and the owner's real key is never involved (the kit never holds a key — L1/L2).
//
// Two things:
//   createSyntheticSigner(seed)  — deterministic secp256k1 signer (demo nonce = keccak(key‖hash‖counter), NOT RFC 6979)
//   createDemoWallet({...})      — an EIP-1193 provider (window.ethereum look-alike) with a tiny fake ledger and
//                                  behaviour switches for every refusal path (reject, wrong chain, token mismatch, …)
import { keccak256 } from './keccak.mjs';
import { bytesToBigInt, bigIntToBytes, bytesToHex, concat, hexToBytes, utf8 } from './bytes.mjs';
import { N, HALF_N, mulBase, invN, modN, publicKeyToAddressBytes } from './secp256k1.mjs';
import { toChecksumAddress } from './address.mjs';
import { hashTypedData, domainSeparator } from './eip712.mjs';
import { personalMessageHash } from './wallets.mjs';
import { selector, SIG, decodeTransferCalldata, encodeString, encodeUint, encodeBool } from './evm.mjs';

/** A deterministic signer from a PUBLIC seed string. Synthetic by construction: anyone can re-derive the key. */
export function createSyntheticSigner(seed) {
  const priv = bytesToBigInt(keccak256(utf8(seed)));
  if (priv < 1n || priv >= N) throw new Error('createSyntheticSigner: seed hashes outside the key range (pick another seed)');
  const pub = mulBase(priv);
  const address = toChecksumAddress(bytesToHex(publicKeyToAddressBytes(pub)));
  const priv32 = bigIntToBytes(priv, 32);
  function signDigest(hash32) {
    if (!(hash32 instanceof Uint8Array) || hash32.length !== 32) throw new Error('signDigest: need 32 bytes');
    const z = bytesToBigInt(hash32);
    for (let counter = 0; counter < 256; counter++) {
      const k = bytesToBigInt(keccak256(concat(priv32, hash32, Uint8Array.of(counter)))) % N;
      if (k === 0n) continue;
      const R = mulBase(k);
      const r = modN(R.x);
      if (r === 0n) continue;
      let s = modN(invN(k) * (z + r * priv));
      if (s === 0n) continue;
      let recid = Number(R.y & 1n);
      if (s > HALF_N) { s = N - s; recid ^= 1; }
      return bytesToHex(concat(bigIntToBytes(r, 32), bigIntToBytes(s, 32), Uint8Array.of(27 + recid)));
    }
    throw new Error('signDigest: no nonce found');
  }
  return {
    synthetic: true,
    seed,
    address,
    signDigest,
    personalSign: (message) => signDigest(personalMessageHash(message)),
    signTypedData: (typedData) => signDigest(hashTypedData(typedData)),
  };
}

const lc = (s) => String(s).toLowerCase();
const rpcError = (code, message) => Object.assign(new Error(message), { code });

/**
 * A fake EIP-1193 wallet.
 * @param {object} cfg
 * @param cfg.signer      createSyntheticSigner(...)
 * @param cfg.chainId     the chain the wallet starts on (number)
 * @param cfg.chains      { [chainId]: { name, nativeSymbol?, nativeBalance?: bigint, tokens: { [address]: TokenCfg } } }
 *        TokenCfg = { symbol, name, decimals, version?, domainName?, supply?, code?, balances?: {[addr]: bigint}, domainSeparator?: '0x…' }
 *        (omit `code` to get the default non-empty bytecode; set code:'0x' to simulate "no contract here")
 * @param cfg.behavior    switches: rejectConnect · rejectSign · rejectSend · ignoreSwitch · rejectAdd · noEthereum…
 *                        and three that MOVE the chain at a chosen moment (the visitor, another dapp or an auto-switching wallet — PAʻA GIFT-4):
 *                        moveBefore {method, to}        silently switch just BEFORE the first such request is handled
 *                        moveAfter  {method, to, sig?}  silently switch just AFTER the first such request is answered (sig: 'balanceOf' … narrows an eth_call)
 *                        flapAfter  {method, to, sig?}  announce a move to `to` and straight back (A→B→A): same chain afterwards, chainChanged fired twice
 */
export function createDemoWallet({ signer, chainId = 1, chains = {}, behavior = {} } = {}) {
  if (!signer || !signer.synthetic) throw new Error('createDemoWallet: needs a synthetic signer (this wallet never holds a real key)');
  const state = {
    chainId,
    connected: false,
    known: new Set(Object.keys(chains).map(Number).concat([chainId])),
    listeners: { chainChanged: [], accountsChanged: [], connect: [], disconnect: [] },
    tokenLedger: {},        // `${chainId}:${tokenLc}` → { [addrLc]: bigint }
    usedNonces: new Set(),  // `${chainId}:${tokenLc}:${authorizerLc}:${nonceLc}` (EIP-3009 authorizationState)
    native: {},             // `${chainId}:${addrLc}` → bigint
    txCounter: 0,
  };
  const calls = [];   // every request, for "nothing before the tap" assertions
  const signed = [];  // every typed-data / personal_sign payload the page asked us to sign
  const sent = [];    // every transaction the page asked us to send
  const added = [];   // every wallet_addEthereumChain param

  const chainCfg = (id) => chains[id] || null;
  const tokenCfg = (id, address) => {
    const c = chainCfg(id);
    if (!c || !c.tokens) return null;
    const key = Object.keys(c.tokens).find((a) => lc(a) === lc(address));
    return key ? { address: key, ...c.tokens[key] } : null;
  };
  const balKey = (id, tokenAddr) => `${id}:${lc(tokenAddr)}`;
  const tokenBalances = (id, tokenAddr) => {
    const k = balKey(id, tokenAddr);
    if (!state.tokenLedger[k]) {
      const t = tokenCfg(id, tokenAddr);
      state.tokenLedger[k] = Object.fromEntries(Object.entries((t && t.balances) || {}).map(([a, v]) => [lc(a), BigInt(v)]));
    }
    return state.tokenLedger[k];
  };
  const nativeBalance = (id, addr) => {
    const k = `${id}:${lc(addr)}`;
    if (state.native[k] === undefined) {
      const c = chainCfg(id);
      state.native[k] = lc(addr) === lc(signer.address) ? BigInt((c && c.nativeBalance) ?? (behavior.defaultNativeBalance ?? 10n ** 18n)) : 0n;
    }
    return state.native[k];
  };
  const emit = (ev, arg) => { for (const fn of [...state.listeners[ev]]) { try { fn(arg); } catch { /* listener errors never break the wallet */ } } };
  const hexChain = (id) => '0x' + Number(id).toString(16);

  function domainFor(id, t) {
    return { name: t.domainName ?? t.name, version: t.version ?? '2', chainId: id, verifyingContract: t.address };
  }

  // GIFT-4 test switches (see the header): each fires once
  const fired = new Set();
  const matches = (spec, method, params) => !!spec && spec.method === method && (!spec.sig || (method === 'eth_call' && String((params[0] || {}).data).startsWith(selector(SIG[spec.sig]))));
  const once = (name, spec, method, params) => { if (!matches(spec, method, params) || fired.has(name)) return false; fired.add(name); return true; };
  async function request(req) {
    const { method, params = [] } = req;
    if (once('moveBefore', behavior.moveBefore, method, params)) state.chainId = Number(behavior.moveBefore.to);
    const out = await handle(req);
    if (once('moveAfter', behavior.moveAfter, method, params)) state.chainId = Number(behavior.moveAfter.to);
    if (once('flapAfter', behavior.flapAfter, method, params)) { const was = state.chainId; state.chainId = Number(behavior.flapAfter.to); emit('chainChanged', hexChain(state.chainId)); state.chainId = was; emit('chainChanged', hexChain(was)); }
    return out;
  }

  async function handle({ method, params = [] }) {
    calls.push({ method, params: JSON.parse(JSON.stringify(params, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))) });
    switch (method) {
      case 'eth_requestAccounts': {
        if (behavior.rejectConnect) throw rpcError(4001, 'User rejected the request.');
        state.connected = true;
        return behavior.noAccounts ? [] : [signer.address];
      }
      case 'eth_accounts': return state.connected ? [signer.address] : [];
      case 'eth_chainId': return hexChain(state.chainId);
      case 'net_version': return String(state.chainId);
      case 'wallet_switchEthereumChain': {
        const id = Number(params[0] && params[0].chainId);
        if (behavior.ignoreSwitch) return null;          // a buggy wallet that says "ok" and stays put
        if (!state.known.has(id)) throw rpcError(4902, 'Unrecognized chain ID. Try adding the chain using wallet_addEthereumChain first.');
        if (behavior.rejectSwitch) throw rpcError(4001, 'User rejected the request.');
        if (id !== state.chainId) { state.chainId = id; emit('chainChanged', hexChain(id)); }
        return null;
      }
      case 'wallet_addEthereumChain': {
        if (behavior.rejectAdd) throw rpcError(4001, 'User rejected the request.');
        const p = params[0] || {};
        added.push(p);
        const id = Number(p.chainId);
        state.known.add(id);
        if (!behavior.ignoreSwitch && id !== state.chainId) { state.chainId = id; emit('chainChanged', hexChain(id)); }
        return null;
      }
      case 'eth_getBalance': return '0x' + nativeBalance(state.chainId, params[0]).toString(16);
      case 'eth_getCode': {
        const t = tokenCfg(state.chainId, params[0]);
        if (!t) return '0x';
        return t.code ?? '0x6080604052348015600f57600080fd5b50';
      }
      case 'eth_call': {
        const { to, data } = params[0] || {};
        const t = tokenCfg(state.chainId, to);
        if (!t) throw rpcError(-32000, 'execution reverted');
        const sel = String(data).slice(0, 10);
        const sig = (s) => selector(s) === sel;
        if (sig(SIG.symbol)) return encodeString(t.symbol);
        if (sig(SIG.name)) return encodeString(t.name);
        if (sig(SIG.decimals)) return encodeUint(t.decimals);
        if (sig(SIG.totalSupply)) return encodeUint(t.supply ?? 10n ** 12n);
        if (sig(SIG.version)) return encodeString(t.version ?? '2');
        if (sig(SIG.domainSeparator)) return t.domainSeparator ?? bytesToHex(domainSeparator(domainFor(state.chainId, t)));
        if (sig(SIG.balanceOf)) { const who = '0x' + String(data).slice(34, 74); return encodeUint(tokenBalances(state.chainId, to)[lc(who)] ?? 0n); }
        if (sig(SIG.authorizationState)) {
          const who = '0x' + String(data).slice(34, 74);
          const nonce = '0x' + String(data).slice(74, 138);
          return encodeBool(state.usedNonces.has(`${state.chainId}:${lc(to)}:${lc(who)}:${lc(nonce)}`));
        }
        throw rpcError(-32000, 'execution reverted');
      }
      case 'eth_signTypedData_v4': {
        if (!state.connected) throw rpcError(4100, 'The requested account has not been authorized by the user.');
        if (lc(params[0]) !== lc(signer.address)) throw rpcError(-32602, 'Invalid parameters: account mismatch');
        if (behavior.rejectSign) throw rpcError(4001, 'User rejected the request.');
        const typed = typeof params[1] === 'string' ? JSON.parse(params[1]) : params[1];
        if (typed.domain && typed.domain.chainId !== undefined && Number(typed.domain.chainId) !== state.chainId) {
          throw rpcError(-32602, `Provided chainId "${typed.domain.chainId}" must match the active chainId "${state.chainId}"`);
        }
        signed.push({ kind: 'typedData', typed, chainId: state.chainId });
        return signer.signTypedData(typed);
      }
      case 'personal_sign': {
        if (!state.connected) throw rpcError(4100, 'The requested account has not been authorized by the user.');
        if (behavior.rejectSign) throw rpcError(4001, 'User rejected the request.');
        const msg = new TextDecoder().decode(hexToBytes(params[0]));
        signed.push({ kind: 'personal_sign', message: msg });
        return signer.personalSign(msg);
      }
      case 'eth_sendTransaction': {
        if (!state.connected) throw rpcError(4100, 'The requested account has not been authorized by the user.');
        if (behavior.rejectSend) throw rpcError(4001, 'User rejected the request.');
        const tx = params[0] || {};
        if (lc(tx.from) !== lc(signer.address)) throw rpcError(-32602, 'Invalid parameters: from mismatch');
        if (tx.chainId !== undefined && Number(tx.chainId) !== state.chainId) throw rpcError(-32602, 'chainId mismatch');
        sent.push({ tx: JSON.parse(JSON.stringify(tx)), chainId: state.chainId });
        const t = tx.to ? tokenCfg(state.chainId, tx.to) : null;
        if (t) {
          const dec = decodeTransferCalldata(tx.data || '0x');
          if (!dec) throw rpcError(-32000, 'execution reverted: unsupported call');
          const bal = tokenBalances(state.chainId, tx.to);
          if ((bal[lc(signer.address)] ?? 0n) < dec.amount) throw rpcError(-32000, 'execution reverted: ERC20: transfer amount exceeds balance');
          bal[lc(signer.address)] = (bal[lc(signer.address)] ?? 0n) - dec.amount;
          bal[dec.to] = (bal[dec.to] ?? 0n) + dec.amount;
        } else if (tx.value && tx.to) {
          const v = BigInt(tx.value);
          if (nativeBalance(state.chainId, signer.address) < v) throw rpcError(-32000, 'insufficient funds for gas * price + value');
          state.native[`${state.chainId}:${lc(signer.address)}`] = nativeBalance(state.chainId, signer.address) - v;
          state.native[`${state.chainId}:${lc(tx.to)}`] = nativeBalance(state.chainId, tx.to) + v;
        }
        state.txCounter++;
        return bytesToHex(keccak256(utf8('demo-tx:' + state.chainId + ':' + state.txCounter + ':' + JSON.stringify(tx))));
      }
      case 'eth_getTransactionReceipt': return { transactionHash: params[0], status: '0x1', blockNumber: '0x1', synthetic: true };
      default: throw rpcError(4200, `The Provider does not support the requested method: ${method}`);
    }
  }

  const provider = {
    isDemoWallet: true,
    request,
    on(ev, fn) { if (state.listeners[ev]) state.listeners[ev].push(fn); return provider; },
    removeListener(ev, fn) { if (state.listeners[ev]) state.listeners[ev] = state.listeners[ev].filter((f) => f !== fn); return provider; },
    // ---- test/demo inspection (a real wallet has none of these) ----
    calls, signed, sent, added,
    get chainId() { return state.chainId; },
    get address() { return signer.address; },
    /** mark an EIP-3009 nonce as spent (the demo facilitator calls this when it "settles") */
    spendNonce(id, token, authorizer, nonce) { state.usedNonces.add(`${id}:${lc(token)}:${lc(authorizer)}:${lc(nonce)}`); },
    /** demo/test hook: change chain WITHOUT firing chainChanged (a wallet that forgets to tell the page) */
    moveChainSilently(id) { state.chainId = Number(id); },
    tokenBalance: (id, token, who) => tokenBalances(id, token)[lc(who)] ?? 0n,
    nativeBalanceOf: (id, who) => nativeBalance(id, who),
  };
  return provider;
}

