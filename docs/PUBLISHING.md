<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# Publishing this kit — a manual step, on purpose

*Law L19: no deploy, no public repository, no post and no spend without a specific bless. Nothing in this repository publishes anything: `tools/export-public.mjs` builds and checks a copy, and then it stops. The commands below are text for a person to read and run — by hand, after the blessing — and no script here runs them.*

## What is blessed, and by whom

Publishing is Shaka Lei Kaumaka's decision, item by item. Each of these needs his own yes (a yes to one is not a yes to the others):

1. **Publishing at all**, and the day.
2. **The name and the home** of the repository (the kit's own `REUSE.toml` names `https://github.com/Open-Source-Orchestra/ohana-sanctuary` as the intended download location; nothing exists there yet).
3. **Whether the history is published.** Before the event we recommended a squashed first commit (§2). **For the ETHGlobal Agentic Markets submission the Continuity track requires the event-week history:** one squashed commit for everything up to `pre-event-baseline` (tagged so), then every commit after the tag kept verbatim, each checked with the same scan (§2b). The private working history BEFORE the tag still does not become the public record.
4. **The copyright-holder wording** that the headers carry, and who may merge once outside contributions open (`CONTRIBUTING.md` says they are not accepted yet).

## 1 · Make the clean export

```bash
# from the repository root; DIR must be outside the repository and empty or new
node tools/export-public.mjs --out /path/to/ohana-sanctuary-public --require-clean
```

What it does — and refuses:

* It reads the git **index** (`git ls-files`), never the working tree, so what is exported is what is committed. `--require-clean` refuses a tree whose tracked files differ from `HEAD` (exit 2).
* It leaves out `docs/tasks/` (the builders' briefs), `docs/INTEGRATION-ISSUES.md` (the integration working table) and every path in `tools/public-denylist.txt`.
* It replaces the staged preview's private dashboard address (`tools/preview-origin.txt`) by a placeholder host in every file that carries it, so the exported `site/` holds no capability URL. Rebuild it for your own address with `node tools/build-site.mjs --origin https://your-domain`.
* It then **scans every text file** and fails with exit 3, listing `file:line  rule  why` and **never the matched text**, on: a private path (shared volume, agent workspace, platform, private vault), a private bot or token-file name, a real e-mail address other than the two public inboxes (`aloha@myagentohana.com`, `contribute@opensourceorchestra.org`), a hosted dashboard address or the tree's route key, a reviewer's repro path, a word of the family shield (hashes only), a token- or key-shaped string, a Markdown link to a file that was left out, and a symbolic link.
* A finding can be excused only by an entry in `tools/public-scan-allow.json` (an exact path or folder, one rule, one sentence of why); the tool reports an entry that excused nothing, so the list only shrinks.
* It writes `PUBLIC-EXPORT-MANIFEST.json` into the export (the file count and the sha-256 of the file list) and prints the same summary.
* A few documents and code comments still *name* a left-out file (the integration table, a brief) where they say where a finding was recorded. Those are words, not links, and stay as they are; a Markdown link to a left-out file is a finding.

Read the export before anything else: the tree, the manifest, `README.md`, `NOTICE`, `CONTRIBUTING.md`. Run `node tests/run-all.mjs --no-browser` and `node tools/reuse-check.mjs` inside it if you like (the official `reuse lint` too: `tools/reuse-lint.sh`).

## 2 · A squashed initial commit (recommended)

```bash
cd /path/to/ohana-sanctuary-public
git init -b main
git add -A
git -c user.name="<the name Shaka chooses>" -c user.email="<the address Shaka chooses>" commit -m "ʻOhana Sanctuary Kit v0.1.0-alpha"
```

The commit carries one author that he picks — not an agent's commit identity, and no private history. (If he does want the history published, that is a different job: a rewritten history that leaves out the same files, checked with the same scan on every commit. It is not scripted here.)

## 2b · The event-week history, kept (required for the Continuity track) — steps, not yet scripted

1. Export the tree **at the tag**: `git worktree add /tmp/base pre-event-baseline`, run `node tools/export-public.mjs --out <public> --require-clean` from that worktree, commit it in the public folder as the one squashed commit, and `git tag pre-event-baseline` there.
2. For each commit after the tag, oldest first (`git rev-list --reverse pre-event-baseline..main`): check it out in the worktree, export into the same public folder (replacing), then `git add -A` and commit with the **original message** and the **original author date** (`GIT_AUTHOR_DATE="$(git show -s --format=%aI <sha>)"`), author = the one Shaka chooses. The scan runs at every step; exit 3 stops the job.
3. Nothing is date-shifted: author dates are the originals, committer dates are the day of publication, and `docs/EVENT-WEEK.md` names the tag. A commit that changes only left-out files produces no public commit — that is honest, and the ranges table in `EVENT-WEEK.md` says how many commits the private history holds.

## 3 · The repository and the push — his hands

```bash
# only after the blessing; needs his own GitHub login on his own machine
gh repo create Open-Source-Orchestra/ohana-sanctuary --public --source . --push
```

After it exists: run `reuse lint` once on the clone, set the repository description to say that this is an alpha, and keep to `CONTRIBUTING.md` (pull requests are closed with thanks until it says otherwise).

## What this file does not do

It does not announce, post or email anything, and it does not decide the licence (code GPL-3.0-or-later, words CC BY-SA 4.0, the frames and the radio template AGPL-3.0-or-later — see `NOTICE`). Machines wrote parts of this, and we say so.

Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
