# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""CAP-6 (PAʻA, hardening wave of 28 Nov 2026): Python must not make a capsule the reference refuses, nor refuse one it makes.

PAʻA's four cases, all of which ended in "python create OK · python restore ok · node restore refused": an agent name of 150 emoji (Node
counted UTF-16 units — since fixed there: §13.2 counts code points), a lineage entry with a newline, a probe ``equals`` nested 20 deep, and
a Unicode-14 case pair (a documented limit of the runtime's tables, see the last test). Every row of ``helpers/limits.CASES`` is run through
``create`` (the creator refuses what the reader would, with the reader's class) and through the reader (a correctly signed manifest that carries
the value). The differential against the Node reference is in ``test_cross_node.py``."""

from __future__ import annotations

import unicodedata

import pytest
from helpers import forge, limits
from helpers.common import AGENT, OWNER_SEED, RAW_KEY, REF_KEY, make_tree, owner_pub

import ohcap
from ohcap import restore as restore_module
from ohcap.errors import CapsuleError


def make(work, case_id):
    agent_over, growth, probes, _ = limits.CASES[case_id]
    src = make_tree(work / "src", {"core/SOUL.md": "I am Aria, a machine.\n"})
    return dict(src_dir=src, out_dir=work / "out", agent={**AGENT, **agent_over}, policy={"allow": ["core/**"]}, recipients=[ohcap.RawRecipient("k", RAW_KEY)],
                owner_secret_key=OWNER_SEED, ref_key=REF_KEY, growth=growth, probes=probes)


@pytest.mark.parametrize("case_id", list(limits.CASES))
def test_create_makes_or_refuses_exactly_what_the_limits_table_says(work, case_id):
    expect = limits.CASES[case_id][3]
    kw = make(work, case_id)
    if expect == limits.OK:
        res = ohcap.create_capsule(**kw)
        # what the creator makes the reader opens: no restore failure is a manifest failure (a probe may fail: its needle is not in the file)
        back = ohcap.restore_capsule(dir=res.dir, dest_dir=work / "back", recipient=ohcap.RawKey(RAW_KEY), hydrate="full", expected_owner_pub=owner_pub())
        assert all(f["class"] == "probe-failed" for f in back.report["failures"]), back.report["failures"]
    else:
        with pytest.raises(CapsuleError) as e:
            ohcap.create_capsule(**kw)
        assert e.value.cls == "manifest-malformed", e.value
        assert not (work / "out").exists(), "a refused creation writes nothing"


@pytest.mark.parametrize("case_id", [c for c in limits.CASES if c not in limits.NOT_FORGEABLE])
def test_the_reader_applies_the_same_table_to_a_correctly_signed_manifest(work, case_id):
    agent_over, growth, probes, expect = limits.CASES[case_id]

    def edit(m):
        m["agent"].update(agent_over)
        m["growth"], m["probes"] = list(growth), list(probes)

    cap = forge.build(None, manifest_edit=edit).write(work / "cap")
    res = ohcap.restore_capsule(dir=cap, dest_dir=work / "dest", recipient=ohcap.RawKey(forge.KEK), hydrate="full", expected_owner_pub=forge.OWNER_PUB)
    first = res.report["failures"][0]["class"] if res.report["failures"] else None
    if expect == limits.BAD:
        assert first == "manifest-malformed" and not (work / "dest").exists(), (case_id, res.report["failures"])
    else:
        assert first in (None, "probe-failed"), (case_id, res.report["failures"])


def test_a_probe_never_loads_more_than_64_mib_of_a_restored_file(work):
    """A hostile capsule may restore a file of any size; a probe reads at most 64 MiB of it (the reference's cap) and a longer file simply fails the probe."""
    limit = 64 * 1024 * 1024
    probes = [{"id": "c", "kind": "file-contains", "path": "core/big.txt", "needle": "needle"}]
    verdicts, reads = {}, []
    real = restore_module.read_fd_limited
    restore_module.read_fd_limited = lambda fd, n: (reads.append(n), real(fd, n))[1]  # spy: a probe file over the cap is refused BEFORE a byte of it is read (§13.2)
    try:
        for size in (limit, limit + 1):
            f = forge.build([("core", [("core/big.txt", b"needle" + b"x" * (size - 6), 0o644)])], chunk_size=1 << 20, probes=probes)
            cap = f.write(work / f"big{size}")
            before = len(reads)
            res = ohcap.restore_capsule(dir=cap, dest_dir=work / f"dest{size}", recipient=ohcap.RawKey(forge.KEK), hydrate="full", expected_owner_pub=forge.OWNER_PUB)
            verdicts[size] = (res.report["probes"][0]["ok"], len(reads) - before)
    finally:
        restore_module.read_fd_limited = real
    assert verdicts == {limit: (True, 1), limit + 1: (False, 0)}, verdicts


def test_pa_a_case_a_lineage_entry_with_a_newline_is_refused_by_the_creator(work):
    """(Python used to make this capsule; the reference's reader refuses it: `manifest-malformed`.)"""
    with pytest.raises(CapsuleError) as e:
        ohcap.create_capsule(**make(work, "lineage-entry-newline"))
    assert e.value.cls == "manifest-malformed" and "control" in e.value.message


def test_pa_a_case_a_probe_equals_nested_20_deep_is_refused_by_the_creator(work):
    with pytest.raises(CapsuleError) as e:
        ohcap.create_capsule(**make(work, "equals-nested-20"))
    assert e.value.cls == "manifest-malformed" and "nested" in e.value.message


def test_pa_a_case_150_emoji_is_a_legal_agent_name(work):
    res = ohcap.create_capsule(**make(work, "name-150-emoji"))
    assert ohcap.verify_capsule(dir=res.dir, expected_owner_pub=owner_pub()).ok


@pytest.mark.skipif(unicodedata.unidata_version >= "14", reason="this runtime's Unicode tables already know the Unicode 14 case pair")
def test_known_limit_a_case_pair_added_after_unicode_13_is_not_seen_as_a_collision_by_this_runtime(work):
    """DOCUMENTED, NOT FIXED (spec §13.3, docs/SECURITY-NOTES.md CAP-6): ``fold`` uses the runtime's Unicode tables. Python 3.10 carries Unicode 13, in which U+A7C0 / U+A7C1
    (LATIN CAPITAL / SMALL LETTER OLD POLISH O, Unicode 14) are unassigned and have no case mapping — so ohcap makes a capsule holding both names, and a runtime with newer tables
    (Node's ICU) judges them a case collision when it reads it. Availability only: the restore fails closed (nothing is written) and the drill finds it. This test pins the behaviour
    so a change of runtime (Python ≥ 3.11 ⇒ Unicode ≥ 14) is noticed, not silent."""
    src = make_tree(work / "src", {f"core/{chr(0xA7C0)}.md": "upper", f"core/{chr(0xA7C1)}.md": "lower"})
    res = ohcap.create_capsule(src_dir=src, out_dir=work / "out", agent=AGENT, policy={"allow": ["core/**"]}, recipients=[ohcap.RawRecipient("k", RAW_KEY)],
                               owner_secret_key=OWNER_SEED, ref_key=REF_KEY)
    assert len(res.report["included"]) == 2
