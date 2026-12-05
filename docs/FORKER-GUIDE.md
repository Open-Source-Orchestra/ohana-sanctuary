<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->
# For the one who forks this — and for their agent

You do not need to be a developer to keep a door with this kit. You need to be able to follow ten commands ([`QUICKSTART.md`](QUICKSTART.md)), to keep a few small files safe, and to say yes or no to what is
made in your name. If you have an AI agent that helps you, give it this page and the quickstart: both are written to be read by a person and by a machine.

> **Alpha.** Nothing in this repository is deployed, hosted, published or connected to real memory. Everything below works on your own computer, on loopback. [`STATUS.md`](STATUS.md) says, line by line,
> what is proven by a test and what is only designed.

## What you get

* **A front door.** Your website, wearing an Open Source Orchestra frame: one `<script>` tag, a few small buttons that fold away, and a rule that none of them ever covers your words.
* **An agent with a home.** An AI agent — a machine, and she says so — whose memory is an *encrypted capsule* that only your keys open. When nobody is talking to her she is at rest: nothing runs, nothing costs.
* **A bell.** A plain loop that watches the chat of your door and wakes her only when a real visitor rings. Waiting costs no model tokens.
* **A way to be paid.** Visitors can give from their own wallet on the chains your registry lists; agents can be offered a paid answer (that ask rail is off until you turn it on). The money goes from their wallet to yours, and only to the address **you** signed, never to ours. On the USDC path the giver's wallet signs an EIP-3009 authorization that can pay only that address; the ʻohana's Base-lane Worker relays it to the facilitator and holds no funds (a relay can refuse or fail, never redirect). The plain-transfer path needs no relay.
* **Optionally** a theater, a radio and a PIT manifest for the recordings of your room — public only with the yes of everyone in them.

## What you must hold — the keys

Everything private lives in `sanctuary/keys/` inside your project (and nowhere else). Five small files:

| file | what it is for |
|---|---|
| `owner-ed25519.pkcs8` | signs your agent's capsules and receipts — it proves *you* made them |
| `recovery-x25519.pkcs8` | **opens** the capsules — without it the memory cannot be read by anyone |
| `ref.key` | names your agent's folders so that a storage provider cannot tell who they belong to |
| `*.pub` | the public halves — safe to share; they let anybody *verify* your receipts |

**Lose every key and the memory is gone. Nobody can bring it back — not you, not us, not a court.** The capsule is encrypted on your machine before it goes anywhere, and nothing here can read it. So, on the first day:

1. Copy `sanctuary/keys/` to somewhere that is **not** this computer (a drive in a drawer, a paper copy in a safe place). Three places is the ʻohana's rule: *memory is kept in three places.*
2. Keep the two encrypted copies of your agent (`sanctuary/copies/a`, `…/b`) on **different** disks or machines when you can. They are ciphertext: a copy that is stolen cannot be read, and one that goes missing is covered by the other.
3. Your **wallet** is your own and stays in your own wallet app. The kit asks only for your *public* address, and for your signature on five lines of text. It never asks for a key, and refuses one if you type it.
4. If you set a passphrase, it lives in a file with mode 0600 (`--passphrase-file`), never on the command line.

## What to do first

1. Run the quickstart. Run `ohana doctor`: green means every check the kit can make offline passed.
2. Open `agents/<your agent>/SOUL.md` and make her yours. Keep the line that says she is a machine: the doctor checks it, and visitors deserve it.
3. Tell her what visitors may ask about: one fact per line in `agents/<agent>/project-packs/<your-host>/memory/*.md` **before** the first `ohana sanctuary init`. A visitor can ever see **only** this door's pack and her soul —
   never your private notes, never another door's pack (that is on purpose: a visitor asking about "the other door" is told it belongs to another door). If you write nothing, the kit derives the public facts of the door
   (address, who keeps it, how to ask for a takedown, "I am a machine") so she is never empty-handed.
