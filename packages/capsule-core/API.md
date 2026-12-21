# `@ohana/capsule-core` — API

Reference implementation (Node ≥ 22.18, ESM, **zero dependencies**: `node:crypto`, `node:fs/promises`, `node:path`, `node:test`) of
[`ohana-capsule/0.1`](../../spec/capsule-0.1.md): an agent's durable state as an **encrypted, signed, versioned directory of immutable files**.
The spec (including §13, the precisions) is the contract; if this code and the spec disagree, the code is the bug.

*Client-side encrypted; we cannot read it.* Whoever stores a capsule sees: chunk sizes, how many chunks, timing, an opaque `agent_ref`, the owner's **public** key,
which kinds of key wrap exist. They cannot read names, paths, memory or tasks. Lose every key and the capsule is gone — nothing here can recover it.

```js
import * as cc from '../../capsule-core/src/index.mjs';        // relative import; no npm workspace
```

## Quick start

```js
const owner = cc.generateOwnerKeys();                 // { publicKey: b64u, secretKey: KeyObject, exportSecretPkcs8() }
const recovery = cc.generateX25519();
const refKey = crypto.randomBytes(32);                // only the owner holds it; agent_ref = HMAC(refKey, slug)

const made = await cc.createCapsule({
  srcDir: '/agents/aria', outDir: '/vault/aria',      // capsule is written to /vault/aria/<capsule_id>/
  agent: { slug: 'aria', name: 'Aria', born: '2026-11-28', lineage: ['shaka', 'sysadmin', 'aria'] },
  policy: { allow: cc.DEFAULT_ALLOW, deny: ['**/*.tmp'] },        // default deny: only `allow` enters the capsule
  recipients: [{ type: 'passphrase', kid: 'owner-pass-1', passphrase }, { type: 'x25519', kid: 'recovery-1', publicKey: recovery.publicKey }],
  ownerSecretKey: owner.secretKey, refKey, seq: 1, previous: null,
  probes: [{ id: 'identity', kind: 'file-contains', path: 'core/SOUL.md', needle: 'Aria' }],
});

await cc.verifyCapsule({ dir: made.dir, expectedOwnerPub: owner.publicKey });                       // no decryption key needed, but the OWNER key is required (trust anchor)
await cc.verifyCapsule({ dir: made.dir, expectedOwnerPub: owner.publicKey, deep: { recipient: { type: 'passphrase', passphrase } } });  // every chunk + file hash
const res = await cc.restoreCapsule({ dir: made.dir, destDir: '/sandbox/aria', hydrate: 'project', project: 'example.org',
  recipient: { type: 'x25519', secretKey: recovery.secretKey }, expectedOwnerPub: owner.publicKey });
// res.ok · res.report (spec §10) · res.destDir (null on failure) · res.kept
```

## Functions

### `canonicalize(value) → Buffer`
RFC 8785 (JCS), **restricted** (spec §1): integers only (|n| ≤ 2^53, no `-0`), ASCII keys sorted by code unit, UTF-8, no whitespace, no lone surrogates.
Throws `CapsuleError('bad-json')` on floats, NaN/Infinity, non-ASCII keys, `undefined`, non-plain objects (Date, Map, Buffer…), symbol keys, nesting > 64.
A JS object cannot carry duplicate keys, so duplicate-key refusal lives in the parser: **`parseStrict(textOrBytes)`** (BOM, duplicate keys, floats, non-ASCII keys, raw control characters,
lone surrogates, trailing data are refused; `__proto__` is an ordinary key), **`parseCanonical(bytes)`** (parse + require the bytes to already be canonical) and
**`canonicalizeJsonText(text)`**.

### `b64u.encode(buf) / b64u.decode(str) / b64u.decodeFixed(str, n)`
base64url, no padding. Decoding is strict (canonical form only). `ctEqual(a, b)` is the timing-safe comparison used for every hash/id/key check.

