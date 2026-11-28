# `@ohana/pit-kit` — PIT, a theater and a radio, installed

Zero runtime dependencies · Node ≥ 22.18 · ESM · GPL-3.0-or-later (the radio template it installs: AGPL-3.0-or-later, see `templates/radio/NOTICE`) · text CC BY-SA 4.0.
The full guide — the consent model, the forker's walk, the takedown flow, the wire-up for `ohana init --full` — is [`../../docs/PIT-THEATER-RADIO.md`](../../docs/PIT-THEATER-RADIO.md). Nothing here deploys, publishes or posts; the samples are synthetic.

```bash
node bin/pit-kit.mjs init site --name "My pit" --url https://example.org/ --contact takedown@example.org
node bin/pit-kit.mjs theater init site --sample && node bin/pit-kit.mjs radio init site --sample
node bin/pit-kit.mjs check site            # schemas · consent history · hashes · orphans · drift · leaks · secrets/PII · time-honest
node tools/serve.mjs site 18420            # preview on 127.0.0.1 (byte ranges, no dot-files) — ports 18420–18429 are ours
```

| Module | What it is |
|---|---|
| `src/consent.mjs` | the five consent states, the transition table, `canPublish(item)`, `transition`, `scrub`, `checkHistory`, honest labels |
| `src/pit.mjs` · `manifest.mjs` | `initPit` · `buildPit` · `checkPit`; `projectManifest` / `validateManifest` (`pit-manifest/0.2`, and a 0.1 shape check) |
| `src/theater.mjs` · `radio.mjs` · `items.mjs` | `initTheater` / `addChannel` / `setChannelConsent` / `revokeChannel` / `updateChannel` / `listChannels` and the radio twins; the shared engine (media sniffing, hashing, sidecars, tombstones) |
| `src/time-honest.mjs` | `scanTimeHonest(root)` — "no door promises a past" |
| `src/scan.mjs` | secret / personal-data lookalikes, redacted findings |
| `src/schema.mjs` | a zero-dependency JSON Schema (2020-12 subset) validator that **refuses a schema keyword it does not understand** |
| `src/fsx.mjs` | `Plan` (idempotent writes · `--dry-run` · symlink-safe · nothing outside the root), marker blocks, a tiny unified diff |
| `src/search.mjs` · `yaml.mjs` · `project.mjs` · `build.mjs` · `template.mjs` · `sample-media.mjs` · `samples.mjs` | the static search index, a YAML emitter, projections and page blocks, the rebuild, the template installer, the synthetic sine-wave media |
| `schema/*.json` | `pit-manifest-0.2` · `pit-consent-ledger-0.2` · `pit-catalog-0.2` · `pit-scaffold-0.2` · `theater-channels-0.1` · `radio-0.1` |
| `tools/serve.mjs` · `tools/refresh-templates.mjs` | the preview server (also the browser tests' traffic recorder) · regenerates the synthetic samples inside `templates/` (`--check` fails when they are stale) |

## Tests

```bash
npm test                         # this package: offline; a few minutes (the browser part waits for /tmp/ohana-pw.lock)
node ../../tests/run-all.mjs pit-kit
OHANA_REQUIRE_BROWSER=1 npm test # a missing Chromium becomes a failure instead of a skip
```

* Unit and flow tests (`node:test`): schema validator · the 25-pair consent table · manifest negatives · fsx · time-honest · scanner · server ranges · the whole consent ladder against a served tree · install idempotency to the byte · templates (no real media, no external URLs, honest strings, licence headers, law L21, page guard ≡ generator).
* Browser tests (`test/browser/`, Playwright Chromium, **one browser at a time** under `flock /tmp/ohana-pw.lock`, ports 18420–18424, loopback only): zero requests before a tap · consented item plays · hostile hand-edited data gets nothing · karaoke highlights the right line and word · deep links seek · the 📺 never covers words and has a tiny ✕ · Esc closes · reduced motion stills animation · axe 0 serious/critical · 390 px.
* axe-core is found at `AXE_PATH` (or in one of the build machine's usual places, listed in `test/browser/lib.mjs`); without it the three axe checks fail (they never silently pass).

## Known gaps

See §10 of the guide. In short: no in-page search box yet; only the plain-audio live lane; headless Chromium only; the pages are English.
