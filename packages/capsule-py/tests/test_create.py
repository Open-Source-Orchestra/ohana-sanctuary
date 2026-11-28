# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Creating capsules (spec §7, §13.4, §13.5): default deny, the built-in deny list, directory pruning, never following
symlinks, the secret scan, path hygiene, collisions, all-or-nothing writing, and every option refusal."""

from __future__ import annotations

import os
import stat
import unicodedata
from pathlib import Path

import pytest
from helpers.common import (
    AGENT, OWNER_SEED, RAW_KEY, REF_KEY, basic_files, create, make_tree, only_dir, owner_pub, restore, staging_leftovers, tree_of,
)

import ohcap
from ohcap import CapsuleError, PassphraseRecipient, RawKey, RawRecipient, X25519Recipient
from ohcap import create as create_mod


def blocked_map(res) -> dict[str, str]:
    return {b["path"]: b["reason"] for b in res.report["blocked"]}


def err(**kw) -> CapsuleError:
    with pytest.raises(CapsuleError) as ei:
        create(**kw)
    return ei.value


# ----------------------------------------------------------------------------------------------------- round trip


def test_round_trip_basic(work):
    src = make_tree(work / "src", basic_files(), {"core/agent.yaml": 0o600})
    res = create(src, work / "out")
    assert Path(res.dir) == work / "out" / res.capsule_id and len(res.capsule_id) == 64
    assert sorted(p.name for p in Path(res.dir).iterdir()) == ["capsule.json", "capsule.sig", "chunks", "manifest.enc"]
    assert [i["group"] for i in res.report["included"]] == ["core", "core", "project:example.org", "project:other.net", "rest", "rest"]
    out = restore(res.dir, work / "dest")
    assert out.ok
    assert tree_of(work / "dest") == {k: v for k, v in tree_of(src).items()} | {"core/agent.yaml": tree_of(src)["core/agent.yaml"]}
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=res.dir, deep=RawKey(RAW_KEY)).ok


def test_header_never_holds_names_paths_or_text(work):
    src = make_tree(work / "src", basic_files())
    res = create(src, work / "out")
    text = (Path(res.dir) / "capsule.json").read_text(encoding="utf-8")
    for needle in ("aria", "Aria", "SOUL", "example.org", "garden", "shaka", "memory", "core/"):
        assert needle not in text, needle
    names = " ".join(p.name for p in (Path(res.dir) / "chunks").iterdir())
    assert "SOUL" not in names and "aria" not in names
    assert b"garden" not in b"".join(p.read_bytes() for p in Path(res.dir).rglob("*") if p.is_file()), "no plaintext in any capsule file"


# ------------------------------------------------------------------------------------------------ allow and deny


def test_default_deny_lists_every_unlisted_file(work):
    src = make_tree(work / "src", {**basic_files(), "scratch/log.txt": "x", "top.md": "y", "memory/ok.md": "ok"})
    res = create(src, work / "out")
    bm = blocked_map(res)
    assert bm["scratch/log.txt"] == "not-allowed" and bm["top.md"] == "not-allowed"
    assert "memory/ok.md" not in bm and {i["path"] for i in res.report["included"]} >= {"memory/ok.md"}
    assert all(b["action"] == "excluded" for b in res.report["blocked"])


def test_builtin_deny_beats_allow_all(work):
    files = {
        "core/SOUL.md": "ok", ".env": "FOO=bar", "a/.env.local": "x", "k.pem": "x", "b/server.key": "x", "id_rsa": "x", "id_rsa.pub": "x",
        ".ssh/config": "x", "u/.ssh/known_hosts": "x", ".git/config": "x", "node_modules/x/y.js": "x", "vault/k": "x",
        "credentials.json": "x", ".netrc": "x", "w.keystore": "x", "db.sqlite-wal": "x", "plain.txt": "fine",
    }
    src = make_tree(work / "src", files)
    res = create(src, work / "out", policy={"allow": ["**"], "deny": []})
    bm = blocked_map(res)
    for p in (".env", "a/.env.local", "k.pem", "b/server.key", "id_rsa", "id_rsa.pub", "credentials.json", ".netrc", "w.keystore", "db.sqlite-wal"):
        assert bm[p] == "deny:builtin", p
    for d in (".ssh/", "u/.ssh/", ".git/", "node_modules/", "vault/"):
        assert bm[d] == "deny:builtin", d  # a pruned directory is reported once, as D/
    assert {i["path"] for i in res.report["included"]} == {"core/SOUL.md", "plain.txt"}
    # the contents of a pruned directory are never listed one by one
    assert not any(p.startswith((".ssh/", "u/.ssh/", ".git/", "node_modules/", "vault/")) and not p.endswith("/") for p in bm)


def test_builtin_deny_list_is_case_insensitive_in_a_real_tree_CAP_2(work):
    """PAʻA CAP-2: copies of key and credential files, spelled the way case-insensitive systems spell them, never enter a capsule; denied directories are
    pruned (reported once as `D/`) whatever their case, and their contents are never listed or opened."""
    files = {
        "core/SOUL.md": "I am Aria, a machine.\n", "memory/ref.key": "x", "memory/REF.KEY": "x", "memory/ref.key.bak": "x", "memory/.Env": "FOO=bar", "memory/Credentials.json": "{}",
        "memory/.SSH/id_ed25519": "x", "memory/Vault/raw-key.txt": "x", "memory/credentials/payments.txt": "x", "memory/.env.d/prod": "x", "memory/Secrets/x.md": "x",
        "memory/notes.md": "plain notes", "memory/secret.md": "a note about a secret", "memory/keyboard.md": "k",
    }
    res = create(make_tree(work / "src", files), work / "out", policy={"allow": ["**"], "deny": []})
    bm = blocked_map(res)
    for p in ("memory/ref.key", "memory/REF.KEY", "memory/ref.key.bak", "memory/.Env", "memory/Credentials.json"):
        assert bm[p] == "deny:builtin", p
    for d in ("memory/.SSH/", "memory/Vault/", "memory/credentials/", "memory/.env.d/", "memory/Secrets/"):
        assert bm[d] == "deny:builtin", d
    assert {i["path"] for i in res.report["included"]} == {"core/SOUL.md", "memory/notes.md", "memory/secret.md", "memory/keyboard.md"}
    assert not any(p.startswith(("memory/.SSH/", "memory/Vault/", "memory/credentials/", "memory/.env.d/", "memory/Secrets/")) and not p.endswith("/") for p in bm)


def test_policy_deny_beats_allow_and_prunes_directories(work):
    src = make_tree(work / "src", {"memory/a.md": "a", "memory/b.tmp": "x", "memory/private/x.md": "x", "memory/private/deep/y.md": "y"})
    res = create(src, work / "out", policy={"allow": ["memory/**"], "deny": ["**/*.tmp", "memory/private/**"]})
    bm = blocked_map(res)
    assert bm == {"memory/b.tmp": "deny:policy", "memory/private/": "deny:policy"}
    assert [i["path"] for i in res.report["included"]] == ["memory/a.md"]
    assert res.report["warnings"] == ["no-core-files"]


def test_pruned_directory_contents_are_never_opened(work, monkeypatch):
    src = make_tree(work / "src", {"memory/a.md": "a", ".git/objects/secret-ish": "x", "memory/.git/HEAD": "ref"})
    opened: list[bytes] = []
    real = create_mod.open_regular
    monkeypatch.setattr(create_mod, "open_regular", lambda p: (opened.append(p), real(p))[1])
    res = create(src, work / "out")
    assert not any(b".git" in p for p in opened)
    assert blocked_map(res)[".git/"] == "deny:builtin" and blocked_map(res)["memory/.git/"] == "deny:builtin"


def test_allow_must_be_given_and_non_empty():
    for policy in ({}, {"allow": []}, {"allow": "core/**"}, {"deny": ["x"]}, None):
        with pytest.raises(CapsuleError) as ei:
            ohcap.create_capsule(src_dir=".", out_dir=".", agent=AGENT, policy=policy, recipients=[RawRecipient("k", RAW_KEY)],
                                 owner_secret_key=OWNER_SEED, ref_key=REF_KEY)
        assert ei.value.cls == "bad-options"


def test_policy_is_recorded_exactly_as_given(work):
    src = make_tree(work / "src", basic_files())
    pol = {"allow": ["core/**", "memory/**", "skills/**", "project-packs/**"], "deny": ["**/*.tmp"]}
    res = create(src, work / "out", policy=pol)
    from ohcap.engine import open_manifest
    from ohcap.wraps import unwrap_cdk

    cap = Path(res.dir)
    cdk = unwrap_cdk(res.header["wrapped_keys"], RawKey(RAW_KEY))
    m = open_manifest(res.header, cdk, (cap / "manifest.enc").read_bytes())
    assert m.raw["policy"] == pol, "the built-in deny list is not copied in"


# ------------------------------------------------------------------------------------------- types of directory entry


def test_symlinks_are_never_followed(work):
    outside = work / "outside"
    make_tree(outside, {"hidden.md": "outside the source: must never enter the capsule\n"})
    src = make_tree(work / "src", {"core/SOUL.md": "ok", "memory/real.md": "r"})
    os.symlink(outside / "hidden.md", src / "memory" / "link-to-file.md")
    os.symlink(outside, src / "memory" / "link-to-dir")
    os.symlink("real.md", src / "memory" / "relative-link.md")
    os.symlink("nowhere", src / "memory" / "dangling")
    res = create(src, work / "out")
    bm = blocked_map(res)
    assert {bm[k] for k in ("memory/link-to-file.md", "memory/link-to-dir", "memory/relative-link.md", "memory/dangling")} == {"symlink"}
    assert [i["path"] for i in res.report["included"]] == ["core/SOUL.md", "memory/real.md"]
    out = restore(res.dir, work / "dest")
    assert out.ok and "hidden.md" not in str(sorted(tree_of(work / "dest")))


def test_src_dir_itself_may_be_a_symlink(work):
    real = make_tree(work / "real", basic_files())
    os.symlink(real, work / "linked-src")
    res = create(work / "linked-src", work / "out")
    assert len(res.report["included"]) == 6


def test_fifo_and_socket_are_not_regular_files_and_never_opened(work):
    src = make_tree(work / "src", {"memory/a.md": "a"})
    os.mkfifo(src / "memory" / "pipe")
    res = create(src, work / "out")  # would hang forever if the FIFO were opened for reading
    assert blocked_map(res)["memory/pipe"] == "not-regular-file"


def test_too_large_files_are_reported_and_never_read(work, monkeypatch):
    src = make_tree(work / "src", {"core/big.bin": b"x" * 11, "core/small.bin": b"y" * 10})
    monkeypatch.setattr(create_mod, "MAX_FILE_BYTES", 10)
    res = create(src, work / "out")
    assert blocked_map(res) == {"core/big.bin": "too-large"} and [i["path"] for i in res.report["included"]] == ["core/small.bin"]


def test_the_size_cap_is_256_mib_and_one_huge_file_never_stops_the_backup_CAP_4(work):
    """Spec §13.5 (CAP-4): a file above 256 MiB is excluded and reported as `too-large`; every other file is still capsuled. (A sparse file: nothing is written to the disk
    and — the point — nothing of it is read.)"""
    assert create_mod.MAX_FILE_BYTES == 256 * 1024 * 1024
    src = make_tree(work / "src", {"core/SOUL.md": "I am Aria", "memory/small.md": "fine"})
    with open(src / "memory" / "huge.log", "wb") as f:
        f.truncate(256 * 1024 * 1024 + 1)
    res = create(src, work / "out")
    assert blocked_map(res) == {"memory/huge.log": "too-large"}
    assert [i["path"] for i in res.report["included"]] == ["core/SOUL.md", "memory/small.md"]


def test_a_scanner_that_fails_on_one_file_excludes_that_file_and_nothing_else_CAP_4(work, monkeypatch):
    """§13.5: any exception of the scanner on a file blocks THAT file as `unreadable:scan` — reported, never silently included, never aborting the capsule."""
    src = make_tree(work / "src", {"core/SOUL.md": "I am Aria", "memory/boom.md": "this file makes the scanner fail", "memory/ok.md": "fine"})
    real = create_mod.scan_for_secrets

    def flaky(data, path=None):
        if path == "memory/boom.md":
            raise RecursionError("a pathological file")
        return real(data, path=path)

    monkeypatch.setattr(create_mod, "scan_for_secrets", flaky)
    res = create(src, work / "out")
    assert blocked_map(res) == {"memory/boom.md": "unreadable:scan"}
    assert [i["path"] for i in res.report["included"]] == ["core/SOUL.md", "memory/ok.md"]
    # …and with on_secret="fail" too: a failed scan is an exclusion, not a secret finding and not an abort
    assert blocked_map(create(src, work / "out2", on_secret="fail")) == {"memory/boom.md": "unreadable:scan"}


def test_a_file_is_read_at_most_up_to_the_size_it_reported_CAP_4(work, monkeypatch):
    """§13.5: the allocation never exceeds what the file reported when it was examined (a file that grows meanwhile cannot grow it; the seal's re-read notices the change)."""
    src = make_tree(work / "src", {"core/SOUL.md": "I am Aria, a machine.\n", "memory/n.md": "twelve bytes"})
    limits = []
    real = create_mod.read_fd_limited
    monkeypatch.setattr(create_mod, "read_fd_limited", lambda fd, limit: (limits.append(limit), real(fd, limit))[1])
    create(src, work / "out")
    assert sorted(limits) == [12, 22], limits


def test_unreadable_file_is_reported_not_fatal(work, monkeypatch):
    src = make_tree(work / "src", {"core/a.md": "a", "core/b.md": "b"})
    real = create_mod.open_regular

    def deny_b(p):
        if p.endswith(b"b.md"):
            raise PermissionError(13, "denied")
        return real(p)

    monkeypatch.setattr(create_mod, "open_regular", deny_b)
    res = create(src, work / "out")
    assert blocked_map(res) == {"core/b.md": "unreadable:eacces"}


def test_file_vanishing_between_walk_and_scan_is_reported(work, monkeypatch):
    src = make_tree(work / "src", {"core/a.md": "a", "core/gone.md": "g"})
    real = create_mod._scan_candidates

    def vanish_then_scan(cands, on_secret):
        (src / "core" / "gone.md").unlink()
        return real(cands, on_secret)

    monkeypatch.setattr(create_mod, "_scan_candidates", vanish_then_scan)
    res = create(src, work / "out")
    assert blocked_map(res) == {"core/gone.md": "vanished"}


def test_unreadable_directory_is_reported_once(work, monkeypatch):
    src = make_tree(work / "src", {"core/a.md": "a", "memory/locked/x.md": "x"})
    real = os.scandir

    def scandir(path):
        if path.endswith(b"locked"):
            raise PermissionError(13, "denied")
        return real(path)

    monkeypatch.setattr(create_mod.os, "scandir", scandir)
    res = create(src, work / "out")
    assert blocked_map(res) == {"memory/locked/": "unreadable:eacces"}


def test_unreadable_source_root_is_an_error(work):
    for bad in (work / "missing", work / "afile"):
        (work / "afile").write_text("x")
        e = err(src=bad, out=work / "out")
        assert e.cls == "source-unreadable"


# --------------------------------------------------------------------------------------------------- names and paths


def test_unsafe_names_are_blocked_with_a_reason_not_included(work):
    src = make_tree(work / "src", {"core/ok.md": "ok"})
    mem = src / "memory"
    mem.mkdir()
    names = {
        "ctl\nname.md": "unsafe-path:control-character", "back\\slash.md": "unsafe-path:backslash", "bidi‮name.md": "unsafe-path:control-character",
        "esc\x1bseq.md": "unsafe-path:control-character", "del\x7f.md": "unsafe-path:control-character", "c1\x85x.md": "unsafe-path:control-character",
    }
    for n in names:
        (mem / n).write_text("x")
    (mem / b"bad-utf8-\xff\xfe.md".decode("utf-8", "surrogateescape")).write_text("x")
    res = create(src, work / "out")
    got = {b["path"].split("/", 1)[1]: b["reason"] for b in res.report["blocked"] if b["path"].startswith("memory/")}
    for n, why in names.items():
        assert got[n] == why, (n, got)
    assert got["<14-byte name>"] == "unsafe-path:invalid-utf8"
    assert [i["path"] for i in res.report["included"]] == ["core/ok.md"]


def test_a_directory_with_an_unsafe_name_is_entered_and_each_file_is_judged_by_its_own_path(work):
    """The spec prunes only denied directories and the capsule output: an unsafe name is a property of the file's path."""
    src = make_tree(work / "src", {"core/ok.md": "ok"})
    d = src / "memory" / "ba\\d"
    d.mkdir(parents=True)
    for i in range(3):
        (d / f"f{i}.md").write_text("x")
    res = create(src, work / "out")
    assert blocked_map(res) == {f"memory/ba\\d/f{i}.md": "unsafe-path:backslash" for i in range(3)}


def test_invalid_utf8_names_are_labelled_by_length_never_by_a_lossy_rendering(work):
    src = make_tree(work / "src", {"core/ok.md": "ok"})
    (src / "memory").mkdir()
    (src / "memory" / os.fsdecode(b"bad-\xff-name")).write_text("x")
    bad_dir = src / "memory" / os.fsdecode(b"baddir-\xfe")
    bad_dir.mkdir()
    (bad_dir / "inside.md").write_text("never seen")
    res = create(src, work / "out")
    assert blocked_map(res) == {"memory/<10-byte name>": "unsafe-path:invalid-utf8", "memory/<8-byte name>": "unsafe-path:invalid-utf8"}
    assert not any("\ufffd" in b["path"] for b in res.report["blocked"])


def test_overlong_path_is_blocked(work):
    src = make_tree(work / "src", {"core/ok.md": "ok"})
    deep = src / "memory"
    for _ in range(95):
        deep = deep / "directory-ten"
    deep.mkdir(parents=True)
    (deep / "f.md").write_text("x")
    res = create(src, work / "out")
    reasons = set(blocked_map(res).values())
    assert reasons == {"unsafe-path:path-too-long"}


def test_nfd_name_is_stored_nfc_and_restored_nfc(work):
    src = make_tree(work / "src", {"core/ok.md": "ok"})
    nfd = "memory/café.md"
    assert not unicodedata.is_normalized("NFC", nfd)
    make_tree(src, {nfd: "latte"})
    res = create(src, work / "out")
    assert "memory/café.md" in [i["path"] for i in res.report["included"]]
    assert restore(res.dir, work / "dest").ok
    names = {p.name for p in (work / "dest" / "memory").iterdir()}
    assert names == {"café.md"} and unicodedata.is_normalized("NFC", next(iter(names)))


def test_nfc_and_nfd_twins_collide(work):
    src = make_tree(work / "src", {"memory/café.md": "a", "memory/café.md": "b"})
    assert err(src=src, out=work / "out").cls == "path-collision"
    assert not (work / "out").exists() or staging_leftovers(work / "out") == []


@pytest.mark.parametrize(
    "files",
    [
        {"memory/Readme.md": "a", "memory/readme.md": "b"},  # two files
        {"memory/Dir/x.md": "a", "memory/dir/y.md": "b"},  # two directories
        {"memory/x": "file", "memory/X/sub.md": "dir"},  # a file and a directory
        {"memory/straSSe.md": "a", "memory/STRAsse.md": "b"},
    ],
)
def test_case_folding_collisions_are_refused_at_creation(work, files):
    src = make_tree(work / "src", files)
    # both spellings are allowed by the default policy ('memory/**'); the capsule would be unrestorable on a case-insensitive disk
    assert err(src=src, out=work / "out").cls == "path-collision"


def test_collision_with_a_blocked_file_is_not_a_collision(work):
    src = make_tree(work / "src", {"memory/Readme.md": "a", "memory/readme.md": "b"})
    res = create(src, work / "out", policy={"allow": ["memory/**"], "deny": ["memory/readme.md"]})
    assert [i["path"] for i in res.report["included"]] == ["memory/Readme.md"]


def test_utf8_byte_order_is_the_stream_order(work):
    """U+FB00 sorts before U+1F33A in UTF-8 (the spec) and after it in UTF-16 (the trap)."""
    src = make_tree(work / "src", {"memory/\U0001F33A.md": "flower", "memory/ﬀ.md": "ligature", "memory/z.md": "z", "memory/é.md": "e"})
    res = create(src, work / "out")
    assert [i["path"] for i in res.report["included"]] == ["memory/z.md", "memory/é.md", "memory/ﬀ.md", "memory/\U0001F33A.md"]


# ------------------------------------------------------------------------------------------------------- secrets


FAKE_AWS = "AKIA" + "ABCDEFGHIJKLMNOP"
FAKE_GH = "ghp_" + "a1" * 18


def test_secrets_fail_lists_findings_never_the_text_and_writes_nothing(work):
    src = make_tree(work / "src", {"core/SOUL.md": "ok", "memory/a.md": f"line1\nmy key {FAKE_AWS}\n", "memory/b.md": f"token = {FAKE_GH}\n"})
    e = err(src=src, out=work / "out", on_secret="fail")
    assert e.cls == "secrets-found"
    assert e.findings == [{"path": "memory/a.md", "rule": "aws-access-key", "line": 2}, {"path": "memory/b.md", "rule": "github-token", "line": 1}] or {
        (f["path"], f["rule"], f["line"]) for f in e.findings} >= {("memory/a.md", "aws-access-key", 2), ("memory/b.md", "github-token", 1)}
    assert FAKE_AWS not in str(e) and FAKE_GH not in str(e) and FAKE_AWS not in repr(e.findings)
    assert "memory/a.md" in str(e) and "aws-access-key@2" in str(e)
    assert not (work / "out").exists() or list((work / "out").iterdir()) == [], "nothing was written"


def test_secrets_exclude_drops_only_the_file_and_records_the_rule(work):
    src = make_tree(work / "src", {"core/SOUL.md": "ok", "memory/a.md": f"my key {FAKE_AWS}\n", "memory/b.md": "plain note\n"})
    res = create(src, work / "out", on_secret="exclude")
    assert blocked_map(res) == {"memory/a.md": "secret:aws-access-key"}
    assert [i["path"] for i in res.report["included"]] == ["core/SOUL.md", "memory/b.md"]
    cap = Path(res.dir)
    assert FAKE_AWS.encode() not in b"".join(p.read_bytes() for p in cap.rglob("*") if p.is_file())
    assert FAKE_AWS not in str(res.report)
    out = restore(res.dir, work / "dest")
    assert out.ok and FAKE_AWS not in str(out.report) and not (work / "dest" / "memory" / "a.md").exists()


def test_every_distinct_rule_that_fires_is_recorded_for_the_file(work):
    """A file can trip several rules: one `blocked` entry per distinct rule, sorted by (path, reason) — never just the first."""
    src = make_tree(work / "src", {"memory/a.md": f"intro\n{FAKE_GH}\n{FAKE_AWS}\n{FAKE_AWS}\n", "memory/b.md": "ok"})
    res = create(src, work / "out", on_secret="exclude")
    assert [(b["path"], b["reason"]) for b in res.report["blocked"]] == [("memory/a.md", "secret:aws-access-key"), ("memory/a.md", "secret:github-token")]


def test_all_findings_of_all_files_are_reported_when_failing(work):
    files = {f"memory/f{i}.md": f"key {FAKE_AWS}\n" for i in range(25)} | {"core/ok.md": "ok"}
    src = make_tree(work / "src", files)
    e = err(src=src, out=work / "out")
    assert len(e.findings) == 25 and "more)" in str(e)


def test_nothing_to_capsule_when_nothing_is_allowed_or_everything_is_excluded(work):
    src = make_tree(work / "src", {"scratch/x.md": "x"})
    assert err(src=src, out=work / "out").cls == "nothing-to-capsule"
    src2 = make_tree(work / "src2", {"memory/a.md": f"{FAKE_AWS}\n"})
    assert err(src=src2, out=work / "out", on_secret="exclude").cls == "nothing-to-capsule"
    empty = work / "empty"
    empty.mkdir()
    assert err(src=empty, out=work / "out").cls == "nothing-to-capsule"


# ------------------------------------------------------------------------------------------- groups and boundaries


def test_chunk_boundaries_empty_group_zero_byte_file(work):
    cs = 64
    files = {
        "core/zero.txt": b"", "core/exact.bin": bytes(range(64)), "core/plus.bin": bytes(range(65)), "core/one.bin": b"\x01",
        "project-packs/p1/only-zero.txt": b"", "memory/big.bin": os.urandom(64 * 5 + 7),
    }
    src = make_tree(work / "src", files)
    res = create(src, work / "out", chunk_size=cs)
    inc = {i["path"]: i for i in res.report["included"]}
    assert inc["project-packs/p1/only-zero.txt"]["group"] == "project:p1"
    # core = 0+64+65+1 = 130 bytes → 3 chunks; project:p1 = 0 bytes → 0 chunks; rest = 327 → 6 chunks
    assert res.header["chunks"]["count"] == 3 + 0 + 6 == res.report["chunks"]
    out = restore(res.dir, work / "dest")
    assert out.ok and {k: v[0] for k, v in tree_of(work / "dest").items()} == {k: v[0] for k, v in tree_of(src).items()}
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=res.dir, deep=RawKey(RAW_KEY)).ok


