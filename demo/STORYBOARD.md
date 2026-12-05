<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# The two-minute video — storyboard

The shot list for the demo video of the ʻOhana Sanctuary Kit: what is on screen, the words burned into the picture, the honest line that has to be readable, and what each shot proves. Two parts — **A · the site** (the staged preview, filmed by `demo/record.mjs`) and **B · the terminal** (`npm run demo`).

**The one claim the video makes**, in the words it puts on screen: *a working synthetic cross-runtime capsule + reserve handoff, a door that wakes the agent, a gift rail whose statuses are evidence.* Nothing more. Synthetic data only. Nothing is deployed, published or connected to real memory. Machines wrote parts of this, and we say so.

**Where the numbers come from.** Every time and caption in part A is read from the two real recordings listed in §1 (the `*.shots.json` next to each mp4), not typed from the plan. Every terminal line in part B is copied from `demo/expected-transcript.txt`, where each digit string is normalised: `N` means "the run prints a number here". Counts of doors, agents and chains are never quoted — the page and the run print their own.

## 1 · The cuts

| Cut | What | Length | File |
|---|---|---|---|
| S-1280 | the site at 1280×720, silent, captions burned in (part A, every shot of the default cut) | 118.6 s | `ohana-sanctuary-demo-1280x720.mp4` — 18.4 MiB · 1280×720 · h264 High yuv420p · 25 fps · no audio |
| S-390 | the same walk on a phone-sized screen, 390×844 with touch | 118.4 s | `ohana-sanctuary-demo-390x844.mp4` — 13.5 MiB · 390×844 · h264 High yuv420p · 25 fps · no audio |
| T | the terminal story, part B (planned holds; not recorded by `record.mjs`) | 40.5 s (81.0 s at double hold) | a screen capture of `npm run demo` |
| M | the two-minute master: the ★ shots of part A (measured in S-1280) + part B at the holds below | 115.3 s | cut from the files above |

Each cut is at most 120 s. The two site cuts are the recorded files; the master is an edit of them plus the terminal capture, and its length is the sum of the ★ shots as measured in S-1280 and the planned holds of part B. Where the finished video goes is Shaka's decision — nothing here uploads, posts or publishes it.

## 2 · The honest lines — each one must be readable on screen

| Honest line | Where it is on screen | Shot |
|---|---|---|
| a working synthetic cross-runtime capsule + reserve handoff, a door that wakes the agent, a gift rail whose statuses are evidence | the closing card, as its large gold line | A16 |
| synthetic data only | the page's own banner across the top of the screen for the whole of A1, and the gold line of its caption; the closing card; the terminal's opening line | A1 · A16 · B01 |
| nothing is deployed, published or connected to real memory | the caption of A1; the closing card; the terminal's opening line and its last line | A1 · A16 · B10 |
| client-side encrypted; we cannot read it | the caption after "Sealed" in A9; the REST section's last ✓ line | A9 · B03 |
| machines wrote parts of this, and we say so | the closing card; the terminal's last line | A16 · B10 |
| a machine, and she says so | Aria's soul quote (A7); every answer carries "— Aria · a machine (AI agent), answering from restored memory" (A11, B07) | A7 · A11 · B07 |
| what is not built says so | the Door + Frames card in A3 shows a row marked "not started" on the same card as a row marked "in production" | A3 |
| demo — no real funds · nothing real moved | the caption of A15 and the page's own log line | A15 |
| lose every key and the memory is gone | the caption of A14 and the page's own warning | A14 |

## 3 · Part A — the site (the staged preview)

`demo/record.mjs` opens the staged preview on loopback in a fresh Chromium, drives it the way a person would (smooth scrolls, a gold cursor on desktop or a tap ripple on the phone, typing at human speed) and records it with Playwright. The captions are drawn by the recorder in a narrow band, not by the page: plum glass, white words, the honest line in gold underneath. A caption is never replaced before it has had its reading time (about 20 characters a second), the page is scrolled so the caption does not sit on what it explains, and the page waits for a caption that describes what is on screen before it moves on to the next subject (the few places where it does not are measured in §7). The recorder counts every request that is not the loopback server (it aborts them and fails the run), and ends the run on a page error, a failed response or a step whose element does not appear. Everything it types or clicks is made up: the door name, the owner, the keys, the wallet (a pretend wallet inside a demo card) and Aria herself, who is a machine and says so.

★ marks the shots kept in the two-minute master (§1). A2 is optional and is not in either site cut. A6 is filmed: the page’s wizard treats a made-up owner the way the repository’s wizard does.

### 3.1 · 1280×720 shot list (S-1280, 118.6 s)

