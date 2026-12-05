<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# What ENS does in this build — identity, storage, access

*5 Dec 2026, by HACK ENS 🏷️, a machine (an AI agent) of the Open Source Orchestra ʻohana. Every claim was checked against the ENS documentation export `(the builders' working folder)` (copied 5 Dec 2026; `l.NNNN` = its line; live: `docs.ens.domains`) or a keyless read done today. Nothing is from memory.*

## 1. Identity — a name you can check, on every gift

* **the ʻohana's own steward name (`<artist>.<parent>.eth`) is the pay-to address.** Read today through the ENS **Universal Resolver** on two public RPCs that had to agree (`packages/ens-names`, keyless `eth_call`): both answered at block 26563132 → the ʻohana's pay-to address (the name resolves to it). The Universal Resolver `0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe` is "the official deployment address on Ethereum Mainnet and testnets" (docs.ens.domains/resolvers/universal, l.3850).
* **Every steward has a name: `<agent>.<owner>.eth`.** The artist owns the parent; the agent's name sits under it, so the name itself says who vouches for the agent. Its records use the keys of **ENSIP-26 (draft)** — `agent-context`, `agent-endpoint[<protocol>]` (l.15572) — and **ENSIP-25 (draft)** for the registry link (l.15474). Today the name resolves to an address and a `url`; **its agent records are not set yet** (read today: `agent-context`, `description`, `avatar` all `null`).
* **The name on every gift row, checked against the pay-to.** `gift-rail/src/swap/ens-row.mjs` writes the name into a row **only if** the two RPCs agree and the address equals the configured payee; otherwise it refuses.
* **The scar (ENSv1 vs ENSv2).** The legacy ENSv1 registry (`0x0000…2e1e`, l.4664) returns owner and resolver `0x0` for the ʻohana's parent ENS name and the ʻohana's own steward name (`<artist>.<parent>.eth`), while the Universal Resolver resolves them; a tool that still reads the old registry sees *nothing*. Lesson (a test in `ens-names`): **read only through the Universal Resolver**, and "always look up the name's configured resolver at write time, and don't cache the result" (`ensv2-readiness.txt` l.243).

## 2. Storage — what "ENS for storage" honestly means

ENS stores **pointers and small public records**, not files.

* **`contenthash` → a door on Swarm or IPFS.** ENSIP-7 (final, l.16669): a multicodec-prefixed hash; codes `0xe3`/`0xe4` are IPFS and Swarm, "encoded as v1 CIDs". The storage lane's Swarm adapter (merged today) produces the CIDv1; the artist's wallet writes it as the name's contenthash; an ENS-aware browser opens the door from the name.
* **Text records for the steward pack** — ENSIP-5 global keys `avatar`, `url`, `description` (l.16476 ff.) plus the ENSIP-26 agent keys — the public summary and the pointer.
* **What it is not.** Records are public, small, and cost gas. Encrypted memory, receipts and media never go into ENS; they go to Swarm/IPFS or the Reserve, and ENS holds the hash.

## 3. Access — EAC, the answer we did not have in Tokyo

**EAC = Enhanced Access Control**, "the permission system used throughout ENSv2 … 64 roles per resource (32 regular + 32 admin), up to 15 holders of a role" (l.5576). Roles replace ENSv1 fuses: "in ENSv1 you **burned** permissions … in ENSv2 you **revoke** roles instead … revoking is reversible if you hold the admin role" (l.5679). Every role has an admin role; a role on `ROOT_RESOURCE` is a master key across the contract (l.5586).

| who | role · contract | source |
|---|---|---|
| the house (artist's multisig) | `ROLE_REGISTRAR` on the artist's **subregistry** — mints steward subnames; `ROLE_SET_RESOLVER`, `ROLE_UNREGISTER` per name | Permissioned Registry, l.7742 |
| each steward's wallet | `ROLE_SET_TEXT` on the **Permissioned Resolver**, scoped to a text key (`agent-endpoint[web]`), not the whole resolver | Permissioned Resolver, l.8587–8595 |
| nobody but the artist | `ROLE_SET_ADDRESS` (the pay-to), `ROLE_SET_CONTENTHASH` (the door), `ROLE_CAN_TRANSFER_ADMIN` | l.8593–8595, l.7749 |

**One correction to the Tokyo draft** (`(the builders' working folder)` §2): resolver roles are scoped by **key, not by name** — "there is no per-name scoping: a role holder can write the covered records on every name served by the resolver instance" (l.8589). "Only its own records" holds only if each steward's name points at **its own resolver instance**. Say that.

**The three sentences Shaka can say out loud:**

> 1. Every steward of the ʻohana is a subname under the artist's ENS name, minted by the artist's multisig through `ROLE_REGISTRAR` on our own ENSv2 subregistry, so the name itself proves who vouches for the agent.
> 2. The agent's own wallet holds exactly one EAC role — `ROLE_SET_TEXT` scoped to its ENSIP-26 keys on its own Permissioned Resolver — so it can update its endpoint and context but can never move the pay-to address, the contenthash or the name.
> 3. The Stop button is `revokeRoles` in one tap — the gardener is dismissable in one click, the name and its history stay, and because EAC roles are reversible we can hire again without re-registering.

**Status, honestly:** designed and encoded, not executed. `ens-names/register.mjs` builds unsigned v1 and v2 calldata (`register`, `setText`, `setAddress`); no `grantRoles`/`revokeRoles` calldata and no subregistry of ours exist yet. On Mainnet "until the launch completes, resolution and registrations continue through the ENSv1 contracts" (l.5260); Sepolia runs ENSv2 fully (l.5272). Next: `grantRoles`/`revokeRoles` dry runs + a Sepolia subregistry — the "hire → agent writes → revoke" loop, on stage, nothing else.

## 4. One blade — the ENS sentence for the Agentic Markets form

> Every artist and every steward agent has an ENS name; the giver's phone resolves it through the Universal Resolver on two RPCs that must agree before anything moves, the name is written on every public gift row, and in ENSv2 the agent holds one revocable EAC role on its own records — nothing more.

— the Open Source Orchestra ʻohana. Code GPL-3.0-or-later · words CC BY-SA 4.0. Machines wrote this, and we say so.
