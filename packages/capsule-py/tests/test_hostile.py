# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Correctly signed capsules that lie: every manifest rule of §13.2/§13.3, every header rule of §13.1, and every way a chunk
can be wrong. Each fixture must be refused with the right class, leave nothing on disk, and be reported by deep verify.

The capsules are forged at the byte level (tests/helpers/forge.py) with the tests' own keys — the situation of a buggy or
hostile *signer*, which authentication alone cannot rule out."""

from __future__ import annotations

import copy
import hashlib
import os
from pathlib import Path

import pytest
from helpers import forge
from helpers.common import staging_leftovers

import ohcap
from ohcap import RawKey
from ohcap import b64u
from ohcap.canon import canonicalize

CRED = RawKey(forge.KEK)
PLAIN = [("core", [("core/SOUL.md", b"I am a forged-test machine.\n", 0o644)]), ("rest", [("memory/notes.md", b"remember the dawn\n" * 10, 0o644)])]


def run(f: forge.Forged, work: Path, *, expect: str, deep: str | None = "same", hydrate: str = "full", anchor: str = forge.OWNER_PUB, **kw):
    """Restore must fail with ``expect`` first, write nothing, leave no staging; deep verify must name the class too.
    (``anchor``: the owner key the capsule is expected to be signed by — forged capsules use the forge's owner unless a test says so.)"""
    cap = f.write(work / "cap")
    dest = work / "dest"
    res = ohcap.restore_capsule(expected_owner_pub=anchor, dir=cap, dest_dir=dest, recipient=CRED, hydrate=hydrate, **kw)
    assert not res.ok, "the hostile capsule was restored"
    assert res.report["failures"][0]["class"] == expect, res.report["failures"]
    assert not dest.exists() and res.dest_dir is None and not res.kept
    assert staging_leftovers(work) == [] and sorted(os.listdir(work)) == ["cap"], "nothing escaped, nothing left behind"
    want = expect if deep == "same" else deep
    if want:
        v = ohcap.verify_capsule(expected_owner_pub=anchor, dir=cap, deep=CRED)
        assert want in v.classes() or want in {e["class"] for e in v.errors}, v.errors


def sound(work: Path) -> forge.Forged:
    """Sanity: an unmodified forged capsule restores — so every refusal below is caused by its one deliberate fault."""
    f = forge.build(PLAIN)
    base = work.parent / "sound"
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=f.write(base / "cap"), dest_dir=base / "dest", recipient=CRED, hydrate="full")
    assert res.ok, res.report["failures"]
    return f


def fresh(work: Path) -> Path:
    """A new empty sub-directory (``run`` wants a directory that holds nothing but the capsule)."""
    d = work / f"case-{len(list(work.iterdir()))}"
    d.mkdir()
    return d


# ---------------------------------------------------------------------------------------------------- path rules

BAD_PATHS = {
    "dotdot": "memory/../evil.txt", "leading-dotdot": "../evil.txt", "absolute": "/tmp/evil.txt", "dot-segment": "memory/./x",
    "empty-segment": "memory//x", "trailing-slash": "memory/x/", "backslash": "memory\\evil.txt", "nul": "memory/x\x00y", "newline": "memory/x\ny",
    "escape": "memory/x\x1by", "del": "memory/x\x7fy", "c1": "memory/x\x85y", "bidi-override": "memory/x\u202ey", "bidi-isolate": "memory/x\u2067y",
    "drive-letter": "C:/evil.txt", "drive-relative": "c:evil.txt", "reserved-report": "restore-report.json", "non-nfc": "memory/cafe\u0301.md",
    "empty": "", "long-segment": "memory/" + "a" * 256, "long-path": "/".join(["d" * 100] * 11) + "/f", "just-dotdot": "..", "just-dot": ".",
}


@pytest.mark.parametrize("name", list(BAD_PATHS), ids=list(BAD_PATHS))
def test_hostile_paths_are_refused_before_anything_is_decrypted(work, name):
    sound(work)
    bad = BAD_PATHS[name]
    f = forge.build([("rest", [(bad, b"payload", 0o644)])])
    run(f, work, expect="manifest-malformed")


def test_every_path_rule_is_individually_load_bearing(work):
    """Mutation check: with the path validator neutered, the traversal capsule would be restored — the refusals above come
    from the validator, not from some incidental failure."""
    from ohcap import manifest as manifest_mod

    f = forge.build([("rest", [("memory/../evil.txt", b"payload", 0o644)])])
    cap = f.write(work / "cap")
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, dest_dir=work / "dest", recipient=CRED, hydrate="full")
    assert not res.ok and res.report["failures"][0]["class"] == "manifest-malformed"
    saved = manifest_mod.unsafe_why
    manifest_mod.unsafe_why = lambda p: None  # type: ignore[assignment]
    try:
        res2 = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, dest_dir=work / "dest2", recipient=CRED, hydrate="full")
    finally:
        manifest_mod.unsafe_why = saved  # type: ignore[assignment]
    assert not res2.ok and res2.report["failures"][0]["class"] == "manifest-malformed", "the staging writer is a second line of defence"
    assert not (work / "evil.txt").exists() and not (work / "dest2").exists() and staging_leftovers(work) == []


def test_writer_never_leaves_the_staging_directory_even_if_the_validator_fails(work, monkeypatch):
    """Defence in depth: validators neutered, a '..' component reaching the writer is a failure, never a write outside."""
    from ohcap import manifest as manifest_mod

    monkeypatch.setattr(manifest_mod, "unsafe_why", lambda p: None)
    monkeypatch.setattr(manifest_mod, "find_collision", lambda ps: None)
    f = forge.build([("rest", [("memory/../../evil.txt", b"payload", 0o644)])])
    cap = f.write(work / "deep" / "cap")
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, dest_dir=work / "deep" / "dest", recipient=CRED, hydrate="full")
    assert not (work / "evil.txt").exists() and not (work / "deep" / "evil.txt").exists() and not (work / "deep" / "memory").exists()
    assert not res.ok and not (work / "deep" / "dest").exists()
    assert staging_leftovers(work / "deep") == []


