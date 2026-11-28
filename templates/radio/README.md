# `templates/radio` — a forkable radio

**This folder is AGPL-3.0-or-later with an attribution term** (the player is adapted from the listening room of LIVE PIT) — read `NOTICE` before you fork. Words and design CC BY-SA 4.0. Vanilla HTML/CSS/JS; no request to anyone else; nothing loads before you press play. Everything it plays is **synthetic** (sine waves).

Serve it where it lives: `node ../../packages/pit-kit/tools/serve.mjs .. 18421` → `http://127.0.0.1:18421/radio/`.

* `index.html` — the player, the track list, optional words and chords, the footer (takedown, licences, the two credit lines the licences ask you to keep).
* `js/radio.js` — the page. A tap on Play creates the one `<audio>` element and asks for the track; only `published_with_consent` tracks carry a source. A held track is listed in words, with no button and no URL.
* `js/guard.js` — the second lock of consent (same rule as the theater's, cross-checked against the generator by a test).
* `js/live.js` — the optional live layer: loaded after a tap, reads the live manifest once, invisible off air.
* The mandala is drawn from the sound you hear, only when every source is on your own origin; **✦ Pause motion** and `prefers-reduced-motion` still it.