### Keys
| function | |
|---|---|
| `generateOwnerKeys({ pq? })` | Ed25519 → `{ publicKey: b64u(32), secretKey: KeyObject, exportSecretPkcs8(): Buffer }`; `{ pq: true }` → the hybrid owner (0.2): `{ alg, publicKey: owner_id, keys: { ed25519_pub, mldsa65_pub }, secretKey: HybridSigningKey, exportSecretPkcs8(): { ed25519, mldsa65 } }` |
| `generateHybridRecipient()` / `loadHybridRecipientKey({ x25519, mlkem768 })` / `loadHybridOwnerKey({ ed25519, mldsa65 })` / `hybridOwnerFromSeeds` / `hybridRecipientFromSeeds` | the 0.2 bundles (X25519 + ML-KEM-768 recipient · Ed25519 + ML-DSA-65 owner); `ownerIdOf(bundle)` · `recipientKidOf(bundle)` · `pqAvailable()` · `MLKEM` · `MLDSA` · `HYBRID_WRAP_TYPE` · `HYBRID_SIG_ALG` |
| `loadOwnerSecretKey(pkcs8)` | PKCS#8 DER or PEM → Ed25519 private `KeyObject` (`CapsuleError('bad-key')` otherwise) |
| `ownerKeyFromSeed(seed32)` | deterministic Ed25519 key (RFC 8032) — derivation, vectors |
| `generateX25519()` / `loadX25519SecretKey(pkcs8)` / `x25519KeyFromSecret(secret32)` | recovery/recipient keys |
| `publicKeyOf(keyObject)` | `b64u(32)` of an Ed25519/X25519 key — or the `owner_id` (`"oid1:"` + b64u(sha256(bundle)), 48 chars) of a HybridSigningKey; `isOwnerId(s)` · `ownerIdBytes(s)` · `OWNER_ID_PREFIX` tell the shapes apart |
| `ed25519PublicKeyObject(b64u)` / `x25519PublicKeyObject(b64u)` | public `KeyObject` from raw bytes |
| `signDetached(secretKey, message) / verifyDetached(pub, message, sigB64u) / verifyDetachedDetail(pub, …)` | Ed25519 with b64u I/O (receipts use these) — or, with a HybridSigningKey / an owner bundle `{ ed25519_pub, mldsa65_pub }`, the hybrid Ed25519 ‖ ML-DSA-65 signature (4498 chars; `verifyDetachedDetail` names each half, `ok` only when BOTH verify — law L26) |
| `refKeyFor(slug, refKeyBuffer) → string` | `agent_ref = b64u(HMAC-SHA256(refKey, "ohana-agent:" ‖ slug)[0:16])` |