@pytest.mark.parametrize(
    "files",
    [
        [("memory/Readme.md", b"a"), ("memory/readme.md", b"b")],
        [("memory/Dir/a", b"a"), ("memory/dir/b", b"b")],
        [("memory/A/b", b"a"), ("memory/a", b"b")],  # a directory and a file with the same folded name
        [("memory/caf\u00e9", b"a"), ("memory/CAF\u00c9", b"b")],
        [("memory/x", b"a"), ("memory/x", b"b")],  # the same path twice
    ],
)
def test_collisions_are_refused_at_restore(work, files):
    f = forge.build([("rest", [(p, c, 0o644) for p, c in files])])
    run(f, work, expect="manifest-malformed")


# --------------------------------------------------------------------------------------------- group / file rules


def edit(fn):
    return lambda m: fn(m)


MANIFEST_FAULTS = {
    "unknown-top-level-field": lambda m: m.update(extra=1),
    "missing-top-level-field": lambda m: m.pop("probes"),
    "no-groups": lambda m: m.update(groups=[]),
    "no-files": lambda m: m.update(files=[]),
    "group-unknown-field": lambda m: m["groups"][0].update(extra=1),
    "group-kind-mismatch": lambda m: m["groups"][0].update(kind="rest"),
    "group-name-case": lambda m: m["groups"][0].update(name="Core"),
    "group-bytes-wrong": lambda m: m["groups"][0].update(bytes=m["groups"][0]["bytes"] + 1),
    "group-bytes-negative": lambda m: m["groups"][0].update(bytes=-1),
    "group-chunks-not-consecutive": lambda m: m["groups"][1].update(chunks=[m["groups"][1]["chunks"][0] + 1] + m["groups"][1]["chunks"][1:]),
    "group-chunks-empty": lambda m: m["groups"][1].update(chunks=[]),
    "group-chunks-extra": lambda m: m["groups"][0].update(chunks=m["groups"][0]["chunks"] + [99]),
    "groups-out-of-order": lambda m: m["groups"].reverse(),
    "group-listed-twice": lambda m: m["groups"].append(copy.deepcopy(m["groups"][0])),
    "group-without-files": lambda m: m["groups"].append({"name": "project:ghost", "kind": "project", "chunks": [], "bytes": 0}),
    "file-wrong-group": lambda m: m["files"][0].update(group="rest"),
    "file-group-unknown": lambda m: m["files"][0].update(group="project:nope"),
    "file-offset-wrong": lambda m: m["files"][1].update(offset=3),
    "file-bytes-wrong": lambda m: m["files"][0].update(bytes=m["files"][0]["bytes"] + 1),
    "file-bytes-negative": lambda m: m["files"][0].update(bytes=-5),
    "file-mode-too-big": lambda m: m["files"][0].update(mode=0o1000),
    "file-mode-negative": lambda m: m["files"][0].update(mode=-1),
    "file-mode-text": lambda m: m["files"][0].update(mode="0644"),
    "file-sha-uppercase": lambda m: m["files"][0].update(sha256=m["files"][0]["sha256"].upper()),
    "file-sha-short": lambda m: m["files"][0].update(sha256="ab"),
    "file-unknown-field": lambda m: m["files"][0].update(owner="root"),
    "file-missing-field": lambda m: m["files"][0].pop("mode"),
    "files-out-of-group-order": lambda m: m["files"].reverse(),
    "chunk-names-too-few": lambda m: m["chunk_ct_sha256"].pop(),
    "chunk-names-too-many": lambda m: m["chunk_ct_sha256"].append("0" * 64),
    "chunk-names-duplicate": lambda m: m["chunk_ct_sha256"].__setitem__(1, m["chunk_ct_sha256"][0]),
    "chunk-name-not-hex": lambda m: m["chunk_ct_sha256"].__setitem__(0, "Z" * 64),
    "chunk-name-uppercase": lambda m: m["chunk_ct_sha256"].__setitem__(0, m["chunk_ct_sha256"][0].upper()),
    "agent-bad-slug": lambda m: m["agent"].update(slug="Bad Slug"),
    "agent-name-control": lambda m: m["agent"].update(name="a\nb"),
    "agent-name-empty": lambda m: m["agent"].update(name=""),
    "agent-bad-born": lambda m: m["agent"].update(born="2026-02-30"),
    "agent-lineage-too-long": lambda m: m["agent"].update(lineage=["x"] * 65),
    "agent-extra-field": lambda m: m["agent"].update(email="x"),
    "agent-not-object": lambda m: m.update(agent="aria"),
    "agent-name-201-code-points": lambda m: m["agent"].update(name="\U0001F33A" * 201),
    "agent-lineage-newline": lambda m: m["agent"].update(lineage=["shaka\nsysadmin"]),
    "agent-lineage-control": lambda m: m["agent"].update(lineage=["a\x1fb"]),
    "probes-equals-nested-17": lambda m: m.update(probes=[{"id": "p", "kind": "json-path", "path": "core/SOUL.md", "pointer": "", "equals": [[[[[[[[[[[[[[[[[1]]]]]]]]]]]]]]]]]}]),
    "probes-equals-array-too-long": lambda m: m.update(probes=[{"id": "p", "kind": "json-path", "path": "core/SOUL.md", "pointer": "", "equals": [0] * 10_001}]),
    "probes-needle-4097-code-points": lambda m: m.update(probes=[{"id": "p", "kind": "file-contains", "path": "core/SOUL.md", "needle": "\U0001F33A" * 4097}]),
    "growth-entry-nested-16": lambda m: m.update(growth=[{"t": "2026-11-28T04:00:00Z", "type": "x", "ref": "r", "hash": None, "x": [[[[[[[[[[[[[[[[1]]]]]]]]]]]]]]]]}]),
    "growth-not-list": lambda m: m.update(growth={}),
    "growth-bad-time": lambda m: m.update(growth=[{"t": "yesterday", "type": "x", "ref": "r", "hash": None}]),
    "growth-bad-type": lambda m: m.update(growth=[{"t": "2026-11-28T04:00:00Z", "type": "Bad-Type", "ref": "r", "hash": None}]),
    "growth-ref-control": lambda m: m.update(growth=[{"t": "2026-11-28T04:00:00Z", "type": "x", "ref": "a\x00b", "hash": None}]),
    "growth-hash-bad": lambda m: m.update(growth=[{"t": "2026-11-28T04:00:00Z", "type": "x", "ref": "r", "hash": "12"}]),
    "growth-entry-huge": lambda m: m.update(growth=[{"t": "2026-11-28T04:00:00Z", "type": "x", "ref": "r", "hash": None, "pad": "z" * 5000}]),
    "blocked-bad-reason": lambda m: m.update(blocked=[{"path": "a", "reason": "Not Allowed!", "action": "excluded"}]),
    "blocked-bad-action": lambda m: m.update(blocked=[{"path": "a", "reason": "symlink", "action": "deleted"}]),
    "blocked-missing-action": lambda m: m.update(blocked=[{"path": "a", "reason": "symlink"}]),
    "probes-path-not-in-capsule": lambda m: m.update(probes=[{"id": "p", "kind": "file-contains", "path": "core/missing.md", "needle": "x"}]),
    "probes-duplicate-id": lambda m: m.update(probes=[{"id": "p", "kind": "file-contains", "path": "core/SOUL.md", "needle": "x"}] * 2),
    "probes-bad-kind": lambda m: m.update(probes=[{"id": "p", "kind": "exec", "path": "core/SOUL.md", "cmd": "rm -rf /"}]),
    "probes-extra-field": lambda m: m.update(probes=[{"id": "p", "kind": "file-contains", "path": "core/SOUL.md", "needle": "x", "run": True}]),
    "probes-needle-empty": lambda m: m.update(probes=[{"id": "p", "kind": "file-contains", "path": "core/SOUL.md", "needle": ""}]),
    "probes-pointer-bad": lambda m: m.update(probes=[{"id": "p", "kind": "json-path", "path": "core/SOUL.md", "pointer": "a/b", "equals": 1}]),
    "policy-bad-glob": lambda m: m["policy"].update(allow=["core/[x]"]),
    "policy-extra-field": lambda m: m["policy"].update(extra=[]),
    "policy-not-list": lambda m: m["policy"].update(deny="x"),
}


