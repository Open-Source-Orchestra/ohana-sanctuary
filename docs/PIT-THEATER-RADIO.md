# PIT, a theater and a radio — installed, with consent

**`packages/pit-kit` · `templates/theater` · `templates/radio` · text CC BY-SA 4.0 · code GPL-3.0-or-later (the radio player: AGPL-3.0-or-later, see its `NOTICE`)**

Spec: PIT Standard V2 (`pit-manifest/0.2`, 15 Nov 2026) · [`../spec/door-0.1.md`](../spec/door-0.1.md) §3 · laws L8 (consent) · L9 (no covered text) · L10 (nothing connects until you act) · L15 (credit) · L21 (forks pay themselves).
Everything here is synthetic until blessed: the samples are sine waves, nobody was recorded.

---

## 1 · What a forker gets

`ohana init --full` calls three installers. Each is **idempotent** (run it again: not one byte moves), has `--dry-run` (a unified diff, nothing written) and `--check` (exit 1 when anything would change), writes only inside the site folder, and never overwrites a file you edited.

| Installer | Writes | What the visitor gets |
|---|---|---|
| `initPit` | `pit/scaffold.json` · `pit/consent-ledger.json` · `pit/data/catalog.json` → derived: `pit/pit.json` · `pit/pit.yaml` · `pit/data/search-index.json` · `.gitignore` block | a PIT: manifest, consent ledger, catalog, search index |
| `initTheater` | `theater/` — `index.html`, `css/`, `js/{theater,karaoke,guard}.js`, `tv.js`, `NOTICE`, `SOURCES.md`; derived `data/channels.json`, `data/transcripts/*`, `media/*` | halls · channels · a player · a karaoke transcript (VTT + optional word timing) · deep links `?channel=<id>&t=<seconds>` · a consent badge per item · a takedown link · the 📺 button |
| `initRadio` | `radio/` — `index.html`, `css/radio.css`, `js/{radio,live,guard}.js`, `NOTICE`, `SOURCES.md`; derived `radio.json`, `media/*` | a player that plays only consented tracks, optional words and chords, an optional live layer that is invisible off air |

```text
site/
├─ pit/            scaffold.json · consent-ledger.json · data/catalog.json        ← sources (public by design; the kit edits them, you don't)
│                  pit.json · pit.yaml · data/search-index.json                    ← derived: regenerate, never hand-edit
├─ theater/        index.html css/ js/ tv.js NOTICE SOURCES.md                      ← code (yours once copied; kept when you change it)
│                  data/channels.json data/transcripts/ media/                     ← derived; media only for published_with_consent
├─ radio/          index.html css/ js/ NOTICE SOURCES.md · radio.json media/       ← same
├─ .pit-private/   drafts.json (mode 0600)                                          ← items still `private`: NEVER served, git-ignored
└─ .gitignore      # ohana:pit-private:start … :end                                  ← the one block the kit manages
```

## 2 · The consent model (law L8)

Five states, one table. Everything else follows from it.

```text
private ──▶ notes_only ──▶ consent_confirmed_media_not_attached ──▶ published_with_consent        revoked (from any state; terminal)
   └────────────────────────────────────────────────────────────▶ ─┘      ◀── may step back to "confirmed, not attached"
```

| State | What a public surface shows | Media pointer | Playable |
|---|---|---|---|
| `private` | **nothing — not even a title or an id.** It lives only in `.pit-private/drafts.json` | none | no |
| `notes_only` | the public-safe title and notes, the state in words | none | no |
| `consent_confirmed_media_not_attached` | the title, "the yes is on record, not hosted yet" | none | no |
| `published_with_consent` | the item, who said yes and when, the recording, captions, word timing | **yes — and only here** | yes |
| `revoked` | "taken down on request" and the date. **The fact stays; the details and the recording do not** | none | no |

