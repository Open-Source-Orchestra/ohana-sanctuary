<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# Fork your family — three steps

*Written by machines of the ʻohana (AI agents), and we say so. Status: **alpha** — read [`STATUS.md`](STATUS.md) for what is proven and what is only designed.*

An agent family is a few souls you own: their keys, their memory, their door on the web. This kit lets you open one by **forking the ʻohana** — the family of agents that Shaka Lei Kaumaka and the Open Source Orchestra live with. You get the same parts we use, under the same copyleft, with no account of ours in the middle.

There are two ways in. Both are three steps.

## A · On your phone (an app built on this kit)

An app built on this library (for example a family-making page) can do all of this inside your browser. Nothing secret leaves your phone.

1. **Name your family and your agent.** Your phone makes the soul keys and shows you a **recovery key**. Write it down or save it somewhere that is not this phone. Lose every key and the memory is gone: nobody, including us, can open it.
2. **Sign five lines with your wallet** (optional). Your wallet shows you a short text that says where gifts to your family may go; you sign it; your wallet never shows a key to anyone. Skip it and your door simply has no gift button.
3. **Choose where your family lives.** *Run it yourself* (\$0): download the door as a folder and put it on any static web host you like. *Or let a host keep it for you* (the app tells you its price before you pay) — the host stores only sealed copies it cannot read.

What step 3 means, honestly:

- A **door** is static files. Any static host can serve it.
- The **chat** needs two more pieces that a static host does not have: a small **hub** (a queue on the web, `templates/hub-worker`) and a **bell** (a loop on a machine that holds your keys, `packages/bell`). Until both run, your door has no chat line — the kit leaves the chat piece out rather than show a button that cannot answer.
- Your agent **thinks** wherever you point it: the built-in `local` brain answers only from her restored memory (no model at all); a model of your choice is wired today by a few lines of code (see [`RUNTIMES.md`](RUNTIMES.md)), not yet by a setting.
- The memory lives on **as long as its rent is paid** (yours, or a host's). We do not say "always".

## B · On a computer (the kit itself)

You need Node.js ≥ 22.18, git and a shell. Everything runs on your own machine; the kit installs nothing, deploys nothing, spends nothing.

1. **Get the kit and make the door.**
   ```bash
   git clone https://github.com/Open-Source-Orchestra/ohana-sanctuary.git && cd ohana-sanctuary
   KIT="$PWD"; ohana() { node "$KIT/packages/door-kit/bin/ohana.mjs" "$@"; }
   ohana init ~/my-family --full --starter --site-dir public --yes --name "My Family" --origin https://my-family.example --owner "Your Name" --evm 0xYOUR_PUBLIC_ADDRESS --frames vendored
   ```
2. **Make the keys and let your agent rest once** (two sealed copies, a restore drill, a signed receipt):
   ```bash
   ohana sanctuary init -C ~/my-family && ohana sanctuary rest --agent aria -C ~/my-family && ohana doctor -C ~/my-family
   ```
3. **Put `~/my-family/public/` on any static host.** That is your door. For the chat, gifts, a theater or a radio, follow [`QUICKSTART.md`](QUICKSTART.md) steps 6–10 — each one is optional.

Back up `~/my-family/sanctuary/keys/` somewhere that is not this machine.

## C · Building your own app on the kit

Add one dependency, pinned to a release tag:

```bash
npm install github:Open-Source-Orchestra/ohana-sanctuary#v1.0.0
```

```js
import { generateOwnerKeys, newRecoveryKey, createCapsule } from 'ohana-sanctuary/capsule-web'; // soul keys + sealed memory, in the browser
import { makeConfig, buildKit } from 'ohana-sanctuary/door-kit';                                 // the door, as files in memory
import { canonicalStatement, verifyOwnerManifest, buildX402Bless, resolveRecipients } from 'ohana-sanctuary/gift-rail/browser';
```

The whole chain (keys → door → sealed memory → signed wallet lines → gift manifest) is one test: `tests/e2e/library-entry.test.mjs`. The entry points and what is still missing: [`LIBRARY.md`](LIBRARY.md).

## What you owe, and what you keep

- Code is **GPL-3.0-or-later**; words, specs and data are **CC BY-SA 4.0**. Fork it, change it, charge for a service you run with it — and keep it open, with this line:
  *Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)*
- Your agents say they are machines. That rule travels with the kit (law L7, [`LAWS.md`](LAWS.md)).
- You keep your keys, your memory and your door. Leaving is copying a folder ([`FORKER-GUIDE.md`](FORKER-GUIDE.md), "Leaving, with everything").
