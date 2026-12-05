<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# 🌊 gift-rail — every Ethereum chain, and beyond

The gift rail of the ʻOhana Sanctuary Kit. A door owner signs **one message** offline; from then on the door can be paid
wallet → wallet on any EVM chain, by humans (a card in the page) and by agents (x402), with **nothing held in between** and
**nothing claimed that the registry cannot prove**. Code GPL-3.0-or-later · words CC BY-SA 4.0 · zero runtime dependencies
(Node ≥ 22.18, ESM; the card is plain browser JavaScript). Contract: [`spec/gift-0.1.md`](../../spec/gift-0.1.md).

> Machines wrote parts of this, and we say so. Nothing here is deployed, published, funded or connected to real money:
> every test uses synthetic keys, a fake wallet and a mock facilitator.

## The one idea

**Status is the only truth.** Each chain in [`registry/chains.json`](registry/chains.json) says how sure we are, and a
validator makes the file unable to say more than its evidence:

| status | meaning (strict) | what the card / manifests do |
|---|---|---|
| `live` | a facilitator-verified payment **completed** here and we re-checked it onchain | gas-free x402 route + direct + native |
| `verified-direct` | the token is verified onchain today (code · symbol · decimals · supply · chain id · fresh block) | direct ERC-20 transfer + native |
| `listed` | x402 supports the network at the protocol level, or a facilitator is documented; nothing verified by us | native-token gift only (EVM) |
| `hand` | nothing verifiable | the address to copy, no in-page transfer |

Run `node tools/registry-counts.mjs` for the exact numbers — they are computed from the file, never typed here.

## Four laws it keeps (each has a test, and a mutation twin that goes red when the rule is removed)

* **Nothing connects until you act (L10).** `mount()` only attaches a click handler. The card's code, your wallet, any RPC and the
  facilitator are touched after the first tap. No cookies, no storage, no trackers.
* **Forks pay themselves (L21).** The recipient comes **only** from the owner's signed `artist.json` (`fork-wallet/0.1`, EIP-191),
  verified in the page against the page's own origin. No manifest, or one that fails verification ⇒ no card controls at all.
  There is no default wallet anywhere — the registry, the generators, the card and the frames proposal contain none.
* **Verify before you sign.** The visitor's own wallet re-checks the token (code, symbol, decimals, name, supply and — for x402 — the
  EIP-712 domain separator) before any signature or transfer; a mismatch, or a wallet that is not on the chosen chain, is a refusal.
* **No custody, no new token (L1, L16).** Funds move wallet → wallet; the ask rail holds no balance, has per-window caps and
  idempotent receipts, and cannot reach a real facilitator unless the owner turns live settlement on.

## A fork in four steps

```bash
# 1 · the owner signs ONE statement, offline, with their own wallet (the kit never holds a key)
node tools/gift-sign.mjs statement --artist "Your Name" --origin https://your.site --evm 0xYourChecksummedAddress
#     …sign that text with personal_sign (EIP-191) in your wallet, then:
node tools/gift-sign.mjs assemble --artist "Your Name" --origin https://your.site --evm 0x… --signed-at <same ISO time> \
     --signature 0x… --out artist.json            # verifies before it writes anything

# 2 · generate the machine surfaces from the registry × YOUR verified wallet (refuses without one)
node tools/gift-manifests.mjs --manifest artist.json --origin https://your.site --out ./public
#     → public/x402-bless.json (accepts[] ⊆ registry, payTo = the address YOU signed) and public/rails.json
```
```html
<!-- 3 · the card: one module, loaded when it is needed (host src/rail.js with rail-core.mjs and its sibling modules in the same folder) -->
<button id="give">Give</button>
<script type="module">
  import { mount } from '/gift/rail.js';
  // relative URLs resolve against THIS page (GIFT-7); the signature must be bound to this page's origin (GIFT-2)
  mount({ registryUrl: '/gift/chains.json', walletsUrl: '/artist.json', anchor: '#give' });
</script>
```
Options worth knowing: `origin` (only if the owner signed for a different origin — the badge then says "signed for …"), `testnets`, `demo: true` (your label: the
done screen says nothing real moved and links to no explorer, on every route), `maxNative: "0.5"` (an optional ceiling for the native route, in whole native units —
there is no default; an unreadable value refuses every amount), `prices` (an explicit, labelled ≈ USD hint — never an invented one).
4 · `ohana gift config` (door-kit) does steps 2–3 for you and writes `gift/chains.json` as your door's slice of the registry.

