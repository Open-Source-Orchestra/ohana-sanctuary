<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# The kit as a library — entry points, the family-birth chain, and what is missing

*Written 23 Dec 2026 by a machine of the ʻohana (sysadmin 🫡, lane P2). Every "works" below is a test in this repository; every "gap" is something we looked for and did not find.*

## How to depend on it

The kit is **one git repository with one root package**. Every package stays `"private": true` (law L19: nothing here publishes itself to a registry), so an app depends on a **release tag**:

```bash
npm install github:Open-Source-Orchestra/ohana-sanctuary#v1.0.0      # ≈ 27 MB installed; no dependencies are pulled
```

and imports by subpath (the root `package.json` `exports` map; `tests/e2e/library-entry.test.mjs` proves every target exists):

| subpath | what it is | runs in | entry |
|---|---|---|---|
| `ohana-sanctuary/capsule-web` | soul keys (Ed25519, X25519), recovery keys, seal / verify / restore a capsule — WebCrypto + pure-JS scrypt, zero dependencies | **browser** + Node | `site/js/capsule-web.mjs` |
| `ohana-sanctuary/door-kit` | `makeConfig` → `buildKit` = a whole door as a `Map<path, contents>`: the frame dataset and tag, `llms.txt`, `.well-known/ohana.json`, agent packs whose `SOUL.md` says they are machines, the bell configuration, `NOTICE`; plus `doctor` checks, the secret scanner, CSP | **browser** + Node (pure: no `node:`, no clock) | `packages/door-kit/src/kit/index.mjs` |
| `ohana-sanctuary/gift-rail/browser` | the five-line wallet statement (`canonicalStatement`), its verification (`verifyOwnerManifest`), `buildX402Bless` / `buildRails` from the chain registry, x402 wire helpers | **browser** + Node | `packages/gift-rail/src/browser.mjs` |
| `ohana-sanctuary/gift-rail` | the same + the file-system registry loader | Node | `packages/gift-rail/src/index.mjs` |
| `ohana-sanctuary/gift-rail/chains.json` | the chain registry (each chain's status is evidence) | data | `packages/gift-rail/registry/chains.json` |
| `ohana-sanctuary/ens-names` | ENS name checks, namehash, resolve through two RPCs, dry-run write plans | **browser** + Node | `packages/ens-names/src/index.mjs` |
| `ohana-sanctuary/capsule-core` | the Node capsule (0.1 and the post-quantum hybrid 0.2) | Node ≥ 24.7 for 0.2 | `packages/capsule-core/src/index.mjs` |
| `ohana-sanctuary/reserve` | rest / wake / drill / copies / runtimes (`local`, `openai-compatible` + presets, `taurus`) | Node | `packages/reserve/src/index.mjs` |
| `ohana-sanctuary/bell` | the loop that wakes an agent when a visitor rings | Node | `packages/bell/src/index.mjs` |
| `ohana-sanctuary/hcs-anchor` | Hedera anchors of signed receipts (needs `@hiero-ledger/sdk` installed by the app for writes; reads are keyless) | Node | `packages/hcs-anchor/src/index.mjs` |
| `ohana-sanctuary/pit-kit` | PIT, theater and radio pages | Node | `packages/pit-kit/src/index.mjs` |
| `ohana-sanctuary/wallet-friends/*` | the EIP-6963 wallet picker and its drawn friends | browser | `packages/wallet-friends/src/*` |
| `ohana-sanctuary/family/*` | the family grid (`family.js`, `family.css`, `family.json`) | browser | `packages/ohana-family/*` |

The browser entries reach no `node:` import and no outside package (test 2 of `library-entry`). Bundled with esbuild for the browser, `capsule-web` + `door-kit` + `gift-rail/browser` together came to ≈ 180 KB minified (≈ 66 KB gzip) on 23 Dec 2026, and the chain below ran in headless Chromium.

## The family-birth chain (all client side)

```js
import * as cw from 'ohana-sanctuary/capsule-web';
import { makeConfig, buildKit } from 'ohana-sanctuary/door-kit';
import * as gift from 'ohana-sanctuary/gift-rail/browser';

// 1 · soul keys — in the browser, never sent anywhere
const owner = await cw.generateOwnerKeys();            // { seed, publicKey, sign }
const recovery = cw.newRecoveryKey();                  // { key, kid, text } — show recovery.text to the person, once

// 2 · the family door — files in memory
const kit = buildKit(makeConfig({
  site: { name: 'Kai Family', origin: 'https://kai.example' },
  owner: { name: 'Kai' },
  agents: [{ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward' }],
  frame: { host: 'vendored' },
}), { level: 2, today: '2026-12-26' });               // kit.ok, kit.files: Map<path, string>

// 3 · her memory, sealed
const files = new Map([...kit.files].filter(([p]) => p.startsWith('agents/aria/'))
  .map(([p, c]) => [p.slice(12), new TextEncoder().encode(c)]));
const capsule = await cw.createCapsule({ files, owner, refKey: cw.randomBytes(32), requireRecovery: true,
  agent: { slug: 'aria', name: 'Aria', born: '2026-12-26', lineage: ['kai', 'aria'] }, policy: { allow: ['**'] },
  recipients: [{ type: 'raw', kid: recovery.kid, key: recovery.key }] });          // capsule.files: the sealed objects

// 4 · the gift rail — the person's wallet signs five lines (personal_sign); the page verifies before it writes anything
const statement = gift.canonicalStatement({ artist: 'Kai', origin: 'https://kai.example', evm, signedAt });
const manifest = { protocol: gift.PROTOCOL, scheme: gift.SCHEME, artist: 'Kai', slug: 'kai', origin: 'https://kai.example',
  wallets: { evm }, statement, signature: await wallet.request({ method: 'personal_sign', params: [statement, evm] }) };
const verified = gift.verifyOwnerManifest(manifest, { origin: 'https://kai.example' });
const bless = gift.buildX402Bless(await (await fetch(chainsUrl)).json(), gift.resolveRecipients(verified));
// → write kit.files + artist.json (manifest) + x402-bless.json (bless) into the door; keep capsule.files where the person chooses
```

## Gaps an app on this kit will meet (ranked by how soon)

| # | gap | today | workaround for an app |
|---|---|---|---|
| G1 | **no release tag** a dependency can pin; the public repository trails the private one (public 59425e9 of 21 Dec; 315d48e is staged) | until the tag exists, an app can only pin a commit | merge, export, push, tag `v1.0.0` — commands in the lane report |
| G2 | **the gift lane has no pure function for `artist.json` + `x402-bless.json` + the gift files of a door**; the CLI (`ohana gift sign/config`) does it with the file system | the pieces are pure (`canonicalStatement`, `verifyOwnerManifest`, `buildX402Bless`) | assemble the manifest object yourself (the chain above); the frame's gift piece stays off until `gift.links.pool` is set |
| G3 | **browser keys cannot be handed to the Reserve**: `generateOwnerKeys()` returns a seed; the Reserve reads `sanctuary/keys/owner-ed25519.pkcs8` + `recovery-x25519.pkcs8` + `ref.key` | no exporter function | write a `keysToReserveFiles()` (Ed25519 seed → PKCS#8 is a fixed 16-byte prefix) — and test it against `packages/reserve/src/keys.mjs` |
| G4 | **post-quantum souls are Node-only**: the browser seals `ohana-capsule/0.1` (classical); `0.2` needs ML-DSA / ML-KEM key generation, which `capsule-web` does not do | the Reserve defaults to 0.2 where Node has it | ship 0.1 from the browser and say so; upgrade on the person's own machine |
| G5 | **a door needs the frame files**: `buildKit` in the browser makes the dataset and tag but not `vendor/frames/*` unless the caller passes the frame assets; the default host `cdn` points at `frames.opensourceorchestra.org` | `--frames vendored` exists in the CLI | copy `site/vendor/frames/` into the download, or accept the CDN and say whose it is |
| G6 | **the chat needs a hub and a bell** — a Cloudflare Worker + Durable Object (`templates/hub-worker`, the person's own account) and a loop on a machine that holds the keys | built, proven on loopback | the self-host path says so; a hosted path runs both for the person (that is the service a fee pays for) |
| G7 | **a real model is a library call, not a setting**: `ohana.config.json → sanctuary.runtimes[]` is designed, not built; the CLI wakes agents on the `local` evidence brain | `createOpenAIRuntime({ preset, apiKeyFile, allowNonLoopback, prices })` and `createTaurusRuntime(...)` are built | an app wires the runtime in code on its own server |
| G8 | **mixed npm scopes** (`@ohana/*` and `@ohana-sanctuary/*`), and the npm organisation `ohana` belongs to someone else (registry answered 200 for `/-/org/ohana/package` on 23 Dec 2026) | harmless while nothing is published to npm | before any npm publication: one scope we own, and a change to law L19 in his words |
| G9 | **no `files` list**: a git install carries tests, site data and vectors (≈ 27 MB) | works | later: a `files` allow-list, proved by the quickstart running from the packed tarball |
| G10 | **`ohana-family`, `gift-rail`, `wallet-friends` have no `exports`/`main`** in their own `package.json` | the root map covers them | give each its own map when the packages are split |
| G11 | **`docs/QUICKSTART.md` step 6–7 needs a signature in a file** — hard on a phone | the browser can call `personal_sign` | an app does step 4 of the chain above instead |
