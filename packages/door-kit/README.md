<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# `packages/door-kit` — the `ohana` command line and the pure generators behind it

Give any front door an **Open Source Orchestra frame**, say to **agents** what a door says to humans, and keep the way open for gifts, a theater, a radio,
a bell and a Sanctuary — from one folder, in sixty seconds, without ever putting a secret on a page.
Contract: [`spec/door-0.1.md`](../../spec/door-0.1.md). Public API for the browser wizard: [`API.md`](API.md). Decisions and findings: [`docs/SPEC-NOTES.md`](../../docs/SPEC-NOTES.md).

```bash
node bin/ohana.mjs init my-door --starter --yes --name "My Door" --origin https://my-door.example --owner "Your Name"
node bin/ohana.mjs doctor -C my-door         # everything checkable offline
node bin/ohana.mjs door add --check -C my-door    # exit 1 if anything would change
```

Zero runtime dependencies · Node ≥ 22.18 · ES modules · `npm test` (from this folder) runs the suite offline.

## What `ohana init` writes

| level | flag | writes |
|---|---|---|
| 0 | `--frame-only` | `ohana.config.json` · `frames/doors/<host>.json` (the dataset) · **one `<script>` tag between marker comments before `</body>` of every page** · `NOTICE-ohana-sanctuary` |
| 1 | *(default)* | + `llms.txt` (≤ 4 KB) · `.well-known/ohana.json` · a `.gitignore` block for private sanctuary state |
| 2 | `--full` | + an agent pack (`agents/<slug>/`, its `SOUL.md` says plainly that the agent is a machine) for the default agent · `bell/bell.config.json` (generated from `ohana.config.json`; the bell's own parser reads it; your tuning is kept) · `hub/` (the Cloudflare Worker template for YOUR hub, verbatim, only where nothing is yet — nothing is deployed). The sibling lanes (gift · PIT · theater · radio · sanctuary) are separate commands — see below |

`--frames vendored` (the default for a NEW door) ships an **unmodified** copy in `vendor/frames/` with its `NOTICE`, `LICENSE` and `LICENSES/` (the AGPL §7(b) credit travels): no third-party code is loaded by your pages, and `ohana doctor` checks every file against hashes **pinned in the kit** — not against the project's own manifest. `--frames cdn` loads `frames.js` from the CDN: whatever the CDN serves that day runs on every page, so the doctor warns until you **pin** a versioned file (`frame.pin {version, integrity}` — the tag then carries the Subresource Integrity hash and `crossorigin`; you state the hash, the kit never guesses one for a file it does not hold). An existing door keeps the host it has.
Re-running is **idempotent**: markers are replaced, never duplicated; `--dry-run` prints a unified diff and writes nothing; `--check` exits 1 when anything would change.

## Exit codes
`0` ok · `1` a check failed / changes pending · `2` usage (unknown option, invalid config, a sibling package not built yet) · `3` **refused by a law**:
a key/passphrase/token/seed on the command line (L2) · a secret-looking value in the config or in an agent pack (L3) · a wallet that fails its EIP-55 checksum or looks like a private key · a path that leaves the project ·
a broken agent lineage (L14) · a dataset that could route a visitor's gift to the originator (**L21**) · a tampered vendored frame. Messages carry rule ids and JSON pointers, **never the offending text**. No colour unless stdout is a terminal. No stack traces.

## Commands
`init [dir]` · `door add` · `agent new <slug>` · `agent adopt <pack-dir|slug> [--as NEW-SLUG] [--exclude-flagged]` · `doctor [--json] [--audit]` — and the commands that talk to the sibling packages (**all wired**):

| command | wired to | what it does |
|---|---|---|
| `gift sign` · `gift config` · `gift verify` | `packages/gift-rail` | The owner signs five lines OFFLINE; the kit verifies the signature before writing `artist.json`; `gift config` writes `gift/` (registry slice, page, the browser card) and — only for a verified owner — `x402-bless.json` + the rails; the 🌊 door becomes a plain link to `gift/` |
| `pit init\|check` · `theater init\|add` · `radio init\|add` | `packages/pit-kit` | Folders `pit/`, `theater/`, `radio/`; the contact for takedowns is YOURS (`owner.contact` or `--contact`). The 📺 and 📻 pieces appear only for what exists; the radio lists only tracks published with consent |
| `sanctuary init\|register\|keys\|status\|rest\|wake\|drill` | `packages/reserve` (+ capsule-core) | Keys are 0600 files, never printed. `register` puts `agents/<slug>/` in the Reserve — the public pack is mapped into the Reserve's sandbox layout by **one function** (`src/kit/sandbox.mjs`, see *Pack ≠ sandbox* below). The public view is written to `.well-known/ohana-reserve.json` |
| `bell once\|run` | `packages/bell` over the real Reserve | `once`: one poll round, every line finished, idle agents rested, exit (cron). `run`: until `touch bell/STOP`, Ctrl-C or SIGTERM. A sleeping agent wakes **only when a visitor rings**; polling costs zero model tokens. Refuses (3) a loose hub-key file, a second bell on the same queue, a secret in the config |
| `failover --to <runtime> --agent <slug> [--blackout]` | `packages/reserve` | The blackout button: restore the agent on another runtime of `sanctuary.runtimes` (a laptop, any OpenAI-compatible server). Graceful = rest first (nothing lost); `--blackout` = from the last capsule, saying how many growth events it did not hold. The door's beacon then says which runtime is thinking |
| `hub dev\|deploy` | `packages/bell`, `templates/hub-worker` | `dev`: a loopback hub on 18400–18409 (its key is read only if the file is 0600 and ours — a looser or linked one is refused, exit 3). `deploy`: writes the Worker template into `hub/`, never deploys |
| `dev [--once]` | all of the above | The whole door on loopback in one command, **writing nothing into your project**: your site on 18410–18419 wearing the real frame (chat + totem pointed at the local hub, in the response only), a local hub, a THROWAWAY Reserve built from your packs, the bell, and a sample visitor who rings once |

### Pack ≠ sandbox — the one rule
`agents/<slug>/` is the **public pack** (Agent Pack v0.1). The Reserve's sandbox / capsule layout is **derived** from it, never edited by hand (`deriveSandbox`, `src/kit/sandbox.mjs`; `agent adopt` reports it, `sanctuary register` stages exactly it):

| pack | sandbox |
|---|---|
| `SOUL.md` `agent.yaml` `fork.json` `BOOT.md` `NOTICE` | `core/<same name>` — byte for byte |
| `MEMORY.seed.md` | `memory/MEMORY.seed.md` |
| `memory/**` `skills/**` `tasks/**` `project-packs/**` | the same path |
| *(no `project-packs/<door>/` in the pack)* | `project-packs/<door>/memory/door.md` — **derived**: the public facts of this door (under `memory/`, where a runtime reads a door's facts) |
| anything else (`README.md`, `docs/…`) | not mapped: outside the capsule policy; reported, never copied |

A test round-trips it: adopt → register → rest → wake → the restored `core/` equals the pack's files byte for byte. `SOUL.md` and `fork.json` are required (an agent without a soul does not start; without its lineage it is not registered); the rest is reported when missing.

### Lineage on adopt (law L14)
`ohana agent adopt <pack-dir>` keeps the slug the pack came with. If `agents/<slug>/` already holds an agent with **another lineage**, adopting is **refused (exit 3)** — history is never rewritten — and the message tells you to adopt it beside, under a new slug: `--as <new-slug>` (`--slug` is the same flag). Re-adopting the same pack is a no-op that never touches your edits.

## What the kit refuses to do (and why it matters)
* **Forks pay themselves (L21).** The frames `gift` card (v0.1.8 through v0.1.11) is hard-wired to the ʻohana wallet. The kit never emits `gift: true`; the 🌊 door is a plain link to *the owner's own* gift page; the dataset extends the neutral `minimal` base (the universe carries the originator's rails, and a child dataset cannot remove them); `doctor` fails hard (exit 3) if the originator's wallet, ENS or rails appear in anything generated.
* **Nothing connects until you act.** `chat` / `totem` appear only with the owner's own `https://` hub — a frames chat item without a hub falls back to the ʻohana's hub, and a loopback hub would send visitors' browsers to their own machines.
* **Public addresses only.** A payable address comes from the owner's signed manifest, never from the kit; `.well-known/ohana.json` carries no address.
* **A signature is a person's own mark.** Shaka Lei Kaumaka's personal signature is refused as anyone else's.
* **A checkout is somebody's input.** Git keeps symbolic links, so a repo from a stranger can ship `sanctuary -> assets`. Every private place — `sanctuary/` and its keys, copies and staging folders, `bell/` and its hub key, each agent's pack folder, a runtime's key file — must be a real folder or a plain file, checked component by component before anything is read, written or removed (exit 3 at the first link); `.gitignore` lists them anchored (`/sanctuary`, `/bell/.hub-key`) and creating a key writes those lines first; the doctor fails on a link or on key-shaped files outside the private folders. `ohana bell` tells you which hub your key is about to be sent to.
* **A name from a stranger's folder is data.** The sandbox mapper applies capsule-core's own path rule to every pack file (an unsafe name is reported, never mapped), and every line the CLI prints shows control characters, escape sequences and bidi marks as visible `\uXXXX` escapes — a file called `a<ESC>[2Jb.md` is shown, not run.
* **The room pages run under a policy the frame can live with.** The theater and radio pages ship a strict stand-alone Content-Security-Policy in a marker block; `ohana door add` writes the policy the frame can run under into it (`script-src 'self'` + the frames host, `style-src … 'unsafe-inline'` for the frame's own styles only, `connect-src` the hub — no `'unsafe-eval'`, no inline script, no wildcard) and the doctor checks it. `--csp` does the same for every page that wears the frame, `--no-csp` leaves every policy alone; a policy of your own between the markers is never touched. A vendored door loads no third-party code (the language globe is left out of its default pieces).
* **The frame is supply chain.** The vendored copy is compared with hashes pinned in the kit (not with the project's own manifest), a file beside `frames.js` that is not part of the release is refused, and the copy itself comes from the hotfixed build (the gift card never writes the facilitator's reply into markup). A CDN door is warned about until it pins a versioned file with its Subresource Integrity hash.
* **Law L21 holds at build time.** A payment manifest inherited from the repo you forked is read before anything is derived from it: one that pays an address that is not yours, or a wallet manifest signed for another origin, ends the build (exit 3). The web demo's wallets and a key or seed pasted into any text field are refused.
* **Text is data, machines say they are machines.** Line separators and bidi controls are refused in every text field and cleaned from a stranger's pack; `agent.yaml` is written with real YAML escaping; `agent adopt` refuses a SOUL.md that denies being a machine or never says it (a lint — the Reserve's honest marker is what holds at runtime).
* **The kit deploys nothing, publishes nothing, posts nothing, spends nothing.**

## Layout
```
src/kit/    PURE generators (no node:, no fs, no process, no clock) — what the browser wizard imports       API.md
src/cli/    argument parsing, hygiene, the disk (safe writes), the commands
src/audit/  the frames audit probes (Playwright, optional)  — AGPL-3.0-or-later (copied from Open Source Orchestra Frames)
schema/     ohana-door-0.1.json (generated from src/kit/schema-door.mjs)
vendor/     the frames release pinned in VENDORED.json, byte-for-byte, with NOTICE/LICENSE/LICENSES and VENDORED.json (sha256 of every file)
tools/      vendor-frames.mjs · build-artifacts.mjs (schema, templates/site-starter, templates/agent-pack-starter) · port-scanner.mjs (src/kit/scan-core.mjs ← capsule-core's scanner; `--check`)
test/       offline tests; the browser test runs Playwright under `flock /tmp/ohana-pw.lock`
```

## Status
Honest status lives in [`docs/STATUS.md`](../../docs/STATUS.md): every claim there points at a command or a test.

Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org). Code GPL-3.0-or-later · words CC BY-SA 4.0 · the vendored frame keeps its own licences (AGPL-3.0-or-later + §7(b) credit). Machines wrote parts of this, and we say so.
