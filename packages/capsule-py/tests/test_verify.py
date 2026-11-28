# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""verify (spec §8): shallow (no key) reports the *set* of classes; deep (a key) authenticates everything; neither writes."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path

import pytest
from helpers.common import RAW_KEY, basic_files, create, make_tree, owner_pub

import ohcap
from ohcap import PassphraseRecipient, RawKey, RawRecipient, X25519Recipient
from ohcap import b64u


def snapshot(root: Path) -> dict[str, str]:
    out = {}
    for p in sorted(root.rglob("*")):
        st = p.lstat()
        out[str(p.relative_to(root))] = f"{st.st_mode:o}:{st.st_size}:{st.st_mtime_ns}:" + (hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() and not p.is_symlink() else "")
    return out


@pytest.fixture()
def cap(work) -> Path:
    src = make_tree(work / "src", basic_files())
    return Path(create(src, work / "out").dir)


def test_fresh_capsule_verifies_shallow_and_deep_and_does_not_write(cap):
    before = snapshot(cap)
    r = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=cap)
    assert r.ok and r.errors == [] and not r.deep and r.capsule_id == cap.name and r.header["seq"] == 1
    assert r.trusted, "signature valid ∧ id valid ∧ the owner key matches the anchor"
    d = ohcap.verify_capsule(dir=cap, deep=RawKey(RAW_KEY), expected_owner_pub=owner_pub())
    assert d.ok and d.deep and d.trusted and d.to_dict()["errors"] == []
    assert snapshot(cap) == before, "verify is read-only"


def test_verify_refuses_without_a_trust_anchor_unless_told_loudly(cap):
    """CAP-1: no expected owner key and no explicit opt-out ⇒ `owner-untrusted`; the opt-out accepts but never trusts."""
    r = ohcap.verify_capsule(dir=cap)
    assert not r.ok and r.classes() == {"owner-untrusted"} and not r.trusted
    loud = ohcap.verify_capsule(dir=cap, allow_untrusted=True)
    assert loud.ok and not loud.trusted and loud.errors == []
    deep = ohcap.verify_capsule(dir=cap, deep=RawKey(RAW_KEY))
    assert deep.deep and deep.classes() == {"owner-untrusted"}, "deep verify still looks (and finds nothing else wrong), but the capsule is not accepted as the owner's"
    assert ohcap.verify_capsule(dir=cap, deep=RawKey(RAW_KEY), allow_untrusted=True).ok


def test_wrong_expected_owner_is_a_class_of_its_own(cap):
    other = b64u.encode(bytes(range(32)))
    r = ohcap.verify_capsule(dir=cap, expected_owner_pub=other)
    assert not r.ok and r.classes() == {"owner-untrusted"} and not r.trusted
    # an anchor, once given, always wins: the opt-out does not rescue a capsule from another owner
    r2 = ohcap.verify_capsule(dir=cap, expected_owner_pub=other, allow_untrusted=True)
    assert not r2.ok and r2.classes() == {"owner-untrusted"} and not r2.trusted
    with pytest.raises(ohcap.CapsuleError) as ei:
        ohcap.verify_capsule(dir=cap, expected_owner_pub="not b64u!")
    assert ei.value.cls == "bad-options"


def test_trusted_is_never_true_when_the_signature_or_the_id_is_wrong_even_if_owner_pub_matches(cap):
    """CAP-8: `owner_pub` is public — anyone can copy the expected key into a header. `trusted = sig_ok ∧ id_ok ∧ owner_matches`."""
    anchor = owner_pub()
    good = ohcap.verify_capsule(dir=cap, expected_owner_pub=anchor)
    assert good.ok and good.trusted
    sig = (cap / "capsule.sig").read_bytes()
    (cap / "capsule.sig").write_bytes(b"A" * 86)  # well-formed, wrong
    bad_sig = ohcap.verify_capsule(dir=cap, expected_owner_pub=anchor)
    assert bad_sig.classes() == {"signature-invalid"} and not bad_sig.ok and bad_sig.trusted is False, "the owner key matched; the signature did not"
    assert ohcap.inspect_capsule_header(dir=cap, expected_owner_pub=anchor)["trusted"] is False
    (cap / "capsule.sig").write_bytes(sig)
    (cap / "capsule.sig").write_bytes(sig[:-1] + b"\n")  # malformed
    assert ohcap.verify_capsule(dir=cap, expected_owner_pub=anchor).trusted is False
    (cap / "capsule.sig").unlink()
    assert ohcap.verify_capsule(dir=cap, expected_owner_pub=anchor).trusted is False
    (cap / "capsule.sig").write_bytes(sig)
    h = (cap / "capsule.json").read_text()
    (cap / "capsule.json").write_text(h.replace('"seq":1', '"seq":2').replace('"previous":null', '"previous":"' + "a" * 64 + '"'))  # id and signature no longer cover the header
    bad_id = ohcap.verify_capsule(dir=cap, expected_owner_pub=anchor)
    assert {"capsule-id-mismatch", "signature-invalid"} <= bad_id.classes() and bad_id.trusted is False


