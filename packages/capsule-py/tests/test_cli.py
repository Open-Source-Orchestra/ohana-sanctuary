# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The command line (``python3 -I -m ohcap {create,verify,restore}``): law L2 (secrets never in argv, never in output),
exit codes, file-mode refusal, stdin secrets, JSON shapes, and a real ``pip install`` into a throwaway venv."""

from __future__ import annotations

import json
import os
import shutil
import stat
import subprocess
import sys
from pathlib import Path

import pytest
from helpers.common import basic_files, make_tree, tree_of

from ohcap import b64u, cli

PKG = Path(__file__).resolve().parents[1]
BIN = PKG / "bin" / "ohcap"
MARK_PW = "zq-marker-passphrase-4d2e"
MARK_TXT = "zq-marker-plaintext-91ab"
FAKE_AWS = "AKIA" + "ABCDEFGHIJKLMNOP"


_ANCHOR: dict[str, str] = {}  # set by the `kit` fixture: the owner public key the capsules of the current test are expected to carry


def run(*args, stdin: str | bytes | None = None, cwd=None, env=None, anchored: bool = True) -> subprocess.CompletedProcess:
    """Run the CLI. ``verify`` / ``restore`` get ``--owner-pub <the kit's owner key>`` unless the test names a trust flag itself or says
    ``anchored=False`` (the trust anchor is mandatory, spec §13.6 — tests about something else must supply it)."""
    argv = [str(a) for a in args]
    if anchored and argv[:1] in (["verify"], ["restore"]) and "--owner-pub" not in argv and "--allow-untrusted" not in argv and "owner_pub" in _ANCHOR:
        argv += ["--owner-pub", _ANCHOR["owner_pub"]]
    data = stdin.encode() if isinstance(stdin, str) else stdin
    return subprocess.run([sys.executable, "-I", str(BIN), *argv], input=data, capture_output=True, cwd=cwd, env=env, timeout=60)


def out(p: subprocess.CompletedProcess) -> str:
    return p.stdout.decode("utf-8", "replace") + p.stderr.decode("utf-8", "replace")


def secret_file(path: Path, data: str | bytes, mode: int = 0o600) -> Path:
    path.write_bytes(data.encode() if isinstance(data, str) else data)
    os.chmod(path, mode)
    return path


@pytest.fixture()
def kit(work):
    """Keys + a source tree, all synthetic: owner.key (PKCS#8 PEM), ref.key (hex), recovery.key, a passphrase file, a raw key."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey

    k = work / "keys"
    k.mkdir()
    owner, rec = Ed25519PrivateKey.generate(), X25519PrivateKey.generate()
    pem = lambda key: key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())  # noqa: E731
    raw = serialization.Encoding.Raw, serialization.PublicFormat.Raw
    secret_file(k / "owner.key", pem(owner))
    secret_file(k / "recovery.key", pem(rec))
    secret_file(k / "ref.key", os.urandom(32).hex() + "\n")
    secret_file(k / "pass.txt", MARK_PW + "\n")
    secret_file(k / "raw.key", b64u.encode(os.urandom(32)) + "\n")
    src = make_tree(work / "src", {**basic_files(), "memory/private.md": f"my diary {MARK_TXT}\n"})
    _ANCHOR["owner_pub"] = b64u.encode(owner.public_key().public_bytes(*raw))
    return {
        "k": k, "src": src, "out": work / "out", "owner_pub": b64u.encode(owner.public_key().public_bytes(*raw)),
        "rec_pub": b64u.encode(rec.public_key().public_bytes(*raw)),
    }


def create_args(kit, *extra):
    k = kit["k"]
    return ["create", "--src", kit["src"], "--out", kit["out"], "--slug", "aria", "--name", "Aria", "--born", "2026-11-28", "--lineage", "shaka,aria",
            "--owner-key-file", k / "owner.key", "--ref-key-file", k / "ref.key", "--recipient", f"passphrase:pw:{k / 'pass.txt'}",
            "--recipient", f"raw:dev:{k / 'raw.key'}", "--recipient", f"x25519:rec:{kit['rec_pub']}", *extra]


