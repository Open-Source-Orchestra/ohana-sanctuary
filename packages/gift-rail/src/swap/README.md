<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# 🦄 swap — any token gifted on Base becomes USDC and lands wallet → wallet, split 96.3 / 3.69 / 0.01

A stranger — human or agent — gifts ETH on Base. Inside **one transaction that their own wallet signs**, Uniswap's Universal Router wraps it, swaps
it to USDC and pays three addresses the door owner configured: **96.3 % to the artist · 3.69 % to the steward · 0.01 % to the even gift**. The kit
**quotes and builds**; the wallet signs; nothing of ours is in the path and nothing is held (laws L1, L16 as amended, L21). Machines wrote this
lane in the ETHGlobal Agentic Markets event week (5 Dec 2026) and say so.

## What is proven (offline tests in `test/swap.test.mjs`, a live read behind `OHANA_LIVE=1`)

| file | what | proof |
|---|---|---|
| `addresses.mjs` | QuoterV2 · Universal Router (the `UniversalRouterV2` deployment, tag 2.0.0) · Permit2 · WETH · USDC on Base, each with the publisher's URL beside it | every literal is EIP-55 and cited; a test reads the file |
| `abi.mjs` | a small ABI encoder (`address` · `uintN` · `bool` · `bytes` · `bytes[]`), command bytes from `Commands.sol` @ 2.0.0, v3 path packing | selectors derived with keccak: `execute` = `0x3593564c`, `quoteExactInputSingle` = `0xc6a5026a` |
| `quote.mjs` | `quoteExactInputSingle` through **two or more sources that must agree** at the same explicit block; `eth_chainId` · `eth_blockNumber` · `eth_call` only; browser-like User-Agent | recorded fixture replays offline; a liar source ⇒ `quotes_disagree`; one source ⇒ `too_few_sources`; mutation twin |
| `split.mjs` | the split as the router computes it (see below); an independent checker | a seeded sweep of random amounts (the test says how many) sums exactly; the spec's literal `369` is caught |
| `build.mjs` | unsigned `{ to, data, value }` for `execute(bytes,bytes[],uint256)`; `preview` lines = what the wallet will say | golden vector decoded by an independent decoder; mutation twins (369 bips · allow-revert sweep) |
| `ledger.mjs` | the public row `{tx, tokenIn, amountIn, usdcOut, splits, payees, block, network, mock, ens?}` → canonical JSON → SHA-256 → `ohatag/0.1 gift sha256:<64 hex>` (one ASCII line ≤ 128 bytes; the Hedera lane anchors it). `network` is `eip155:<chainId>`; `mock` is bound to the mock tx prefix (`0x6d6f636b`, ASCII "mock"): a stand-in settlement cannot be written as real, nor a real one as mock | shape, determinism, refusals; `swap-honesty.test.mjs` + mutation twin |
| `ens-row.mjs` | a read-only ENS name on the row (ʻohana review 5 Dec 2026): `ensForRow(resolution, payTo)` takes a `packages/ens-names` resolution (two RPCs that must agree) and the door's configured artist payee; the name goes on the row with its address and both block numbers, or the row is REFUSED — a disagreement, an unavailable RPC, a name that holds nothing, or a name that resolves elsewhere than the pay-to never yields a blank, it yields no row | recorded fixture replayed offline; every refusal; mutation twin |
| `../../tools/swap-quote.mjs` | the only networked piece: a read-only live quote, recorded to `test/fixtures/swap-quote-recorded.json`, evidence to `registry/EVIDENCE-swap.md` | `registry/EVIDENCE-swap.md` carries the block number from the response |

### The command stream (native ETH)

```
WRAP_ETH            (ADDRESS_THIS, amountIn)                          0x0b
V3_SWAP_EXACT_IN    (ADDRESS_THIS, amountIn, amountOutMin, path, false) 0x00   path = WETH ‖ fee(3 bytes) ‖ USDC
PAY_PORTION         (USDC, artist,  9630)                              0x06
PAY_PORTION         (USDC, steward, 9973)                              0x06   ← of what REMAINS (= 3.69 % of the whole)
SWEEP               (USDC, even, 0)                                    0x04   ← the 0.01 % and every rounding unit
```
Sources: `Dispatcher.sol`, `Commands.sol`, `Payments.sol` at tag 2.0.0 of `github.com/Uniswap/universal-router`; `ActionConstants.sol` and `BipsLibrary.sol` of `v4-periphery`;
`developers.uniswap.org/docs/protocols/universal-router/concepts/commands`. Every URL is in the code beside the thing it proves.

