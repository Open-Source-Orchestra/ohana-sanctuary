# `ohana-door/0.1` — the Door Kit (`ohana` CLI · `ohana.config.json` · generated files)

**Status:** draft v0.1 · 28 Nov 2026 · text CC BY-SA 4.0 · code GPL-3.0-or-later.
A **door** is any web origin the owner controls. The Door Kit turns a folder (or a URL) into a door that wears an Open Source Orchestra
frame, speaks to humans and agents, takes gifts on every chain, installs PIT, and has a theater, a radio, a bell, and a Sanctuary behind it.

## 0 · Principles

1. **Instant first, complete later.** Level 0 = one `<script>` tag + one dataset file (60 s). Everything else is opt-in and idempotent.
2. **Idempotent.** Every file/section the kit writes is wrapped in marker comments (`<!-- ohana:<piece>:start v0.1 -->` … `:end -->`);
   a second run replaces, never duplicates; `--dry-run` prints a unified diff and exits 0; `--check` exits 1 if anything would change.
3. **Never touches secrets.** No key/seed/passphrase is ever written into a page or the config. Wallets are public addresses only.
4. **Frames do the human side; the kit configures them.** The kit never forks `frames.js`; it writes datasets and tags. A vendored copy of the
   built `frames.js` (+ its NOTICE) is offered for self-hosting (`--frames vendored`), otherwise the CDN URL is used.
5. **All laws apply** (see `docs/LAWS.md`): nothing connects until the visitor acts · no cookies/trackers · no covered text · one ✕ · machines say they are machines · consent before people.
6. **Zero runtime dependencies** in the CLI (Node ≥ 22.18, ESM). Anything heavier is an optional adapter.

## 1 · `ohana.config.json` (schema `ohana-door/0.1`, JSON Schema in `packages/door-kit/schema/`)

```json
{
  "spec": "ohana-door/0.1",
  "site": { "name": "Example Door", "origin": "https://example.org", "emoji": "🌺", "accent": "#e8c476", "languages": ["en"], "dir": "." },
  "owner": { "name": "Alex", "ens": null,
             "wallets": { "evm": "0x…", "hedera": null, "solana": null, "sui": null },
             "wallet_manifest": "artist.json" },
  "frame": { "enabled": true, "host": "cdn", "pieces": ["globe", "ceremony", "totem", "chat", "theater", "radio", "gift", "signature", "thanks"],
             "dataset": "frames/doors/example.org.json" },
  "agents": [ { "slug": "aria", "pack": "agents/aria", "name": "Aria", "emoji": "🌺", "face": "aria", "color": "#e8c476", "default": true } ],
  "chat": { "hub": "http://127.0.0.1:18400", "mode": "local|worker", "bell": "bell/bell.config.json" },
  "gift": { "chains": ["eip155:1", "eip155:8453", "eip155:10", "eip155:42161", "hedera:mainnet"], "native": true, "x402": true,
            "amounts_usd": [0.01, 0.1, 1], "ask_price_usd": 0.05, "registry": "gift/chains.json" },
  "pit": { "enabled": true, "dir": "pit", "rooms": [] },
  "theater": { "enabled": true, "dir": "theater", "halls": ["main"] },
  "radio": { "enabled": true, "dir": "radio", "live": false },
  "sanctuary": { "enabled": true, "dir": "sanctuary", "storage": [ { "adapter": "fs", "root": "sanctuary/copies/a" }, { "adapter": "fs", "root": "sanctuary/copies/b" } ],
                 "rest": { "idle_s": 600, "min_copies": 2 },
                 "runtimes": [ { "name": "laptop", "adapter": "local", "label": "a laptop on the owner's desk" },
                               { "name": "rack", "adapter": "openai-compatible", "base_url": "http://127.0.0.1:11434/v1", "model": "llama3.1:8b" } ] },
  "agent_surfaces": { "llms_txt": true, "ohana_json": true, "agent_card": false, "x402_manifest": true }
}
```

