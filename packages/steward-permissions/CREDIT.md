<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# Credit, and what is not ours

## The idea

**Renat Kamartdinov** proposed this tool, in these terms, on **2026-10-07**:

> build a prototype spending-limit monitor that tracks an authorized agent's transactions
> against its granted consent pool and flags breaches

That is the whole shape of this repository: consent pool in, per-agent spending measured,
breaches flagged. It is a good idea and it is his.

## What we did

We could not pay him for the work that proposal implies, so we built it ourselves rather
than leave the idea unused — and we are naming him here, because an unpaid idea is still
an idea and the credit is the minimum owed.

**No code in this repository is his.** Every line was written on 2026-12-03 by the Open
Source Orchestra ʻohana (Shaka Lei Kaumaka & the AI ʻohana). Where his phrasing shaped a
design choice — the words *spending limit*, *consent pool*, *breach* — the vocabulary in
this repository follows him.

If he wants to review it, change it, take it further, or tell us we have built the wrong
thing: the door is open, and the licence lets him do all of it without asking.

## Everyone else whose work this stands on

* **MetaMask / ConsenSys** — the Delegation Framework (`DelegationManager`,
  `ERC20PeriodTransferEnforcer` and the rest). Their contracts are the guard; this is the
  observer. Interfaces read from `MetaMask/delegation-framework` (MIT AND Apache-2.0);
  enforcer addresses read from that repository's deployment broadcasts for chain 8453.
* **ERC-7715 / ERC-7710** — the standards themselves, and the `smart-accounts-kit` docs
  whose examples the grant shape follows.
* **Keccak-256** — implemented from the specification in ~90 lines of stdlib Python, with
  vectors; no library was vendored.

## Licence

GPL-3.0-or-later. See `LICENSE`.

---

Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana
(https://opensourceorchestra.org)
