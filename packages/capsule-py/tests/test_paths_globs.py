# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Paths (§13.3) and the glob dialect (§13.4): every rule of the spec as a table, plus adversarial inputs."""

from __future__ import annotations

import time
import unicodedata

import pytest

from ohcap import BUILTIN_DENY, CapsuleError, match_glob
from ohcap.globs import compile_all, compile_glob
from ohcap.pathrules import find_collision, fold, group_of, is_valid_path, unsafe_why, utf8_key

# ----------------------------------------------------------------------------------------------------------- paths

VALID = [
    "a", "core/SOUL.md", "memory/caf\u00e9.md", "a/b/c/d.txt", ".hidden", "dir.with.dots/x", "C/x", "ab:c/d", "xx:/y",
    "emoji/\U0001F33A.md", "\u02bbohana/\u02bbolelo.txt", "sp ace/file name.md", "a" * 255, "/".join(["d"] * 100) + "/f",
    "unicode/\u0e2a\u0e27\u0e31\u0e2a\u0e14\u0e35.txt", "core/restore-report.json",  # only the ROOT name is reserved
]
INVALID = {
    "": "empty-path", "/abs": "absolute-path", "a\\b": "backslash", "a/\x00/b": "control-character", "a\nb": "control-character",
    "a\x7fb": "control-character", "a\x85b": "control-character", "a\u202eb": "control-character", "a\u2066b": "control-character",
    "a\u2069b": "control-character", "C:/x": "drive-letter", "c:x": "drive-letter", "a:b/c": "drive-letter", "a//b": "empty-segment", "a/": "empty-segment",
    "./a": "dot-segment", "a/./b": "dot-segment", "a/..": "dot-segment", "../x": "dot-segment", "..": "dot-segment",
    "a" * 256: "segment-too-long", "x/" * 600 + "y": "path-too-long", "cafe\u0301.md": "not-nfc", "lone\ud800": "ill-formed-unicode",
    "\u00e9" * 128 + "x": "segment-too-long",  # 257 bytes
}


@pytest.mark.parametrize("p", VALID, ids=lambda p: p[:30])
def test_valid_paths(p):
    assert unsafe_why(p) is None and is_valid_path(p)


@pytest.mark.parametrize("p,why", list(INVALID.items()), ids=[repr(k)[:30] for k in INVALID])
def test_invalid_paths(p, why):
    assert unsafe_why(p) == why and not is_valid_path(p)


def test_length_limits_are_in_utf8_bytes_not_characters():
    assert unsafe_why("\u00e9" * 127) is None  # 254 bytes
    assert unsafe_why("\u00e9" * 128) == "segment-too-long"  # 256 bytes
    seg = "\u00e9" * 100  # 200 bytes
    assert unsafe_why("/".join([seg] * 5)) is None  # 1004 bytes
    assert unsafe_why("/".join([seg] * 5) + "/xxxxxxxxxxxxxxxxxxxxxxxxx") == "path-too-long"


def test_reserved_name_is_only_the_root_one():
    assert not is_valid_path("restore-report.json")
    assert is_valid_path("core/restore-report.json") and is_valid_path("restore-report.json.bak")


def test_non_string_paths_are_invalid():
    for bad in (None, 5, b"x", ["a"]):
        assert unsafe_why(bad) == "empty-path"


def test_fold_is_nfc_of_lowercase():
    assert fold("Core/README.md") == "core/readme.md"
    assert fold("cafe\u0301") == fold("caf\u00e9") == "caf\u00e9"
    assert fold("STRASSE") == "strasse" and fold("\u0130") == unicodedata.normalize("NFC", "\u0130".lower())


@pytest.mark.parametrize(
    "paths",
    [
        ["core/Readme.md", "core/readme.md"],  # two files, same fold
        ["a/B/x", "a/b/y"],  # two directories, same fold, different spelling
        ["Dir/x", "dir/sub/y"],
        ["a/b", "A/B/c"],  # a file whose fold equals a directory's fold
        ["x/a", "x/a"],  # duplicates
        ["m/caf\u00e9.md", "m/cafe\u0301.md"],  # NFC vs NFD spelling (the second is not even a valid path — folding is on raw input)
        ["P/q", "p/Q"],
    ],
)
def test_collisions(paths):
    assert find_collision(paths) is not None


@pytest.mark.parametrize(
    "paths", [["a/b", "a/c"], ["a/b", "a-b"], ["core/x", "core/y/z"], ["one", "two"], ["A/x", "A/y"], ["x/ab", "x/a/b"]]
)
def test_no_collision(paths):
    assert find_collision(paths) is None