def test_a_capsule_of_only_empty_files_has_zero_chunks(work):
    src = make_tree(work / "src", {"core/a": b"", "core/b": b""})
    res = create(src, work / "out")
    assert res.header["chunks"]["count"] == 0 and list((Path(res.dir) / "chunks").iterdir()) == []
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=res.dir, deep=RawKey(RAW_KEY)).ok
    assert restore(res.dir, work / "dest").ok and sorted(tree_of(work / "dest")) == ["core/a", "core/b"]


def test_modes_are_masked_and_preserved(work):
    src = make_tree(work / "src", {"core/exec.sh": "#!/bin/sh\n", "core/private.md": "p", "core/ro.md": "r", "core/open.md": "o"},
                    {"core/exec.sh": 0o755, "core/private.md": 0o600, "core/ro.md": 0o444, "core/open.md": 0o666})
    os.chmod(src / "core/exec.sh", 0o4755)  # setuid is not carried
    res = create(src, work / "out")
    assert restore(res.dir, work / "dest").ok
    modes = {k: v[1] for k, v in tree_of(work / "dest").items()}
    # restored mode = recorded mode & 0o755 | 0o600 ; the recorded mode is stat.mode & 0o777 (setuid/setgid/sticky are dropped)
    assert modes == {"core/exec.sh": 0o755, "core/private.md": 0o600, "core/ro.md": 0o644, "core/open.md": 0o644}
    assert not (tree_of(work / "dest")["core/exec.sh"][1] & stat.S_ISUID)