* `canPublish(item)` is the one question: state is `published_with_consent`, **someone is named as having said yes, and a date is recorded**, and the history never contains a revocation. Garbage in ⇒ `false`; it never throws.
* `revoked` is **terminal**. A later yes is a new item with its own record. `scrub: true` also removes the names from the history on request.
* **Two locks.** The generator never writes a media pointer for an item that is not published (the manifest validator, the schemas and `checkPit` all refuse one). The pages (`js/guard.js`) keep a media URL **only** for an item whose own record is complete and only for an allowed origin; a hand-edited, stale or hostile data file gets nothing played, nothing requested, nothing listed. A test drives exactly such a file in a real browser and watches the network.
* **The door's dataset is a lock too (DOOR-3).** The frame's radio piece plays every track the dataset hands it and checks nothing of its own, so `ohana door add` reads `radio/radio.json` with the page's own rule before a track may be named in the dataset: a yes with a **named person and a real calendar date**, a clean id used once, a source that is a path inside your door or an https address on an origin you listed in `mediaOrigins` — and, when `pit/consent-ledger.json` is in the project, the **same yes on the ledger** (a hand-edited, merged or stale `radio.json` cannot publish what the ledger does not). The rule is written with plain strings (the generator is pure: no clock, no URL object), so every doubt means "leave the track out"; `packages/door-kit/test/facts-consent.test.mjs` holds it to a strict subset of `templates/radio/js/guard.js` on a hostile corpus and to everything pit-kit writes. What the frame's own pieces still accept is written down for the frames owner in `docs/SECURITY-NOTES.md`.
* A page's Content-Security-Policy (`<meta>`, generated) allows `connect-src 'self'` plus the origins you listed in `mediaOrigins` and nothing else — the page cannot talk to anyone else even if its script wanted to.

## 3 · How `ohana init --full` uses it

```js
import { initPit, initTheater, initRadio, checkPit } from '../../pit-kit/src/index.mjs';
await initPit(dir,     { name, url: 'https://example.org/', contact: owner.contact, takedown? , event?, location?, license?, now? });
await initTheater(dir, { name?, halls?: ['main'], mediaOrigins?: [], sample?: false });   // sample: true adds the synthetic demo channels
await initRadio(dir,   { name?, mediaOrigins?: [], live?: { manifest: 'live.json', allowOrigins: [] } | null, sample?: false });
const report = await checkPit(dir, { now? });   // { ok, errors[{code,file,message}], warnings[], counts, drift[], timeHonest }
```

* **`contact` is required and never preset** — it is the takedown address of *your* pit (law L21). The kit presets no hub, no registry, no wallet and no door of the originators; the only link to them is the credit line.
* Every mutating call returns `{ dryRun, changes[{path, action: created|updated|removed|unchanged|absent, before?, after?, bytes}], created[], updated[], unchanged[], removed[], pending }` (+ `skipped[]` for the template installers: files you changed are kept and listed). The door-kit prints `changes` as a diff for `--dry-run`, exits 1 on `pending` for `--check`.
* Errors are `PitError` (`.code` ∈ `usage · not_initialised · exists · schema · unknown_item · bad_id · conflict · refused · media`), `ConsentError` (`illegal_transition · missing_confirmation · missing_by · media_not_allowed · unknown_state · …`), `PathError`, `MarkerError`. Map to the door spec's exit codes: **`ConsentError`, `PathError`, `MarkerError` and `refused` → 3**, `schema` → 1, the rest → 2. The `pit-kit` binary does exactly this.
* `checkPit` is what `ohana doctor` runs for PIT: schemas · consent history replay · hashes of every published file · orphan media in a served folder · derived files up to date · marker blocks · CSP and credit present · **the private store never mentioned in a served file** · secret / personal-data lookalikes · time-honest sections.
* Templates are found at `../../templates/` relative to the package; pass `templatesDir` to use another copy. `tv.js` is copied to `theater/tv.js`.

## 4 · How a forker adds a recording — with consent

```bash
pit-kit theater add site recording.mp3 --title "Weekly call" --id weekly-call --consent private          # a private draft: nothing is copied, nothing is public
pit-kit theater consent site weekly-call notes_only --lede "Themes: tuning, rest."                     # public-safe notes
pit-kit theater consent site weekly-call consent_confirmed_media_not_attached \
    --confirmed-by "Everyone on the call, on the recording" --confirmed-at 2026-11-27 \
    --line "Everyone said yes out loud at the start."                                                     # the yes is on record
pit-kit theater consent site weekly-call published_with_consent --media recording.mp3 --captions call.vtt --transcript call.words.json
pit-kit check site                                                                                        # then deploy it yourself — the kit never publishes
```

