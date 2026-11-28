# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Acceptance 1 — byte-exact: from the *inputs* of ``spec/vectors/capsule-v1.json``, Python ``create`` reproduces
``capsule.json``, ``capsule_id``, ``capsule.sig``, ``manifest.enc`` and every chunk file exactly; and Python restore/verify
meets every restore, negative and hostile expectation of the vectors."""

from __future__ import annotations

import base64
import hashlib
import os
from pathlib import Path

import pytest
from helpers.vectors import Sha256CtrRng, load_vectors, materialize_capsule, materialize_tree, vector_recipients

import ohcap
from ohcap import b64u
from ohcap.header import capsule_aad
from ohcap.prims import hkdf, normalize_passphrase, scrypt_kek, x25519_public_raw, x25519_shared

V = load_vectors()
KIDS = [r["kid"] for r in V["recipients"]]


def _tree_hashes(root: Path) -> dict[str, str]:
    out = {}
    for p in sorted(root.rglob("*")):
        if p.is_file() and p.name != "restore-report.json":
            out[str(p.relative_to(root))] = hashlib.sha256(p.read_bytes()).hexdigest()
    return out


@pytest.fixture(scope="module")
def made(tmp_path_factory):
    """Python-created capsule from the vector inputs, with the deterministic stream."""
    tmp = tmp_path_factory.mktemp("vec-create")
    src = tmp / "src"
    src.mkdir()
    materialize_tree(V["inputs"]["tree"], src)
    rng = Sha256CtrRng(V["rng"]["seed_hex"])
    recipients, _ = vector_recipients(V)
    i = V["inputs"]
    res = ohcap.create_capsule(
        src_dir=src, out_dir=tmp / "out", agent=i["agent"], policy=i["policy"], recipients=recipients,
        owner_secret_key=bytes.fromhex(V["keys"]["owner_seed_hex"]), ref_key=bytes.fromhex(V["keys"]["ref_key_hex"]),
        seq=i["seq"], previous=i["previous"], growth=i["growth"], probes=i["probes"], now=i["created"],
        chunk_size=i["chunk_size"], on_secret=i["on_secret"], rng=rng,
    )
    return res, rng


def test_create_is_byte_exact(made):
    res, _ = made
    d, exp = Path(res.dir), V["expected"]
    assert res.capsule_id == exp["capsule_id"]
    assert (d / "capsule.json").read_text(encoding="utf-8") == exp["header_text"]
    assert (d / "capsule.sig").read_text(encoding="ascii") == exp["capsule_sig"]
    assert hashlib.sha256((d / "manifest.enc").read_bytes()).hexdigest() == exp["manifest_enc_sha256"]
    assert (d / "manifest.enc").read_bytes() == base64.b64decode(V["capsule_files"]["manifest.enc"])
    assert len((d / "manifest.enc").read_bytes()) == exp["manifest_enc_bytes"]
    assert res.header["chunks"]["count"] == exp["chunk_count"]


def test_every_chunk_file_is_byte_exact(made):
    res, _ = made
    got = {p.name[:-6]: p.read_bytes() for p in (Path(res.dir) / "chunks").iterdir()}
    want = {n: base64.b64decode(b) for n, b in V["capsule_files"]["chunks"].items()}
    assert sorted(got) == sorted(want) == sorted(V["expected"]["chunk_names"])
    assert got == want
    # global chunk order = the manifest's chunk_ct_sha256 order
    from ohcap.canon import parse_strict

    assert V["expected"]["chunk_names"] == parse_strict(V["expected"]["manifest_text"])["chunk_ct_sha256"]


def _resolve(v):
    """``{repeat, times}`` strings and ``{nest: N}`` (the integer 1 wrapped in N one-element arrays) of ``create_checks`` (vectors README §1.4b)."""
    if isinstance(v, dict):
        if "repeat" in v:
            return v["repeat"] * v["times"]
        if "nest" in v:
            out = 1
            for _ in range(v["nest"]):
                out = [out]
            return out
        return {k: _resolve(x) for k, x in v.items()}
    return [_resolve(x) for x in v] if isinstance(v, list) else v


def test_create_checks_vectors_the_manifest_limits_give_exactly_the_documented_outcomes(tmp_path):
    """Spec §13.2 / vectors README §1.4b (CAP-6): lengths count code points, no control character in a lineage entry, ``equals`` nests at most 16 deep —
    ``create`` makes a capsule (``ok``) or refuses with ``manifest-malformed`` and writes nothing."""
    src = tmp_path / "src"
    src.mkdir()
    materialize_tree(V["inputs"]["tree"], src)
    i = V["inputs"]
    assert len(V["create_checks"]) >= 10
    assert {c["expect"] for c in V["create_checks"]} == {"ok", "manifest-malformed"}
    for c in V["create_checks"]:
        change = _resolve(c["change"])
        out = tmp_path / f"o-{c['id']}"
        try:
            ohcap.create_capsule(
                src_dir=src, out_dir=out, agent={**i["agent"], **change.get("agent", {})}, policy=i["policy"], recipients=[ohcap.RawRecipient("k", bytes([5]) * 32)],
                owner_secret_key=bytes(range(32)), ref_key=bytes([6]) * 32, probes=change.get("probes", []), chunk_size=i["chunk_size"], on_secret=i["on_secret"],
            )
            got = "ok"
        except ohcap.CapsuleError as e:
            got = e.cls
            assert not out.exists(), c["id"]
        assert got == c["expect"], c["id"]


def test_included_blocked_and_report_match(made):
    res, _ = made
    assert res.report["included"] == V["expected"]["included"]
    assert res.report["blocked"] == V["expected"]["blocked"]
    assert res.report["chunks"] == V["expected"]["chunk_count"]
    assert res.report["warnings"] == []


def test_manifest_plaintext_is_byte_exact(made):
    res, _ = made
    from ohcap.engine import MANIFEST_INFO
    from ohcap.prims import aead_open

    cdk = bytes.fromhex(V["expected"]["intermediates"]["cdk_hex"])
    h = res.header
    plain = aead_open(hkdf(cdk, MANIFEST_INFO, 32), b64u.decode(h["manifest"]["nonce"]), capsule_aad(h) + b"manifest", (Path(res.dir) / "manifest.enc").read_bytes())
    assert plain.decode("utf-8") == V["expected"]["manifest_text"]


def test_random_draws_follow_spec_13_7(made):
    _, rng = made
    assert rng.draws == [d["n"] for d in V["rng"]["draws"]], "create draws exactly cdk, salt, manifest nonce, then per recipient — nothing else"


def test_intermediates_match(made):
    """CDK, capsule_aad, manifest key/AAD, chunk-0 key/nonce/AAD and each wrap's KEK: re-derived independently."""
    res, _ = made
    h, inter = res.header, V["expected"]["intermediates"]
    cdk = bytes.fromhex(inter["cdk_hex"])
    aad = capsule_aad(h)
    assert aad.hex() == inter["capsule_aad_hex"]
    assert hkdf(cdk, b"ohana-capsule/0.1/manifest", 32).hex() == inter["manifest_key_hex"]
    assert (aad + b"manifest").hex() == inter["manifest_aad_hex"]
    assert hkdf(cdk, b"ohana-capsule/0.1/chunk/0", 32).hex() == inter["chunk_0"]["key_hex"]
    assert (b"\0" * 12).hex() == inter["chunk_0"]["nonce_hex"]
    assert (aad + (0).to_bytes(8, "big") + h["chunks"]["count"].to_bytes(8, "big")).hex() == inter["chunk_0"]["aad_hex"]
    by_kid = {w["kid"]: w for w in inter["wraps"]}
    pw = next(r for r in V["recipients"] if r["type"] == "passphrase")
    w_pass = next(w for w in h["wrapped_keys"] if w["type"] == "passphrase")
    assert normalize_passphrase(pw["passphrase"]).hex() == by_kid[pw["kid"]]["passphrase_nfc_utf8_hex"]
    assert scrypt_kek(normalize_passphrase(pw["passphrase"]), b64u.decode(w_pass["salt"])).hex() == by_kid[pw["kid"]]["kek_hex"]
    xr = next(r for r in V["recipients"] if r["type"] == "x25519")
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey

    e = X25519PrivateKey.from_private_bytes(bytes.fromhex(by_kid[xr["kid"]]["ephemeral_secret_hex"]))
    E, R = x25519_public_raw(e), b64u.decode(xr["recipient_public"])
    shared = x25519_shared(e, R)
    assert shared.hex() == by_kid[xr["kid"]]["shared_hex"]
    assert hkdf(shared + E + R, b"ohana-capsule/0.1/wrap/x25519", 32).hex() == by_kid[xr["kid"]]["kek_hex"]
    assert by_kid["device-1"]["kek_hex"] == next(r for r in V["recipients"] if r["type"] == "raw")["key_hex"]


