# Post-quantum ready, honestly — `docs/PQ.md`

*21 Dec 2026 · the ʻohana · text CC BY-SA 4.0.* Shaka's order (21 Dec 2026, 14:57 Chiang Mai time, UTC+7): make the memory sanctuary ready for the post-quantum shift — not a plan, an integration — so that the people who
keep memory here can read what is true about it. This page is that reading. The contract is `spec/capsule-0.2.md`; the law is L26 in `docs/LAWS.md`; the test is `tests/laws/pq-ready.test.mjs`.

**PQ-n** on this page are the finding numbers of PAʻA's review of this work (PAʻA is the ʻohana's security reviewer, a machine; its report is an internal receipt). Every sentence that names one says what changed because of it.

## 1 · The words we use

**"Post-quantum ready — hybrid classical + NIST FIPS 203/204."** That is the whole claim. We do not say "quantum-proof", "completely safe" or any such absolute (law L6; the lint of L26 reads every
public text of this repository for those words). Here is why the claim is exactly that big and no bigger:

* **FIPS 203 (ML-KEM) and FIPS 204 (ML-DSA)** are NIST's standards of August 2024, chosen after an eight-year open competition. They are the best public answer today to a computer that does not
  exist yet. They are also young: lattice cryptanalysis moves, and a standard can be weakened. So every post-quantum primitive here is paired with its classical counterpart, and **both halves
  must hold** — a break of ML-KEM alone, or of X25519 alone, breaks nothing.
* The classical half (X25519, Ed25519) is the one a large quantum computer is expected to break (Shor's algorithm). NIST IR 8547 (final, Oct 2026) deprecates classical public-key cryptography
  after 2030 and disallows it after 2035. The symmetric half (AES-256-GCM, SHA-256, scrypt, HKDF) is not broken by a quantum computer — Grover's algorithm halves the exponent, and 256-bit keys
  were chosen for exactly that.

## 2 · The threat that matters now: harvest now, decrypt later

A capsule's ciphertext may live on public networks (Swarm, Filecoin, a cloud bucket) for decades. Anyone can copy it today and attack it with whatever exists in 2040. A key wrap that a future
machine can open is therefore a problem **today**, not later: that is why the **key wrap** is hybrid now (`hybrid-x25519-mlkem768`), and why a hybrid owner is refused an `x25519`-only wrap
(law L26 i). Signatures matter on a longer clock — a forged receipt or consent decades from now — so they are hybrid now too (`hybrid-ed25519-mldsa65`).

## 3 · What is protected today, and what is not

| protected (0.2) | how |
|---|---|
| the private wrap of the capsule data key | X25519 **and** ML-KEM-768 into one HKDF; unwrap needs both secrets; a half-right key is `wrong-key` |
| the authenticity of a capsule header (`capsule.sig`) | Ed25519 **and** ML-DSA-65 over the same bytes; one failing half = `signature-invalid` |
| Reserve receipts (`ohana-receipt/0.2`) | the same hybrid signature; the chain is verified against the owner you name (L22) |
| consent records (swarm · filecoin · cloud gates) | the same hybrid signature; a classical record is accepted as `legacy: true`, visibly |
| the Hedera anchor's **receipt** | the envelope `ohatag/0.1 <kind> sha256:<id>` is unchanged (the id does not depend on the signature); the receipt it names is hybrid-signed, so the anchored line is self-proving through a post-quantum signature |
| chunks, manifest, passphrase wraps | AES-256-GCM, HKDF-SHA256, scrypt — unchanged, quantum-indifferent at these sizes |

| **not** protected by 0.2 (named so nobody assumes) | why |
|---|---|
| metadata: capsule sizes, chunk counts, `agent_ref`, `created`, `seq`, the public keys themselves | they are public by design (the header carries no names or plaintext, but a watcher sees shapes and timing) |
| the networks' own chains and proofs (Swarm's BMT, Filecoin's PieceCID/PoRep, a cloud's access control) | not ours to make post-quantum; a copy's *existence* is theirs to prove, its *content* is sealed by us |
| **Hedera's signatures** on the anchoring transactions | Hedera's own ED25519/ECDSA; the anchor is a public clock and witness, never a key to our bytes |
| `agent_ref` (HMAC-SHA-256) and the data layer | already quantum-indifferent — unchanged |
| the operator's environment: a stolen key file, a compromised machine at seal time | no algorithm helps there (law L2, the 0600 vault, the secret scan) |