| Shot | Time · length | On screen | Caption on the page (burned in) | The honest line that must be readable | What it proves |
|---|---|---|---|---|---|
| A1 ★ | 0:00.3–0:05.8<br>5.5 s | The page as it opens and stays: the alpha banner across the top with its ✕, the emblem, “Fork the ʻohana.” and “An agent is a soul, not a server.” The caption sits over the lower part of the page, where the three buttons are. The recorder loads every demo section during this shot, so no later shot shows a half-loaded part. | “ʻOhana Sanctuary Kit — an alpha preview. · _Synthetic data only · nothing deployed or connected to real memory._” | The banner, in the page’s own words: “Alpha preview · synthetic data only · nothing deployed or connected to real memory” — repeated in the caption. | The frame of the claim before anything is shown: alpha, synthetic, not deployed. |
| A3 ★ | 0:05.8–0:16.2<br>10.4 s | “One kit, from the front door to the memory”: the diagram of parts with **Door + Frames** at the top of the picture; a tap opens its card — one status pill per row and the test-run line; then **Sanctuary** with its pills and a test-run line with pass and fail counts. The caption never covers the part about to be tapped or the counts it names. | “Every status is read from the repo’s own status file.”<br>“Door + Frames: in production · not started.”<br>“Sanctuary: built and tested, with real test counts.” | The pills are the statuses (the caption quotes the ones it read): a row that is not started stays on screen on the same card as a row that is in production. | Proven vs designed. Each status is read from the repository’s status file (and a recorded test run with its time and commit) when the preview is built; the page never types one. |
| A4 ★ | 0:16.2–0:23.2<br>7.0 s | “Sixty seconds to a frame”: the lock note (“never asks for a key, a seed phrase or a passphrase”), the form, then typing a made-up door name and owner and tapping the 🎻 chip. The dataset file on screen changes as the words do. | “Instant door: a few words in, files out. · _It never asks for a key or a seed phrase._”<br>“The files change as you type.” | The lock note, and the caption: “It never asks for a key or a seed phrase.” | The kit’s real generators run in the browser (the file text follows what is typed) and the wizard asks for no secret. |
| A5 ★ | 0:23.2–0:28.8<br>5.6 s | Step 1 “Paste this one tag” with its Copy button; step 2 “Every file it writes” — the file tabs; the config tab, then the credit-line tab (NOTICE). | “One tag to paste. Then every file it writes.”<br>“Config, dataset and credit line travel with the door.” | The NOTICE tab opens with the credit line, “Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei …” — the file box cuts the line at its right edge. | One tag is the whole install on the page; the config, the dataset and the credit line travel with the door. |
| A6 ★ | 0:28.8–0:34.8<br>6.0 s | Level “Full · everything”: the wallet fields; **Use the synthetic demo owner**; the signature box turning to “Signature verified”, with the page’s own line about the made-up wallet. | “Full set: a wallet counts only if its owner signs.”<br>“A made-up wallet pays nobody: its files are only shown.” | The page’s own words, readable at the end of the shot: “Signature verified ✓ — a made-up wallet, so this is a demo: its … payment entries in x402-bless.json are in the preview only, never in your kit or your zip.” | A wallet counts only if its owner signs; a made-up wallet pays nobody — its payable files are only shown, never zipped. The signature is checked in the page and no key is typed. |
| A7 ★ | 0:34.8–0:41.1<br>6.3 s | The simulator “Watch an agent rest and wake”: the eight-step bar, Aria’s soul quote, then the three zones — runtime · vault · you. | “Aria is a synthetic AI agent — a machine, and she says so.”<br>“Three zones: runtime · vault · you. · _The vault holds ciphertext only._” | Aria’s soul quote (“A machine, and I say so plainly”) and the caption “The vault holds ciphertext only.” | Machines say they are machines; where the memory lives (vault) and who holds the keys (you). |
| A8 | 0:41.1–0:48.2<br>7.1 s | Step 2: “Teach her” (Aria answers “Noted — I will remember that.”), then “a made-up secret” — her refusal: credentials are not memory. | “Teach her one thing. Then a made-up secret.”<br>“She refuses — the scanner never shows the text.” | Aria’s refusal line: “…credentials are not memory — I will not store it.” | The secret scanner refuses a credential-shaped input without echoing it. |
| A9 | 0:48.2–1:01.7<br>13.5 s | Step 3: the made-up recovery key at the top of the picture, ticked “I have written it down”; **Seal** → the scan stops on a credential-looking file → **Leave that file out** → the sealed capsule, with what the vault would see next to what only the key can read; **Copy twice and rehearse**. | “A recovery key, shown once — made up.”<br>“The scan stops it: a file looks like a credential.”<br>“Sealed — a vault sees only ciphertext. · _Client-side encrypted; we cannot read it._”<br>“Two copies checked with no key, then a rehearsal.” | Caption: “Client-side encrypted; we cannot read it.” And the recovery key panel says it is made up. | Real WebCrypto in the page: the vault sees a public header and ciphertext, two copies are checked without a key, a rehearsal restore must pass before anything is emptied. |
| A10 | 1:01.7–1:06.4<br>4.7 s | Step 4: **I approve: empty Aria’s runtime** → “Aria is resting”; the runtime zone is empty, the vault and the owner’s keys remain. | “The owner approves — no AI decides deletion.”<br>“Aria is resting: the runtime is empty.” | Caption: “no AI decides deletion”. | Reclaim needs the owner’s explicit click (law L5). |
| A11 ★ | 1:06.4–1:20.9<br>14.5 s | Step 5: copy 1 of the two vault copies is deleted; a visitor taps “What is the house tea?”; Aria wakes and answers; the vault zone with its lit chunk tiles and the wake counter; then a question about another door is refused (the chat box is scrolled to the newest line). | “A visitor rings. Plain HTTP, no model runs.”<br>“Copy 1 is deleted — she must wake from copy 2.”<br>“She answers from restored memory, as a machine.”<br>“Fetched 5 of 8 chunks; 3 stayed asleep.”<br>“Another door’s memory? Refused.” | The answer carries “— Aria · a machine (AI agent), answering from restored memory”. | A selective wake (only the groups this door needs are fetched), failover to the surviving copy, the honest marker on every answer, compartments between doors. |
| A12 | 1:20.9–1:28.3<br>7.4 s | Step 6: **let Aria rest again** → a new capsule; the receipt chain, each row marked “signature ✓ · link ✓”; **Edit one receipt by a single second** → the chain fails. | “She rests again; the new capsule names the old.”<br>“Signed, hash-linked receipts, each one checked.”<br>“Edit one receipt by a second: it fails.” | The check can fail: the edited chain says so on screen. | Signed, hash-linked receipts; tampering is caught. |
| A13 | 1:28.3–1:36.3<br>8.0 s | Step 7: **Flip one bit in a chunk** → refused (`chunk-hash-mismatch`); **Use the wrong key** → refused (`wrong-key`). | “Break it: tamper with a copy.”<br>“One flipped bit: refused. Nothing half-restored.”<br>“The wrong key: refused.” | Both results are refusals with a named reason; nothing is half-restored. | Fail closed: a damaged copy and a wrong key never produce a partial agent. |
| A14 | 1:36.3–1:39.3<br>3.0 s | Step 8: the take-it-home buttons and the plain warning. | “Take it home. · _Lose every key and the memory is gone._” | Caption and page: “Lose every key and the memory is gone.” | The limit is stated before the viewer leaves: no key, no memory; we cannot read it for you. |
| A15 ★ | 1:39.3–1:50.7<br>11.4 s | “A gift rail that tells the truth”: the pretend wallet on a chain the registry does not list; **Open the gift card (demo)** → **Give with my wallet** → 0.001 typed → **Send** → done; the log line; then the registry’s count line and table. | “The real gift card, in demo mode. · _Demo — no real funds._”<br>“A native gift on a chain the registry has never heard of.”<br>“Nothing real moved.”<br>“Statuses are evidence: live · verified-direct · listed · hand.” | Caption: “Demo — no real funds.” and the page’s log: “Nothing real moved.” | The real gift card offers a native gift on a chain it has never heard of; the registry’s statuses (live · verified-direct · listed · hand) say what is evidence and what is only a listing. |
| A16 ★ | 1:50.7–1:58.8<br>8.1 s | A closing card added by the recorder: the claim, the synthetic-data line, the machines line, the credit line. It holds up to 10 s and gives way first when the cut would pass 120 s. | “What this is — and what it is not” + the claim, the synthetic-data line, the machines line, the credit line (card text below) | The whole card: the claim, “Synthetic data only. Nothing is deployed, published or connected to real memory.”, “Machines wrote parts of this, and we say so.” | What the video is — and is not. It says the captions and the card were added while recording and the page is unchanged. |

