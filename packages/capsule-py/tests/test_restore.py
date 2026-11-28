# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""restore (spec §8, §13.6): wrong keys leave nothing, partial plaintext never reaches ``dest_dir`` (not even when the process
is killed), selective restore requests only the chunk files it needs — each at most once — and nothing is ever overwritten."""

from __future__ import annotations

import concurrent.futures as cf
import errno
import hashlib
import json
import os
import signal
import subprocess
import sys
import textwrap
import time
from pathlib import Path

import pytest
from helpers.common import OWNER_SEED, RAW_KEY, basic_files, create, make_tree, owner_pub, restore, staging_leftovers, tree_of

import ohcap
from ohcap import CapsuleError, Passphrase, PassphraseRecipient, RawKey, RawRecipient, X25519Key, X25519Recipient
from ohcap import b64u
from ohcap import restore as restore_mod

PKG = Path(__file__).resolve().parents[1]


def mk(work, files=None, **over) -> Path:
    src = make_tree(work / "src", files or basic_files())
    return Path(create(src, work / "out", **over).dir)


class Counting:
    """A counting storage adapter over a capsule directory: proves *which* objects restore asks for, and how often."""

    supports_limit = True

    def __init__(self, directory):
        self.inner, self.calls = ohcap.fs_source(directory), []

    def __call__(self, name, limit=None):
        self.calls.append(name)
        return self.inner(name, limit)

    def chunk_requests(self):
        return [c for c in self.calls if c.startswith("chunks/")]


# ----------------------------------------------------------------------------------------------------- wrong keys


def test_wrong_credentials_fail_cleanly_with_one_uniform_answer(work):
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey

    xs = X25519PrivateKey.generate()
    from cryptography.hazmat.primitives import serialization

    xpub = b64u.encode(xs.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw))
    cap = mk(work, recipients=[PassphraseRecipient("pw", "correct horse"), X25519Recipient("rec", xpub), RawRecipient("dev", RAW_KEY)])
    wrongs = [Passphrase("wrong horse"), Passphrase(""), X25519Key(X25519PrivateKey.generate()), X25519Key(b"junk"), RawKey(bytes(32)), RawKey(b"short"), RawKey(RAW_KEY, "rec"), Passphrase("correct horse", "dev")]
    messages = set()
    for i, w in enumerate(wrongs):
        res = ohcap.restore_capsule(expected_owner_pub=owner_pub(), dir=cap, dest_dir=work / f"d{i}", recipient=w, hydrate="full")
        assert not res.ok and res.report["failures"][0]["class"] == "wrong-key", w
        assert not (work / f"d{i}").exists() and res.dest_dir is None and not res.kept
        messages.add(res.report["failures"][0]["message"])
    assert len(messages) == 1
    assert staging_leftovers(work) == [] and staging_leftovers(cap.parent) == []
    assert ohcap.restore_capsule(expected_owner_pub=owner_pub(), dir=cap, dest_dir=work / "good", recipient=Passphrase("correct horse")).ok


def test_wrong_owner_pub_is_refused_before_the_key_is_even_tried(work, monkeypatch):
    cap = mk(work)
    tried = []
    monkeypatch.setattr(restore_mod, "unwrap_cdk", lambda *a, **k: tried.append(1) or bytes(32))
    res = restore(cap, work / "dest", expected_owner_pub=b64u.encode(bytes(32)))
    assert res.report["failures"][0]["class"] == "owner-untrusted" and tried == [] and not (work / "dest").exists()
    # CAP-1: no anchor at all is refused at the same place — before the manifest, the chunks and the key
    spy = Counting(cap)
    none = ohcap.restore_capsule(source=spy, dest_dir=work / "dest-none", recipient=RawKey(RAW_KEY), hydrate="full")
    assert none.report["failures"][0]["class"] == "owner-untrusted" and not none.trusted and not (work / "dest-none").exists()
    assert spy.calls == ["capsule.json", "capsule.sig"] and tried == []
    monkeypatch.undo()
    good = restore(cap, work / "dest2", expected_owner_pub=owner_pub())
    assert good.ok and good.report["owner_trusted"] is True and good.report["ok"] is True and good.trusted is True
    loud = restore(cap, work / "dest3", expected_owner_pub=None, allow_untrusted=True)
    assert loud.ok and loud.report["owner_trusted"] is False and loud.trusted is False
    assert json.loads((work / "dest3" / "restore-report.json").read_text())["owner_trusted"] is False


def test_secrets_never_reach_a_report_an_error_or_a_log(work, capsys, caplog):
    marker_pw, marker_file = "zq-marker-passphrase-8f3a", "zq-marker-plaintext-77c1"
    files = {**basic_files(), "memory/n.md": f"private thought {marker_file}\n"}
    cap = mk(work, files, recipients=[PassphraseRecipient("pw", marker_pw)])
    outputs = []
    for cred in (Passphrase(marker_pw + "x"), Passphrase(marker_pw)):
        res = ohcap.restore_capsule(expected_owner_pub=owner_pub(), dir=cap, dest_dir=work / f"d-{len(outputs)}", recipient=cred, hydrate="full")
        outputs.append(json.dumps(res.report))
    # tamper → failure path with plaintext partially decrypted
    chunk = sorted((cap / "chunks").iterdir())[-1]
    chunk.write_bytes(chunk.read_bytes()[:-1] + b"\x00")
    res = ohcap.restore_capsule(expected_owner_pub=owner_pub(), dir=cap, dest_dir=work / "d-bad", recipient=Passphrase(marker_pw), hydrate="full")
    outputs.append(json.dumps(res.report))
    v = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=cap, deep=Passphrase(marker_pw))
    outputs.append(json.dumps(v.to_dict()))
    text = "\n".join(outputs) + capsys.readouterr().out + capsys.readouterr().err + caplog.text
    assert marker_pw not in text and marker_file not in text
    assert marker_pw not in repr(Passphrase(marker_pw)) and marker_pw not in str(res)


# ----------------------------------------------------------------------------------------------------- destination


def test_destination_rules(work):
    cap = mk(work)
    # a non-empty directory is never touched, merged or overwritten
    full = work / "full"
    make_tree(full, {"keep.txt": "mine"})
    res = restore(cap, full)
    assert res.report["failures"][0]["class"] == "dest-not-empty" and (full / "keep.txt").read_text() == "mine"
    assert sorted(p.name for p in full.iterdir()) == ["keep.txt"]
    # a symlink is refused (to an empty directory, to nothing, to a file)
    empty = work / "empty-target"
    empty.mkdir()
    os.symlink(empty, work / "link-to-empty")
    os.symlink(work / "nothing", work / "dangling")
    for link in ("link-to-empty", "dangling"):
        r = restore(cap, work / link)
        assert r.report["failures"][0]["class"] == "dest-is-symlink", link
    assert list(empty.iterdir()) == [], "nothing was written through the link"
    # a regular file
    (work / "afile").write_text("x")
    assert restore(cap, work / "afile").report["failures"][0]["class"] == "dest-not-directory"
    assert (work / "afile").read_text() == "x"
    # an existing EMPTY directory is fine, and a missing parent is created
    work_empty = work / "empty-dest"
    work_empty.mkdir()
    assert restore(cap, work_empty).ok and (work_empty / "core" / "SOUL.md").exists()
    assert restore(cap, work / "a" / "b" / "c" / "dest").ok
    assert staging_leftovers(work) == []
    # the parent is a file
    (work / "pfile").write_text("x")
    assert restore(cap, work / "pfile" / "dest").report["failures"][0]["class"] == "dest-unusable"
    # a relative destination
    cwd = os.getcwd()
    os.chdir(work)
    try:
        assert ohcap.restore_capsule(expected_owner_pub=owner_pub(), dir=cap, dest_dir="rel-dest", recipient=RawKey(RAW_KEY), hydrate="full").ok
    finally:
        os.chdir(cwd)
    assert (work / "rel-dest" / "core" / "SOUL.md").exists()


def test_destination_failures_do_not_even_read_the_capsule(work):
    cap = mk(work)
    spy = Counting(cap)
    full = work / "full"
    make_tree(full, {"x": "x"})
    res = ohcap.restore_capsule(expected_owner_pub=owner_pub(), source=spy, dest_dir=full, recipient=RawKey(RAW_KEY))
    assert res.report["failures"][0]["class"] == "dest-not-empty" and spy.calls == [] and res.report["capsule_id"] is None


def test_the_rename_is_the_last_line_of_defence_if_the_destination_fills_up_meanwhile(work, monkeypatch):
    cap = mk(work)
    dest = work / "racy"
    dest.mkdir()
    real = restore_mod._check_dest

    def check_then_fill(d):
        real(d)
        (dest / "late-arrival.txt").write_text("arrived after the check")

    monkeypatch.setattr(restore_mod, "_check_dest", check_then_fill)
    res = restore(cap, dest)
    assert not res.ok and res.report["failures"][0]["class"] == "dest-not-empty"
    assert (dest / "late-arrival.txt").read_text() == "arrived after the check" and [p.name for p in dest.iterdir()] == ["late-arrival.txt"]
    assert staging_leftovers(work) == []


def test_rename_failure_cleans_up(work, monkeypatch):
    cap = mk(work)

    def boom(a, b):
        raise OSError(errno.EXDEV, "cross-device")

    monkeypatch.setattr(restore_mod.os, "rename", boom)
    res = restore(cap, work / "dest")
    assert res.report["failures"][0]["class"] == "dest-unusable" and not (work / "dest").exists() and staging_leftovers(work) == []


# ---------------------------------------------------------------------------------- partial output is never kept


def test_a_late_failure_leaves_no_plaintext_anywhere(work):
    cap = mk(work, {"core/SOUL.md": "A" * 500, "memory/a.md": "B" * 900, "memory/z.md": "SECRET-LOOKING-PLAINTEXT-" + "C" * 400})
    from ohcap.engine import open_manifest
    from ohcap.wraps import unwrap_cdk

    hdr = ohcap.parse_strict((cap / "capsule.json").read_bytes())
    m = open_manifest(hdr, unwrap_cdk(hdr["wrapped_keys"], RawKey(RAW_KEY)), (cap / "manifest.enc").read_bytes())
    last = m.chunk_names[-1]
    p = cap / "chunks" / f"{last}.chunk"
    data = bytearray(p.read_bytes())
    data[5] ^= 1
    p.write_bytes(bytes(data))
    new = hashlib.sha256(bytes(data)).hexdigest()
    os.rename(p, cap / "chunks" / f"{new}.chunk")  # shallow-consistent: only deep checks can see it
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=cap).ok
    res = restore(cap, work / "dest")
    assert res.report["failures"][0]["class"] == "chunk-missing"
    assert not (work / "dest").exists() and staging_leftovers(work) == []
    assert not any(b"AAAA" in p.read_bytes() for p in work.rglob("*") if p.is_file() and "out" not in p.parts and "src" not in p.parts)


def test_a_probe_failure_is_the_only_failure_that_keeps_files(work):
    cap = mk(work, {"core/SOUL.md": "I am Aria."}, probes=[{"id": "id", "kind": "file-contains", "path": "core/SOUL.md", "needle": "Bria"}])
    res = restore(cap, work / "dest")
    assert not res.ok and res.kept and (work / "dest" / "core" / "SOUL.md").exists() and (work / "dest" / "restore-report.json").exists()
    assert res.report["failures"][0]["class"] == "probe-failed"


def test_killed_restore_leaves_no_destination_and_the_next_restore_sweeps_the_staging_directory(work):
    """Run a restore in a child process, SIGKILL it while plaintext sits in the staging directory, then restore again."""
    cap = mk(work, {"core/SOUL.md": "A" * 300, "memory/big.md": "B" * 3000})
    dest = work / "dest"
    script = textwrap.dedent(
        f"""
        import os, sys, time
        sys.path.insert(0, {str(PKG)!r})
        import ohcap
        fs = ohcap.fs_source({str(cap)!r})
        def slow(name, limit=None):
            if name.startswith("chunks/") and os.path.exists({str(work / "go")!r}) is False and getattr(slow, "n", 0) >= 2:
                open({str(work / "armed")!r}, "w").write("x")
                time.sleep(60)
            if name.startswith("chunks/"):
                slow.n = getattr(slow, "n", 0) + 1
            return fs(name, limit)
        slow.supports_limit = True
        ohcap.restore_capsule(expected_owner_pub={owner_pub()!r}, source=slow, dest_dir={str(dest)!r}, recipient=ohcap.RawKey(bytes.fromhex({RAW_KEY.hex()!r})), hydrate="full")
        """
    )
    p = subprocess.Popen([sys.executable, "-I", "-c", script], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        for _ in range(800):  # up to 40 s: the machine may be heavily loaded by other builders
            if (work / "armed").exists():
                break
            time.sleep(0.05)
        assert (work / "armed").exists(), p.stderr.read().decode() if p.poll() is not None else "child never reached the chunk loop"
        stages = [x for x in work.iterdir() if ".ohcap-restore-" in x.name]
        assert stages and stages[0].name.startswith(".dest.ohcap-restore-"), "named after the destination, owned by the child's pid"
        assert len(stages) == 1 and not dest.exists(), "plaintext lives only in the staging directory"
        assert any(x.is_file() for x in stages[0].rglob("*")), "(and some of it is really there)"
        os.kill(p.pid, signal.SIGKILL)
        p.wait(timeout=10)
    finally:
        if p.poll() is None:
            p.kill()
    assert not dest.exists() and len(staging_leftovers(work)) == 1, "the killed process left a staging directory behind"
    res = restore(cap, dest)  # the next restore to the same parent removes the stale staging directory
    assert res.ok and staging_leftovers(work) == [] and (dest / "memory" / "big.md").read_text() == "B" * 3000


def _fake_stage(parent: Path, dest_name: str, pid: int, *, marker=True, age: float = 0, tag: str | None = None) -> Path:
    """A staging directory as the reference (or this package) names it: ``.<dest>.ohcap-restore-<pid>-<16 hex>``."""
    d = parent / f".{dest_name}.ohcap-restore-{pid}-{tag or os.urandom(8).hex()}"
    d.mkdir()
    (d / "plaintext.txt").write_text("residue")
    if marker:
        m = d / restore_mod.STAGE_MARKER
        m.write_text(str(pid))
        if age:
            os.utime(m, (time.time() - age, time.time() - age))
    return d


def test_stale_staging_sweep_is_careful(work):
    cap = mk(work)
    parent = work / "restores"
    parent.mkdir()
    dead = subprocess.Popen([sys.executable, "-I", "-c", "pass"])
    dead.wait()
    live = subprocess.Popen([sys.executable, "-I", "-c", "import time; time.sleep(30)"])
    try:
        gone1 = _fake_stage(parent, "dest", dead.pid)  # owner process is gone → swept
        gone2 = _fake_stage(parent, "dest", live.pid, age=3 * 86400)  # marker older than a day (a recycled pid) → swept
        keep_live = _fake_stage(parent, "dest", live.pid)  # a live restore: untouched
        keep_nomarker = _fake_stage(parent, "dest", dead.pid, marker=False)  # no marker: not ours
        keep_other_dest = _fake_stage(parent, "another-dest", dead.pid)  # staging of a restore to ANOTHER destination: not this restore's business
        keep_foreign = parent / "my-own-directory"
        keep_foreign.mkdir()
        (keep_foreign / restore_mod.STAGE_MARKER).write_text(str(dead.pid))
        victim = work / "victim"
        victim.mkdir()
        (victim / "precious.txt").write_text("must survive")
        (victim / restore_mod.STAGE_MARKER).write_text(str(dead.pid))
        os.symlink(victim, parent / f".dest.ohcap-restore-{dead.pid}-{'0' * 16}")  # a symlink with our name: never followed
        assert restore(cap, parent / "dest").ok
        assert not gone1.exists() and not gone2.exists()
        assert keep_live.exists() and keep_nomarker.exists() and keep_other_dest.exists() and keep_foreign.exists()
        assert (victim / "precious.txt").read_text() == "must survive" and (parent / f".dest.ohcap-restore-{dead.pid}-{'0' * 16}").is_symlink()
        # a restore to ANOTHER name sweeps that name's leftovers
        assert restore(cap, parent / "another-dest").ok and not keep_other_dest.exists()
        # junk is tolerated: a directory whose pid field is huge/odd, or a marker that is a directory
        odd = parent / (".third.ohcap-restore-99999999999999999999-" + "a" * 16)
        odd.mkdir()
        (odd / restore_mod.STAGE_MARKER).mkdir()
        assert restore(cap, parent / "third").ok and odd.exists()
    finally:
        live.kill()
        live.wait()


def test_a_staging_directory_is_owned_by_the_pid_in_its_name_and_carries_the_marker(work, monkeypatch):
    cap = mk(work)
    seen = {}
    real = restore_mod._Stage.__init__

    def spy(self, parent, dest):
        real(self, parent, dest)
        seen["name"] = os.path.basename(self.path).decode()
        seen["marker"] = (Path(os.fsdecode(self.path)) / restore_mod.STAGE_MARKER).read_text()

    monkeypatch.setattr(restore_mod._Stage, "__init__", spy)
    assert restore(cap, work / "my dest.dir").ok
    assert seen["name"].startswith(f".my_dest_dir.ohcap-restore-{os.getpid()}-") and seen["marker"] == str(os.getpid())
    assert len(seen["name"].rsplit("-", 1)[1]) == 16


def test_a_restore_that_is_working_refreshes_its_staging_marker_after_each_group_CAP_10(work, monkeypatch):
    """Spec §13.9 (CAP-10): a restore that is making progress refreshes the marker's modification time after each group, so that only one that has been SILENT for a day can be
    taken for a leftover (pids are reused, above all in containers: the sweeper's "older than a day" must not catch a live restore)."""
    cap = mk(work, project_files())
    by_group, _ = group_chunks(cap)
    touched: list[str] = []
    real = os.utime
    monkeypatch.setattr(os, "utime", lambda path, *a, **k: (touched.append(os.fsdecode(path)), real(path, *a, **k))[1])
    res = restore(cap, work / "dest", hydrate="full")
    assert res.ok
    assert len([p for p in touched if p.endswith(restore_mod.STAGE_MARKER)]) == len(by_group), (touched, list(by_group))


# ----------------------------------------------------------------------------------------- selective restore


def project_files():
    return {
        "core/SOUL.md": "core soul " * 20, "core/agent.yaml": "name: aria\n" * 8, "memory/m.md": "memory " * 60,
        "project-packs/alpha/a.md": "alpha facts " * 30, "project-packs/alpha/b.md": "alpha more " * 30,
        "project-packs/beta/c.md": "beta facts " * 30, "project-packs/gamma/z.txt": "",
    }


def group_chunks(cap: Path):
    from ohcap.engine import open_manifest
    from ohcap.wraps import unwrap_cdk

    hdr = ohcap.parse_strict((cap / "capsule.json").read_bytes())
    m = open_manifest(hdr, unwrap_cdk(hdr["wrapped_keys"], RawKey(RAW_KEY)), (cap / "manifest.enc").read_bytes())
    return {g.name: [m.chunk_names[i] for i in g.chunks] for g in m.groups}, m


@pytest.mark.parametrize("hydrate,project,groups", [("core", None, ["core"]), ("project", "alpha", ["core", "project:alpha"]), ("project", "project:beta", ["core", "project:beta"]), ("full", None, None)])
def test_selective_restore_requests_only_the_needed_chunk_files_each_once(work, hydrate, project, groups):
    cap = mk(work, project_files())
    by_group, m = group_chunks(cap)
    assert set(by_group) == {"core", "project:alpha", "project:beta", "project:gamma", "rest"}
    assert by_group["project:gamma"] == [], "an empty group has no chunks"
    spy = Counting(cap)
    res = ohcap.restore_capsule(expected_owner_pub=owner_pub(), source=spy, dest_dir=work / "dest", recipient=RawKey(RAW_KEY), hydrate=hydrate, project=project)
    assert res.ok
    needed = [n for g in (groups or list(by_group)) for n in by_group[g]]
    assert spy.chunk_requests() == [f"chunks/{n}.chunk" for n in needed], "exactly the needed chunk files, in order"
    assert len(set(spy.calls)) == len(spy.calls), "each object at most once"
    assert spy.calls[:3] == ["capsule.json", "capsule.sig", "manifest.enc"]
    other = {n for g in by_group if groups and g not in groups for n in by_group[g]}
    assert not other & {c[7:-6] for c in spy.calls if c.startswith("chunks/")}


def test_chunks_of_other_groups_may_be_absent_from_storage_entirely(work):
    """The strongest proof: delete every chunk the hydration level does not need — core and project restore still work."""
    cap = mk(work, project_files())
    by_group, _ = group_chunks(cap)
    for g in ("project:beta", "rest"):
        for n in by_group[g]:
            (cap / "chunks" / f"{n}.chunk").unlink()
    assert restore(cap, work / "d-core", hydrate="core").ok
    assert restore(cap, work / "d-alpha", hydrate="project", project="alpha").ok
    assert (work / "d-alpha" / "project-packs" / "alpha" / "a.md").exists() and not (work / "d-alpha" / "project-packs" / "beta").exists()
    res = restore(cap, work / "d-beta", hydrate="project", project="beta")
    assert res.report["failures"][0]["class"] == "chunk-missing" and not (work / "d-beta").exists()
    assert restore(cap, work / "d-full", hydrate="full").report["failures"][0]["class"] == "chunk-missing"


def test_project_hydration_options(work):
    cap = mk(work, project_files())
    for bad in ("nope", "project:nope", "alph", "Alpha"):
        res = restore(cap, work / "x", hydrate="project", project=bad)
        assert res.report["failures"][0]["class"] == "project-not-found" and not (work / "x").exists()
    assert restore(cap, work / "g", hydrate="project", project="gamma").ok, "an empty project restores (its 0-byte file)"
    assert (work / "g" / "project-packs" / "gamma" / "z.txt").read_bytes() == b""
    r = restore(cap, work / "p", hydrate="project", project="project:alpha")
    assert r.report["project"] == "project:alpha" and r.report["hydrate"] == "project"
    assert restore(cap, work / "c", hydrate="core").report["project"] is None
    for kw in ({"hydrate": "project"}, {"hydrate": "project", "project": ""}, {"hydrate": "project", "project": "project:"}, {"hydrate": "core", "project": "alpha"},
               {"hydrate": "everything"}, {"hydrate": None}):
        with pytest.raises(CapsuleError) as ei:
            ohcap.restore_capsule(expected_owner_pub=owner_pub(), dir=cap, dest_dir=work / "z", recipient=RawKey(RAW_KEY), **kw)
        assert ei.value.cls == "bad-options", kw
    assert not (work / "z").exists()


def test_a_capsule_without_a_core_group(work):
    cap = mk(work, {"memory/a.md": "a", "project-packs/p/f.md": "f"})
    res = restore(cap, work / "dest", hydrate="core")
    assert res.ok and res.report["files_restored"] == 0 and res.report["skipped_by_hydration"] == ["project-packs/p/f.md", "memory/a.md"]
    assert tree_of(work / "dest") == {}
    assert restore(cap, work / "d2", hydrate="project", project="p").report["files_restored"] == 1


def test_report_contents(work):
    files = {**project_files(), "scratch/x.txt": "x", ".env": "A=1"}
    cap = mk(work, files, probes=[{"id": "a", "kind": "file-contains", "path": "project-packs/alpha/a.md", "needle": "alpha"}, {"id": "c", "kind": "file-contains", "path": "core/SOUL.md", "needle": "core"}])
    res = restore(cap, work / "dest", hydrate="core", now=lambda: "2026-11-28T04:05:06Z")
    r = res.report
    assert list(r) == ["spec", "capsule_id", "hydrate", "project", "started", "finished", "files_total", "files_restored", "bytes_restored", "skipped_by_hydration",
                       "excluded_at_export", "failures", "probes", "probes_skipped", "owner_trusted", "ok"]
    assert r["files_total"] == 7 and r["files_restored"] == 2 and r["bytes_restored"] == len("core soul " * 20) + len("name: aria\n" * 8)
    assert r["skipped_by_hydration"][0] == "project-packs/alpha/a.md" and len(r["skipped_by_hydration"]) == 5
    assert r["excluded_at_export"] == [{"path": ".env", "reason": "deny:builtin"}, {"path": "scratch/x.txt", "reason": "not-allowed"}]
    assert r["probes"] == [{"id": "c", "ok": True}] and r["probes_skipped"] == ["a"]
    assert r["started"] == r["finished"] == "2026-11-28T04:05:06Z" and r["failures"] == [] and r["ok"] is True
    assert (work / "dest" / "restore-report.json").read_bytes() == ohcap.canonicalize(r), "the on-disk report is the returned report, canonical"
    assert not (work / "dest" / ".env").exists() and not (work / "dest" / "scratch").exists()


def test_report_name_is_reserved_so_a_restored_file_can_never_replace_it(work):
    cap = mk(work, {"core/restore-report.json": "{}", "core/SOUL.md": "x"})
    assert restore(cap, work / "dest").ok
    assert (work / "dest" / "core" / "restore-report.json").read_text() == "{}"
    assert json.loads((work / "dest" / "restore-report.json").read_text())["spec"] == ohcap.SPEC


# ------------------------------------------------------------------------------------------------------ sources


def test_in_memory_source_and_misbehaving_sources(work):
    cap = mk(work)
    objects = {"capsule.json": (cap / "capsule.json").read_bytes(), "capsule.sig": (cap / "capsule.sig").read_bytes(), "manifest.enc": (cap / "manifest.enc").read_bytes()}
    objects.update({f"chunks/{p.name}": p.read_bytes() for p in (cap / "chunks").iterdir()})
    ok = ohcap.restore_capsule(expected_owner_pub=owner_pub(), source=lambda name: objects.get(name), dest_dir=work / "mem", recipient=RawKey(RAW_KEY), hydrate="full")
    assert ok.ok and tree_of(work / "mem")["core/SOUL.md"]
    leak = "TOP-SECRET-IN-EXCEPTION"

    def boom(name):
        raise RuntimeError(leak)

    res = ohcap.restore_capsule(expected_owner_pub=owner_pub(), source=boom, dest_dir=work / "b", recipient=RawKey(RAW_KEY))
    assert res.report["failures"][0]["class"] == "source-unreadable" and leak not in json.dumps(res.report)
    res = ohcap.restore_capsule(expected_owner_pub=owner_pub(), source=lambda n: "text, not bytes", dest_dir=work / "t", recipient=RawKey(RAW_KEY))
    assert res.report["failures"][0]["class"] == "source-unreadable"
    res = ohcap.restore_capsule(expected_owner_pub=owner_pub(), source=lambda n: None, dest_dir=work / "n", recipient=RawKey(RAW_KEY))
    assert res.report["failures"][0]["class"] == "header-missing"
    with pytest.raises(CapsuleError):
        ohcap.restore_capsule(expected_owner_pub=owner_pub(), dest_dir=work / "x", recipient=RawKey(RAW_KEY))  # neither dir nor source
    with pytest.raises(CapsuleError):
        ohcap.restore_capsule(expected_owner_pub=owner_pub(), dir=cap, source=lambda n: None, dest_dir=work / "x", recipient=RawKey(RAW_KEY))  # both
    with pytest.raises(CapsuleError):
        ohcap.restore_capsule(expected_owner_pub=owner_pub(), dir=cap, dest_dir=work / "x", recipient="hunter2")  # type: ignore[arg-type]
    with pytest.raises(CapsuleError):
        ohcap.restore_capsule(dir=cap, dest_dir=work / "x", recipient=RawKey(RAW_KEY), expected_owner_pub="nope")
    with pytest.raises(CapsuleError):
        ohcap.restore_capsule(expected_owner_pub=owner_pub(), dir=cap, dest_dir=work / "x", recipient=RawKey(RAW_KEY), ref_key=b"short")


def test_oversized_chunk_files_are_not_read_into_memory(work):
    """A hostile capsule store can serve a 512 MiB 'chunk'. Restore reads at most the expected size + 1 byte of it."""
    cap = mk(work, {"core/SOUL.md": "soul " * 20})
    name = next(p for p in (cap / "chunks").iterdir())
    with open(name, "r+b") as f:
        f.truncate(512 * 1024 * 1024)  # sparse: costs no disk
    import resource

    before = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    res = restore(cap, work / "dest")
    assert res.report["failures"][0]["class"] == "chunk-hash-mismatch"
    assert resource.getrusage(resource.RUSAGE_SELF).ru_maxrss - before < 100 * 1024, "peak memory grew by < 100 MiB"
    r = ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=cap)
    assert "chunk-hash-mismatch" in r.classes()