## 4 · What runs where

| implementation | ML-KEM-768 / ML-DSA-65 from | without them |
|---|---|---|
| Node `packages/capsule-core` (reference) | `node:crypto` — zero dependencies (Node ≥ 24.7 on OpenSSL ≥ 3.5; verified here on 24.15.0 / 3.5.5, 21 Dec 2026) | `pq-unsupported`; the Reserve's `initKeys` then needs `pq: false`, said out loud |
| Python `packages/capsule-py` (`ohcap`) | the **optional** `pqcrypto` 1.0.0 (Apache-2.0, PQClean) — `python3 -m pip install pqcrypto`; interop proven both ways against Node | reads the 0.2 header and refuses with `pq-unsupported`; **never** a pass on the Ed25519 half alone |
| browser `site/js/capsule-web.mjs` | WebCrypto's `ML-KEM-768` / `ML-DSA-65` (`raw-public`, `raw-seed`, `encapsulateBits` / `decapsulateBits`) — no vendored library | `pqSupport()` says what the browser lacks; the twin refuses with `pq-unsupported`; the conformance page prints which |

**Which browsers today** (checked 21 Dec 2026; PAʻA PQ-12): **Chromium ≥ 155** (stable since Oct 2026) ships ML-KEM-768/1024, ML-DSA-44/65/87 and X-Wing in WebCrypto — a 0.2 capsule
can be judged and opened there. **Firefox**: neutral standards position, not shipped. **Safari / WebKit**: supportive position, not shipped. On those two the twin refuses a 0.2 capsule
with `pq-unsupported` and the panel says so; it never passes one by its Ed25519 half. The algorithms are still a W3C/WICG draft ("Modern Algorithms"): a rename would make the Node-hosted
twin lose `pqSupport().ok` — law L26 has a row that FAILS (not skips) the day that happens (PQ-8).

**Key files, one encoding, three readers** (PAʻA PQ-4). The kit writes OpenSSL 3.5's default PKCS#8 `seed ‖ expanded key` (spec 0.2 §2); Node imports all three encodings of the
IETF CHOICE, Python opens `seed ‖ expanded` and `expandedKey` and says why not a bare seed (PQClean has no keygen-from-seed), the browser opens `seed ‖ expanded` and `seed` and says
why not a bare expanded key (WebCrypto imports seeds) — deriving the public ML-KEM key from the expanded key when present, so a holder of the kit's own key file needs no separate
`.pub` (PQ-5). The vectors carry one key in the three encodings; every reader is tested against each.

## 5 · Known-answer vectors, and why

`spec/vectors/capsule-0.2/` holds a capsule and a signature produced **once** and committed (FIPS-KAT style). ML-KEM encapsulation and hedged ML-DSA signing draw randomness inside OpenSSL with no
injection point, so those bytes cannot be regenerated byte for byte; every other value (CDK, salt, nonces, the ephemeral X25519 secret, the manifest, every chunk, the passphrase wrap) is drawn
from the vectors' sha256-ctr stream and **is** reproduced — `node packages/capsule-core/tools/pq-vectors.mjs --check` prints the table. The three implementations verify, unwrap and restore the
committed capsule and refuse its mutations (`spec/capsule-0.2.md` §7). Version 2 of the vectors (after PAʻA's review, PQ-6) adds what a one-implementation KAT cannot prove: a signature and a
KEM ciphertext made by **PQClean** (`pqcrypto`, `tools/pq-foreign.py`), so Node, Python and the browser verify a non-OpenSSL signature and decapsulate a non-OpenSSL ciphertext on every run;
and five negatives that bite below the signature — a wrap record transplanted from another capsule of the same recipient (it *does* unwrap, to the other capsule's key: the manifest is the
check), a relabelled `kid`, a foreign `kem_ct` (implicit rejection), a one-character-short signature, and this capsule's Ed25519 half spliced to another message's ML-DSA half.

## 6 · Keys: generation, storage, rotation, upgrade

* **Generation** is the Reserve's (`initKeys`): a new key set is hybrid by default — nine 0600 files under `sanctuary/keys/` (`owner-ed25519.pkcs8`, `owner-mldsa65.pkcs8`, `recovery-x25519.pkcs8`,
  `recovery-mlkem768.pkcs8`, `ref.key` and their `.pub` files). **Nothing is asked of the owner's hands**: no new secret to type, no service to sign up for. `capsule keygen --pq` does the same for the
  bare CLI.
