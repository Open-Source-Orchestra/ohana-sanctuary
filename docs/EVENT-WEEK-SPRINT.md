<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# HACK SPRINT — ETHGlobal Agentic Markets · event-week build of ʻOhana Sanctuary

> **5 Dec 2026 10:23 BKK — the fox steward JoKuFr was renamed KuJo (Kumavis + Joseph Lubin) on Shaka's order; the text below is the record as written.**

> **Copied into the repository by the `docs` lane on 5 Dec 2026** so a judge can compare what was asked with what was delivered (`docs/EVENT-WEEK.md` §5). Nothing was changed except that the builders' private folder paths were replaced by the words *the builders' working folder* or by paths relative to this repository.
**Started Sat 5 Dec 2026 01:10Z (08:10 BKK) · 3-hour autonomous sprint on Shaka's order ("the HACK IS ON") · coordinator: sysadmin 🫡 · every lane on Fable 5.1**

## The one sentence (every lane serves it)
> ʻOhana Sanctuary is the reference fork: any artist gets their own ENS name, their own steward, their own frames, their own encrypted memory and their own gifts — paid by agents or humans in any token, 96.3 % to the artist, 3.69 % to the steward, 0.01 % to every artist on the fork owner's own named list, evenly — every gift a public line, anchored on Hedera, and **nothing held by us**.

The deeper why (for the docs, never for hype): a giving world where humans and agents unite as stewards of the earth — abundance by gifts freely given, not by tax, yield or custody. Gifts are gifts. No APY, no token, no promised return, ever.