def test_oversized_manifest_and_header_files_are_bounded(work):
    cap = mk(work)
    with open(cap / "manifest.enc", "r+b") as f:
        f.truncate(256 * 1024 * 1024)
    assert restore(cap, work / "d1").report["failures"][0]["class"] == "manifest-hash-mismatch"
    cap2 = mk(work / "again")
    with open(cap2 / "capsule.json", "ab") as f:
        f.write(b" " * (3 * 1024 * 1024))
    assert restore(cap2, work / "d2").report["failures"][0]["class"] == "header-malformed"


# ------------------------------------------------------------------------------------------------- concurrency


def test_concurrent_restores_to_one_destination_leave_exactly_one_complete_tree(work):
    cap = mk(work, project_files())
    for round_ in range(4):
        dest = work / f"race-{round_}"
        with cf.ThreadPoolExecutor(8) as ex:
            results = list(ex.map(lambda _: restore(cap, dest), range(8)))
        oks = [r for r in results if r.ok]
        assert len(oks) >= 1
        for r in results:
            assert r.ok or r.report["failures"][0]["class"] in ("dest-not-empty", "dest-unusable"), r.report["failures"]
        assert {k: v[0] for k, v in tree_of(dest).items()} == {k: v[0] for k, v in tree_of(work / "src").items()}
        assert staging_leftovers(work) == []