def test_agent_ref_and_owner_pub_match_keys():
    from ohcap.prims import agent_ref_bytes, ed25519_public_raw, load_ed25519_private

    keys = V["keys"]
    assert b64u.encode(ed25519_public_raw(load_ed25519_private(bytes.fromhex(keys["owner_seed_hex"])))) == keys["owner_pub"]
    assert b64u.encode(agent_ref_bytes(bytes.fromhex(keys["ref_key_hex"]), V["inputs"]["agent"]["slug"])) == keys["agent_ref"]


# --------------------------------------------------------------------------------------------------- restores


@pytest.mark.parametrize("kid", KIDS)
@pytest.mark.parametrize("which", range(len(V["restores"])), ids=[f"{r['hydrate']}" for r in V["restores"]])
def test_restore_matches_vectors(tmp_path, kid, which):
    """3 wrap types × core / project(example.org) / full: the restored tree and ``restore-report.json`` byte for byte."""
    rs = V["restores"][which]
    cap = materialize_capsule(V["capsule_files"], tmp_path / "cap")
    _, cred = vector_recipients(V)
    dest = tmp_path / "dest"
    res = ohcap.restore_capsule(dir=cap, dest_dir=dest, recipient=cred[kid], hydrate=rs["hydrate"], project=rs["project"], now=V["inputs"]["restore_now"], expected_owner_pub=V["keys"]["owner_pub"])
    assert res.ok and res.kept and res.dest_dir == str(dest)
    assert _tree_hashes(dest) == rs["files"]
    assert (dest / "restore-report.json").read_text(encoding="utf-8") == rs["report_text"]
    # the in-memory report is the very same document
    assert ohcap.canonicalize(res.report).decode("utf-8") == rs["report_text"]
    assert [p.name for p in tmp_path.iterdir() if ".ohcap-restore-" in p.name] == [], "no staging directory is left behind"


