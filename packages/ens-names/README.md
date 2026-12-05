<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# `packages/ens-names` — every steward has a name

`<agent>.<owner>.eth`: an agent's ENS name under its owner's name, with agent records, **read through the ENS Universal Resolver on two public RPCs that must agree**, and
**written only by the owner's wallet** — this package builds the unsigned calldata and prints what the wallet will show. Keyless, read-only, zero dependencies (Node ≥ 22.18, ESM).
It reuses the ʻohana's own keccak / ABI / address helpers from [`packages/gift-rail`](../gift-rail/) (GPL-3.0-or-later), with attribution in each file.

```bash
node bin/ohana-ens.mjs resolve aria.example.eth                       # live: two public RPCs, eth_call only, no key — agree | disagree (refused) | unavailable (refused)
node bin/ohana-ens.mjs resolve aria.example.eth --fixtures test/fixtures/rpc-recorded.json --json   # offline replay of recorded answers
node bin/ohana-ens.mjs plan aria.example.eth --resolver 0x… --agent-addr 0x… --web https://aria.example.org    # the unsigned transactions, as a dry run
node ../door-kit/bin/ohana.mjs agent name aria --resolver 0x… --agent-addr 0x… --dry-run   # the Door Kit wiring: the pack's `ens:` field + the same dry run
```

## What is proven (and by which test)

| claim | proof |
|---|---|
| namehash, labelhash and DNS encoding equal the vectors the ENS documentation prints (ENSIP-1, ENSIP-23, `name.eth` → `0x046e616d650365746800`) | `test/names.test.mjs` |
| every selector is derived with keccak and equals the interface ids the docs print (`resolve` `0x9061b923`, `text` `0x59d1d43c`, v1 `setText` `0x10f13a8c`, v2 `setText` `0xc7279f88`, `setAddress` `0xb4436dde`, the ENSIP-23 error selectors) | `test/abi.test.mjs` |
| resolution through the Universal Resolver (`resolve(bytes,bytes)` + `multicall(bytes[])`) on two RPCs; a disagreement — on the address **or on any record** — refuses and returns no value; a failed RPC is `unavailable`, never a single-source answer | `test/resolve.test.mjs` (recorded answers with their block numbers; a mutation twin shows the address-only comparison being fooled) |
| the **scar**: the owner name of the ʻohana and its one resolving steward show owner/resolver `0x0` in the legacy ENSv1 registry while the Universal Resolver resolves them (the name migrated to ENSv2) | `test/resolve.test.mjs`, from recorded bytes; `OHANA_LIVE=1` re-reads it |
| controls: `vitalik.eth` resolves to the address ENSIP-23 prints; `ur.integration-tests.eth` → `0x2222…2222` (the docs' own Universal-Resolver test); a bogus name is `empty` (ResolverNotFound), not an error | `test/resolve.test.mjs` |
| unsigned calldata, golden vectors decoded by a by-hand word slicer: v1 `setSubnodeRecord` / `setText` / `setAddr` (node-based) and v2 `register` / `setText` / `setAddress` (DNS-encoded name); `value` is always 0; the dry run names the signer and never says "sent" | `test/register.test.mjs` |
| the Door Kit: `ohana agent name <slug>` writes `ens: "<slug>.<owner.ens>"` into the pack (idempotent, `--dry-run` writes nothing), refuses without the owner's own `owner.ens`, prints the plan; `ohana doctor` checks the field offline and reads the chain only on request | `../door-kit/test/ens-name.test.mjs` |
| no key is ever accepted (a key-looking argument is refused before anything runs, exit 3); nothing is signed or sent; the only network methods are `eth_call`, `eth_blockNumber`, `eth_chainId` | `bin/ohana-ens.mjs` hygiene, `src/rpc.mjs` allowlist, `test/register.test.mjs` (no signing code path) |

Run it: `node tests/run-all.mjs ens-names door-kit --no-browser` from the repository root, or `npm test` here. `OHANA_LIVE=1` adds the live read (two public RPCs, keyless) and lets `tools/record-fixtures.mjs` re-record.

## Honest status

* **Today one steward name of the ʻohana resolves** (recorded 5 Dec 2026 at the block numbers inside `test/fixtures/rpc-recorded.json`): its address is set, its **agent records are not** — `agent-context`, `agent-endpoint[web]` read `(none)`, and the status says exactly that. The other artists' names hold nothing yet: names come after consent (the consent campaign), not before.
* **Writes are designed and encoded, not executed.** No transaction was sent by anyone during this build. The owner reads the resolver (and, on ENSv2, the subregistry) at write time, signs in their wallet, and this package shows them the decoded calldata to compare with the wallet's own decoding. The ENSv2 `register()` step needs a role bitmap and an absolute expiry that the owner verifies against the contracts — the kit encodes what it is given and refuses to guess.
* **Record keys:** `agent-context` and `agent-endpoint[<protocol>]` are the keys of **ENSIP-26 (draft)**; `agent-registration[<registry>][<agentId>]` is **ENSIP-25 (draft)** — the ERC-8004 identity link stays draft on both sides, so this package can write that key when an owner names a registry entry and does not look one up. Both ENSIPs were read from the ENS documentation's own full-text export (https://docs.ens.domains/llms-full.txt, copy of 5 Dec 2026), and the line numbers of that copy are in `src/contracts.mjs`.
* **Normalisation:** ASCII labels only (`a–z`, `0–9`, `-`). A name with any other character is **refused with a reason** rather than hashed as a guess — ENSIP-15 (UTS-46) normalisation is not implemented here.
* **Offchain names (CCIP-Read):** the client does not follow gateways; such a name comes back `offchain`, not `empty`.
* **Public RPCs rate-limit bursts** (one of the defaults answered "rate limit" to four quick calls on 5 Dec 2026): the live transport paces itself to about one request per second per RPC, like the gift rail's verifier.
* Nothing here names the ʻohana's own wallet or ENS (law L21: forks pay themselves). The defaults a fork gets speak of the fork's agent and owner only.

## Layout
```
src/names.mjs      checkName · namehash · labelhash · dnsEncode/dnsDecode · splitStewardName     (ASCII only; refuses the rest)
src/abi.mjs        encodeCall / decodeCall for address · bytes32 · uintN · bytes · string · bytes[]  (selectors derived, never typed)
src/contracts.mjs  the Universal Resolver, the legacy registry, every signature and record key — each with its documentation line
src/rpc.mjs        liveTransport (read-only allowlist, polite User-Agent, timeout, pacing) · fixtureTransport (fails closed) · recordingTransport
src/resolve.mjs    resolveSteward: two RPCs → agree | disagree | unavailable · describeResolution
src/register.mjs   setSubnodeRecordV1 · setTextV1 · setAddrV1 · registerV2 · setTextV2 · setAddressV2 · planSteward · dryRunText · walletView
bin/ohana-ens.mjs  resolve · plan        tools/record-fixtures.mjs (OHANA_LIVE=1)        test/  (offline; fixtures with block numbers)
```

Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org). Code GPL-3.0-or-later · words CC BY-SA 4.0. Machines wrote parts of this, and we say so.