def test_not_allowed_entries_are_limited_with_a_summary(work, monkeypatch):
    files = {"core/ok.md": "ok"} | {f"junk/f{i:02d}.md": "x" for i in range(12)}
    src = make_tree(work / "src", files)
    monkeypatch.setattr(create_mod, "MAX_NOT_ALLOWED_LISTED", 5)
    res = create(src, work / "out")
    listed = [b for b in res.report["blocked"]]
    assert [b["path"] for b in listed] == ["*"] + [f"junk/f{i:02d}.md" for i in range(5)]  # '*' sorts before 'j' in byte order
    assert listed[0]["reason"] == "not-allowed:+7-more"


def test_two_thousand_and_five_not_allowed_files_real_limit(work):
    files = {"core/ok.md": "ok"} | {f"junk/{i:04d}.txt": "" for i in range(2005)}
    src = make_tree(work / "src", files)
    res = create(src, work / "out")
    na = [b for b in res.report["blocked"] if b["reason"] == "not-allowed"]
    assert len(na) == 2000 and na[0]["path"] == "junk/0000.txt" and na[-1]["path"] == "junk/1999.txt"
    assert {"path": "*", "reason": "not-allowed:+5-more", "action": "excluded"} in res.report["blocked"]


def test_blocked_is_sorted_by_path_then_reason_in_utf8_bytes(work):
    src = make_tree(work / "src", {"core/ok.md": "ok", "b.txt": "x", "a.txt": "x", "é.txt": "x", "Z.txt": "x", ".env": "x"})
    res = create(src, work / "out")
    paths = [b["path"] for b in res.report["blocked"]]
    assert paths == sorted(paths, key=lambda p: p.encode("utf-8")) == [".env", "Z.txt", "a.txt", "b.txt", "é.txt"]