**Why 9973 and not 369.** `PAY_PORTION` pays `balance × bips / 10 000` of what the router *still holds*. After 9630 bips go to the artist, 370 bips of the
whole remain; the steward's 3.69 % of the whole is 369/370 of that = 9972.97… bips → 9973. The literal `369` would pay the steward 0.137 %. The three lines
always sum to the exact output; the steward's line equals 3.69 % within one part in ten million of the whole (+2 units) and the even gift's 0.01 % likewise (−).
`split.mjs` states the rule; `splitProblems()` checks any split against the nominal shares, and the ledger refuses a row that fails it.

**Honest limits.** Between the swap and the payouts the USDC is in Uniswap's router for the duration of the one transaction (atomic) — Uniswap's contract,
not ours. `amountOutMin` is 0.5 % under the agreed quote by default; the wallet preview shows the **minimum** each payee receives and the amount at the
quote. A quote is a snapshot of one block. **Not proven:** any real transaction (none was sent — no key, no wallet, no mainnet spend); the Permit2 path below.

## Simulate before you sign — the `swap.firstGift` flag (mainnet day, 6 Dec 2026)

`simulate.mjs` rehearses the built call on Base's real state with `eth_simulateV1` (a read: the simulated block is discarded) — five balance reads, the
router call, five balance reads — and a pure judge passes it only when: the router call succeeds; exactly one USDC transfer goes into the router and three
come out of it, to the artist · steward · even gift in that order, each equal to `routerSplit` of the output and the output at or above the minimum; the
router's USDC and WETH balances are unchanged; each payee's balance rises by its line; the giver's ETH goes once, to the router; the deadline lies within
the hour after the simulated block. `first-gift.mjs` holds the flag's rules. In the card (`rail.js`), with
`swap: { payees, rpc, firstGift: { simulate: [two https RPCs], switch: '/gift/swap-switch.json' } }`:

1. the kill switch is read (no cache) — only `{"open": true}` opens the route; a missing file is closed;
2. the visitor picks **$1 · $10 · $100** or types an amount (**$10 preselected**, `maxUsd` 100 by default);
3. two sources that must agree (the wallet's node and `rpc`) quote the ETH that buys exactly that many USDC, then the gift itself (exact input);
4. the unsigned call is built and **rehearsed from the visitor's own account on both simulation RPCs** — any failure, any disagreement with the preview, too
   little ETH: the wallet is **not** asked;
5. every preview line and the rehearsal's lines are shown; a second tap within `maxAgeS` (60 s) re-reads the kill switch and only then asks the wallet,
   which is found by EIP-6963 only (no wallet SDK).

Proof: `test/swap-first-gift.test.mjs` replays a LIVE rehearsal of a $1 and a $10 gift recorded by `tools/swap-simulate.mjs` (synthetic payees; evidence
`registry/EVIDENCE-swap-simulate.md`) and breaks every rule (and each rule's mutation twin). **Not proven:** the card's flagged path in a real browser
with a real wallet; a real transaction (none was sent). The rehearsal runs with validation off: it proves the value and the payouts, not the gas fee.

## Any ERC-20 — the Permit2 two-step path (designed, not built)

The Universal Router takes ERC-20 input through Permit2 (`0x000000000022D473030F116dDEE9F6B43aC78BA3`):
1. **once per token**, the giver's wallet grants the standard ERC-20 allowance to Permit2 (a plain `approve` the giver signs in their wallet or in Uniswap's own app);
2. per gift, the giver signs a Permit2 `PermitSingle` (EIP-712) and the transaction runs `PERMIT2_PERMIT (0x0a)` → `V3_SWAP_EXACT_IN(…, payerIsUser = true)` → the same `PAY_PORTION · PAY_PORTION · SWEEP`.

The kit does **not** build step 1 and does not yet build step 2: the laws' own lints (L1, L16) forbid an allowance call or an allowance-by-signature type in product
code, deliberately — those are the giver's wallet's words, not ours. Sources: `developers.uniswap.org/docs/protocols/permit2/overview` and
`…/docs/protocols/permit2/concepts/allowance-transfer`. When the ʻohana blesses it, step 2 is one more input encoding in `build.mjs` and one more mutation twin.

## The browser card (`src/rail.js`)

`mount({ …, swap: { payees: { artist, steward, even }, rpc: 'https://…' } })` adds a **"Gift ETH, lands as USDC — split 96.3 / 3.69 / 0.01"** route on Base.
The payees come from the door's gift configuration — there is no default (L21). On "Quote", the card asks the visitor's wallet node **and** the configured
public RPC; both must agree. It then prints every preview line — the router address, the selector, the minimum per payee — and only a second tap calls
`eth_sendTransaction` from the visitor's wallet (`to` = the router, `value` = the ETH). The browser calls no facilitator and no server of ours.

Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