@pytest.mark.parametrize("name", list(MANIFEST_FAULTS), ids=list(MANIFEST_FAULTS))
def test_manifest_faults_are_refused(work, name):
    sound(work)
    f = forge.build(PLAIN, manifest_edit=MANIFEST_FAULTS[name])
    run(f, work, expect="manifest-malformed")


def test_files_in_the_wrong_order_within_a_group_are_refused(work):
    f = forge.build([("rest", [("memory/b.md", b"b", 0o644), ("memory/a.md", b"a", 0o644)])])
    run(f, work, expect="manifest-malformed")


def test_groups_must_be_sorted_by_utf8_bytes_and_files_too(work):
    ok = forge.build([("core", [("core/a", b"1", 0o644)]), ("project:\ufb00", [("project-packs/\ufb00/x", b"2", 0o644)]), ("project:\U0001F33A", [("project-packs/\U0001F33A/x", b"3", 0o644)])])
    assert ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=ok.write(work.parent / "okc"), dest_dir=work.parent / "okd", recipient=CRED, hydrate="full").ok
    bad = forge.build([("core", [("core/a", b"1", 0o644)]), ("project:\U0001F33A", [("project-packs/\U0001F33A/x", b"3", 0o644)]), ("project:\ufb00", [("project-packs/\ufb00/x", b"2", 0o644)])])
    run(bad, fresh(work), expect="manifest-malformed")


# ------------------------------------------------------------------------------------------------------- headers


def hdr(fn):
    return dict(header_edit=fn)


