# Conformance vectors for `ohana-capsule/0.1`

Text CC BY-SA 4.0 · the generator and tests are GPL-3.0-or-later. **The spec ([`../capsule-0.1.md`](../capsule-0.1.md), including §13) is the contract; these files are its executable examples.**
Every value is synthetic: no real key, passphrase, wallet or secret appears anywhere in this folder. (The key material in `capsule-v1.json` is derived from public labels — `SHA256("ohana-capsule/0.1/vectors/v1/<role>")` — so it protects nothing; the extra heuristic rule `kv-secret-field` flags two such lines, none of the 14 spec rules does.)

| File | What it is |
|---|---|
| `capsule-v1.json` | one fully-specified capsule: **inputs** (a file tree, policy, keys, recipients, clocks, a deterministic random stream) and **outputs** (header, signature, manifest plaintext, chunk names, reports), the capsule's **bytes**, restore expectations, negative and hostile cases |
| `secrets.json` | the secret-scan corpus (§9): positives assembled from fragments, benign look-alikes |
| `../../packages/capsule-core/tools/vectors.mjs` | the generator (`node packages/capsule-core/tools/vectors.mjs --write`); its test fails if the committed file drifts |
| `../../packages/capsule-core/tools/crosscheck.py` | an **independent** from-scratch Python re-derivation of every crypto step (≈ 100 checks) — read it: it is a compact executable statement of the spec |

An implementation conforms (spec §11 items 1, 3, 4, 6, 8) when it passes everything below. Cross-decrypt (item 2) uses the same files plus capsules made by the other implementation.

## 1 · `capsule-v1.json` — layout

```
spec, vectors, version, note
rng        { kind:"sha256-ctr", seed_hex, draws:[{label,n,hex}…] }   the deterministic randomness and the exact draws made (in order)
keys       { owner_seed_hex, owner_pub, ref_key_hex, agent_ref }
recipients [ {type:"passphrase",kid,passphrase} | {type:"x25519",kid,recipient_secret_hex,recipient_public} | {type:"raw",kid,key_hex} ]   (header order)
inputs     { created, seq, previous, chunk_size, on_secret, agent, policy, growth, probes, restore_now, tree:[…] }
expected   { capsule_id, header_text, capsule_sig, manifest_text, manifest_enc_sha256, manifest_enc_bytes, chunk_count, chunk_names[],
             included[], blocked[], intermediates{…} }
capsule_files { "capsule.json", "capsule.sig", "manifest.enc"(base64), chunks:{ "<name>": base64 } }     ← the exact bytes
restores   [ { hydrate, project, files:{path:sha256}, report_text } ]                                    ← core, project(example.org), full
create_checks [ {id, change, expect} ]                                                                   ← the manifest limits (code points, lineage controls, nesting depth)
trust      [ the six trust-anchor cases of spec §13.6 and the verdicts they must produce ]
stranger   { stranger_owner_pub, capsule_files, expect }                                                 ← CAP-1: a capsule built by someone else for the owner's PUBLIC recovery key
negative   [ tamper operations with the error classes they must produce ]
hostile    [ forged-but-signed capsules whose manifests are malicious; restore and deep-verify must refuse ]
```

### 1.1 The random stream (`rng`)

`sha256-ctr`: `block_j = SHA256(seed ‖ be64(j))` for `j = 0, 1, 2, …`; the stream is the concatenation of the blocks; **`rng(n)` returns the next `n` bytes** (a draw may span blocks;
leftover bytes carry over). `seed` is `rng.seed_hex` decoded. `create` draws, in this order (spec §13.7), and nothing else: `cdk(32)`, `salt(16)`, `manifest_nonce(12)`, then per recipient
in header order — `passphrase`: `wrap_salt(16)`, `wrap_nonce(12)`; `x25519`: `ephemeral_secret(32)` (the X25519 private scalar), `wrap_nonce(12)`; raw: `wrap_nonce(12)`.
`rng.draws` lists every draw with its label, size and bytes so a mismatch is located immediately.

### 1.2 Reproducing `create` (byte-exact)

