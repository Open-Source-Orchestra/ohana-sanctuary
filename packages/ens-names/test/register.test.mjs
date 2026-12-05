// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Unsigned calldata for the owner's wallet: golden vectors decoded by an INDEPENDENT decoder (hand-sliced words, not the encoder), the dry run says what the wallet
// will show, value is always 0, no key is ever touched, nothing of the ʻohana is in a fork's defaults (L21), and mutation twins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planSteward, planRecordsV2, multicallV2, dryRunText, walletView, setSubnodeRecordV1, setTextV1, setAddrV1, setTextV2, setAddressV2, registerV2, defaultContext } from '../src/register.mjs';
import { namehash, labelhash, dnsEncode } from '../src/names.mjs';
import { LEGACY_REGISTRY, SIG, KEYS, CHAIN_ID } from '../src/contracts.mjs';
import { selector } from '../src/abi.mjs';

// synthetic addresses with valid EIP-55 checksums (the test computes them from byte patterns; nobody's wallet)
import { toChecksumAddress } from '../../gift-rail/src/address.mjs';
const A = (b) => toChecksumAddress('0x' + b.repeat(20));
const OWNER = A('a1'); const AGENT = A('b2'); const RESOLVER = A('c3'); const SUBREG = A('d4');   // letters inside, so that lower-case really differs from the checksum form
const frag = (...p) => p.join('');

/** An independent decoder: slices 32-byte words by hand (no shared code with src/abi.mjs). */
function words(data) { const body = data.slice(10); const out = []; for (let i = 0; i < body.length; i += 64) out.push(body.slice(i, i + 64)); return { sel: data.slice(0, 10), w: out }; }
const asAddr = (w) => toChecksumAddress('0x' + w.slice(24));
const asNum = (w) => BigInt('0x' + w);
const dynString = (w, at) => { const off = Number(asNum(w[at])) / 32; const len = Number(asNum(w[off])); return Buffer.from(w.slice(off + 1).join('').slice(0, len * 2), 'hex').toString('utf8'); };
const dynBytes = (w, at) => { const off = Number(asNum(w[at])) / 32; const len = Number(asNum(w[off])); return '0x' + w.slice(off + 1).join('').slice(0, len * 2); };