### `scanForSecrets(textOrBuffer, { path? }) → [{ rule, line, path? }]`
The 16 rules of spec §9 (`RULE_IDS`: the 14 of the original list plus `kv-secret-field` and `recovery-key`, the kit's own prefixed `RK1-…` recovery key; a bare 64-hex is a key only by its label) and one extra (`bearer-token`; `EXTRA_RULE_IDS`). **Never returns, logs or throws the secret text** — only the rule id and the 1-based line.
`path`, if given, is copied into each finding. Bytes are scanned as the UNION of every reading (spec §9): after a leading byte-order mark is dropped, UTF-8 (Latin-1 if invalid), Latin-1 too when the UTF-8 text is not ASCII, and UTF-16LE and UTF-16BE when the bytes hold a NUL — what ANY reading shows is reported (a BOM in front of ASCII hides nothing); a string is its own reading. Linear time, memory bounded by the text (no per-line tables). It is a heuristic net: it names what it can recognise — not base64-encoded or compressed content, not an unlabeled key in prose — and proves nothing about the rest.
Conformance corpus: [`spec/vectors/secrets.json`](../../spec/vectors/secrets.json).

### `createCapsule(options) → { capsuleId, dir, header, report }`
| option | |
|---|---|
| `srcDir`, `outDir` | source directory (never modified) and the parent that receives `<capsule_id>/` (written to a temp directory and renamed: all or nothing) |
| `agent` | `{ slug, name, born: 'YYYY-MM-DD', lineage: string[] }` — `slug` matches `^[a-z0-9][a-z0-9._-]{0,63}$` |
| `policy` | `{ allow: string[], deny?: string[] }` — **allow is required** (default deny). Glob dialect: spec §13.4. The built-in deny list (`BUILTIN_DENY`: `.env*`, `*.pem`, `*.key`, `id_rsa*`, `.ssh/`, `.git/`, `node_modules/`, `*.sqlite-wal`, `vault/`, `credentials*`, `.netrc`, `*.keystore`, the directory forms `.env*/`, `credentials*/`, `secrets/` and the suffix forms `*.key.*`, `*.pem.*`) always wins and is matched **case-insensitively** — `isBuiltinDenied(path)` is the one check for consumers |
| `onSecret` | `'fail'` (default: refuse, list `path: rule@line` for every offending file, write nothing) · `'exclude'` (drop the file, record `secret:<rule>` in `blocked`) |
| `recipients` | ≥ 1, unique `kid`s: `{type:'passphrase',kid,passphrase}` · `{type:'x25519',kid,publicKey:b64u}` · `{type:'raw',kid,key:Buffer(32)}`. Passphrases are NFC-normalized, then scrypt (N=32768, r=8, p=1) |
| `ownerSecretKey`, `refKey` | Ed25519 private `KeyObject`; 32-byte Buffer |
| `seq`, `previous` | version number (≥ 1) and the previous `capsule_id` (`null` iff `seq` is 1) |
| `growth`, `probes` | growth events `{t,type,ref,hash}` and restore probes (`file-contains` · `file-sha256` · `json-path`) — validated; a probe's `path` must be in the capsule |
| `now`, `chunkSize` | `Date`/ms/ISO string/function (default now; stored with second precision) · bytes per chunk, default `262144`, range 16..2^28 |
| `rng` | **tests and vectors only**: `(n) => Buffer(n)` for CDK, salt, manifest nonce, wrap salts/nonces, ephemeral X25519 secret, in the order of spec §13.7. Production code never passes it; the default is `crypto.randomBytes` |

`report = { included:[{path,bytes,group}], blocked:[{path,reason,action}], chunks:N, warnings:[…] }` (`warnings` may hold `no-core-files`).
Refusals (all `CapsuleError`): `secrets-found` (has `.findings` = `[{path,rule,line}]`) · `nothing-to-capsule` · `path-collision` (case/Unicode folding, incl. directories) ·
`file-changed` (a file changed between scan and seal) · `bad-options` / `bad-recipient` / `bad-glob` / `bad-agent`. Symlinks are never followed; non-regular files are excluded.

### `verifyCapsule({ dir, expectedOwnerPub, allowUntrusted?, acceptLegacy?, deep?, previousDir? }) → { ok, errors, header, capsuleId, trusted, deep, sig_alg, legacy }`

> **Trust anchor (required), typed by its shape.** Pass the owner identity you expect (`expectedOwnerPub`): an Ed25519 `owner_pub` (b64u or 32 bytes — anchors 0.1 capsules only), an `owner_id` (`"oid1:…"` — anchors 0.2 capsules only; the ML-DSA half is always consulted), or the owner bundle `{ ed25519_pub, mldsa65_pub }` (both; a 0.1 capsule of the same owner sealed before the upgrade is reported `legacy: true` — refused when `acceptLegacy: false`). A private key is never an anchor; junk is `bad-options`. Without an anchor — and without the explicit opt-out `allowUntrusted: true` (only the boolean counts) —
> verify, restore and `inspectCapsuleHeader` **refuse with `owner-untrusted`**, before any manifest or chunk is touched. Anyone who knows your *public* recovery key can build a valid, self-signed capsule addressed
> to you (a planted `SOUL.md`); only the owner key tells yours from theirs. An anchor, once given, always wins (a mismatch is refused even with the opt-out). `trusted = sigOk ∧ idOk ∧ ownerMatches` — never true when the signature
> or id is wrong. The Reserve always passes its registered owner key. `agent_ref`/`ref_key` is **not** an equivalent anchor (public, copyable).
Shallow (no key): directory contents · header canonical + shape · `capsule_id` · signature · optional trusted owner key · `manifest.enc` size/hash · every chunk file name = SHA-256 of its bytes · chunk count ·
the `previous` chain when `previousDir` is given. `deep: { recipient }` (key): opens the manifest, authenticates every chunk (tag + AAD + exact plaintext length), checks every file's SHA-256 and that no chunk is unlisted.
Never throws for a bad capsule and never waits on one — every problem is `{ class, message }` in `errors` (the *set* of classes is stable; see the table): a link, a directory or a FIFO in place of `capsule.json`, `capsule.sig` or `manifest.enc` is `source-unreadable` + `unexpected-entry`. `trusted` is `true` only when `expectedOwnerPub` was given **and** matched:
a capsule signed by an unknown key is *valid but untrusted* — never restore it as "ours".

### `inspectCapsuleHeader({ dir | source, expectedOwnerPub, allowUntrusted? }) → { ok, errors, header, capsuleId, trusted }`
Header-only check for storage adapters: reads just `capsule.json` and `capsule.sig`.

### `restoreCapsule(options) → { ok, report, destDir, kept, trusted }`
| option | |
|---|---|
| `dir` / `source` | capsule directory, or `source = async (relPath) => Buffer \| null` over the object names `capsule.json`, `capsule.sig`, `manifest.enc`, `chunks/<hex>.chunk`. **Restore calls `source` only for the header, signature, manifest and the chunk files the hydration level needs, each at most once** (a counting adapter proves it) |
| `destDir` | must not exist, or be an **empty** directory that is not a symlink. Never overwritten, never merged |
| `recipient` | `{type:'passphrase',passphrase}` · `{type:'x25519',secretKey: KeyObject \| PKCS8}` · `{type:'raw',key}`, each with optional `kid` (every matching wrap is tried) |
| `hydrate` | `'core'` (default) · `'project'` + `project: 'example.org'` (or `'project:example.org'`) · `'full'` — decrypts only the groups needed |
| `expectedOwnerPub`, `allowUntrusted`, `acceptLegacy`, `now` | **the trust anchor** (typed by shape, as in `verifyCapsule`): refuse a capsule from any other owner; with neither an anchor nor `allowUntrusted:true` the restore is refused (`owner-untrusted`) · `acceptLegacy: false` refuses a 0.1 capsule matched only by a bundle's Ed25519 half · clock for the report timestamps |

Plaintext is written to a private staging directory beside `destDir` and renamed into place only after every check passed. **Any integrity failure deletes the staging directory** (no partial plaintext; `destDir` never
appears) and returns `{ ok:false, report, destDir:null, kept:false }` with `report.failures[0].class` set. The one exception is a failed **probe**: the files authenticated, so they are kept
(`{ ok:false, kept:true }`, `report.failures` has `probe-failed`) and the caller decides. Bad *options* throw (`bad-options`); bad *data* never throws.
`report` is spec §10 exactly (`spec, capsule_id, hydrate, project, started, finished, files_total, files_restored, bytes_restored, skipped_by_hydration, excluded_at_export, failures, probes, probes_skipped, owner_trusted, ok`)
and is also written to `<destDir>/restore-report.json` (canonical JSON). Restored files are **data**: nothing is ever imported or executed; modes become `mode & 0o755 | 0o600`.

### Storage-adapter helpers
`fsSource(dir)` (the default source; refuses symlinks) · `listCapsuleFiles(dir) → ['capsule.json','capsule.sig','manifest.enc','chunks/<hex>.chunk', …]` (what to copy) · `chunkObjectName(hex)`.

### Other exports
`SPEC`, `SUITE`, `SCRYPT`, `DEFAULT_CHUNK_SIZE`, `HYDRATION`, `BUILTIN_DENY`, `DEFAULT_ALLOW`, `RULE_IDS`, `EXTRA_RULE_IDS`, `matchGlob(pattern, path)`, `CapsuleError` (`err.class` = stable identifier).

## Error classes (stable)

| area | classes |
|---|---|
| caller | `bad-options` · `bad-json` · `bad-encoding` · `bad-glob` · `bad-key` · `bad-recipient` · `bad-agent` · `bad-rng` |
| header | `header-missing` · `header-malformed` · `unsupported-spec` · `unsupported-suite` · `unsupported-kdf` · `capsule-id-mismatch` · `signature-missing` · `signature-malformed` · `signature-invalid` · `owner-untrusted` · `pq-unsupported` (a 0.2 capsule on a runtime without ML-KEM-768 / ML-DSA-65: never judged by its classical half) |
| manifest | `manifest-missing` · `manifest-hash-mismatch` · `manifest-decrypt-failed` · `manifest-malformed` |
| chunks / files | `chunk-missing` · `chunk-hash-mismatch` · `chunk-count-mismatch` · `chunk-unexpected` · `chunk-decrypt-failed` · `chunk-length-mismatch` · `file-hash-mismatch` · `stream-length-mismatch` · `unexpected-entry` |
| keys | `wrong-key` (one uniform message for every cause: wrong passphrase, wrong key, wrong kid) |
| chain | `previous-mismatch` · `previous-invalid` |
| restore | `project-not-found` · `dest-not-empty` · `dest-is-symlink` · `dest-not-directory` · `dest-unusable` · `probe-failed` · `source-unreadable` |
| create | `secrets-found` · `nothing-to-capsule` · `path-collision` · `file-changed` · `exists` |
| other | `internal-error` (a non-capsule exception; its message carries only a code, never user data) |

Messages never contain passphrases, keys, plaintext, or the text that matched a secret rule — only paths, rule ids, counts and line numbers.

## CLI — `bin/capsule.mjs`

```
capsule keygen <outDir>                                   owner.key, recovery.key, ref.key (mode 0600) + owner.pub, recovery.pub; prints the PUBLIC keys
capsule scan <dir> [--all] [--allow G]… [--deny G]… [--json]
capsule create --src DIR --out DIR --slug S --name N --born YYYY-MM-DD [--lineage a,b,c]
               --owner-key-file F --ref-key-file F --recipient KIND:KID:VALUE …
               [--allow G]… [--deny G]… [--on-secret fail|exclude] [--seq N] [--previous ID] [--chunk-size N] [--growth-file F] [--probes-file F] [--json]
capsule verify <dir> [--deep (--passphrase-file F|- | --key-file F | --x25519-key-file F) [--kid KID]] (--owner-pub B64U | --allow-untrusted) [--previous DIR] [--json]
capsule restore <dir> --dest DIR [--hydrate core|project|full] [--project NAME] (--passphrase-file F|- | --key-file F | --x25519-key-file F) [--kid KID] (--owner-pub B64U | --allow-untrusted) [--json]
```
`--recipient`: `passphrase:KID:FILE|-` · `x25519:KID:<b64u public key>` (public, so it may be on the command line) · `raw:KID:FILE`.
Raw key files hold 32 raw bytes, 64 hex characters, or 43 base64url characters.

**Secrets never go on the command line (law L2).** Passphrases and keys are read from a **file with mode 0600** (looser ⇒ exit 3) or from **stdin** with `-` (one secret per run; one trailing line break is stripped).
Any `--passphrase=…`, `--key=…` (or `--password`, `--secret`, `--token`, `--seed`, `--mnemonic`, `--private-key`, `--owner-key`, `--ref-key`, … in `--opt=value` or `--opt value` form) is **refused with exit 3 and a message, before anything runs**;
the value is never echoed, and neither is the name of a file given for a secret (it may be a pasted secret). File names printed by the CLI are escaped so a hostile name cannot repaint a terminal.

**Trust anchor:** `verify` and `restore` need `--owner-pub <b64u>` (the owner public key that `capsule keygen` prints; it is public) or, knowing the risk, `--allow-untrusted`. Without either they exit **1** with
`owner-untrusted` and a hint; with `--allow-untrusted` they succeed but print `UNTRUSTED` (and `owner_trusted:false` in the report). A different owner key is refused even with `--allow-untrusted`.

Exit codes: **0** ok · **1** the operation failed (verify/restore/crypto; nothing written) · **2** usage error · **3** refused by a law (secret in argv, key file readable by others, secrets found in the source, overwrite of keys).

## Layout and what is written

```
<capsule_id>/capsule.json   canonical JSON header (public)
            capsule.sig     86 characters, b64u Ed25519 signature
            manifest.enc    AES-256-GCM(manifest)
            chunks/<sha256 of the file>.chunk
```
Only regular files and `mode & 0o777` are carried. Empty directories, timestamps, owners, ACLs and extended attributes are not. Paths are NFC; names that collide after case/Unicode folding are refused at creation and at restore.
Windows path semantics (reserved device names, alternate data streams) are not tested.

## Known limits (named so nobody assumes)

* The scanner recognises 14 + 2 families of secret; a key with no label, a base64-encoded token, or a password in free prose is not recognised. The allow list is the primary defence; the scan is a second net.
* A copy of ciphertext that was already stored somewhere cannot be recalled by deleting the capsule.
* Files are read whole (twice: scan, then seal) and capped at **256 MiB** each (`DEFAULT_MAX_FILE_BYTES`; a larger file is reported as `too-large` in `blocked`, a file whose scan fails as `unreadable:scan` — neither aborts the capsule); memory use is about one file plus its decoded text, and one chunk at a time on restore.
* `createCapsule` writes to a temporary `.capsule-tmp-*` directory inside `outDir` and renames it; a process killed mid-create can leave one behind. It holds ciphertext only (no plaintext, no key) and is safe to delete.
* The directory that receives a new capsule is never swallowed by the next one when it lies inside the source (reported as `capsule-output`); `srcDir` itself may be a symlink, entries inside it never are followed.
* No incremental capsules, no server-side search, no credential vault (spec §12). Post-quantum wraps and signatures: `ohana-capsule/0.2` (`spec/capsule-0.2.md`, `docs/PQ.md`) — hybrid classical + NIST FIPS 203/204, both halves always.
* A capsule proves **integrity and origin**, not **recency**: whoever stores it can serve an older, still-valid capsule. Freshness comes from the `seq` / `previous` chain and the Reserve's signed receipts, which decide which capsule is current.
* Key custody is the owner's: the package never stores, escrows or transmits a key.

## Development

```
node --test packages/capsule-core/test/*.test.mjs       # the suite (offline, a few tens of seconds)
node tests/run-all.mjs capsule-core                     # same, via the repo runner
node packages/capsule-core/tools/vectors.mjs --write    # regenerate spec/vectors/capsule-v1.json (a test fails if it drifts)
python3 -I packages/capsule-core/tools/crosscheck.py    # independent re-derivation of the vectors with hashlib/cryptography
```
Tests that need a hostile-but-correctly-signed capsule use `src/seal.mjs` (`validate:false`), which is internal and not exported. Deterministic randomness exists only in `tools/` and `test/`.