def test_a_missing_or_unreadable_capsule_directory_is_reported_not_raised(work):
    """Spec §13.8 (decided 28 Nov, SPEC-NOTES X-SYS-1): `capsule-missing` — the capsule directory itself cannot be read — is normative and an implementation MUST use it
    (ohcap said `source-unreadable`). A directory that exists but holds nothing is `header-missing`, as ever."""
    r = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=work / "nowhere")
    assert not r.ok and r.classes() == {"capsule-missing"} and r.header is None and r.trusted is False
    (work / "afile").write_text("x")
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=work / "afile").classes() == {"capsule-missing"}
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=work / "afile" / "below").classes() == {"capsule-missing"}
    assert "capsule-missing" in ohcap.ERROR_CLASSES
    assert ohcap.verify_capsule(dir=work / "nowhere", allow_untrusted=True).classes() == {"capsule-missing"}, "the refusal for a missing capsule does not depend on the trust setting"
    empty = work / "empty"
    empty.mkdir()
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=empty).classes() == {"header-missing"}


@pytest.mark.parametrize("what", ["file", "directory", "symlink-to-file", "symlink-to-dir", "fifo"])
def test_stray_entries_in_the_capsule_directory(cap, what, work):
    target = cap / "stray"
    if what == "file":
        target.write_text("x")
    elif what == "directory":
        target.mkdir()
    elif what == "symlink-to-file":
        os.symlink(cap / "capsule.json", target)
    elif what == "symlink-to-dir":
        os.symlink(work, target)
    else:
        os.mkfifo(target)
    r = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=cap)
    assert r.classes() == {"unexpected-entry"} and not r.ok


def test_stray_entries_inside_chunks(cap):
    chunks = cap / "chunks"
    (chunks / "notes.txt").write_text("x")
    (chunks / ("0" * 64 + ".chunk.bak")).write_text("x")
    (chunks / "sub").mkdir()
    real = sorted(p for p in chunks.iterdir() if p.name.endswith(".chunk"))[0]
    os.symlink(real, chunks / ("f" * 64 + ".chunk"))
    r = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=cap)
    assert r.classes() == {"unexpected-entry"}, r.errors
    assert len([e for e in r.errors if e["class"] == "unexpected-entry"]) == 4


def test_a_valid_named_chunk_with_other_content_is_a_hash_mismatch_and_a_count_surplus(cap):
    (cap / "chunks" / ("a" * 64 + ".chunk")).write_bytes(b"not what the name says")
    r = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=cap)
    assert r.classes() == {"chunk-hash-mismatch", "chunk-count-mismatch"}


def test_symlinked_header_is_never_followed(cap, work):
    (work / "elsewhere.json").write_bytes((cap / "capsule.json").read_bytes())
    (cap / "capsule.json").unlink()
    os.symlink(work / "elsewhere.json", cap / "capsule.json")
    r = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=cap)
    assert not r.ok and "unexpected-entry" in r.classes() and "source-unreadable" in r.classes()


def test_symlinked_chunks_directory_is_refused(cap, work):
    os.rename(cap / "chunks", work / "real-chunks")
    os.symlink(work / "real-chunks", cap / "chunks")
    r = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=cap)
    assert not r.ok and "unexpected-entry" in r.classes()
    assert ohcap.restore_capsule(expected_owner_pub=owner_pub(), dir=cap, dest_dir=work / "dest", recipient=RawKey(RAW_KEY), hydrate="full").report["failures"][0]["class"] == "source-unreadable"


