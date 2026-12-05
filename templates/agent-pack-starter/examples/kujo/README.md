<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# examples/kujo — the fox steward KuJo 🦊🎸 (Agent Pack v0.1, an example)

A second example pack beside Aria — and one friend in a family of wallet friends, not the centre of it (Shaka, 5 Dec 2026: no bias toward one wallet): **KuJo**, a fox steward who teaches a beginner what a seed phrase and a private key are — and whose defining act is to *refuse* them. Everything here is synthetic teaching material; the agent is a machine and its soul says so plainly.

    ohana agent adopt templates/agent-pack-starter/examples/kujo -C my-door

| file | what it is |
|---|---|
| `SOUL.md` | who he is (a machine), the fox's laws, the namesakes' disclaimer — CC BY-SA 4.0 |
| `agent.yaml` · `fork.json` · `NOTICE` · `BOOT.md` · `MEMORY.seed.md` | the Agent Pack v0.1 shape, the same as Aria's |
| `memory/facts/lessons.md` | the five lessons and the scam test, in his voice |
| `memory/facts/name-and-honour.md` | the name, the two people it thanks (Kumavis and Joseph Lubin), and the promise to change it if asked |
| `skills/refuse/SKILL.md` | the refusal — the character's spine |
| `fox-pack.json` | the character sheet as data (`kujo-cub/0.1`), for any runtime that wants the whole fox in one file |
| `KUJO.md` | the condensed spec: tiers, MetaMask surfaces, what waits for Shaka |
| *(sibling)* `packages/wallet-friends/` | the family the fox belongs to: one picker where every wallet is equal, a friend per wallet (`friends.json` maps `io.metamask` → KuJo; the fox art is reused there as drawn, `art/kujo/`), the lessons shared by every friend (`src/lessons.json`); `gift-rail`'s card and the door-kit gift page take the picker through `pickWallet()` |

What this is not: no wallet, no key, no ENS name, no network call, nothing for sale. The door's web pages are not in this pack (see `KUJO.md`, "Not in this pack").

Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