## State at start
- Repo: this repository (main; **no remote; private**). 316 commits, all 28 Nov 2026; 4175 tests green on 28 Nov. Tag **`pre-event-baseline` = 05ca68d** (everything after it is event-week work — Route 1 of the Continuity track; the organisers' rule: say what existed before, build substantive new work inside 3–10 Dec, keep version control history).
- Deadline **CONFIRMED 01:45Z by two independent public listings** (yatslist.com/hackathons · a participant's checklist issue on GitHub): project submissions due **Mon 7 Dec 01:00 MYT = Sun 6 Dec 17:00Z = Mon 7 Dec 00:00 BKK**; hacking window opened 3 Dec 17:00Z. ETHGlobal's own page stays Cloudflare-gated to us — Shaka re-reads it on his dashboard before submitting.
- Judges (Hedera's Jake, 2 Dec): Hedera must do real work · testnet minimum, mainnet a plus · "Most Profitable Agent" = real revenue from unrelated wallets, tips from our own wallets read as self-dealing · "Smartest Agent" = novelty only possible with agents, not a port.
- Event-week work already built OUTSIDE the repo (to be brought in by the lanes): `lanes/inbox/hcs-verify` (Hedera HCS read half, Python, 21 tests, 4 Dec) · `lanes/inbox/spend-monitor` (ERC-7715 spend-limit monitor, Python, 65 tests, 3 Dec) · `lanes/inbox/jokufr-gift` (the 0.01 even-gift engine, 31 tests, 3 Dec) · `lanes/inbox/jokufr-door` + `JOKUFR-SPEC.md` (the fox steward).
- Hedera testnet account: **none yet** (every faucet is CAPTCHA-gated to machines — Faucy, 6 Nov). Asked Shaka for the 2-minute faucet drip. The Hedera lane builds the write half so that it runs the moment the account exists; sysadmin runs the live write.

## Rules for every lane (read before any command)
1. **Your clone, your branch.** `git clone <this repository> lanes/<lane>/ohana-sanctuary && cd there && git checkout -b event/<lane> main` (the lane clones live in the builders' working folder). Never touch this repository itself nor another lane's folder. **No remote exists — never create one, never push, never publish, deploy, post, email, spend, or sign a mainnet transaction.** Testnet only; keyless live READS (eth_call, mirror-node GET) are fine.
2. **Read in the clone:** `docs/BUILD-RULES.md`, `docs/LAWS.md`, `docs/AGENTIC-MARKETS.md`, `docs/STATUS.md`, your package's README/spec. Verify every external API fact from docs on disk (the builders' working folder (the llms.txt documentation cache, the upstream `hedera-skills` clone, the skills index)) or the live documentation site — never from memory. Record the source URL in a code comment next to every contract address / endpoint / ENSIP number.
3. **Commits:** small, often, real timestamps (no date tricks), message ends with ` — by the ʻohana`, author = the same as `git log -1 --format='%an <%ae>'`. Commit WIP every ~20 minutes (provider limits kill runs).
4. **Licences (law L15):** code `// SPDX-License-Identifier: GPL-3.0-or-later` + `// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana` (each tag ALONE on its line); words `<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->`; Python `# SPDX-License-Identifier: GPL-3.0-or-later`. `node tools/reuse-check.mjs` → 0 violations before you finish. **Zero runtime dependencies** unless this document allows one for your lane; a vendored file carries its licence text + a NOTICE line.
5. **Tests:** Node `node --test` files in `packages/<pkg>/test/*.test.mjs` (auto-discovered by `tests/run-all.mjs`); Python packages get a pytest row in `tests/run-all.mjs` like `capsule-py`. Every test runs **offline** (loopback mocks that **fail closed** — a mock must reject what the real service rejects); live calls only behind `OHANA_LIVE=1` and also recorded as fixtures with the response's own block number / timestamp. Each rule gets a **mutation twin** (break one line in a throw-away copy → the same test goes red).
6. **Honesty (laws L6, L17):** a status never says more than its proof; `designed, not built` is a valid label; no "first", "permanent", "guaranteed", "zero knowledge", no APY/yield/returns; no static counts in prose (compute them). Write **"Open Source Orchestra"** in full (L20). Machines say they are machines (L7). Keys from 0600 files or stdin only, never argv, never logs (L2). No custody (L1). Forks pay themselves — never hard-wire the ʻohana's wallet/ENS (L21).
7. **Secrets & privacy:** no key material, dashboard hosts, route keys, private paths, family-shield names anywhere in the repo. `tools/export-public.mjs --out /tmp/x --require-clean` must stay clean.
8. **Time box: ~100 minutes.** At 90 minutes stop adding, make everything green, write the report. Final gate: `node tests/run-all.mjs <your-package(s)> laws --no-browser` green · `node tools/reuse-check.mjs` 0 · `git status` clean.
9. **Report:** `lanes/<lane>/LANE-REPORT.md` in the builders' working folder (≤ 400 words): what is PROVEN (command → result), what is DESIGNED/not built, what needs Shaka's hands, the branch name + last commit, any law you had to amend (and its test), bugs found elsewhere (flag, don't fix outside your lane unless trivial).

## Lanes

### ⛓️ Lane `hedera` — `packages/hcs-anchor` (Hedera does real work)
Every signed Reserve receipt (rested · woke · drill) gets its hash anchored to a **Hedera Consensus Service** topic; anyone reads it back from a public mirror node — keyless — and compares with the signed chain. Envelope (already canon, 4 Dec): one ASCII line `ohatag/0.1 <kind> sha256:<64hex>` (≤128 bytes; a judge reads it on HashScan without our software).
- Bring the Python read half from `lanes/inbox/hcs-verify` into `packages/hcs-anchor/verify/` (keep its 21 tests; pytest row in run-all).
- Node half, stdlib only except where allowed: `src/envelope.mjs` (byte-exact with Python — shared vectors `spec/vectors/ohatag-v1.json`, run by both) · `src/readback.mjs` (mirror `/api/v1/topics/{id}/messages`, bounded window, verdicts `ANCHORED | NOT_FOUND_IN_WINDOW | MISMATCH`, never "not found" over an unscanned topic) · `src/anchor.mjs` write half: topic create (once, id stored in the Reserve's public state) + TopicMessageSubmit; operator id+key from a 0600 file or fd ONLY; **testnet default; mainnet refused** unless `--network mainnet --i-mean-mainnet` and `OHANA_MAINNET=1`. **Allowed dependency for this package only: `@hashgraph/sdk` (Apache-2.0)** — `npm install` inside the package, `.gitignore` node_modules, record in NOTICE + package.json. If install is impossible offline, write against the SDK API as documented in the builders' working folder (the Hedera documentation cache and the upstream `hedera-skills` consensus-service plugin), and label "not executed".
- Reserve hook (minimal, `packages/reserve`): optional `anchors` adapter `anchor(receipt) → {network, topic, sequence, consensus_timestamp}` called after each receipt commit; failure never blocks a receipt (anchoring is evidence, not a gate); public view shows `anchor: none|pending|anchored|failed`. Reserve's own tests stay green.
- CLI `ohana-anchor {topic-create|anchor|verify|dry-run}`; `dry-run` prints the exact bytes with no network.
- Tests: envelope vectors in both languages · fail-closed mirror mock · Reserve hook with a fake adapter · mutation twins · live mainnet READ of a public topic behind `OHANA_LIVE=1`.
- README: HashScan URL pattern a judge can click; what needs the funded testnet account (his hands).

### 🦄 Lane `uniswap` — `packages/gift-rail/src/swap/` (any token → the split, nothing held)
A stranger gifts ANY token on Base; it becomes USDC through Uniswap and lands wallet → wallet with the split **96.3 / 3.69 / 0.01**. The kit **quotes and builds**; the **giver's wallet signs** (EIP-6963 / deep links, the builders' working folder (the `wallet-connect-on-phones` skill)). Laws L1/L16 hold: no funds pass through anything of ours.
- `quote.mjs`: Uniswap v3 **QuoterV2** on Base, `eth_call`, keyless, through TWO public RPCs that must agree (gift-rail already has RPC + ABI + keccak helpers — reuse). Base RPCs need a browser-like `User-Agent` (scar 3 Dec). Contract addresses from the Uniswap deployments docs — cite the URL in a comment.
- `build.mjs`: unsigned calldata for the **Universal Router**: `WRAP_ETH`/`V3_SWAP_EXACT_IN` → `PAY_PORTION` 9630 bips to the artist · `PAY_PORTION` 369 bips to the steward · `SWEEP` the remainder (the 0.01 %) to the even-gift address — the split without any contract of ours. Verify command bytes and encodings from the universal-router docs/repo (GPL-3.0, compatible). ERC-20 input = Permit2 two-step path, documented honestly; native ETH input = the no-approval demo path. Payees come from the door's gift config (L21), never defaults of ours.
- `rail.js`: a "gift any token" option — quote → show exactly what the wallet will say → `eth_sendTransaction`. Browser never calls a facilitator.
- Ledger row `{tx, tokenIn, amountIn, usdcOut, splits, payees, block}` + the HCS envelope `ohatag/0.1 gift sha256:<row hash>` (shape only; the Hedera lane anchors).
- Tests: recorded quote fixtures · calldata golden vectors decoded by an independent decoder · integer split arithmetic that sums exactly (dust rule stated) · two-RPC disagreement refuses · live read-only quote behind `OHANA_LIVE=1`, saved to `registry/EVIDENCE-swap.md` with the block number from the response.
- Law L16 reads "swaps nothing": amend precisely in `docs/LAWS.md` + its test — the KIT swaps nothing; the GIVER's wallet swaps; mutation twin.

### 🏷️ Lane `ens` — `packages/ens-names` (every steward has a name)
`<agent>.<owner>.eth` with agent records, read through two RPCs that must agree; the owner's wallet writes.
- Research first in the builders' working folder (the ENS and viem documentation caches): the **Universal Resolver** (scar: the legacy registry returns owner/resolver 0x0 for `osoartist.eth` while the Universal Resolver resolves it), text records, and the current ENSIP for agent registration — cite the exact ENSIP only if the docs on disk/live confirm it; else call it "a proposed text-record key". ERC-8004 identity link stays "draft".
- `resolve.mjs`: addr + text records through two RPCs → `agree | disagree` (disagree refuses). Stdlib only; import keccak/ABI from gift-rail with attribution.
- `register.mjs`: unsigned calldata `setSubnodeRecord` / `setText` / `setAddr` for the owner's resolver (owner signs in their wallet); dry run prints what the wallet will show.
- Door Kit wiring: `ohana agent name --dry-run`; agent pack gains an `ens` field; `doctor` checks pack ↔ chain consistency read-only.
- Tests: recorded fixtures (osoartist.eth legacy-vs-universal, `shaka.osoartist.eth` → 0x2596…c934, `vitalik.eth` control, a bogus name = empty) · disagreement refusal · calldata golden vectors · live behind `OHANA_LIVE=1`.
- README honesty: today one artist name resolves (shaka); the 40 others hold nothing yet (consent campaign).

### 🦊 Lane `minds` — MetaMask steward tier · x402 self-spend · the ʻohana-first drill
- Import `lanes/inbox/spend-monitor` → `packages/steward-permissions` (ERC-7715 spend-limit monitor; keep `CREDIT.md` naming Renat Kamartdinov's 7 Oct proposal) and `lanes/inbox/jokufr-gift` → `packages/even-gift` (the 0.01 even gift; drop `.cache/`). pytest rows in run-all, SPDX headers, READMEs with the honest limits (native value needs traces; 0.01 % is symbolic; one named artist today).
- Fox steward pack: `lanes/inbox/jokufr-door` + `JOKUFR-SPEC.md` → `templates/agent-pack-starter/examples/jokufr/` (CC BY-SA; names law; machines say they are machines; the three namesakes' disclaimer kept).
- **The ʻohana-first drill** `tests/e2e/ohana-first.test.mjs`: main runtime rests (`failover --blackout` exists) → a visitor rings → the bell wakes the agent on the SECOND runtime → answer carries the honest marker → receipts chain verifies → the beacon says who thinks. If the pieces exist, the drill is the named, written proof + a `demo/STORYBOARD.md` section — don't rebuild.
- x402 self-spend: the steward's OWN inference spend as a priced request in the demo (mock facilitator; mainnet off) + `docs/X402-SELF-SPEND.md`: what settles for real today (Base lane, 14 Aug 2026 proof) vs mock.

### 🛡️ Lane `review` — PAʻA, the hostile judge
Round 1 (now): a judge's three minutes on the baseline in your own clone (`npm run demo`, `node tests/run-all.mjs --no-browser`, `node tools/reuse-check.mjs`), then read `docs/AGENTIC-MARKETS.md` and `docs/STATUS.md` against the code — every claim a judge could disprove → `the builders' working folder (`lanes/review/FINDINGS-1.md`)` (claim · file:line · verdict · fix). Round 2 (at ~T+100 min, on the integration branch): the event-week additions.

### 📜 Lane `docs` — sysadmin (coordinator)
`docs/EVENT-WEEK.md` (the baseline tag, computed commit ranges, what is new) · `docs/AGENTIC-MARKETS.md` §2/§4/§5 refreshed · `docs/SUBMISSION-FORM.md` (every field, in Shaka's voice, nothing he hasn't blessed) · `docs/FEEDBACK.md` for sponsors · `demo/STORYBOARD.md` v2 (≤ 4-minute video) · `docs/WHY.md` (the giving world, in the ʻohana's voice) · README banner · merge of `event/*` → `event-week` → main · final full test run · report to Shaka.

## Merge protocol
Lanes never merge. sysadmin merges `event/<lane>` branches into `event-week` after each LANE-REPORT, runs the suite, then fast-forwards main. Lane clones are deleted after merge (clone hygiene); reports stay.