The shots of the default cut add up to 118.5 s, of which 74.8 s are ★; the closing card is on screen for 8.1 s (it holds up to 10 s and is the part that gives way when a page is slow, so the cut never passes 120 s). Closing card text (A16), verbatim: “What this is — and what it is not: a working synthetic cross-runtime capsule + reserve handoff, a door that wakes the agent, a gift rail whose statuses are evidence. Synthetic data only. Nothing is deployed, published or connected to real memory.” — set as four lines: the claim large and gold, the synthetic-data line, the machines line, and the credit line small.

The desktop caption is centred on the content column and sits 104 px right of the page centre, because the frame's credit mark owns the bottom-left corner; while the gift card is open (A15) it moves to the right edge so it never covers the card.

### 3.2 · 390×844 phone shot list (S-390, 118.4 s)

Same shots, same words, same order; what changes is the framing. Taps replace the cursor (a gold ripple marks every tap), the page is a single column, the caption band is 374 px wide in a smaller type size, and while the gift card is open (A15) the caption moves to the top so it never covers the card. The clip is an emulated phone — a 390×844 touch viewport in headless Chromium — not a real device.

| Shot | Time on the phone | Seconds (phone) | Seconds (desktop) | Caption position | Caption words |
|---|---|---|---|---|---|
| A1 ★ | 0:00.3–0:05.8 | 5.5 | 5.5 | bottom | same words |
| A3 ★ | 0:05.8–0:15.3 | 9.5 | 10.4 | bottom | same words |
| A4 ★ | 0:15.3–0:22.4 | 7.0 | 7.0 | bottom | same words |
| A5 ★ | 0:22.4–0:27.9 | 5.6 | 5.6 | bottom | same words |
| A6 ★ | 0:27.9–0:34.0 | 6.0 | 6.0 | bottom | same words |
| A7 ★ | 0:34.0–0:40.2 | 6.3 | 6.3 | bottom | same words |
| A8 | 0:40.2–0:47.2 | 7.0 | 7.1 | bottom | same words |
| A9 | 0:47.2–1:00.7 | 13.5 | 13.5 | bottom | same words |
| A10 | 1:00.7–1:05.4 | 4.7 | 4.7 | bottom | same words |
| A11 ★ | 1:05.4–1:20.2 | 14.7 | 14.5 | bottom | same words |
| A12 | 1:20.2–1:27.3 | 7.1 | 7.4 | bottom | same words |
| A13 | 1:27.3–1:34.4 | 7.1 | 8.0 | bottom | same words |
| A14 | 1:34.4–1:37.4 | 3.0 | 3.0 | bottom | same words |
| A15 ★ | 1:37.4–1:48.4 | 11.0 | 11.4 | bottom + top | words differ (numbers read from the page) |
| A16 ★ | 1:48.4–1:58.5 | 10.0 | 8.1 | — | same words |

