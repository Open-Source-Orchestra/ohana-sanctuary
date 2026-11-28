# `ohana-gift/0.1` — the Gift Rail: every Ethereum chain, and beyond

**Status:** draft v0.1 · 28 Nov 2026 · text CC BY-SA 4.0 · code GPL-3.0-or-later.
Builds on x402 v2 (CAIP-2 networks; EIP-3009 and Permit2 on EVM; facilitators verify/settle), `fork-wallet/0.1` (no custody, no typed addresses),
the ʻohana's private notes (an issuer-verified USDC table of 9 Nov 2026), and the live `agent-gift-rail.js` / frames `gift` piece.

## 0 · Laws of this rail

1. **NO CUSTODY.** Wallet → wallet. No contract or platform balance. Splits (if any) are separate legs computed at send time.
2. **NO TYPED ADDRESSES.** A recipient is payable only if it comes from a verified `fork-wallet/0.1` manifest (owner-signed) or from ENS records read through two RPCs that agree. A page, an agent, or an operator can *propose*; only the owner's key makes it payable.
3. **VERIFY BEFORE YOU SHOW.** Every token address in the registry carries an issuer source + an onchain check (code present · `symbol()` · `decimals()` · `totalSupply()>0` · `eth_chainId` matches). The browser re-checks code/symbol/decimals through the visitor's own wallet before any transfer and **refuses on any mismatch**. Never a token address typed from memory.
4. **HONEST STATUS.** The registry's `status` is the *only* truth the UI and the manifests may show: `live` · `verified-direct` · `listed` · `hand`. No rail is displayed as working that has not earned its status.
5. **NOTHING CONNECTS UNTIL YOU ACT.** No wallet prompt, RPC call, or facilitator call before the visitor taps. No trackers, no cookies.
6. **NO NEW TOKEN.** USDC/USD₮-class stablecoins and native gas tokens only.

## 1 · Registry — `gift/chains.json` (schema `ohana-gift-registry/0.1`)