def test_capsule_output_directory_inside_the_source_is_not_swallowed(work):
    src = make_tree(work / "src", basic_files())
    first = create(src, src / "capsules", policy={"allow": ["**"], "deny": []})
    second = create(src, src / "capsules", policy={"allow": ["**"], "deny": []}, seq=2, previous=first.capsule_id, now="2026-11-28T05:00:00Z")
    assert blocked_map(second)["capsules/"] == "capsule-output"
    assert not any(i["path"].startswith("capsules/") for i in second.report["included"])
    assert second.header["previous"] == first.capsule_id
    # a symlinked out_dir that points inside the source is recognised too
    link = work / "linkout"
    os.symlink(src / "capsules", link)
    third = create(src, link, policy={"allow": ["**"], "deny": []}, seq=3, previous=second.capsule_id, now="2026-11-28T06:00:00Z")
    assert blocked_map(third)["capsules/"] == "capsule-output"


# ------------------------------------------------------------------------------------------- growth, probes, chain


def test_growth_and_probes_are_recorded_and_probes_run_on_restore(work):
    src = make_tree(work / "src", {"core/SOUL.md": "I am Aria.\n", "core/fork.json": '{"lineage":["shaka","aria"],"n":3,"ok":true}'})
    probes = [
        {"id": "identity", "kind": "file-contains", "path": "core/SOUL.md", "needle": "Aria"},
        {"id": "leaf", "kind": "json-path", "path": "core/fork.json", "pointer": "/lineage/1", "equals": "aria"},
        {"id": "n", "kind": "json-path", "path": "core/fork.json", "pointer": "/n", "equals": 3},
        {"id": "flag", "kind": "json-path", "path": "core/fork.json", "pointer": "/ok", "equals": True},
    ]
    growth = [{"t": "2026-11-28T04:00:00Z", "type": "skill_added", "ref": "skills/haiku/SKILL.md", "hash": None, "note": "extra keys are allowed"}]
    res = create(src, work / "out", probes=probes, growth=growth)
    out = restore(res.dir, work / "dest")
    assert out.ok and out.report["probes"] == [{"id": i, "ok": True} for i in ("identity", "leaf", "n", "flag")]
    from ohcap.engine import open_manifest
    from ohcap.wraps import unwrap_cdk

    m = open_manifest(res.header, unwrap_cdk(res.header["wrapped_keys"], RawKey(RAW_KEY)), (Path(res.dir) / "manifest.enc").read_bytes())
    assert m.raw["growth"] == growth and m.raw["probes"] == probes


