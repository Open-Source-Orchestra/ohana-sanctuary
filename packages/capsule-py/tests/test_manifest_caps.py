# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""CAP-5 (PAʻA, hardening wave of 28 Nov 2026): the manifest validator and everything that reads the validated manifest cost time
proportional to the manifest, and the manifest's counts and sizes are capped by the same numbers as in the Node reference.

Before: ``validate_manifest`` rescanned every file for every group (O(groups × files): 8 000 one-file groups = 2.3 s, 100 000 ≈ 6 minutes of
CPU before any check failed), ``Manifest.files_of`` and ``create`` did the same per group, and no count or size had a cap. A crafted — correctly
signed — capsule could pin a verifier. The numbers (spec §13.9): groups ≤ 100 000 · growth ≤ 100 000 · blocked ≤ 200 000 · probes ≤ 1 000 ·
policy.allow / policy.deny ≤ 256 globs · ``blocked.path`` ≤ 65 536 and a probe pointer ≤ 1 024 characters (Unicode code points, §13.2)."""

from __future__ import annotations

import time

import pytest
from helpers import forge, manifests

import ohcap
from ohcap import create as create_module
from ohcap.errors import CapsuleError
from ohcap.manifest import FileInfo, GroupInfo, Manifest, validate_manifest


def run_validation(builder) -> str | None:
    m, h = builder()
    try:
        validate_manifest(m, h)
    except CapsuleError as e:
        return e.cls
    return None


# --------------------------------------------------------------------------------------------------------- linear cost


def test_a_manifest_is_indexed_once_files_of_never_rescans_the_file_list():
    """Structural (no clock): however many groups ask for their files, the file list is walked ONCE, when the manifest is built."""

    class Counting(list):
        walks = 0

        def __iter__(self):
            Counting.walks += 1
            return super().__iter__()

    groups = [GroupInfo(f"project:p{i}", "project", (i,), 1) for i in range(200)]
    files = Counting(FileInfo(f"project-packs/p{i}/f", "0" * 64, 1, f"project:p{i}", 0, 0o644) for i in range(200))
    Counting.walks = 0
    m = Manifest(raw={}, groups=groups, files=files, chunk_names=[])
    for g in groups:
        assert [f.group for f in m.files_of(g.name)] == [g.name]
        assert m.group(g.name) is g
    assert m.files_of("project:nope") == [] and m.group("project:nope") is None
    assert Counting.walks <= 1, f"the file list was walked {Counting.walks} times"


def test_validate_manifest_cost_grows_linearly_with_the_number_of_groups():
    """PAʻA's repro: one-file project groups, 8× the input must not cost ~64× (quadratic) — linear is ≈ 8×; the bound is 30×. Best of three."""

    def best(n: int) -> float:
        m, h = manifests.many_projects(n)
        times = []
        for _ in range(3):
            t = time.perf_counter()
            validate_manifest(m, h)
            times.append(time.perf_counter() - t)
        return min(times)

    small, large = best(2000), best(16000)
    assert large / max(small, 1e-4) < 30, f"2 000 groups {small * 1000:.0f} ms · 16 000 groups {large * 1000:.0f} ms"


def test_create_buckets_the_files_into_groups_in_one_pass(tmp_path, monkeypatch):
    """Structural: ``create`` reads each candidate's group a constant number of times, not once per (group × file)."""
    src = tmp_path / "src"
    n = 60
    for i in range(n):
        (src / "project-packs" / f"p{i:03d}").mkdir(parents=True)
        (src / "project-packs" / f"p{i:03d}" / "f.md").write_text("x")
    (src / "core").mkdir()
    (src / "core" / "a.md").write_text("a")
    reads = [0]
    cand = create_module._Cand

    def get(self):
        reads[0] += 1
        return self.__dict__.get("_g", "")

    def set_(self, v):
        self.__dict__["_g"] = v

    monkeypatch.setattr(cand, "group", property(get, set_))
    res = ohcap.create_capsule(
        src_dir=src, out_dir=tmp_path / "out", agent={"slug": "a", "name": "A", "born": "2026-11-28", "lineage": []}, policy={"allow": ["core/**", "project-packs/**"]},
        recipients=[ohcap.RawRecipient("r", bytes(32))], owner_secret_key=bytes(range(32)), ref_key=bytes(32),
    )
    assert len(res.report["included"]) == n + 1
    assert reads[0] < 8 * (n + 1), f"{reads[0]} reads of a group for {n + 1} files and {n + 2} groups"


def test_a_capsule_with_hundreds_of_one_file_groups_round_trips(tmp_path):
    """The per-group index must hand each group exactly its own files, in stream order (a restore reads them through it)."""
    groups = [("core", [("core/SOUL.md", b"I am a machine\n", 0o644)])]
    groups += [(f"project:p{i:03d}", [(f"project-packs/p{i:03d}/f.md", f"project {i}\n".encode(), 0o644)]) for i in range(400)]
    groups += [("rest", [("memory/n.md", b"remember\n", 0o644)])]
    cap = forge.build(groups).write(tmp_path / "cap")
    dest = tmp_path / "dest"
    res = ohcap.restore_capsule(dir=cap, dest_dir=dest, recipient=ohcap.RawKey(forge.KEK), hydrate="full", expected_owner_pub=forge.OWNER_PUB)
    assert res.ok, res.report["failures"]
    assert (dest / "project-packs" / "p399" / "f.md").read_bytes() == b"project 399\n" and (dest / "project-packs" / "p000" / "f.md").read_bytes() == b"project 0\n"
    assert ohcap.verify_capsule(dir=cap, expected_owner_pub=forge.OWNER_PUB, deep=ohcap.RawKey(forge.KEK)).ok


# ------------------------------------------------------------------------------------------------- caps at the boundary


@pytest.mark.parametrize("label", list(manifests.CAP_CASES))
def test_count_and_size_caps_are_those_of_the_reference(label):
    builder, accepted = manifests.CAP_CASES[label]
    verdict = run_validation(builder)
    assert verdict == (None if accepted else "manifest-malformed"), (label, verdict)


def test_create_refuses_what_the_reader_would_refuse_too_many_globs_before_reading_any_file(tmp_path):
    src = tmp_path / "src"
    (src / "core").mkdir(parents=True)
    (src / "core" / "a.md").write_text("a")
    kw = dict(src_dir=src, out_dir=tmp_path / "out", agent={"slug": "a", "name": "A", "born": "2026-11-28", "lineage": []},
              recipients=[ohcap.RawRecipient("r", bytes(32))], owner_secret_key=bytes(range(32)), ref_key=bytes(32))
    with pytest.raises(CapsuleError) as e:
        ohcap.create_capsule(policy={"allow": ["core/**"] * 257}, **kw)
    assert e.value.cls == "manifest-malformed" and "256" in e.value.message
    with pytest.raises(CapsuleError) as e:
        ohcap.create_capsule(policy={"allow": ["core/**"], "deny": ["**/x"] * 257}, **kw)
    assert e.value.cls == "manifest-malformed"
    assert not (tmp_path / "out").exists()
    assert ohcap.create_capsule(policy={"allow": ["core/**"] * 256}, **kw).report["included"][0]["path"] == "core/a.md"
    # growth and probes already went through the shared validators
    with pytest.raises(CapsuleError) as e:
        ohcap.create_capsule(policy={"allow": ["core/**"]}, growth=[{"t": "2026-11-28T04:00:00Z", "type": "skill_added", "ref": "x", "hash": None}] * 100_001, **kw)
    assert e.value.cls == "manifest-malformed"
