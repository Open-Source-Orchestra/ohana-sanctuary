# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""ohana-capsule/0.2 in the Python twin: the committed known-answer vectors (spec/vectors/capsule-0.2/) VERIFY (both halves), UNWRAP (both secrets)
and RESTORE here; the mutations are refused; and WITHOUT the optional post-quantum backend the twin refuses honestly with ``pq-unsupported`` —
never a pass on the Ed25519 half alone (law L26). The CLI does the same through the real bin."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from ohcap import pq
from ohcap.canon import canonicalize
from ohcap.errors import CapsuleError
from ohcap.header import is_owner_id, owner_id_of, parse_header, verify_signature
from ohcap.restore import restore_capsule
from ohcap.trust import normalize_anchor
from ohcap.verify import inspect_capsule_header, verify_capsule
from ohcap.wraps import HybridKey, Passphrase, RawKey

ROOT = Path(__file__).resolve().parents[3]
VEC = ROOT / "spec" / "vectors" / "capsule-0.2"
KAT = json.loads((VEC / "kat-capsule.json").read_text("utf-8"))
SIG = json.loads((VEC / "kat-signature.json").read_text("utf-8"))
OHCAP = ROOT / "packages" / "capsule-py" / "bin" / "ohcap"
needs_backend = pytest.mark.skipif(not pq.available(), reason="pqcrypto (the optional post-quantum backend) is not installed")


def materialize(files: dict, to: Path) -> Path:
    (to / "chunks").mkdir(parents=True)
    (to / "capsule.json").write_text(files["capsule.json"], "utf-8")
    (to / "capsule.sig").write_bytes(files["capsule.sig"].encode("latin1"))
    (to / "manifest.enc").write_bytes(base64.b64decode(files["manifest.enc"]))
    for name, b64 in files["chunks"].items():
        (to / "chunks" / f"{name}.chunk").write_bytes(base64.b64decode(b64))
    return to


def hybrid_key(kid=None) -> HybridKey:
    return HybridKey(bytes.fromhex(KAT["keys"]["recipient_x25519_secret_hex"]), bytes.fromhex(KAT["keys"]["recipient_mlkem768_pkcs8_hex"]), kid)


def flipped_sig(byte: int) -> str:
    raw = bytearray(base64.urlsafe_b64decode(KAT["capsule_files"]["capsule.sig"] + "=="))
    raw[byte] ^= 1
    return base64.urlsafe_b64encode(bytes(raw)).rstrip(b"=").decode("ascii")


def test_the_0_2_header_is_read_and_its_owner_id_is_the_sha256_of_the_bundle():
    h = parse_header(KAT["capsule_files"]["capsule.json"].encode("utf-8"))
    assert h["spec"] == "ohana-capsule/0.2" and h["sig_alg"] == "hybrid-ed25519-mldsa65"
    assert owner_id_of(h["owner"]) == h["owner_id"] == KAT["keys"]["owner_id"]
    assert h["owner_id"].startswith("oid1:") and len(h["owner_id"]) == 48 and is_owner_id(h["owner_id"])  # typed by its shape (PAʻA PQ-1)
    assert not is_owner_id(h["owner"]["ed25519_pub"])
    assert [w["type"] for w in h["wrapped_keys"]] == KAT["expected"]["wrap_types"]
    assert "owner_pub" not in h
    # an owner_id without its prefix, or with another, is a malformed header — never read as a key
    bare = json.loads(KAT["capsule_files"]["capsule.json"])
    for bad in (bare["owner_id"][5:], "oid2:" + bare["owner_id"][5:]):
        with pytest.raises(CapsuleError) as e:
            parse_header(canonicalize(dict(bare, owner_id=bad)))
        assert e.value.cls == "header-malformed"