def test_a_failing_probe_keeps_the_verified_files_and_says_not_ok(work):
    src = make_tree(work / "src", {"core/SOUL.md": "I am Aria.\n", "core/b.md": "b"})
    probes = [{"id": "wrong", "kind": "file-contains", "path": "core/SOUL.md", "needle": "Bria"},
              {"id": "right", "kind": "file-contains", "path": "core/b.md", "needle": "b"}]
    res = create(src, work / "out", probes=probes)
    out = restore(res.dir, work / "dest")
    assert not out.ok and out.kept and out.dest_dir == str(work / "dest")
    assert out.report["failures"] == [{"class": "probe-failed", "message": 'probe "wrong" did not pass'}]
    assert out.report["probes"] == [{"id": "wrong", "ok": False}, {"id": "right", "ok": True}]
    assert (work / "dest" / "core" / "SOUL.md").read_text() == "I am Aria.\n", "the files authenticated, so they are kept"
    on_disk = ohcap.parse_strict((work / "dest" / "restore-report.json").read_bytes())
    assert on_disk["ok"] is False and on_disk["failures"][0]["class"] == "probe-failed"


def test_probes_of_files_not_restored_are_skipped_not_failed(work):
    src = make_tree(work / "src", {"core/SOUL.md": "Aria", "project-packs/p/f.md": "facts"})
    probes = [{"id": "p", "kind": "file-contains", "path": "project-packs/p/f.md", "needle": "facts"}]
    res = create(src, work / "out", probes=probes)
    out = restore(res.dir, work / "dest", hydrate="core")
    assert out.ok and out.report["probes"] == [] and out.report["probes_skipped"] == ["p"]


