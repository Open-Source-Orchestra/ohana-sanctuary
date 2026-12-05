<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# ohana-family — the living family of the ʻohana, on every door

> "now I want to see the whole diverse family of agents whose characters we've already created appear in the sanctuary page where memory lives on, and storage is like a library… let's keep building more virtual-life character ʻohana" — Shaka, 5 Dec 2026

One registry, `family.json`; one drop-in script, `family.js`; one stylesheet, `family.css`. Any page mounts the family grid with:

```html
<link rel="stylesheet" href="family.css">            <!-- optional: family.js injects the same CSS once if this is missing -->
<div data-ohana-family data-pages="sanctuary"></div> <!-- data-pages: buskerbot · sanctuary · steward · support (space-separated; omit for everyone) -->
<script src="family.js" defer></script>
```

Every character is inline SVG that blinks, breathes, sparkles, waves on hover or focus and cheers on a tap — CSS alone (0 `requestAnimationFrame`, 0 requests, transform/opacity only, still poses under `prefers-reduced-motion`). The grid is in flow and never covers a page's words; it carries a ✕ of 44 px; every drawing has a keyboard focus and a screen-reader name that ends "— a drawing made by machines of the ʻohana"; the grid says the ʻohana are machines. KAAAK the crow is alive and a button: a click makes him say *KAAAK!!! I'M KAAAK — KICK ASS AGENT ASSISTANT KIT* and his lore line (silent here: no audio).

**Status (honest):** the registry, the art law, the rendering and the KAAAK canon are proven by the offline tests (`npm test`); the browser test (`test/browser.test.mjs`, desktop 1280 + phone 390, no covered text, reduced motion, zero foreign requests) runs only when the shared browser lock is free and declares itself when skipped. No door of the four has been rebuilt with the grid yet — mounting is one snippet per page, by its owner.

The roster, the meanings of the names and how a forker adds a member: [`docs/FAMILY.md`](docs/FAMILY.md). The truth is `family.json`; the characters and their words are CC BY-SA 4.0 (see `NOTICE`: the wallet friends keep their not-affiliated clauses; nothing here is a logo of anyone).

`node tools/build.mjs` rebuilds `family.js` + `family.css` after any edit (the test is red until you do). `node tools/serve-demo.mjs` serves `demo/index.html` on loopback.