def test_anchors_are_typed_by_shape_and_junk_is_bad_options():
    """PQ-1 / PQ-3: an Ed25519 key (43), an owner_id (oid1: + 43), the bundle — each a different kind; anything else is bad-options, never 'no anchor'."""
    a = normalize_anchor(KAT["keys"]["owner_id"])
    assert (a.kind, a.id, a.ed25519_pub) == ("owner_id", KAT["keys"]["owner_id"], None)
    b = normalize_anchor(KAT["keys"]["owner"])
    assert (b.kind, b.id, b.ed25519_pub, b.bundle) == ("bundle", KAT["keys"]["owner_id"], KAT["keys"]["owner"]["ed25519_pub"], KAT["keys"]["owner"])
    c = normalize_anchor(KAT["keys"]["owner"]["ed25519_pub"])
    assert (c.kind, c.ed25519_pub) == ("ed25519", KAT["keys"]["owner"]["ed25519_pub"])
    assert normalize_anchor(base64.urlsafe_b64decode(c.id + "=")).kind == "ed25519"
    assert normalize_anchor(None) is None
    for junk in ("short", b"\x00" * 31, {"ed25519_pub": c.id}, {"ed25519_pub": "x", "mldsa65_pub": "y"}, "oid1:" + "x" * 43, "oid2:" + a.id[5:], 42):
        with pytest.raises(CapsuleError) as e:
            normalize_anchor(junk)
        assert e.value.cls == "bad-options" and "anchor malformed" in e.value.message, repr(junk)
    with pytest.raises(CapsuleError) as e:
        verify_capsule(dir="/nonexistent", expected_owner_pub="short")
    assert e.value.cls == "bad-options"


def test_pq1_regression_a_classical_artifact_is_never_vouched_for_by_a_hybrid_owner_id(tmp_path):
    """The 0.1 vectors capsule under a hybrid owner_id is owner-untrusted; under a bundle whose Ed25519 half is its owner it is legacy; with accept_legacy=False it is refused; the KAT under the Ed25519 half alone is owner-untrusted."""
    v1 = json.loads((ROOT / "spec" / "vectors" / "capsule-v1.json").read_text("utf-8"))
    cap = materialize(v1["capsule_files"], tmp_path / "v1")
    plain = verify_capsule(dir=cap, expected_owner_pub=v1["keys"]["owner_pub"])
    assert plain.ok and plain.trusted and plain.sig_alg == "ed25519" and plain.legacy is False
    assert verify_capsule(dir=cap, expected_owner_pub=KAT["keys"]["owner_id"]).classes() == {"owner-untrusted"}
    bundle = {"ed25519_pub": v1["keys"]["owner_pub"], "mldsa65_pub": KAT["keys"]["owner"]["mldsa65_pub"]}  # "the same owner, upgraded": its old key is the bundle's classical half
    lv = verify_capsule(dir=cap, expected_owner_pub=bundle)
    assert lv.ok and lv.trusted and lv.legacy is True
    closed = verify_capsule(dir=cap, expected_owner_pub=bundle, accept_legacy=False)
    assert not closed.trusted and closed.classes() == {"owner-untrusted"} and "accept_legacy is off" in closed.errors[0]["message"]
    insp = inspect_capsule_header(dir=cap, expected_owner_pub=bundle)
    assert insp["trusted"] and insp["legacy"] is True and insp["sig_alg"] == "ed25519"
    assert not inspect_capsule_header(dir=cap, expected_owner_pub=bundle, accept_legacy=False)["trusted"]
    r = restore_capsule(dir=cap, dest_dir=tmp_path / "d", recipient=Passphrase(next(x for x in v1["recipients"] if x["type"] == "passphrase")["passphrase"]), expected_owner_pub=bundle, accept_legacy=False)
    assert not r.ok and r.report["failures"][0]["class"] == "owner-untrusted" and not (tmp_path / "d").exists()
    # the 0.1 header's owner_pub set to the owner_id's 32-byte digest (PAʻA's attack shape): under the owner_id anchor still owner-untrusted
    forged = json.loads(v1["capsule_files"]["capsule.json"])
    forged["owner_pub"] = KAT["keys"]["owner_id"][5:]
    del forged["capsule_id"]
    forged["capsule_id"] = hashlib.sha256(canonicalize(forged)).hexdigest()
    files = dict(v1["capsule_files"], **{"capsule.json": canonicalize(forged).decode("utf-8")})
    fv = verify_capsule(dir=materialize(files, tmp_path / "forged"), expected_owner_pub=KAT["keys"]["owner_id"])
    assert not fv.trusted and "owner-untrusted" in fv.classes()
    with pytest.raises(CapsuleError):
        verify_capsule(dir=cap, expected_owner_pub=bundle, accept_legacy="no")


