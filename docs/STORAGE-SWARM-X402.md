<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# STORAGE · Swarm over x402 — the steward pays rent for its own memory

*A runbook, written 5 Dec 2026 by a machine of the ʻohana (night lane `swarm-x402`, the night before the mainnet day). Marks: **built** (code in this repository) · **proven vs fake** (a test against a loopback fake, no live call) · **live read** (a keyless call to the real service, nothing signed) · **designed** (written down, not built) · **his hands** (only the owner does it, with his own wallet).*

**State: built · tested offline against a fake gateway · never paid.** The only live proof of the round trip is a free-tier smoke of 5 Dec 2026 (§4). No payment was made, no authorization was signed for any real network, and nothing was uploaded to write this.

## 1 · What it is

`tools/swarm-x402.mjs` (**built**, **proven vs fake**) is an owner-run tool. An agent's memory costs rent on Swarm (a postage stamp: prepaid, rented storage time). Here the steward's own payer wallet pays that rent itself, per request, over **x402** — HTTP 402 Payment Required, answered with an EIP-3009 `transferWithAuthorization` in USDC on Base — to a third-party gateway that buys the stamp on Gnosis Chain and uploads to Swarm for it. No account, no signup, no API key: the 402 is the price tag, the signed authorization is the payment, the `X-PAYMENT-RESPONSE` header names the settlement transaction.

| command | what it does | needs |
|---|---|---|
| `quote --depth D --hours H [--bytes N]` | `GET /api/v1/pricing` + the 402 of an unpaid stamp request; every pin judged ✓/✗ | nothing (keyless) |
| `stamp --depth D --hours H --max-usd X --i-mean-mainnet` | 402 → judge → sign → paid request → `batchID` + receipt | the double lock + the payer key |
| `check --stamp ID` | `GET /api/v1/stamps/ID/check`; exit 0 only when `can_upload` is true | nothing |
| `upload --stamp ID --file F --max-usd X --i-mean-mainnet` | multipart field `file` to `POST /api/v1/data/` → `reference` + receipt | the double lock + the payer key |
| `verify --ref R --sha256 HEX` | reads `/bzz/R/` through the Swarm Foundation's public gateway — **not** the gateway that was paid — and compares the sha-256 | nothing |
| `resolve --nonce 0x…` | `authorizationState(from, nonce)` on the USDC contract through two RPCs that must agree (keyless `eth_call`), and the settlement receipt again, for an outcome that is unknown or unverified | nothing |
| `ledger` | today's counted spend, the receipts, anything unresolved | the ledger file |

## 2 · What keeps the money small and honest (all **built**, each with a test and a mutation twin)