1. Materialize `inputs.tree` in an empty directory. An entry is `{path, content, mode?}` or `{path, symlink:"<target>"}` (create a symbolic link). `content` is one of
   `{utf8}`, `{hex}`, `{repeat, times}` (UTF-8 of `repeat` × `times`), `{parts:[…]}` (concatenation; a part is a string or `{repeat, times}`). `mode` defaults to `0o644`; apply it with `chmod`.
2. Keys: `owner` = Ed25519 from the 32-byte seed `keys.owner_seed_hex` (RFC 8032); `ref_key` = `keys.ref_key_hex`; raw wrap key = `recipients[raw].key_hex`; recipient X25519 secret =
   `recipient_secret_hex`. The passphrase in the JSON is **decomposed** (`a` + U+0308): NFC-normalize before scrypt (§2).
3. Call `create` with `inputs` (`policy.allow/deny`, `on_secret:"exclude"`, `agent`, `growth`, `probes`, `created`, `seq`, `previous`, `chunk_size`) and the recipients in order, drawing from the stream above.
4. Compare, byte for byte: `capsule.json` = `expected.header_text`; `capsule.sig` = `expected.capsule_sig`; the **decrypted** manifest = `expected.manifest_text` (canonical JSON text);
   `sha256(manifest.enc)` = `expected.manifest_enc_sha256`; the chunk file names, in global chunk order = `expected.chunk_names`; the `included`/`blocked` lists = `expected.included`/`expected.blocked`.
   If one differs, diff the `expected.intermediates` (CDK, `capsule_aad`, manifest key/AAD, chunk-0 key/nonce/AAD, and per wrap the KEK — scrypt output, X25519 shared secret + KEK, or raw key).
5. What the tree is designed to exercise: three wrap types · four groups (`core`, `project:example.org`, `project:zero.org`, `rest`) · an **empty group** (`project:zero.org`: only a 0-byte file, `chunks: []`) ·
   a 0-byte file · a file of exactly `chunk_size` bytes (first in its group, so chunk-aligned) · a file of `chunk_size+1` bytes (straddles a boundary) · an NFC unicode path (`memory/café.md`) ·
   an executable (`mode 0o755`) · every `blocked` reason: `deny:builtin` (`.env`), a pruned directory (`.git/` → reported once as `.git/`), `deny:policy` (`**/*.tmp`), `symlink`,
   `secret:aws-access-key` (assembled from fragments), `not-allowed` (`scratch/log.txt`) — and, since the hardening wave, the **case-insensitive** built-in deny list (`memory/REF.KEY`, the key-suffix form `memory/backup.key.bak`,
   the pruned directories `memory/.SSH/` and `memory/credentials/`) a labelled bare 64-hex (`memory/raw-notes.md` ⇒ `secret:hex-private-key`), the prefixed recovery key (`memory/recovery-note.md` ⇒ `secret:recovery-key`), and — as an *included* file —
   the Reserve's own proposal/ledger lines full of SHA-256 values (`memory/proposals.jsonl`: a bare 64-hex is not a secret).
6. Directory-walk order is irrelevant: every list in the output is sorted (§13.2) — `blocked` by (`path`, `reason`) in UTF-8 byte order, `included` in manifest order.

### 1.3 Reproducing `restore`

For **every** recipient × every entry of `restores`: restore `capsule_files` with `hydrate`/`project`, clock `inputs.restore_now` (both `started` and `finished`), and **`expectedOwnerPub = keys.owner_pub`**
(the trust anchor, spec §13.6: without an anchor — and without the explicit opt-out — `restore` and `verify` refuse with `owner-untrusted`). The restored tree must hold exactly
`files` (path → sha-256, `restore-report.json` excluded) and `restore-report.json` must equal `report_text` byte for byte (canonical JSON; `owner_trusted` is `true` because the anchor matched).
The three reports are the same for all wrap types. **Every other operation in this file (`negative`, `hostile`, deep verify) also runs with `expectedOwnerPub = keys.owner_pub`**, except the `trust` and `stranger` entries, which exist to test the anchor itself.

### 1.4 Order of checks (so error classes agree)