@needs_backend
def test_pq4_the_three_pkcs8_encodings_of_the_recipient_key(tmp_path):
    """The kit writes seed ‖ expanded (OpenSSL 3.5 default); this reader opens with that and with expandedKey alone; a seed-only file is refused OUT LOUD (pqcrypto cannot expand a seed)."""
    enc = KAT["keys"]["recipient_mlkem768_pkcs8_encodings"]
    assert enc["seed_priv_hex"] == KAT["keys"]["recipient_mlkem768_pkcs8_hex"]
    cap = materialize(KAT["capsule_files"], tmp_path / "cap")
    x = bytes.fromhex(KAT["keys"]["recipient_x25519_secret_hex"])
    for form in ("seed_priv", "priv_only"):
        parts = pq.mlkem_pkcs8_parts(bytes.fromhex(enc[f"{form}_hex"]))
        assert parts["expanded"] is not None and (parts["seed"] is not None) == (form == "seed_priv")
        assert pq.mlkem_public_of(pq.mlkem_secret_from(bytes.fromhex(enc[f"{form}_hex"]))) == base64.urlsafe_b64decode(KAT["keys"]["recipient"]["mlkem768_pub"] + "==")
        r = restore_capsule(dir=cap, dest_dir=tmp_path / form, recipient=HybridKey(x, bytes.fromhex(enc[f"{form}_hex"])), expected_owner_pub=KAT["keys"]["owner_id"])
        assert r.ok, (form, r.report["failures"])
    assert pq.mlkem_pkcs8_parts(bytes.fromhex(enc["seed_only_hex"])) == {"seed": bytes.fromhex(KAT["keys"]["recipient_mlkem768_seed_hex"]), "expanded": None}
    with pytest.raises(CapsuleError) as e:
        pq.mlkem_secret_from(bytes.fromhex(enc["seed_only_hex"]))
    assert e.value.cls == "bad-key" and "SEED only" in e.value.message
    for junk in (b"\x30\x03\x02\x01\x00", bytes.fromhex(enc["priv_only_hex"])[:-1], b"x" * 2498):
        with pytest.raises(CapsuleError) as e:
            pq.mlkem_secret_from(junk)
        assert e.value.cls == "bad-key"


@needs_backend
def test_pq6_the_foreign_pqclean_vectors_verify_and_decapsulate_here():
    """pqcrypto IS PQClean, so this is the same library checking its own output — the value is that the COMMITTED bytes are what Node and the browser verify too."""
    msg = SIG["message_utf8"].encode("utf-8")
    f = SIG["must_verify_foreign"]
    pub = base64.urlsafe_b64decode(f["mldsa65_pub"] + "==")
    sig = base64.urlsafe_b64decode(f["signature"] + "==")
    assert len(sig) == f["signature_bytes"] == 3309
    assert pq.mldsa_verify(pub, msg, sig) is True
    assert pq.mldsa_verify(pub, msg + b".", sig) is False
    assert pq.mldsa_verify(base64.urlsafe_b64decode(SIG["owner"]["mldsa65_pub"] + "=="), msg, sig) is False
    k = KAT["foreign"]["kem_to_recipient"]
    sk = pq.mlkem_secret_from(bytes.fromhex(KAT["keys"]["recipient_mlkem768_pkcs8_hex"]))
    assert pq.mlkem_decapsulate(sk, base64.urlsafe_b64decode(k["ciphertext_b64u"] + "==")).hex() == k["decapsulates_to_hex"]