@pytest.mark.parametrize(
    "probes",
    [
        [{"id": "a", "kind": "file-contains", "path": "core/nope.md", "needle": "x"}],  # path not in the capsule
        [{"id": "a", "kind": "file-contains", "path": "core/SOUL.md", "needle": ""}],
        [{"id": "a", "kind": "file-contains", "path": "core/SOUL.md", "needle": "x"}] * 2,  # duplicate id
        [{"id": "bad id", "kind": "file-contains", "path": "core/SOUL.md", "needle": "x"}],
        [{"id": "a", "kind": "run-it", "path": "core/SOUL.md"}],
        [{"id": "a", "kind": "file-sha256", "path": "core/SOUL.md", "sha256": "ABC"}],
        [{"id": "a", "kind": "json-path", "path": "core/SOUL.md", "pointer": "no-slash", "equals": 1}],
        [{"id": "a", "kind": "json-path", "path": "core/SOUL.md", "pointer": "/x", "equals": 1.5}],
        [{"id": "a", "kind": "file-contains", "path": "core/SOUL.md", "needle": "x", "extra": 1}],
        "not-a-list",
    ],
)
def test_probe_validation(work, probes):
    """A malformed probe is refused as the reference refuses it: ``manifest-malformed`` (the manifest validators run at creation); a probe LIST that is no list is a bad option."""
    src = make_tree(work / "src", {"core/SOUL.md": "Aria"})
    assert err(src=src, out=work / "out", probes=probes).cls == ("bad-options" if probes == "not-a-list" else "manifest-malformed")