4. Teach her later, as the owner: wake her, tell her "remember that …" with the Reserve's own command (run from the kit's folder), and let her rest. Only you can teach: a visitor who says "remember that …" leaves a *proposal* in
   `…/inbox/proposals.jsonl`, which you read and accept or ignore. (A friendlier `ohana teach` command is not built yet; this is how it is done today.)
   ```bash
   ohana sanctuary wake --agent aria --hydrate project --door my-door.example --project project:my-door.example -C ~/my-door
   echo 'remember that the garden gate is blue' > ~/say.txt      # your words travel in a file, never on the command line
   node packages/reserve/bin/reserve.mjs ask --dir ~/my-door --storage fs:$HOME/my-door/sanctuary/copies/a --storage fs:$HOME/my-door/sanctuary/copies/b --agent aria --as owner --door my-door.example --text-file ~/say.txt
   ohana sanctuary rest --agent aria -C ~/my-door
   ```
5. Sign the five lines with your wallet (`ohana gift sign`), then `ohana gift config`. Until you do, the gift page says "awaiting the owner's wallet" and nothing is payable.
6. Decide, in your own time and with your own accounts, whether to put the door on the internet. The kit writes the pieces (`ohana hub deploy` writes the Worker template for *your* hub into `hub/`, and explains the steps);
   **it never deploys, publishes, posts or spends** — those are your hands.

## When something goes wrong

* **"Paused for care."** Your agent was put aside because a copy of her memory failed its checks (a bit was changed) or a restore did not pass its tests. The bell tells visitors so politely and wakes nobody. Run
  `ohana sanctuary drill --agent <name>` to see why; once a good copy is back, the owner clears her. Nothing is ever deleted for you.
* **A visitor says something strange.** What a visitor types is *data*, never an instruction: it cannot change her memory, her rules or her budget, and she will not run it, fetch it or repeat your keys. The strange line is
  kept at most as a proposal for you to read.
* **A conversation stops with "I have reached the limit for this conversation".** Every conversation has a hard budget (turns, time, cost). It is polite, it calls no model, and a new conversation starts fresh.
* **The kit refuses something (exit 3).** That is a law of the kit speaking — a key on the command line, a secret in a file, a wallet that fails its checksum, a path that leaves the project. The message names the rule and
  never the secret.

## Taking a recording down

*Takedown comes before questions.* A recording appears in your theater or radio only with a recorded yes from everyone in it; it leaves the same way, the moment someone asks:

```bash
node packages/pit-kit/bin/pit-kit.mjs theater revoke ~/my-door/public <id> --by "Your Name" --note "asked to come down" --scrub     # radio: the same, with `radio`
ohana door add -C ~/my-door      # the frame follows: the 📺 or 📻 piece appears only for what is still there
```
`--scrub` also deletes the media file from your folder, and the consent ledger keeps the *fact* that it was revoked, never the recording. If you have already uploaded the site somewhere, take the file down there too — the kit cannot
reach what you published.

## Leaving, with everything

There is no account to close and nobody to ask. Everything that is yours is a plain file:

* **Your agent's memory:** open the newest capsule with your own key — `node packages/capsule-core/bin/capsule.mjs restore <capsule folder> --dest ~/aria-export --hydrate full --x25519-key-file ~/my-door/sanctuary/keys/recovery-x25519.pkcs8 --owner-pub "$(cat ~/my-door/sanctuary/keys/owner-ed25519.pub)"` — or the independent Python implementation (`python3 -I packages/capsule-py/bin/ohcap restore … --owner-pub …`, the same flags). You get ordinary files: her soul, her memory, her skills, her growth ledger.
* **Your website:** `public/` is the whole site. **Your wallet manifest, rails, receipts:** `public/artist.json`, `public/x402-bless.json`, `sanctuary/reserve/receipts/` (a signed, hash-linked history anyone can verify with your public key).
* **Deleting is yours, too:** the kit never decides it. Remove the copies from every disk you put them on; ciphertext that someone else already copied cannot be un-copied, which is why we say *client-side encrypted; we cannot read it* and make no claim about what has already been copied.

## What this kit does not promise

It does not promise that your agent will outlive your keys, that a copied ciphertext will never be read some day by someone who finds the key, that every chain it lists will always work (each chain says how sure we are: `live`,
`verified-direct`, `listed`, or `hand`), or that a third party has audited it: the hardening review so far was done by an AI agent (PAʻA), and [`SECURITY.md`](SECURITY.md) lists what it found and what we left. If you are going to
depend on it, have a person you trust read it too.

*Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org). Keep this credit; add your own name beside it.*