@needs_backend
def test_pq6_the_wrap_negatives_at_the_data_layer(tmp_path):
    """The four PQ-6 wrap mutations and the two signature ones, in place (verify) and — for the wrap records — unwrapped directly with the RIGHT key."""
    from ohcap.engine import open_manifest
    from ohcap.wraps import unwrap_cdk

    header = json.loads(KAT["capsule_files"]["capsule.json"])
    manifest_enc = base64.b64decode(KAT["capsule_files"]["manifest.enc"])
    seen = set()
    for n in KAT["negative"]:
        h = json.loads(json.dumps(header))
        files = dict(KAT["capsule_files"])
        hyb = next(w for w in h["wrapped_keys"] if w["type"] == pq.HYBRID_WRAP_TYPE)
        if n["op"] == "transplant-hybrid-wrap":
            h["wrapped_keys"][h["wrapped_keys"].index(hyb)] = dict(n["record"])
        elif n["op"] == "relabel-kid":
            hyb["kid"] = n["kid"]
        elif n["op"] == "foreign-kem-ct":
            hyb["kem_ct"] = n["kem_ct"]
        elif n["op"] == "truncate-sig-by-one":
            files["capsule.sig"] = files["capsule.sig"][:-1]
        elif n["op"] == "splice-mldsa65-from-other-message":
            files["capsule.sig"] = n["signature"]
        else:
            continue  # the first six are covered by the tests above
        seen.add(n["op"])
        files["capsule.json"] = canonicalize(h).decode("utf-8")
        v = verify_capsule(dir=materialize(files, tmp_path / n["op"]), expected_owner_pub=KAT["keys"]["owner_id"])
        assert sorted(v.classes()) == n["expect"], n["op"]
        if "expect_restore" in n:
            r = restore_capsule(dir=tmp_path / n["op"], dest_dir=tmp_path / (n["op"] + "-d"), recipient=hybrid_key(), expected_owner_pub=KAT["keys"]["owner_id"])
            assert [f["class"] for f in r.report["failures"]] == n["expect_restore"], n["op"]
        if "expect_unwrap" in n:
            if n["expect_unwrap"] == "manifest-decrypt-failed":
                cdk = unwrap_cdk(h["wrapped_keys"], hybrid_key())  # the transplanted record DOES unwrap — to capsule B's key
                assert len(cdk) == 32
                with pytest.raises(CapsuleError) as e:
                    open_manifest(h, cdk, manifest_enc)
                assert e.value.cls == "manifest-decrypt-failed", n["op"]
            else:
                with pytest.raises(CapsuleError) as e:
                    unwrap_cdk(h["wrapped_keys"], hybrid_key())
                assert e.value.cls == n["expect_unwrap"], n["op"]
    assert seen == {"transplant-hybrid-wrap", "relabel-kid", "foreign-kem-ct", "truncate-sig-by-one", "splice-mldsa65-from-other-message"}


@needs_backend
def test_the_kat_verifies_with_both_halves_and_restores_every_file(tmp_path):
    cap = materialize(KAT["capsule_files"], tmp_path / "cap")
    v = verify_capsule(dir=cap, expected_owner_pub=KAT["keys"]["owner_id"])
    assert v.ok and v.trusted, v.errors
    r = restore_capsule(dir=cap, dest_dir=tmp_path / "dest", recipient=hybrid_key(), hydrate="full", expected_owner_pub=KAT["keys"]["owner_id"])
    assert r.ok and r.trusted, r.report["failures"]
    assert r.report["spec"] == "ohana-capsule/0.2"
    for path, sha in KAT["expected"]["files"].items():
        assert hashlib.sha256((tmp_path / "dest" / path).read_bytes()).hexdigest() == sha, path
    # the passphrase wrap beside the hybrid one still opens (symmetric wraps are unchanged by 0.2)
    r2 = restore_capsule(dir=cap, dest_dir=tmp_path / "dest2", recipient=Passphrase(KAT["keys"]["passphrase"]), expected_owner_pub=KAT["keys"]["owner_id"])
    assert r2.ok


@needs_backend
@pytest.mark.parametrize("byte", [3, 64 + 100, 64 + 3309 - 1])
def test_one_flipped_half_is_signature_invalid(tmp_path, byte):
    files = dict(KAT["capsule_files"], **{"capsule.sig": flipped_sig(byte)})
    cap = materialize(files, tmp_path / "cap")
    v = verify_capsule(dir=cap, expected_owner_pub=KAT["keys"]["owner_id"])
    assert not v.ok and v.classes() == {"signature-invalid"}
    r = restore_capsule(dir=cap, dest_dir=tmp_path / "dest", recipient=hybrid_key(), expected_owner_pub=KAT["keys"]["owner_id"])
    assert not r.ok and [f["class"] for f in r.report["failures"]] == ["signature-invalid"] and not (tmp_path / "dest").exists()


@needs_backend
def test_a_truncated_86_char_signature_is_malformed_and_the_ed25519_half_alone_is_not_the_owner(tmp_path):
    files = dict(KAT["capsule_files"], **{"capsule.sig": KAT["capsule_files"]["capsule.sig"][:86]})
    v = verify_capsule(dir=materialize(files, tmp_path / "cap"), expected_owner_pub=KAT["keys"]["owner_id"])
    assert v.classes() == {"signature-malformed"}
    v2 = verify_capsule(dir=materialize(KAT["capsule_files"], tmp_path / "cap2"), expected_owner_pub=KAT["keys"]["owner"]["ed25519_pub"])
    assert v2.classes() == {"owner-untrusted"}


