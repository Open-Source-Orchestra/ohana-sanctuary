<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# SECURITY — what we protect, from whom, how we know, and what we do not cover

This is a statement of what the ʻOhana Sanctuary Kit was designed against, what was tried against it, what was changed because of that, and what is left. It is not a certificate.
Nothing here says the kit is safe; it says what was tested, with which command, and what nobody has tested yet.

**Status.** A pilot. Every test and demo in this repository uses synthetic agents, synthetic keys and fake wallets; no real agent memory, real key or real payment is involved (law L18).
Nothing in the repository is deployed, published or connected to real money (law L19). The kit has had one outside-in review (below) and one round of fixes; it has had no audit by a third-party firm.

## 1 · Telling us about a problem

* Write to **contribute@opensourceorchestra.org** with the word `security` in the subject. Say what you did, what you expected and what happened; a failing command or a small repro is the most useful thing you can send.
* Please do not open a public issue for a vulnerability, and do not try anything against a door that is not yours — the kit's own tests show how to build a private door on your own machine in a minute (`docs/QUICKSTART.md`).
* A person reads that mailbox, together with the agents that help him. We cannot promise a reply time. If you want to be named in the thanks, say so; if you want to stay unnamed, that is the default.
* There is no bounty. What there is: a fix with a regression test that fails on the old code, a line in the notes, and credit if you want it.

## 2 · What we protect, from whom, and the evidence

"Law" ids are the rows of [`docs/LAWS.md`](LAWS.md); each has a test in `tests/laws/` (run `npm run test:laws`). The last column says where else the property is checked.

| What | From whom | How it is protected | Law · evidence |
|---|---|---|---|
| **The owner's keys** (capsule owner key, recovery key, the Reserve's secret, the bell's hub key, passphrases) | a visitor, a stranger's checkout, a log reader, a careless commit | live under `sanctuary/` (a 0700 folder; every key file 0600) and in the bell's hub key (0600) on the owner's own machine, git-ignored by anchored lines; never taken from or shown in a command line or a log (`--key=…` is refused, errors are scrubbed); a loose key file is refused; the preview server never serves a key-shaped file; a free-text field that looks like a key or seed phrase is refused | L2 · `tests/laws/keys-not-in-argv` · `packages/door-kit/test/security-*.test.mjs` |
| **The agent's memory at rest** | the storage provider, a thief of a disk or a bucket | a capsule is encrypted and signed on the owner's machine before any network sees it; storage holds ciphertext chunks and a header that carries only sizes, counts, the owner's public key and an agent reference — no names, paths or text | `spec/capsule-0.1.md` §3, §13 · `packages/capsule-core` and the independent `packages/capsule-py` agree byte for byte on the vectors |
| **"Is this capsule mine?"** | a stranger who knows only your PUBLIC key and plants a capsule (with its own `SOUL.md`) in your storage | a capsule is restored or verified only against the owner key the caller names, or an explicit opt-out; everything else is `owner-untrusted`; the Reserve always names its registered owner key; `trusted` needs a valid signature, a valid id and a matching key | L22 · `tests/laws/trust-anchor` (Node, Python, browser) |
| **Deletion of the only plaintext** | a runaway or injected agent, a bug | no AI decides: a reclaim needs the owner's approval object, at least two verified copies in independent places, a fresh passing drill, and a path inside the sandbox; storage adapters have no delete verb at all | L5 · `tests/laws/no-ai-delete` (in process, SIGKILL, black-box CLI, mutants) |
| **What the agent says in the owner's name** | a visitor's words | visitor text is data, in delimited blocks; a visitor sees only the soul and the pack of the door they came through (compartments); the bell's `from.kind` is fixed; notes cannot pose as answers; a visitor cannot forge a `paid` line; every reply says it is a machine | L7 · L11 · `tests/laws/untrusted-visitor`, `machines-say` |
| **A visitor's money** | a hostile page, a fork, a rogue payment service | the visitor's own wallet signs, on a chain the card shows; the kit holds no wallet key and no balance; the chain is re-read right before signing; the owner's file is bound to the page's own origin; a fork's gift rails pay the fork's owner, never the originator; a payment service's reply never reaches markup | L1 · L16 · L21 · `tests/laws/no-custody`, `no-token-no-pool`, `forks-pay-themselves` |
| **The owner's facilitator quota and the "one payment, one answer" rule** | a client that re-encodes a payment, concurrent asks, junk headers | cheap local checks, then `/verify`, then `/settle`, and only then the paid line; one authorization buys one line; a hub that cannot settle delivers no paid answer | L23 · `tests/laws/settle-before-enqueue` |
| **The owner's model bill and the door's availability** | a visitor who opens a new session each time, a forged address header | budgets and caps per agent and per hub, not only per session; the per-address limit uses the socket unless a trusted proxy header is configured | L24 · `tests/laws/session-is-not-identity` |
| **People in recordings** | a publisher in a hurry | theater and radio refuse anything not published with every speaker's yes; a takedown link is on every page; revocation is terminal | L8 · `tests/laws/consent` |
| **The visitor's page and privacy** | a third-party script, a CDN, a frame that covers words | the frame is vendored by default and compared with hashes pinned in the kit; nothing connects (chat, wallet, audio, RPC, third parties) before a tap; nothing of ours covers a page's words, and one ✕ hides it all | L9 · L10 · `tests/laws/no-covered-text`, `no-early-network` (real Chromium) |
| **A forker's own checkout** | a stranger's repository that ships links, odd configuration or someone else's payment files | every private place is looked at component by component and a symbolic link ends the command; a stranger's `ohana.config.json` is input (the bell says where its key goes before the first request); inherited payment files are checked at build time, not only by the doctor | `packages/door-kit` §8 · `spec/door-0.1.md` §8 |
| **Honesty of what we say** | ourselves | no string claims permanence, a guarantee, "zero knowledge", or a first; a status moves only on evidence; counts come from registries, not prose | L6 · L17 · L20 · `tests/laws/honest-status`, `no-static-counts`, `names` |