def test_restored_modes(tmp_path):
    cap = materialize_capsule(V["capsule_files"], tmp_path / "cap")
    _, cred = vector_recipients(V)
    dest = tmp_path / "dest"
    assert ohcap.restore_capsule(dir=cap, dest_dir=dest, recipient=cred["device-1"], hydrate="full", expected_owner_pub=V["keys"]["owner_pub"]).ok
    assert (dest / "core/run.sh").stat().st_mode & 0o777 == 0o755  # 0o755 & 0o755 | 0o600
    assert (dest / "core/SOUL.md").stat().st_mode & 0o777 == 0o644
    assert (dest / "restore-report.json").stat().st_mode & 0o777 == 0o600
    assert (dest / "core").stat().st_mode & 0o777 == 0o700
    assert dest.stat().st_mode & 0o777 == 0o700


# ---------------------------------------------------------------------------------------- negative (tamper classes)


def _apply(op: dict, root: Path) -> None:
    def p(name):
        return root / name

    if op["op"] == "replace":
        t = p(op["file"]).read_text(encoding="utf-8")
        assert op["find"] in t
        p(op["file"]).write_text(t.replace(op["find"], op["replace"]), encoding="utf-8")
    elif op["op"] == "flip":
        b = bytearray(p(op["file"]).read_bytes())
        b[op["byte"]] ^= op["mask"]
        p(op["file"]).write_bytes(bytes(b))
    elif op["op"] == "append":
        with open(p(op["file"]), "ab") as f:
            f.write(op["text"].encode("utf-8"))
    elif op["op"] == "delete":
        p(op["file"]).unlink()
    elif op["op"] == "add":
        p(op["file"]).write_text(op["text"], encoding="utf-8")
    elif op["op"] == "swap":
        a, b = p(op["files"][0]), p(op["files"][1])
        da, db = a.read_bytes(), b.read_bytes()
        a.write_bytes(db)
        b.write_bytes(da)
    else:  # pragma: no cover
        raise AssertionError(op["op"])