# -------------------------------------------------------------------------------------------- end to end (CLI only)


def test_create_verify_restore_through_the_cli(work, kit):
    p = run(*create_args(kit), "--json")
    assert p.returncode == 0, out(p)
    made = json.loads(p.stdout)
    assert set(made) == {"capsule_id", "dir", "seq", "chunks", "included", "blocked", "warnings"} and made["seq"] == 1 and len(made["capsule_id"]) == 64
    assert MARK_TXT not in p.stdout.decode() and MARK_PW not in out(p)
    d, k = made["dir"], kit["k"]

    v = run("verify", d, "--json", "--owner-pub", kit["owner_pub"])
    assert v.returncode == 0 and json.loads(v.stdout) == {"ok": True, "capsule_id": made["capsule_id"], "trusted": True, "deep": False, "sig_alg": "ed25519", "legacy": False, "errors": []}
    vd = run("verify", d, "--deep", "--passphrase-file", k / "pass.txt", "--json")
    assert vd.returncode == 0 and json.loads(vd.stdout)["deep"] is True and json.loads(vd.stdout)["trusted"] is True

    for cred in (["--passphrase-file", k / "pass.txt"], ["--key-file", k / "raw.key"], ["--x25519-key-file", k / "recovery.key", "--kid", "rec"]):
        for hydrate, extra in (("core", []), ("project", ["--project", "example.org"]), ("full", [])):
            dest = work / f"dest-{cred[0][2:6]}-{hydrate}"
            r = run("restore", d, "--dest", dest, "--hydrate", hydrate, *extra, *cred, "--owner-pub", kit["owner_pub"], "--json")
            assert r.returncode == 0, out(r)
            rep = json.loads(r.stdout)
            assert rep["ok"] and rep["kept"] and rep["report"]["owner_trusted"] and rep["report"]["hydrate"] == hydrate
            assert (dest / "core" / "SOUL.md").exists()
            assert (dest / "memory" / "private.md").exists() == (hydrate == "full")
    assert tree_of(work / "dest-pass-full")["memory/private.md"][0] == tree_of(kit["src"])["memory/private.md"][0]


def test_human_readable_output_and_exit_codes(work, kit):
    p = run(*create_args(kit))
    assert p.returncode == 0 and b"OK" in p.stdout and b"capsule" in p.stdout and MARK_PW not in out(p)
    d = next(Path(kit["out"]).iterdir())
    anchored = run("verify", d)
    assert anchored.returncode == 0 and b"signed by the expected owner key" in anchored.stdout and b"UNTRUSTED" not in anchored.stdout
    bad = run("restore", d, "--dest", work / "d", "--key-file", kit["k"] / "ref.key")
    assert bad.returncode == 1 and b"wrong-key" in bad.stderr and not (work / "d").exists()
    ok = run("restore", d, "--dest", work / "d2", "--passphrase-file", kit["k"] / "pass.txt")
    assert ok.returncode == 0 and ok.stdout.startswith(b"OK")
    assert b"signed by the expected owner key" in ok.stdout and b"UNTRUSTED" not in ok.stdout
    (d / "capsule.sig").write_bytes(b"A" * 86)
    v = run("verify", d)
    assert v.returncode == 1 and b"signature-invalid" in v.stdout