def test_shallow_verify_reports_the_set_not_just_the_first(cap):
    (cap / "capsule.sig").write_bytes(b"A" * 86)
    (cap / "stray").write_text("x")
    chunk = sorted((cap / "chunks").iterdir())[0]
    chunk.write_bytes(chunk.read_bytes()[:-1] + b"\x00")
    mf = (cap / "manifest.enc").read_bytes()
    (cap / "manifest.enc").write_bytes(mf[:-1] + bytes([mf[-1] ^ 1]))
    r = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=cap)
    assert r.classes() == {"signature-invalid", "unexpected-entry", "chunk-hash-mismatch", "manifest-hash-mismatch"}


def test_chunk_count_must_match_the_header(cap):
    for p in sorted((cap / "chunks").iterdir())[:2]:
        p.unlink()
    r = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=cap)
    assert r.classes() == {"chunk-count-mismatch"} and "2 chunk file(s)" not in r.errors[0]["message"]


def test_missing_manifest_and_signature(cap):
    (cap / "manifest.enc").unlink()
    (cap / "capsule.sig").unlink()
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=cap).classes() == {"manifest-missing", "signature-missing"}


# ------------------------------------------------------------------------------------------------ chain (previous)


def test_previous_chain(work):
    src = make_tree(work / "src", basic_files())
    one = create(src, work / "out")
    two = create(src, work / "out", seq=2, previous=one.capsule_id, now="2026-11-28T05:00:00Z")
    three = create(src, work / "out", seq=3, previous=two.capsule_id, now="2026-11-28T06:00:00Z")
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=two.dir, previous_dir=one.dir).ok
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=three.dir, previous_dir=two.dir).ok
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=three.dir, previous_dir=one.dir).classes() == {"previous-mismatch"}  # skipped a link
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=one.dir, previous_dir=two.dir).classes() == {"previous-mismatch"}  # seq 1 has no predecessor
    other = create(src, work / "out2", seq=2, previous=one.capsule_id, now="2026-11-28T05:00:00Z", rng=lambda n: b"\x07" * n)
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=other.dir, previous_dir=one.dir).ok
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=two.dir, previous_dir=other.dir).classes() == {"previous-mismatch"}  # right seq, wrong id
    (Path(one.dir) / "capsule.sig").write_bytes(b"A" * 86)
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=two.dir, previous_dir=one.dir).classes() == {"previous-invalid"}
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=two.dir, previous_dir=work / "nope").classes() == {"previous-invalid"}


def test_a_chain_cannot_jump_to_another_owner_or_agent(work):
    """Chain semantics, judged WITHOUT an anchor (the explicit opt-out) so the owner/agent comparison itself is what fails."""
    src = make_tree(work / "src", basic_files())
    one = create(src, work / "out")
    other_agent = create(src, work / "out2", seq=2, previous=one.capsule_id, agent={**ohcap_agent(), "slug": "bria", "name": "Bria"}, now="2026-11-28T05:00:00Z")
    assert ohcap.verify_capsule(allow_untrusted=True, dir=other_agent.dir, previous_dir=one.dir).classes() == {"previous-mismatch"}
    other_owner = create(src, work / "out3", seq=2, previous=one.capsule_id, owner_secret_key=hashlib.sha256(b"x").digest(), now="2026-11-28T05:00:00Z")
    assert ohcap.verify_capsule(allow_untrusted=True, dir=other_owner.dir, previous_dir=one.dir).classes() == {"previous-mismatch"}


def test_the_previous_capsule_is_held_to_the_same_trust_anchor(work):
    """Spec §13.6: the predecessor must satisfy the SAME anchor — a chain cannot launder a stranger's capsule through our own."""
    src = make_tree(work / "src", basic_files())
    stranger_seed = hashlib.sha256(b"a stranger").digest()
    stranger_one = create(src, work / "s", owner_secret_key=stranger_seed)
    ours_two = create(src, work / "o", seq=2, previous=stranger_one.capsule_id, now="2026-11-28T05:00:00Z")  # ours, but "continuing" a stranger's capsule
    r = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=ours_two.dir, previous_dir=stranger_one.dir)
    assert r.classes() == {"previous-invalid"}, r.errors
    unanchored = ohcap.verify_capsule(dir=ours_two.dir, previous_dir=stranger_one.dir)
    assert unanchored.classes() == {"owner-untrusted", "previous-invalid"}, "no anchor: both are refused"
    loud = ohcap.verify_capsule(allow_untrusted=True, dir=ours_two.dir, previous_dir=stranger_one.dir)
    assert loud.classes() == {"previous-mismatch"}, "the opt-out judges the chain itself: another owner is a mismatch"


