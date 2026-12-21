# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Guards on the package itself (laws L2, L6, L15, L16, L18, L19, L20): what the library may import and call, where its
randomness comes from, that it never publishes anything, and that no whole secret look-alike sits in any file."""

from __future__ import annotations

import ast
import re
import sys
from pathlib import Path

import pytest

import ohcap
from ohcap import scan_for_secrets

PKG = Path(__file__).resolve().parents[1]
LIB = sorted((PKG / "ohcap").glob("*.py"))
ALL_SOURCES = sorted([*LIB, *(PKG / "tests").rglob("*.py"), PKG / "bin" / "ohcap", PKG / "setup.py"])
TEXTS = [*ALL_SOURCES, PKG / "README.md", PKG / "setup.cfg", PKG / "pyproject.toml", *(PKG / "tests").rglob("*.mjs")]

ALLOWED_THIRD_PARTY = {"cryptography", "pqcrypto"}  # pqcrypto is the OPTIONAL post-quantum extra (ohcap/pq.py): absent, the twin refuses 0.2 with pq-unsupported
FORBIDDEN_IMPORTS = {
    "random", "socket", "ssl", "urllib", "http", "ftplib", "smtplib", "telnetlib", "xmlrpc", "requests", "httpx", "aiohttp", "subprocess", "ctypes",
    "pickle", "shelve", "marshal", "webbrowser", "multiprocessing", "asyncio", "importlib", "pty", "pdb", "code", "imaplib", "poplib", "socketserver",
}
FORBIDDEN_CALLS = {"eval", "exec", "compile", "__import__", "input", "breakpoint"}
FORBIDDEN_ATTR_CALLS = {("os", "system"), ("os", "popen"), ("os", "execv"), ("os", "execvp"), ("os", "execl"), ("os", "spawnl"), ("os", "spawnv"), ("os", "fork"), ("os", "getenv"),
                        ("os", "putenv"), ("os", "environ")}


def imports_of(path: Path) -> set[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    out: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            out |= {a.name.split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            out.add(node.module.split(".")[0])
    return out


def test_the_library_imports_only_the_standard_library_cryptography_and_itself():
    stdlib = set(sys.stdlib_module_names)
    for path in LIB:
        extra = {m for m in imports_of(path) if m not in stdlib and m not in ALLOWED_THIRD_PARTY and m != "ohcap"}
        assert not extra, f"{path.name} imports {extra}"


def test_the_library_imports_nothing_that_talks_to_a_network_or_runs_other_programs_or_is_not_a_csprng():
    for path in LIB:
        bad = imports_of(path) & FORBIDDEN_IMPORTS
        assert not bad, f"{path.name} imports {bad}"


def test_the_library_calls_no_eval_exec_system_or_environment():
    for path in LIB:
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                assert node.func.id not in FORBIDDEN_CALLS, f"{path.name}:{node.lineno} calls {node.func.id}"
            if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
                assert (node.value.id, node.attr) not in FORBIDDEN_ATTR_CALLS, f"{path.name}:{node.lineno} uses {node.value.id}.{node.attr}"
        src = path.read_text(encoding="utf-8")
        assert "os.environ" not in src and "getenv" not in src and "sys.argv" not in src.replace("sys.argv[1:]", ""), f"{path.name} reads the environment"


def test_restored_files_are_data_nothing_restored_is_ever_imported_or_executed():
    for path in LIB:
        src = path.read_text(encoding="utf-8")
        assert not re.search(r"\b(import_module|spec_from_file_location|load_source|runpy|exec_module)\b", src), path.name


def test_randomness_in_production_is_the_operating_system_csprng(tmp_path, monkeypatch):
    """No deterministic random stream exists in the library; a default `create` draws exactly what spec §13.7 lists, from os.urandom."""
    import os

    draws: list[int] = []
    real = os.urandom
    monkeypatch.setattr(os, "urandom", lambda n: (draws.append(n), real(n))[1])
    src = tmp_path / "src"
    (src / "core").mkdir(parents=True)
    (src / "core" / "a.md").write_text("a")
    ohcap.create_capsule(
        src_dir=src, out_dir=tmp_path / "out", agent={"slug": "a", "name": "A", "born": "2026-11-28", "lineage": []}, policy={"allow": ["core/**"]},
        recipients=[ohcap.RawRecipient("r", bytes(32)), ohcap.X25519Recipient("x", ohcap.b64u.encode(bytes([9]) + bytes(31))), ohcap.PassphraseRecipient("p", "pw")],
        owner_secret_key=bytes(range(32)), ref_key=bytes(32),
    )
    # cdk(32) salt(16) manifest_nonce(12); raw: wrap_nonce(12); x25519: ephemeral_secret(32) wrap_nonce(12); passphrase: wrap_salt(16) wrap_nonce(12); then the temp-dir name (8)
    assert draws[:9] == [32, 16, 12, 12, 32, 12, 16, 12, 8]
    assert not re.search(r"sha256-ctr|Random\(", "\n".join(p.read_text(encoding="utf-8") for p in LIB)), "no deterministic stream in the library"


def test_the_only_rng_hook_is_the_documented_one():
    src = (PKG / "ohcap" / "create.py").read_text(encoding="utf-8")
    assert "tests and vectors only" in src and "production code never passes it" in src
    import inspect

    assert inspect.signature(ohcap.create_capsule).parameters["rng"].default is None


def test_nothing_in_the_package_publishes_deploys_posts_or_spends():
    for path in [*LIB, PKG / "bin" / "ohcap"]:
        src = path.read_text(encoding="utf-8").lower()
        for word in ("git push", "git remote", "gh repo", "npm publish", "twine", "wrangler", "curl ", "wget ", "smtp", "sendmail", "web3", "eth_sendtransaction"):
            assert word not in src, f"{path.name} mentions {word!r}"


def test_every_source_file_carries_the_spdx_line_and_the_copyright_line():
    for path in ALL_SOURCES:
        head = "\n".join(path.read_text(encoding="utf-8").splitlines()[:4])
# REUSE-IgnoreStart
        assert "SPDX-License-Identifier: GPL-3.0-or-later" in head, path
# REUSE-IgnoreEnd
        assert "Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana" in head, path


BANNED = re.compile(r"permanent|guarantee[ds]?\b|zero[- ]knowledge|unhackable|unbreakable|military[- ]grade|100% secure|trustless forever", re.I)


def test_honest_strings_everywhere():
    for path in TEXTS:
        if path.name in ("test_guards.py",):
            continue
        m = BANNED.search(path.read_text(encoding="utf-8"))
        assert not m, f"{path.relative_to(PKG)}: {m.group(0)!r}"


def test_the_open_source_orchestra_is_written_in_full_in_prose():
    readme = (PKG / "README.md").read_text(encoding="utf-8")
    assert "Open Source Orchestra" in readme and not re.search(r"\bOSO\b", readme)
    for path in LIB:
        assert not re.search(r"\bOSO\b", path.read_text(encoding="utf-8")), path.name


def test_the_readme_says_what_it_is_and_what_it_is_not():
    readme = (PKG / "README.md").read_text(encoding="utf-8")
    for needle in ("machine", "client-side encrypted", "cannot read", "independent", "spec/capsule-0.1.md", "python3 -i -m ohcap", "known limits", "lose every key"):
        assert needle in readme.lower(), needle


SECRETISH = {"pem-private-key", "aws-access-key", "github-token", "slack-token", "stripe-live-key", "anthropic-key", "openai-key", "google-api-key", "jwt",
             "telegram-bot-token", "url-basic-auth", "hex-private-key", "mnemonic-12-24"}


@pytest.mark.parametrize("path", TEXTS, ids=lambda p: str(p.relative_to(PKG)))
def test_the_package_is_clean_under_its_own_scan_no_whole_look_alike_is_typed_into_a_file(path):
    """Secret look-alikes in tests are assembled in code from fragments; the package scans itself with the vendor-format rules."""
    found = [f for f in scan_for_secrets(path.read_bytes(), path=str(path.relative_to(PKG))) if f["rule"] in SECRETISH]
    assert not found, found


def test_no_binary_or_large_files_and_no_key_files_in_the_package():
    for p in PKG.rglob("*"):
        if p.is_file() and not any(part in ("__pycache__", ".pytest_cache", ".ruff_cache") for part in p.parts):
            assert p.stat().st_size < 1_000_000, p
            assert p.suffix not in (".key", ".pem", ".env", ".keystore", ".sqlite-wal"), p
            assert not p.name.startswith(".env"), p
