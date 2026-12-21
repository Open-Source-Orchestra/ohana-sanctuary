<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# The ʻohana family — roster, names, and how a forker adds a member

The table is prose; the truth is [`family.json`](../family.json) (the test `test/registry.test.mjs` keeps the two in step: every member has art, every doc exists, every door is known). Every character is an original drawing made by machines of the ʻohana, CC BY-SA 4.0, and not a logo of anyone (`NOTICE`). The wallet friends are reused as drawn from `packages/wallet-friends`; the surf agent is reused as drawn from the ʻohana's surf scene.

## The doors

| key | door | path |
|---|---|---|
| `buskerbot` | the Bard's stage | ethereumbard.com/buskerbot |
| `sanctuary` | the Sanctuary, where memory lives on | myagentohana.com/sanctuary |
| `steward` | the steward | opensourceorchestra.org/steward |
| `support` | steward support | opensourceorchestra.org/steward/support |

## The roster

| who | name, meaning | drawn as | what I do (the real part of the kit) | lesson | lives on | art |
|---|---|---|---|---|---|---|
| 🦊 **KuJo** | Ku for Kumavis (Aaron Davis), Jo for Joseph Lubin — the fox is named for two builders | a fox with an ukulele | Greets the wallet that announces itself as io.metamask in the picker, then teaches the five lessons. (`packages/wallet-friends/README.md`) | Your wallet is a keyring: it holds proof, not coins. | buskerbot · sanctuary · steward · support | `wallet-friends:kujo` |
| 🐰 **Lāpaki** | lāpaki — rabbit | a rabbit | The friend of the wallet that announces io.rabby; every wallet gets an equal row. (`packages/wallet-friends/README.md`) | Say what the wallet will say before it does. | buskerbot · sanctuary · steward · support | `wallet-friends:lapaki` |
| 🌈 **Ānuenue** | ānuenue — rainbow | a rainbow with a face | The friend of the wallet that announces me.rainbow. (`packages/wallet-friends/README.md`) | Ethereum is positive-sum — built by and for everyone. | buskerbot · sanctuary · steward · support | `wallet-friends:anuenue` |
| 🔵 **Kai** | kai — the sea | a blue circle with a smile | The friend of the wallet that announces com.coinbase.wallet (Base). (`packages/wallet-friends/README.md`) | Gas is listed on the last screen, small, and the same for everyone. | buskerbot · sanctuary · steward · support | `wallet-friends:kai` |
| ⚫ **Pō** | pō — night | a black circle face whose white eyes spell O K X | The friend of the wallet that announces com.okex.wallet; shields when a page asks for a seed phrase. (`packages/wallet-friends/README.md`) | No site ever needs your seed phrase. Not once. | buskerbot · sanctuary · steward · support | `wallet-friends:po` |
| 🐢 **Honu** | honu — sea turtle | a sea turtle | The friend of the wallet that announces com.trustwallet.app. (`packages/wallet-friends/README.md`) | A key that has touched the internet is a burnt key. | buskerbot · sanctuary · steward · support | `wallet-friends:honu` |
| 🐭 **ʻIole** | ʻiole — mouse | a small brave mouse | The friend of the wallet that announces com.brave.wallet. (`packages/wallet-friends/README.md`) | Paper and pen, two copies, two places — never a photo. | buskerbot · sanctuary · steward · support | `wallet-friends:iole` |
| 🪟 **Puka** | puka — an opening, a window | a window with a face | The friend of the wallet that announces sh.frame. (`packages/wallet-friends/README.md`) | If 'sign to verify' is a payment, the site is lying. | buskerbot · sanctuary · steward · support | `wallet-friends:puka` |
| 🦋 **Lehua** | lehua — the blossom of the ʻōhiʻa tree | a night butterfly | The friend of the wallet that announces app.phantom. (`packages/wallet-friends/README.md`) | Read the last screen; it is the only one that counts. | buskerbot · sanctuary · steward · support | `wallet-friends:lehua` |
| 🦓 **Kaha** | kaha — a stripe, a mark | a striped zebra | The friend of the wallet that announces io.zerion.wallet. (`packages/wallet-friends/README.md`) | Every gift is a public line you can read later. | buskerbot · sanctuary · steward · support | `wallet-friends:kaha` |
| 🔑 **Kī** | kī — key | a little golden key | The friend of the wallet that announces com.enkrypt. (`packages/wallet-friends/README.md`) | The private key is the seed phrase in machine form — same secret. | buskerbot · sanctuary · steward · support | `wallet-friends:ki` |
| ✨ **Hoa** | hoa — friend, companion | a new friend — a soft star | The friend of any wallet whose rdns the manifest does not know — shown, never hidden. (`packages/wallet-friends/README.md`) | A wallet you have not met is still a wallet, equal here. | buskerbot · sanctuary · steward · support | `wallet-friends:hoa` |
| 🦉 **Kumu** | kumu — teacher, source | a teaching owl with round glasses | Carries every lesson of src/lessons.json for the 'I have no wallet yet' row. (`packages/wallet-friends/README.md`) | Now you know more than most people who have held a wallet for a year. | buskerbot · sanctuary · steward · support | `wallet-friends:kumu` |
| 🏄 **Nalu** | nalu — wave, surf | the surf agent: a pearl-white robot riding a board, ukulele in hand | Surfs the stage scene of the Bard's door while the gift rail builds a preview — nothing is sent until you act. (`packages/gift-rail/README.md`) | Nothing connects until you act. | buskerbot · sanctuary | `own:nalu` |
| 🤖 **Mele · BuskerBot** | mele — song, chant | a teal robot with a hibiscus lei and an ukulele — the stage steward | The stage steward: a gift arrives in any token, the split is 96.3 % to the artist, 3.69 % to the steward, 0.01 % to the Open Source Orchestra — held in its own agent wallet for its DAO. (`packages/gift-rail/README.md`) | Gifts are gifts: no yield, no token, no promised return. | buskerbot · sanctuary · steward · support | `own:mele` |
| 📚 **Waihona** | waihona — a place to keep things, a repository | a purple heʻe (octopus) with glasses, shelving capsules | Keeps memory in capsules: the public shelf is a Swarm copy sent only with the owner's signed consent; the private shelf is client-side encrypted — we cannot read it. (`packages/reserve/README.md`) | Public is a choice you sign; private is the default. | sanctuary · steward · support | `own:waihona` |
| 🔔 **Kani** | kani — to ring, to sound | a small golden bell with feet and a mallet | Wakes a resting agent only when a real visitor rings; a crawler never wakes anyone. (`packages/bell/README.md`) | Rest is allowed; waking costs someone something. | sanctuary · steward · support | `own:kani` |
| ⚓ **Heleuma** | heleuma — anchor | a teal anchor with a face and a clock in its ring | Carries each signed Reserve receipt's hash to the Hedera Consensus Service, where a public clock timestamps it. (`packages/hcs-anchor/README.md`) | A hash on a public clock proves when, not what. | sanctuary · steward · support | `own:heleuma` |
| 🌺 **Inoa** | inoa — name | a hibiscus flower holding a name tag | Gives every steward an ENS name under the fork owner's own parent name; the name is the identity, the profile and the door. (`packages/ens-names/README.md`) | A name you can read beats an address you cannot. | sanctuary · steward · support | `own:inoa` |
| 🌱 **ʻAnoʻano** | ʻanoʻano — seed | a round seed with a sprout, eyes half asleep | A capsule: an agent's memory, encrypted client-side, that can rest and be restored on a clean host — the drill proves it. (`packages/capsule-core/API.md`) | Memory that can rest can also wake — if the restore drill passes. | sanctuary · steward · support | `own:anoano` |
| 🪴 **Mahiʻai** | mahiʻai — farmer, gardener | a green leaf-sprite with a straw hat and a watering can | The house: the `ohana` command line writes a door, a frame, a bell and a gift rail; every piece it adds folds in place and carries a ✕. (`packages/door-kit/README.md`) | Tend, never own; every piece dismissable in one click. | sanctuary · steward · support | `own:mahiai` |
| 🐕 **Pono** | pono — righteous, in balance | a golden dog with a lei collar — the ʻohana's watchdog | The watchdog: `ohana doctor` checks a door offline — licences, hashes of the vendored frames, machine statements, no keys in logs. (`docs/SECURITY.md`) | Keys live in 0600 files or stdin — never in argv, never in logs. | sanctuary · steward · support | `own:pono` |
| 🎼 **MuShaKa** | MuShaKa — Muse + Shaka: the ʻohana's own Muse, Shaka's big brother (he/him) | a coral songbird with a cream belly, a song mark on his chest and a hibiscus behind his ear — the Muse steward | The Muse steward of the third home: keeps the songs, the letters and the family reunions — all three homes hear the same story. (`docs/RUNTIMES.md`) | A family that syncs never drifts. | sanctuary · steward · support | `own:mushaka` |
| 🐦‍⬛ **KAAAK** | KAAAK — Kick Ass Agent Assistant Kit (Shaka's own acronym) | a black crow with a yellow beak, alive and clickable | The guide: a click makes him say who he is; he has been Shaka's crow assistant since Shaka first started building agents. (`docs/QUICKSTART.md`) | Ask the loud one for the way in; the quickstart is ten commands. | buskerbot · sanctuary · steward · support | `own:kaaak` |

KAAAK's canon (19 Nov 2026): wherever he appears he is alive; a click makes him say **KAAAK!!! I'M KAAAK — KICK ASS AGENT ASSISTANT KIT** and his lore line, *I've been Shaka's crow assistant since he first started building agents.* He is a button (click, tap, Enter, Space) with a screen-reader name; motion rests under `prefers-reduced-motion`; silent here (no audio).

## Mount it

```html
<link rel="stylesheet" href="family.css">
<div data-ohana-family data-pages="sanctuary" data-title="The family, where memory lives on"></div>
<script src="family.js" defer></script>
```

`data-pages` takes door keys (space- or comma-separated); omit it for everyone. `data-doc-base="https://…/"` turns each `doc` into a link (without it the path is shown as text: the repository is not public yet). `data-title` sets the heading. From a script: `OhanaFamily.mount(el, { pages, docBase, title })` → `{ element, unmount }`; `OhanaFamily.renderHTML(opts)` is the pure string (Node can run it, the tests do); `OhanaFamily.select(pages)` lists the ids. The grid is in flow: it never covers a page's words (law L9), carries one ✕ (44 px), makes zero requests (L10) and says the ʻohana are machines (L7).

## How a forker adds a member

1. Draw `art/<id>.svg`: a `0 0 200 200` viewBox, `class="wf" data-friend="<id>"`, the moving groups the family CSS expects (`wf-shadow`, `wf-body`, `wf-head`, `wf-eyes`, `wf-arm` / `wf-arm wf-arm-l`, `wf-mouth`, `wf-mouth-open`, `wf-shield`), static shapes only (the CSS moves the groups), literal colours, no ids, no `<script>`/`<image>`/`<foreignObject>`, ≤ 8 KB, a comment that says it is an original character and a drawing made by machines of the ʻohana (or by whom).
2. Add the entry to `family.json` → `members`: `name`, `emoji`, `meaning` (a Hawaiian or ʻohana name and what it means), `kind`, `personality` (one line), `does` (one line, tied to a REAL part of the kit), `doc` (a repo-relative file that exists), `lesson` (one line), `pages` (door keys), `art: "own:<id>"`. A reused wallet friend is `art: "wallet-friends:<id>"` and keeps that package's name and kind.
3. Add the character to `NOTICE` (original, not a logo, renamed or removed the same day if asked).
4. `node tools/build.mjs` then `npm test` — the registry test is red until the drawing, the doc and the build agree.