**restore** fails at the *first* of: (0) destination checks · (1) `capsule.json` missing / not canonical / malformed / unknown spec or suite or kdf · (2) `capsule_id` · (3) `capsule.sig` missing, malformed (not exactly 86 b64u chars), invalid ·
(4) the trust anchor: `owner_pub` ≠ the expected key ⇒ `owner-untrusted`; no expected key and no `allowUntrusted:true` ⇒ `owner-untrusted` (checked AFTER 2–3, so a capsule with a bad signature reports `signature-invalid`) · (5) `manifest.enc` missing / size or sha-256 differs from the header · (6) no wrap opens (`wrong-key`) · (7) manifest does not authenticate ·
(8) manifest not canonical / invalid (`manifest-malformed`; includes every path rule) · (9) per needed chunk, in index order: missing, name ≠ sha-256 of bytes, tag failure, wrong plaintext length · (10) per file: sha-256 mismatch · (11) probes (report only).
**verify (shallow)** reports the *set* of classes it finds (it does not stop): `unexpected-entry`, header classes, `capsule-id-mismatch`, `signature-*`, `owner-untrusted`, `manifest-hash-mismatch`/`manifest-missing`, `chunk-count-mismatch`, `chunk-hash-mismatch`.

### 1.4a `trust` and `stranger` (spec §13.6)

`trust` entries are `{id, expected_owner_pub (null = none), allow_untrusted, expect}`; run `verify` (shallow) and `restore --hydrate core` (raw key `device-1`) from `capsule_files` with exactly those two settings and compare with `expect`:
`verify_ok`, `verify_classes` (the set), `trusted` (= `sigOk ∧ idOk ∧ ownerMatches`: false whenever there was no anchor), then either `restore_ok:true` + `restore_owner_trusted`, or `restore_ok:false` + `restore_failure_class` + `restore_writes:false`
(nothing may appear at the destination). The cases: no anchor (refused) · opt-out only (accepted, untrusted) · right anchor · right anchor + opt-out (accepted, trusted) · wrong anchor (refused) · wrong anchor + opt-out (**refused: an anchor, once given, always wins**).
Only the boolean `true` is an opt-out. Refusal happens at the header: no manifest and no chunk is requested.

