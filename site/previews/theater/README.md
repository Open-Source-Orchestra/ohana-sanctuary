# `templates/theater` — a minimal, forkable PIT theater

Code GPL-3.0-or-later · words and design CC BY-SA 4.0 · see `NOTICE` and `SOURCES.md`. Vanilla HTML/CSS/JS: no framework, no build step, no dependency, no request to anyone else. Everything it shows is **synthetic** (sine waves; nobody was recorded).

Serve it where it lives and look: `node ../../packages/pit-kit/tools/serve.mjs .. 18421` → `http://127.0.0.1:18421/theater/` (the server also gives byte ranges, which is what makes seeking work).

* `index.html` — halls · channel dial · player · karaoke transcript · footer with the takedown link, the licence line and the credit line. The parts between `<!-- ohana:…:start -->` and `:end -->` are **regenerated** from your pit's records; the rest is yours once copied.
* `js/guard.js` — the second lock of consent: a media URL survives only for an item whose record is complete (published, who said yes, when), on an origin you listed.
* `js/karaoke.js` — pure functions: WebVTT, word timing, binary-search sync, deep links. Also imported by pit-kit's tests and search index.
* `js/theater.js` — the page. After it loads it asks for nothing until a tap; a tap on a channel fetches its transcript; Play fetches the recording.
* `tv.js` — the 📺 button for any page of your door (see `docs/PIT-THEATER-RADIO.md` §6).
* `data/`, `media/` — the synthetic sample. Regenerate with `node ../../packages/pit-kit/tools/refresh-templates.mjs`; never hand-edit.

Use it through `pit-kit` (`initTheater`) so its data blocks follow your own records; or copy the folder and write `data/channels.json` yourself — the page will still refuse to play anything that is not `published_with_consent`.
