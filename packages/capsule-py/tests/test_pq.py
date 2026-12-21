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
from ohcap.errors import CapsuleError
from ohcap.header import owner_id_of, parse_header, verify_signature
from ohcap.restore import restore_capsule
from ohcap.verify import verify_capsule
from ohcap.wraps import HybridKey, Passphrase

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
    assert [w["type"] for w in h["wrapped_keys"]] == KAT["expected"]["wrap_types"]
    assert "owner_pub" not in h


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