HEADER_FAULTS = {
    "unknown-field": (lambda h: h.update(extra=1), "header-malformed"),
    "missing-spec": (lambda h: h.pop("spec"), "unsupported-spec"),
    "missing-suite": (lambda h: h.pop("suite"), "unsupported-suite"),
    "chunks-count-beyond-sanity-bound": (lambda h: h["chunks"].update(count=2**40 + 1), "header-malformed"),
    "manifest-bytes-beyond-sanity-bound": (lambda h: h["manifest"].update(bytes=2**40 + 1), "header-malformed"),
    "missing-field": (lambda h: h.pop("salt"), "header-malformed"),
    "spec-from-the-future": (lambda h: h.update(spec="ohana-capsule/0.3"), "unsupported-spec"),  # 0.2 is known now (post-quantum); 0.3 is the future
    "spec-and-new-fields": (lambda h: h.update(spec="ohana-capsule/0.3", future={"x": 1}), "unsupported-spec"),
    "suite-unknown": (lambda h: h.update(suite="oc2"), "unsupported-suite"),
    "kdf-argon2": (lambda h: h["wrapped_keys"][0].update(type="passphrase", kdf="argon2id", N=1, r=1, p=1, salt=b64u.encode(bytes(16))), "unsupported-kdf"),
    "scrypt-too-expensive": (lambda h: h["wrapped_keys"][0].update(type="passphrase", kdf="scrypt", N=2**20, r=8, p=1, salt=b64u.encode(bytes(16))), "unsupported-kdf"),
    "scrypt-p-large": (lambda h: h["wrapped_keys"][0].update(type="passphrase", kdf="scrypt", N=32768, r=8, p=64, salt=b64u.encode(bytes(16))), "unsupported-kdf"),
    "scrypt-cheap": (lambda h: h["wrapped_keys"][0].update(type="passphrase", kdf="scrypt", N=2, r=1, p=1, salt=b64u.encode(bytes(16))), "unsupported-kdf"),
    "seq-zero": (lambda h: h.update(seq=0), "header-malformed"),
    "seq-negative": (lambda h: h.update(seq=-1), "header-malformed"),
    "seq-one-with-previous": (lambda h: h.update(previous="a" * 64), "header-malformed"),
    "seq-two-without-previous": (lambda h: h.update(seq=2), "header-malformed"),
    "previous-uppercase": (lambda h: h.update(seq=2, previous="A" * 64), "header-malformed"),
    "chunk-size-tiny": (lambda h: h.update(chunk_size=15), "header-malformed"),
    "chunk-size-huge": (lambda h: h.update(chunk_size=2**28 + 1), "header-malformed"),
    "chunk-size-text": (lambda h: h.update(chunk_size="64"), "header-malformed"),
    "chunks-extra-field": (lambda h: h["chunks"].update(size=1), "header-malformed"),
    "chunks-negative": (lambda h: h["chunks"].update(count=-1), "header-malformed"),
    "manifest-extra-field": (lambda h: h["manifest"].update(extra=1), "header-malformed"),
    "manifest-bytes-tiny": (lambda h: h["manifest"].update(bytes=3), "header-malformed"),
    "manifest-bytes-huge": (lambda h: h["manifest"].update(bytes=2**40), "manifest-hash-mismatch"),
    "manifest-hash-uppercase": (lambda h: h["manifest"].update(ct_sha256=h["manifest"]["ct_sha256"].upper()), "header-malformed"),
    "manifest-nonce-padded": (lambda h: h["manifest"].update(nonce=h["manifest"]["nonce"] + "=="), "header-malformed"),
    "created-with-space": (lambda h: h.update(created="2026-11-28 04:00:00"), "header-malformed"),
    "created-with-millis": (lambda h: h.update(created="2026-11-28T04:00:00.000Z"), "header-malformed"),
    "created-with-offset": (lambda h: h.update(created="2026-11-28T04:00:00+00:00"), "header-malformed"),
    "created-impossible": (lambda h: h.update(created="2026-02-30T04:00:00Z"), "header-malformed"),
    "created-leap-second": (lambda h: h.update(created="2026-11-28T04:00:60Z"), "header-malformed"),
    "owner-pub-short": (lambda h: h.update(owner_pub=b64u.encode(bytes(31))), "header-malformed"),
    "salt-padded": (lambda h: h.update(salt=h["salt"] + "=="), "header-malformed"),
    "agent-ref-wrong-length": (lambda h: h.update(agent_ref=b64u.encode(bytes(15))), "header-malformed"),
    "no-wraps": (lambda h: h.update(wrapped_keys=[]), "header-malformed"),
    "thirty-three-wraps": (lambda h: h.update(wrapped_keys=[dict(h["wrapped_keys"][0], kid=f"k{i}") for i in range(33)]), "header-malformed"),
    "duplicate-kid": (lambda h: h.update(wrapped_keys=[h["wrapped_keys"][0], dict(h["wrapped_keys"][0])]), "header-malformed"),
    "bad-kid": (lambda h: h["wrapped_keys"][0].update(kid="bad kid!"), "header-malformed"),
    "kid-too-long": (lambda h: h["wrapped_keys"][0].update(kid="k" * 65), "header-malformed"),
    "wrap-unknown-type": (lambda h: h["wrapped_keys"][0].update(type="pgp"), "header-malformed"),
    "wrap-ct-short": (lambda h: h["wrapped_keys"][0].update(ct=b64u.encode(bytes(47))), "header-malformed"),
    "wrap-nonce-long": (lambda h: h["wrapped_keys"][0].update(nonce=b64u.encode(bytes(13))), "header-malformed"),
    "wrap-extra-field": (lambda h: h["wrapped_keys"][0].update(note="x"), "header-malformed"),
    "wrap-x25519-without-eph": (lambda h: h["wrapped_keys"][0].update(type="x25519"), "header-malformed"),
    "hydration-reordered": (lambda h: h.update(hydration=["full", "project", "core"]), "header-malformed"),
    "hydration-extra": (lambda h: h.update(hydration=["core", "project", "full", "all"]), "header-malformed"),
}


@pytest.mark.parametrize("name", list(HEADER_FAULTS), ids=list(HEADER_FAULTS))
def test_signed_but_hostile_headers_are_refused(work, name):
    edit_fn, expect = HEADER_FAULTS[name]
    f = forge.build(PLAIN, header_edit=edit_fn)
    cap = f.write(work / "cap")
    dest = work / "dest"
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, dest_dir=dest, recipient=CRED, hydrate="full")
    assert not res.ok and res.report["failures"][0]["class"] == expect, res.report["failures"]
    assert not dest.exists() and staging_leftovers(work) == []
    v = ohcap.verify_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap)
    assert not v.ok and expect in v.classes(), v.errors


@pytest.mark.parametrize("bad_id", ["A" * 64, "g" * 64, "a" * 63, "a" * 65, "", None, 7])
def test_capsule_id_field_must_be_a_lowercase_sha256_hex(work, bad_id):
    f = forge.build(PLAIN)
    h = dict(f.header)
    h["capsule_id"] = bad_id
    g = forge.Forged(dict(f.files), f.manifest, f.header)
    g.files["capsule.json"] = canonicalize(h)
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=g.write(work / "cap"), dest_dir=work / "dest", recipient=CRED)
    assert res.report["failures"][0]["class"] == "header-malformed" and not (work / "dest").exists()


def test_scrypt_work_is_bounded_before_any_key_derivation(work, monkeypatch):
    """A hostile header cannot make the verifier run an expensive KDF: it is refused without calling scrypt at all."""
    from ohcap import wraps

    called = []
    monkeypatch.setattr(wraps, "scrypt_kek", lambda *a, **k: called.append(1) or bytes(32))
    f = forge.build(PLAIN, header_edit=HEADER_FAULTS["scrypt-too-expensive"][0])
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=f.write(work / "cap"), dest_dir=work / "dest", recipient=ohcap.Passphrase("x"), hydrate="full")
    assert res.report["failures"][0]["class"] == "unsupported-kdf" and called == []