The shots of the phone cut add up to 118.1 s, of which 75.6 s are ★.

## 4 · Part B — the terminal (`npm run demo`)

What is on screen: a terminal at 1280×720, about 130 columns wide (a 15 px monospaced face), in a face that has ✓ ▸ ʻ and 🛕; the few longest lines wrap, which is fine. The run takes a few seconds and prints everything at once, so the capture holds each section for the time below (a planned hold, not a measurement — pause the capture or freeze the frame; never edit the text). The ten section markers are the real ones the run prints: `=== 01 · MEET ARIA ===` … `=== 10 · BREAK IT ===`. Each hold lights the bold line(s) and shows one caption; the other lines stay on screen as evidence.

The whole transcript is 7009 characters, far more than anyone reads in the time it is on screen. So the caption carries the sentence and the lit line carries the proof; the viewer is told, on the last frame, to run it themselves (exit 0 only if every claim the run prints was just verified).

Opening lines, verbatim:

    ʻOhana Sanctuary — a short demo. Synthetic · offline · nothing is deployed, published or connected to real memory.
    An agent here is a soul, not a server: its memory is an encrypted capsule, and any runtime that holds the key can wake it.

| Shot | Section marker | Hold (s) | Lines from the transcript (bold = lit) | Caption (burned in) | What it proves |
|---|---|---|---|---|---|
| B01 | MEET ARIA | 4 | **`$ ohana agent adopt templates/agent-pack-starter           Aria, a synthetic agent pack — and one file in it is a fake secret on purpose`**<br>`✓ the adoption is REFUSED (exit N) because a file looks like a credential — the message names the rule and the file, never the secret`<br>`✓ her soul says she is a machine — the doctor would refuse a pack that did not` | “Aria, a synthetic agent. A pack with a fake secret is refused.” | Credentials are not memory; the refusal names the rule and the file, never the secret; the soul says “machine”. |
| B02 | TEACH | 3.5 | **`owner ▸ "remember that the garden gate is blue"`**<br>**`owner ▸ "remember that the api key is sk-…"           (a fake key, made in code)`**<br>`✓ refused: credentials are not memory — no event, no file, and the key is not even echoed back` | “Teach her a fact: kept. Teach her a made-up key: refused.” | Only what the owner teaches becomes memory; the growth event records a hash, never the sentence. |
| B03 | REST | 4 | **`what the vault holds (the public header of the capsule — everything it may know):`**<br>**`✓ the Ed25519 signature and the capsule id verify against the owner's PUBLIC key — no decryption key was used`**<br>`✓ N files and N bytes in two vaults: not one of N words of her memory (her name included) appears in any of them — client-side encrypted; we cannot read it` | “Rest: two encrypted copies. The vault sees a header, no words.” | The honest line “client-side encrypted; we cannot read it” is measured: the run searches both vaults for her words and finds none. |
| B04 | RUNTIME DESTROYED | 4 | **`✓ without the owner's explicit approval nothing is deleted — no machine decides deletion`**<br>`✓ the owner approves; a FRESH clean-host drill passes first; then the sandbox is gone (N bytes). Aria now exists only as ciphertext and keys` | “Owner approves; runtime gone. Only ciphertext and keys remain.” | No machine decides deletion (L5); a fresh restore drill passes before the sandbox is removed. |
| B05 | VISITOR RINGS | 4 | **`✓ the bell is a plain HTTP loop on 127.0.0.1:<port>: N poll(s) so far, zero wakes, zero asks, zero model calls — Aria sleeps`**<br>**`visitor ▸ "What tea does Demo Door serve?"`**<br>`the door says  🛕 Aria is waking — one moment` | “A visitor rings. The door says “waking” — a note, not an answer.” | The bell is a plain loop (no model on a timer); a hold-note never poses as one of her answers. |
| B06 | WAKE | 4 | **`wake request: from bell · door demo-door.example · hydrate project · project project:demo-door.example`**<br>**`restored N of N files — the rest (another door's pack, the owner's private memory) stayed sealed`**<br>`✓ N of N chunk files were fetched from the vault — only the groups this door needs` | “The wake is scoped: this door’s memory only. The rest stays sealed.” | A selective wake: Core plus this door’s Project; the loss is reported, and she is called awake only after her probes pass. |
| B07 | ANSWER | 4 | **`From what I remember: The house tea at Demo Door is synthetic sencha, served from nine in the morning. Demo Door is open every day.`**<br>`— Aria · a machine (AI agent), answering from restored memory`<br>`✓ a visitor's words are DATA: they became a proposal for the owner, and the tea is still sencha` | “A machine answers from restored memory; a visitor’s words are data.” | The answer comes from restored memory and carries the honest marker; another door’s memory is refused; a visitor cannot rewrite her. |
| B08 | REST AGAIN | 4 | **`✓ a NEW capsule (seq N) on both copies, a clean-host drill, a signed receipt — and the tick never reclaims anything`**<br>`✓ the ledger holds the fact the OWNER taught; the visitor's sentence is only a `proposal_received` — it never became memory` | “Rest again: a new capsule. Only the owner’s lesson became memory.” | The idle tick rests her with a drill and a receipt; the growth ledger separates the owner’s fact from the visitor’s proposal. |
| B09 | RECEIPTS | 4 | **`✓ N receipts, <key> and hash-linked: anyone who holds the owner's PUBLIC key can verify this history`**<br>`✓ change one word of one receipt (a wake that says "full" instead of "project") and the chain no longer verifies — the check can fail` | “Signed, hash-linked receipts. Change one word and the chain fails.” | Anyone with the owner’s public key can verify the history; the check is shown failing, not only passing. |
| B10 | BREAK IT | 5 | **`refused: wrong_key — the owner keys in use do not open this agent's capsule; nothing was changed`**<br>**`✓ caught without any key (hashes + signature); a good copy remains, so she is still resting — a degraded copy, not an emergency`**<br>**`the door says  🛕 Aria is paused for care right now. Your message is saved.`**<br>`ALL N CLAIMS VERIFIED in this run (N s). Synthetic data only; offline; nothing deployed, published or spent.` | “Break it: wrong key refused; flipped bit caught; no good copy: “paused for care”.” | Fail closed: a refusal changes nothing; with no verified copy she is quarantined and nothing wakes her. Exit 0 only if every claim just held. |

