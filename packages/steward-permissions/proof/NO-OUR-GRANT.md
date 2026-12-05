<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# The honest paragraph: nothing of ours has ever been granted

No human has ever granted an execution permission to us. There is no live ERC-7715 grant
in this repository's history, no session key, no account, no signature — so what the drill
proves is narrower than it first looks: it proves that the monitor can read a *real*
delegation off Base, measure the money that a *real* redeemer moved under it, agree with
the enforcer contract's own accounting, and produce a receipt whose hash still checks out
afterwards. What it cannot prove is the part that matters most to a human being asked to
sign: that `grants.json` as produced by a wallet's `getGrantedExecutionPermissions()` is
parsed the same way as our hand-built stand-in, that a permission granted *for us* is
watched from the opening block rather than discovered late, that a real revocation shows up
as a clean stop rather than a gap, and that an agent we actually run behaves the way the
first thousand lines of its logs suggest. Those four things need one person with MetaMask
on Base to grant one small permission — a daily allowance to a session account with a
cap — and one day of honest watching. Until that exists, every claim in this repository
should be read as *verified against strangers' public delegations*, never as *proven in
production*.

*(Written 2026-12-03. If you are reading this later and a real grant exists, this file is
the thing to update first — and to keep the old text of, because the gap between the two
is the most useful documentation this project will ever produce.)*

---

*Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org) · code GPL-3.0-or-later · machines say they are machines.*