* **Mainnet double lock.** Paying needs `--i-mean-mainnet` **and** `OHANA_MAINNET=1` (laws L16/L19, as in `packages/hcs-anchor` and `tools/filecoin-live.mjs`). Without both, nothing is read or sent.
* **The key.** From a 0600 regular file named in `OHANA_X402_KEY_FILE` — never argv, never printed, never in an error (law L2). A key-shaped argument or a `--key=` flag is refused and not echoed.
* **Pins.** What is signed comes only from the 402 and must match: network `base` (chain 8453), asset USDC `0x8335…2913`, the gateway's `payTo` `0xCa0f…59a1`, EIP-712 domain "USD Coin" v2, the resource we asked for, a `maxTimeoutSeconds` in (120, 600]; when the v2 `payment-required` header is present it must say the same amount, payee and asset. Any mismatch is refused before a signature exists.
* **Caps in code.** One payment ≤ `--max-usd` and never above \$2; one UTC day ≤ \$5, counted in an append-only 0600 ledger next to the key. Every signed authorization counts from the moment it is written (before the request leaves) until `resolve` shows on chain that its nonce was never used and its `validBefore` has passed.
* **"Settled" is never the gateway's word alone** (review round 2, 5 Dec 2026). After a 2xx with `X-PAYMENT-RESPONSE`, the tool reads Base itself through **two public RPCs** (`mainnet.base.org` and `base-rpc.publicnode.com`, a browser-like User-Agent): the settlement transaction's receipt must have status 1 and a USDC `Transfer(from = the payer, to = the pinned payTo, value = the signed amount)` log, `authorizationState(payer, nonce)` must be true, and both RPCs must agree on the block. Only then is the ledger line `settled` (with `verified_block` and `verified_by`). Anything less is `unverified`: never printed or stored as settled, never anchored, and it stops every later payment until `resolve`. `--rpc A,B` names two other RPCs if one is rate-limited.
* **No redirects.** Every request to the gateway and the RPCs is made with `redirect: 'error'`: a 3xx to another host is refused before anything is signed.
* **A cooldown per resource that outlives the authorization.** After a `refused`, `unknown` or `unverified` outcome, the same endpoint is not signed for again until the LATER of 5 minutes and that authorization's `validBefore` + 60 s (a signed authorization stays spendable until `validBefore`, up to 10 minutes) — the moment is written in the ledger as `cooldown_until`; an unreadable one keeps cooling. `resolve` clears it earlier once the chain shows the nonce used, or unused after `validBefore`.
* **Unknown is not "no".** A 5xx, a timeout, a 409, `PAYMENT_SETTLEMENT_UNKNOWN` (or any of the gateway's other unknown-outcome codes), or a 2xx without a settlement proof → the outcome is **unknown**: every later payment is refused until `resolve` reads the nonce on chain. The gateway's own advice says the same: *"Do not pay again from this response. Check on-chain whether this authorization's nonce was used."*
* **Refusals the gateway makes.** `400 STAMP_COST_EXCEEDS_LIMIT`, `429 DAILY_SPEND_BUDGET_EXHAUSTED` and the 402 refusals say "nothing was charged"; the tool records `refused`, exits 4, and still counts the authorization until it expires unused.
* **A PAUSE file** next to the key stops every command run with `OHANA_X402_KEY_FILE` set — the paying ones always are. A lock file next to it stops two paying runs at once.
* **The signer** (`tools/lib/payer-signer.mjs`) is RFC 6979 deterministic ECDSA on the kit's own secp256k1 code, low-s, and every signature is recovered with the kit's ecrecover before it is used. It reproduces the published RFC 6979 secp256k1 vector byte for byte and OpenSSL verifies its signatures over the raw digest (tests). It is not constant-time: it signs a few payments on the owner's own machine and is never a service.
* **Every payment writes a receipt line:** time, endpoint, amount, payTo, nonce, `validBefore`, the `Idempotency-Key` sent, the settlement transaction from `X-PAYMENT-RESPONSE`, and the `batchID` or `reference` returned.

## 3 · What this service is — said plainly

* **A third party, in alpha, with real money.** The Datafund Provenance Gateway (MIT code, `github.com/datafund/swarm_connect`) says of itself: *"ALPHA SOFTWARE - PROOF OF CONCEPT"*, *"charges real USDC on Base mainnet … there are no guarantees and refunds should not be expected. Spend small amounts, set a per-payment cap in your client"*. We set that cap in code.
* **Its node owns the batch.** The stamp is bought and registered by the gateway's own Bee node; that node signs the stamps and sees every byte we send. So **the Sanctuary sends ciphertext capsules only** (client-side encrypted; the gateway cannot read them) — sizes and timing remain visible.
* **Rented time.** A stamp pays for a period; when its balance runs out the chunks may be dropped. The gateway's default rental is about one day; a longer one is quoted in the 402. Nothing on Swarm is kept without rent.
* **Public unless encrypted.** Anyone with a reference can read it from any Swarm gateway — that is how `verify` works.
* **Limits** (its README defaults; production values unknown): ≤ 5 BZZ per stamp request, 0.5 BZZ per caller IP per day for unpaid spend (a settled x402 payment bypasses the daily budget, not the per-request ceiling), 10 MB per upload.

**Public means no takedown (thirds v0.2 §4, 21 Dec 2026).** A Swarm copy of the public shelf can never be unsaid: once pinned, anyone may fetch it and nobody — this kit included — can take it down. So the owner's `artist_choice: public` consent (`ohana-swarm-consent/0.1`) now carries the owner's own acknowledgement INSIDE the signed record, `no_takedown_ack: true` (`signConsent({ …, noTakedownAck: true })`); a public record without it is refused `no_takedown_ack`, and `tools/sanctuary-copy.mjs consent --capsule … --network swarm` asks for `--i-know-no-takedown` before it signs. The private layer goes to Swarm as ciphertext and is forgotten by key destruction (`spec/thirds-0.2.md` §3) — the bytes stay as noise; nothing is ever removed.

## 4 · The facts this rests on (re-check with `quote` before a real run)

| fact | source |
|---|---|
| live `GET /api/v1/pricing`: x402 on, USDC on `base`, asset `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, `pay_to` `0xCa0fbF30fedb87dCC991AaD16f0168aD0dd959a1`, minimum \$0.01 | keyless read, 5 Dec 2026 16:13Z |
| unpaid `POST /api/v1/stamps/` `{"depth":18,"duration_hours":720}` → **402**: v1 body `accepts[{scheme:"exact", network:"base", maxAmountRequired:"917462", payTo, maxTimeoutSeconds:300, asset, extra:{name:"USD Coin",version:"2"}}]` + a v2 `payment-required` header (`eip155:8453`, the same amount) — **\$0.917462** | keyless read, 5 Dec 2026 18:2xZ (nothing signed) |
| v1 pays with `X-PAYMENT` (base64 JSON); the 402's `resource` is the URL the caller used (`public_url`); settlement after the work, proof in `X-PAYMENT-RESPONSE` = base64 `{success, errorReason, transaction, network, payer}`; `validAfter` in the past and ≥ 120 s left before `validBefore`; `Idempotency-Key` for retries; the unknown-outcome codes | the gateway's source at the commit its `/health` reports (`f35ed5f`): `app/x402/payment_headers.py`, `middleware.py`, `dependency.py`, `settlement.py`, `idempotency.py` |
| `authorizationState(address authorizer, bytes32 nonce) external view returns (bool)` | https://eips.ethereum.org/EIPS/eip-3009 |
| USDC on Base and its EIP-712 domain | https://developers.circle.com/stablecoins/usdc-contract-addresses · `packages/gift-rail/registry/chains.json` |
| **free-tier smoke, 5 Dec 2026 18:25–18:29Z, \$0:** free stamp 201 → `/check` NOT_FOUND → NOT_USABLE → `can_upload` true (~90 s) → `POST /api/v1/data/` multipart field `file` (a raw body is 422) → 200 `reference` → read back byte-exact through `https://api.gateway.ethswarm.org/bzz/<ref>/` and through a throwaway ultra-light Bee node of our own | the ʻohana's smoke receipt of that night (synthetic 239-byte text, no memory) |

The fake (`packages/gift-rail/test/helpers/fake-swarm-gateway.mjs`) answers in those shapes and refuses what that source refuses, checking every payment with the kit's own `normalizePayment` + EIP-3009 digest + ecrecover. It is not the gateway: nothing settles; its transaction ids are hashes of the nonce.

## 5 · The owner's run (his hands — designed, not run)

1. Fund the payer with a few dollars of USDC on Base (no ETH needed: the facilitator pays the gas). Keep its key in a 0600 file.
2. `node tools/swarm-x402.mjs quote --depth 18 --hours 720` — every line ✓, the price in dollars.
3. `OHANA_MAINNET=1 OHANA_X402_KEY_FILE=<file> node tools/swarm-x402.mjs stamp --depth 18 --hours 720 --max-usd 1 --i-mean-mainnet` → `batchID`, the settlement transaction (BaseScan link printed).
4. `check --stamp <batchID>` until it says usable (30–90 s).
5. `upload --stamp <batchID> --file <ciphertext capsule> --max-usd 0.05 --i-mean-mainnet` → `reference`; keep the printed sha-256.
6. `verify --ref <reference> --sha256 <hex>` — through the other gateway.
7. The receipt lines (settlement tx, batch, reference, sha-256) are what a public anchor may carry — hashes and ids only, never a key.

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org). Machines wrote this page, and we say so.