def test_header_bytes_must_be_canonical(work):
    f = forge.build(PLAIN)
    text = f.files["capsule.json"]
    import json

    variants = {
        "pretty": json.dumps(json.loads(text), indent=2).encode(),
        "spaces": text.replace(b'":', b'": ', 1),
        "reordered": json.dumps(json.loads(text), sort_keys=False, separators=(",", ":")).encode()
        if list(json.loads(text)) != sorted(json.loads(text)) else json.dumps(dict(reversed(list(json.loads(text).items()))), separators=(",", ":")).encode(),
        "trailing-newline": text + b"\n",
        "bom": b"\xef\xbb\xbf" + text,
        "escaped-ascii": text.replace(b'"spec"', b'"sp\\u0065c"', 1),
        "duplicate-key": text[:-1] + b',"seq":1}',
        "float": text.replace(b'"seq":1', b'"seq":1.0'),
        "not-json": b"{not json",
        "empty": b"",
        "array": b"[]",
    }
    for label, data in variants.items():
        g = forge.Forged(dict(f.files), f.manifest, f.header)
        g.files["capsule.json"] = data
        cap = g.write(work / f"cap-{label}")
        res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, dest_dir=work / f"dest-{label}", recipient=CRED, hydrate="full")
        assert res.report["failures"][0]["class"] == "header-malformed", (label, res.report["failures"])
        assert not (work / f"dest-{label}").exists()


def test_missing_header_and_signature_files(work):
    f = forge.build(PLAIN)
    g = forge.Forged({k: v for k, v in f.files.items() if k != "capsule.json"}, f.manifest, f.header)
    assert ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=g.write(work / "a"), dest_dir=work / "da", recipient=CRED).report["failures"][0]["class"] == "header-missing"
    g = forge.Forged({k: v for k, v in f.files.items() if k != "capsule.sig"}, f.manifest, f.header)
    assert ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=g.write(work / "b"), dest_dir=work / "db", recipient=CRED).report["failures"][0]["class"] == "signature-missing"
    g = forge.Forged({k: v for k, v in f.files.items() if k != "manifest.enc"}, f.manifest, f.header)
    assert ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=g.write(work / "c"), dest_dir=work / "dc", recipient=CRED).report["failures"][0]["class"] == "manifest-missing"


SIG_FAULTS = {
    "empty": b"", "short": b"A" * 85, "long": b"A" * 87, "newline": "{sig}\n", "crlf": "{sig}\r\n", "leading-space": " {sig}", "padded": "{sig}==",
    "bad-char": "+" + "{sig}"[1:], "nonzero-trailing-bits": None, "wrong-but-wellformed": b"A" * 86, "almost-all-ones": b"_" * 85 + b"w",
}


@pytest.mark.parametrize("name", list(SIG_FAULTS), ids=list(SIG_FAULTS))
def test_signature_file_faults(work, name):
    f = forge.build(PLAIN)
    good = f.files["capsule.sig"].decode()
    fault = SIG_FAULTS[name]
    if name == "nonzero-trailing-bits":
        data = (good[:-1] + ("B" if good[-1] != "B" else "C")).encode()  # the 86th character carries only 4 payload bits
    elif isinstance(fault, str):
        data = fault.replace("{sig}", good).encode()
    else:
        data = fault
    g = forge.Forged(dict(f.files), f.manifest, f.header)
    g.files["capsule.sig"] = data
    cap = g.write(work / "cap")
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, dest_dir=work / "dest", recipient=CRED)
    expect = "signature-invalid" if name in ("wrong-but-wellformed", "almost-all-ones", "nonzero-trailing-bits") else "signature-malformed"
    assert not res.ok and res.report["failures"][0]["class"] == expect, (name, res.report["failures"])
    assert expect in ohcap.verify_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap).classes()
    assert not (work / "dest").exists()


def test_signed_by_someone_else_is_valid_but_refused_as_ours(work):
    """A signature authenticates a KEY. Mallory's capsule is perfectly valid — and is never restored as the owner's."""
    mallory = hashlib.sha256(b"mallory").digest()
    f = forge.build(PLAIN, owner_seed=mallory)
    cap = f.write(work / "cap")
    owner = forge.OWNER_PUB
    # without an anchor: refused (CAP-1); the opt-out accepts it — loudly, and never as trusted
    refused = ohcap.verify_capsule(dir=cap)
    assert not refused.ok and refused.classes() == {"owner-untrusted"} and not refused.trusted
    loud = ohcap.verify_capsule(dir=cap, allow_untrusted=True)
    assert loud.ok and not loud.trusted, "valid signature, explicit opt-out: ok but untrusted"
    # with the owner's anchor: refused, opt-out or not (an anchor, once given, always wins)
    v = ohcap.verify_capsule(dir=cap, expected_owner_pub=owner)
    assert not v.ok and v.classes() == {"owner-untrusted"} and not v.trusted
    assert ohcap.verify_capsule(dir=cap, expected_owner_pub=owner, allow_untrusted=True).classes() == {"owner-untrusted"}
    res = ohcap.restore_capsule(dir=cap, dest_dir=work / "dest", recipient=CRED, expected_owner_pub=owner)
    assert not res.ok and res.report["failures"][0]["class"] == "owner-untrusted" and res.report["owner_trusted"] is False and not res.trusted
    assert not (work / "dest").exists()
    again = ohcap.restore_capsule(dir=cap, dest_dir=work / "dest2", recipient=CRED)  # no anchor at all
    assert not again.ok and again.report["failures"][0]["class"] == "owner-untrusted" and not (work / "dest2").exists()
    good = forge.build(PLAIN)
    assert ohcap.verify_capsule(dir=good.write(work / "good"), expected_owner_pub=owner).trusted
    mine = ohcap.restore_capsule(dir=cap, dest_dir=work / "dest3", recipient=CRED, allow_untrusted=True)
    assert mine.ok and mine.report["owner_trusted"] is False and not mine.trusted and (work / "dest3" / "core" / "SOUL.md").exists()