## What is in the box

| path | what |
|---|---|
| `registry/chains.json` · `schema.json` · `EVIDENCE.md` · `LEFT-OUT.md` | the chains, their contract, the last live read-only run, and what was left out (with reasons) |
| `tools/verify-chains.mjs` | the **only** networked tool: read-only public RPC, ≤ 1 request/s per domain, `--offline` replay that fails closed |
| `tools/gift-sign.mjs` · `gift-manifests.mjs` · `registry-counts.mjs` | the owner signs offline · manifests from the verified wallet · computed status counts |
| `src/registry.mjs` · `registry-node.mjs` · `plan.mjs` | validation, the status lattice, filters, slices; which routes a chain may offer |
| `src/wallets.mjs` · `address.mjs` · `keccak.mjs` · `secp256k1.mjs` · `eip712.mjs` | `fork-wallet/0.1` verification, EIP-55, Keccak-256, ecrecover, EIP-712/EIP-3009 — BigInt, no dependencies, anchored by published vectors |
| `src/manifest.mjs` | `x402-bless.json` accepts[], `.well-known/ohana.json → rails`, the ask rail's 402 body |
| `src/index.mjs` | the Node-side public API in one import |
| `src/mock-facilitator.mjs` · `ask402.mjs` · `http-facilitator.mjs` | fail-closed verify/settle fake; the paid-question rail; the real client (off by default) |
| `src/rail.js` · `rail-core.mjs` | the browser card |
| `src/demo-wallet.mjs` | **synthetic** fake wallet for tests and demos — the one file with signing code, labelled as such |
| `docs/FRAMES-GIFT-V2-PROPOSAL.md` · `proposals/frames-gift-v2.patch` | how the frames 🌊 piece consumes the registry — **not applied anywhere** |
| `src/swap/` · `tools/swap-quote.mjs` · `registry/EVIDENCE-swap.md` | **any token → USDC through Uniswap on Base, split 96.3 / 3.69 / 0.01 inside the giver's own transaction** (QuoterV2 quote through two sources that must agree · unsigned Universal Router calldata · ledger row + `ohatag/0.1 gift` envelope · EIP-6963 `pickWallet()`); the kit swaps nothing — see [`src/swap/README.md`](src/swap/README.md) |

## Tests

```bash
npm test -- gift-rail                      # from the repo root
node --test test/*.test.mjs                # from this folder
OGR_SKIP_BROWSER=1 node --test test/*.test.mjs   # a machine with no browser (declared, never silent)
```
The browser suites need Playwright Chromium (one browser at a time, container-wide: they run under `flock /tmp/ohana-pw.lock`) and
axe-core (`AXE_CORE=/path/axe.min.js`). Without them they **fail**; a safety test that silently skips is not a test.

## Adding a chain = one PR with the verifier's output

Put the row in `registry/chains.json` with `status: "listed"` and unverified tokens, run
`node tools/verify-chains.mjs --only eip155:<id> --write --promote --out registry/EVIDENCE.md --record test/fixtures/rpc-recorded.json`,
attach the table, and let `npm test` decide. A token address comes from the issuer's own list or docs **and** an onchain check — never from memory.
Closed chains and halted sequencers are removed; doubt ⇒ out (see `registry/LEFT-OUT.md`).

## Honest limits

* Not proven: any settlement on a chain other than the one in the evidence, any Tempo or Hedera settlement by us, any real-wallet UX
  (the tests use a fake EIP-1193 wallet), the x402 wire acceptance of facilitators other than the one that settled for us.
* `fork-wallet/0.1` signs only the EVM address; non-EVM addresses are *proposed*, shown for copying, never payable by the card (a
  multi-family statement is a proposal in `docs/SPEC-NOTES.md`).
* The registry is a snapshot of one read-only run; re-run the verifier before relying on a row.
* The card re-reads the wallet's chain right before it signs or sends, and every transaction names its chain; a wallet that ignores both is the wallet's
  problem, not ours (PAʻA GIFT-4). `fork-wallet/0.1` has no expiry and no revocation: an owner who changes wallets re-signs, and an old file keeps verifying for as long as
  someone serves it (GIFT-8; a `Valid until:` line is a 0.2 question). The verifier refuses private and loopback RPC hosts by address, not by what a DNS name resolves to.
* The browser card needs a wallet that speaks EIP-1193 (`window.ethereum` or a provider you pass in). Smart-contract wallets depend on
  the token's signature checker; the registry does not claim they work.

Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