@pytest.mark.parametrize("neg", V["negative"], ids=[n["id"] for n in V["negative"]])
def test_negative_vectors(tmp_path, neg):
    cap = materialize_capsule(V["capsule_files"], tmp_path / "cap")
    _apply(neg, cap)
    # shallow verify yields EXACTLY the expected set of classes
    r = ohcap.verify_capsule(dir=cap, expected_owner_pub=V["keys"]["owner_pub"])
    assert not r.ok
    assert r.classes() == set(neg["verify_classes"]), r.errors
    # restore (raw key, full) fails with the expected FIRST class — or succeeds when the vector says null
    rec_raw = bytes.fromhex(next(x for x in V["recipients"] if x["type"] == "raw")["key_hex"])
    dest = tmp_path / "dest"
    res = ohcap.restore_capsule(dir=cap, dest_dir=dest, recipient=ohcap.RawKey(rec_raw), hydrate="full", now=V["inputs"]["restore_now"], expected_owner_pub=V["keys"]["owner_pub"])
    if neg["restore_failure_class"] is None:
        assert res.ok
    else:
        assert not res.ok and res.report["failures"][0]["class"] == neg["restore_failure_class"]
        assert not dest.exists(), "a failed restore leaves no destination"
        assert res.dest_dir is None and not res.kept
    assert [p for p in tmp_path.iterdir() if ".ohcap-restore-" in p.name] == []


# ------------------------------------------------------------------------------------------------ hostile manifests


@pytest.mark.parametrize("h", V["hostile"], ids=[h["name"] for h in V["hostile"]])
def test_hostile_vectors(tmp_path, h):
    cap = materialize_capsule(h["capsule_files"], tmp_path / "cap")
    assert ohcap.verify_capsule(dir=cap, expected_owner_pub=V["keys"]["owner_pub"]).ok, "forged-but-signed capsules are cryptographically fine: shallow verify passes"
    raw = ohcap.RawKey(bytes.fromhex(next(x for x in V["recipients"] if x["type"] == "raw")["key_hex"]))
    dest = tmp_path / "dest"
    res = ohcap.restore_capsule(dir=cap, dest_dir=dest, recipient=raw, hydrate="full", expected_owner_pub=V["keys"]["owner_pub"])
    assert not res.ok and res.report["failures"][0]["class"] == h["expect"]["restore_failure_class"]
    assert not dest.exists()
    # nothing escaped: neither the traversal target nor anything beside dest
    assert sorted(os.listdir(tmp_path)) == ["cap"]
    deep = ohcap.verify_capsule(dir=cap, deep=raw, expected_owner_pub=V["keys"]["owner_pub"])
    assert h["expect"]["deep_verify_has_class"] in deep.classes()


def test_vectors_file_is_synthetic_and_consistent():
    """The vectors file is the contract: it carries no real-looking secret, and its own bookkeeping agrees."""
    assert V["spec"] == ohcap.SPEC
    assert len(V["expected"]["chunk_names"]) == V["expected"]["chunk_count"] == len(V["capsule_files"]["chunks"])
    text = (Path(__file__).resolve().parents[3] / "spec/vectors/capsule-v1.json").read_text(encoding="utf-8")
    assert "BEGIN PRIVATE KEY" not in text and "AKIA" not in text