def ohcap_agent() -> dict:
    from helpers.common import AGENT

    return dict(AGENT)


# --------------------------------------------------------------------------------------------------------- deep


def test_deep_with_every_credential_type_and_kid_pinning(work):
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey

    x = X25519PrivateKey.generate()
    xpub = b64u.encode(x.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw))
    src = make_tree(work / "src", basic_files())
    res = create(src, work / "out", recipients=[PassphraseRecipient("pw", "correct horse"), X25519Recipient("rec", xpub), RawRecipient("dev", RAW_KEY)])
    d = res.dir
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=d, deep=ohcap.Passphrase("correct horse")).ok
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=d, deep=ohcap.X25519Key(x)).ok
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=d, deep=ohcap.X25519Key(x.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption()))).ok
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=d, deep=RawKey(RAW_KEY, "dev")).ok
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=d, deep={"type": "raw", "key": RAW_KEY}).ok, "Node-style dict credentials are accepted"
    for bad in (ohcap.Passphrase("wrong"), ohcap.X25519Key(X25519PrivateKey.generate()), RawKey(bytes(32)), RawKey(RAW_KEY, "nope"), RawKey(RAW_KEY, "pw")):
        r = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=d, deep=bad)
        assert not r.ok and r.classes() == {"wrong-key"}, bad
    msgs = {ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=d, deep=bad).errors[0]["message"] for bad in (ohcap.Passphrase("wrong"), RawKey(bytes(32)), RawKey(RAW_KEY, "nope"))}
    assert len(msgs) == 1, "one uniform message for every cause (wrong passphrase, wrong key, wrong kid)"
    with pytest.raises(ohcap.CapsuleError) as ei:
        ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=d, deep="hunter2")  # type: ignore[arg-type]
    assert ei.value.cls == "bad-options"


# ------------------------------------------------------------------------------------------- inspect (header only)


def test_inspect_capsule_header_reads_only_header_and_signature(cap):
    seen: list[str] = []
    fs = ohcap.fs_source(cap)

    def spy(name, limit=None):
        seen.append(name)
        return fs(name, limit)

    spy.supports_limit = True  # type: ignore[attr-defined]
    r = ohcap.inspect_capsule_header(source=spy, expected_owner_pub=owner_pub())
    assert r["ok"] and r["trusted"] and r["capsule_id"] == cap.name and seen == ["capsule.json", "capsule.sig"]
    unanchored = ohcap.inspect_capsule_header(dir=cap)
    assert not unanchored["ok"] and unanchored["trusted"] is False and unanchored["errors"][0]["class"] == "owner-untrusted", "same anchor rule as verify"
    loud = ohcap.inspect_capsule_header(dir=cap, allow_untrusted=True)
    assert loud["ok"] and loud["trusted"] is False
    bad = ohcap.inspect_capsule_header(dir=cap, expected_owner_pub=b64u.encode(bytes(32)))
    assert not bad["ok"] and bad["errors"][0]["class"] == "owner-untrusted"
    assert ohcap.inspect_capsule_header(expected_owner_pub=owner_pub(), source=lambda n: None)["errors"][0]["class"] == "header-missing"
    with pytest.raises(ohcap.CapsuleError):
        ohcap.inspect_capsule_header(expected_owner_pub=owner_pub())


def test_list_capsule_files_names_what_an_adapter_must_copy(cap):
    names = ohcap.list_capsule_files(cap)
    assert names[:3] == ["capsule.json", "capsule.sig", "manifest.enc"]
    assert all(n.startswith("chunks/") and n.endswith(".chunk") for n in names[3:]) and len(names) == 3 + len(list((cap / "chunks").iterdir()))
    assert ohcap.chunk_object_name("ab" * 32) == "chunks/" + "ab" * 32 + ".chunk"
    (cap / "chunks" / "stray.txt").write_text("x")
    assert "chunks/stray.txt" not in ohcap.list_capsule_files(cap)