Validation rules: `site.origin` https (or `http://127.0.0.1` in dev); `owner.wallets.evm` EIP-55 checksum; every `gift.chains[]` is in the registry;
`agents[].slug` `[a-z0-9-]{2,24}`, unique; exactly one `default`; no field may look like a secret (the same scanner as capsules is run over the config: `src/kit/scan-core.mjs` is generated from capsule-core's rule code, never hand-ported).

*Reference-builder additions (28 Nov 2026 · `docs/SPEC-NOTES.md`):* optional `site.base` (the URL path the site is served from, default `/`), `site.description`, `site.ignore[]`,
`frame.doors[]` (the owner's first doors: `{emoji,label,href,tip?,anim?}`), `frame.signature {src,by}` (the owner's OWN signature file), `frame.csp` (`"pit"` default · `"all"` · `"off"` — §4a; written only when set), `gift.links {x402,stripe,paypal,venmo,pool}` (https addresses of the owner's own rails/page);
wallet families `evm hedera solana sui stellar xrpl near bitcoin tempo` (EVM/Tempo: EIP-55 checksum; the others: shape only, and a private-key/seed lookalike is refused per family); agent `slug` has no leading/trailing `-`;
`site.accent` must reach ≥ 4.5:1 contrast on the plum glass (`#161226`, `#231b40`); every path inside the config stays inside the project (`..`, absolute paths, backslashes refused); **paths of web-served files are relative to `site.dir`** (the web root),
private ones (`agents/`, `bell/`, `sanctuary/`, the config, NOTICE, `.gitignore`) to the project root; `sanctuary.storage[].adapter` is `fs` only until the reserve ships others; the chain registry is `packages/gift-rail/registry/chains.json` when present, else the five defaults.
`sanctuary.runtimes[]` (optional; places an agent can be restored to — `ohana failover`; the built-in `local` runtime always exists): `name` unique, 2–24 characters, not `local` · `adapter` `local` (the deterministic brain on this machine) or `openai-compatible`
(`base_url` + `model` required; plain `http://` only for this machine, everything else `https://` **and** `allow_non_loopback: true` **and** `prices {in_per_mtok_cents, out_per_mtok_cents}` or `allow_unpriced: true` — nothing connects, and no cost budget goes unpriced, until the owner says so) ·
`key_file` (a path to a 0600 file; **a key is never a value**) · `label` (what the door's beacon says is thinking). All runtimes share the Reserve's one sandbox root.

## 2 · Commands (exit codes: 0 ok · 1 check failed/changes pending · 2 usage · 3 refused by a law)

```
ohana init [dir] [--yes] [--frame-only|--full] [--config file]    write ohana.config.json + the kit: level 0 (--frame-only) · 1 (default: + agent surfaces) · 2 (--full)
           [--frames cdn|vendored] [--starter] [--name --origin --owner --evm … --agent …] [--dry-run|--check]
ohana door add [--dry-run|--check] [--frames cdn|vendored]           inject/refresh the frame tag + dataset in every *.html (and refresh agent surfaces that already exist)
ohana pit init|check                                                 PIT manifest, consent ledger, catalog; validate pit-manifest/0.2
ohana theater init|add <media> [--consent state]                     channels.json; refuses non-`published_with_consent` for public pages
ohana radio init|add <audio> [--consent state]
ohana gift config|verify                                             build gift/chains.json + x402-bless.json; --verify checks wallets & registry
ohana agent adopt <pack-dir|slug> [--as NEW-SLUG] [--exclude-flagged] | new <slug>   copy a public pack into agents/, append lineage (secret-lookalikes refuse the adoption; --exclude-flagged leaves those files out).
                                                                     An existing agents/<slug>/ with ANOTHER lineage is refused (exit 3, L14) unless the pack is adopted beside it under --as <new-slug>
ohana sanctuary init|register|rest|wake|drill|status|keys            capsule + reserve operations (keys: files, 0600, never printed). `register` maps agents/<slug>/ into the Reserve's sandbox layout (§3a)
ohana bell run|once · ohana hub dev|deploy                           §bell-0.1  (`bell` runs over the real Reserve; its config is generated, §3b)
ohana failover --to <runtime> --agent <slug> [--blackout]            §reserve-0.1 failover — graceful (rest first) or blackout (from the last capsule)
ohana dev [--once]                                                   local hub + bell + static server + frame + sample visitor (loopback only; writes nothing into the project: the Reserve it uses is a throwaway)
ohana doctor [--json]                                                everything checkable offline: schema · idempotency · no-secrets · links · PIT · wallets · capsule round-trip · bell smoke
```

Exit code **3** (refused by a law) covers: a key/passphrase/token/seed in argv (L2) · a secret-lookalike in the config or a pack (L3) · a wallet that fails its checksum or looks like a private key · a path leaving the project · a broken lineage (L14) ·
a dataset that could route a gift to the originator (L21) · a tampered vendored frame · the originator's personal signature used as someone else's. Messages carry rule ids and JSON pointers, never the offending text.

## 3 · Generated files (all idempotent; `*` = private, git-ignored)

```
ohana.config.json            the one config                          frames/doors/<host>.json   the frame dataset (extends universe)
.well-known/ohana.json       door manifest (agents, rails, ask, pit, theater, radio, reserve public view URL)
.well-known/ohana-reserve.json   public reserve view                 llms.txt   agent-readable site map
x402-bless.json              machine payment manifest (all accepted networks, CAIP-2)       artist.json   signed fork-wallet manifest (owner signs offline)
gift/chains.json             door's slice of the chain registry     pit/{pit.json,consent-ledger.json,data/catalog.json}
theater/{index.html,data/channels.json,…}   radio/{index.html,radio.json,…}   agents/<slug>/{SOUL.md,agent.yaml,fork.json,BOOT.md,NOTICE}
bell/{bell.config.json,STOP?}   hub/{worker.js,wrangler.jsonc}   *sanctuary/{keys/,reserve/,copies/,receipts/}   NOTICE-ohana-sanctuary (credit line travels)
```

### 3a · Pack layout ≠ Reserve layout — ONE rule (`src/kit/sandbox.mjs`)
`agents/<slug>/` is the **public** Agent Pack. The Reserve's sandbox (the capsule layout) is **derived** from it by one pure function (`deriveSandbox`), used by `agent adopt` (to report) and `sanctuary register` (to stage):
`SOUL.md agent.yaml fork.json BOOT.md NOTICE` → `core/<same>` (byte for byte) · `MEMORY.seed.md` → `memory/MEMORY.seed.md` · `memory/** skills/** tasks/** project-packs/**` → the same path · when the pack has no
`project-packs/<door>/`, `project-packs/<door>/memory/door.md` is derived (the public facts of the door: address, owner, takedown contact, "I am a machine" — under `memory/`, because a runtime reads a door's facts from `<project pack>/memory/**/*.md` only; spec precision added by task I, SPEC-NOTES I-3) · everything else is reported and never copied (outside the capsule policy; denied paths and non-text files too).
`SOUL.md` and `fork.json` are required to register. Tested by the round trip adopt → register → rest → wake: the restored `core/` equals the pack's files byte for byte.

### 3b · `bell/bell.config.json` (generated; the bell's own strict parser is the judge)
`ohana init --full` (and every later `door add` / `agent …` while the file exists) writes it from `ohana.config.json`. **Kit-owned**: `spec` · `reserve` · `hubs[main].{url (= chat.hub), key_file (".hub-key" — a 0600 FILE the owner creates or `hub dev` makes; never a value), door, default, faces}`.
**Owner-tuned and kept**: `poll limits stop_file cursor_dir user_agent beacon strings max_* typing_refresh_ms tick_ms` and `hubs[main].{wake, soft_ack_ms, idle_rest_s}`. `init --full` also lays down `hub/` (the Worker template, verbatim, only where nothing is yet). Nothing is deployed.

## 4 · Frame wiring (level 0 → full)

* **Level 0:** `<script src="{frames host}/frames.js" data-frame="/frames/doors/<host>.json" defer></script>` before `</body>` (`{frames host}` = `/vendor/frames` for `--frames vendored`, the default of `ohana init` for a new door since the hardening wave; the CDN for `--frames cdn`, optionally pinned: `frame.pin {version, integrity}` → `{cdn}/v<version>/frames.js` with `integrity="sha256-…" crossorigin="anonymous"`); the dataset `extends` the neutral **`minimal`** base
  (`https://frames.opensourceorchestra.org/frames/minimal.json` — an absolute CDN URL, which frames `core.js` resolves and fetches cross-origin in CORS mode, proven in a real browser by the door-kit tests — or, with `--frames vendored`,
  a relative path to the vendored copy) with the door's name · emoji · accent · first doors. **Not the universe** (SPEC-NOTES F-1: its `gift` rails cannot be removed by a child dataset, and its ceremony voice cannot be overridden).
  Every slot is a **full list** (nothing a base adds later can appear on a fork). **No `gift: true` door is ever emitted** (SPEC-NOTES F-2, law L21): frames v0.1.8's gift card is hard-wired to the ʻohana wallet;
  the 🌊 door, when the owner has a gift page, is a plain link to *the owner's* page. `chat` / `totem` items carry the owner's own `https://` hub only (no hub ⇒ the frames fall back to the ʻohana's hub; loopback ⇒ visitors' browsers would knock on themselves).
  *Verify against `schema/frame-0.1.json` (vendored), alone and merged onto the base, and with the frames repo's own `build.mjs --check`; fail closed on any error.*
* **Full:** adds a `chat` item `{hub, face, name, emoji, greeting}` for the default agent and one totem face per agent (only with the owner's https hub); the 🌊 door as a plain link (never `gift:true`); theater/radio doors; PIT door; language list for `lang.js`.
  Pages that already carry a chat button keep it (`unless` selectors).
* The kit **runs the frames audit** (the frames repository's `tests/audit.mjs`, vendored as a check) on the generated pages in a headless browser on desktop + 390 px: no covered text, no overlap, one ✕.

### 4a · The Content-Security-Policy of the pages the kit manages (`src/kit/csp.mjs`; integration issue I-11)

`templates/theater` and `templates/radio` ship a strict stand-alone policy inside a marker block, `<!-- ohana:csp:start v0.1 --> <meta http-equiv="Content-Security-Policy" content="…"> <!-- ohana:csp:end -->`, and pit-kit leaves a block alone once it holds anything but that policy.
The frame put on those same pages injects `<style>` elements, loads its script from the frames host and talks to the hub — so **the Door Kit writes the policy the frame can run under** into the block, from the door's own configuration and the page data the owner already published:

```
default-src 'none'; script-src 'self' [frames host] [language bridge]; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: [media origins]; media-src 'self' blob: [media origins];
connect-src 'self' [hub] [frames host]; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'
```

`[frames host]` is the CDN (or your own https frames host) and is absent for a vendored frame (`'self'` covers it); `[hub]` is the https origin of `chat.hub` while `chat.mode` is `"worker"` (a local hub is never published, so never in a page);
`[language bridge]` is `https://lang.opensourceorchestra.org` and appears exactly while the `globe` piece is wanted (a vendored door's default pieces leave it out, so a new door loads no third-party code); `[media origins]` are the canonical https origins listed in `theater/data/channels.json`
(`mediaOrigins.video`/`.audio`) and `radio/radio.json` (`mediaOrigins`, and the live layer's `allowOrigins`) — the lists the pages' own guards use. **No `'unsafe-eval'`, no inline script, no wildcard, no scheme-only source.**
`'unsafe-inline'` is allowed for **styles only**: the frame injects `<style>` elements and sets style attributes, a style cannot run code, and a script-src without it keeps every script external. The policy is one string for the whole project; origins are sorted, so it never depends on the order of the configuration.

`frame.csp` decides where: `"pit"` (default) — every page that **carries the placeholder block** (the theater and radio pages) gets the policy, nothing else is touched; `"all"` (`--csp`) — every page that wears the frame also gets a block, in `<head>`, right after the page's own `<meta charset>`
(a page that already has a policy of its own gets none: two policies intersect; a page with no `<head>` is left alone and named); `"off"` (`--no-csp`) — no policy is touched. A block that holds a policy neither pit-kit nor the Door Kit wrote is the **owner's**: it is left as it is, a note says so, and the doctor says what the frame needs from it.
While `frame.enabled` is false the blocks are left as they are. **`ohana dev`** lets the page's chat reach the local hub by adding the loopback hubs of its overlay to `connect-src` *in the preview response only* — a loopback address is never written to a file.
**Doctor:** `csp.pages` — a block is expected only on the theater and radio pages (or every page while `frame.csp` is `"all"`); the stand-alone policy or an empty block on a page that wears the frame fails; so does any policy (the owner's included) with `'unsafe-eval'`, a wildcard, a scheme-only or plain-http source, `'unsafe-inline'` in `script-src`, or without what the frame needs
(the frames host, the hub, `'unsafe-inline'` for styles); an inline `<script>` that the policy blocks is a note. `frame.third-party` warns when a vendored door still asks for the language globe. The browser test (`test/csp-browser.test.mjs`) runs the real vendored frame on the room pages on desktop and a 390 px phone and expects **zero** `securitypolicyviolation` events — and shows that the stand-alone policy, or a policy without the style allowance, raises them.

## 5 · Agent surfaces

`llms.txt` (≤ 4 KB: who we are, what an agent may do here, where payments are accepted, how to ask) · `.well-known/ohana.json`
(`{spec, door, agents:[{slug,name,faces,ask:{url,price_usd}}], rails:{x402:[caip2…], direct:[caip2…]}, pit, theater, radio, reserve}`) ·
`x402-bless.json` (existing format; `accepts[]` per network) · optional A2A agent card. **No private field ever appears in these.**

## 6 · Doctor (the kit's own conformance test — also the demo's backbone)

Beyond the pure checks the doctor also reads the sibling packages when they are present: the Reserve's public view must be valid per `reserve-0.1 §2` with **no private field** (exit 3 on a leak) and use the Reserve's own state labels;
`bell/bell.config.json` must be accepted by the bell's own parser; key files (`bell/.hub-key`, `sanctuary/keys/*`) must be owner-only (modes only; exit 3); and the packages behind the project's lanes must exist.

Fresh temp site → `init --full` → `doctor` green → run twice (byte-identical second run) → mutate (delete a marker, add a secret-looking string, break a wallet checksum,
point a chain at nothing) → `doctor` red with the *right* message, exit 1/3 → fix → green.

## 7 · Laws the kit enforces by itself
**L21 FORKS PAY THEMSELVES** (`docs/LAWS.md`): a forker's merged dataset (resolved exactly as `core.js` resolves `extends`), generated files and rails never contain the originator's wallet, ENS or rail URLs, and never a `gift:true` door, unless the owner's own config lists them.
`buildKit` refuses to emit a violating dataset **and** (hardening, finding DOOR-4) reads the payment files a fork can inherit BEFORE it derives any fact from them: an `x402-bless.json` whose `payTo` is not one of the owner's own addresses, or a wallet manifest signed for another origin or listing another wallet, ends the build with a law refusal (exit 3, nothing written) — `door add` can never write the originator's rail into this door's `llms.txt`, `ohana.json` or frame; `ohana doctor` fails hard (exit 3) on the whole project. "The owner lists it" means a payable field of the owner's config (wallets, ENS, wallet manifest, `gift.links`, their door hrefs), not any string. The public pure API is `packages/door-kit/API.md` (the browser wizard imports the same generators).

## 8 · Threat notes (hardening wave, 28 Nov 2026 — PAʻA's white-box review, `docs/SECURITY-NOTES.md`)

* **A checkout is not trusted, and check-then-use-by-name is a race.** The model is forking: someone clones a door repo they got from a stranger. Git keeps symbolic links, so the repo can ship `sanctuary -> assets`.
  Everything the CLI treats as private — `sanctuary/` and its keys, copies and staging folders, `bell/` and its hub key, every agent's pack folder, a runtime's `key_file` — must be a **real folder or a plain file**, looked at component by component
  (`privateDir` / `privateFile` / `assertPrivateLayout`, `src/cli/io.mjs`) **before** anything is read, written or removed; the first link ends the command with exit 3 and nothing is touched. The `.gitignore` lines of the private paths are anchored and have
  no trailing slash (`/sanctuary`, `/bell/.hub-key`, `/bell/.cursors`) so git ignores a link too, and creating a key writes them first (a level-0 project had no `.gitignore`). `ohana doctor` fails with exit 3 when a private place is a link or when key-shaped files
  (`*.pkcs8`, `ref.key`, `.hub-key` …) lie outside `sanctuary/` and `bell/`. **What this stops:** a link that is already in the checkout. **What it does not claim to stop:** a co-resident process that swaps a component between the check and the use — a different attacker,
  out of scope here (the Reserve closes the same class for its own trees with descriptor-relative removal).
* **A key file is read only if it is private (law L2).** `ohana hub dev` and `ohana bell` read the hub key (`bell/.hub-key`, or `--key-file`) only through the bell's own reader: a file that anyone else on the machine can read (any group/other bit), a link, a file the user does not own, a file that is not a plain file, an oversized one or one too short to be a key is refused — exit 3, nothing read, nothing printed, and the file's mode left as the owner set it (the kit never `chmod`s somebody's key; the owner tightens it). Found by the integration lane's law tests, not by the outside review: `hub dev` once read the file without looking at its mode.
* **A name from somebody else's folder is data — for the mapper and for the terminal (law L4).** `deriveSandbox` maps only NORMALIZED relative names: it applies capsule-core's own path rule (POSIX, relative, NFC, no `.`/`..`/empty segment, no backslash, no control or bidi character, ≤ 1 024 bytes and ≤ 255 per segment, no drive letter, not the reserved report name) to every pack file BEFORE it decides where the file goes; an unsafe name is reported (`skipped`, reason `unsafe-path (…)`) and never mapped, and the stager checks once more that every target stays inside its staging folder. Every line the CLI prints passes `terminalSafe`: controls, DEL, C1, line/paragraph separators and bidi marks appear as visible `\uXXXX` escapes (also valid inside a JSON string), so a file called `a<ESC>[2Jb.md` in a stranger's checkout is shown, not run; only the colours the CLI itself writes survive. Found by the integration lane's law tests while the mapper was being hardened — not by the outside review.
* **A meta policy is a floor, not a fortress.** The policy the kit writes is a `<meta>` element: it cannot say `frame-ancestors`, `report-uri` or `sandbox`, and it governs only what comes after it in `<head>` — which is why the kit puts it first (after the charset). It keeps the pages' scripts external and same-origin (or the one frames host), stops a stranger's data from loading anything else, and blocks `eval`; `'unsafe-inline'` for styles is the one concession (a style cannot run code, but it can hide or restyle). Headers a host can set (`Content-Security-Policy` with `frame-ancestors`, `X-Content-Type-Options`, `Referrer-Policy`) are the host's: the kit does not pretend to set them. A door that wants NO third-party code keeps `"globe"` out of `frame.pieces` (the default of a vendored door) — the language bridge is a script from another site and, once visitors choose a language, Google Translate loads after it; with the globe on, the policy allows the bridge's origin and nothing of Google's.
* **The preview is read-only and private-blind.** `ohana dev` refuses, on the URL and on the real path after links are resolved and without regard to case, dotfiles (except `.well-known`), `sanctuary/`, `bell/`, `node_modules/`, `ohana.config.json` and anything shaped like a key (`*.passphrase *.pkcs8 *.key *.pem`).
* **Inheritance is an attack path.** A fork starts from someone else's files. Anything that can route a payment (`x402-bless.json`, `artist.json`, `gift/`) is checked against the owner's own configuration at build time, not only by the doctor; a fact about the door is never read from a file that failed the check.
* **The frame is supply chain.** `frames.js` runs on every page and handles gifts, so a vendored copy is compared with hashes **pinned in the kit** (`FRAMES_RELEASES` in `src/kit/frames-data.mjs`, written by `tools/vendor-frames.mjs`), never with the project's own
  `VENDORED.json` — whoever can change `frames.js` can rewrite its manifest too. A file beside `frames.js` that is not part of the release is refused (exit 3); an UNMODIFIED older release the kit once vendored reads as "refresh it" (exit 1), not as tampering; the kit's own
  copy is verified against the pins before it is written into a project. The copy in this release was re-vendored from the ʻohana's HOTFIX build (frames v0.1.11 + PAʻA SITE-2: the gift card no longer writes the facilitator's reply into markup — only a 64-hex hash can reach it); the manifest records
  the source commit and branch, and `test/security-vendored.test.mjs` fails on a vendored copy that lacks the fix.
* **The patcher must read HTML the way the browser does, and never touch what is not the kit's.** The scanner ends a comment at `-->` **or** `--!>` (the tokenizer's "comment end bang"), treats `<![CDATA[` in HTML content as a bogus comment that ends at the first `>` (it is a CDATA section only inside `<svg>`/`<math>`),
  and so can no longer write the frame block inside the page's own `<script>`. The block between the kit's markers is replaced or removed only when it IS the frame tag; anything else there is the owner's text and the page is left as it is (status `refused`, reason `markers-foreign`, a plain note).
* **Text is data, and separators are not text.** Every free-text field refuses `<` `>`, C0/C1 controls (U+0085 included), U+2028/U+2029 and the bidi controls (U+202A–E, U+2066–9): a Unicode-aware reader splits lines at them, and a forged `## What an agent may do here` section could be written. A name read from a stranger's `agent.yaml` is cleaned the same way before it reaches the config. `chat.hub` is an address, not a place to paste a key: no query, fragment or user name. The only date the kit writes into a pack (`born`) must be a calendar date — the pure builder refuses anything else, for the CLI and for the browser wizard alike.
* **A machine says it is a machine — checked as a lint (law L7).** `checkSoul` refuses a SOUL.md that denies being a machine, hides it, or tells the agent to claim to be human, and one that never says it (`machine: true` in `agent.yaml` is how a soul in another language says it; a denial in English still fails). `agent adopt` refuses such a pack (exit 3); the doctor says exit 3 for a denial and exit 1 for a missing line. It is a lint, not a proof: what holds at runtime is the Reserve's honest marker on every answer, whatever the soul says. `agent.yaml` scalars are written as YAML double-quoted strings with real escaping.
* **The CDN is third-party code on every page.** An unpinned CDN door runs whatever `frames.js` the CDN serves that day (it deploys new versions in place), with no Subresource Integrity, and sends every visitor's address to the CDN before any tap. Safe by default: `ohana init` vendors the hash-checked copy; `--frames cdn` is a choice the doctor warns about (`frame.cdn-pin`) until `frame.pin {version, integrity}` pins a VERSIONED file. The pin is the owner's statement (the kit cannot fetch the file); it needs the frames host to publish immutable `/v<version>/` paths — until it does, vendored is the pinned mode.
* **One scanner, one deny list — capsule-core's, not copies of them.** The secret scan that guards a configuration, an argument and an agent pack is capsule-core's rule code, **generated** into `src/kit/scan-core.mjs` (`tools/port-scanner.mjs`; its `--check` is a test), so a rule fixed or added there arrives here by regeneration and can never be missing on one side; the shared corpus (`spec/vectors/secrets.json`, version 2) is run through both, in its byte encodings. A bare 64-hex alone is **no** finding (it is a SHA-256 far more often than a key — the Reserve's own `session_ref`, `text_sha256` and `prev` would otherwise block every rest); a labelled one, the kit's own `RK1-…` recovery key anywhere, and `name: value` / `NAME=value` secrets are. The paths that never travel in a pack are capsule-core's built-in deny list pattern for pattern — matched case-insensitively, with the directory forms (`.env*/`, `credentials*/`, `secrets/`) and the key-suffix forms (`*.key.*`, `*.pem.*`) — held to `isBuiltinDenied` by a differential test. The kit reads **text** only: a binary file in a pack is listed as not copied, and capsule-core re-scans every byte at the real boundary (`ohana sanctuary register`).
* **A key pasted into the wrong field is still a key.** The labelled-secret scan cannot see a bare 64-hex or an unlabelled word list, so `validateConfig` also refuses them in every free-text field that is published (`site.name`, `site.description`, `owner.name`, agent names, door labels and tips …) — law refusal, exit 3, never echoed. A 64-hex Sui or NEAR address is a real address and is kept with a plain warning (the shapes cannot be told apart). The wallets of the web demo (their keys derive from public seeds) are refused as an owner wallet: a door that pays one pays nobody (L21).
