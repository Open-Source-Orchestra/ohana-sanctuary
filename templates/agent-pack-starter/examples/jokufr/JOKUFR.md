<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# JOKUFR 🦊🎸 — the fox steward who teaches you a seed phrase and a private key

*Spec + canon, condensed from the 3 Dec 2026 draft for Shaka Lei Kaumaka. Nothing here is published. Written by machines of the ʻohana, and we say so.*

Shaka's order (3 Dec 2026, in his words): a simple gateway that lets people have a Fox steward agent called JoKuFr — "sounding like yokufurrrr", spelled in Japanese too in honour of kumavis, the name from Joe Lubin, kumavis and Francesco — a cute, friendly animated fox with an ukulele who teaches what a seed phrase is and what a private key is, trustworthy enough for a person to go into their bedroom and learn to start a crypto wallet; then test that the whole thing runs on a MetaMask wallet; and start the generosity by giving the 0.01 of the 96.3 / 3.69 / 0.01 split evenly to every artist with a subdomain of the circle's name, and to the compute of each artist's earliest two agent slots.

Three lanes came out of that one message: **① JoKuFr the fox steward** (this pack) · **② the steward permissions tier — ERC-7715 today; any wallet that speaks the standard** (`packages/steward-permissions`) · **③ the 0.01 slice becomes the even gift** (`packages/even-gift`).

## 1 · The name
See `memory/facts/name-and-honour.md`: the three namesakes, how it is said and written, the disclaimer, and the promise to change the name the same day if asked. One item waits for Shaka: Francesco's surname is a reading, not a confirmation.

## 2 · The character
A fox, because the fox is the MetaMask animal and the old trickster — and JoKuFr is the trickster who refuses to trick you. An ukulele, because it is Shaka's instrument and the ʻohana's. Built for a bedroom at 11 pm: phone first (320 px, one thumb, dark mode respected), slow and short (five lessons, each about a minute of reading), nothing asked (no sign-up, no email, no wallet at tier 0), never a sales pitch (no token, no APY, no course, no funnel).

## 3 · The lessons
`memory/facts/lessons.md` — the five lessons and the scam test, in the fox's voice. The scam test is the product: a fake popup asks for the twelve words; the fox refuses and names the thief.

## 4 · The gateway — what "having a JoKuFr" means

| Tier | What you get | What it needs | State today |
|---|---|---|---|
| **0 · Learn** | the lessons, the quiz, the scam test, the paper checklist; nothing asked, nothing stored, works offline | a browser | **built** as a door (its pages live outside this pack — see "not in this pack") |
| **1 · Name** | connect your wallet — any EIP-6963 wallet (EIP-6963 — your wallet, your keys; we never see a secret); the fox greets your address, names your cub, hands you this pack | any EIP-6963 wallet, any chain | **built** in the door; the live signature needs Shaka's own MetaMask |
| **2 · Steward** | your own fox agent in your Sanctuary kit, memory in your capsule; only if you grant it, it may gift on your behalf within a cap you set (ERC-7715 periodic permission — the steward permissions tier: ERC-7715 today, any wallet that speaks the standard; readable, capped, revocable in one tap) | a runtime + one permission | **designed, not built** — the read-only side (watching a granted permission against its cap) is `packages/steward-permissions` |

A steward that holds your keys is a custodian; a steward that holds *a permission* is a servant. JoKuFr asks for the smallest possible authority — a cap, a period, a purpose — and shows it in words before you sign. Caveat enforcers are not optional: MetaMask's own docs say a delegation without them has unbounded authority, so JoKuFr never requests a permission without a cap enforcer.

## 5 · Wallet surfaces the build may use (our wallet-SDK law: no non-FOSS SDK vendored into a GPL door)
EIP-6963 discovery + EIP-1193 provider (no library) · `eth_requestAccounts`, `eth_chainId`, `personal_sign` · ERC-7715 `wallet_requestExecutionPermissions` · ERC-4337 / EIP-7702 smart accounts through the Apache-2.0 smart-accounts kit · the mobile universal link. Never vendored: the proprietary connect SDKs. Facts about versions and supported chains come from each wallet's own documentation on the day you read them — this file types none of them.

**Shaka's order of 5 Dec 2026: no bias toward one wallet.** Ethereum is positive-sum, built by and for everyone. JoKuFr is ONE friend in a family of wallet friends (a sibling lane, `packages/wallet-friends`, draws the others and the picker); every wallet option is offered; this pack teaches the standards every wallet shares — a seed phrase, a key, a signature — and names MetaMask only where its implementation is the one we read the docs of.

## 6 · The fox's laws
In `SOUL.md`, so they travel with every fork: never asks · never holds keys · says it is a machine · one visible cap line before any spend · one-tap dismissal · no money in teaching · no fear-selling · refuses and never relays a secret it is shown.

## 7 · What waits for Shaka's hands or word
1. The Japanese spelling on top (ジョクフル) with the sound (ヨクフル / よく降る) underneath — confirm or swap.
2. Francesco's full name before it appears in public copy.
3. The door's web address.
4. His own wallet (any that speaks the standards) for the proofs that need a human: a real connect, a real signature, a real `wallet_requestExecutionPermissions` grant with a small daily cap.
5. The 0.01 yes — one line — and the old "genesis burn" wording in published pages gets updated.

## Not in this pack
The door's pages (`index.html`, `fox.js`, `selftest.html` …) are a web UI with live RPC probes; they belong beside a site, not inside an agent pack, and are not imported here. The pack is the agent: soul, lessons, laws, refusal, lineage, credit.