def test_the_trust_anchor_through_the_cli(work, kit):
    """CAP-1 at the command line: no --owner-pub and no --allow-untrusted ⇒ exit 1 `owner-untrusted` with a hint, and nothing written."""
    run(*create_args(kit))
    d = next(Path(kit["out"]).iterdir())
    k = kit["k"]
    for argv in (["verify", d], ["verify", d, "--deep", "--passphrase-file", k / "pass.txt"], ["restore", d, "--dest", work / "d1", "--passphrase-file", k / "pass.txt"]):
        r = run(*argv, anchored=False)
        text = out(r)
        assert r.returncode == 1 and "owner-untrusted" in text and "--owner-pub" in text and "--allow-untrusted" in text, (argv, text)
    assert not (work / "d1").exists()
    j = run("restore", d, "--dest", work / "d1", "--passphrase-file", k / "pass.txt", "--json", anchored=False)
    rep = json.loads(j.stdout)
    assert j.returncode == 1 and rep["ok"] is False and rep["trusted"] is False and rep["report"]["failures"][0]["class"] == "owner-untrusted"
    # the explicit opt-out: succeeds, says UNTRUSTED loudly, and the report says owner_trusted:false
    loud = run("verify", d, "--allow-untrusted", anchored=False)
    assert loud.returncode == 0 and b"UNTRUSTED" in loud.stdout
    lj = json.loads(run("verify", d, "--allow-untrusted", "--json", anchored=False).stdout)
    assert lj["ok"] is True and lj["trusted"] is False
    r2 = run("restore", d, "--dest", work / "d2", "--passphrase-file", k / "pass.txt", "--allow-untrusted", "--json", anchored=False)
    rj = json.loads(r2.stdout)
    assert r2.returncode == 0 and rj["ok"] and rj["trusted"] is False and rj["report"]["owner_trusted"] is False
    assert b"UNTRUSTED" in run("restore", d, "--dest", work / "d2b", "--passphrase-file", k / "pass.txt", "--allow-untrusted", anchored=False).stdout
    # a different owner key is refused even with the opt-out (an anchor, once given, always wins)
    other = b64u.encode(bytes(range(32)))
    for argv in (["verify", d, "--owner-pub", other, "--allow-untrusted"], ["restore", d, "--dest", work / "d3", "--passphrase-file", k / "pass.txt", "--owner-pub", other, "--allow-untrusted"]):
        r3 = run(*argv, anchored=False)
        assert r3.returncode == 1 and "owner-untrusted" in out(r3)
    assert not (work / "d3").exists()
    # a mistyped anchor is a usage error, never "no anchor"
    for bad in ("", "short", kit["owner_pub"][:-1]):
        r4 = run("verify", d, "--owner-pub", bad, "--allow-untrusted", anchored=False)
        assert r4.returncode == 2, (bad, out(r4))