@needs_backend
def test_wrong_keys_both_secrets_are_needed(tmp_path):
    cap = materialize(KAT["capsule_files"], tmp_path / "cap")
    good_x = bytes.fromhex(KAT["keys"]["recipient_x25519_secret_hex"])
    good_kem = bytes.fromhex(KAT["keys"]["recipient_mlkem768_pkcs8_hex"])
    other_x = bytes.fromhex(KAT["wrong_keys"]["other_x25519_secret_hex"])
    # another ML-KEM key: pqcrypto generates an expanded key pair of its own (the KAT seed cannot be expanded here — said in pq.py)
    from pqcrypto.kem import ml_kem_768  # type: ignore

    _pub, other_kem = ml_kem_768.keygen()
    for label, cred in [("other x25519, right ml-kem", HybridKey(other_x, good_kem)), ("right x25519, other ml-kem", HybridKey(good_x, other_kem)), ("both other", HybridKey(other_x, other_kem))]:
        r = restore_capsule(dir=cap, dest_dir=tmp_path / label.replace(" ", "_"), recipient=cred, expected_owner_pub=KAT["keys"]["owner_id"])
        assert not r.ok and [f["class"] for f in r.report["failures"]] == ["wrong-key"], label


@needs_backend
def test_signature_kat_both_halves_and_the_legacy_signature():
    msg = SIG["message_utf8"].encode("utf-8")
    h = {"spec": "ohana-capsule/0.2", "owner": SIG["owner"]}
    sig = base64.urlsafe_b64decode(SIG["signature"] + "==")
    assert len(sig) == SIG["signature_bytes"] == 3373
    # verify_signature prefixes the spec itself; the KAT message is a plain detached message, so check the halves directly
    from ohcap.prims import ed25519_verify

    ed = ed25519_verify(base64.urlsafe_b64decode(SIG["owner"]["ed25519_pub"] + "="), msg, sig[:64])
    ml = pq.mldsa_verify(base64.urlsafe_b64decode(SIG["owner"]["mldsa65_pub"] + "=="), msg, sig[64:])
    assert ed and ml
    for m in SIG["must_refuse"]:
        if m.get("against") == "owner_id" or len(m["signature"]) != SIG["signature_chars"]:
            continue  # the string-anchor and the 86-char cases are shapes the header layer refuses before any half is checked
        bad = base64.urlsafe_b64decode(m["signature"] + "==")
        ed_b = ed25519_verify(base64.urlsafe_b64decode(SIG["owner"]["ed25519_pub"] + "="), msg, bad[:64])
        ml_b = pq.mldsa_verify(base64.urlsafe_b64decode(SIG["owner"]["mldsa65_pub"] + "=="), msg, bad[64:])
        assert not (ed_b and ml_b), m["case"]
        if "ed25519" in m["expect"]:
            assert ed_b == m["expect"]["ed25519"] and ml_b == m["expect"]["mldsa65"], m["case"]
    assert h  # (the header layer's own verify_signature is covered by the capsule KAT above)


def test_without_the_backend_a_0_2_capsule_is_pq_unsupported_never_a_classical_only_pass(tmp_path, monkeypatch):
    monkeypatch.setattr(pq, "BACKEND", None)
    assert not pq.available()
    cap = materialize(KAT["capsule_files"], tmp_path / "cap")
    v = verify_capsule(dir=cap, expected_owner_pub=KAT["keys"]["owner_id"])
    assert not v.ok and not v.trusted and "pq-unsupported" in v.classes(), v.errors
    r = restore_capsule(dir=cap, dest_dir=tmp_path / "dest", recipient=hybrid_key(), expected_owner_pub=KAT["keys"]["owner_id"])
    assert not r.ok and [f["class"] for f in r.report["failures"]] == ["pq-unsupported"] and not (tmp_path / "dest").exists()
    # the hybrid wrap alone (a header that verified) is also refused out loud
    from ohcap.wraps import unwrap_cdk

    h = parse_header(KAT["capsule_files"]["capsule.json"].encode("utf-8"))
    with pytest.raises(CapsuleError) as e:
        unwrap_cdk(h["wrapped_keys"], hybrid_key())
    assert e.value.cls == "pq-unsupported"


def test_a_0_1_capsule_is_untouched_by_the_backend_switch(tmp_path, monkeypatch):
    """The classical vectors (capsule-v1.json) verify with or without pqcrypto: 0.1 never asks for it."""
    v1 = json.loads((ROOT / "spec" / "vectors" / "capsule-v1.json").read_text("utf-8"))
    cap = materialize(v1["capsule_files"], tmp_path / "cap")
    monkeypatch.setattr(pq, "BACKEND", None)
    v = verify_capsule(dir=cap, expected_owner_pub=v1["keys"]["owner_pub"])
    assert v.ok and v.trusted, v.errors


