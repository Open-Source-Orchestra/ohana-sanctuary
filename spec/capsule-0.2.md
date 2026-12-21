# `ohana-capsule/0.2` — the Memory Capsule, post-quantum ready

**Status:** draft v0.2 · 21 Dec 2026 (rev. 2 the same day, after PAʻA's review: `owner_id` prefix, typed anchors, `acceptLegacy`, the key-file encodings, foreign vectors) · text CC BY-SA 4.0 · reference code GPL-3.0-or-later · MUST/SHOULD per RFC 2119.
A **delta over [`capsule-0.1.md`](capsule-0.1.md)**: everything not named here is unchanged, including §13 of 0.1 (precisions, error classes, threat notes).
Three implementations read it — Node (`packages/capsule-core`, the reference, creates and opens), Python (`packages/capsule-py`, opens and verifies; the
post-quantum half through an optional backend), the browser (`site/js/capsule-web.mjs`, over WebCrypto's ML-KEM-768 / ML-DSA-65 where the browser has them).
All three MUST pass the known-answer vectors of `spec/vectors/capsule-0.2/`. If an implementation and this document disagree, **this document is right.**

Honest words (law L6 · L26): a 0.2 capsule is **post-quantum ready — hybrid classical + NIST FIPS 203/204**. Not "quantum-proof", not "completely safe":
ML-KEM and ML-DSA are young standards; the hybrid exists so that the classical half still holds if they fall, and the classical half is what a
quantum computer is expected to break — so BOTH are always present and BOTH must hold. The threat model is in `docs/PQ.md`.

## 0 · What changes, in one table

| primitive in 0.1 | quantum status | in 0.2 |
|---|---|---|
| AES-256-GCM data encryption (chunks, manifest) | fine (Grover: 256 → 128 bits) | **unchanged**, byte for byte, including the HKDF labels `ohana-capsule/0.1/chunk/<i>` and `ohana-capsule/0.1/manifest` |
| scrypt passphrase wrap · `raw` wrap | fine (symmetric) | **unchanged**, byte for byte (AAD `"ohana-capsule/0.1/wrap" ‖ kid`) |
| `x25519` key wrap | broken by Shor | **new type `hybrid-x25519-mlkem768`** (§3): X25519 **and** ML-KEM-768 into one HKDF; unwrap needs both secrets. A hybrid owner MUST NOT write an `x25519` wrap (§3.4) |
| Ed25519 signatures (`capsule.sig`) | broken by Shor | **`sig_alg: "hybrid-ed25519-mldsa65"`** (§6): Ed25519 **and** ML-DSA-65 over the same bytes; a verifier accepts only when **both** verify |
| `owner_pub` (one key) | — | **the owner bundle** `owner: { ed25519_pub, mldsa65_pub }` and **`owner_id`** = `"oid1:"` ‖ b64u(SHA-256(canonical(bundle))) (§2; the prefix keeps an identity from ever looking like a key) |
| SHA-256, capsule_id, chunk names | fine | unchanged construction; `capsule_aad` and the signature prefix carry the 0.2 spec string (§5) |

## 1 · Notation and new primitives (suite `oc1`, unchanged name)

| Item | Definition |
|---|---|
| `ML-KEM-768` | NIST FIPS 203 (Aug 2024). Public key 1184 bytes, ciphertext 1088 bytes, shared secret 32 bytes, seed `d ‖ z` 64 bytes. `Encaps(ek) → (K, c)`, `Decaps(dk, c) → K`; a ciphertext made for another key yields a *different* K (implicit rejection), never an error |
| `ML-DSA-65` | NIST FIPS 204 (Aug 2024), **pure** ML-DSA with the **empty context string** (Algorithm 2/3 with `ctx = ""`), hedged signing. Public key 1952 bytes, signature 3309 bytes, seed ξ 32 bytes |
| `b64u`, `hex`, `be64`, `SHA256`, `HKDF`, `AEAD`, `scrypt`, `X25519`, canonical JSON | as in 0.1 §1 |

Implementations MUST reject unknown `spec` values; `ohana-capsule/0.1` and `ohana-capsule/0.2` are the known ones. An implementation that lacks ML-KEM-768 or
ML-DSA-65 at run time MUST refuse a 0.2 capsule with the error class **`pq-unsupported`** (§8) — it MUST NOT verify or open it by its classical half alone.

## 2 · Keys and identities

* **Owner bundle** — `{ "ed25519_pub": b64u(32), "mldsa65_pub": b64u(1952) }`, exactly these two keys. Its canonical form is RFC 8785 JCS as in 0.1 §1
  (`{"ed25519_pub":"…","mldsa65_pub":"…"}`, no whitespace).
  **`owner_id = "oid1:" ‖ b64u(SHA256(canonical(bundle)))`** — a 48-character string that stands wherever a 0.1 `owner_pub` stood: in a registry, as a trust anchor, as a
  receipt's `signer`. The prefix is normative (PAʻA PQ-1, 21 Dec 2026): a bare 43-character digest has the same shape as an Ed25519 public key, and a verifier handed a
  string could not tell "the identity of a hybrid owner" from "a classical owner_pub" — it would then accept a classical artifact under a hybrid identity. With the prefix
  **every string anchor is typed by its shape** (§9). In `capsule_aad` (§5) the 32 digest bytes are used, never the prefix. A header whose `owner_id` lacks the prefix,
  or whose digest is not canonical base64url, is `header-malformed`.
* **Recipient bundle** — `{ "x25519_pub": b64u(32), "mlkem768_pub": b64u(1184) }`. Its **kid** is `hex(SHA256(canonical(bundle)))` (64 lowercase hex, a legal wrap `kid`);
  a creator MAY use any legal `kid` instead.
* **Secret halves** — stored as two PKCS#8 files each. For ML-KEM-768 and ML-DSA-65 the kit **MUST write OpenSSL 3.5's default `seed ‖ expanded key`** encoding
  (`ml-kem.output_formats=seed-priv` / `ml-dsa.output_formats=seed-priv`; draft-ietf-lamps-kyber-certificates / -dilithium-certificates `PrivateKey ::= CHOICE { seed [0] OCTET STRING,
  expandedKey OCTET STRING, both SEQUENCE { seed, expandedKey } }` — the `both` branch; ML-KEM-768: 30-byte header, 64-byte seed, 4 bytes of DER tagging, 2400-byte expanded key = 2498
  bytes; ML-DSA-65: 30 + 32 + 4 + 4032 = 4098 bytes). Why `both` and not seed-only: a reader without a keygen-from-seed primitive (Python's `pqcrypto`, PQClean) can only use the expanded
  key, a reader whose API imports seeds only (WebCrypto `raw-seed`) can only use the seed — the `both` form is the one every reader opens. Readers **MUST accept** the `seed`-only and
  `expandedKey`-only encodings as well, or refuse them **out loud** (`bad-key`, naming the missing half) — never guess: Node (`node:crypto`) imports all three; Python opens `both` and
  `expandedKey`, and says why not `seed`; the browser opens `both` and `seed` (deriving the public ML-KEM key from the expanded key when present) and says why not `expandedKey`. The
  known-answer vectors carry one key in the three encodings (`keys.recipient_mlkem768_pkcs8_encodings`, §7).
* **CDK**, **`agent_ref`**, **`ref_key`** — as in 0.1 §2.

## 3 · The hybrid wrap `hybrid-x25519-mlkem768`

Given the recipient bundle `(R, kem_pub)`:

1. ephemeral X25519 keypair `(e, E)`; `ss_x25519 = X25519(e, R)` (an all-zero result is refused, as in 0.1);
2. `(ss_mlkem, kem_ct) = ML-KEM-768.Encaps(kem_pub)`;
3. `KEK = HKDF(ss_x25519 ‖ ss_mlkem ‖ E ‖ kem_ct ‖ R ‖ kem_pub, "ohana-capsule/0.2/wrap/hybrid", 32)` — both shared secrets, both ciphertext-side values and both
   recipient public keys are bound into the key;
4. `ct = AEAD(KEK, nonce, aad = "ohana-capsule/0.2/wrap" ‖ kid_utf8, CDK)` (48 bytes);
5. record `{ "kid", "type": "hybrid-x25519-mlkem768", "eph": b64u(E), "kem_ct": b64u(kem_ct), "nonce": b64u(12), "ct": b64u(48) }` — exactly these six fields.

**Unwrap** needs the X25519 secret **and** the ML-KEM-768 secret — `ss_x25519 = X25519(r, E)`, `ss_mlkem = Decaps(dk, kem_ct)`, the same HKDF, the same AEAD. A wrong,
foreign or *half-right* key (one correct half, one not) is `wrong-key` — the AEAD tag decides, never a KEM error.

3.4 **Where the type may appear.** Only in a 0.2 header (a hybrid wrap in a 0.1 header is `header-malformed`). **A hybrid owner MUST NOT write an `x25519` wrap**
(law L26 i): the reference refuses the recipient with `bad-recipient`. A hybrid wrap for a classical (0.1, Ed25519) owner is refused with `bad-options` — the hybrid wrap needs
the 0.2 header a hybrid owner produces. `passphrase` and `raw` wraps are allowed in both formats, unchanged.

3.5 **Randomness.** The draw order of 0.1 §13.7 gains: hybrid → `ephemeral_secret(32)`, `wrap_nonce(12)`. The ML-KEM encapsulation's randomness comes from the
platform (`node:crypto`, WebCrypto) and is **not** drawn from the test rng — hence known-answer vectors (§7).

## 4 · Public header `capsule.json`

```json
{
  "spec": "ohana-capsule/0.2",
  "suite": "oc1",
  "created": "2026-12-21T08:00:00Z", "seq": 1, "previous": null,
  "agent_ref": "<b64u 16>",
  "sig_alg": "hybrid-ed25519-mldsa65",
  "owner": { "ed25519_pub": "<b64u 32>", "mldsa65_pub": "<b64u 1952>" },
  "owner_id": "oid1:<b64u 32 = sha256(canonical(owner))>",
  "salt": "<b64u 16>", "chunk_size": 262144, "chunks": { "count": 3 },
  "manifest": { "nonce": "<b64u 12>", "bytes": 1893, "ct_sha256": "<hex>" },
  "wrapped_keys": [ { "kid": "owner-hybrid-1", "type": "hybrid-x25519-mlkem768", "eph": "<b64u 32>", "kem_ct": "<b64u 1088>", "nonce": "<b64u 12>", "ct": "<b64u 48>" } ],
  "hydration": ["core", "project", "full"],
  "capsule_id": "<hex sha256>"
}
```

* Exactly the fields of 0.1 §3 **minus `owner_pub`, plus `sig_alg`, `owner`, `owner_id`**. `sig_alg` MUST be `hybrid-ed25519-mldsa65` (a 0.2 header that is not hybrid-signed
  is `header-malformed`). `owner_id` MUST equal the SHA-256 of the bundle (`header-malformed` otherwise). `wrapped_keys` MAY mix the four types.
* The **manifest's `spec`** names the header's spec (`ohana-capsule/0.2`); a mismatch is `unsupported-spec`. The manifest's body is unchanged.
* `capsule_id` as in 0.1 §3.

## 5 · The data layer

* `capsule_aad = SHA256("ohana-capsule/0.2" ‖ salt_bytes ‖ owner_id_bytes ‖ be64(seq))` — the header's own spec string and the 32 digest bytes of `owner_id` (after the
  `oid1:` prefix) take the place of 0.1's spec string and `owner_pub`.
* Chunk keys, nonces, AADs, the manifest key and AAD: **as in 0.1 §5–§6**, with the 0.1 HKDF labels (the data layer is the same code in every implementation).

## 6 · Signature `capsule.sig`

`message = "ohana-capsule/0.2/sig\n" ‖ canonical(header including capsule_id)`.
`capsule.sig = b64u( Ed25519.Sign(owner_ed25519_sk, message) ‖ ML-DSA-65.Sign(owner_mldsa65_sk, message) )` — 64 ‖ 3309 = 3373 bytes, **exactly 4498 characters**, no newline.

A verifier MUST (1) recompute `capsule_id`, (2) check it, (3) verify the **Ed25519 half under `owner.ed25519_pub` AND the ML-DSA-65 half under `owner.mldsa65_pub`** — **one
failing half makes the signature `signature-invalid`** — and (4) compare the owner with its trusted anchor (0.1 §4 step 4, §13.6, unchanged in spirit; §9 below for the anchor forms).
A file that is not exactly 4498 base64url characters is `signature-malformed`. A verifier without ML-DSA-65 reports `pq-unsupported` and is never `trusted`.

## 7 · Conformance — known-answer vectors

`spec/vectors/capsule-0.2/kat-capsule.json` and `kat-signature.json` are produced **once** by `packages/capsule-core/tools/pq-vectors.mjs --write` and committed. Every key derives
from a public label (`SHA256("ohana-capsule/0.2/vectors/v1/<role>")`) — nothing in them protects anything.

Why not byte-exact regeneration, as `capsule-v1.json`: ML-KEM encapsulation and hedged ML-DSA signing draw inside OpenSSL / WebCrypto with no injection point, so `kem_ct`, the
hybrid wrap's `ct`, `capsule.sig` and `capsule_id` differ between two runs with the same inputs. Everything else — CDK, salt, manifest nonce, the ephemeral X25519 secret, the wrap
nonces, the manifest, every chunk, the passphrase wrap — is drawn from the sha256-ctr stream of `spec/vectors/README.md` §1.1 and IS reproduced byte for byte
(`pq-vectors.mjs --check`). This is how FIPS 203/204 KATs work: fixed inputs, outputs produced once, verified from then on.

An implementation conforms when it: verifies the KAT capsule (both halves; `trusted` under the `owner_id` anchor and under the bundle anchor; `owner-untrusted` under the Ed25519 half
alone); unwraps and restores it with the hybrid recipient (and with the passphrase beside it) in every PKCS#8 encoding it can read (`recipient_mlkem768_pkcs8_encodings`, §2 — and refuses
the others out loud); refuses each `negative` case with the documented class — in place (`expect` / `expect_restore`) and, for the wrap-record mutations, at the data layer with the right
key (`expect_unwrap`: a transplanted record yields a key the manifest refuses, `manifest-decrypt-failed`; a relabelled `kid` or a foreign `kem_ct` yields none, `wrong-key`) — and each
`wrong_keys` case; verifies the signature KAT and refuses each `must_refuse` case naming the half that failed; verifies the **foreign** vectors made by a second implementation (PQClean via
`pqcrypto`: `must_verify_foreign` and `foreign.kem_to_recipient`, so interop is proven on every run, not once); and, without ML-DSA-65 / ML-KEM-768 at run time, says `pq-unsupported`.

## 8 · Error classes added

`pq-unsupported` — this runtime has no ML-KEM-768 / ML-DSA-65: a 0.2 capsule (or receipt, or consent) cannot be verified or opened here and is **not** judged by its classical half
alone. Everything else: 0.1 §13.8.

## 9 · Upgrading an owner, and the trust anchor

* A trust anchor (`expectedOwnerPub`, `--owner-pub` / `--owner-bundle`) is **typed by its shape** (PAʻA PQ-1) and MAY be:
  * an **Ed25519 `owner_pub`** — 43 base64url characters or 32 bytes: matches a **0.1** header by `owner_pub`; NEVER matches a 0.2 header (`owner-untrusted`: a classical key vouches for no
    post-quantum capsule);
  * an **`owner_id`** — `"oid1:"` + 43 characters: matches a **0.2** header by `owner_id`, whose bundle the hybrid signature is then checked against (the ML-DSA half is always consulted);
    NEVER matches a 0.1 header (`owner-untrusted`: a classical artifact is not vouched for by a hybrid identity — its ML-DSA half cannot be checked);
  * **the owner bundle** `{ ed25519_pub, mldsa65_pub }`: matches a 0.2 header by the bundle's `owner_id` **and** a 0.1 header by its **`ed25519_pub`** — so an owner who generates the
    post-quantum halves **beside** an existing Ed25519/X25519 pair keeps every capsule sealed before: they verify under the new bundle and are reported **`legacy: true`** (the caller sees
    that they are classical-only). A private key object is never an anchor (`bad-options`); anything of no identity shape is `bad-options` ("anchor malformed"), never "no anchor".
* **`acceptLegacy`** (`accept_legacy`; CLI `--no-legacy`; default `true`): a verifier MAY be told that the upgrade is complete — every agent re-sealed, every consent re-signed. Then a
  `legacy` match is **refused** (`owner-untrusted`) everywhere a bundle is the anchor: header drills, restores, receipt chains (`legacy_refused`), consent gates (`consent_legacy_refused`).
  The Reserve stores the flag in its registry (`accept_legacy`, `reserve keys-upgrade --done` / `--reopen`); with the door closed it anchors by the owner_id string alone, which by its
  shape vouches for no classical artifact. The same rule holds for receipts (`ohana-receipt/0.2`: `signer` = owner_id; a 0.1 receipt under an owner_id anchor is `signer_mismatch`) and
  consent records (a classical record under an owner_id is `consent_not_by_owner`; under the bundle, `legacy: true`).
* A `previous` chain may step from a 0.1 predecessor to a 0.2 successor when the predecessor's `owner_pub` is the successor's `owner.ed25519_pub`; a 0.1 capsule following a 0.2 one is
  `previous-mismatch` (no downgrade).
* **Rotation of any half = a new bundle = a new `owner_id` → re-seal** (rest) each agent once; receipts and consent records signed before are accepted only under the old anchor (`docs/PQ.md` §6).

## 10 · Not in 0.2 (named so nobody assumes)

Post-quantum *passphrase* hardening (scrypt is already quantum-indifferent) · a post-quantum `agent_ref` (HMAC-SHA-256 is) · ML-DSA with a context string · ML-KEM-1024 / ML-DSA-87
parameter sets (algorithm agility is by re-seal under a new `spec`) · signatures over the chunks themselves (the header signs the manifest's hash, which names every chunk, as in 0.1).