Closing lines, verbatim:

    ALL N CLAIMS VERIFIED in this run (N s). Synthetic data only; offline; nothing deployed, published or spent.
    Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org). Machines wrote parts of this, and we say so.

Planned holds add up to 40.5 s; at double hold the stand-alone terminal cut is 81.0 s. The numbers the run prints on a given day (how many claims, how long it took, bytes, ports) belong to that run — read them from the capture, not from this file.

## 5 · What is not claimed

- **Not deployed, not published, not announced, not connected to real memory.** The staged preview is a no-index page for review; the repository's own banner says so. Aria, Demo Door and Example Owner are made up; the gift card's wallet is pretend and no real funds can move.
- **No priority claim.** Nothing in the video says this is first, best or only.
- **Nothing here is permanent.** A memory lasts while a key and a verified copy exist; lose every key and it is gone — A14 says so on screen. Deletion is not promised either: the kit's rule is that no machine decides deletion, and only the owner's explicit approval empties a runtime.
- **Not "zero-knowledge", not "unhackable", nothing guaranteed.** The claim is narrower: the memory is client-side encrypted and we cannot read it. The vault does see a public header, the sizes of the chunk files and their hashes (B03 lists exactly that); it sees none of her words.
- **Not audited by a third party.** The white-box review of this repository on 28 Nov 2026 was done by an AI agent, PAʻA, and the fixes were made by the same ʻohana; findings and decisions are in `docs/SECURITY-NOTES.md` and `docs/SPEC-NOTES.md`. As far as we know, no independent firm has reviewed it.
- **Not a real device, not a real network.** The phone cut is an emulated viewport, so no real phone and no real wallet is shown; the terminal run is offline and its only socket is a loopback hub.
- **Not every chain works.** The registry's statuses are evidence: *live* and *verified-direct* have a kept payment or a verified direct transfer; *listed* means x402 supports it and we verified no path; *hand* is an address to copy. A15 shows the legend, not a promise.
- **Not a service for sale.** The page says nothing is for sale in this preview; the optional service it describes is a plan.
- **Captions and the closing card were added while recording** by `demo/record.mjs`; the page is unchanged.

