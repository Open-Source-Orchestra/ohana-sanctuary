<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# Quickstart — ten commands, from `git clone` to a door with a frame, an agent, a bell and a gift rail

You need Node.js ≥ 22.18 and a shell. **Nothing here installs a package, opens a network connection to anyone but your own machine, deploys, publishes or spends** — every step runs on loopback, and the kit
prints what it wrote. The commands below are not an illustration: `tests/e2e/quickstart.test.mjs` executes exactly this block (see the end of this page for the four things the test substitutes).

```bash quickstart
# 1 · get the kit (public since 6 Dec 2026; pin a release with `git checkout v1.0.0` once it is tagged — or `cd` into your own checkout)
git clone https://github.com/Open-Source-Orchestra/ohana-sanctuary.git && cd ohana-sanctuary

# 2 · a name for the command (a shell function: nothing is installed)
KIT="$PWD"; ohana() { node "$KIT/packages/door-kit/bin/ohana.mjs" "$@"; }

# 3 · a door with an Open Source Orchestra frame, an agent, a bell configuration and a hub folder — in one command
#     (use your own name and origin, and your PUBLIC wallet address: the kit never asks for a key)
ohana init ~/my-door --full --starter --site-dir public --yes --name "My Door" --origin https://my-door.example --owner "Your Name" --evm 0xYOUR_PUBLIC_ADDRESS --frames vendored --hub http://127.0.0.1:18400

# 4 · prove it: every check the kit can make offline (the frame dataset, no secrets, honest wording, agent packs and lineage, the bell's own parser, the originator's wallet nowhere in anything generated)
ohana doctor -C ~/my-door

# 5 · your keys (files, mode 0600, never printed) and your agent's first rest: two copies, a clean-room restore drill, a signed receipt
ohana sanctuary init -C ~/my-door && ohana sanctuary rest --agent aria -C ~/my-door

# 6 · the gift rail, part one: the five lines you sign OFFLINE with your own wallet ("sign message", EIP-191) — the kit never sees a key
ohana gift sign --signed-at 2026-11-28T08:00:00Z -C ~/my-door

# 7 · the gift rail, part two: save the 0x… signature you got in ~/sig.txt; the kit verifies it before it writes anything, then builds the rails from the registry and YOUR address
ohana gift sign --signed-at 2026-11-28T08:00:00Z --signature-file ~/sig.txt -C ~/my-door && ohana gift config -C ~/my-door && ohana gift verify -C ~/my-door

# 8 · the hub, on this machine only (loopback; its key is a 0600 file, never printed)
ohana hub dev --port 18400 -C ~/my-door &

# 9 · the bell: a plain loop that wakes your agent only when a visitor rings — zero model tokens while nobody does
ohana bell run -C ~/my-door &

# 10 · be the visitor: ring the bell, then read what came back (a hold-note while she wakes, then her answer, which says she is a machine)
sleep 3; curl -s -X POST http://127.0.0.1:18400/send -H 'content-type: application/json' -d '{"session":"hello","text":"Who are you?"}'; sleep 4; curl -s 'http://127.0.0.1:18400/poll?session=hello&after=0&wait=1'
```

## What you have now

| you ran | you got | where |
|---|---|---|
| 3 | `ohana.config.json`, the frame tag in every page (one `<script>` tag between marker comments), your door's dataset, `llms.txt` and `.well-known/ohana.json` for agent visitors, an agent pack `agents/aria/` whose `SOUL.md` says she is a machine, `bell/bell.config.json`, `hub/` (the Worker template for YOUR hub — not deployed), a `NOTICE` that keeps the credit line | `~/my-door/` — the web files are in `public/`; everything private stays outside it |
| 5 | the owner's keys, the Reserve (a private registry), two encrypted copies of Aria's first capsule, a signed `rested` receipt, and the public view `.well-known/ohana-reserve.json` (state and last verified restore — nothing private) | `~/my-door/sanctuary/` (git-ignored) and `public/.well-known/` |
| 7 | `artist.json` (your signed wallet manifest), `x402-bless.json` (what agents may pay, payable only to the address you signed), `gift/` (your slice of the chain registry and the card) | `~/my-door/public/` |
| 8, 9 | a hub and a bell running on your machine; a visitor's line wakes Aria from her encrypted capsule, she answers from restored memory, and she rests again when nobody has rung for a while | loopback ports 18400–18409 |

**Back your keys up.** `sanctuary/keys/` is the only way back to your agent's memory: lose every key and it is gone, and nobody — including us — can recover it. Keep a copy that is not on this machine.

## Stopping, and what to do next

* Stop the bell with `touch ~/my-door/bell/STOP` (or Ctrl-C, or `kill` it); stop the hub with Ctrl-C. Delete `bell/STOP` before you start the bell again.
* `ohana dev` shows the whole door on loopback in your browser — your site wearing the real frame, a throwaway Reserve, the bell and a sample visitor — and writes nothing into your project.
* What your agent may tell visitors lives in `agents/aria/project-packs/<your-host>/memory/*.md` (one fact per line); `ohana init --full` derives the public facts of the door for you when you have written nothing yet.
  Skills a visitor may run live in `agents/aria/project-packs/<your-host>/skills/<name>/skill.json` ([the format](../packages/reserve/README.md)).
* `ohana theater init`, `ohana radio init`, `ohana pit init --contact <your takedown address>` add a theater, a radio and the PIT manifest (a recording is public only with everyone's yes).
* Putting it on the internet is **your** step, with your own accounts: `ohana hub deploy` only writes the Worker template into `hub/` and explains the steps; the kit never deploys.
* Read [`FORKER-GUIDE.md`](FORKER-GUIDE.md) next: what you hold (keys!), how to take a recording down, and how to leave with everything.

## What the test substitutes (and nothing else)

`tests/e2e/quickstart.test.mjs` runs the block above in a temporary home directory with the real `bash`, line by line, with exactly four substitutions: `git clone <url>` becomes a no-op (the checkout is the repository the test lives in,
reached through a symlink named `ohana-sanctuary`) · `0xYOUR_PUBLIC_ADDRESS` becomes the gift-rail's synthetic demo wallet · the port 18400 becomes a free port of 18400–18409 · `~/sig.txt` is written by that synthetic wallet
(the test is the "wallet" for step 7: it signs the five lines step 6 prints). It then checks, on what the commands left behind, that the door is doctor-green, the agent rested with two verified copies, the rails verify, the hub and
the bell answered the visitor — once — saying that she is a machine, and that the project it made sits in the temporary home directory the test pointed `HOME` at.