def test_signature_must_cover_the_header_not_just_exist(work, monkeypatch):
    """Mutation check: a header edited after signing is refused; with signature checking removed it would be accepted."""
    f = forge.build(PLAIN)
    g = forge.Forged(dict(f.files), f.manifest, f.header)
    other = forge.build(PLAIN, created="2027-01-01T00:00:00Z")  # a different, equally valid capsule with the same keys
    g.files["capsule.sig"] = other.files["capsule.sig"]
    cap = g.write(work / "cap")
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, dest_dir=work / "dest", recipient=CRED)
    assert res.report["failures"][0]["class"] == "signature-invalid"
    from ohcap import restore as restore_mod

    monkeypatch.setattr(restore_mod, "verify_signature", lambda *a, **k: True)
    assert ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, dest_dir=work / "dest-mutant", recipient=CRED).ok, "(the mutant accepts it: so the check above is real)"


# ------------------------------------------------------------------------------------------------------- chunks


def flip(i_wanted: int):
    def edit_chunk(i, ct):
        if i == i_wanted:
            b = bytearray(ct)
            b[0] ^= 1
            return bytes(b)
        return ct

    return edit_chunk


def test_chunk_that_does_not_authenticate_but_is_named_consistently(work):
    sound(work)
    f = forge.build(PLAIN, chunk_edit=flip(2))
    run(f, work, expect="chunk-decrypt-failed")


def test_tag_flip_is_caught(work):
    f = forge.build(PLAIN, chunk_edit=lambda i, ct: ct[:-1] + bytes([ct[-1] ^ 0x80]) if i == 1 else ct)
    run(f, work, expect="chunk-decrypt-failed")


def test_wrong_plaintext_length_with_a_valid_tag(work):
    f = forge.build(PLAIN, plaintext_edit=lambda i, p: p[:-1] if i == 0 else p)
    run(f, fresh(work), expect="chunk-length-mismatch")
    # a SHORT last chunk of a group made one byte longer (still within chunk_size): authenticates, has the wrong length
    g = forge.build(PLAIN, plaintext_edit=lambda i, p: p + b"x" if i == 0 else p)
    sizes = [len(forge.build(PLAIN).files[f"chunks/{n}.chunk"]) - 16 for n in forge.build(PLAIN).chunk_names]
    assert sizes[0] < 64 and sizes[1] == 64  # chunk 0 is short (the core group), chunk 1 is a full chunk
    run(g, fresh(work), expect="chunk-length-mismatch")


def test_a_chunk_file_longer_than_chunk_size_plus_16_fails_the_hash_check(work):
    """§13.9 (CAP-11): no chunk file of a capsule is longer than chunk_size + 16, whoever signed it — an oversized store object *simply fails the
    hash check*. (A correctly signed, correctly named, authenticating chunk one byte too long used to be reported as ``chunk-length-mismatch``.)"""
    f = forge.build(PLAIN, plaintext_edit=lambda i, p: p + b"x" if i == 1 else p)
    run(f, fresh(work), expect="chunk-hash-mismatch")
    # … and the shallow verifier says the same, with no key (the file's name IS its hash, so only the size can give it away)
    cap = f.write(work / "shallow")
    assert "chunk-hash-mismatch" in ohcap.verify_capsule(dir=cap, expected_owner_pub=forge.OWNER_PUB).classes()


def test_a_file_hash_that_is_wrong_in_the_manifest(work):
    f = forge.build(PLAIN, manifest_edit=lambda m: m["files"][0].update(sha256="0" * 64))
    run(f, work, expect="file-hash-mismatch")


def test_chunk_level_failure_wins_over_file_hash_failure(work):
    """Order of checks: every needed chunk is judged before any file hash (vectors README §1.4)."""
    def both(m):
        m["files"][0]["sha256"] = "0" * 64  # core/SOUL.md hash is wrong …

    f = forge.build(PLAIN, manifest_edit=both, chunk_edit=flip(len(forge.build(PLAIN).chunk_names) - 1))  # … and the last chunk is corrupt
    run(f, work, expect="chunk-decrypt-failed")


def test_missing_chunk_file(work):
    f = forge.build(PLAIN)
    name = f.chunk_names[1]
    g = forge.Forged({k: v for k, v in f.files.items() if k != f"chunks/{name}.chunk"}, f.manifest, f.header)
    run(g, work, expect="chunk-missing")


def test_chunk_whose_bytes_do_not_match_its_name(work):
    f = forge.build(PLAIN)
    name = f.chunk_names[0]
    g = forge.Forged(dict(f.files), f.manifest, f.header)
    data = bytearray(g.files[f"chunks/{name}.chunk"])
    data[3] ^= 1
    g.files[f"chunks/{name}.chunk"] = bytes(data)
    run(g, work, expect="chunk-hash-mismatch")


def test_chunks_swapped_with_consistent_names_fail_authentication(work):
    """Each chunk is bound to its index (key, nonce, AAD): swapping two valid chunks, even renaming them consistently, fails."""
    base = forge.build(PLAIN)
    # chunks 1 and 2 are both full 64-byte chunks of the same group (equal sizes, so only authentication can tell them apart)
    ct1, ct2 = (base.files[f"chunks/{n}.chunk"] for n in base.chunk_names[1:3])
    assert len(ct1) == len(ct2)
    swapped = forge.build(PLAIN, chunk_edit=lambda i, ct: {1: ct2, 2: ct1}.get(i, ct))
    run(swapped, work, expect="chunk-decrypt-failed")