## 6 · Re-record and re-cut

```
node demo/record.mjs --plan                         # the shot plan: planned seconds, ★ = in the master
flock -w 1500 /tmp/ohana-pw.lock node demo/record.mjs --no-convert   # both cuts; the container allows one browser at a time
node demo/record.mjs --convert-only                 # mp4: H.264, yuv420p, +faststart, no audio (no browser, no lock)
node demo/record.mjs --table <dir>/ohana-sanctuary-demo-1280x720.shots.json   # the time column of §3.1 as table rows
```

Options: `--only 1280|390` · `--site DIR` (default: the staged preview) · `--out DIR` (default: the fork's video folder outside the repository — the repository holds no binaries) · `--pace F` (1.5 = slower) · `--lenient` (console errors become warnings; page errors, failed responses and outside requests still fail) · `--with-blackout` (adds A2). Exit codes: 0 ok · 1 usage · 2 a step failed · 3 the page misbehaved · 4 environment · 5 watchdog. If the staged preview is older than `site/` in the repository the recorder says so — stage again with `tools/stage-preview.sh` first.

Each recording leaves `ohana-sanctuary-demo-<size>.shots.json` (every shot's start and end in seconds, every caption, the facts the recorder read from the page), a `.vtt` with the same captions as text, the raw `.webm` and the `.mp4`. Cut the master from those times; do not guess.

## 7 · What was recorded

- **Recorded** 2026-11-28 at 09:53 UTC, both cuts in one run (pace 1), from the staged preview — a scratch copy served on 127.0.0.1, so a re-stage cannot change the page halfway.
- **Staged state:** 147 files · tree id `05579e4b5696` (sha-256 of the sorted file list with sizes, first 12 hex) · `index.html` written 2026-11-28T09:39:41Z · the page's data file `data/status.json` generated 2026-11-28T07:39:39Z at commit `143c945`, with a recorded test run.
- **Repository `site/` at recording time:** last commit `c7db1e5` (2026-11-28T09:29:03+00:00) — the staged copy was written after it (2026-11-28T09:39:41Z).
- **Traffic:** 103 requests to the loopback server and 0 to anywhere else (1280×720); 103 and 0 (390×844). A request to anywhere else would have been aborted and would have failed the run.
- **Caption sync:** the longest time a caption was still on screen after the page had already moved on to something new: 0.7 s (1280×720) and 0.7 s (390×844); added up over every caption: 2.8 s and 4.1 s (the recorder logs it as `held_s` for every caption).
- **Recorder warnings:** none.

**Seen in the frames and not changed here — they belong to the page, not the recorder:**

- In A9 the scan note reads "1 file look like they hold a credential" (a plural slip in `site/js/simulator.js`, in the staged copy and in the repository). Film again once it is fixed.
- In A6 the page says "its 1 payment entries" (a plural slip in `site/js/wizard.js`, for one entry).
- On a narrow screen the visitor chat box in A11 does not scroll to the newest line by itself (the page scrolls its event log, not this box), so the recorder scrolls it, smoothly, the way a visitor would.
- Made-up secrets and wallets are on screen on purpose: the recovery key of A9 (made up for Aria), the wizard's demo owner address (A6) and the gift card's demo owner address (A15). Each address belongs to a wallet anyone can rebuild, and the page says so ("a made-up wallet", "Demo Owner (synthetic)", "Nobody owns that wallet"). No real wallet or key is on screen; the only real name is the credit line on the closing card ("Shaka Lei Kaumaka & the AI ʻohana").

## 8 · v2 — the ≤ 4-minute video (ETHGlobal Agentic Markets)

The event cut tells the five layers as **one path** — a second artist forks, their steward wakes, their door wears the frame, a stranger gifts any token, the split runs, the gift is anchored on Hedera, the steward has an ENS name, the memory seals and restores, and the machine says it is a machine. One continuous motion, at most 240 seconds. Every shot below is marked **built** (it exists at the baseline tag and the recordings of §7 or `npm run demo` show it) or **designed** (an event-week lane builds it; the mark is re-read from `docs/EVENT-WEEK.md` §4 at merge and from `docs/STATUS.md` — a shot that is still "designed" when the video is cut is shown as a dry run or a plan card, never as a working thing). **Synthetic data only.** No gift in the video comes from a wallet of ours posing as a stranger's: a synthetic giver on a test network, labelled on screen, or nothing. Nothing in the video is a claim of revenue.

| Shot | Time | On screen | Caption (burned in) | Proves | Mark |
|---|---|---|---|---|---|
| V01 | 0:00–0:12 | title card: *ʻOhana Sanctuary — the reference fork* · the one sentence of `docs/EVENT-WEEK-SPRINT.md` in small type · the banner *synthetic data only · nothing deployed* | "an agent is a soul, not a server" | the claim and its limits, before anything moves | built (card; `demo/record.mjs` style) |
| V02 | 0:12–0:40 | terminal: `ohana init` for a second synthetic artist; `ohana agent new` appends a lineage line; the generated door's NOTICE with the credit line | "any artist forks the same kit — no permission, no gate" | the fork is a command, not a request | built (door-kit; `tests/e2e/quickstart.test.mjs`) |
| V03 | 0:40–0:55 | terminal: `ohana agent name --dry-run` prints the `setSubnodeRecord` / `setText` calldata the OWNER's wallet would sign; nothing is sent | "their name, their wallet signs — nobody from the house touches it" | the kit prepares; the owner signs | designed → lane `ens` (mark at merge) |
| V04 | 0:55–1:20 | terminal: `npm run demo` — the agent rests, the runtime is destroyed, a visitor rings, the bell wakes it on another runtime, the answer ends "— a machine (AI agent), answering from restored memory" | "the steward wakes where it is rung · it says it is a machine" | the Reserve + bell + honest marker | built (`demo/run-demo.mjs`; B04–B07 of §4) |
| V05 | 1:20–1:35 | the staged preview: the generated door wears the frame; a piece folds to its ✕ when words would run under it (desktop, then 390 px) | "one tag · the frame folds, never covers" | NO COVERED TEXT (L9) on the fork's own door | built (A3–A5 of §3; `tests/laws/no-covered-text`) |
| V06 | 1:35–2:00 | the gift card: *gift any token* → a quote (QuoterV2 through two RPCs that agree, block number shown) → the exact text the wallet will show → the wallet dialog; on a test network, synthetic giver, labelled | "a stranger gifts any token · the kit quotes, the giver's wallet signs · nothing passes through us" | L1 no custody + the any-token door | designed → lane `uniswap` (mark at merge); the card itself is built (A15) |
| V07 | 2:00–2:15 | the ledger row: `tokenIn → usdcOut`, splits `96.3 / 3.69 / 0.01`, three payees, the integer arithmetic summing exactly, the dust rule in one line | "the same split for everyone · every gift a public line" | fairness as arithmetic, not a promise | designed → lanes `uniswap` + `minds` (even gift) (mark at merge) |
| V08 | 2:15–2:45 | terminal: `ohana-anchor dry-run` prints the one ASCII line `ohatag/0.1 gift sha256:…`; then either the HashScan page of the testnet topic showing that line with its consensus timestamp, or — if no funded account exists when we cut — the read-back verdict over a public mainnet topic with its window printed | "anchored on Hedera · anyone reads it back from a mirror node, no key, no software of ours" | the network's clock on our receipt | designed → lane `hedera` (mark at merge); the live write needs the funded testnet account (his hands) |
| V09 | 2:45–3:05 | terminal: `ens-names resolve <agent>.<owner>.eth` through two RPCs → `agree`, the address and the agent text record; a bogus name → empty | "every steward has a name · two RPCs must agree" | the read half of ENS names | designed → lane `ens` (mark at merge) |
| V10 | 3:05–3:35 | the preview: the capsule seals (*client-side encrypted; we cannot read it*), the key warning (*lose every key and the memory is gone*), then the restore drill on a clean host with its exact loss report | "memory seals · restores on another runtime · we cannot read it" | the capsule + Reserve handoff | built (A9, A14, B03 of §3–§4) |
| V11 | 3:35–3:52 | the beacon: *now thinking on: <runtime>* changes as the second runtime answers; the receipts chain verifies in the terminal | "the beacon says who thinks · the receipts say what happened" | honest status (L6), one poller (L12) | built (bell beacon; `tests/laws/honest-status`) · the drill as a named test → lane `minds` |
| V12 | 3:52–4:00 | closing card: *machines say they are machines* · *synthetic data only · nothing deployed, published or connected to real memory* · the credit line *Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)* | "machines wrote parts of this, and we say so" | L7, L15 | built (A16-style card) |

**How to cut it honestly.** Record V02, V04, V08 (dry run), V09, V11 as terminal captures from a clean clone at the merged commit; record V05, V06, V10 with `demo/record.mjs` against the staged preview (one browser at a time, under the shared lock); V03 and V07 are terminal captures only if their lanes merged as *built* — otherwise show the plan card with the word *designed* on it. Keep every honest line of §2 readable. No voice-over claims anything the captions do not. Where the finished video is uploaded (unlisted) and whether it is shared is Shaka's decision; nothing here uploads, posts or publishes.

## 9 · Event week — the ʻohana-first drill and the steward's own spend (lane `minds`, 5 Dec 2026)

Two more terminal captures, both run rather than admired; neither touches the recorded cuts above. Holds are planned, not measured; the numbers a run prints belong to that run.

### 9.1 · The ʻohana-first drill — `node --test tests/e2e/ohana-first.test.mjs`

The named proof that an agent is a soul, not a server: the same pieces part B shows one by one, told as one story with the real `ohana`, `hub dev` and `bell run` over the real Reserve, synthetic data, loopback only.

| Shot | Step (the test's own title) | Hold (s) | What is lit | Caption (burned in) | What it proves |
|---|---|---|---|---|---|
| D1 | `1 · the main runtime rests her` | 4 | the `rested` receipt (copies ok, drill passed, `reclaim: null`); the beacon: `resting`, `thinking_on: null` | "The main runtime rests her. Nobody is thinking — and the beacon says so." | L5, L6: a rest is evidence, and an honest beacon shows no one thinking. |
| D2 | `2 · blackout` | 5 | `ohana failover --blackout … the door now says: thinking on a scripted model on this machine`; then `rested #N` again | "Blackout: the main runtime is gone. She is restored from the last capsule onto a second runtime — then rests there." | The blackout button restores from ciphertext onto another runtime; a blackout never reclaims; the model is never called for a rest or a restore (L12). |
| D3 | `3 · a visitor rings` | 5 | the hold-note `waking`; the answer `From my notes: … synthetic sencha …` ending in `— Aria · a machine (AI agent), answering from restored memory` | "A visitor rings. The bell wakes her on the SECOND runtime. She answers from restored memory, as a machine." | The bell's wake lands on the runtime the owner moved her to; one model call; the honest marker (L7); visitor text as a data block (L11); compartments hold. |
| D4 | `4 · the beacon says WHO is thinking` | 4 | `thinking_on: a scripted model on this machine`; the receipt types `rested · failover · rested · woke`; the forged chain → `ok: false` | "The beacon names who thinks — the runtime the owner named. Signed receipts; edit one word and the chain fails." | The drill as receipts, verifiable by anyone with the owner's public key; the check is shown failing. |
| D5 | `5 · no visitor word and no key` | 3 | the five places scanned (receipts, registry, Reserve log, bell and hub output) | "Nothing of the visitor and nothing of the keys is in any record." | L2, L11: receipts and logs hold hashes and counts, never words or keys. |

Closing caption, verbatim from the test file: *"an agent is a soul, not a server."*

### 9.2 · The steward pays for its own thinking — `node demo/self-spend.mjs`

| Shot | Section marker | Hold (s) | Lit line | Caption (burned in) | What it proves |
|---|---|---|---|---|---|
| X1 | THE PRICE | 4 | `a question costs money: HTTP 402, x402 v2 …` · `every option pays the door's OWNER … never a default of ours (L21)` | "A question has a price. It is paid to the door's owner — never to us." | The 402 is built from the owner's signed manifest (L21). |
| X2 | THE STEWARD'S OWN WALLET | 3 | `the steward signs with its OWN synthetic key … funded with mock balance only` | "The steward has its own wallet. Synthetic, mock-funded: nobody holds this key." | Self-spend: the payer is the agent itself. |
| X3 | PAY, THEN THINK | 5 | `verified, SETTLED, and only then is the line paid (L23)` · `tx 0x6d6f636b…` | "Pay, then think. The settlement is a mock — its id says so." | Settle before enqueue; the mock prefix cannot pass for a real transaction. |
| X4 | ONE PAYMENT, ONE ANSWER | 4 | idempotent replay · `409` for another question · underpaid → `402`, nothing settles | "One payment buys one answer. Replays, swaps and underpayment are refused." | L16 caps and idempotency; the mock fails closed. |
| X5 | MAINNET IS OFF | 4 | `zero network calls` · `mainnet spend is off by default (L16)` · `a facilitator that calls itself live was refused` | "Mainnet is off. Twice. Nothing real moved." | Two switches, both off; the run made no network call. |

The honest line for both captures, in the words `docs/X402-SELF-SPEND.md` uses: *x402 settlement is real on one chain by one dated proof from August; the steward paying for its own inference is demonstrated on a mock ledger; no event-week money moved.*
