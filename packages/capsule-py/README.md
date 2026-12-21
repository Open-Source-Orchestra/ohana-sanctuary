# `ohcap` — the Python memory-capsule implementation

An **independent** implementation of [`ohana-capsule/0.1`](../../spec/capsule-0.1.md) — *verify · restore · create* — written
from the specification and its conformance vectors, **not ported from the Node reference** (`packages/capsule-core`): the vectors, the
cross-decrypt and the tamper tests passed before any Node source was opened; it was read afterwards only to settle conventions the spec left silent
(the `unsafe-path:<why>` vocabulary, staging-directory names, one `secret:<rule>` entry per rule) — each is now written into spec §13.9.
Python ≥ 3.10, standard library + [`cryptography`](https://cryptography.io) only. Built by Open Source Orchestra: Shaka Lei Kaumaka
& the AI ʻohana (https://opensourceorchestra.org) — the code was written by machines (AI agents) and says so.

*Client-side encrypted; we cannot read it.* A capsule is an encrypted, signed, versioned snapshot of one agent's durable state,
built on the owner's machine before any network sees it. Whoever stores it sees chunk sizes, how many chunks, timing, an opaque
`agent_ref`, the owner's **public** key and which kinds of key wrap exist — not names, paths, memory or tasks.
**Lose every key and the capsule is gone:** nothing here can recover it.

Why a second implementation? Two programs that share no code and still agree byte for byte are the proof that the *spec* — not one
program's habits — is the contract. This package is that proof's second half (spec §11 items 1, 2, 3, 4, 6, 7, 8).

## Run

```
pip install --no-build-isolation ./packages/capsule-py   # stdlib + cryptography, no other dependency; needs setuptools, no network
python3 -I -m ohcap {create,verify,restore} …     # -I: ignore PYTHONPATH and the current directory

python3 -I packages/capsule-py/bin/ohcap …        # the same CLI straight from a checkout, no install
```

```
ohcap create  --src DIR --out DIR --slug S --name N --born YYYY-MM-DD [--lineage a,b,c]
              --owner-key-file F --ref-key-file F --recipient KIND:KID:VALUE …
              [--allow G]… [--deny G]… [--on-secret fail|exclude] [--seq N] [--previous ID] [--chunk-size N]
              [--growth-file F] [--probes-file F] [--json]          recipient: passphrase:KID:FILE|- · x25519:KID:<b64u public> · raw:KID:FILE
ohcap verify  DIR (--owner-pub B64U | --allow-untrusted) [--deep (--passphrase-file F|- | --key-file F | --x25519-key-file F) [--kid KID]] [--previous DIR] [--ref-key-file F] [--json]
ohcap restore DIR --dest DIR (--owner-pub B64U | --allow-untrusted) [--hydrate core|project|full] [--project NAME] (--passphrase-file F|- | --key-file F | --x25519-key-file F) [--kid KID] [--ref-key-file F] [--json]
```

**Trust anchor (spec §4, §13.6 — required).** A signature only proves *some* key signed the capsule, and `owner.pub` / the recovery *public* key are
things people share: anyone can build a perfectly valid, self-signed capsule addressed to you. So `verify` and `restore` **refuse** (`owner-untrusted`,
exit 1, at the header — before the manifest, any chunk or any key derivation is touched) unless you name the owner key you expect (`--owner-pub`, the
`owner.pub` of the agent's keys) — or say out loud that you accept the risk with `--allow-untrusted` (the result then says `UNTRUSTED`, `trusted:false`,
and `restore-report.json` has `owner_trusted:false`). A named key always wins: a capsule signed by anyone else is refused even with `--allow-untrusted`.
`trusted` is true only for a valid signature **and** a valid `capsule_id` **and** a matching owner key. The `--previous` capsule is held to the same key.
`--ref-key-file` (`agent_ref`) is *not* an anchor: the reference value is public in every header. A malformed `--owner-pub` is a usage error (exit 2).

The flags are those of the Node CLI (`capsule`), so the same command line drives both. **Secrets never go on the command line (law L2):**
passphrases and keys are read from a file with mode 0600 or from stdin (`-`); `--passphrase=…`, `--key=…`, `--password`, `--token`, … are
refused with exit 3 *before anything runs*, and the value is never echoed. Exit codes: **0** ok · **1** the operation failed (nothing
written) · **2** usage error · **3** refused by a law (secret in argv, key file readable by others, secrets found in the source).

## Library

```python
import ohcap
res = ohcap.create_capsule(src_dir="/agents/aria", out_dir="/vault/aria", agent={"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": ["shaka", "aria"]},
                           policy={"allow": list(ohcap.DEFAULT_ALLOW), "deny": ["**/*.tmp"]}, owner_secret_key=owner_pkcs8_or_seed, ref_key=ref32,
                           recipients=[ohcap.PassphraseRecipient("owner-pass-1", passphrase), ohcap.X25519Recipient("recovery-1", recovery_pub_b64u)])
ohcap.verify_capsule(dir=res.dir, expected_owner_pub=owner_pub)                                   # no key needed (shallow); the anchor is NOT optional
ohcap.verify_capsule(dir=res.dir, expected_owner_pub=owner_pub, deep=ohcap.Passphrase(passphrase))  # every chunk and file hash
ohcap.verify_capsule(dir=res.dir)                                                                  # → ok=False, owner-untrusted (… or allow_untrusted=True, loudly)
out = ohcap.restore_capsule(dir=res.dir, dest_dir="/sandbox/aria", hydrate="project", project="example.org",
                            recipient=ohcap.X25519Key(recovery_secret), expected_owner_pub=owner_pub)
out.ok, out.trusted, out.report, out.dest_dir, out.kept                                           # spec §10 report; nothing partial on failure
```

* `restore_capsule(source=…)` takes any `source(name, limit=None) -> bytes | None` over `capsule.json`, `capsule.sig`, `manifest.enc`,
  `chunks/<hex>.chunk`. Restore calls it only for the header, signature, manifest and **the chunk files the hydration level needs, each at most
  once** (a counting adapter proves it); `limit` bounds what a hostile store can make us read.
* `verify_capsule(dir=…)` of a directory that cannot be read (it does not exist, is no directory, is not listable) says `capsule-missing` (spec §13.8), as the reference does; one that exists but holds nothing says `header-missing`.
* Bad *options* raise `CapsuleError` (`err.cls` is the stable class of spec §13.8); bad *data* never raises: `ok` is false and
  `report["failures"][0]["class"]` names the first failure, in the order of the vectors README §1.4.
* Credentials (`Passphrase`, `X25519Key`, `RawKey`) never show their secret in `repr`, in errors or in reports.
* `create_capsule(rng=…)` exists **for tests and vectors only** (spec §13.7); production code passes nothing and gets `os.urandom`.

## What it proves (and how to run it)

| Claim | Test |
|---|---|
| `create` reproduces `spec/vectors/capsule-v1.json` **byte for byte** (header, id, signature, `manifest.enc`, every chunk, the random draws) | `tests/test_vectors.py` |
| Python restores Node-made capsules and Node restores Python-made ones — 3 wrap types × core / project / full, equal trees, modes and reports | `tests/test_cross_node.py` · `packages/capsule-core/test/cross-python.test.mjs` |
| Both `create`s are byte-identical on fuzzed trees (24 seeds), special files, a capsule output inside the source and a `seq`/`previous` chain; both `blocked` lists, group assignments and error classes agree | `tests/test_cross_node.py` |
| **Same verdict from both restorers (and verifiers) on correctly *signed* hostile capsules:** 137 hand-forged ones, 500 random field mutations, **every leaf × every awkward value** of a baseline header (850) and manifest (3 434, every 5th by default, all with `OHCAP_EXHAUSTIVE=1`), 50 tamper operations, 240 random bit flips, every trailing-bits variant of `capsule.sig`, 77 awkward JSON texts through both strict parsers, 42 probes | `tests/test_cross_node.py` |
| **No trust anchor, no restore:** without `expected_owner_pub` (or the explicit opt-out) `verify` / `restore` / `inspect_capsule_header` refuse at the header; a wrong anchor is refused even with the opt-out; `trusted` is never true on a bad signature or id; the same verdict from Node for 7 kinds of capsule × 6 anchor settings | `tests/test_vectors.py` (`trust` ×6, `stranger`), `tests/test_verify.py`, `tests/test_restore.py`, `tests/test_cli.py`, `tests/test_cross_node.py` |
| **Counts, sizes and text limits are the reference's, and cost is linear:** every cap of the manifest (groups, growth, blocked, probes, globs, path and pointer lengths in code points) at its last accepted and first refused value, compared with `validateManifest`; 16 000 one-file groups validate in about 8× the time of 2 000 (it was 64×); a 50-row table of text / nesting / size limits (lineage controls, `equals` depth, growth entry size, 64 MiB probe files …) run through BOTH creators and BOTH readers: the same capsule bytes or the same refusal | `tests/test_manifest_caps.py`, `tests/test_drift.py`, `tests/test_cross_node.py` |
| **The secret scan finds what the reference finds, line for line:** the 128-case corpus as bytes in its four encodings, every environment name × every value and every `key:` name × value (16 000+ lines), thousands of generated texts (seed phrases in every shape, labelled hex, the recovery key with every separator, CR / LF / CRLF), and the decoding rules; linear time on label-heavy and key-heavy text | `tests/test_scanner.py`, `tests/test_cross_node.py` |
| Wrong passphrase / key / `owner_pub` and every tamper class fail cleanly; nothing partial is left (not even after `SIGKILL`) | `tests/test_restore.py`, `tests/test_hostile.py` |
| Selective restore touches only the needed chunk files | `tests/test_restore.py` |
| No secret in any log, report or error; argv hygiene; 0600 key files | `tests/test_cli.py`, `tests/test_restore.py` |
| 10 MiB round trip, 2 000 files, every chunk-size boundary | `tests/test_restore.py` |

```
python3 -I -m pytest -q packages/capsule-py/tests      # from the repository root (the cross tests need `node`)
node tests/run-all.mjs capsule-py                      # the repo runner: row "capsule-py (pytest)"
```

## Layout

```
ohcap/   canon (restricted JCS + strict parser) · b64u · prims (HKDF/AEAD/Ed25519/X25519/scrypt via cryptography) · pathrules · globs · scanner
         header · manifest · wraps · create · engine (chunks → files) · verify · restore · source · probes · fsio · clock · cli
bin/ohcap          run from a checkout (python3 -I)
tests/             pytest; helpers/forge.py builds correctly *signed* hostile capsules; helpers/node_driver.mjs calls the Node reference
```

## Known limits

* **Unicode tables:** Python 3.10 carries Unicode 13. NFC normalisation and the case folding that detects path collisions use *those* tables;
  a character assigned after Unicode 13 is treated as having no decomposition and no case mapping here (the Node reference uses ICU's newer
  tables). Hostile-path rejection does not depend on it; collision detection for such characters might.
* **Restored files are data, never executed — but they may be executable.** Modes are kept (`mode & 0o755 | 0o600`), so a capsule from an owner you trust can carry a
  script with the executable bit. Restore into a sandbox directory (what the Reserve does), not into a live home directory.
* **The secret scan is a net, not a proof** (spec §9): the 16 normative rules (+ the extra `bearer-token`) — environment assignments, `key: value` fields of any line length, labelled 64-hex,
  seed phrases of at least twelve words (lists, JSON arrays, blank lines, a note after them), the kit's own `RK1-…` recovery key, and the vendor formats. It reads EVERY plausible
  way and reports the union (spec §9): after one leading byte-order mark is dropped, as UTF-8 (Latin-1 when invalid), also as Latin-1 when the text is not ASCII, and — when the bytes hold a NUL — as UTF-16LE and
  UTF-16BE, so a BOM, a NUL pattern or a file head in front of ASCII text hides nothing; each rule stops after 1000 findings in one reading.
  A base64-encoded or compressed token, a key with no label and a password in free prose are not recognised, and `env-secret-assignment` also fires on code such as
  `token = fetch()` (use `--on-secret exclude` or deny those paths). A bare 64-hex is a SHA-256 far more often than a key and is never flagged on its own. The allow list is the primary defence.
* Files are read whole (twice: scan, then seal) and capped at 256 MiB each — a larger file is reported as `too-large`, a file the scanner fails on as `unreadable:scan`, and neither stops the rest of the capsule (spec §13.5); restore holds about one chunk at a time.
* Resource bounds (the numbers of the reference, so both accept and refuse the same manifests): `chunks.count` and `manifest.bytes` ≤ 2⁴⁰; header ≤ 1 MiB;
  `manifest.enc` is never read beyond 1 GiB; a chunk file is read only up to `chunk_size` + 17 bytes (a longer one fails its hash check); a manifest holds at most
  100 000 groups, 100 000 `growth` entries, 200 000 `blocked` entries, 1 000 probes and 256 + 256 policy globs; a `blocked.path` is at most 65 536 and a probe
  pointer at most 1 024 characters (Unicode code points). Validation and restore cost time proportional to the manifest (never groups × files), and nothing is
  ever allocated from a size or count an attacker supplies in a manifest.
* A capsule proves **integrity and origin**, not **recency**: whoever stores it can serve an older, still-valid capsule. Freshness comes from the
  `seq` / `previous` chain and the Reserve's signed receipts. `agent_ref` can be checked only by the holder of `ref_key` (`--ref-key-file`); without it
  `verify` says so (`agent_ref_checked: false`).
* Python cannot wipe key material from memory once it has been used (strings and `bytes` are immutable and garbage-collected); keys live in the
  process only for the duration of a command, and are never written, logged or put in `argv`.
* Both scanners are held to the same text (spec §9, `spec/vectors/README.md` §2, the 128-case corpus) and compared on 16 000+ generated environment / `key: value` lines, the structured
  fuzz, the corpus as bytes in all its encodings: the same rule on the same line. They no longer differ anywhere the corpus or the differential reaches
  (the reference adopted the union of readings after this package's differential found `FF FE` hiding a secret, SPEC-NOTES X-A9), so byte-exact equality of the two `create`s holds for every tree.
* POSIX only (`dir_fd`, `O_NOFOLLOW`); Windows path semantics (reserved device names, alternate data streams) are not tested.
* No incremental capsules, no streaming restore (spec §12). Post-quantum (`ohana-capsule/0.2`) capsules are verified and OPENED here through the optional `pqcrypto`
  backend (without it: `pq-unsupported`, never a classical-only pass) but not created — the Node reference seals 0.2. Key custody is the owner's: the package never stores, escrows or
  transmits a key.

Code GPL-3.0-or-later · text CC BY-SA 4.0 · Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