def test_groups():
    assert group_of("core/SOUL.md") == "core" and group_of("core/a/b.md") == "core"
    assert group_of("core") == "rest"  # `core/**` needs at least one more segment
    assert group_of("project-packs/example.org/facts.md") == "project:example.org"
    assert group_of("project-packs/example.org/deep/x") == "project:example.org"
    assert group_of("project-packs/loose.md") == "rest"  # no project directory
    assert group_of("project-packs") == "rest"
    assert group_of("memory/core/x") == "rest" and group_of("Core/x") == "rest"


def test_utf8_byte_order_not_utf16_order():
    """U+FB00 (BMP, above the surrogate block) sorts BEFORE U+1F33A in UTF-8 but AFTER it in UTF-16 code units."""
    a, b = "x/\ufb00", "x/\U0001F33A"
    assert sorted([b, a], key=utf8_key) == [a, b]
    assert sorted([a, b], key=lambda s: s.encode("utf-16-be")) == [b, a], "(the trap the spec's 'UTF-8 byte order' avoids)"


# ----------------------------------------------------------------------------------------------------------- globs


@pytest.mark.parametrize(
    "pattern,path,expected",
    [
        ("core/**", "core/SOUL.md", True), ("core/**", "core/a/b/c", True), ("core/**", "core", False),
        ("core/**", "corex/a", False), ("core/**", "xcore/a", False),
        ("**", "a", True), ("**", "a/b/c", True),  # a trailing ** matches one or more segments
        ("**/x", "x", True), ("**/x", "a/x", True), ("**/x", "a/b/x", True), ("**/x", "a/b/y", False), ("**/x", "x/y", False),
        ("a/**/b", "a/b", True), ("a/**/b", "a/x/b", True), ("a/**/b", "a/x/y/b", True), ("a/**/b", "a/x/y", False),
        ("a/**/**", "a/x", True), ("a/**/**", "a", False),
        ("*", "file", True), ("*", "a/b", False), ("*.md", "x.md", True), ("*.md", ".md", True), ("*.md", "a/x.md", False),
        ("**/*.md", "a/b/x.md", True), ("**/*.md", "x.md", True),
        ("?", "a", True), ("?", "ab", False), ("?", "", False), ("a?c", "abc", True), ("a?c", "ac", False),
        ("?", "\U0001F33A", True),  # one code point, not one UTF-16 unit
        ("??", "\U0001F33A", False),
        ("*", ".env", True), ("**/.env*", ".env", True), ("**/.env*", "a/.env.local", True),  # dot-files are not special
        ("a*b*c", "aXbYc", True), ("a*b*c", "abc", True), ("a*b*c", "acb", False), ("*a*", "banana", True), ("*a*", "xyz", False),
        ("Core/**", "core/x", False),  # case-sensitive
        ("caf\u00e9/*", "caf\u00e9/x", True), ("caf\u00e9/*", "cafe\u0301/x", False),  # literal, no normalization of the pattern
        ("a.b/*", "a.b/x", True), ("a.b/*", "aXb/x", False),  # '.' is literal, not a regex dot
        ("a+b", "a+b", True), ("a+b", "aab", False), ("a(b)", "a(b)", True), ("x^y$", "x^y$", True),
        ("**/vault/**", "vault/k", True), ("**/vault/**", "a/vault/b/c", True), ("**/vault/**", "vault", False),
        ("*/*", "a/b", True), ("*/*", "a", False), ("*/*", "a/b/c", False),
    ],
)
def test_glob_truth_table(pattern, path, expected):
    assert match_glob(pattern, path) is expected


@pytest.mark.parametrize(
    "pattern",
    ["", "/a", "a/", "a//b", "./a", "a/./b", "../a", "a/..", "a[0]", "a]", "{a,b}", "a{b", "a}", "a\\b", "!a", "a!", "**a", "a**", "a**b",
     "***", "**/a**", "a\x00b", "a\nb", "a\x7fb", "a\u0085b", "x" * 513, "lone\ud800"],
    ids=lambda p: repr(p)[:24],
)
def test_glob_refuses_what_the_dialect_does_not_define(pattern):
    with pytest.raises(CapsuleError) as ei:
        compile_glob(pattern)
    assert ei.value.cls == "bad-glob"


def test_glob_accepts_boundary_cases():
    assert compile_glob("x" * 512)  # exactly 512 characters
    assert compile_glob("a/b/c/d/e/f")
    for ok in ("*", "**", "?", "a?b*", "**/*", "a/**/b/**"):
        assert compile_glob(ok)
    with pytest.raises(CapsuleError):
        compile_glob(None)  # type: ignore[arg-type]
    with pytest.raises(CapsuleError):
        compile_all(["fine", "bad["])