def test_python_create_then_node_vectors_idempotent(made, tmp_path):
    """Creating twice with the same stream into the same out_dir is refused (the id is the content): ``exists``."""
    res, _ = made
    src = tmp_path / "src"
    src.mkdir()
    materialize_tree(V["inputs"]["tree"], src)
    recipients, _ = vector_recipients(V)
    i = V["inputs"]
    with pytest.raises(ohcap.CapsuleError) as ei:
        ohcap.create_capsule(
            src_dir=src, out_dir=Path(res.dir).parent, agent=i["agent"], policy=i["policy"], recipients=recipients,
            owner_secret_key=bytes.fromhex(V["keys"]["owner_seed_hex"]), ref_key=bytes.fromhex(V["keys"]["ref_key_hex"]),
            seq=i["seq"], previous=i["previous"], growth=i["growth"], probes=i["probes"], now=i["created"],
            chunk_size=i["chunk_size"], on_secret=i["on_secret"], rng=Sha256CtrRng(V["rng"]["seed_hex"]),
        )
    assert ei.value.cls == "exists"
    leftovers = [p.name for p in Path(res.dir).parent.iterdir() if p.name.startswith(".capsule-tmp")]
    assert leftovers == [], "all or nothing: no temporary directory remains after a refusal"


# ------------------------------------------------------------------------------- the trust anchor (spec §4, §13.6; CAP-1)


class _Counting:
    """A counting storage adapter: which objects does an operation ask for?"""

    supports_limit = True

    def __init__(self, directory):
        self.inner, self.calls = ohcap.fs_source(directory), []

    def __call__(self, name, limit=None):
        self.calls.append(name)
        return self.inner(name, limit)


RAW = ohcap.RawKey(bytes.fromhex(next(x for x in V["recipients"] if x["type"] == "raw")["key_hex"]))


@pytest.mark.parametrize("case", V["trust"], ids=[c["id"] for c in V["trust"]])
def test_trust_vectors(tmp_path, case, monkeypatch):
    """The six anchor cases: verdicts of verify and restore, `trusted`, and that a refusal happens AT THE HEADER (no manifest, no
    chunk requested, no key derived, nothing written)."""
    exp = case["expect"]
    cap = materialize_capsule(V["capsule_files"], tmp_path / "cap")
    kw = dict(expected_owner_pub=case["expected_owner_pub"], allow_untrusted=case["allow_untrusted"])
    v = ohcap.verify_capsule(dir=cap, **kw)
    assert v.ok is exp["verify_ok"] and v.classes() == set(exp["verify_classes"]) and v.trusted is exp["trusted"], v.errors
    assert ohcap.inspect_capsule_header(dir=cap, **kw)["trusted"] is exp["trusted"]
    from ohcap import restore as restore_mod

    derived = []
    real = restore_mod.unwrap_cdk
    monkeypatch.setattr(restore_mod, "unwrap_cdk", lambda *a, **k: (derived.append(1), real(*a, **k))[1])
    spy = _Counting(cap)
    dest = tmp_path / "dest"
    res = ohcap.restore_capsule(source=spy, dest_dir=dest, recipient=RAW, hydrate="core", now=V["inputs"]["restore_now"], **kw)
    assert res.ok is exp["restore_ok"]
    if exp["restore_ok"]:
        assert res.report["owner_trusted"] is exp["restore_owner_trusted"] and res.trusted is exp["trusted"]
        assert (dest / "core" / "SOUL.md").exists()
    else:
        assert res.report["failures"][0]["class"] == exp["restore_failure_class"] and not dest.exists() and exp["restore_writes"] is False
        assert res.trusted is False
        assert spy.calls == ["capsule.json", "capsule.sig"], "refused at the header: no manifest and no chunk was requested"
        assert derived == [], "... and no key was derived"