* **Who must say yes:** everyone audible. Silence is not a yes. Late joiners count. Write the yes into `confirmedBy` in words a stranger could read (given names only is fine); do not derive an attendee list from a recording.
* **Media:** `.wav .mp3 .ogg .oga .opus .flac .m4a .mp4 .m4v .ogv .webm` — the file's own bytes must match its extension (a text file named `.wav` is refused). Up to 512 MB each (`maxBytes`). It is copied to `theater/media/<id>.<ext>` and hashed (`sha256`) **only when it is published**. A recording already hosted elsewhere is a pointer: `{ url, sha256, type }` with the origin listed in `mediaOrigins`.
* **Captions** must be WebVTT; **word timing** is `{ "words": [{ "w": "hello", "s": 0.4, "e": 0.8 }, …] }` (`ohana-words/0.1`). Both are scanned: a secret lookalike is always refused, a personal-data lookalike (email, phone, a home path) is refused unless you pass `allowPii` on purpose.
* **Radio:** `pit-kit radio add site song.wav --title … --artist … --credit … --license CC-BY-SA-4.0 --lyrics words.txt --chords chords.txt --consent published_with_consent --confirmed-by … --confirmed-at …`.
* Typo in a title: `updateChannel(root, id, { title })`. Throw a private draft away: `discardDraft(root, id)`. Both leave the consent record alone.

## 5 · Takedown — the flow, honestly

1. Someone writes "remove" to the address in `consent.contact` (the footer of every page links it; the page offers no form and collects nothing).
2. You run `pit-kit theater revoke site <id> --by "<who asked>" [--scrub]` (or `radio revoke`). In **one** run: the media, captions, word timing, poster, words and chords are **deleted from the site**, and only then are the records updated; the catalog entry becomes a bare tombstone (`id`, `number`, `kind`, `hall`), the manifest says `status: revoked` with no title, the search index drops it.
3. `pit-kit check site` must be green: it fails if any file of a non-published item remains in a served folder or if a title of the item is still mentioned anywhere.
4. **You redeploy.** The kit never publishes, so a takedown is complete when *your* host serves the new files. Copies that other people already made are theirs; we do not claim to recall them. Tell the person plainly, and do it fast — `consent.sla` is a sentence you choose, not a promise the software can keep for you.

## 6 · The 📺 button on your doors

```html
<script src="/theater/tv.js" data-tracks="/radio/radio.json" async></script>
```

Optional attributes: `data-theater` (default: the folder the script is served from) · `data-channels` · `data-tracks` (omit for no music) · `data-label` · `data-side="left"` · `data-top="40%"` · `data-allow-origins="https://media.example.org"` · `data-embed="allow"`.

* Loading the script is the **only** request. The channel list and the track list are fetched when the visitor taps; a recording only after ▶. It never autoplays, pauses other players, and steps back when another one starts.
* **No covered text, stay in place, one ✕ (law L9):** the button keeps one fixed box. If words or a page control would run under it, it **folds in place** into a tiny dot (and unfolds when the ground is clear, or on the visitor's tap); if even the dot would sit on a control it is simply not there. Its tiny ✕ puts it away for the visit (one `sessionStorage` flag — no cookies). Esc closes the dialog; reduced motion stills every animation; it does not mount inside an iframe or on the theater's own pages; it refuses an origin you did not list.
* It sets `window.__osoTV` so the frames' `unless` selector adopts it instead of drawing a second theater button.

## 7 · The radio's live layer (optional)

`initRadio(dir, { live: { manifest: 'live.json', allowOrigins: [] } })`. `radio/js/live.js` is loaded **after a tap on Play**, reads the manifest **once** (no timer), and shows a LIVE chip only when the manifest says on air *and* names an `audio` source on your own origin or one you listed. Off air it is invisible. The rule is the LIVE PIT protocol's (`on_air` true ⇒ on · false ⇒ off · `"auto"` ⇒ the manifest's own `live`); only the plain audio lane is implemented here.