@pytest.mark.parametrize(
    "growth",
    [
        [{"t": "2026-11-28 04:00:00", "type": "x", "ref": "r", "hash": None}], [{"t": "2026-13-28T04:00:00Z", "type": "x", "ref": "r", "hash": None}],
        [{"t": "2026-11-28T04:00:00Z", "type": "Bad", "ref": "r", "hash": None}], [{"t": "2026-11-28T04:00:00Z", "type": "x", "ref": "", "hash": None}],
        [{"t": "2026-11-28T04:00:00Z", "type": "x", "ref": "a\nb", "hash": None}], [{"t": "2026-11-28T04:00:00Z", "type": "x", "ref": "r", "hash": "ABC"}],
        [{"t": "2026-11-28T04:00:00Z", "type": "x", "ref": "r"}], [{"t": "2026-11-28T04:00:00Z", "type": "x", "ref": "r", "hash": None, "big": "z" * 5000}],
        [{"t": "2026-11-28T04:00:00Z", "type": "x", "ref": "r", "hash": None, "f": 1.5}], "x",
    ],
)
def test_growth_validation(work, growth):
    src = make_tree(work / "src", {"core/SOUL.md": "Aria"})
    assert err(src=src, out=work / "out", growth=growth).cls == ("bad-options" if growth == "x" else "manifest-malformed")


def test_seq_and_previous_rules(work):
    src = make_tree(work / "src", {"core/SOUL.md": "Aria"})
    assert err(src=src, out=work / "out", seq=2, previous=None).cls == "bad-options"
    assert err(src=src, out=work / "out", seq=1, previous="a" * 64).cls == "bad-options"
    assert err(src=src, out=work / "out", seq=2, previous="A" * 64).cls == "bad-options"
    assert err(src=src, out=work / "out", seq=2, previous="a" * 63).cls == "bad-options"
    for bad in (0, -1, 2**53 + 1, 1.0, True, "1", None):
        assert err(src=src, out=work / "out", seq=bad).cls == "bad-options"
    one = create(src, work / "out")
    two = create(src, work / "out", seq=2, previous=one.capsule_id, now="2026-11-28T05:00:00Z")
    assert two.header["seq"] == 2 and two.header["previous"] == one.capsule_id
    assert ohcap.verify_capsule(expected_owner_pub=owner_pub(), dir=two.dir, previous_dir=one.dir).ok


# ------------------------------------------------------------------------------------------------ option refusals


@pytest.mark.parametrize(
    "agent,cls",
    [
        ({**AGENT, "slug": "Aria"}, "manifest-malformed"), ({**AGENT, "slug": ""}, "manifest-malformed"), ({**AGENT, "slug": "-x"}, "manifest-malformed"),
        ({**AGENT, "slug": "a" * 65}, "manifest-malformed"), ({**AGENT, "name": ""}, "manifest-malformed"), ({**AGENT, "name": "x" * 201}, "manifest-malformed"),
        ({**AGENT, "name": "bad\nname"}, "manifest-malformed"), ({**AGENT, "born": "2026-02-30"}, "manifest-malformed"), ({**AGENT, "born": "2026-1-1"}, "manifest-malformed"),
        ({**AGENT, "lineage": ["x"] * 65}, "manifest-malformed"), ({**AGENT, "lineage": ["x" * 201]}, "manifest-malformed"), ({**AGENT, "lineage": [""]}, "manifest-malformed"),
        ({**AGENT, "lineage": "shaka"}, "manifest-malformed"), ({"slug": "a", "name": "A", "born": "2026-01-01"}, "manifest-malformed"),
        ({**AGENT, "extra": 1}, "manifest-malformed"), (None, "manifest-malformed"),
    ],
)
def test_agent_validation(work, agent, cls):
    src = make_tree(work / "src", {"core/SOUL.md": "Aria"})
    assert err(src=src, out=work / "out", agent=agent).cls == cls


def test_agent_name_and_lineage_boundaries_are_accepted(work):
    src = make_tree(work / "src", {"core/SOUL.md": "Aria"})
    ok = {"slug": "a" * 64, "name": "x" * 200, "born": "2024-02-29", "lineage": ["y" * 200] * 64}
    assert create(src, work / "out", agent=ok).capsule_id


@pytest.mark.parametrize(
    "over,cls",
    [
        ({"chunk_size": 15}, "bad-options"), ({"chunk_size": 2**28 + 1}, "bad-options"), ({"chunk_size": 1.5}, "bad-options"),
        ({"chunk_size": True}, "bad-options"), ({"on_secret": "ignore"}, "bad-options"), ({"now": "yesterday"}, "bad-options"),
        ({"policy": {"allow": ["core/**"], "deny": ["bad["]}}, "manifest-malformed"), ({"policy": {"allow": ["a/../b"]}}, "manifest-malformed"),
        ({"policy": {"allow": ["core/**"], "extra": 1}}, "bad-options"), ({"policy": {"allow": ["core/**"], "deny": "x"}}, "bad-options"),
        ({"recipients": []}, "bad-recipient"), ({"recipients": None}, "bad-recipient"),
        ({"recipients": [RawRecipient("k", b"short")]}, "bad-recipient"), ({"recipients": [RawRecipient("bad kid", RAW_KEY)]}, "bad-recipient"),
        ({"recipients": [RawRecipient("k", RAW_KEY), RawRecipient("k", RAW_KEY)]}, "bad-recipient"),
        ({"recipients": [PassphraseRecipient("p", "")]}, "bad-recipient"), ({"recipients": [PassphraseRecipient("p", "lone\ud800")]}, "bad-recipient"),
        ({"recipients": [X25519Recipient("x", "AAAA")]}, "bad-recipient"), ({"recipients": [X25519Recipient("x", "not canonical!")]}, "bad-recipient"),
        ({"recipients": [{"type": "pgp", "kid": "x"}]}, "bad-recipient"),
        ({"recipients": [RawRecipient(f"k{i}", RAW_KEY) for i in range(33)]}, "bad-recipient"),
        ({"owner_secret_key": b"not a key"}, "bad-key"), ({"owner_secret_key": None}, "bad-key"), ({"ref_key": b"short"}, "bad-key"),
        ({"rng": lambda n: b"x"}, "bad-rng"), ({"rng": lambda n: None}, "bad-rng"),
    ],
    ids=lambda v: repr(v)[:40],
)
def test_option_refusals(work, over, cls):
    src = make_tree(work / "src", {"core/SOUL.md": "Aria"})
    e = err(src=src, out=work / "out", **over)
    assert e.cls == cls
    assert not (work / "out").exists() or staging_leftovers(work / "out") == [], "a refused creation leaves nothing behind"