def test_concurrent_restores_to_different_destinations(work):
    cap = mk(work, project_files())
    with cf.ThreadPoolExecutor(8) as ex:
        results = list(ex.map(lambda i: restore(cap, work / f"d{i}"), range(12)))
    assert all(r.ok for r in results) and staging_leftovers(work) == []
    assert len({json.dumps(tree_of(work / f"d{i}"), sort_keys=True) for i in range(12)}) == 1


# --------------------------------------------------------------------------------------------- size and counts


def test_ten_mebibyte_round_trip(work):
    big = os.urandom(10 * 1024 * 1024)
    src = make_tree(work / "src", {"core/SOUL.md": "I am Aria.\n", "memory/ten-mebibytes.bin": big, "memory/almost.bin": os.urandom(256 * 1024 + 1)})
    t0 = time.perf_counter()
    res = ohcap.create_capsule(
        src_dir=src, out_dir=work / "out", agent={"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": []}, policy={"allow": ["core/**", "memory/**"]},
        recipients=[RawRecipient("d", RAW_KEY)], owner_secret_key=OWNER_SEED, ref_key=bytes(32),
    )
    # core = 11 bytes → 1 chunk; rest = 262145 + 10485760 = 10747905 bytes = 41 full chunks + 1 byte → 42 chunks
    assert res.header["chunk_size"] == 262144 and res.header["chunks"]["count"] == 1 + 42
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=res.dir, deep=RawKey(RAW_KEY)).ok
    out = ohcap.restore_capsule(expected_owner_pub=owner_pub(), dir=res.dir, dest_dir=work / "dest", recipient=RawKey(RAW_KEY), hydrate="full")
    assert out.ok and (work / "dest" / "memory" / "ten-mebibytes.bin").read_bytes() == big
    assert time.perf_counter() - t0 < 60