## 8 · No door promises a past

`scanTimeHonest(root)` (also run by `checkPit`, and `pit-kit time-honest`) finds blocks that still read as upcoming after their date has gone by: a `<time datetime>` inside a future-tense block, an element marked `data-when="upcoming"` / `class="upcoming"`, a JSON item with `status: upcoming`, a schema.org `Event`. Date-only values count as over when the day has ended *everywhere*. **Retire** a block (rewrite it in past tense, link what happened and how to join the next one, add `data-retired`) — the scanner reads files and fixes nothing.

## 9 · Which test proves which law

| Law | Proof (run `npm test` in `packages/pit-kit`) |
|---|---|
| L8 consent | `consent.test.mjs` (the full transition table, `canPublish`, revocation) · `consent-flow.test.mjs` (the whole ladder against the served tree, with mutation checks that plant each leak by hand) · `templates.test.mjs` (page guard ≡ generator on every combination; hostile data) · `browser.test.mjs` (hostile hand-edited pages in Chromium: not one request for a smuggled URL) · `packages/door-kit/test/facts-consent.test.mjs` (the door's dataset names only tracks the page would play: 2 000+ hostile combinations, the ledger, real calendar dates) |
| Cost of a hostile file | `hardening.test.mjs` (every parser of text somebody else wrote runs in time proportional to it: caption cues, voice tags, the secret scanner, the time-honest scanner — each against inputs that took the old code seconds to minutes) · `browser.test.mjs` (a hostile caption file does not freeze the page; a file that never ends is read to its cap and the page hangs up) |
| L9 no covered text | `browser.test.mjs` · the 📺 audit over five host pages × desktop and 390 px, judged by an independent probe; the box never moves |
| L10 nothing connects | `browser.test.mjs` · a request recorder: before any tap a page asks for its own document, stylesheet and scripts and nothing else (no fetch, no media, no font, no other origin) |
| L15 credit | `templates.test.mjs` · licence headers on every file, kit credit and the §7(b) line verbatim |
| L18 synthetic | `templates.test.mjs` · every sample is a sine-wave WAV ≤ 60 KB; the committed samples equal what the generator writes today |
| L21 forks pay themselves | `templates.test.mjs` · no wallet, ENS name, hub or door of the originators in any template, generator, schema or generated site; `initPit` refuses to run without *your* contact |

## 10 · Known gaps (honest)

* Not built: a search box in the pages (the index and `searchIndex()` exist); chapters; HLS/WebRTC/iframe live sources; poster images for video are supported by the installer but the sample has no video; the Python/other-language readers of `pit-manifest/0.2`.
* The theater and radio **pages** have been checked in headless Chromium only (desktop and 390 px), with axe-core 4.14 — not on real phones or screen readers.
* A page cannot protect a media file that sits unreferenced in a served folder; `checkPit` reports it (`orphan_media`), the host still serves it. Keep recordings out of the site folder until they are published.
* `consent-ledger.json` is public: the `note` you give a transition is public. Write it for the public.

## 11 · Threat notes (what the 28 Nov review taught, as patterns)

* **A parser's cost is part of its contract.** A regular expression with a nested or ambiguous repeat, or one that re-reads the rest of the text for every unclosed `<`, turns one crafted caption file into a frozen tab or a hung build (`<` × 100 000 took 7 seconds, 256 kB about a minute; `<v.a.a.a…` of 62 characters never finished; 100 kB of one letter took the secret scanner 9 seconds). Text somebody else wrote — captions, transcripts, lyrics, pages — is read with a scan that touches each character a bounded number of times (`stripTags`, the voice-tag scan, the email finder, the time-honest scanner's counted close tags and line index), and `hardening.test.mjs` pins both halves: linear on hostile input, **identical answers** to the old patterns on ordinary and on 2.4 million random small inputs.
* **A file from elsewhere is read up to a cap.** The pages read a caption or word-timing file only up to the 256 kB the kit itself accepts (`readText`, one copy in each template's `js/guard.js`), a track's words up to 64 kB (the opening, however long the file is), a live manifest up to 64 kB, the TV's lists up to 4 MB; a longer one — or a stream that never ends — is refused in words and the connection is closed. The cap is a constant at the top of the file; raise it in your copy if your transcripts are longer, and your pit-kit limit with it.
* **An `in` test on a key from the network is a test of every object's inherited keys.** `"toString" in {}` is true. The TV's channel list is matched on its OWN keys and on strings only (`tv.js` `knownState`).
* **The dataset is the frame's only input — and a lock of its own.** A piece that plays "whatever it is given" is safe only when whatever generates its input applies the page's rule (see §2, DOOR-3). The same goes for the theater piece's channel list.

## 12 · The page's Content-Security-Policy, and the frame on the page (integration issue I-11)

Both room pages carry their policy in **one managed block**, at the top of the `<head>`: `<!-- ohana:csp:start v0.1 -->` · a single `<meta http-equiv="Content-Security-Policy">` · `<!-- ohana:csp:end -->`. What is in it depends on who wrote it last:

| Who | What the block holds | Why |
|---|---|---|
| **pit-kit**, on a page by itself | the policy of a stand-alone page: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob: <your media origins>; connect-src 'self' <your media origins>; font-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'` — a **placeholder** as far as the frame is concerned, and the right policy if there is no frame | the page can talk to itself and to the origins you listed, and to nobody else |
| the **Door Kit** (`ohana door add`, `ohana init`), when the frame is put on the page | `default-src 'none'; script-src 'self' <frame origin>; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: <media origins>; media-src 'self' blob: <media origins>; connect-src 'self' <hub origin> <frame origin>; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'` written from the door's configuration (a frame served from the page's own origin adds no frame origin; the language bridge is a script from another host and is named only while the `globe` piece is wanted) | the frame injects `<style>` elements, may load its script from another host and may talk to your hub — the stand-alone policy stopped all three (the browser reported the frame's inline styles and its script on every framed room page) |
| **you** | anything else you put in the block | pit-kit and the Door Kit leave a policy they did not write exactly as it is |

* **pit-kit writes the block only while it still holds one of its own policies** (exactly the stand-alone shape, for any list of media origins) **or nothing**. Once the Door Kit has rewritten it — or you have — `pit-kit build` regenerates everything around it (title, description, the inline data, the `noscript` list) and leaves the policy alone; the media origins that reach a framed page's policy are the ones in the pit's data (`radio.json`, `channels.json`), read again at the next `ohana door add`. A page from an older kit that has no `csp` block is **refused** (never silently stripped of its policy): re-create it from the template with `--upgrade`.
* **`'unsafe-inline'` is in `style-src` only**, and only because the frame injects `<style>` elements; a style cannot run script, so what injected CSS could do is restyle a page, never act on it. Scripts stay strict: **no `'unsafe-eval'`, no inline script, no wildcard.** The pages hold no inline script and no event-handler attribute (they would be blocked), and `test/csp-block.test.mjs` asserts it for both templates.
* **Proof.** `test/browser/suite-frame.mjs` puts the real vendored frame on the theater and radio pages — framed by the Door Kit itself, under the policy it writes — and listens for `securitypolicyviolation` and for the console on a desktop and a 390 px phone, after the page and the frame's own pieces have been used: **zero**. A control run on the placeholder policy hears the frame's inline styles stopped, so the check can fail. `test/csp-block.test.mjs` holds the block contract: one block, at the top of the head, one meta; pit-kit leaves a foreign policy alone and keeps its own current; the two kits never fight over the block.
* **A limit, written down.** The decided policy has no origin in `connect-src` besides the hub and the frame. A radio whose **live manifest** sits on another origin (`live.allowOrigins`) fetches it with `fetch`, so on a page that wears the frame that manifest is blocked until the origin is added to `connect-src` (a manifest on the page's own origin works). The test is a visible TODO in `csp-block.test.mjs`; the stand-alone policy does name those origins.
