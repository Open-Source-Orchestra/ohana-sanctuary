# `ohana-capsule/0.1` — the Memory Capsule

**Status:** draft v0.1 · 28 Nov 2026 · text CC BY-SA 4.0 · reference code GPL-3.0-or-later · MUST/SHOULD per RFC 2119.
Two independent implementations (Node = reference, Python = restorer/verifier) MUST pass the same byte-exact vectors
(`spec/vectors/capsule-v1.json`). If the implementations disagree, **this document is right and the code is a bug.**

## 0 · What a capsule is

An **encrypted, signed, versioned snapshot of one agent's durable state**, built on the owner's machine before any network sees it.
The hosting side (a folder, S3, Filecoin, our vault…) stores only ciphertext and a small public header. Keys are never inside
the capsule. A capsule is a **directory** of immutable files; every storage adapter treats it as opaque objects.

```
<capsule_id>/
  capsule.json        public header (canonical JSON, §3)
  capsule.sig         b64u Ed25519 signature (§4)
  manifest.enc        encrypted manifest (§6)
  chunks/<hex>.chunk  ciphertext chunks; <hex> = sha256(file bytes) (§5)
```

ALF (Agent Life Format, MIT, https://agent-life.halimede.one) payloads MAY be carried as ordinary files inside a group
(`layers/alf/…`); the envelope does not depend on ALF.

## 1 · Notation and primitives (suite `oc1`)

| Item | Definition |
|---|---|
| `b64u` | base64url, RFC 4648 §5, **no padding** |
| `hex` | lowercase hexadecimal |
| `be64(n)` | 8-byte big-endian unsigned integer |
| `SHA256` | FIPS 180-4 |
| `HKDF(ikm, info, L)` | RFC 5869, HKDF-SHA256, **salt = empty (32 zero bytes)**, `info` = ASCII bytes, `L` bytes out |
| `AEAD(key, nonce, aad, pt)` | AES-256-GCM, 12-byte nonce, 16-byte tag; output is `ciphertext ‖ tag` |
| `Sign(sk, msg)` | Ed25519, RFC 8032 (deterministic) |
| `scrypt` | `N=32768, r=8, p=1, dkLen=32`, 16-byte salt (parameters are written into the wrap record) |
| `X25519` | RFC 7748 |
| **Canonical JSON** | RFC 8785 (JCS) **restricted**: integers only (|n| ≤ 2^53), all object keys ASCII, no duplicate keys, UTF-8, no BOM |

Implementations MUST reject unknown `spec` or `suite` values rather than guess.

## 2 · Keys

* **CDK** — *capsule data key*: 32 random bytes, **new for every capsule**. Never stored in the clear.
* **Owner signing key** — Ed25519. `owner_pub` (32 bytes, b64u) appears in the header.
* **Wraps** — the CDK is wrapped once per recipient (§3 `wrapped_keys`). Types:
  * `passphrase`: `KEK = scrypt(passphrase_utf8_NFC, salt)`; record `{kid,type,kdf:"scrypt",N,r,p,salt,nonce,ct}`
  * `x25519`: ephemeral keypair `(e, E)`; `shared = X25519(e, R)`; `KEK = HKDF(shared ‖ E ‖ R, "ohana-capsule/0.1/wrap/x25519", 32)`;
    record `{kid,type,eph,nonce,ct}`
  * `raw`: `KEK` = the 32-byte key itself; record `{kid,type,nonce,ct}`
  * `ct = AEAD(KEK, nonce, aad = "ohana-capsule/0.1/wrap" ‖ kid_utf8, CDK)` (48 bytes)
  * **Recovery recipients** (guardian shares, second device) are ordinary extra wraps; Shamir tooling lives outside this spec.
* `agent_ref` = `b64u(HMAC-SHA256(ref_key, "ohana-agent:" ‖ slug)[0:16])`, where `ref_key` is a 32-byte secret **only the owner holds**.
  Lets a vault group versions of one agent without learning its name.

## 3 · Public header `capsule.json`

All fields REQUIRED unless marked *opt*.

```json
{
  "spec": "ohana-capsule/0.1",
  "suite": "oc1",
  "created": "2026-11-28T04:00:00Z",
  "seq": 1,
  "previous": null,
  "agent_ref": "<b64u 16 bytes>",
  "owner_pub": "<b64u 32 bytes>",
  "salt": "<b64u 16 bytes>",
  "chunk_size": 262144,
  "chunks": { "count": 3 },
  "manifest": { "nonce": "<b64u 12>", "bytes": 1893, "ct_sha256": "<hex>" },
  "wrapped_keys": [ { "kid": "owner-pass-1", "type": "passphrase", "kdf": "scrypt", "N": 32768, "r": 8, "p": 1,
                      "salt": "<b64u 16>", "nonce": "<b64u 12>", "ct": "<b64u 48>" } ],
  "hydration": ["core", "project", "full"],
  "capsule_id": "<hex sha256>"
}
```

* `created` — RFC 3339 UTC, `Z` suffix, second precision.
* `seq` — 1-based; `previous` — the previous `capsule_id` of the same agent or `null` iff `seq == 1`.
* `capsule_id = hex(SHA256(canonical(header without "capsule_id")))`.
* The header MUST NOT contain names, slugs, paths, task text, or anything else derived from plaintext, except sizes and counts.
* `manifest.bytes` is the length in bytes of the file `manifest.enc` (ciphertext ‖ tag). Exact field constraints and the file-format rules: §13.1.

## 4 · Signature `capsule.sig`

`message = "ohana-capsule/0.1/sig\n" ‖ canonical(header including capsule_id)`; `capsule.sig = b64u(Sign(owner_sk, message))`.
A verifier MUST (1) recompute `capsule_id`, (2) check it, (3) verify the signature against `owner_pub`, and (4) compare `owner_pub`
with its **trusted** key for this agent (a capsule signed by an unknown key is *valid but untrusted* — never restore it as "ours"). Step (4) is **mandatory**: a verifier or
restorer that is not told which owner key to expect refuses the capsule (`owner-untrusted`) unless the caller explicitly opts out (§13.6).

## 5 · Chunks

* `capsule_aad = SHA256("ohana-capsule/0.1" ‖ salt_bytes ‖ owner_pub_bytes ‖ be64(seq))` (**no** dependence on any ciphertext — this breaks the
  header↔manifest↔chunk hash cycle).
* Chunk `i` (0-based, global across the capsule in manifest group order): `key_i = HKDF(CDK, "ohana-capsule/0.1/chunk/" ‖ decimal(i), 32)`;
  `nonce_i = 00 00 00 00 ‖ be64(i)`; `aad_i = capsule_aad ‖ be64(i) ‖ be64(total_chunks)`;
  `file_i = AEAD(key_i, nonce_i, aad_i, plaintext_i)`; stored as `chunks/<hex(SHA256(file_i))>.chunk`.
  (Unique key per chunk ⇒ the fixed-width counter nonce is safe.)
* A group's plaintext stream is split into `chunk_size` pieces (last may be shorter; an empty group has **zero** chunks).

## 6 · Manifest

`manifest.enc = AEAD(key_m, manifest.nonce, aad = capsule_aad ‖ "manifest", canonical(manifest_json))`,
`key_m = HKDF(CDK, "ohana-capsule/0.1/manifest", 32)`; `header.manifest.ct_sha256 = hex(SHA256(manifest.enc))`.

```json
{
  "spec": "ohana-capsule/0.1",
  "agent": { "slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": ["shaka", "sysadmin", "aria"] },
  "groups": [
    { "name": "core",               "kind": "core",    "chunks": [0],  "bytes": 1200 },
    { "name": "project:example.org","kind": "project", "chunks": [1],  "bytes": 800 },
    { "name": "rest",               "kind": "rest",    "chunks": [2],  "bytes": 4000 }
  ],
  "files": [ { "path": "core/SOUL.md", "sha256": "<hex>", "bytes": 640, "group": "core", "offset": 0, "mode": 420 } ],
  "chunk_ct_sha256": [ "<hex>", "<hex>", "<hex>" ],
  "growth": [ { "t": "2026-11-28T04:00:00Z", "type": "skill_added", "ref": "skills/haiku/SKILL.md", "hash": "<hex>" } ],
  "blocked": [ { "path": "memory/hot/notes.md", "reason": "secret:pem-private-key", "action": "excluded" } ],
  "probes": [ { "id": "identity", "kind": "file-contains", "path": "core/SOUL.md", "needle": "Aria" } ],
  "policy": { "allow": ["core/**", "memory/**", "skills/**", "tasks/**", "project-packs/**"], "deny": ["**/.env*"] }
}
```

* Group order in `groups` = chunk numbering order. `core` first, `project:*` next (sorted by name), `rest` last. Within a group, `files`
  are sorted by `path` (byte order) and concatenated; `offset` is the byte offset in the group's stream.
* `kind`: `core` (identity: SOUL, agent.yaml, fork.json, BOOT, current duties, consent policy), `project` (one door/task pack: its facts,
  skills, tasks, recent relevant memory), `rest` (everything else the owner allowed).
* Which groups exist, file ordering, and the allowed values of every manifest field: §13.2.
* `probes` — restore health checks the Reserve runs after a wake: `file-contains {path,needle}` · `file-sha256 {path,sha256}` ·
  `json-path {path,pointer,equals}`. A restore is **not healthy** until every probe passes.
* `blocked` — paths the scanner refused or excluded, **reasons only, never content**.

## 7 · Create

1. Collect candidate files under `srcDir` by `policy.allow` (default **deny**), minus `policy.deny` and the built-in deny list
   (`**/.env*`, `**/*.pem`, `**/*.key`, `**/id_rsa*`, `**/.ssh/**`, `**/.git/**`, `**/node_modules/**`, `**/*.sqlite-wal`, `**/vault/**`,
   `**/credentials*`, `**/.netrc`, `**/*.keystore`, and — since the hardening wave — the directory forms `**/.env*/**`, `**/credentials*/**`,
   `**/secrets/**` and the key-file suffix forms `**/*.key.*`, `**/*.pem.*`). **The built-in list is matched case-insensitively** (§13.4): a copy
   of a key file named `REF.KEY`, `.Env` or `Credentials.json` — typical of case-insensitive systems — is as denied as the lower-case name.
2. Assign each file to a group: `core/**` → `core`; `project-packs/<name>/**` → `project:<name>`; else `rest`.
3. **Secret scan every allowed file** (§9). `onSecret: "fail"` (default) aborts and lists findings; `"exclude"` drops the file and records it in `blocked`.
4. Build manifest + streams; encrypt chunks; encrypt manifest; wrap CDK for ≥ 1 recipient; build header; sign.
5. **Never log plaintext, keys, passphrases, or scan previews of secrets.**

## 8 · Verify and Restore

* **verify** (no key needed): header shape · `capsule_id` · signature · `manifest.ct_sha256` · every chunk file's name equals `SHA256(bytes)` ·
  chunk count · `previous` chain (when the predecessor is supplied).
* **verify deep** (key needed): decrypt manifest · every `chunk_ct_sha256[i]` matches · decrypt every chunk (tag check) · every file's `sha256`.
* **restore** `hydrate ∈ {core, project(name), full}`: decrypt only the groups needed (**do not fetch or decrypt other chunks**) → write files
  with path-traversal protection (reject `..`, absolute paths, symlinks, case-folding collisions) → verify each file's `sha256` → run `probes` that
  concern restored files → write `restore-report.json` (§10). Any mismatch fails the restore; **partial output is deleted**.

## 9 · Secret scan (default-deny, fail-closed)

Rule ids (sixteen are normative — every implementation fires them on the corpus; implementations MAY add more): `pem-private-key`, `aws-access-key`, `github-token`, `slack-token`, `stripe-live-key`,
`anthropic-key`, `openai-key`, `google-api-key`, `jwt`, `telegram-bot-token`, `url-basic-auth`, `env-secret-assignment`
(`NAME=value` where NAME ∋ `SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|PRIVATE|API_?KEY|(ENCRYPTION|SIGNING|SESSION|MASTER|ACCESS)_?KEY` or has a *word* `PASS|PWD|AUTH|CREDENTIAL(S)`), `hex-private-key` ((0x +) 64 hex **within 48 chars after** a word
in `priv|secret|seed|mnemonic|key|passphrase` and **not** after `tx|hash|txid|block|digest|sha|commit|ref|id|prev|root`), `mnemonic-12-24` (a run of **at least 12** space/line/list-separated lowercase 3–8-letter words after a label
`seed|seed phrase|mnemonic|recovery phrase`; numbered lists, JSON arrays and blank lines count, a prose line ends the run), `kv-secret-field` (`signing_key: <random-looking value>` in YAML/JSON, any line length, every occurrence) and
`recovery-key` (the kit's own raw key text: the prefixed `RK1-XXXX-…` recovery key, anywhere). A **bare** 64-hex or 43-base64url value has no kit-specific meaning (it is a SHA-256 or an id far more often than a key) and is never flagged on its own;
`hex-private-key` judges 64 hex characters, with or without `0x`, by their label alone. Public wallet addresses (0x + 40 hex), ENS names, SHA-256 digests labeled
`sha`/`hash`/`digest`, transaction hashes, public keys and `age1…`/`npub1…` strings MUST NOT trigger. **Decoding — every reading counts:** after a leading byte-order mark (`EF BB BF`, `FF FE`, `FE FF`) is dropped, the bytes are read as UTF-8 (Latin-1 when they are not valid UTF-8), also as Latin-1 when the UTF-8 text is not ASCII, and, when they hold a NUL byte, as UTF-16LE and as UTF-16BE;
the scan reports what ANY reading shows. So a BOM, a NUL pattern or a file head in front of ASCII text hides nothing, a secret in a binary container is still found and a non-ASCII letter in a password is one character. A text given as a string is its own and only reading. The exact definition of every rule, and the conformance corpus, are in `spec/vectors/README.md` §2 and `spec/vectors/secrets.json` (positives and benign look-alikes). The scan is a
**second net** behind the allow list: it names what it can recognise (not base64-encoded or compressed content, not an unlabeled key in prose) and proves nothing about the rest. A scanner that fails on one file excludes THAT file (`unreadable:scan`, §13.5).

## 10 · Reports

`restore-report.json` (canonical JSON): `{spec, capsule_id, hydrate, project, started, finished, files_total, files_restored,
bytes_restored, skipped_by_hydration:[path…], excluded_at_export:[{path,reason}], failures:[…], probes:[{id,ok}],
probes_skipped:[id…], owner_trusted, ok}` (`probes_skipped` and `owner_trusted` were added in §13.6).
The exact transfer/loss numbers are part of the product: **a restore that cannot say what it lost is not a restore.**

## 11 · Conformance (what every implementation must prove)

1. Byte-exact vectors: same inputs ⇒ same `capsule.json` / `manifest.enc` / chunk file names (`vectors/capsule-v1.json`).
2. Cross-decrypt: each implementation restores the other's capsules, all three hydration levels.
3. Wrong passphrase / wrong key / wrong `owner_pub` ⇒ clean failure, no partial plaintext on disk.
4. Tamper: flip one bit in header, signature, manifest, a chunk, or swap two chunks ⇒ verify fails with the right error class.
5. Secrets corpus: all positives caught; all benign look-alikes pass; **no secret appears in any log, report, or error text**.
6. Path-traversal / symlink / case-collision fixtures are rejected on restore.
7. Selective restore touches **only** the needed chunk files (a counting storage adapter proves it).
8. Empty group, 0-byte file, file exactly `chunk_size`, file `chunk_size+1`, unicode paths (NFC), 10 MiB file all round-trip.

## 12 · Not in v0.1 (named so nobody assumes)

Incremental/delta capsules · deduplicated chunk keys across versions · server-side search · credential vaulting (credentials are excluded) ·
streaming restore · single-file packing (`.ohcap`). Each needs its own threat model. Post-quantum wraps and signatures landed as **`ohana-capsule/0.2`** (`capsule-0.2.md`, 21 Dec 2026): hybrid classical + NIST FIPS 203/204, both halves always; 0.1 capsules keep opening and verifying.

## 13 · Precisions (normative · added 28 Nov 2026 by the Node reference builder, so two implementations cannot drift)

Everything below is part of the contract; the vectors in `spec/vectors/` exercise it. Each item is also logged in `docs/SPEC-NOTES.md`.

### 13.1 Files and the header

* `capsule.json` is **exactly** the canonical JSON bytes of the header (no trailing newline). A verifier parses it strictly, re-canonicalizes, and requires
  byte equality: whitespace, reordered keys, duplicate keys, non-minimal escapes, floats, non-ASCII keys ⇒ `header-malformed`.
* `capsule.sig` is **exactly** the 86 ASCII characters of canonical `b64u` of the 64-byte signature — no newline, no whitespace.
* `b64u` decoding is strict: reject `=` padding, characters outside `A–Z a–z 0–9 - _`, lengths ≡ 1 (mod 4), and non-zero trailing bits.
* A capsule directory contains exactly `capsule.json`, `capsule.sig`, `manifest.enc` and `chunks/`; `chunks/` contains only regular files named
  `<64 lowercase hex>.chunk`, their number equals `chunks.count`. Anything else ⇒ `unexpected-entry` / `chunk-count-mismatch`.
* **No link below the capsule directory (CAP-14).** `chunks/` MUST be a real directory and every object a regular file. A reader never follows a symbolic link below the capsule directory it was
  given: it refuses (`source-unreadable`), and `verify` reports `unexpected-entry`. (The bytes are hash-checked either way; this keeps every implementation's verdict the same.) The same holds for `capsule.json`, `capsule.sig` and `manifest.enc`:
  a link, a directory or a FIFO in their place is `source-unreadable` plus `unexpected-entry` from `verify` — never `manifest-missing`, never an exception. A reader never waits on a special file: it opens an object without blocking and refuses what is not a regular file.
* The header holds **exactly** the fields of §3 (unknown fields are rejected). `chunk_size` ∈ [16, 2^28]. `seq` ≤ 2^53. `wrapped_keys` holds 1..32 records
  whose `kid` values are unique and match `^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,63}$`. For suite `oc1` a `passphrase` wrap MUST have `N=32768, r=8, p=1`; a
  verifier rejects any other value (`unsupported-kdf`) so a hostile header cannot demand unbounded work. `hydration` MUST equal `["core","project","full"]`.
* `agent_ref` of the header MUST equal `b64u(HMAC(ref_key, "ohana-agent:" ‖ agent.slug)[0:16])` — only the key holder can check it; a verifier without
  `ref_key` cannot, and says so.

### 13.2 The manifest

* **A group exists iff at least one file is filed under it.** A group whose files are all 0 bytes has `bytes: 0` and `chunks: []` (the "empty group").
  A capsule with no files at all is refused at creation (`nothing-to-capsule`).
* Group order: `core`, then `project:<name>` sorted by UTF-8 byte order of the whole group name, then `rest`. `<name>` is one safe path segment.
  `chunks` of a group are consecutive global indices continuing from the previous group, and `len(chunks) = ceil(bytes / chunk_size)`.
* `files` lists every file in **stream order**: group order, then `path` in UTF-8 byte order. `offset` starts at 0 in each group and is the sum of the
  preceding `bytes` in that group. `mode` is `stat.mode & 0o777` (integer, 0..511). `group` is the name of the group the file is in and MUST equal the group
  that §7.2 assigns to `path`.
* `chunk_ct_sha256[i]` is the file name (without `.chunk`) of chunk `i`. All entries are distinct.
* **Lengths are counted in Unicode code points**, never in UTF-16 units or bytes (150 emoji are 150 characters; this is the rule for every "characters" limit in this section).
* `agent`: `slug` ∈ `^[a-z0-9][a-z0-9._-]{0,63}$`; `name` 1..200 characters, no control characters; `born` = `YYYY-MM-DD` (a real date); `lineage` ≤ 64 strings of
  1..200 characters, **no control characters** (C0, DEL, C1: the same rule as `name`).
* `growth` entry: required `t` (RFC 3339 UTC, `Z`), `type` (`^[a-z][a-z0-9_]{0,63}$`), `ref` (1..1024 characters, no control characters), `hash` (64 lowercase
  hex or `null`); further keys are allowed if they are restricted JSON; the canonical entry is ≤ 4096 bytes and nests at most 16 containers (arrays/objects, counting the entry itself). Order is the caller's and is preserved.
* `probes`: `id` ∈ `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`, unique; `path` MUST be a file of this capsule; `file-contains.needle` 1..4096 characters;
  `file-sha256.sha256` lowercase hex; `json-path.pointer` is an RFC 6901 pointer (`""` or starting with `/`, ≤ 1024 characters), `equals` any restricted-JSON value nesting at most 16 containers deep.
* `blocked`: `{path, reason, action:"excluded"}` sorted by (`path`, `reason`) in UTF-8 byte order; `reason` ∈ `^[a-z0-9][a-z0-9:_.+*-]{0,199}$`. Vocabulary:
  `deny:builtin`, `deny:policy`, `not-allowed`, `symlink`, `not-regular-file`, `too-large`, `reserved-name`, `unsafe-path:<why>`, `secret:<rule-id>`,
  `vanished`, `unreadable:<code>` (`<code>` is an OS error code, or `scan` when the scanner itself failed on the file), `capsule-output` (the directory that receives the new capsule, when it lies inside the source: a capsule never swallows its predecessors). A *directory* removed by a deny pattern or as capsule output is reported once as `<dir>/` (see §13.4). At most 2000 `not-allowed` entries are
  listed, followed by one summary entry `{path:"*", reason:"not-allowed:+<N>-more"}`.
* `policy.allow` / `policy.deny` are recorded exactly as the caller gave them (the built-in deny list is not copied in) and MUST compile under §13.4.
* **Counts and sizes (the same numbers in every reader and every creator).** A manifest holds at most `100000` groups, `100000` `growth` entries, `200000` `blocked` entries and `1000` probes; `policy.allow` and `policy.deny` at most `256` globs each.
  A `blocked.path` is at most `65536` characters and a json-path pointer at most `1024` (code points, as everywhere in this section). Restricted-JSON values — a probe's `equals`, a `growth` entry — nest at most `16` containers deep (the value itself is at depth 0 and no value may sit deeper than 16: a scalar inside 16 arrays is accepted, inside 17 it is refused, and an empty array may be the 17th container),
  hold at most `10000` items per array and `1000` keys per object, and their integers lie within ±2^53. A probe reads at most `67108864` bytes (64 MiB) of a restored file: a longer file fails the probe and is not read. A creator whose tree or options would exceed a cap
  refuses the **whole** capsule with `manifest-malformed` rather than write a manifest no reader accepts (the caller narrows the policy); collapsing the excess into a summary entry is done only for `not-allowed` (above).
### 13.3 Paths

A manifest `path` is valid iff all hold: non-empty · well-formed Unicode · ≤ 1024 UTF-8 bytes · **already NFC** · no leading `/` · no `\` · no control
characters (U+0000–U+001F, U+007F–U+009F) and no bidi override/isolate characters (U+202A–U+202E, U+2066–U+2069) · does not start with a drive letter
(`^[A-Za-z]:`) · every `/`-separated segment is non-empty, is not `.` or `..`, and is ≤ 255 UTF-8 bytes · the path is not `restore-report.json`
(reserved at the root for §10). At creation, on-disk names are converted to NFC (a name that is not valid UTF-8 is blocked as `unsafe-path:invalid-utf8`).

Collisions are rejected **at creation and at restore**: let `fold(p) = NFC(lowercase(p))` (Unicode default case mapping). Two files with the same `fold`,
two directories (any proper prefix of a path) with the same `fold` but different spelling, and a file whose `fold` equals a directory's `fold` are all errors
(`path-collision` at creation, `manifest-malformed` at restore). Colons are legal in names; drive-letter prefixes are not. `fold` uses the runtime's Unicode tables: a name containing code points added after the oldest supported
Unicode version (13, Python 3.10) may be judged a collision by one runtime and not by another — availability only, never integrity (the writer opens every file with `O_EXCL`, so a collision on a real file system fails the restore and overwrites nothing).

### 13.4 Glob dialect (`policy.allow`, `policy.deny`, built-in deny list)

Patterns match the NFC, `/`-separated path of a **file**, case-sensitively, segment by segment — **except the built-in deny list, which is matched against the FOLDED path** (`fold(p)`, §13.3: lower-cased, NFC) so that the
case of a credential's name never decides whether it enters a capsule (`policy.allow` / `policy.deny` stay case-sensitive: they are the owner's own words). The segment `**` matches zero or more whole segments, except a
**trailing** `**`, which matches one or more (`core/**` = everything inside `core/`). Within other segments `*` matches any run of characters (including none)
except `/`, `?` matches exactly one code point, everything else is literal; dot-files are not special (`*` matches `.env`). Refused (never guessed):
`[ ] { } \ !`, control characters, a leading or trailing `/`, empty segments, `.` or `..` segments, `**` mixed with other characters in a segment, patterns
longer than 512 characters. Evaluation order for a file: reserved/unsafe path → built-in deny → `policy.deny` → `policy.allow` (no match ⇒ `not-allowed`) → type
(symlink / non-regular file are excluded, never followed) → size → secret scan (§9). **Directory pruning:** while walking, a directory `D` is not entered and is
reported once as `D/` (`deny:builtin` / `deny:policy`) when a deny pattern matches the hypothetical file `D/<U+0001>`; its contents are never read.
The built-in deny list is the one in §7.1.

### 13.5 Creation

`policy.allow` is required and non-empty (default deny). **Size and failure containment (CAP-4).** A file larger than **256 MiB** is excluded and reported as `too-large`; a file whose scan fails (any exception, of any kind) is excluded and reported as `unreadable:scan`; an unreadable or vanished file is
excluded and reported (`unreadable:<code>`, `vanished`). **None of these ever aborts the capsule** — one pathological file must not stop the backup of everything else, and the report says exactly what was left out. A file is read at most up to
the size it reported when it was examined.
The scan (§9) covers every allowed file's bytes; `onSecret:"fail"` aborts listing only
`path`, `rule`, `line` — never text. Files are re-read while sealing and re-checked against the scanned `sha256`/size (`file-changed` otherwise), so the bytes
encrypted are the bytes scanned. Directories, empty directories, timestamps, owners, ACLs and extended attributes are **not** preserved (only regular files
and `mode & 0o777`).

### 13.6 Restore

* `destDir` MUST NOT exist or MUST be an empty directory that is not a symbolic link; nothing is ever overwritten. Plaintext is written only into a private
  staging directory next to `destDir` and renamed into place after **every** check passed; on any integrity failure the staging directory is deleted, so no
  partial plaintext remains (`destDir` never appears). A staging directory left by a killed process carries a marker and is removed by the next restore to the
  same parent.
* Restored files get `mode & 0o755 | 0o600`; restored directories `0o700`.
* **Trust anchor (normative; PAʻA finding CAP-1, hardening wave X).** `verify` and `restore` **refuse** a capsule with `owner-untrusted` unless the caller supplies the owner public key it expects
  (`expectedOwnerPub`; CLI `--owner-pub <b64u>`) — or passes the explicit opt-out `allowUntrusted: true` (CLI `--allow-untrusted`; only the boolean `true` counts). The refusal happens at the header,
  after the `capsule_id` and signature checks and before the manifest or any chunk is requested and before any key is derived. An anchor, once supplied, always wins: a different `owner_pub` is
  refused even when the opt-out is set. The `previous` chain (§8) holds the predecessor to the same anchor. The result carries `trusted = sigOk ∧ idOk ∧ ownerMatches`: **never true when the signature
  or the `capsule_id` is wrong**, even when `owner_pub` equals the expected key (that key is public, anyone can copy it into a header). Without an anchor (opt-out) `trusted` is `false`, and
  `restore-report.json` says `owner_trusted:false`: a caller that boots an agent from such files accepts that anyone may have written them. A check of `agent_ref` against a `ref_key` is **not** an
  equivalent anchor (`agent_ref` is public and can be copied into any capsule). A caller that automates restores (the Reserve) always passes its registered owner key.
* `hydrate:"project"` needs a project name (with or without the `project:` prefix) that exists in the capsule, else `project-not-found`. Only the chunk files of
  the groups being restored are requested from the storage source, each at most once.
* `restore-report.json` (§10) is written at the root of `destDir`. Added fields: `probes_skipped` (ids of probes whose file was not restored at this hydration
  level; they are neither run nor counted as failed) and `owner_trusted` (`true` iff the caller supplied the expected owner key and it matched — and the signature and id were valid; see the trust anchor above). `skipped_by_hydration` and `excluded_at_export` are in
  manifest order. `files_restored`/`bytes_restored` count files actually written.
* A **probe failure** makes the report `ok:false` (class `probe-failed` in `failures`) but the verified files are kept and the report is written — they
  authenticated; the Reserve decides what to do. Every other failure deletes everything and returns the report in memory only.

### 13.7 Deterministic mode (test vectors)

An implementation MAY accept an injected randomness source for byte-exact vectors; production code MUST use the system CSPRNG. Draw order in `create` is
fixed: `cdk(32)`, `salt(16)`, `manifest_nonce(12)`, then for each recipient in the given order — `passphrase`: `wrap_salt(16)`, `wrap_nonce(12)`;
x25519: `ephemeral_secret(32)`, `wrap_nonce(12)`; raw: `wrap_nonce(12)`. Nothing else draws randomness. The vector stream is defined in `spec/vectors/README.md`.

### 13.8 Error classes (stable identifiers)

`bad-options` · `bad-json` · `bad-encoding` · `bad-glob` · `bad-key` · `bad-recipient` · `bad-agent` · `bad-rng` · `capsule-missing` (the capsule directory itself does not exist — decided 28 Nov by sysadmin: the Node reference's class is the more informative one; implementations MUST use it) · `header-missing` · `header-malformed` ·
`unsupported-spec` · `unsupported-suite` · `unsupported-kdf` · `capsule-id-mismatch` · `signature-missing` · `signature-malformed` · `signature-invalid` ·
`owner-untrusted` · `manifest-missing` · `manifest-hash-mismatch` · `manifest-decrypt-failed` · `manifest-malformed` · `chunk-missing` · `chunk-hash-mismatch` ·
`chunk-count-mismatch` · `chunk-unexpected` · `chunk-decrypt-failed` · `chunk-length-mismatch` · `file-hash-mismatch` · `stream-length-mismatch` ·
`unexpected-entry` · `previous-mismatch` · `previous-invalid` · `wrong-key` · `project-not-found` · `dest-not-empty` · `dest-is-symlink` · `dest-not-directory` ·
`dest-unusable` · `secrets-found` · `nothing-to-capsule` · `path-collision` · `file-changed` · `exists` · `source-unreadable` · `probe-failed` · `internal-error`.

### 13.9 Cross-implementation precisions (added 28 Nov 2026 by the Python builder, after differential testing against the Node reference)

Two independent implementations (Node `capsule-core`, Python `ohcap`) were fuzzed against each other — create on random trees, hundreds of forged-but-signed
headers and manifests, every tamper class, the strict JSON parser. Everything they disagreed on is fixed here so a third implementation does not have to guess.
Each item is also logged in `docs/SPEC-NOTES.md` (B-1 …).

* **Unsafe names (§13.3 at creation).** A file whose path fails §13.3 is blocked as `unsafe-path:<why>`, `<why>` being the **first** that applies, in this order:
  `empty-path` · `ill-formed-unicode` · `path-too-long` (> 1024 bytes) · `not-nfc` · `absolute-path` · `backslash` · `control-character` (C0, DEL, C1 **and** the bidi
  override/isolate characters) · `drive-letter` · `empty-segment` · `dot-segment` · `segment-too-long` (> 255 bytes). The reserved root name is blocked as
  `reserved-name` (not `unsafe-path:…`). A name that is not valid UTF-8 is blocked as `unsafe-path:invalid-utf8` and its `path` is the parent directory path, then
  `<N-byte name>` where N is the length of the name in bytes (never a lossy rendering); such a directory is not entered. **A directory whose own name is unsafe
  *is* entered** — only denied directories and the capsule output are pruned (§13.4); each file below is judged by its own path. A too-long path is recorded in full.
* **The 2000-entry limit (§13.2).** The listed `not-allowed` entries are the 2000 smallest paths in UTF-8 byte order; the summary entry `{path:"*", reason:"not-allowed:+<N>-more"}`
  is sorted in with the rest of `blocked`.
* **Secrets in `blocked`.** `onSecret:"exclude"` records **one entry per distinct rule** that fired in the file (`secret:<rule-id>`), so a file can appear several times;
  `blocked` stays sorted by (`path`, `reason`). Rules an implementation adds beyond §9's list (`bearer-token`, `kv-secret-field`, …) are its own: byte-exact equality
  across implementations holds for trees where only the rules of §9 can fire.
* **`blocked` is report-only metadata.** Creators sort it (§13.2); readers do **not** reject another order. `path` is any well-formed text (it may be empty:
  `unsafe-path:empty-path`) and is never opened; `reason` matches its pattern; `action` is `excluded`.
* **Unknown versions.** A header whose `spec` / `suite` is absent or not the supported one is `unsupported-spec` / `unsupported-suite` (checked before the field list, so a
  future header with new fields says so). The same for a manifest whose `spec` is absent or differs.
* **Size bounds.** `chunks.count` ∈ [0, 2^40] and `manifest.bytes` ∈ [16, 2^40], else `header-malformed`; the header file is at most 1 MiB. Readers never read more than
  `manifest.bytes` + 1 bytes of `manifest.enc` (and at most 1 GiB), nor more than `chunk_size` + 17 bytes of a chunk file (the limit travels with the request to a storage source, which MAY use it; the reader enforces it either way) (no chunk file of a capsule is longer than `chunk_size` + 16): an oversized store object simply fails the
  hash check (`manifest-hash-mismatch` / `chunk-hash-mismatch`). Nothing is allocated from a size or count a manifest supplies.
* **`capsule.sig` classes (§13.1).** `signature-malformed` iff the file is not exactly 86 characters of the b64u alphabet (so: wrong length, newline, padding, other characters).
  Any other 86-character text that is not the canonical encoding of 64 bytes (non-zero trailing bits) cannot be decoded and does not verify: `signature-invalid`.
* **Restore staging (§13.6).** The private staging directory is named `.<destination name with every character outside [A-Za-z0-9_-] replaced by "_" (at most its first 96 characters, so the name stays a legal file name; creator and sweeper cut it the same way)>.ohcap-restore-<pid>-<16 hex>` next to
  `destDir`, and holds a regular file `.ohcap-staging` containing the owner's pid in decimal. The next restore **to the same destination name** removes such a directory when it is a real
  directory (never a symlink) owned by the same user, contains the marker as a regular file, and its pid names no running process **or its marker is older than a day** (pids are reused, above all
  in containers: a leftover whose pid now names some other live process must still go). A restore that is making progress refreshes the marker's modification time after each group, so only a
  restore that has been silent for a day can be mistaken for a leftover. Both implementations write and sweep this convention, so each cleans up after a killed run of the other.
* **Writer hygiene (§13.6).** The restorer never opens a path component that is empty, `.` or `..`, whatever the manifest says (a second line of defence behind §13.3).
* **Probe failures (§13.6).** Each failed probe adds `{"class":"probe-failed","message":"probe \"<id>\" did not pass"}` to `failures`, in probe order.
* **`verify` never throws for a bad capsule (CAP-11).** An object that is unreadable (a link, a directory, a FIFO, a permission error), oversized, or missing is a *classified entry in `errors`* — `chunk-hash-mismatch`,
  `manifest-hash-mismatch`, `source-unreadable` — never an exception, and that includes `capsule.json` and `capsule.sig` (an unreadable header is `header: null`, an unreadable signature leaves the capsule untrusted); only a caller's own misuse (malformed options, a malformed credential) throws.
* **Linear cost.** Validation and restore cost time proportional to the manifest: no step rescans the file list once per group (a crafted, correctly signed capsule of one-file groups must not pin a verifier).

### 13.10 Threat notes (from PAʻA's white-box review, 28 Nov 2026 — patterns, so a third implementation does not repeat them)

* **A signature authenticates a key, not a person.** An `x25519` wrap needs only the recipient's *public* key, and `capsule keygen` prints that key as something to share: anyone can build a perfectly valid, self-signed
  capsule addressed to you, holding any `core/SOUL.md`. Only the trust anchor (§13.6) tells your capsules from theirs — which is why it is mandatory, and why the opt-out is loud (CAP-1).
* **A copied public value is not a credential.** `owner_pub` and `agent_ref` are in every header; neither proves anything by being *equal to* something. `trusted` therefore requires a valid signature **and** a valid id **and** a match (CAP-8).
* **Check-then-use by name is a race (CAP-14; the same pattern broke the Reserve's tree walk and the door kit's private directories).** A path that was checked and is then opened *by name* can be swapped for a link in between. Readers
  therefore open with `O_NOFOLLOW`, refuse a link anywhere below the capsule directory they were given, and never let correctness rest on "that directory was a real directory a moment ago": the *integrity* of what is read never depends on it (every byte is hash-checked
  and authenticated), but the **verdict** must be the same in every implementation.
* **A name list is not case-aware unless you make it so (CAP-2).** `.Env`, `REF.KEY` and `Credentials.json` are what case-insensitive systems produce. The built-in deny list is matched against the folded path, has directory forms, and the scan
  recognises the kit's own prefixed recovery key (`RK1-…`) and a labelled 64-hex — so a credential's *spelling* never decides whether it enters a capsule. (A bare 64-hex is deliberately NOT a rule: the Reserve's own `session_ref`/`text_sha256` are SHA-256 values.)
* **Availability is a safety property (CAP-4).** One file that grows without bound (a visitor-fed log) must never be able to stop every backup. Limits turn into *reported exclusions*, never into aborts; the owner reads the report.
* **A reader that chooses one reading can be told which one to choose (lane B's differential).** Two bytes `FF FE` in front of ASCII text made a scanner decode the whole file as UTF-16 and see nothing; a UTF-8 BOM stopped a start-of-line rule on the first line. A scan therefore reads every plausible way — after dropping a leading byte-order mark, as UTF-8 (or Latin-1), as Latin-1 when the text is not ASCII, and as UTF-16LE and UTF-16BE when the bytes hold a NUL — and reports the union (§9). A file's head is the attacker's to write; it must never decide how the rest is read.
* **A special file is a wait, not just a refusal.** Opening a FIFO for reading blocks until someone writes to it: a capsule directory (or a source tree) holding one in place of `capsule.json` could stop `verify` for ever. Readers open without blocking and refuse what is not a regular file (`source-unreadable`) — the verdict, not a hang.

