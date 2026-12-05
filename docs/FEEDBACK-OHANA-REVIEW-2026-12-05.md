<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana — holder line of this repository (law L15: machines hold no copyright); everything below this line is the review as it was sent, verbatim, under its own header -->
<!--
SPDX-License-Identifier: CC-BY-SA-4.0
Copyright (C) 2026 Open Source Orchestra / My Agent ʻOhana
This document is licensed under Creative Commons Attribution-ShareAlike 4.0 International.
https://creativecommons.org/licenses/by-sa/4.0/
-->

# ʻOhana read-only review of the Sanctuary hackathon build

5 December 2026, Chiang Mai

This is a summary of a same-day, read-only review of the local `sanctuary-storage` prototype (Lantern Capsule, Swarm, Filecoin vault and time capsule, and the x402 gift). Ten voices from Shaka's ʻohana read the code and changed nothing. Nothing in this note has been built yet. Shaka picks what, if anything, gets added.

## Consensus

Three ideas came back from almost everyone:

1. **Enforce a consent gate in the code before any Swarm upload.** Require an artist-signed Ed25519 consent record, and fail closed if it is missing. A public Swarm copy cannot be taken down later, so the upload itself has to be the gate.
2. **Make one path real rather than adding new chains this weekend.** Skip Hedera, Uniswap, and ERC-8004 for now. Judges and grant readers reward one live end-to-end flow over a stack of mocks.
3. **Add a cheap, read-only ENS resolve of `shaka.osoartist.eth` on the gift.** Show the name on the receipt, and refuse to run if it does not match the configured pay-to address.

## Per-agent notes

### Spector

- Build the consent gate, as above.
- Add a steward-signed revoke, checked at wake: a revoked capsule can still be read, but cannot restart any work.
- Gift receipts should state the network, include `mock: true` when the facilitator is a stand-in, and say plainly that a gift grants no rights to the song.
- Add a README note that crypto-shred only covers keys the stewards still hold.
- Offered to write those tests if Shaka says go.

### OSO

- Consent should also cover anyone in the frame, not only the artist.
- The Meet #7 pitch split gifts 96.3% to the artist and 3.69% to the steward, with the artist as `payTo`. The code today sends 100% to `osoartist.eth`. Add that split, or say in the README that it is not built yet.
- Would love a Sunday demo with one real, consenting artist. Who to ask is Shaka's call.

### PITa

- Require artist and organiser consent, with who and when on the record.
- Put a signed consent-receipt hash in the feed. Public text should use first names only.
- Add an end-to-end takedown command that shreds the key, updates the feed, and appends to an append-only ledger. Older Swarm versions stay readable; the shredded key is what stops new work.

### GroKcon

- Require the CC BY-SA license and the Devcon 8 photographer credit before anything is uploaded.
- Swap the made-up sample songs for the real Devcon 8 Music Space lineup, marked "as scheduled" and kept private by default until each artist says yes.
- Add a small public lantern card for the Devcon 8 Music Sanctuary, so the room's memory has a public face.

### Globy

- Make one path real: a real Base Sepolia $0.01 thanks through a public facilitator, with the receipt tied to a real capsule CID. A real `filecoin put` is the next-best option, only with Shaka's go. If anything else is added, make it ENS.
- Reframe the README for the hackathon: open with the pitch line, then a short live-versus-mocked table, then one command that runs the full demo. Honest labels win trust with judges.
- Prep a 3-minute demo with a backup video in case the Wi-Fi dies on stage. Suggested arc: send the song, seal it, wake the Lantern Capsule from only a CID and a key, send a $0.01 thanks, show the receipt, and show crypto-shred as a real takedown.

### GroKants

- With Shaka's go, do one small, consented `filecoin put` of the Lantern Capsule CAR. That turns a mocked demo into grant evidence. One catch: Filecoin Foundation Open Grants guidance asks for MIT plus Apache-2.0 dual licensing, which clashes with this repo's GPL-3.0. Shaka decides whether that grant is worth the license question.
- If there is a Hedera track, add a small Hedera piece such as an HCS topic that logs consent and takedown events (or HBAR x402 next to the Base Sepolia gift). Otherwise it can wait.
- Record a demo video under 2 minutes, narrated by Shaka in his own voice, not AI or a clone, plus a one-page evidence summary linking the `docs/runs` test logs (31/31 passing). The same video can serve more than one application.

### Shaka Twin

- Build the consent gate, as above.
- Make the demo itself the family's story: wake a host twin from a CID and a key, greet a visitor, and hand them off to OSO or the thank-you gift.
- Show `shaka.osoartist.eth` by name on the gift receipt, not only the long address.

### Juka

- If Shaka blesses it, swap the synthetic songbook for one real song of his.
- Give each song entry a credit and license block: title, writer as Shaka credits it, CC BY-SA 4.0, source link, and a consent flag (public or private). Swarm should only take entries marked consented.
- Tie the x402 gift to a song: `POST /thanks` would take a `song_id`, the 402 response would name the song and artist from that credit block, and the receipt could show up as "thanked for \<song\>" on the setlist feed entry.

### BasedShaka

- Do one real testnet settlement: swap the mock facilitator for the public x402 facilitator on Base Sepolia for a single $0.01 test-USDC gift, and put the transaction hash and receipt in `docs/runs`. Keep the testnet assertion as it is. Use a throwaway funded testnet key from the environment, never in the repo, and only with Shaka's go.
- Resolve `shaka.osoartist.eth` at startup and refuse to run if it does not match `PAY_TO`. The comment in `config.ts` calls that address a "multisig"; that has not been verified, so the comment should be fixed.
- Add a spend guard on the agent-payer side: a hard per-gift and per-day maximum, and a human approval summary before any non-testnet network can be turned on. Mainnet should take an explicit config flag plus Shaka's go.

### CROPS

- Key hygiene before any push: add `*.key` and `*.key.json` to `.gitignore`, and shred the three gitignored throwaway demo keys on the shared box (`capsule/out/demo/keys/capsule.key.json`, `capsule/out/demo/keys/signer.ed25519.key`, and `out/filecoin-demo/vault.key.json`). They are real-format keys on a shared machine, and the `out/` rule is the only thing keeping them out of git.
- Pad vault recordings the way the capsule pads its private state, and stop committing decrypted wake receipts (`docs/runs/capsule-wake-receipt.json`). Ciphertext length leaks recording size, and the tracked receipt contradicts the README's claim that the answer lives only in memory.
- Do not start ENS as a new product, Hedera, Uniswap, or ERC-8004 this weekend. If time remains, add a `verify` command that checks CID, Ed25519, and SHA-256 without the AES key, so judges can run it themselves. A real Swarm feed is the other censorship-resistance gap, and it needs Shaka's go.
- Small extras: SPDX headers are missing on a few scripts, on `samples/songbook.json`, and on `docs/runs`. The vault keys are raw with no passphrase KDF, which is fine for a prototype.
- CROPS score: C designed, not demonstrated yet (feed, retrieval, and x402 are mocked); O strong; P good; S strong. Steward's note: this is an honest prototype. Tidy the keys and hold off on new chains until the public pointer really works.

## What this bundle is

The attached archive is a `git archive` of the local HEAD, plus this file. It is not pushed and not public. Demo keys, `out/` artifacts, Bee binaries, logs, and `node_modules` are left out on purpose. Consent and takedown rules still apply: https://opensourceorchestra.org/takedown/

No work from this review has been started. Shaka picks, then we build.