def test_glob_matching_is_linear_not_exponential():
    """A regex-translated '*a*a*a*…b' backtracks catastrophically on 'aaaa…'. The segment matcher must not."""
    pat = "*a" * 30 + "*b"
    start = time.perf_counter()
    assert match_glob(pat, "a" * 4000) is False
    assert match_glob(pat, "a" * 4000 + "b") is True
    assert time.perf_counter() - start < 2.0
    deep = "/".join(["**"] * 20) + "/x"
    assert match_glob(deep, "/".join(["d"] * 400) + "/y") is False
    assert time.perf_counter() - start < 4.0


def test_directory_probe_prunes_by_the_hypothetical_file():
    g = lambda p: compile_glob(p).match_dir_probe  # noqa: E731
    assert g("**/.git/**")(".git") and g("**/.git/**")("a/b/.git") and g("**/node_modules/**")("x/node_modules")
    assert g("**/vault/**")("vault") and not g("**/.git/**")("git") and not g("**/.git/**")(".github")
    assert g("cache/*")("cache")  # '*' matches the probe's one-character segment
    assert not g("**/*.tmp")("x.tmp"), "a *file* pattern does not prune a directory that merely ends in .tmp"


def test_builtin_deny_list_is_the_spec_list():
    assert BUILTIN_DENY == (
        "**/.env*", "**/*.pem", "**/*.key", "**/id_rsa*", "**/.ssh/**", "**/.git/**", "**/node_modules/**", "**/*.sqlite-wal",
        "**/vault/**", "**/credentials*", "**/.netrc", "**/*.keystore",
        "**/.env*/**", "**/credentials*/**", "**/secrets/**", "**/*.key.*", "**/*.pem.*",
    )
    globs = compile_all(BUILTIN_DENY)
    denied = [".env", "a/.env.production", "k.pem", "x/y/server.key", "id_rsa", "id_rsa.pub", ".ssh/config", "u/.ssh/known_hosts",
              ".git/config", "a/.git/HEAD", "node_modules/x/y.js", "db.sqlite-wal", "vault/secret", "credentials.json", "a/credentials",
              ".netrc", "a/b/.netrc", "wallet.keystore",
              # the hardening wave (CAP-2): directory forms and key-file suffix forms
              ".env.d/prod", "a/.env.d/b/prod", "credentials/payments.txt", "a/credentials-old/x", "secrets/x", "a/secrets/deep/x", "ref.key.bak", "a/server.pem.old", "k.key.1"]
    allowed = ["envfile", "core/SOUL.md", "memory/notes.md", "keys.txt", "a/pem", "id_ed25519", "gitignore", "a/.gitignore",
               "vaulted/x", "my-vault/x", "credential.txt", "x.sqlite", "node_modules", "a/netrc", "secret/x", "a/secrets.md", "a/keyboard.txt", "a/monkey.txt", "a/key", "a/pem.txt"]
    for p in denied:
        assert any(g.match(p) for g in globs), p
    for p in allowed:
        assert not any(g.match(p) for g in globs), p


CASE_VARIANTS = ["memory/REF.KEY", "memory/Ref.Key", "memory/ref.key.BAK", "memory/.Env", "memory/.ENV.local", "memory/Credentials.json", "memory/CREDENTIALS", "memory/.SSH/id", "memory/.Git/config",
                 "memory/Node_Modules/x/y.js", "memory/Vault/raw-key.txt", "memory/Credentials/payments.txt", "memory/.Env.d/prod", "memory/SECRETS/x", "memory/Server.PEM", "memory/ID_RSA", "memory/.NETRC",
                 "memory/Wallet.KeyStore", "memory/db.SQLite-WAL", "memory/ref." + chr(0x212A) + "ey"]  # (the Kelvin sign folds to "k")


def test_the_builtin_deny_list_is_case_insensitive_CAP_2():
    """PAʻA CAP-2: `.Env`, `REF.KEY`, `Credentials.json`, a `Credentials/` directory… (what case-insensitive systems produce) are as denied as the lower-case names."""
    from ohcap import is_builtin_denied

    for p in CASE_VARIANTS:
        assert is_builtin_denied(p), p
    for p in ("memory/notes.md", "core/SOUL.md", "memory/secret/x", "memory/envelope.md", "memory/keyboard.md", "memory/monkey.md"):
        assert not is_builtin_denied(p), p
    assert is_builtin_denied("memory/cafe" + chr(0x301) + "/credentials/x")  # a decomposed name is NFC'd first, then folded
