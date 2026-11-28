#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Independent spot-check of spec/vectors/capsule-v1.json (NOT the capsule-py implementation — that is Task B's).

Re-derives every cryptographic step of ohana-capsule/0.1 straight from the spec text with hashlib / hmac / cryptography
and compares against the vector file produced by the Node reference. If the Node code and the spec ever disagree
about a label, an AAD layout or a byte order, this script fails. It reads only the JSON; it imports nothing from Node.

    python3 -I packages/capsule-core/tools/crosscheck.py [path/to/capsule-v1.json]
"""
import base64
import hashlib
import hmac
import json
import sys
import unicodedata
from pathlib import Path

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

SPEC = "ohana-capsule/0.1"
checks = 0


def ok(cond, what):
    global checks
    checks += 1
    if not cond:
        print(f"FAIL: {what}")
        sys.exit(1)


def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64u(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def canon(v):
    # restricted JCS: integers only, ASCII keys, sorted by code unit, literal UTF-8
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def hkdf(ikm, info, n):
    return HKDF(algorithm=hashes.SHA256(), length=n, salt=bytes(32), info=info.encode()).derive(ikm)


def be64(n):
    return n.to_bytes(8, "big")


def sha(b):
    return hashlib.sha256(b).hexdigest()


def content(c):
    if "utf8" in c:
        return c["utf8"].encode()
    if "hex" in c:
        return bytes.fromhex(c["hex"])
    if "repeat" in c:
        return (c["repeat"] * c["times"]).encode()
    return "".join(p if isinstance(p, str) else p["repeat"] * p["times"] for p in c["parts"]).encode()


def main(path):
    v = json.loads(Path(path).read_text())
    exp = v["expected"]
    files = v["capsule_files"]

    # ── keys ──
    owner = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(v["keys"]["owner_seed_hex"]))
    pub = owner.public_key().public_bytes_raw()
    ok(b64u(pub) == v["keys"]["owner_pub"], "owner_pub from seed")
    ref_key = bytes.fromhex(v["keys"]["ref_key_hex"])
    slug = v["inputs"]["agent"]["slug"]
    ok(b64u(hmac.new(ref_key, b"ohana-agent:" + slug.encode(), hashlib.sha256).digest()[:16]) == v["keys"]["agent_ref"], "agent_ref")

    # ── rng stream definition (README) ──
    seed = bytes.fromhex(v["rng"]["seed_hex"])
    stream = b"".join(hashlib.sha256(seed + be64(j)).digest() for j in range(8))
    pos = 0
    draws = {}
    for d in v["rng"]["draws"]:
        draws[d["label"]] = stream[pos : pos + d["n"]]
        ok(draws[d["label"]].hex() == d["hex"], f"rng draw {d['label']}")
        pos += d["n"]
    ok([d["label"] for d in v["rng"]["draws"]][:3] == ["cdk", "salt", "manifest_nonce"], "draw order starts cdk, salt, manifest_nonce")

    # ── header: canonical bytes, capsule_id, signature ──
    header_text = files["capsule.json"]
    header = json.loads(header_text)
    ok(canon(header).decode() == header_text, "header file is canonical JSON")
    ok(header_text == exp["header_text"], "header_text matches")
    no_id = {k: x for k, x in header.items() if k != "capsule_id"}
    ok(sha(canon(no_id)) == header["capsule_id"] == exp["capsule_id"], "capsule_id = sha256(canonical(header - capsule_id))")
    sig_text = files["capsule.sig"]
    ok(len(sig_text) == 86 and sig_text == exp["capsule_sig"], "signature is 86 chars")
    msg = b"ohana-capsule/0.1/sig\n" + canon(header)
    Ed25519PublicKey.from_public_bytes(pub).verify(unb64u(sig_text), msg)  # raises on failure
    ok(b64u(owner.sign(msg)) == sig_text, "Ed25519 is deterministic: re-signing gives the same signature")
    ok(header["owner_pub"] == b64u(pub) and header["salt"] == b64u(draws["salt"]), "header owner_pub / salt")

    # ── CDK and wraps ──
    cdk = draws["cdk"]
    salt = unb64u(header["salt"])
    cap_aad = hashlib.sha256(SPEC.encode() + salt + pub + be64(header["seq"])).digest()
    ok(cap_aad.hex() == exp["intermediates"]["capsule_aad_hex"], "capsule_aad")
    ok(cdk.hex() == exp["intermediates"]["cdk_hex"], "cdk")
    recips = {r["kid"]: r for r in v["recipients"]}
    for w in header["wrapped_keys"]:
        aad = b"ohana-capsule/0.1/wrap" + w["kid"].encode()
        r = recips[w["kid"]]
        if w["type"] == "passphrase":
            pw = unicodedata.normalize("NFC", r["passphrase"]).encode()
            ok(pw != r["passphrase"].encode(), "the vector passphrase really is non-NFC")
            kek = hashlib.scrypt(pw, salt=unb64u(w["salt"]), n=32768, r=8, p=1, dklen=32, maxmem=128 * 1024 * 1024)
            ok(unb64u(w["salt"]) == draws["owner-pass-1.wrap_salt"], "passphrase wrap salt from rng")
        elif w["type"] == "x25519":
            rsec = X25519PrivateKey.from_private_bytes(bytes.fromhex(r["recipient_secret_hex"]))
            R = rsec.public_key().public_bytes_raw()
            ok(b64u(R) == r["recipient_public"], "recipient public key")
            E = unb64u(w["eph"])
            eph = X25519PrivateKey.from_private_bytes(draws["recovery-1.ephemeral_secret"])
            ok(eph.public_key().public_bytes_raw() == E, "ephemeral public key = X25519(rng secret)")
            shared = rsec.exchange(X25519PublicKey.from_public_bytes(E))
            kek = hkdf(shared + E + R, "ohana-capsule/0.1/wrap/x25519", 32)
        else:
            kek = bytes.fromhex(r["key_hex"])
        nonce = unb64u(w["nonce"])
        ok(AESGCM(kek).decrypt(nonce, unb64u(w["ct"]), aad) == cdk, f"wrap {w['kid']} opens to the CDK")
        ok(len(unb64u(w["ct"])) == 48, "wrap ct is 48 bytes")
        # and sealing again with the same nonce reproduces the record (determinism)
        ok(AESGCM(kek).encrypt(nonce, cdk, aad) == unb64u(w["ct"]), f"wrap {w['kid']} re-seals identically")

    # ── manifest ──
    key_m = hkdf(cdk, f"{SPEC}/manifest", 32)
    mnonce = unb64u(header["manifest"]["nonce"])
    menc = base64.b64decode(files["manifest.enc"])
    ok(len(menc) == header["manifest"]["bytes"] and sha(menc) == header["manifest"]["ct_sha256"] == exp["manifest_enc_sha256"], "manifest.enc size/hash")
    mplain = AESGCM(key_m).decrypt(mnonce, menc, cap_aad + b"manifest")
    manifest = json.loads(mplain)
    ok(canon(manifest) == mplain and mplain.decode() == exp["manifest_text"], "manifest plaintext is canonical and equals manifest_text")
    ok(AESGCM(key_m).encrypt(mnonce, mplain, cap_aad + b"manifest") == menc, "manifest re-seals identically")

    # ── chunks ──
    total = header["chunks"]["count"]
    ok(total == len(manifest["chunk_ct_sha256"]) == exp["chunk_count"], "chunk count")
    plain = {}
    for i, name in enumerate(manifest["chunk_ct_sha256"]):
        ct = base64.b64decode(files["chunks"][name])
        ok(sha(ct) == name, f"chunk {i} file name = sha256(bytes)")
        key = hkdf(cdk, f"{SPEC}/chunk/{i}", 32)
        nonce = bytes(4) + be64(i)
        aad = cap_aad + be64(i) + be64(total)
        pt = AESGCM(key).decrypt(nonce, ct, aad)
        ok(AESGCM(key).encrypt(nonce, pt, aad) == ct, f"chunk {i} re-seals identically")
        plain[i] = pt
    ok(exp["chunk_names"] == manifest["chunk_ct_sha256"], "chunk_names order")

    # ── groups → files; compare with the vector inputs and expected restores ──
    tree = {e["path"]: e for e in v["inputs"]["tree"] if "content" in e}
    cs = header["chunk_size"]
    restored = {}
    for g in manifest["groups"]:
        stream = b"".join(plain[i] for i in g["chunks"])
        ok(len(stream) == g["bytes"], f"group {g['name']} byte count")
        ok(len(g["chunks"]) == -(-g["bytes"] // cs), f"group {g['name']} chunk count = ceil(bytes/chunk_size)")
        for f in (f for f in manifest["files"] if f["group"] == g["name"]):
            data = stream[f["offset"] : f["offset"] + f["bytes"]]
            ok(sha(data) == f["sha256"], f"file {f['path']} sha256")
            ok(content(tree[f["path"]]["content"]) == data, f"file {f['path']} equals the vector input")
            restored[f["path"]] = (g["name"], sha(data))
    ok(sorted(restored) == sorted(p for p in (x["path"] for x in exp["included"])), "included file list")
    # empty group / 0-byte / exactly chunk_size / chunk_size+1 are present in this vector
    ok(any(g["bytes"] == 0 and g["chunks"] == [] for g in manifest["groups"]), "vector has an empty group")
    ok(any(f["bytes"] == 0 for f in manifest["files"]), "vector has a 0-byte file")
    ok(any(f["bytes"] == cs for f in manifest["files"]) and any(f["bytes"] == cs + 1 for f in manifest["files"]), "vector has chunk_size and chunk_size+1 files")
    ok(len({g["name"] for g in manifest["groups"]}) >= 3, "vector has ≥ 3 groups")
    for r in v["restores"]:
        want = {}
        for fpath, (grp, h) in restored.items():
            if grp == "core" or r["hydrate"] == "full" or (r["hydrate"] == "project" and grp == "project:" + r["project"].split(":")[-1]):
                want[fpath] = h
        ok(want == r["files"], f"restore {r['hydrate']} file set")
        rep = json.loads(r["report_text"])
        ok(canon(rep).decode() == r["report_text"], f"restore {r['hydrate']} report is canonical")
        ok(rep["files_restored"] == len(want), f"restore {r['hydrate']} files_restored")
    print(f"crosscheck OK — {checks} independent checks passed against {path}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else str(Path(__file__).resolve().parents[3] / "spec/vectors/capsule-v1.json"))