def test_two_thousand_files_round_trip(work):
    files = {f"memory/d{i % 40:02d}/f{i:04d}.md": f"note {i}\n" * (1 + i % 7) for i in range(2000)}
    src = make_tree(work / "src", files)
    res = create(src, work / "out", chunk_size=4096)
    assert len(res.report["included"]) == 2000
    assert restore(res.dir, work / "dest").ok
    got = tree_of(work / "dest")
    assert len(got) == 2000 and {k: v[0] for k, v in got.items()} == {k: hashlib.sha256(v.encode()).hexdigest() for k, v in files.items()}


def test_every_boundary_size_round_trips_at_the_default_chunk_size(work):
    cs = ohcap.DEFAULT_CHUNK_SIZE
    sizes = [0, 1, cs - 1, cs, cs + 1, 2 * cs, 2 * cs + 1]
    files = {f"memory/s{n}.bin": os.urandom(n) for n in sizes}
    src = make_tree(work / "src", files)
    res = ohcap.create_capsule(
        src_dir=src, out_dir=work / "out", agent={"slug": "a", "name": "A", "born": "2026-11-28", "lineage": []}, policy={"allow": ["memory/**"]},
        recipients=[RawRecipient("d", RAW_KEY)], owner_secret_key=OWNER_SEED, ref_key=bytes(32),
    )
    assert res.header["chunks"]["count"] == -(-sum(sizes) // cs)
    assert restore(res.dir, work / "dest").ok
    assert {k: v[0] for k, v in tree_of(work / "dest").items()} == {k: hashlib.sha256(v).hexdigest() for k, v in files.items()}


@pytest.mark.parametrize("n", [95, 96, 97, 200, 230, 255])
def test_destination_names_of_any_legal_length_work(work, n):
    """The staging name is derived from the destination name; it must stay a legal file name whatever the destination is called."""
    cap = mk(work)
    dest = work / ("d" * n)
    res = restore(cap, dest)
    assert res.ok, res.report["failures"]
    assert (dest / "core" / "SOUL.md").exists() and staging_leftovers(work) == []


def test_a_full_disk_or_an_interrupt_mid_restore_leaves_nothing(work, monkeypatch):
    cap = mk(work, project_files())
    real_write = os.write
    state = {"n": 0}

    def flaky_write(fd, data):
        state["n"] += 1
        if state["n"] == 4:
            raise OSError(errno.ENOSPC, "No space left on device")
        return real_write(fd, data)

    monkeypatch.setattr(restore_mod.os, "write", flaky_write)
    res = restore(cap, work / "full-disk")
    assert not res.ok and res.report["failures"][0]["class"] == "internal-error" and "No space" not in json.dumps(res.report)
    assert not (work / "full-disk").exists() and staging_leftovers(work) == []
    monkeypatch.undo()

    fs = ohcap.fs_source(cap)
    n = {"chunks": 0}

    def interrupted(name, limit=None):
        if name.startswith("chunks/"):
            n["chunks"] += 1
            if n["chunks"] == 3:
                raise KeyboardInterrupt
        return fs(name, limit)

    interrupted.supports_limit = True
    with pytest.raises(KeyboardInterrupt):
        ohcap.restore_capsule(expected_owner_pub=owner_pub(), source=interrupted, dest_dir=work / "ctrl-c", recipient=RawKey(RAW_KEY), hydrate="full")
    assert not (work / "ctrl-c").exists() and staging_leftovers(work) == [], "an interrupt is not swallowed, and it cleans up"


def test_a_staging_directory_that_cannot_be_created_is_dest_unusable(work, monkeypatch):
    """(Simulated: the container runs as root, which ignores directory permissions.)"""
    cap = mk(work)
    real = os.mkdir

    def deny_staging(path, *a, **k):
        if b".ohcap-restore-" in os.fsencode(path):
            raise PermissionError(errno.EACCES, "denied")
        return real(path, *a, **k)

    monkeypatch.setattr(restore_mod.os, "mkdir", deny_staging)
    res = restore(cap, work / "dest")
    assert res.report["failures"][0]["class"] == "dest-unusable" and not (work / "dest").exists()