@pytest.mark.parametrize("differs", ["seq", "salt", "owner"])
def test_chunks_cannot_be_replayed_from_another_capsule(work, differs):
    """Same CDK, same chunk keys, same nonces — only the capsule AAD (salt ‖ owner ‖ seq) differs. A chunk taken from
    capsule A must not open inside capsule B."""
    a = forge.build(PLAIN)
    kw = {"seq": dict(seq=2, previous="a" * 64), "salt": dict(salt=bytes(range(16))), "owner": dict(owner_seed=hashlib.sha256(b"someone else").digest())}[differs]
    ok_b = forge.build(PLAIN, **kw)
    anchor_b = forge.pub_of(kw.get("owner_seed", forge.OWNER_SEED))
    assert ohcap.restore_capsule(expected_owner_pub=anchor_b, dir=ok_b.write(work.parent / "okb"), dest_dir=work.parent / "okbd", recipient=CRED).ok, "B alone is sound"
    ct = {i: a.files[f"chunks/{n}.chunk"] for i, n in enumerate(a.chunk_names)}
    b = forge.build(PLAIN, chunk_edit=lambda i, _ct: ct[i], **kw)
    run(b, fresh(work), expect="chunk-decrypt-failed", anchor=anchor_b)


def test_chunk_count_in_the_header_is_bound_into_every_chunk(work):
    """The total chunk count is part of each chunk's AAD: a capsule cannot be truncated or extended undetected."""
    a = forge.build(PLAIN)
    n = len(a.chunk_names)
    f = forge.build(PLAIN, header_edit=lambda h: h["chunks"].update(count=n + 1), manifest_edit=lambda m: None)
    run(f, work, expect="manifest-malformed")  # the manifest says n chunks, the header n+1


def test_manifest_ciphertext_is_bound_to_its_own_purpose(work):
    """A chunk ciphertext (or any other AEAD output under the same CDK) presented as the manifest does not authenticate."""
    f = forge.build(PLAIN)
    chunk0 = f.files[f"chunks/{f.chunk_names[0]}.chunk"]
    h = copy.deepcopy(f.header)
    h["manifest"].update(bytes=len(chunk0), ct_sha256=hashlib.sha256(chunk0).hexdigest())
    h.pop("capsule_id")
    from ohcap.header import signature_message
    from ohcap.prims import ed25519_sign, load_ed25519_private

    h["capsule_id"] = hashlib.sha256(canonicalize(h)).hexdigest()
    text = canonicalize(h)
    g = forge.Forged(dict(f.files), f.manifest, h)
    g.files.update({"manifest.enc": chunk0, "capsule.json": text, "capsule.sig": b64u.encode(ed25519_sign(load_ed25519_private(forge.OWNER_SEED), signature_message(text))).encode()})
    run(g, work, expect="manifest-decrypt-failed")


def test_manifest_that_does_not_authenticate(work):
    f = forge.build(PLAIN)
    g = forge.Forged(dict(f.files), f.manifest, f.header)
    g.files["manifest.enc"] = f.files["manifest.enc"][:-1] + bytes([f.files["manifest.enc"][-1] ^ 1])  # hash in the header no longer matches
    run(g, fresh(work), expect="manifest-hash-mismatch", deep="manifest-hash-mismatch")
    h = forge.build(PLAIN)
    # same size, valid hash in the header, but encrypted under a different key
    other = forge.build(PLAIN, cdk=hashlib.sha256(b"another cdk").digest(), kek=forge.KEK)
    k = forge.Forged(dict(h.files), h.manifest, h.header)
    k.files["manifest.enc"] = other.files["manifest.enc"]
    hh = copy.deepcopy(h.header)
    hh.pop("capsule_id")
    hh["manifest"].update(bytes=len(other.files["manifest.enc"]), ct_sha256=hashlib.sha256(other.files["manifest.enc"]).hexdigest())
    hh["capsule_id"] = hashlib.sha256(canonicalize(hh)).hexdigest()
    from ohcap.header import signature_message
    from ohcap.prims import ed25519_sign, load_ed25519_private

    text = canonicalize(hh)
    k.files["capsule.json"] = text
    k.files["capsule.sig"] = b64u.encode(ed25519_sign(load_ed25519_private(forge.OWNER_SEED), signature_message(text))).encode()
    run(k, fresh(work), expect="manifest-decrypt-failed")


def test_unlisted_chunk_files_are_flagged_by_deep_verify_but_ignored_by_restore(work):
    f = forge.build(PLAIN)
    extra = b"stray ciphertext"
    g = forge.Forged(dict(f.files), f.manifest, f.header)
    g.files[f"chunks/{hashlib.sha256(extra).hexdigest()}.chunk"] = extra
    cap = g.write(work / "cap")
    v = ohcap.verify_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, deep=CRED)
    assert v.classes() == {"chunk-count-mismatch", "chunk-unexpected"}, v.errors
    assert ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, dest_dir=work / "dest", recipient=CRED).ok


def test_rename_trick_chunk_flipped_and_renamed_to_its_new_hash(work):
    """An attacker who flips a bit and renames the file to its new hash passes the shallow check — deep verify and restore
    still refuse (the manifest lists the original name)."""
    f = forge.build(PLAIN)
    name = f.chunk_names[0]
    data = bytearray(f.files[f"chunks/{name}.chunk"])
    data[0] ^= 1
    new = hashlib.sha256(bytes(data)).hexdigest()
    g = forge.Forged({k: v for k, v in f.files.items() if k != f"chunks/{name}.chunk"}, f.manifest, f.header)
    g.files[f"chunks/{new}.chunk"] = bytes(data)
    cap = g.write(work / "cap")
    assert ohcap.verify_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap).ok, "shallow verify cannot see it"
    v = ohcap.verify_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, deep=CRED)
    assert {"chunk-missing", "chunk-unexpected"} <= v.classes()
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, dest_dir=work / "dest", recipient=CRED)
    assert res.report["failures"][0]["class"] == "chunk-missing" and not (work / "dest").exists()


# ------------------------------------------------------------------------------------------- agent_ref (ref key)


