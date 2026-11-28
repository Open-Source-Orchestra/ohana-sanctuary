<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# `packages/door-kit` — the public surface of the pure kit (`src/kit/index.mjs`)

**One rule, from sysadmin 🫡 (28 Nov 2026): the same generators run in the CLI *and* in the browser wizard.**
Everything exported here is a **pure function of its arguments**: no `node:` import, no `fs` / `path` / `process` / `Buffer`, no clock, no randomness,
no network, no `TextEncoder` / `crypto` (UTF-8 and SHA-256 are implemented in `bytes.mjs`; Keccak-256 in `keccak.mjs`). Dates are *injected* (`today`).
Two tests keep it honest (`test/purity.test.mjs`): a static scan, and a run of the whole kit — bundled — in a `vm` context that has nothing but the language's built-ins.

```js
import * as kit from './packages/door-kit/src/kit/index.mjs';        // Node, or any ES-module-capable browser
```

The CLI (`src/cli/*`) only **reads and writes the disk** (and refuses secrets in argv) and calls this module. Task G's wizard imports the same files.

Paths in every `Map` are **project-relative, forward-slash** strings (`frames/doors/example.org.json`). Web-served files live under `site.dir` (the web root; `"."` by default);
private ones (`ohana.config.json`, `agents/`, `bell/`, `sanctuary/`, `NOTICE-ohana-sanctuary`, `.gitignore`) stay at the project root.

## 1 · Build

### `buildKit(config, opts) → { ok, files, notes, warnings, errors, refused, report }`