def test_a_strangers_capsule_is_refused_by_the_cli_even_with_the_right_anchor(work, kit):
    """The attack of CAP-1: someone else builds a valid capsule for the owner's PUBLIC recovery key. Only the anchor tells it from ours."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    stranger = Ed25519PrivateKey.generate()
    secret_file(kit["k"] / "stranger.key", stranger.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    mk = run("create", "--src", kit["src"], "--out", work / "theirs", "--slug", "aria", "--name", "Planted", "--born", "2026-11-28", "--owner-key-file", kit["k"] / "stranger.key",
             "--ref-key-file", kit["k"] / "ref.key", "--recipient", f"x25519:rec:{kit['rec_pub']}", "--json")  # needs only the PUBLIC key
    assert mk.returncode == 0, out(mk)
    d = json.loads(mk.stdout)["dir"]
    for extra in ([], ["--allow-untrusted"]):
        r = run("restore", d, "--dest", work / "planted", "--x25519-key-file", kit["k"] / "recovery.key", "--owner-pub", kit["owner_pub"], *extra, "--json")
        assert r.returncode == 1 and json.loads(r.stdout)["report"]["failures"][0]["class"] == "owner-untrusted"
    assert not (work / "planted").exists()
    # without an anchor it is refused too, and only the explicit opt-out would take it
    assert run("restore", d, "--dest", work / "planted", "--x25519-key-file", kit["k"] / "recovery.key", anchored=False).returncode == 1


def test_exit_codes_for_usage_errors(work, kit):
    assert run().returncode == 0 and b"ohcap create" in run().stdout and run("help").returncode == 0
    for argv in (["bogus"], ["verify"], ["verify", "a", "b"], ["restore", "x"], ["restore", "x", "--dest", "y"], ["create"], ["create", "--src", "s"],
                 ["verify", "x", "--nonsense"], ["verify", "x", "--json=1"], ["restore", "x", "--dest"], ["restore", "x", "--dest", "a", "--dest", "b"],
                 ["verify", "x", "--passphrase-file", "p"], ["verify", "x", "-z"], ["verify", "x", "--"], ["create", "--on-secret", "maybe"]):
        p = run(*argv)
        assert p.returncode == 2 and b"usage error" in p.stderr, (argv, out(p))
    assert run("verify", work / "does-not-exist").returncode == 1


def test_usage_errors_never_echo_what_they_were_given(work, kit):
    p = run("restore", kit["out"], "--dest", work / "d", "--key-file", kit["k"] / "raw.key", MARK_PW)
    assert p.returncode == 2 and MARK_PW not in out(p)
    p = run("verify", "dir", "--" + MARK_PW)  # a pasted secret typed where an option name belongs (it contains a secret word)
    assert p.returncode == 3 and MARK_PW not in out(p)
    p = run("verify", "dir", "--zq-marker-9f3c")  # an unknown option name: usage error, and the name is not repeated either
    assert p.returncode == 2 and len(out(p)) < 400
    p = run("zq-marker-command-77")
    assert p.returncode == 2 and len(out(p)) < 400


# ----------------------------------------------------------------------------------------------- law L2: argv


SECRET_OPTIONS = ["passphrase", "password", "passwd", "pass", "pwd", "key", "secret", "token", "seed", "mnemonic", "private-key", "owner-key", "ref-key",
                  "x25519-key", "api-key", "apikey", "recovery-key", "access-token", "client-secret", "PASSPHRASE", "private_key", "seed-phrase"]


@pytest.mark.parametrize("opt", SECRET_OPTIONS)
@pytest.mark.parametrize("form", ["equals", "separate"])
def test_secrets_on_the_command_line_are_refused_before_anything_runs(work, kit, opt, form):
    argv = ["verify", kit["out"], f"--{opt}={MARK_PW}"] if form == "equals" else ["verify", kit["out"], f"--{opt}", MARK_PW]
    for cmd in ("verify", "restore", "create"):
        argv[0] = cmd
        p = run(*argv)
        assert p.returncode == 3, (opt, form, cmd, out(p))
        assert MARK_PW not in out(p), "the value is never echoed"
        assert b"law L2" in p.stderr and b"mode 0600" in p.stderr
    assert not kit["out"].exists(), "nothing ran"


def test_the_file_options_are_not_confused_with_secret_options():
    for ok in ("passphrase-file", "key-file", "x25519-key-file", "owner-key-file", "ref-key-file", "owner-pub", "kid", "dest", "project", "recipient", "on-secret",
               "some-other-file"):
        assert not cli.is_secret_option(ok), ok
    for bad in ("passphrase", "key", "owner-key", "ref-key", "token", "secret", "seed", "mnemonic", "private-key", "secret-name", "token-count"):
        assert cli.is_secret_option(bad), bad


def test_secret_option_with_a_hostile_name_is_not_echoed(work):
    p = run("verify", "x", "--secret-\x1b[31mRED\x1b[0m=value")
    assert p.returncode == 3 and b"\x1b" not in p.stderr + p.stdout


def test_key_files_must_be_private(work, kit):
    run(*create_args(kit))
    d = next(Path(kit["out"]).iterdir())
    k = kit["k"]
    for name, mode in (("pass.txt", 0o644), ("raw.key", 0o640), ("owner.key", 0o604), ("recovery.key", 0o660), ("ref.key", 0o666)):
        os.chmod(k / name, mode)
    for argv in (["restore", d, "--dest", work / "d1", "--passphrase-file", k / "pass.txt"], ["restore", d, "--dest", work / "d2", "--key-file", k / "raw.key"],
                 ["restore", d, "--dest", work / "d3", "--x25519-key-file", k / "recovery.key"], ["verify", d, "--deep", "--key-file", k / "raw.key"],
                 ["verify", d, "--deep", "--passphrase-file", k / "pass.txt"]):
        r = run(*argv)
        assert r.returncode == 3 and b"readable by group/others" in r.stderr and b"chmod 600" in r.stderr, (argv, out(r))
        assert str(k).encode() not in r.stderr, "the name of a secret file is never echoed (it may be a pasted secret)"
    for dest in ("d1", "d2", "d3"):
        assert not (work / dest).exists()
    q = run(*create_args(kit, "--on-secret", "exclude"))
    assert q.returncode == 3, "create refuses too (owner key / passphrase / ref key files are loose)"
    for name in ("pass.txt", "raw.key", "owner.key", "recovery.key", "ref.key"):
        os.chmod(k / name, 0o600)
    assert run("restore", d, "--dest", work / "d4", "--passphrase-file", k / "pass.txt").returncode == 0


def test_passphrase_from_stdin_and_only_one_stdin_secret(work, kit):
    k = kit["k"]
    p = run("create", "--src", kit["src"], "--out", kit["out"], "--slug", "aria", "--name", "Aria", "--born", "2026-11-28", "--owner-key-file", k / "owner.key",
            "--ref-key-file", k / "ref.key", "--recipient", "passphrase:pw:-", "--json", stdin=MARK_PW + "\n")
    assert p.returncode == 0 and MARK_PW not in out(p), out(p)
    d = json.loads(p.stdout)["dir"]
    ok = run("restore", d, "--dest", work / "d", "--passphrase-file", "-", stdin=MARK_PW + "\r\n")  # one trailing line break (LF or CRLF) is stripped
    assert ok.returncode == 0, out(ok)
    wrong = run("restore", d, "--dest", work / "d2", "--passphrase-file", "-", stdin=MARK_PW + "\n\n")  # but only one
    assert wrong.returncode == 1 and b"wrong-key" in wrong.stderr
    nonl = run("restore", d, "--dest", work / "d3", "--passphrase-file", "-", stdin=MARK_PW)
    assert nonl.returncode == 0
    two = run("create", "--src", kit["src"], "--out", work / "o2", "--slug", "aria", "--name", "Aria", "--born", "2026-11-28", "--owner-key-file", k / "owner.key",
              "--ref-key-file", k / "ref.key", "--recipient", "passphrase:a:-", "--recipient", "passphrase:b:-", stdin="x\n")
    assert two.returncode == 2 and b"only one secret" in two.stderr
    nul = run("restore", d, "--dest", work / "d5", "--passphrase-file", "-", stdin=b"\xff\xfe\xff")
    assert nul.returncode == 2 and b"not UTF-8" in nul.stderr


def test_unreadable_secret_file_is_reported_without_its_name(work, kit):
    p = run("restore", kit["out"], "--dest", work / "d", "--key-file", work / "no-such-file-zq-marker-name")
    assert p.returncode == 2 and b"zq-marker-name" not in p.stderr + p.stdout


def test_bad_key_material_is_reported_without_echoing_it(work, kit):
    k = kit["k"]
    secret_file(k / "short.key", "tooshort-" + MARK_PW)
    secret_file(k / "garbage.pem", "-----BEGIN " + "PRIVATE KEY-----\n" + MARK_PW + "\n-----END " + "PRIVATE KEY-----\n")
    run(*create_args(kit))
    d = next(Path(kit["out"]).iterdir())
    r = run("restore", d, "--dest", work / "d", "--key-file", k / "short.key")
    assert r.returncode == 2 and MARK_PW not in out(r)
    c = run("create", "--src", kit["src"], "--out", work / "o", "--slug", "a", "--name", "A", "--born", "2026-11-28", "--owner-key-file", k / "garbage.pem",
            "--ref-key-file", k / "ref.key", "--recipient", f"raw:x:{k / 'raw.key'}")
    assert c.returncode == 2 and MARK_PW not in out(c)


# ------------------------------------------------------------------------------------------------ secrets in output


def test_secrets_found_exits_3_lists_rule_and_line_never_the_text(work, kit):
    make_tree(kit["src"], {"memory/leak.md": f"line one\nkey = {FAKE_AWS}\n"})
    p = run(*create_args(kit))
    assert p.returncode == 3 and b"memory/leak.md: aws-access-key@2" in p.stderr, out(p)
    assert FAKE_AWS not in out(p) and b"Nothing was written" in p.stderr
    assert not kit["out"].exists() or list(kit["out"].iterdir()) == []
    ex = run(*create_args(kit, "--on-secret", "exclude"), "--json")
    assert ex.returncode == 0
    made = json.loads(ex.stdout)
    assert {"path": "memory/leak.md", "reason": "secret:aws-access-key", "action": "excluded"} in made["blocked"] and FAKE_AWS not in out(ex)
    dest = work / "dest"
    assert run("restore", made["dir"], "--dest", dest, "--hydrate", "full", "--key-file", kit["k"] / "raw.key").returncode == 0
    assert not (dest / "memory" / "leak.md").exists()
    assert FAKE_AWS not in b"".join(p.read_bytes() for p in dest.rglob("*") if p.is_file()).decode("utf-8", "replace")


def test_hostile_names_in_cli_output_are_escaped(work, kit):
    make_tree(kit["src"], {"memory/ok.md": "ok"})
    (kit["src"] / "memory" / "evil\x1b[31mRED\x1b[0m\nname.md").write_text("x")
    p = run(*create_args(kit))
    assert p.returncode == 0 and b"\x1b" not in p.stdout + p.stderr and b"\\x1b" in p.stdout, p.stdout
    d = next(Path(kit["out"]).iterdir())
    bad = work / "bad"
    shutil.copytree(d, bad)
    (bad / ("evil\x1b[2J\x07")).write_text("x")
    v = run("verify", bad)
    assert v.returncode == 1 and b"\x1b" not in v.stdout + v.stderr and b"\x07" not in v.stdout


def test_json_mode_writes_only_json_to_stdout(work, kit):
    p = run(*create_args(kit), "--json")
    json.loads(p.stdout)
    assert p.stderr == b""
    d = json.loads(p.stdout)["dir"]
    for argv in (["verify", d, "--json"], ["verify", work / "nope", "--json"], ["restore", d, "--dest", work / "d", "--key-file", kit["k"] / "ref.key", "--json"]):
        r = run(*argv)
        json.loads(r.stdout)
        assert r.stderr == b""


def test_growth_and_probes_files(work, kit):
    k = kit["k"]
    (work / "growth.json").write_text(json.dumps([{"t": "2026-11-28T04:00:00Z", "type": "skill_added", "ref": "skills/haiku/SKILL.md", "hash": None}]))
    (work / "probes.json").write_text(json.dumps([{"id": "id", "kind": "file-contains", "path": "core/SOUL.md", "needle": "Aria"}]))
    p = run(*create_args(kit, "--growth-file", work / "growth.json", "--probes-file", work / "probes.json", "--chunk-size", "128", "--seq", "1"), "--json")
    assert p.returncode == 0, out(p)
    r = run("restore", json.loads(p.stdout)["dir"], "--dest", work / "d", "--key-file", k / "raw.key", "--json")
    assert json.loads(r.stdout)["report"]["probes"] == [{"id": "id", "ok": True}]
    (work / "badprobes.json").write_text("[{")
    assert run(*create_args(kit, "--probes-file", work / "badprobes.json")).returncode == 2
    assert run(*create_args(kit, "--seq", "x")).returncode == 2
    assert run(*create_args(kit, "--seq", "2")).returncode == 2, "seq 2 needs --previous"
    assert run(*create_args(kit, "--chunk-size", "3")).returncode == 2


def test_allow_and_deny_flags(work, kit):
    p = run(*create_args(kit, "--allow", "core/**", "--deny", "core/agent.yaml"), "--json")
    assert p.returncode == 0
    made = json.loads(p.stdout)
    assert [i["path"] for i in made["included"]] == ["core/SOUL.md"]
    assert {"path": "core/agent.yaml", "reason": "deny:policy", "action": "excluded"} in made["blocked"]
    bad_glob = run(*create_args(kit, "--allow", "bad["), "--json")
    assert bad_glob.returncode == 1 and b"manifest-malformed" in bad_glob.stderr and b"unsupported glob" in bad_glob.stderr  # as the Node CLI says it


def test_recipient_spec_errors(work, kit):
    k = kit["k"]
    base = ["create", "--src", kit["src"], "--out", work / "o", "--slug", "a", "--name", "A", "--born", "2026-11-28", "--owner-key-file", k / "owner.key", "--ref-key-file", k / "ref.key"]
    for bad in ("raw", "raw:kid", "raw::file", "pgp:kid:x", f"x25519:rec:{kit['rec_pub']}x", "x25519:rec:AAAA", "passphrase:pw:" + str(work / "missing")):
        p = run(*base, "--recipient", bad)
        assert p.returncode == 2, (bad, out(p))
    assert run(*base).returncode == 2, "at least one recipient"


# ----------------------------------------------------------------------------------------------------- packaging


def test_pip_installed_package_runs_as_python_dash_I_dash_m_ohcap(work, kit):
    """The literal documented command works once the package is installed (a throwaway venv; offline; no network)."""
    venv = work / "venv"
    mk = subprocess.run([sys.executable, "-m", "venv", "--system-site-packages", "--without-pip", str(venv)], capture_output=True)
    if mk.returncode != 0:
        pytest.skip("python3 -m venv is not available here")
    site = next((venv / "lib").glob("python3*/site-packages"))
    # build from a copy: setuptools writes build/ and *.egg-info into the directory it is given
    pkg_copy = work / "pkg-copy"
    shutil.copytree(PKG, pkg_copy, ignore=shutil.ignore_patterns("build", "*.egg-info", "__pycache__", ".pytest_cache", "tests"))
    pip = subprocess.run([sys.executable, "-m", "pip", "install", "--no-build-isolation", "--no-deps", "--no-index", "--quiet", "--target", str(site), str(pkg_copy)],
                         capture_output=True, cwd=work)
    if pip.returncode != 0:
        pytest.skip("pip could not build the package offline: " + pip.stderr.decode()[-200:])
    py = str(venv / "bin" / "python")
    p = subprocess.run([py, "-I", "-m", "ohcap", "help"], capture_output=True, cwd=work)
    assert p.returncode == 0 and b"ohcap create" in p.stdout
    made = subprocess.run([py, "-I", "-m", "ohcap", *map(str, create_args(kit)), "--json"], capture_output=True, cwd=work)
    assert made.returncode == 0, made.stderr
    d = json.loads(made.stdout)["dir"]
    v = subprocess.run([py, "-I", "-m", "ohcap", "verify", d, "--deep", "--passphrase-file", str(kit["k"] / "pass.txt"), "--owner-pub", kit["owner_pub"], "--json"], capture_output=True, cwd=work)
    assert v.returncode == 0 and json.loads(v.stdout)["ok"]
    # -I really ignores PYTHONPATH and the cwd: an unrelated ohcap.py planted in the cwd is not imported
    (work / "ohcap.py").write_text("raise SystemExit('planted module imported')")
    again = subprocess.run([py, "-I", "-m", "ohcap", "help"], capture_output=True, cwd=work, env={**os.environ, "PYTHONPATH": str(work)})
    assert again.returncode == 0 and b"planted" not in again.stderr


def test_entry_point_script_ignores_the_environment(work, kit):
    (work / "ohcap").mkdir()
    (work / "ohcap" / "__init__.py").write_text("raise SystemExit('planted package imported')")
    p = run("help", cwd=work, env={**os.environ, "PYTHONPATH": str(work)})
    assert p.returncode == 0 and b"planted" not in p.stderr
    assert stat.S_IMODE(BIN.stat().st_mode) & 0o111, "bin/ohcap is executable"
    assert BIN.read_text().startswith("#!/usr/bin/env -S python3 -I")