def test_stranger_capsule_vector(tmp_path):
    """CAP-1: someone else built, signed and addressed a valid capsule to the owner's PUBLIC recovery key."""
    s = V["stranger"]
    cap = materialize_capsule(s["capsule_files"], tmp_path / "cap")
    secret = bytes.fromhex(next(x for x in V["recipients"] if x["type"] == "x25519")["recipient_secret_hex"])
    cred = ohcap.X25519Key(secret, s["recipient_kid"])
    assert s["stranger_owner_pub"] != V["keys"]["owner_pub"]
    # structurally and cryptographically valid: with the opt-out, verify passes (and the stranger's key is what it says it is)
    ok = ohcap.verify_capsule(dir=cap, allow_untrusted=True, deep=cred)
    assert ok.ok and not ok.trusted and ok.header["owner_pub"] == s["stranger_owner_pub"]
    assert ohcap.verify_capsule(dir=cap, expected_owner_pub=s["stranger_owner_pub"]).trusted, "(its own key is, of course, a match for itself)"
    exp = s["expect"]
    none = ohcap.restore_capsule(dir=cap, dest_dir=tmp_path / "d1", recipient=cred, hydrate="full")
    assert not none.ok and none.report["failures"][0]["class"] == exp["no_anchor"]["failure_class"] and not (tmp_path / "d1").exists()
    owners = ohcap.restore_capsule(dir=cap, dest_dir=tmp_path / "d2", recipient=cred, hydrate="full", expected_owner_pub=V["keys"]["owner_pub"])
    assert not owners.ok and owners.report["failures"][0]["class"] == exp["with_the_owners_key"]["failure_class"] and not (tmp_path / "d2").exists()
    both = ohcap.restore_capsule(dir=cap, dest_dir=tmp_path / "d3", recipient=cred, hydrate="full", expected_owner_pub=V["keys"]["owner_pub"], allow_untrusted=True)
    assert not both.ok and both.report["failures"][0]["class"] == "owner-untrusted" and not (tmp_path / "d3").exists(), "an anchor, once given, always wins"
    loud = ohcap.restore_capsule(dir=cap, dest_dir=tmp_path / "d4", recipient=cred, hydrate="full", allow_untrusted=True)
    assert loud.ok is exp["allow_untrusted"]["ok"] and loud.report["owner_trusted"] is exp["allow_untrusted"]["owner_trusted"] and not loud.trusted
    assert (tmp_path / "d4" / "core" / "SOUL.md").exists()


@pytest.mark.parametrize("optout", [1, "true", "yes", [1], {"a": 1}, None, False, 0, ""], ids=repr)
def test_only_the_boolean_true_is_an_opt_out(tmp_path, optout):
    cap = materialize_capsule(V["capsule_files"], tmp_path / "cap")
    res = ohcap.restore_capsule(dir=cap, dest_dir=tmp_path / "dest", recipient=RAW, allow_untrusted=optout)
    assert not res.ok and res.report["failures"][0]["class"] == "owner-untrusted" and not (tmp_path / "dest").exists()
    assert ohcap.verify_capsule(dir=cap, allow_untrusted=optout).classes() == {"owner-untrusted"}


def test_the_anchor_may_be_given_as_text_or_as_32_raw_bytes_and_a_mistyped_one_is_an_error_not_no_anchor(tmp_path):
    cap = materialize_capsule(V["capsule_files"], tmp_path / "cap")
    raw_pub = ohcap.b64u.decode(V["keys"]["owner_pub"])
    assert ohcap.verify_capsule(dir=cap, expected_owner_pub=raw_pub).trusted
    for bad in ("", "short", V["keys"]["owner_pub"] + "=", V["keys"]["owner_pub"][:-1], b"x" * 31, 12345, ["a"]):
        with pytest.raises(ohcap.CapsuleError) as ei:
            ohcap.verify_capsule(dir=cap, expected_owner_pub=bad, allow_untrusted=True)  # even WITH the opt-out: never silently "no anchor"
        assert ei.value.cls == "bad-options"
        with pytest.raises(ohcap.CapsuleError):
            ohcap.restore_capsule(dir=cap, dest_dir=tmp_path / "d", recipient=RAW, expected_owner_pub=bad, allow_untrusted=True)
    assert not (tmp_path / "d").exists()