| option | meaning |
|---|---|
| `level` | `0` frame only (config · dataset · tag in every page · NOTICE) · `1` (default) + agent surfaces (`llms.txt`, `.well-known/ohana.json`, `.gitignore` block) · `2` + agent packs for configured agents that have none |
| `surfaces`, `packs`, `bell` | override what `level` implies (the CLI refreshes surfaces and the bell configuration that already exist and never creates them unasked). `bell` (default: level ≥ 2) writes `bell/bell.config.json` — see §10 |
| `frames` | `'cdn'` · `'vendored'` · an `https://` URL of the owner's own frames host. Default: `config.frame.host`. A different value is written back into the produced config |
| `existing` | `Map<path, text>` — the project as it is now. HTML pages are **patched between marker comments**; JSON the kit owns is replaced; `llms.txt` / `.gitignore` are refreshed between markers (the owner's own text around them is kept); the owner's formatting of `ohana.config.json` is kept while it still says the same thing |
| `assets` | `Map<path-under-vendor/frames, string \| Uint8Array>` — the vendored frame (`frames.js`, `NOTICE`, `LICENSE`, `LICENSES/*`, `frames/minimal.json`, `schema/…`, `VENDORED.json`). **Optional**: the pure kit has no disk; the CLI passes the copy shipped in `vendor/frames/`, a browser wizard may omit it (the one binary-ish asset) and offer it as a separate download |
| `framesVersion` | the vendored frames version, quoted in `NOTICE-ohana-sanctuary` |
| `today` | `YYYY-MM-DD`, injected; needed only to create agent packs |
| `chains` | iterable of CAIP-2 ids the gift registry knows (default: the five defaults). Unknown chains are rejected |
| `facts` | what sibling lanes found: `giftHref`, `x402Url`, `walletManifest`, `askUrl`, `rails`, `theater: {href, channels}`, `radio: {tracks}`, `pit: {href, manifest}`, `reserve` … — each piece appears only when its facts exist |
| `lanes` | `[{ id, run({config, level, mode, existing, today, W}) → { files?: Map, facts?: {}, notes?: [] } }]` — how the gift-rail / pit-kit / bell / reserve packages plug in (injected by the caller, so `kit/` never imports a sibling). A throwing lane, or a file outside the project, fails the build closed |

* `files` — `Map<path, string | Uint8Array>`, **sorted by path** (deterministic zips and diffs), only what the kit wrote or patched. Unchanged files are included with identical content; compare with `pendingChanges`.
* `notes` — plain sentences: every piece asked for but not emitted, and why (e.g. no hub of yours yet, no gift page of yours yet); pages left alone and why.
* `report` — `{ level, mode, host, pages: { path: { status, reason } }, datasetPath, tag, lanes }`.
* **Idempotent**: `buildKit(cfg, { existing: applyFiles(existing, files) })` returns the same files. Tested at every level and mode.
* **Fails closed**: an invalid config returns `ok:false`, no files. A dataset that would break law L21 (see §5) is never emitted.

`applyFiles(existing, files) → Map` — what the project looks like after writing. `pendingChanges(existing, files) → [{ path, kind: 'create'|'update' }]` — binary-safe.
`isPagePath(config, path) → boolean` — is this a page the kit wears the frame on (`*.html`/`*.htm` in the web root; not `vendor/`, `node_modules/`, `sanctuary/`, dot-folders, `site.ignore`).

`deriveFacts(config, existing) → facts` — the facts of the sibling lanes, **read back from the files they wrote** (`gift/index.html` + `gift/chains.json` → the 🌊 door; `x402-bless.json` → the thanks line and `llms.txt`; `pit/pit.json`; `theater/index.html` + `theater/data/channels.json`; `radio/radio.json` — only tracks `published_with_consent`). Pure and idempotent: no state is kept anywhere else, so a second run, the doctor and the wizard see the same project.

### `buildDataset(config, { mode?, facts? }) → { dataset, notes, paths }`, `buildFrameTag(config, mode?) → string`, `framePaths(config, mode?)`
The `frames/doors/<host>.json` dataset (schema `osoframes/0.1`) and the **one** `<script>` tag. The dataset `extends` the neutral **`minimal`** base (absolute CDN URL, or a relative path to the vendored copy) — not the universe (`docs/SPEC-NOTES.md` F-1) —
and every slot is a **full list**. It never carries `gift: true`; the 🌊 door, when the owner has a gift page, is a plain link. `chat`/`totem` appear only with an `https://` hub of the owner. A CDN door may pin a versioned file: `frame.pin {version, integrity}` (config, CDN only) makes `framePaths`/`buildFrameTag` emit `{cdn}/v<version>/frames.js` with `integrity="sha256-…" crossorigin="anonymous"` and the versioned `minimal.json` base (DOOR-6); `frameTag({src, dataset, integrity?})` writes those attributes. The pure kit's own default `frame.host` stays `cdn` (the browser wizard has no copy to vendor); the CLI's `init` defaults to `vendored`.

`devOverlay(config, hubUrl) → { slots } | null` — **`ohana dev` only**: the same `chat` and `totem` pieces, pointed at a **loopback** hub (`http://127.0.0.1:<port>`; anything else throws), as an overlay the dev server hands to the frame in the response (`window.__framesOverlay`, merged by piece id). Never part of a published dataset: a loopback address in a published page would send every visitor's browser to the visitor's own machine.

## 2 · Validate

### `validateConfig(raw, { chains? }) → { ok, errors, warnings, config, refused }`
`errors[]` = `{ path (JSON pointer), code, message, law? }`; `law` ∈ `secrets` · `wallet` · `path` · `l21` marks a **refusal** (CLI exit **3**), anything else is plain invalid (exit **2**). `refused` is true when any error is a refusal; refusals sort first.
Messages never echo the offending value. Checks: JSON Schema (`DOOR_SCHEMA`) · secret-lookalikes anywhere (rule id + pointer only) · EIP-55 wallet checksums and private-key/seed lookalikes · every path stays inside the project · accent contrast ≥ 4.5:1 on the plum glass · unique agent slugs/faces, exactly one default · chat mode vs hub · chains known · sanctuary needs ≥ 2 distinct copies.
`config` is the **normalised** config (defaults filled) or `null`. `warnings[]` = `{ path, code, message }` (placeholder origin, no wallet yet, the originator's own wallet, sanctuary inside the web root …).

`normalizeConfig(raw)` (idempotent, never throws) · `makeConfig(partial)` (defaults ← partial ← normalise) · `defaultConfig()` · `DOOR_SCHEMA` (the JSON Schema object; `schema/ohana-door-0.1.json` is generated from it and a test keeps them identical) · `hostOf(origin)` · `frameIdFor(host)` · `datasetPathFor(host)` · `webPath(config, rel)`.

### `checkWallet(family, value) → { ok, empty?, kind?, law?, message? }`
Live feedback for a wallet field (the wizard). `evm`/`tempo`: `0x` + 40 hex **with a valid EIP-55 checksum** (all-lower-case is refused: it carries no checksum). Other families: a **shape** check only (and the message says so).
A private key or seed lookalike is refused with a kind message (`kind: 'private-key'`, `law: 'secrets'`) — per family, because 64 hex digits is a private key on an EVM chain but an ordinary public address on Sui and NEAR.
`looksLikePrivateKeyOrSeed(text)`.

`isChecksumAddress(addr)` · `toChecksumAddress(addr)` · `keccak256Hex(textOrBytes)`.

### `validateSchema(schema, value, { root?, maxErrors? }) → [{ path, code, message }]`
A zero-dependency JSON-Schema subset validator (`$ref`, type, enum, const, pattern, lengths, ranges, items, required, properties, additionalProperties, allOf/anyOf/oneOf/not, if/then/else). `x-message` on a schema node replaces the generic message.

### `validateDataset(dataset, { host?, parent? }) → [{ path, code, message }]`
Exactly the gates of the frames repo's `build.mjs --check`: the dataset against `FRAMES_SCHEMA`, a door frame must `extends`, its `id` must differ from its base's, then the **merged** result against the schema again.
`mergeFrame(parent, child)` — how a browser merges (differentially tested against the real `core.js`). `knownParent(extendsValue)`, `parentNameOf(extendsValue)`.
`FRAMES_SCHEMA`, `FRAMES_PARENTS` (`{minimal, universe}`), `FRAMES_VERSION`, `FRAMES_RELEASES` (the pinned sha256 of every file of the vendored release and of earlier known-good ones) — generated by `tools/vendor-frames.mjs` from the vendored release.

## 3 · Pages and text files

### `patchHtml(html, { piece = 'frame', block, version?, remove? }) → string` (throws an `Error` with `.code` when the page cannot be parsed safely)
### `patchHtmlDetailed(html, opts) → { html, changed, status, reason }`
`status`: `patched` · `unchanged` · `removed` · `unmanaged` (a frame tag you wrote by hand is already there; left alone) · `skipped-fragment` · `refused`.
Inserts/refreshes `<!-- ohana:<piece>:start v0.1 -->` … `<!-- ohana:<piece>:end -->` before the **real** `</body>` (not one inside a script string, comment, template, textarea or title). Keeps CRLF/LF, indentation and a BOM. Never touches the ʻŌlelo `lang.js` tag.
**Refuses** (page left untouched, reason given): unterminated comment/tag/script/style/textarea/cdata, `<!-- … <script>` double-escape, `<plaintext>`, `<frameset>`, malformed markers (orphan, doubled, reversed).
`unpatchHtml(html, piece?)` · `scanHtml(html)` · `findFrameTags(html, piece?) → { ok, managed, unmanaged, total, malformed }` · `hasMarkers(html, piece?)` · `frameTag({ src, dataset }) → string`.
`patchTextBlock(text, { piece, lines, style: 'html'|'hash', remove? }) → { text, changed, status, reason }` — the same contract for `llms.txt` / `.gitignore`.
`unifiedDiff(oldText | null, newText, path, context = 3)` — what `--dry-run` prints.

### The Content-Security-Policy of the pages the kit manages (`src/kit/csp.mjs`, spec §3c)
`buildCspPolicy(config, existing?) → string` — the policy the frame can run under, from the configuration and the page data the owner already published: `default-src 'none'; script-src 'self' [frames host] [language bridge, only while the "globe" piece is on]; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: [media origins]; media-src 'self' blob: [media origins]; connect-src 'self' [hub] [frames host]; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'` — **no `'unsafe-eval'`, no inline script, no wildcard**; `'unsafe-inline'` is for *styles* only (the frame injects `<style>`; a style cannot run code). `existing` is the project snapshot (`Map<path, text>`): the media origins are read from `theater/data/channels.json` and `radio/radio.json` (the lists the page's own guard uses).
`cspBlock(config, existing?) → { policy, block }` (`block` = the one `<meta http-equiv="Content-Security-Policy" content="…">` line that goes between `<!-- ohana:csp:start v0.1 -->` and `<!-- ohana:csp:end -->`) · `cspMetaTag(policy)` · `cspDirectives(config, existing?)` · `classifyCspBlock(inner) → { kind: 'empty' | 'pit' | 'ours' | 'foreign', policy?, directives? }` (`pit` = exactly the stand-alone policy pit-kit ships, `ours` = one this module wrote, `foreign` = the owner's: never touched) · `checkCspPolicy(policy, config) → [{ code, level: 'fail' | 'warn', message }]` (unsafe-eval · inline script · wildcard · scheme-only or plain-http source · the frame, hub or frames host not allowed) · `parsePolicy(policy)` · `mediaOriginsOf(config, existing)` · `frameOrigin(config)` · `hubOrigin(config)` · `wantsLangBridge(config)` · `isOrigin(s)` · `originOf(url)` · `readMarkerBlock(html, piece?)` (the text between a piece's markers) · `CSP_PIECE`.
`buildKit` writes the block on every page that **carries the placeholder block** (the theater and radio pages — `frame.csp: "pit"`, the default), on every page that wears the frame when `frame.csp` is `"all"` (`ohana door add --csp`: the block goes in `<head>`, after the page's own `<meta charset>`), and nowhere when it is `"off"` (`--no-csp`); a block that holds a policy neither pit-kit nor this module wrote is the owner's and is left alone. **Lane D's page-side test** can ask for the exact policy of a door: `buildCspPolicy(config, projectSnapshot)`.

## 4 · Doctor — the kit's own conformance test

### `buildDoctorChecks(files, { today?, chains?, allPaths? }) → [{ id, title, status, exit, message, details }]` and `summarize(results) → { ok, exit, pass, fail, warn, skip }`
`files` = the project snapshot (`Map<path, text>`). `status` ∈ `pass` · `fail` · `warn` · `skip`. `exit` is `1` (a check failed), `2` (not an ohana project) or `3` (refused by a law). Checks:
`config.present` · `config.valid` · `config.warnings` · `secrets.none` · `frame.dataset` · **`l21.forks-pay-themselves`** · `frame.tags` · `frame.vendored` · `idempotency` (nothing pending, and a second run changes nothing — the bell configuration included) · `links` · `notice.credit` · `agents.packs` · `surfaces` · **`reserve.public-view`** (when `.well-known/ohana-reserve.json` exists: valid per reserve spec §2, no private field — exit 3 on a leak) · `honest.strings` · `signature.own`.
The CLI adds the checks that need the disk or a sibling package (`src/cli/doctor-extra.mjs`, not part of this pure surface): `bell.config` (the bell's **own** parser accepts the file) · `reserve.states` (the view's states are the real Reserve's labels) · `keys.perms` (key files owner-only — modes only, exit 3) · `lanes.packages` · **`private.layout`** (sanctuary/, bell/ and every pack folder are real folders — no symbolic link, exit 3) · **`private.strays`** (no `*.pkcs8`, `ref.key`, `.hub-key` … outside `sanctuary/` and `bell/`, exit 3; names only).
`checkReservePublicView(view) → [{ code, message }]` — the pure check behind `reserve.public-view` (codes starting `private-` are leaks) · `PUBLIC_STATES` — the seven public labels of a Reserve (`awake` · `waking` · `going to rest` · `resting` · `asleep (cold)` · `paused for care` · `retired`).
`frame.vendored` compares the project's `vendor/frames/` with the hashes **pinned in the kit** (`FRAMES_RELEASES` of `frames-data.mjs`; `opts.releases` lets a test inject some) — never with the project's own `VENDORED.json` — and refuses a file that is not part of the release (exit 3); an unmodified older release is exit 1.
`ORIGINATOR_SIGNATURE_SHA256` — a signature is a person's own mark: Shaka Lei Kaumaka's personal signature can never be used as someone else's (exit 3).

## 5 · Law L21 — FORKS PAY THEMSELVES
The frames `gift` card (v0.1.8 through v0.1.11) is hard-wired to the originator's wallet, so a fork must never carry a `gift:true` door, never inherit the originator's rails, never print the originator's wallet/ENS/rail URLs — unless the **owner's own config lists them**.
`l21Dataset(dataset, config, parent?) → [{ code, detail }]` (merged exactly as the browser merges; any entry is a hard fail) · `l21Files(files, config, skip?)` · `l21ScanText(text, listedStrings)` · `giftTrueDoors(dataset)` · `ownerListed(config)` (the owner's **payable** fields only — wallets, ENS, wallet manifest, `gift.links`, their own door hrefs; a description that mentions an address lists nothing).
**At build time (finding DOOR-4):** `l21Lane(config, existing) → [{ code, path, detail }]` reads the payment files a fork can INHERIT — `x402-bless.json` (every `accepts[].payTo` must be one of `ownerPayees(config)`) and the wallet manifest (signed for THIS origin, listing only the owner's wallets) — and `buildKit` refuses (`law: 'l21'`, CLI exit 3, nothing written) before any fact is derived from them; it also runs `l21Files` over `payablePaths(config)` (the lane files it read and the `llms.txt` / `ohana.json` it wrote). `deriveFacts` never announces a foreign manifest.

## 6 · Secrets
`scanText(text) → [{ rule, line }]` — the RULES are capsule-core's own: `src/kit/scan-core.mjs` is **generated** from `packages/capsule-core/src/scan.mjs` by `tools/port-scanner.mjs` (only the byte decoder is dropped: the kit reads text), `--check` is run by the tests, and a differential test runs the shared corpus `spec/vectors/secrets.json` (version 2, in its byte encodings) through both. A bare 64-hex is never a finding alone (a SHA-256 far more often than a key); labelled ones are. **Never returns the matched text.**
`looksLikeSecretText(text) → boolean` — a key or a seed pasted into a FREE-TEXT field (a bare 64-hex, an unlabelled 12/15/18/21/24-word lowercase phrase, an embedded 64-hex token); `validateConfig` applies it to every published text field (`site.name/description/emoji`, `owner.name/ens`, agent names, door labels/tips, signature `by`) as a law refusal (SITE-8) · `SYNTHETIC_DEMO_WALLETS` — the web demo's wallets, refused as an owner wallet (SITE-1: a door that pays one pays nobody).
`scanValues(jsonValue) → [{ path, rule }]` (also flags a field *named* token/password/… that holds a real-looking value) · `scanFiles(map) → [{ path, rule, line }]` · `looksLikeSecretText(s)` (a key or seed pasted into a free-text field — the kit's own check, where a bare 64-hex IS a key) · `RULE_IDS` (the 16 normative rules; `EXTRA_RULE_IDS` adds `bearer-token` and the walker's `secret-field-name`).

## 7 · Agent surfaces, notices, packs
`buildLlmsBlock(config, facts)` (≤ 4 096 bytes; `LLMS_MAX_BYTES`) · `buildOhanaJson(config, facts, mode)` (no wallet addresses, no private fields; every agent `machine: true`; `rails` only from the registry) · `buildNotice(config, mode, version)` (the credit line travels) · `gitignoreLines(config)` (private paths anchored, no trailing slash: `/sanctuary`, `/bell/.hub-key` …) · `urlOf(config, rel)`.

`newAgentPack({ slug, name, emoji, ownerName, siteName, born, demo? }) → Map` — an Agent Pack v0.1 whose `SOUL.md` says plainly that the agent is a machine (`demo: true` = the synthetic "Aria": fake facts, a fake task and ONE fake secret to prove the scanner).
`adoptAgentPack(srcMap, { slug?, today, existing?, onSecret: 'fail' | 'exclude' }) → { ok, files, notes, errors, blocked, slug, already? }` — copies a pack into `agents/<slug>/` and **appends** one link to `fork.json` (law L14); a broken source chain, an existing agent with another lineage, or a secret-lookalike is refused (`law: 'lineage' | 'secrets'`); re-adopting is a no-op that never overwrites the owner's edits.
`checkSoul(soulText, agentYaml?) → { ok } | { ok:false, code: 'denies-machine' | 'no-machine-line', message }` — **law L7 as a lint, not a proof** (PAʻA DOOR-10): a SOUL.md that denies being a machine, hides it, or tells the agent to claim to be human is refused; one that never says it is not accepted; `machine: true` in agent.yaml is how a soul in another language says it (a denial in English still fails). `adoptAgentPack` refuses (`law: 'l7'`, exit 3) and the doctor says exit 3 for a denial, exit 1 for a missing line. What holds at runtime is the Reserve's honest marker on every answer.
`readIdentity(agentYaml, slug, fallbackEmoji) → { name, emoji }` — name/emoji of a pack from its `agent.yaml` (double-quoted, single-quoted or plain scalar), with every control, line-separator, bidi and `<>` character removed (DOOR-8) · `isDate(s)` — a calendar date `YYYY-MM-DD` (the kit writes no other date into a pack: SITE-5; `buildKit` refuses a bad `today`). `agent.yaml` scalars are written as YAML double-quoted strings with real escaping (DOOR-9).
`validateForkJson(fork, slug?)` · `scanPack(map)` · `isDeniedPath(path)` (capsule-core's built-in deny list, pattern for pattern, matched case-insensitively: `.env*`, keys and `*.key.*`/`*.pem.*`, ssh, vault, `credentials*`, `secrets/`, git, node_modules never travel; held to `isBuiltinDenied` by `test/deny-list.test.mjs`) · `slugify` · `jsonText` · `SLUG_RE` · `SOUL_MACHINE_RE`.
`starterSiteFiles({ name }) → Map` — the 3-page sample site (`templates/site-starter/` is generated from it).

## 8 · Small helpers
`checkRel(path) → { ok, path, reason }` / `normalizeRel(path)` — relative, inside the project, no `..` escape, no control characters, no backslashes · `accentContrast(hex) → { ok, ratio, min }` · `contrastRatio(a, b)` · `sha256Hex(textOrBytes)` · `utf8Encode` / `utf8Decode`.

## 9 · The bell's configuration and the Reserve's sandbox layout (Task F run 2)

### `buildBellConfig(config, existingText?) → { text, note }`   · `BELL_SPEC` (`'ohana-bell/0.1'`)
Generates `bell/bell.config.json` (the path of `chat.bell`) from `ohana.config.json` — `text` is `null`, with a `note`, when the door cannot have a bell yet (no agent, or no `chat.hub`).
**Kit-owned** (rewritten every run): `spec` · `reserve` (the path to `<sanctuary.dir>/reserve`, relative to the config's own folder) · `hubs[main].{url (= chat.hub), key_file (".hub-key" — a 0600 FILE, never a value), door (the host), default, faces}`.
**Owner-tuned, kept while they exist**: `poll` · `limits` · `stop_file` · `cursor_dir` · `user_agent` · `beacon` · `strings` · `max_parallel` · `max_message_age_s` · `typing_refresh_ms` · `tick_ms` · `hubs[main].{wake, soft_ack_ms, idle_rest_s}`. Idempotent; the bell's own strict parser is the judge (the doctor runs it).

### `deriveSandbox(pack, facts) → { files, mapped, derived, skipped, missing }` · `SANDBOX_RULE` · `doorPackText(facts)`
**The one place** where a public agent pack becomes the Reserve's sandbox layout (`ohana agent adopt` reports it, `ohana sanctuary register` stages exactly it; a test round-trips it byte for byte).
`pack` = `Map<pack-relative path, text>` (the folder `agents/<slug>/`); `facts` = `{ door, siteName, origin, ownerName, contact? }`.
`SOUL.md agent.yaml fork.json BOOT.md NOTICE` → `core/<same name>` · `MEMORY.seed.md` → `memory/MEMORY.seed.md` · `memory/** skills/** tasks/** project-packs/**` → the same path · when the pack has no `project-packs/<door>/`, `project-packs/<door>/memory/door.md` is **derived** (the public facts of the door — under `memory/`, the only place a runtime reads a door's facts from) · anything else (README, docs …) is reported in `skipped`, never copied · denied paths (`.env`, keys …) and non-text files are `skipped` too. `missing` lists the core files the pack lacks (registering is refused until they exist).

## 10 · What is *not* here (on purpose)
Reading and writing files, argument parsing, `flock`/browsers, the gift-rail / pit-kit / bell / reserve packages themselves. Those live in `src/cli/*` and in the sibling packages, and reach the kit through `lanes`/`facts`/`assets`.

*Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org). Words CC BY-SA 4.0 · code GPL-3.0-or-later. Machines wrote parts of this, and we say so.*