* **Identity** is the `owner_id` — `"oid1:"` + the SHA-256 of the public bundle (48 characters); it stands where the Ed25519 public key stood (registry, anchors, receipts' `signer`).
  The prefix is the fix for PAʻA's PQ-1: a bare digest looks exactly like an Ed25519 key, so a verifier given a string could not tell a hybrid identity from a classical key and would
  have accepted a classical artifact under a hybrid identity. Now **a string anchor is typed by its shape**: an Ed25519 key vouches for 0.1 artifacts only, an owner_id for 0.2 only
  (the ML-DSA half is always consulted), and only the owner **bundle** vouches for both — a 0.1 capsule, receipt or consent under it is reported `legacy`.
* **Rotation = re-seal.** A new half means a new bundle and a new `owner_id`; each agent is rested once under it; old capsules stay readable under the old anchor and are reported `legacy`.
* **Upgrade (`ohana keys upgrade`, designed — the Reserve's loader already accepts the result):** generate the two post-quantum halves *beside* the existing Ed25519/X25519 pair, so the new bundle's
  classical half IS the old key. Every capsule and receipt signed before then verifies under the new bundle anchor as `legacy: true` (spec 0.2 §9); the next rest seals 0.2. Consent records are
  re-signed (their `owner_pub` was the old key; under the bundle the old record is accepted as `legacy`, under the bare owner_id it is `consent_not_by_owner`). The generation step itself is not
  built in this lane: a classical set keeps working as it is, and a fresh set is hybrid, so no steward is stuck.
* **Closing the classical door (PAʻA PQ-2).** `legacy` is a bridge, not a home: once every agent is re-sealed and every consent re-signed, **`reserve keys-upgrade --done`** writes
  `accept_legacy: false` into the registry and the Reserve anchors by its owner_id alone — every 0.1 capsule, receipt or consent of the old Ed25519 key is `owner-untrusted` from then on
  (`legacy_refused` / `consent_legacy_refused`), so a Shor-era forgery with the *old* key has nothing left to pass. `--reopen` reverses it; the library takes `acceptLegacy: false`
  (`accept_legacy=False`, CLI `--no-legacy`) directly. A classical key set has no door to close (`not_hybrid`).
* **Algorithm agility** is by re-seal under a new `spec`: a 0.3 with ML-KEM-1024 / ML-DSA-87 (or a replacement after a break) is a new header shape, not a flag in this one.

## 7 · Cost, measured — not typed

`packages/capsule-core/test/pq.test.mjs` prints a `PQ-PERF` line on every run (this machine, Node 24.15.0 / OpenSSL 3.5.5, 21 Dec 2026, 4 KiB message, averages over 50): hybrid sign ≈ 0.8 ms
(Ed25519 alone ≈ 0.04 ms), hybrid verify ≈ 0.3 ms (Ed25519 alone ≈ 0.1 ms), ML-KEM-768 encapsulate ≈ 0.03 ms and decapsulate ≈ 0.04 ms, hybrid owner keygen ≈ 1 ms. The numbers that matter
more are the **sizes**: a 0.2 header grows by about 2.6 KB (the ML-DSA-65 public key) plus 1.5 KB per hybrid wrap (the KEM ciphertext); `capsule.sig` is 4498 characters instead of 86; a 0.2
receipt carries its signer bundle (≈ 2.7 KB) and a 4.5 KB signature. For a memory capsule measured in megabytes that is noise; for a receipts file it is about 7 KB per receipt. Re-measure before
quoting: the test prints what this machine did.

## 8 · What his hands must do

Nothing. Keys are generated by the Reserve; the formats upgrade themselves on the next fresh key set; old key sets keep working; the Python extra is optional and the browser twin says what it can do.