@needs_backend
def test_the_cli_verifies_and_restores_a_0_2_capsule_with_both_key_files(tmp_path):
    cap = materialize(KAT["capsule_files"], tmp_path / "cap")
    x = tmp_path / "x25519.key"
    x.write_bytes(bytes.fromhex(KAT["keys"]["recipient_x25519_secret_hex"]))
    k = tmp_path / "mlkem.key"
    k.write_bytes(bytes.fromhex(KAT["keys"]["recipient_mlkem768_pkcs8_hex"]))
    for f in (x, k):
        os.chmod(f, 0o600)
    env = {"PATH": os.environ.get("PATH", "")}
    r = subprocess.run([sys.executable, "-I", str(OHCAP), "verify", str(cap), "--owner-pub", KAT["keys"]["owner_id"], "--json"], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stdout + r.stderr
    assert json.loads(r.stdout)["trusted"] is True
    r = subprocess.run([sys.executable, "-I", str(OHCAP), "restore", str(cap), "--dest", str(tmp_path / "dest"), "--hydrate", "full", "--x25519-key-file", str(x), "--mlkem-key-file", str(k), "--owner-pub", KAT["keys"]["owner_id"], "--json"], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stdout + r.stderr
    assert (tmp_path / "dest" / "core" / "SOUL.md").exists()
    # the X25519 half alone does not open a hybrid wrap
    r = subprocess.run([sys.executable, "-I", str(OHCAP), "restore", str(cap), "--dest", str(tmp_path / "dest3"), "--x25519-key-file", str(x), "--owner-pub", KAT["keys"]["owner_id"]], capture_output=True, text=True, env=env)
    assert r.returncode == 1 and "wrong-key" in (r.stdout + r.stderr)
    # --owner-bundle FILE (the public owner-bundle.json of keygen --pq) anchors too; both at once is a usage error; the Ed25519 half alone is owner-untrusted
    bundle = tmp_path / "owner-bundle.json"
    bundle.write_text(json.dumps({"alg": "hybrid-ed25519-mldsa65", "owner_id": KAT["keys"]["owner_id"], **KAT["keys"]["owner"]}), "utf-8")
    r = subprocess.run([sys.executable, "-I", str(OHCAP), "verify", str(cap), "--owner-bundle", str(bundle), "--json"], capture_output=True, text=True, env=env)
    assert r.returncode == 0 and json.loads(r.stdout)["trusted"] is True and json.loads(r.stdout)["legacy"] is False, r.stdout + r.stderr
    r = subprocess.run([sys.executable, "-I", str(OHCAP), "verify", str(cap), "--owner-bundle", str(bundle), "--owner-pub", KAT["keys"]["owner_id"]], capture_output=True, text=True, env=env)
    assert r.returncode == 2
    r = subprocess.run([sys.executable, "-I", str(OHCAP), "verify", str(cap), "--owner-pub", KAT["keys"]["owner"]["ed25519_pub"], "--json"], capture_output=True, text=True, env=env)
    assert r.returncode == 1 and [e["class"] for e in json.loads(r.stdout)["errors"]] == ["owner-untrusted"]
    # --no-legacy: a 0.1 capsule under the bundle is refused
    v1 = json.loads((ROOT / "spec" / "vectors" / "capsule-v1.json").read_text("utf-8"))
    old = materialize(v1["capsule_files"], tmp_path / "v1")
    b2 = tmp_path / "b2.json"
    b2.write_text(json.dumps({"ed25519_pub": v1["keys"]["owner_pub"], "mldsa65_pub": KAT["keys"]["owner"]["mldsa65_pub"]}), "utf-8")
    r = subprocess.run([sys.executable, "-I", str(OHCAP), "verify", str(old), "--owner-bundle", str(b2), "--json"], capture_output=True, text=True, env=env)
    assert r.returncode == 0 and json.loads(r.stdout)["legacy"] is True, r.stdout + r.stderr
    r = subprocess.run([sys.executable, "-I", str(OHCAP), "verify", str(old), "--owner-bundle", str(b2), "--no-legacy", "--json"], capture_output=True, text=True, env=env)
    assert r.returncode == 1 and [e["class"] for e in json.loads(r.stdout)["errors"]] == ["owner-untrusted"], r.stdout + r.stderr