`stranger` is the attack of CAP-1: a capsule that someone else built, signed with *their* key, and addressed to the owner's **public** recovery key (`recovery-1`). It is structurally and cryptographically valid (shallow verify with the opt-out passes),
but `restore` with the recovery secret (`recipients[x25519].recipient_secret_hex`) must refuse it with `owner-untrusted` — with no anchor **and** with `keys.owner_pub` as the anchor (the stranger's key differs) — and write nothing; only the explicit opt-out restores it, reporting `owner_trusted:false`.

### 1.4b `create_checks` (spec §13.2: the limits both implementations must agree on)

Each entry is `{id, change, expect}`: run `create` with the base `inputs` (same tree, policy, keys, recipients — one raw recipient is enough, the randomness may be anything) and ONE change, and the outcome must be `expect`: `"ok"` (a capsule is made) or the error class
`manifest-malformed` (create refuses before writing anything). `change.agent` is merged into `inputs.agent`; `change.probes` replaces the probe list (`growth` is empty). Strings written `{repeat, times}` are `repeat` repeated `times` times; `{nest: N}` is the integer `1`
wrapped in N single-element arrays (`[[…[1]…]]`). They pin: **lengths count Unicode code points** (150 or 200 emoji are legal names and lineage entries, 201 are not; a needle of 4096 emoji is legal, 4097 is not), **no control character in a lineage entry**, and **`equals` nests
at most 16 containers**. Python must not make what Node refuses, nor refuse what Node makes.

### 1.5 `negative`

Each entry mutates a copy of `capsule_files` (verify and restore run with the anchor `keys.owner_pub`): `replace` (text find/replace in `file`) · `flip` (xor `mask` into byte `byte` of `file`) · `append` · `delete` · `add` (a new stray file) · `swap` (exchange the bytes of two chunk files, names unchanged).
`file` is a path inside the capsule directory (`chunks/<name>.chunk` for chunks). Expected: shallow `verify` yields **exactly** the set `verify_classes` (`ok:false`), and `restore --hydrate full` (raw key) fails with `restore_failure_class` first
(`null` = restore succeeds: a stray file is ignored by restore, flagged by verify).

### 1.6 `hostile`

Capsules created with a valid key and signature but a malicious manifest (path traversal, absolute path, case collision, directory case collision, non-NFC path, backslash, reserved `restore-report.json`).
Shallow verify passes (they are cryptographically fine); `restore` (raw key, `full`) must fail with `expect.restore_failure_class` (`manifest-malformed`), write nothing, and deep verify must report the same class. Restore defences that need a file system —
destination is a symlink / non-empty / a file; a killed restore leaves no destination — are described in spec §13.6 and tested in `packages/capsule-core/test/roundtrip.test.mjs` and `restore-safety.test.mjs`; a second implementation must pass the same scenarios.

## 2 · `secrets.json` — the scan corpus (spec §9, version 2)

**Cases.** `text` of a case = concatenation of `parts` (a part is a string or `{repeat, times}`), then **encoded** as the case says: no `encoding` ⇒ UTF-8 · `utf16le` / `utf16be` ⇒ UTF-16 **without** a BOM · `utf16le-bom` ⇒ FF FE + UTF-16LE ·
`latin1` ⇒ one byte per character (every character is U+0000–U+00FF). `expect:"positive"` ⇒ the scan of those bytes MUST report a finding with `rule` (on `line` when given: 1-based; lines end at CRLF, LF or a lone CR); other rules may also fire.
`expect:"benign"` ⇒ **no finding at all**. `required:false` ⇒ an extra rule you may skip. A finding is only ever `{rule, line}`: **never the matched text**.
Positives are assembled **at test time** from fragments so that no real-looking secret is stored whole in this repository (the corpus is exempt from our own pre-commit scanners for the same reason).

**Decoding (normative) — the scan is the UNION of several readings.** Let `body` be the bytes after a leading byte-order mark (`EF BB BF`, `FF FE` or `FE FF`; none of them is text). Read `body` every way below and report every `(rule, line)` that ANY reading shows (the same rule on the same line counts once);
lines are counted in the reading that shows the finding:

1. **UTF-8** when `body` is valid UTF-8 (strict: no overlong forms, no surrogates) — so `à` is one character, not the bytes C3 A0, whose A0 is whitespace to a Latin-1 reader and splits a password — **otherwise Latin-1** (one byte → one character, so a secret inside a binary container is still found);
2. **Latin-1** as well, when reading 1 was UTF-8 and `body` is not all ASCII (the two readings count characters differently: five two-byte letters are five characters in one and ten in the other, and a length limit can be met in only one);
3. when `body` holds a `0x00` byte: **UTF-16LE** and **UTF-16BE** of the whole of `body` (an odd trailing byte is dropped; an unpaired surrogate may be kept or replaced by U+FFFD — no rule tells them apart). An ASCII character is a NUL next to one byte in UTF-16, so a file without a NUL cannot hide ASCII text in UTF-16.

Why a union and not a choice: a scanner that picks ONE reading can be made to pick the wrong one. Two bytes `FF FE` in front of ASCII text made the old reader decode the whole file as UTF-16 and find nothing; so did 4200 `a` + NUL pairs ahead of the text; and a UTF-8 BOM in front of a first-line `NAME=value` stopped the rule's start-of-line anchor.
A text handed over as a **string** is its own and only reading (a leading U+FEFF is dropped). An implementation may stop a rule after 1000 findings in one reading (the corpus never gets near it). Memory and time follow from it: a file at the 256 MiB limit that holds a NUL is read three more times (measured here, about 6 s and 1.1 GB for the reference).
To write a BOM in a corpus case, start the text with the character U+FEFF (`utf8`, `utf16le` and `utf16be` turn it into `EF BB BF`, `FF FE`, `FE FF`) or use `latin1` for bytes that are not text.

Reference regular expressions (ECMAScript syntax, rule id → pattern/flags). They are the contract for the corpus; stricter or broader implementations are fine as long as the corpus passes:

```
pem-private-key     /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g
aws-access-key      /(?<![A-Za-z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|ABIA|ACCA)[0-9A-Z]{16}(?![A-Za-z0-9])/g
github-token        /(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})(?![A-Za-z0-9_])/g
slack-token         /(?<![A-Za-z0-9])(?:xox[abprs]-[A-Za-z0-9-]{10,}|xapp-\d-[A-Za-z0-9]+-\d+-[A-Za-z0-9]+)/g
stripe-live-key     /(?<![A-Za-z0-9_])[sr]k_live_[0-9A-Za-z]{16,}/g
anthropic-key       /(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{20,}/g
openai-key          /(?<![A-Za-z0-9_-])(?:sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}|sk-[A-Za-z0-9]{20,}T3BlbkFJ[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{48}(?![A-Za-z0-9]))/g
google-api-key      /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g
jwt                 /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g
telegram-bot-token  /(?<![A-Za-z0-9])[0-9]{8,10}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/g
recovery-key        /(?<![A-Za-z0-9])RK1[-\s]{1,3}(?:[0-9A-Za-z]{4}[-\s]{1,3}){13}[0-9A-Za-z]{4}(?![A-Za-z0-9])/gi
```

Rules that are more than one pattern (all of them are implemented in `packages/capsule-core/src/scan.mjs`):

* `url-basic-auth` — `/(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]{1,15}:\/\/[^\s/:@]{0,128}:([^\s/@]{1,256})@[^\s/]{1,256}/g`; no finding when group 1 is a placeholder:
  `password|passwd|pass|pwd|secret|changeme|change-me|example|your-password`, `***`, `xxx…`, `...`, `<…>`, `${…}`, `{…}`, `%s`/`%d`, `[…]` (case-insensitive, whole value).
* `env-secret-assignment` — per line (only its first **8192 characters** are examined): `^[ \t]*(?:export[ \t]+|set[ \t]+)?(NAME)[ \t]*=(?!=)[ \t]*(VALUE)$` with `NAME = [A-Za-z_][A-Za-z0-9_.-]{0,127}`. Fires when
  **(a)** `NAME` matches `/(SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|PRIVATE|API_?KEY|(?:ENCRYPTION|SIGNING|SESSION|MASTER|ACCESS)_?KEY)/i`, **or (b)** one of its *words* — `NAME` split at `_`, `-`, `.` and at lower→upper camelCase boundaries, upper-cased — is
  `PASS`, `PWD`, `AUTH`, `CREDENTIAL` or `CREDENTIALS` (so `DB_PASS`, `MYSQL_PWD`, `dbPass`, `REGISTRY_AUTH` fire; `COMPASS_HEADING`, `BYPASS_CACHE`, `OAUTH_CLIENT_ID` do not);
  its **last** word is not one of `LIMIT COUNT BUDGET MAX MIN SIZE TTL LENGTH USAGE TYPE URL URI PATH FILE ENDPOINT NAME TIMEOUT EXPIRES EXPIRY FORMAT MODE ENABLED DISABLED METHOD PROVIDER SCHEME REALM HEADER REQUIRED`;
  and `VALUE` is not a placeholder. Take `VALUE` = the quoted string if it starts with a quote, else the text up to the first whitespace or `#`, minus trailing `;`/`,`. Placeholders: empty · a shell/variable reference
  (the WHOLE value is `$VAR`, `${VAR}` or `$VAR}` — `$A.b`, `$A,b`, `$A)` and `$A}}` are values and fire; `$(` only at the START of the value; `${` or a backtick anywhere in it) · `<…>` · `{{…}}` · `%…%` · only `x X * • . - _ #` · one of `true false null none nil undefined yes no on off changeme change-me change_me example redacted placeholder todo tbd` ·
  starts with `your-`/`your_`/`your ` · a path (`/`, `./`, `../`, `~/`, `file://`, `C:\` or `C:/`) · a reference (`op: vault: env: secretsmanager: ssm: kms: file: ref:`) · 1–10 digits when `NAME` matched (a) only through `TOKEN`
  (none of `SECRET PASSWORD PASSWD PASSPHRASE PRIVATE API_KEY ENCRYPTION_KEY SIGNING_KEY SESSION_KEY MASTER_KEY ACCESS_KEY`) — `MAX_TOKENS=4096` is a count. A name matched through the words `PASS`, `PWD`, `AUTH` or `CREDENTIAL(S)` is not helped by this rule: `DB_PASS=1` and `PASS=1234` fire.
* `kv-secret-field` — `key: value` fields in YAML or JSON, **any line length, every occurrence** (a minified 20 KB JSON line is searched whole; an earlier benign field never hides a later one). Find each case-insensitive occurrence K of
  `password|passwd|passphrase|secret|api[_-]?key|private[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|(?:encryption|signing|session|master)[_-]?key` and take **NAME** = the run of `[A-Za-z0-9_.-]` around it, with at most 40 characters on
  each side of K (a longer run does not qualify). NAME must follow the start of the text or a space, tab, CR, LF, `{`, `,` or `[`, after an optional `"` or `'`. After NAME: an optional quote, optional blanks (space/tab), `:` (an `=` is the env rule),
  optional blanks, an optional quote. **VALUE** = the longest run (at most 4096 characters) of characters that are not space, tab, CR, LF, `"`, `'`, `,` or `;`. Fires iff `len(VALUE) ≥ 8`, VALUE contains an ASCII letter **and** an ASCII digit,
  VALUE is not an `ENV_VAR_NAME` (`^[A-Z0-9]+(?:_[A-Z0-9]+)+$`), not a plain URL (`^[a-z][a-z0-9+.-]*://[^@]*$`, case-insensitive), does not start with `$`, `<`, `{{` or `%`, is not an env-rule placeholder (above), and the last word of NAME (split as above,
  `-` and `.` read as `_`) is not one of the env rule's benign last words. One finding per line. (`"api_key_env": "OPENAI_API_KEY"` and `token_url: https://…` do not fire; `signing_key: <44 random characters>` does. The word `token` alone is not a key of this rule.)
* `hex-private-key` — each match of `/(?<![0-9A-Za-z])(?:0x)?[0-9a-fA-F]{64}(?![0-9A-Za-z])/g` — **with or without `0x`**: take the up-to-48 characters before it **on the same line**, strip trailing `[\s:="'`(\[{,>]`, keep the longest suffix of `[A-Za-z0-9_ .-]`
  (the *label*); lowercase it after splitting camelCase — a lower-case letter **or digit** followed by an upper-case letter (`aB` → `a B`, `Sha256Key` → `sha256`, `key`, which is benign) — and split into tokens on non-alphanumerics. If any token is `tx txid txhash hash blockhash block digest commit pub pubkey public publickey address addr ref id prev root` or `sha`+digits → benign.
  Otherwise fires when any token contains `priv`, `secret`, `seed`, `mnemonic`, `key` or `passphrase`. **No label ⇒ no finding: a bare 64-hex is a SHA-256 far more often than a key** (the Reserve's own `session_ref`, `text_sha256`, `hash`, `prev`, `root` are), so it never fires alone,
  on its own line, in a `sha256sum` line, after a git `commit`, or in a transaction hash.
* `recovery-key` — the kit's **own raw key text**: the recovery key `RK1-XXXX-…-CCCC` (14 groups of 4 Crockford-base32 symbols after the `RK1` prefix; dashes, blanks or line breaks between the groups; case and spacing are ignored when it is read back). It fires **anywhere**, in prose, in JSON,
  across wrapped lines, in lower case: the single pattern above. Raw key *files* (`ref.key`, `owner.key`, `recovery.key`, any `*.key`) are path-denied before the scan; PEM/PKCS8 blocks are `pem-private-key`. A bare 43-character base64url value or a bare 64-hex has no kit-specific meaning and is not a rule.
* `mnemonic-12-24` — after each label `/(?<![A-Za-z0-9])(?:seed(?:[ \t]+phrase)?|mnemonic|recovery[ \t]+phrase)(?![A-Za-z0-9])/gi` read at most 2000 characters and count a **run of words**. A *word* is a maximal run of ASCII letters that is 3–8 lowercase letters. *Separators* are
  space, tab, `, ; : " ' \` [ ] ( ) { } < > = - . |` and the digits (so `1. moon`, `["moon","sun"]` and blank lines are fine). On the label's own line, count words until the first token that is not a word or the first other character (the run then ends, and so do
  later lines). After that line, **blank lines are skipped and a line joins the run only if the WHOLE line consists of separators and words**; the first line with anything else (a capital, a 2-letter word, a digit-letter glue, punctuation such as `!` or `.` inside a word…) ends the run
  without adding to it. Fires iff the run has **at least 12 words** (BIP-39 phrases have 12, 15, 18, 21 or 24; a longer run is flagged too: the extra words are more likely a phrase followed by a note than a sentence). Resume the search for labels after the words the run consumed.
* extras (not required): `bearer-token` `/(?<![A-Za-z0-9])(?:Proxy-)?Authorization[ \t]*[:=][ \t]*["']?(?:Bearer|Basic|Token)[ \t]+[A-Za-z0-9._~+\/=-]{20,}/gi`.

**What the scan does not see (by design).** Content it cannot read as text: a base64- or otherwise-encoded token, a compressed file (gzip, zip, …), an image. A key with no label that is neither alone on its line nor in one of the shapes above. The allow list is the primary defence; the scan is a second net
(`docs/SECURITY-NOTES.md`, CAP-3).

## 3 · `capsule-0.2/` — the post-quantum known-answer vectors (`ohana-capsule/0.2`)

Produced **once** by `node packages/capsule-core/tools/pq-vectors.mjs --write` and committed; `--check` reproduces every DETERMINISTIC part from the same sha256-ctr stream and names what differs by design (the ML-KEM ciphertext, the hybrid wrap `ct`, `capsule.sig`, `capsule_id` — fresh randomness inside OpenSSL with no injection point; spec/capsule-0.2.md §7). Every key derives from a public label `SHA256("ohana-capsule/0.2/vectors/v1/<role>")`: nothing here protects anything (the `*_seed_hex` / `*_secret_hex` / `*_pkcs8_hex` fields are those labels' hashes, listed in the synthetic-only allowlist for that reason).

| File | What it is |
|---|---|
| `kat-capsule.json` (version 2) | one 0.2 capsule: **keys** (owner Ed25519 + ML-DSA-65 seeds and bundle, owner_id `oid1:…`; recipient X25519 secret + ML-KEM-768 seed and PKCS#8 — in its **three encodings** `recipient_mlkem768_pkcs8_encodings` (seed-only · expandedKey-only · seed ‖ expanded, the one the kit writes), bundle, kid; ref key; passphrase), **inputs**, **expected** (capsule_id, header text, capsule.sig, which fields reproduce and which do not, file hashes), the capsule's **bytes**, eleven **negative** mutations with their classes (`expect` in place, `expect_restore` the first failure, `expect_unwrap` what the data layer says with the right key — the wrap-record mutations: a transplanted record from capsule B, a relabelled kid, a foreign PQClean ciphertext), **wrong_keys** seeds, and **foreign**: PQClean's (`pqcrypto`, `tools/pq-foreign.py`) encapsulation to the KAT recipient with the secret it must decapsulate to |
| `kat-signature.json` | one message, one hybrid signature (`ed25519(64) ‖ ml-dsa-65(3309)`, 4498 chars), the mutations every verifier must refuse — each naming the half that fails — **`must_verify_foreign`**: the same message signed by PQClean over a throwaway key (a second implementation signs, every reader verifies), and a legacy Ed25519 signature of the same message |

Conformance: spec/capsule-0.2.md §7. Run by Node (`packages/capsule-core/test/pq.test.mjs`), Python (`packages/capsule-py/tests/test_pq.py`, with and without the optional backend) and the browser twin (the 0.2 rows of `site/js/capsule-web-conformance.mjs`).