def test_x25519_recipient_with_low_order_public_key_is_refused(work):
    src = make_tree(work / "src", {"core/SOUL.md": "Aria"})
    e = err(src=src, out=work / "out", recipients=[X25519Recipient("x", ohcap.b64u.encode(bytes(32)))])
    assert e.cls == "bad-recipient"


def test_max_32_recipients_all_open_the_capsule(work):
    src = make_tree(work / "src", {"core/SOUL.md": "Aria"})
    keys = [bytes([i]) * 32 for i in range(32)]
    res = create(src, work / "out", recipients=[RawRecipient(f"k{i}", k) for i, k in enumerate(keys)])
    assert len(res.header["wrapped_keys"]) == 32
    for i in (0, 17, 31):
        assert restore(res.dir, work / f"d{i}", recipient=RawKey(keys[i])).ok
    assert restore(res.dir, work / "dx", recipient=RawKey(keys[3], "k4")).report["failures"][0]["class"] == "wrong-key", "a kid pins the wrap that is tried"


def test_passphrase_is_nfc_normalized_both_ways(work):
    src = make_tree(work / "src", {"core/SOUL.md": "Aria"})
    res = create(src, work / "out", recipients=[PassphraseRecipient("pw", "pässword ʻohana")])
    assert restore(res.dir, work / "d1", recipient=ohcap.Passphrase("pässword ʻohana")).ok
    assert not restore(res.dir, work / "d2", recipient=ohcap.Passphrase("password ʻohana")).ok


def test_production_randomness_differs_every_time(work):
    src = make_tree(work / "src", {"core/SOUL.md": "Aria"})
    a, b = create(src, work / "o1"), create(src, work / "o2")
    assert a.capsule_id != b.capsule_id and a.header["salt"] != b.header["salt"]
    assert a.header["wrapped_keys"][0]["ct"] != b.header["wrapped_keys"][0]["ct"]


def test_secrets_never_appear_in_reprs():
    r = [PassphraseRecipient("p", "hunter2-marker"), RawRecipient("r", b"K" * 32), ohcap.Passphrase("hunter2-marker"), RawKey(b"K" * 32), ohcap.X25519Key(b"X" * 32)]
    assert all("hunter2-marker" not in repr(x) and "KKKK" not in repr(x) and "XXXX" not in repr(x) for x in r)


# ------------------------------------------------------------------------------------- all or nothing / TOCTOU


def test_creation_is_all_or_nothing(work, monkeypatch):
    src = make_tree(work / "src", basic_files())
    real, calls = create_mod.write_new_file, {"n": 0}

    def flaky(path, data, mode=0o644):
        calls["n"] += 1
        if calls["n"] == 4:
            raise OSError(28, "No space left on device")
        return real(path, data, mode)

    monkeypatch.setattr(create_mod, "write_new_file", flaky)
    e = err(src=src, out=work / "out")
    assert e.cls == "internal-error" and "No space" not in str(e), "a foreign exception's text is never passed on"
    assert list((work / "out").iterdir()) == [], "neither a capsule directory nor a temporary one remains"


def test_a_file_changed_between_scan_and_seal_is_refused(work, monkeypatch):
    for how in ("same-size", "longer", "shorter", "deleted"):
        src = make_tree(work / f"src-{how}", {"core/a.md": "hello world", "core/b.md": "b"})
        real = create_mod._scan_candidates

        def scan_then_change(cands, on_secret, how=how, src=src, real=real):
            out = real(cands, on_secret)
            p = src / "core" / "a.md"
            if how == "same-size":
                p.write_text("HELLO WORLD")
            elif how == "longer":
                p.write_text("hello world, and more")
            elif how == "shorter":
                p.write_text("hi")
            else:
                p.unlink()
            return out

        monkeypatch.setattr(create_mod, "_scan_candidates", scan_then_change)
        e = err(src=src, out=work / f"out-{how}")
        assert e.cls == "file-changed", how
        assert list((work / f"out-{how}").iterdir()) == []
        monkeypatch.setattr(create_mod, "_scan_candidates", real)


def test_bytes_encrypted_are_the_bytes_scanned(work, monkeypatch):
    """A file that gains a secret after the scan must not be sealed: the scan covers exactly what is encrypted."""
    src = make_tree(work / "src", {"core/a.md": "clean content here!"})
    real = create_mod._scan_candidates

    def poison(cands, on_secret):
        out = real(cands, on_secret)
        (src / "core" / "a.md").write_text(f"key {FAKE_AWS} here!!")
        return out

    monkeypatch.setattr(create_mod, "_scan_candidates", poison)
    assert err(src=src, out=work / "out").cls == "file-changed"


def test_out_dir_is_created_when_missing_and_exists_error_keeps_the_old_capsule(work):
    src = make_tree(work / "src", {"core/a.md": "a"})
    res = create(src, work / "deep" / "er" / "out", rng=lambda n: bytes(n))
    before = (Path(res.dir) / "capsule.json").read_bytes()
    with pytest.raises(CapsuleError) as ei:
        create(src, work / "deep" / "er" / "out", rng=lambda n: bytes(n))
    assert ei.value.cls == "exists" and (Path(res.dir) / "capsule.json").read_bytes() == before
    assert only_dir(work / "deep" / "er" / "out") == Path(res.dir)