def test_a_ref_key_is_not_a_trust_anchor_CAP_1(work):
    """PAʻA offered "or a ref-key check" as an equivalent anchor; lane A disputed it and so does ohcap: `agent_ref` is a public value in the header of every capsule — a stranger copies
    it into a capsule of their own (here: the forge computes it from the same ref key, whoever signs), so a MATCHING `agent_ref` says nothing about who made the capsule. Giving the
    ref key changes nothing: a stranger's capsule is still refused (`owner-untrusted`) without the owner's key, and nothing is written."""
    stranger = forge.build(PLAIN, owner_seed=bytes(range(1, 33)))
    cap = stranger.write(work / "cap")
    v = ohcap.verify_capsule(dir=cap, deep=CRED, ref_key=forge.REF_KEY)
    assert not v.ok and "owner-untrusted" in v.classes() and not v.trusted
    assert v.agent_ref_checked is True and "header-malformed" not in v.classes(), "the ref key DID match — and it proved nothing about the signer"
    res = ohcap.restore_capsule(dir=cap, dest_dir=work / "dest", recipient=CRED, ref_key=forge.REF_KEY)
    assert not res.ok and res.report["failures"][0]["class"] == "owner-untrusted" and not (work / "dest").exists()
    # …and even next to the opt-out, `trusted` stays false (the opt-out accepts the risk; it does not turn a copied value into a credential)
    ok = ohcap.restore_capsule(dir=cap, dest_dir=work / "dest2", recipient=CRED, ref_key=forge.REF_KEY, allow_untrusted=True)
    assert ok.ok and not ok.trusted and ok.report["owner_trusted"] is False


def test_agent_ref_is_checked_only_by_the_holder_of_the_ref_key(work):
    f = forge.build(PLAIN)
    cap = f.write(work / "cap")
    v = ohcap.verify_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, deep=CRED)
    assert v.ok and v.agent_ref_checked is False, "without ref_key the check cannot run — and the result says so"
    v2 = ohcap.verify_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, deep=CRED, ref_key=forge.REF_KEY)
    assert v2.ok and v2.agent_ref_checked is True
    v3 = ohcap.verify_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, deep=CRED, ref_key=bytes(32))
    assert not v3.ok and "header-malformed" in v3.classes() and v3.agent_ref_checked is True
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, dest_dir=work / "dest", recipient=CRED, ref_key=bytes(32))
    assert not res.ok and res.report["failures"][0]["class"] == "header-malformed" and not (work / "dest").exists()
    assert ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=cap, dest_dir=work / "dest2", recipient=CRED, ref_key=forge.REF_KEY).ok


def test_manifest_with_an_unknown_spec_is_unsupported_not_malformed(work):
    f = forge.build(PLAIN, manifest_edit=lambda m: m.update(spec="ohana-capsule/9.9"))
    run(f, work, expect="unsupported-spec")
    g = forge.build(PLAIN, manifest_edit=lambda m: m.update(spec="ohana-capsule/9.9", brand_new_field=[1]))
    run(g, fresh(work), expect="unsupported-spec")
    h = forge.build(PLAIN, manifest_edit=lambda m: m.pop("spec"))
    run(h, fresh(work), expect="unsupported-spec")


def test_blocked_is_report_only_metadata_so_readers_accept_any_order_and_an_empty_path(work):
    """Creators sort `blocked` (§13.2); a reader does not reject another order, and an empty path is a legitimate label
    (`unsafe-path:empty-path`). Neither can name a file: `blocked` is never opened."""
    unsorted = [{"path": "b", "reason": "symlink", "action": "excluded"}, {"path": "a", "reason": "symlink", "action": "excluded"}, {"path": "", "reason": "unsafe-path:empty-path", "action": "excluded"}]
    f = forge.build(PLAIN, blocked=unsorted)
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=f.write(work / "cap"), dest_dir=work / "dest", recipient=CRED, hydrate="full")
    assert res.ok and res.report["excluded_at_export"] == [{"path": p["path"], "reason": p["reason"]} for p in unsorted], "in manifest order"
    assert not (work / "a").exists() and not (work / "b").exists()


def test_a_manifest_larger_than_the_local_read_cap_is_never_read_whole(work, monkeypatch):
    from ohcap import header as header_mod, restore as restore_mod, verify as verify_mod

    f = forge.build(PLAIN)
    cap = f.write(work / "cap")
    monkeypatch.setattr(restore_mod, "MAX_MANIFEST_READ", 10)
    monkeypatch.setattr(verify_mod, "MAX_MANIFEST_READ", 10)
    seen = []
    fs = ohcap.fs_source(cap)

    def spy(name, limit=None):
        data = fs(name, limit)
        if name == "manifest.enc":
            seen.append((limit, len(data)))
        return data

    spy.supports_limit = True
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, source=spy, dest_dir=work / "dest", recipient=CRED)
    assert res.report["failures"][0]["class"] == "manifest-hash-mismatch" and seen == [(11, 11)], "at most cap + 1 bytes were read"
    assert header_mod.MAX_MANIFEST_READ == 2**30


def test_a_hostile_size_never_makes_the_validator_allocate(work):
    """`bytes` = 2^53 with the smallest chunk size would need 2^49 chunk numbers: the group's chunk list is compared by length
    before anything is built from the size."""
    import resource
    import time

    f = forge.build(PLAIN, chunk_size=16, manifest_edit=lambda m: m["groups"][0].update(bytes=2**53))
    before = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    t0 = time.perf_counter()
    run(f, work, expect="manifest-malformed")
    assert time.perf_counter() - t0 < 5 and resource.getrusage(resource.RUSAGE_SELF).ru_maxrss - before < 50 * 1024


def test_the_largest_seq_the_spec_allows_is_accepted(work):
    """seq ≤ 2^53 (canonical JSON's integer range): the boundary itself is valid."""
    f = forge.build(PLAIN, seq=2**53, previous="a" * 64)
    res = ohcap.restore_capsule(expected_owner_pub=forge.OWNER_PUB, dir=f.write(work / "cap"), dest_dir=work / "dest", recipient=CRED, hydrate="full")
    assert res.ok, res.report["failures"]