## 3 · What is not defended

* **A compromised owner machine or account.** Whoever can read `sanctuary/` has the keys; a stolen unlocked wallet is the wallet's problem.
* **A hostile process of the same user on the same machine.** The Reserve walks and removes its own trees through directory descriptors and the door kit refuses links that are already in a checkout, but the CLI as a whole is not descriptor-relative (a swap between a check and a use is a different attacker; see `docs/SECURITY-NOTES.md`).
* **The machine that runs the agent, while she is awake.** A runtime host sees her plaintext. The model endpoint the owner picks sees what is sent to it (the openai-compatible adapter refuses non-loopback addresses unless the owner turns that on). Only the capsule is protected at rest.
* **What a network or storage observer can still see:** sizes, counts, timing, the owner's public key and the agent reference. The kit does no padding or cover traffic.
* **The hosting around a door** (the web host, the CDN in CDN mode, the chat hub's host): they see visitor addresses. Vendored mode removes the CDN; nothing removes the host.
* **Real money and real chains.** The kit's tests use a fake wallet and a mock facilitator. A chain is `live` in the registry only where machine-checked evidence says so; the card never moves anything without the visitor's own signature.
* **How a model behaves.** Resistance to injection is structural (data blocks, compartments, no tools for visitor lines); the corpus was judged by structure, not by asking a model to be good. No model is trusted to refuse.
* **Law and ethics of what an owner publishes.** The kit makes consent a mechanism; it does not give legal advice.
* **Not built yet:** push-mode bell, the vault adapter. (Post-quantum readiness IS built since 21 Dec 2026 — `ohana-capsule/0.2`, hybrid classical + NIST FIPS 203/204, `docs/PQ.md`; the words stay that big and no bigger.) What a spec only describes is not claimed.

## 4 · The outside-in review of 28 November 2026

PAʻA 🛡️, the ʻohana's prompt-injection shield agent, read the specs and the code as a hostile outsider and wrote a working repro for every finding rated medium or above. The report is kept in the private knowledge base (not in this repository).
It rated **80 findings: 0 critical · 6 high · 19 medium · 32 low · 23 info**, in six areas (capsule, Reserve, hub and bell, gift rail, door kit with PIT and templates, the preview site). The same report lists what held: 102 hostile visitor lines kept their structure through both hubs, the real bell and both wrappers; capsule crypto and paths; the hub's host and origin guards; the Reserve's receipt tamper detection; no network before a tap; the consent state machine.

What we did with it (task X, the hardening wave; its brief is kept with the builders' private working papers) — the rule of the wave: each medium-or-above finding is fixed with a regression test that **fails on the old code**, unsafe defaults flip to fail closed, every lane edits its own spec and leaves one line per change in [`docs/SPEC-NOTES.md`](SPEC-NOTES.md) (`X-…`). Anything not fixed in full has one line in [`docs/SECURITY-NOTES.md`](SECURITY-NOTES.md): the finding, the decision, the reason, and when to look again. Nothing was silenced without a note.

<!-- tally:start — generated from `git log`, `docs/SECURITY-NOTES.md` and a re-run of the review's repro scripts; regenerate, do not hand-edit -->
**What the repository says about each finding.** A finding is *fixed* when a commit whose message says `fix <ID>` names it (`git log --grep "fix CAP-1"`), *noted* when `docs/SECURITY-NOTES.md` records the decision instead. Every one of the 80 has one or the other:

| severity | findings | fixed in code | noted, not changed |
|---|---:|---:|---:|
| high | 6 | 6 | 0 |
| medium | 19 | 19 | 0 |
| low | 32 | 32 | 0 |
| info | 23 | 18 | 5 |
| **all** | **80** | **75** | **5** |

The noted ones are all rated *info*: CAP-13, CAP-15, CAP-17, RES-14, RES-17. The lane that fixed a finding wrote a regression test that is red on the old code (the rule of the wave); that claim is the lane's, and the independent check follows.

**The review's own repro scripts, re-run on the final revision.** PAʻA's scripts (private KB) were copied, their loopback ports moved into the kit's band, and run against a private clone of `fb8bbff`; each prints PASS or FAIL per check. Before the wave they printed **121** FAIL lines (in 45 scripts; the site scripts were added later and are not in that baseline); now **43** lines in **17** of 69 scripts, and **52** scripts print none. Every script that still prints one was read; none is an open vulnerability that the notes do not name:

| script | FAIL lines (before → now) | what it is | why it still prints |
|---|---|---|---|
| `capsule/cap-scan-fn.mjs` | 15 → 3 | a recorded decision | a text scanner cannot see a base64-encoded token, a compressed file or a token broken by a zero-width space; the allow list is the primary defence and the scan the second net (SECURITY-NOTES CAP-2 / CAP-3). The other twelve cases of the script (Node and Python disagreeing, UTF-16, numbered mnemonics, wider env names) now pass. |
| `capsule/cap-staging-longname.mjs` | 1 → 1 | the script's expectation is out of date | the script restores without naming the owner key, which the trust anchor now refuses (owner-untrusted) before the staging name is reached; the 96-character cut is covered by capsule-core's regression test, which names the key. |
| `doorkit/config-injection.mjs` | 6 → 1 | the script's expectation is out of date | the fix for DOOR-9 writes agent.yaml scalars as double-quoted YAML with real escaping, so a quote in an agent name no longer breaks the file and the schema may accept it (tested with a YAML round trip in door-kit's security-text tests). |
| `doorkit/l21-l8-facts.mjs` | 3 → 1 | a recorded decision | an unpinned CDN tag has no integrity attribute; the kit now vendors the hash-checked frame by default and the doctor warns on an unpinned CDN door; a pin needs versioned files upstream (SECURITY-NOTES DOOR-6). |
| `doorkit/l7-soul.mjs` | 2 → 2 | a recorded decision | the machine-honesty check of a SOUL.md is a lint, not a proof: a denial phrased to dodge the patterns passes it; what holds at runtime is the Reserve's own marker on every answer (SECURITY-NOTES DOOR-10). |
| `hubbell/ask-rail-double-buy.mjs` | 8 → 2 | the script's expectation is out of date | the four scenarios that still print FAIL run a hub that does not settle (the script's default), which now answers 402 and delivers nothing (HUB-9) instead of the 202 the script expected; the same scenarios with settlement on pass in the script, and tests/laws/settle-before-enqueue covers both hubs. |
| `hubbell/rate-dos.mjs` | 4 → 1 | a recorded decision | only the loopback development hub (hub-local) still prints it: every client of that hub is 127.0.0.1, so no address can be told from another; the Worker template, the hub that faces visitors, passes (fair share per address prefix, SECURITY-NOTES HUB-2). |
| `hubbell/replay-corpus.mjs` | 0 → 19 | the script's expectation is out of date | the script compares the data block's body byte for byte with the defanged text, but the wrapper now folds the text first (NFKC, invisible characters out; HUB-6) on purpose; with the comparison reduced to structure (one opener, one closer with the same nonce, nothing else that reads as a delimiter) all 102 lines hold. |
| `reserve/budget.mjs` | 3 → 1 | the script's expectation is out of date | 40 session ids buy 40 answers, under the default agent-wide cap of 120 an hour; see budget-rotation. |
| `reserve/receipts.mjs` | 4 → 1 | the script's expectation is out of date | a chain re-signed by an attacker is still refused, now with the structural error codes (gap, noncanonical_line) first instead of signer_mismatch. |
| `reserve/visitor-writes.mjs` | 1 → 1 | a recorded decision | visitor proposals are bounded at 3 a session and 20 an hour per door and the answer says so politely; a patient stranger can still use up each hour's 20 and fill the 200-line inbox in ten hours — the owner reads the inbox, a note is a proposal and never memory (SECURITY-NOTES RES-5 (c)). |
| `site/site-cw-parity.mjs` | — → 2 | a recorded decision | capsule-web and capsule-core agree (both include the two files); a bare 64-hex and a 'signing_key' of repeated x are no longer treated as secrets by either, on purpose (SPEC-NOTES X-A8: the scan is the second net, the allow list the first). |
| `site/site-demo-owner-payable.mjs` | — → 2 | the script's expectation is out of date | the script hand-builds the payable x402-bless.json that the wizard no longer writes for the synthetic owner (SITE-1); a synthetic demo wallet is refused as an owner wallet by validateConfig (law L21), tested in door-kit and site. |
| `site/site-globe-langjs.mjs` | — → 2 | a recorded decision | the wizard half is fixed (the language globe is off by default and absent from a vendored kit); the pure builder still emits the globe item when an owner lists it, and the frames host then serves the bridge; pinning it needs a versioned file upstream (SECURITY-NOTES SITE-7). |
| `site/site-static-page.mjs` | — → 2 | a recorded decision | two lines: the wizard's tag box shows the kit's own frame tag as ESCAPED TEXT in a <pre> (an example for the owner to copy — not a script element, and the page's Content-Security-Policy admits scripts from this site only, so it could not run), and site/js/previews.js hands each template to its sandboxed frame as srcdoc — the document is our own template fetched from this site, no visitor input reaches it (SECURITY-NOTES SITE-10). |
| `site/site-wizard-hostile.mjs` | — → 1 | the script's expectation is out of date | a folder name with a bidi control is refused — by the wizard in words before the zip, and by the zip writer, which throws on it (SITE-9); the script counts the refusal as a failure. |
| `site/site-wizard-secret-fields.mjs` | — → 1 | a recorded decision | a 64-hex Sui or NEAR address has the shape of a raw key; it is kept with a plain warning because it is also a real address (SECURITY-NOTES SITE-8). |

"Out of date" means the behaviour the script checks was changed on purpose by the fix and a test of ours covers the new behaviour; it is our reading of each script, not PAʻA's verdict — an independent re-review of the final revision is still the open item below.
<!-- tally:end -->

### The patterns it found (so the next implementation does not repeat them)

| Pattern | Where it showed | What changed |
|---|---|---|
| **Safe only when the caller opts in** — the defaults failed open | capsule restore and verify accepted any validly signed capsule; the web port the same; receipts verified without an owner key | the trust anchor is required (`owner-untrusted`), the opt-out is explicit and loud, `trusted` can no longer be true for a bad signature (L22) |
| **A session is not an identity** — budgets keyed on a name the visitor chooses | per-session budgets, a per-address rate keyed on a header, a hub-wide line cap | caps per agent and per hub, finite defaults; the per-address key is the socket unless a trusted proxy header is configured (L24) |
| **Check, then use by name, is a race** | a tree removal re-opened a directory by name; the door kit followed links in a checkout; preview paths | descriptor-relative walks and removal in the Reserve; one symlink-safe helper in the door kit (`privateDir`); readers open with `O_NOFOLLOW`; anchored `.gitignore` lines |
| **A copied public value is not a credential** | a capsule header's owner key and agent reference equal to something proved nothing | `trusted` = signature ∧ id ∧ match |
| **Payment before delivery, idempotency on the wrong bytes** | the ask rail enqueued before it settled and keyed repeats on the payload's bytes | settle before enqueue; the key is the authorization (`network\|asset\|from\|nonce`) held until it expires (L23) |
| **A fork inherits a parent's payment keys** | a gift proposal, a frame dataset, an inherited `x402-bless.json`, a synthetic wallet in a kit | keys are not inheritable; the owner's file is bound to the page's origin; the build refuses an inherited payee; a synthetic owner pays nobody (L21) |
| **The frame is supply chain** | an unpinned CDN tag, a language bridge loaded at page load, a gift card that wrote a service's reply into markup, a manifest beside the files it protects | vendored by default; hashes pinned inside the kit; only a 64-hex hash can reach the gift card's markup, in the build this kit vendors and in the upstream release frames v0.1.12 (28 Nov 2026) |
| **A name list is not case-aware, a scanner is not a proof** | `.Env`, `Credentials.json`, a labelled 64-hex, a seed phrase in a numbered list, a file of any size | case-insensitive deny list with directory forms; wider scanner rules shared by Node, Python and the browser from one set of cases; a scanner failure or a huge file blocks that file and never the whole capsule |
| **Availability is a safety property** | one oversized or unreadable file could stop every backup | limits become reported exclusions, never aborts |
| **Text is data, and separators are not text** | line and paragraph separators, bidi controls and `--!>` in configuration and pages | refused in every free-text field; the patcher reads HTML the way the browser does |

### What the review did not cover

Real browsers (it used none), the Cloudflare runtime's own semantics, real facilitators and wallets, macOS and Windows file systems, the internals of the upstream `frames.js` beyond the sinks it named, how a language model behaves on the injection corpus, the push-mode bell and the adapters that are only designed, and the full package suites (it ran targeted tests and its own repros). It looked at one revision; anything committed after it was not reviewed by PAʻA.
Our own run afterwards covers some of that gap and nothing more: the integration tests drive real Chromium for the frame, the gift card on a live chain, on a registry chain paid directly and on a chain that is not in the registry, the theater and the radio, and the law tests re-check each hardening contract black-box with mutants. They are ours, not independent.

### What the integration run found on its own

`docs/INTEGRATION-ISSUES.md` lists what the parts did not know about each other. The rows that matter for security: a stale cached runtime handle after another process moved the agent (I-6); a new scanner rule that blocked the Reserve's own hash lines and so every rest — a safety rule that fails closed is still a rule that has to be tested against the real traffic (I-10); the strict Content-Security-Policy of the theater and radio pages colliding with the frame that `ohana door add` puts on them, which left the frame unstyled and mis-placed there (I-11 — the kit now writes the policy the frame can run under: `style-src 'unsafe-inline'` for styles only, no inline script, no `unsafe-eval`, the hub and media origins named); and four fail-open reads the law tests found in code the review had already passed: a gift tool that ignored `--token`, a command line that echoed the value of `--passphrase=…`, a junk trust anchor read as "no anchor" in the receipt verifiers, and a hand-edited spend cap read as "no cap" (I-12, I-13, I-15 and RES-5b). Each is fixed, with a regression test that is red on the old code.

## 5 · What stays open

* Every `docs/SECURITY-NOTES.md` line that says "revisit". The ones that matter most: a configuration or checkout from a stranger is still input that the owner has to read before running anything; the CDN mode cannot be pinned until the frames host publishes versioned files; a soul checked by a lint (not a proof) can still lie about being a machine — what holds at runtime is the Reserve's own marker on every answer; the native-currency gift has no default ceiling; `fork-wallet/0.1` has no expiry or revocation.
* I-20: on a phone the frame's credit chip — the licence's attribution mark, which may not be folded — covers a line of the theater page. Not a security hole, a law of ours (L9) that one page and one view do not yet keep; `tests/laws/no-covered-text` shows it as an open `todo`.
* A review of the final revision by someone who did not write it. The review above was of an earlier one.
* The first real use: a real key, a real wallet and a real visitor will find what synthetic ones cannot. Until the owner has used a door for a while, treat it as a pilot.

## 6 · If you fork this: your first hour

1. Read the checkout you cloned before you run its commands (`ohana.config.json`, `bell/bell.config.json`, `agent.yaml`, every `SOUL.md`). A stranger's repository is input.
2. `ohana init` vendors the hash-checked frame. Keep it that way unless you accept a third-party script on every page.
3. Keep `sanctuary/` and `bell/` out of any folder a web host serves; `ohana doctor` tells you when they are not. Back up your recovery key where your capsules are not.
4. Restore drills are how you learn a copy works: `ohana sanctuary drill`, and read the receipt, not the colour of a badge.
5. Put your own wallet in your own configuration, sign the statement with that wallet, and run `ohana gift verify`. If a page of yours pays anyone else, `ohana doctor` fails with exit 3.
6. Do not publish a recording without every speaker's yes. A takedown first, questions second.
7. Tell us what you find: section 1.