```json
{ "spec": "ohana-gift-registry/0.1", "generated": "2026-11-28T04:24:57Z",
  "chains": [
    { "caip2": "eip155:8453", "name": "Base", "family": "evm", "chain_id": 8453, "testnet": false,
      "native": { "name": "Ether", "symbol": "ETH", "decimals": 18, "gift": true },
      "rpc": ["https://mainnet.base.org"], "explorer": "https://basescan.org",
      "tokens": [ { "symbol": "USDC", "address": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", "decimals": 6, "issuer": "Circle",
                    "methods": ["eip3009", "erc20"], "eip712": { "name": "USD Coin", "version": "2" }, "source": "circle-list",
                    "source_url": "https://developers.circle.com/stablecoins/usdc-contract-addresses",
                    "verified_at": "2026-11-28T04:24:57Z", "checks": { "chain_id": 8453, "code_bytes": 1852, "symbol": "USDC", "decimals": 6, "domain_separator": "ok", "eip3009": "ok" } } ],
      "facilitators": [ { "name": "PayAI", "url": "https://facilitator.payai.network", "schemes": ["exact"], "settled_live": "2026-08-14", "versions": [1], "v1_network": "base" } ],
      "status": "live",
      "evidence": [ { "kind": "settled_payment", "tx": "0x98f0…c2c", "token": "0x8335…2913", "amount_atomic": "4200", "date": "2026-08-14", "facilitator": "PayAI", "checked": { "ok": true, "block": 49975559 } } ] },
    { "caip2": "hedera:mainnet", "name": "Hedera", "family": "hedera", "native": { "name": "HBAR", "symbol": "HBAR", "decimals": 8, "gift": false }, "tokens": [],
      "facilitators": [ { "name": "AMNT", "url": "https://facilitator.amnt.io", "schemes": ["exact"], "source": "answered /verify without a key; no mainnet settlement by us" } ],
      "status": "listed", "evidence": [ { "kind": "doc", "source": "x402 docs", "fetched": "2026-11-15" } ] }
  ] }
```
(Abbreviated for reading: the real file spells every address and hash out, and `registry/schema.json` is the contract. A registry row never contains a recipient — payable addresses come only from the owner's signed manifest, law **L21**.)

* **Families** and their recipient keys (`owner.wallets.<key>`): `evm` (one address valid on every EVM chain) · `hedera` · `solana` · `sui` · `stellar` · `xrpl` · `near` · `bitcoin` · `tempo` (EVM-compatible, `eip155:4217`).
* **`status`** (strict meanings):
  * `live` — we (or the verifier fixture) completed a **facilitator-verified** payment on this network and keep the evidence.
  * `verified-direct` — token address verified onchain; a direct ERC-20 `transfer` works; no facilitator path tested.
  * `listed` — x402 supports the network at the protocol level (any `eip155:*`); no production path verified by us.
  * `hand` — the address is shown (copy / QR) with no in-page transfer.
* **Universal EVM fallback (no registry entry needed):** the browser reads `eth_chainId` from the visitor's wallet and offers a **native-token gift** on *any* EVM chain
  (`eth_sendTransaction` to the verified recipient). USDC appears only where the registry has a verified token. The card says plainly which kind of gift it is.
* **Test networks** are hidden unless `?testnets=1`/config allows them.
* **Status is bounded by evidence, and the validator enforces it** (`src/registry.mjs#deriveMaxStatus`): `live` ⇐ a `settled_payment` evidence entry that the verifier re-checked (receipt status 1 · a `Transfer` log of the stated amount · an `AuthorizationUsed` log, both emitted by the token) **and** a facilitator that names it (`settled_live`); `verified-direct` ⇐ ≥ 1 token verified onchain **today** (code · symbol · decimals · totalSupply > 0 · `eth_chainId` · fresh block); `listed` ⇐ an EVM chain, a documented facilitator, or a documented x402 network; `hand` otherwise. A row may be set *lower* than its ceiling, never higher. `eip3009` may be listed on a token only if its `DOMAIN_SEPARATOR()` equals the EIP-712 domain computed from the registry's `{name, version}` + chain id + token **and** `authorizationState()` answers.
* **One validator everywhere.** `validateRegistry` is a single function: the same rules run in CI, in the door kit and in the browser card — there is no lighter "browser level" (PAʻA GIFT-5). Beyond status-bounded-by-evidence it refuses: an `rpc[]` URL that is not `https`, carries a key/credential/query, or names a loopback, private, link-local or reserved host; a facilitator URL that is not `https` (plain `http` only on loopback, for `ohana dev` and the demo's mock) or that names a private host; an explorer link that is not a plain `https` URL. (A DNS name that merely *resolves* to a private address is not caught — documented in `docs/SECURITY-NOTES.md`.)
* **Native currency is counted in wei.** For every `evm`/`tempo` row `native.decimals` is **18** — the schema and the validator refuse anything else (PAʻA GIFT-3: a row saying 20 would make the card show 0.01 and ask the wallet for 1) — and the card never reads that number from data: it counts native amounts in 18 decimals itself. Other families keep their own native decimals (Hedera 8, …).
* **Recipients are never in the registry** (L21). The only addresses allowed anywhere in it are listed token addresses; the validator refuses any other address or ENS name, even in a note.

## 2 · Outputs

* `x402-bless.json` — machine manifest, existing shape, but `accepts[]` lists **every network with status ≥ `listed` and a facilitator** (CAIP-2 `network`, asset, `payTo`, `maxAmountRequired` hints, facilitator URL). Agents choose.
* `.well-known/ohana.json → rails` — `{ x402: [caip2…], direct: [caip2…], hand: [caip2…] }` (+ a per-network `detail` with the routes and each route's status). `x402` = networks with a payable recipient and a facilitator; `direct` = EVM networks where an unmediated token/native transfer is offered; `hand` = non-EVM networks whose address the *site proposed* but the owner did **not** sign (the `fork-wallet/0.1` signature covers only the EVM address — such an address is shown for copying, flagged "not owner-signed", and is never an `accepts[]` entry).
* `ask` rail 402 body (bell spec §6) — same `accepts[]`, priced per question.
* `artist.json` (`fork-wallet/0.1`) — produced by `ohana gift sign` which prints the canonical statement for the owner to sign **offline**; the kit never holds a key.

## 3 · Browser module — `gift/rail.js` (also consumed by a frames `gift` v2 proposal)

* Pure functions + a tiny UI; CSS literal colors (host sites don't define variables); the card is a dialog the visitor asked for (never folded by the NO COVERED TEXT law); focus trap; Esc/✕/backdrop close; reduced motion; keyboard + SR.
* **Mounting:** `mount({ registry | registryUrl, wallets | walletsUrl, anchor, labels, … })` returns `{mounted:false}` — and touches nothing — if no owner wallet manifest is given (L21). Before the first tap `mount` only attaches a click handler: the card's code (`rail-core.mjs` and what it imports) is loaded by one dynamic `import()` **at the tap**, the signed manifest is verified in the page against **the page's own origin** (`location.origin`) — never against the origin of the URL it was fetched from, so a page cannot present another site's signed file by reference (a manifest served from elsewhere verifies only if it was signed for THIS page; an explicit `origin` option may name another origin, and the badge then says "signed for <origin>"; PAʻA GIFT-2) — and a manifest that fails verification yields "awaiting the owner's wallet" with no controls at all. `registryUrl` / `walletsUrl` may be relative (`/gift/chains.json`, `artist.json`): they resolve against the page's own address (`location.href`) and must come out `https` (plain `http` only on loopback) — PAʻA GIFT-7. The card lives in a shadow root; `mode:'embed'` renders into a host container (the frames panel) without a backdrop, a second ✕ or focus capture — the host owns open/close.
* Flow: tap → (card) → *Give* → connect (EIP-1193) → chain picker (registry chains + "the chain my wallet is on") → amount (1¢/10¢/$1/custom; native-token amounts use a clearly labelled *approximate* USD hint **or no USD at all** when no price source is configured — never an invented price) → re-verify token (code/symbol/decimals) → route:
  * x402 `exact` EIP-3009 (gas-free for the giver) when the chain has a `live` facilitator and the token supports EIP-3009;
  * else direct ERC-20 `transfer`; else native `eth_sendTransaction`.
* **The chain is a moving target (PAʻA GIFT-4).** The card gets the wallet onto the chosen chain, then **re-reads `eth_chainId` immediately before** anything is signed or sent; a `chainChanged` announced while the gift is being prepared is a refusal too (even one that came back to the same chain); and every transaction names its chain (`chainId` in the `eth_sendTransaction` params, as the typed data already does) so a wallet that moved at the last moment refuses instead of sending on the wrong one. The "chain my wallet is on" fallback never switches the visitor's chain and refuses if it changed since the form was drawn.
* **Amounts.** A native amount is parsed in 18 decimals (§1). `maxNative` (an integrator option, whole native units, e.g. `"0.5"`) is an optional ceiling for the native route; an unreadable ceiling refuses every amount (fails closed). There is no default ceiling: a count of native units is worth thousands of dollars on one chain and cents on another, and the wallet's own confirmation shows the amount before anything moves.
* Result: explorer receipt link; `gift:sent` CustomEvent `{network, tx, payload_hash, amount, symbol, route, demo, mock}`; **no amounts per donor are ever stored or sent anywhere**. `tx` is **either exactly a 64-hex hash or `null`** — text from a payment service never reaches a link, an event or the page's markup (PAʻA GIFT-9, the SITE-2 class); with no hash the event carries a `payload_hash` instead. `demo` is the *integrator's* label (`mount({demo:true})`) and covers **every** route: a demo gift says "nothing real moved" and links to no explorer. `mock` is what the payment service *says about itself*: believed only for that — the card then says the service "reported a test settlement" (it cannot know whether anything real moved) and shows no receipt link. The card needs no extra "live" switch from the owner: nothing is sent until the visitor taps *Give*, picks a gift and signs in their own wallet.
* Fails closed with a plain sentence (wallet missing, chain unsupported, token mismatch, user rejected).

## 4 · Verifier — `tools/verify-chains.mjs`

*Read-only allowlist (builder C, 28 Nov):* `eth_chainId`, `eth_blockNumber`, `eth_getBlockByNumber("latest", false)` (the block **timestamp** is what makes "fresh" provable), `eth_getCode` and `eth_call` against registry tokens only (`name/symbol/decimals/totalSupply/version/DOMAIN_SEPARATOR` — zero arguments — and `authorizationState(0x0, 0x0)`), and `eth_getTransactionReceipt` for the registry's own settlement evidence. Anything else is refused before a request leaves. **The URLs it talks to are data too (PAʻA GIFT-6):** only `https` RPC URLs, with no credentials, on a public host — loopback, private, link-local, CGNAT and reserved addresses and local names are refused before anything is sent (there is deliberately no switch to relax this), and the registry it is handed is validated (schema + semantic rules) **before any request** (an invalid file exits 2 with a plain sentence). `--write` validates the new registry first and writes it through a temporary file and a rename, so an invalid registry is never left on disk. ≤ 1 request/s per registrable domain; `--offline` replays recorded answers and fails closed on an unrecorded request; recordings keep no wallet addresses (only topic 0 of each log).


Re-derives every registry row's evidence from public RPCs (read-only): `eth_chainId`, code at the token, `symbol/decimals/totalSupply`, block freshness; flags chains that stopped
(closed chains and halted sequencers are **removed**, e.g. Lisk closed 2 Nov 2026; Taiko halted June 2026 — doubt ⇒ out). Offline mode runs against recorded fixtures for CI.
Adding a chain = one PR with the verifier's output attached.

### Threat notes (for §1–§4)

*A file's address is not its owner's origin.* Where an `artist.json` was fetched from says nothing about whom it was signed for: the card binds the signature to the page's own origin, so a page cannot present another site's signed file by reference (GIFT-2), and the frames piece never imports code or reads wallets/registry from another origin — a fork that `extends` a parent must not inherit the parent's payment keys (GIFT-1; L21). *Check-then-use-by-name is a race.* "The wallet is on Base" was true when it was read, not when the transaction was sent: the chain is re-read at the last moment, a change announced meanwhile is a refusal, and the transaction names its chain (GIFT-4). *A flag from the network is not a fact about the page.* `mock:true` or a `transaction` string from a payment service describes the service, not the gift (GIFT-9). *A signature has one spelling.* `personal_sign` recovery accepts the low-`s` form only, so a signer cannot be wrapped in a second byte string that verifies (GIFT-8); `fork-wallet/0.1` has no expiry and no revocation — an owner who changes wallets re-signs, and an old file keeps verifying for as long as someone serves it (a `Valid until:` line is a 0.2 question).

## 5 · Conformance

registry schema validity · no duplicate CAIP-2 · every `live` row has machine-checked evidence · status never above evidence · no recipient in the registry · every EVM token row passes the fixture checks · `x402-bless.json` accepts[] ⊆ registry · a fake wallet + fail-closed fake facilitator test (sign shape, replay refusal, wrong-chain refusal, token-mismatch refusal, user-reject) · each safety rule has a mutation twin (the rule is removed from a copy and the suite must go red) ·
native-gift on a chain **not** in the registry works through the fake wallet · no network call before the first tap (traffic assertion) · axe: 0 serious/critical · mobile 390 px: card usable, nothing covered.