test('v1 · setSubnodeRecord on the ENS registry: golden words (parent node · labelhash · owner · resolver · ttl), decoded by hand', () => {
  const s = setSubnodeRecordV1({ name: 'aria.example.eth', agentOwner: AGENT, resolver: RESOLVER, ttl: 0n });
  assert.equal(s.to, LEGACY_REGISTRY); assert.equal(s.value, '0x0'); assert.equal(s.chainId, CHAIN_ID);
  const { sel, w } = words(s.data);
  assert.equal(sel, selector(SIG.setSubnodeRecord)); assert.equal(sel, '0x5ef2c7f0');
  assert.equal(w.length, 5);
  assert.equal('0x' + w[0], namehash('example.eth'));
  assert.equal('0x' + w[1], labelhash('aria'));
  assert.equal(asAddr(w[2]), AGENT); assert.equal(asAddr(w[3]), RESOLVER); assert.equal(asNum(w[4]), 0n);
  // golden: the full calldata is deterministic
  assert.equal(s.data, '0x5ef2c7f0' + namehash('example.eth').slice(2) + labelhash('aria').slice(2) + '0'.repeat(24) + AGENT.slice(2).toLowerCase() + '0'.repeat(24) + RESOLVER.slice(2).toLowerCase() + '0'.repeat(64));
  assert.match(walletView(s), /^setSubnodeRecord\(node 0x/);
});

test('v1 · setText / setAddr on the configured resolver (node-based): golden words', () => {
  const t = setTextV1({ name: 'aria.example.eth', key: KEYS.context, value: 'I am a machine.', resolver: RESOLVER });
  assert.equal(t.to, RESOLVER);
  const { sel, w } = words(t.data);
  assert.equal(sel, '0x10f13a8c');
  assert.equal('0x' + w[0], namehash('aria.example.eth'));
  assert.equal(dynString(w, 1), 'agent-context'); assert.equal(dynString(w, 2), 'I am a machine.');
  assert.equal(walletView(t), 'setText(node ' + namehash('aria.example.eth').slice(0, 10) + '…, "agent-context", "I am a machine.")');
  const a = setAddrV1({ name: 'aria.example.eth', address: AGENT, resolver: RESOLVER });
  const d = words(a.data);
  assert.equal(d.sel, '0xd5fa2b00'); assert.equal('0x' + d.w[0], namehash('aria.example.eth')); assert.equal(asAddr(d.w[1]), AGENT);
});

test('v2 · setText / setAddress on a Permissioned Resolver take the DNS-ENCODED name, not a node (the docs: "Setters take the DNS-encoded name")', () => {
  const t = setTextV2({ name: 'aria.example.eth', key: KEYS.endpoint('web'), value: 'https://aria.example.org', resolver: RESOLVER });
  const { sel, w } = words(t.data);
  assert.equal(sel, '0xc7279f88');
  assert.equal(dynBytes(w, 0), dnsEncode('aria.example.eth'));
  assert.equal(dynBytes(w, 0), '0x04617269610765786d706c650365746800'.replace('0765786d706c65', '076578616d706c65'));
  assert.equal(dynString(w, 1), 'agent-endpoint[web]'); assert.equal(dynString(w, 2), 'https://aria.example.org');
  assert.equal(walletView(t), 'setText(name aria.example.eth, "agent-endpoint[web]", "https://aria.example.org")');
  const a = setAddressV2({ name: 'aria.example.eth', address: AGENT, resolver: RESOLVER });
  const d = words(a.data);
  assert.equal(d.sel, '0xb4436dde'); assert.equal(dynBytes(d.w, 0), dnsEncode('aria.example.eth')); assert.equal(asNum(d.w[1]), 60n); assert.equal(dynBytes(d.w, 2).toLowerCase(), AGENT.toLowerCase());
  // a v2 subname is register() on the PARENT's subregistry; roles and expiry are the caller's verified values, never guessed
  const r = registerV2({ name: 'aria.example.eth', agentOwner: AGENT, subregistry: SUBREG, resolver: RESOLVER, roleBitmap: 7n, expiry: 1_900_000_000n });
  const e = words(r.data);
  assert.equal(r.to, SUBREG); assert.equal(e.sel, selector(SIG.registerV2)); assert.equal(dynString(e.w, 0), 'aria'); assert.equal(asAddr(e.w[1]), AGENT); assert.equal(asNum(e.w[2]), 0n); assert.equal(asAddr(e.w[3]), RESOLVER); assert.equal(asNum(e.w[4]), 7n); assert.equal(asNum(e.w[5]), 1_900_000_000n);
  assert.throws(() => registerV2({ name: 'aria.example.eth', agentOwner: AGENT, subregistry: SUBREG, resolver: RESOLVER, expiry: 1n }), /roleBitmap/);
  assert.throws(() => registerV2({ name: 'aria.example.eth', agentOwner: AGENT, subregistry: SUBREG, resolver: RESOLVER, roleBitmap: 1n }), /expiry/);
});

test('planSteward: create → address → records; every step value 0 on chain 1; the dry run names the signer (the owner\'s wallet) and never says "sent"', () => {
  const plan = planSteward({ name: 'Aria.Example.eth', version: 'v1', agentOwner: OWNER, agentAddress: AGENT, resolver: RESOLVER, web: 'https://aria.example.org', records: { description: 'a door steward' } });
  assert.equal(plan.name, 'aria.example.eth'); assert.equal(plan.agent, 'aria'); assert.equal(plan.owner, 'example.eth');
  assert.deepEqual(plan.steps.map((s) => s.data.slice(0, 10)), ['0x5ef2c7f0', '0xd5fa2b00', '0x10f13a8c', '0x10f13a8c', '0x10f13a8c']);
  assert.ok(plan.steps.every((s) => s.value === '0x0' && s.chainId === 1));
  const txt = dryRunText(plan);
  assert.match(txt, /^DRY RUN — 5 unsigned transaction\(s\) for aria\.example\.eth/);
  assert.match(txt, /Signer: the owner of example\.eth \(their wallet; this kit holds no key\)/);
  assert.match(txt, /Nothing is sent by this tool/);
  assert.match(txt, /Read the resolver again right before signing/);
  assert.doesNotMatch(txt, /\b(?:was|were|has been|have been) (?:sent|signed|broadcast)\b|broadcast|signed by the kit/);
  for (const s of plan.steps) assert.match(txt, new RegExp('wallet check: ' + walletView(s).slice(0, 12).replace(/[()]/g, '\\$&')));
  // the records: agent-context (machine), agent-endpoint[web], description
  const texts = plan.steps.slice(2).map((s) => walletView(s));
  assert.ok(texts.some((t) => t.includes('"agent-context"') && /machine/.test(t)), texts.join('\n'));
  assert.ok(texts.some((t) => t.includes('"agent-endpoint[web]", "https://aria.example.org"')));
  assert.ok(texts.some((t) => t.includes('"description", "a door steward"')));
  // create: false skips the subname step
  assert.equal(planSteward({ name: 'aria.example.eth', version: 'v1', agentOwner: OWNER, resolver: RESOLVER, create: false }).steps[0].data.slice(0, 10), '0x10f13a8c');
  // v2 path needs the subregistry, roles and expiry — refused without them, never guessed
  assert.throws(() => planSteward({ name: 'aria.example.eth', version: 'v2', agentOwner: OWNER, resolver: RESOLVER, subregistry: SUBREG }), /roleBitmap/);
  const v2 = planSteward({ name: 'aria.example.eth', version: 'v2', agentOwner: OWNER, agentAddress: AGENT, resolver: RESOLVER, subregistry: SUBREG, roleBitmap: 1n, expiry: 1_900_000_000n });
  assert.deepEqual(v2.steps.map((s) => s.data.slice(0, 10)), [selector(SIG.registerV2), '0xb4436dde', '0xc7279f88']);
  assert.match(dryRunText(v2), /ENSv2 path: role bitmap and expiry are yours to verify/);
});

test('fail closed: addresses must carry their EIP-55 checksum (lower-case carries none); records refuse control and bidi characters; empty records are refused', () => {
  assert.throws(() => setAddrV1({ name: 'aria.example.eth', address: AGENT.toLowerCase(), resolver: RESOLVER }), /EIP-55/);
  assert.throws(() => setTextV1({ name: 'aria.example.eth', key: 'x', value: 'y', resolver: RESOLVER.toLowerCase() }), /EIP-55/);
  assert.throws(() => planSteward({ name: 'aria.example.eth', agentOwner: OWNER, resolver: RESOLVER, records: { description: 'a\u202eb' } }), /bidi/);
  assert.throws(() => planSteward({ name: 'aria.example.eth', agentOwner: OWNER, resolver: RESOLVER, records: { description: '' } }), /non-empty/);
  assert.throws(() => planSteward({ name: 'example.eth', agentOwner: OWNER, resolver: RESOLVER }), /three labels/);
});

test('L21 · nothing of the ʻohana in a fork\'s defaults: the default context names the fork\'s agent and owner only; no address, no name of ours, no key anywhere in the module', async () => {
  const ctx = defaultContext({ agent: 'aria', owner: 'example.eth', web: 'https://aria.example.org' });
  assert.match(ctx, /^aria is an AI agent — a machine, and it says so/);
  assert.match(ctx, /this name holds no funds/);
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../src/register.mjs', import.meta.url), 'utf8') + fs.readFileSync(new URL('../src/contracts.mjs', import.meta.url), 'utf8'));
  for (const needle of [frag('osoartist', '.eth'), frag('0x2596', '5899f4600b3a'), 'shakaleikaumaka.com']) assert.ok(!src.toLowerCase().includes(needle), 'the originator is not in the module: ' + needle.slice(0, 6));
  assert.ok(!/privateKey|signTransaction|eth_sendTransaction|eth_sendRawTransaction/.test(src), 'no signing or sending code path');
});

test('MUTATION twins: a setter encoded with a namehash where ENSv2 wants the DNS name, and a ttl word dropped, are caught by the by-hand decoder', () => {
  const t = setTextV2({ name: 'aria.example.eth', key: 'k', value: 'v', resolver: RESOLVER });
  const mutated = '0xc7279f88' + namehash('aria.example.eth').slice(2) + t.data.slice(74);   // a node where bytes should be
  let got; try { got = dynBytes(words(mutated).w, 0); } catch { got = 'malformed (the by-hand decoder cannot even read it)'; }
  assert.notEqual(got, dnsEncode('aria.example.eth'));
  const s = setSubnodeRecordV1({ name: 'aria.example.eth', agentOwner: AGENT, resolver: RESOLVER });
  const short = s.data.slice(0, -64);
  assert.notEqual(words(short).w.length, 5);
  assert.equal(words(s.data).w.length, 5);
  assert.equal(walletView({ data: '0x12345678' }), 'unknown calldata — do not sign');
});

test('v2-records · ONE multicall on the owner\'s own resolver (no token): inner calls sliced by hand — setAddress coin 60, the default EVM address 0x80000000, setText — value 0; the dry run says there is no token', () => {
  const p = planRecordsV2({ name: 'aria.example.eth', resolver: RESOLVER, agentAddress: AGENT, defaultEvm: true, web: 'https://aria.example.org', records: { description: 'a door steward' } });
  assert.equal(p.version, 'v2-records'); assert.equal(p.steps.length, 1);
  const m = p.steps[0];
  assert.equal(m.to, RESOLVER); assert.equal(m.value, '0x0'); assert.equal(m.chainId, CHAIN_ID);
  assert.equal(m.data.slice(0, 10), selector(SIG.multicall)); assert.equal(selector(SIG.multicall), '0xac9650d8');
  // by hand: word 0 = offset of the bytes[] (0x20) · word 1 = its length · then one offset per item (relative to word 2) · each item = length word + bytes
  const { w } = words(m.data);
  assert.equal(asNum(w[0]), 32n);
  const n = Number(asNum(w[1])); assert.equal(n, 5); assert.equal(n, p.inner.length);
  const items = []; for (let k = 0; k < n; k++) { const at = Number(asNum(w[2 + k])) / 32 + 2; const len = Number(asNum(w[at])); items.push('0x' + w.slice(at + 1).join('').slice(0, len * 2)); }
  assert.deepEqual(items, p.inner.map((s) => s.data));
  const a0 = words(items[0]); const a1 = words(items[1]);
  assert.equal(a0.sel, '0xb4436dde'); assert.equal(asNum(a0.w[1]), 60n); assert.equal(dynBytes(a0.w, 2).toLowerCase(), AGENT.toLowerCase());
  assert.equal(a1.sel, '0xb4436dde'); assert.equal(asNum(a1.w[1]), 0x80000000n); assert.equal(dynBytes(a1.w, 0), dnsEncode('aria.example.eth'));
  assert.ok(items.slice(2).every((d) => d.slice(0, 10) === '0xc7279f88'));
  assert.deepEqual(items.slice(2).map((d) => dynString(words(d).w, 1)).sort(), ['agent-context', 'agent-endpoint[web]', 'description']);
  assert.match(walletView(m), /^multicall of 5: \[1\] setAddress\(name aria\.example\.eth, coinType 60, /);
  const txt = dryRunText(p);
  assert.match(txt, /^DRY RUN — 1 unsigned transaction\(s\) for aria\.example\.eth \(chain 1, path v2-records\)/);
  assert.match(txt, /no subname token and no owner of its own/);
  assert.doesNotMatch(txt, /\b(?:was|were|has been|have been) (?:sent|signed|broadcast)\b/);
  // fail closed: a call for another contract cannot join the batch; an empty batch is refused; without defaultEvm there is one address only
  assert.throws(() => multicallV2({ resolver: RESOLVER, steps: [setTextV2({ name: 'aria.example.eth', key: 'k', value: 'v', resolver: SUBREG })] }), /ONE resolver/);
  assert.throws(() => multicallV2({ resolver: RESOLVER, steps: [] }), /at least one/);
  assert.equal(planRecordsV2({ name: 'aria.example.eth', resolver: RESOLVER, agentAddress: AGENT }).inner.filter((s) => s.data.startsWith('0xb4436dde')).length, 1);
  assert.throws(() => planRecordsV2({ name: 'aria.example.eth', resolver: RESOLVER.toLowerCase(), agentAddress: AGENT }), /EIP-55/);
});

test('rpc · the read-only allowlist widens only to READ methods (tools/simulate-write.mjs): a send or sign method is refused when the transport is built; the default stays eth_call / eth_blockNumber / eth_chainId', async () => {
  const { liveTransport, SIMULATION_READ_METHODS, READ_ONLY_METHODS } = await import('../src/rpc.mjs');
  for (const m of ['eth_sendRawTransaction', 'eth_sendTransaction', 'eth_sign', 'personal_sign', 'eth_signTypedData_v4']) assert.throws(() => liveTransport({ allow: [...READ_ONLY_METHODS, m] }), /only read-only methods/);
  assert.ok(!SIMULATION_READ_METHODS.some((m) => /send|sign|account|personal|unlock/i.test(m)));
  const t = liveTransport({ fetchImpl: async () => { throw new Error('no network in tests'); } });
  await assert.rejects(() => t('https://rpc.invalid', 'eth_estimateGas', [{}]), /not on the read-only allowlist/);
});
