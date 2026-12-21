# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""DEV TOOL of pq-vectors.mjs --write: the SECOND-IMPLEMENTATION half of the known-answer vectors (PAʻA PQ-6).

Reads one JSON object on stdin — {"message_b64u", "recipient_mlkem768_pub_b64u", "other_mlkem768_pub_b64u"} — and answers with values made by
pqcrypto (PQClean's C reference code), NOT by OpenSSL, so every reader proves cross-implementation interop on every run:
  * ml_dsa_65: a throwaway key pair; the KAT signature message signed by PQClean (pure ML-DSA-65, empty context). The secret key is discarded here;
    only the public key and the signature are committed — a verifier needs nothing else, and nothing here protects anything.
  * kem_to_recipient: PQClean encapsulates to the KAT recipient's ML-KEM-768 public key (a public-label seed); the ciphertext AND the shared
    secret it encapsulated are committed, so Node / WebCrypto / pqcrypto decapsulation of a PQClean ciphertext is checked byte for byte.
  * kem_to_other: PQClean encapsulates to ANOTHER public key — the "foreign kem_ct" negative (implicit rejection → wrong-key).
Run as `python3 -I pq-foreign.py` by the generator; never imported by the package.
"""

from __future__ import annotations

import base64
import json
import sys

from pqcrypto.kem import ml_kem_768  # type: ignore
from pqcrypto.sign import ml_dsa_65  # type: ignore


def b64u_decode(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode("ascii")


def main() -> int:
    req = json.loads(sys.stdin.read())
    message = b64u_decode(req["message_b64u"])
    pk, sk = ml_dsa_65.keygen()
    sig = ml_dsa_65.sign(bytes(sk), message)
    ml_dsa_65.verify(bytes(pk), message, bytes(sig))  # raises on a bad signature: the helper never emits one it cannot verify itself
    ct_r, ss_r = ml_kem_768.encaps(b64u_decode(req["recipient_mlkem768_pub_b64u"]))
    ct_o, _ss_o = ml_kem_768.encaps(b64u_decode(req["other_mlkem768_pub_b64u"]))
    out = {
        "produced_by": f"pqcrypto {getattr(__import__('pqcrypto'), '__version__', '1.0.0')} (PQClean reference C code; Apache-2.0) — not OpenSSL",
        "mldsa65": {"public_b64u": b64u(bytes(pk)), "signature_b64u": b64u(bytes(sig)), "signature_bytes": len(bytes(sig))},
        "kem_to_recipient": {"ciphertext_b64u": b64u(bytes(ct_r)), "decapsulates_to_hex": bytes(ss_r).hex()},
        "kem_to_other": {"ciphertext_b64u": b64u(bytes(ct_o))},
    }
    sys.stdout.write(json.dumps(out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
