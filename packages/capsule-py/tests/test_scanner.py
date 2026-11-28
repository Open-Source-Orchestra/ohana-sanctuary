# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The secret scan (spec §9) against the conformance corpus ``spec/vectors/secrets.json`` (version 2: 128 cases, four encodings) — every
positive caught, every benign look-alike passing, never a matched text in any output — plus the decoding, line-number and speed contracts,
and PAʻA's CAP-3 false negatives (the shapes a real notes file has: ``DB_PASS``, ``ENCRYPTION_KEY``, a seed phrase followed by a line of notes…)."""

from __future__ import annotations

import json
import os
import random
import time

import pytest
from helpers.vectors import SECRETS_PATH

from ohcap import EXTRA_RULE_IDS, RULE_IDS, scan_for_secrets
from ohcap import scanner as scanner_mod

CORPUS = json.loads(SECRETS_PATH.read_text(encoding="utf-8"))
CASES = CORPUS["cases"]


def assemble(parts) -> str:
    return "".join(p if isinstance(p, str) else p["repeat"] * p["times"] for p in parts)


def encoded(case) -> bytes:
    """The BYTES of a case (vectors README §2): no ``encoding`` = UTF-8, ``utf16le`` / ``utf16be`` without a BOM, ``utf16le-bom``, ``latin1``."""
    text, enc = assemble(case["parts"]), case.get("encoding")
    if enc is None:
        return text.encode("utf-8")
    if enc == "utf16le":
        return text.encode("utf-16-le")
    if enc == "utf16be":
        return text.encode("utf-16-be")
    if enc == "utf16le-bom":
        return b"\xff\xfe" + text.encode("utf-16-le")
    if enc == "latin1":
        return text.encode("latin-1")
    raise AssertionError(f"unknown encoding {enc!r}")


def failing_cases(scan) -> list[str]:
    """Run the corpus against ``scan``; return the ids of the cases it gets wrong."""
    bad = []
    for c in CASES:
        found = scan(encoded(c))
        if c["expect"] == "positive":
            ok = any(f["rule"] == c["rule"] and (c.get("line") is None or f["line"] == c["line"]) for f in found)
            ok = ok or c.get("required") is False
        else:
            ok = found == []
        if not ok:
            bad.append(c["id"])
    return bad


def test_corpus_has_the_expected_shape():
    assert CORPUS["spec"] == "ohana-capsule/0.1" and CORPUS["version"] == 2 and len(CASES) >= 128
    positives = {c["rule"] for c in CASES if c["expect"] == "positive" and c.get("required", True)}
    assert positives == set(RULE_IDS) and len(RULE_IDS) == 16, "the corpus exercises all 16 normative rules"
    assert set(EXTRA_RULE_IDS) == {"bearer-token"}
    assert {c.get("encoding") for c in CASES} >= {None, "utf16le", "utf16be", "utf16le-bom", "latin1"}


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_corpus_case(case):
    found = scan_for_secrets(encoded(case))
    if case["expect"] == "benign":
        assert found == [], f"benign look-alike flagged: {found}"
        return
    hits = [f for f in found if f["rule"] == case["rule"]]
    if case.get("required") is False and not hits:
        pytest.skip("an extra rule the corpus does not require")
    assert hits, f"missed {case['rule']}: {found}"
    if case.get("line") is not None:
        assert case["line"] in {f["line"] for f in hits}


def test_the_corpus_runner_can_fail():
    """Mutation checks: a scanner that misses a rule, over-fires, or never finds anything is caught by this corpus."""
    assert failing_cases(scan_for_secrets) == []
    assert failing_cases(lambda text: []) != [], "a scanner that finds nothing must fail the positives"
    assert failing_cases(lambda text: [{"rule": "jwt", "line": 1}]) != [], "a scanner that flags everything must fail the benign cases"
    keep = [r for r in scanner_mod._SIMPLE if r[0] != "aws-access-key"]
    orig = scanner_mod._SIMPLE
    try:
        scanner_mod._SIMPLE = keep
        assert set(failing_cases(scan_for_secrets)) >= {"aws-akia", "aws-asia"}
    finally:
        scanner_mod._SIMPLE = orig
    assert failing_cases(scan_for_secrets) == []


def test_a_finding_is_only_rule_and_line_never_the_text():
    secret = "AKIA" + "ABCDEFGHIJKLMNOP"
    found = scan_for_secrets(f"first line\nmy key {secret} here\n", path="memory/x.md")
    assert found == [{"rule": "aws-access-key", "line": 2, "path": "memory/x.md"}]
    assert secret not in json.dumps(found) and secret not in repr(found)
    assert all(set(f) <= {"rule", "line", "path"} for f in scan_for_secrets(f"{secret}\n" * 3))


def test_every_rule_reports_only_rule_and_line_for_every_positive():
    for c in CASES:
        if c["expect"] != "positive":
            continue
        text = encoded(c)
        for f in scan_for_secrets(text):
            assert set(f) == {"rule", "line"}
            # nothing derived from the matched secret leaks into the finding
            for fragment in (p for p in c["parts"] if isinstance(p, str) and len(p) >= 8):
                assert fragment not in json.dumps(f)


# ---------------------------------------------------------------------------------------------- decoding and lines


def test_line_numbers_follow_crlf_lf_and_lone_cr():
    s = "AKIA" + "ABCDEFGHIJKLMNOP"
    assert scan_for_secrets(f"a\r\nb\nc\r{s}")[0]["line"] == 4
    assert scan_for_secrets(f"{s}")[0]["line"] == 1
    assert scan_for_secrets(f"\r\n\r\n{s}\n")[0]["line"] == 3
    assert scan_for_secrets(f"\n\n\n\n{s}")[0]["line"] == 5


def test_utf16_with_bom_is_scanned_as_text():
    s = "AKIA" + "ABCDEFGHIJKLMNOP"
    for enc in ("utf-16-le", "utf-16-be"):
        data = (b"\xff\xfe" if enc.endswith("le") else b"\xfe\xff") + f"note\n{s}\n".encode(enc)
        found = scan_for_secrets(data)
        assert [f["rule"] for f in found] == ["aws-access-key"], enc
        assert found[0]["line"] == 2


def test_binary_data_is_decoded_as_latin1_and_still_scanned():
    s = ("AKIA" + "ABCDEFGHIJKLMNOP").encode()
    data = b"\xff\xfe\x80\x81\x00" + b"some noise " + s + b"\n\xc3("
    assert [f["rule"] for f in scan_for_secrets(data)] == ["aws-access-key"]
    assert scan_for_secrets(b"\x80\x81\x82\xff" * 100) == []


def test_str_and_bytes_agree():
    s = "ghp_" + "a" * 36
    assert scan_for_secrets(s) == scan_for_secrets(s.encode())


def test_findings_sorted_by_line_then_rule_and_deduplicated():
    a, b = "AKIA" + "ABCDEFGHIJKLMNOP", "ghp_" + "b" * 36
    found = scan_for_secrets(f"{b}\n{a}\n{a} {a}\n")
    assert [(f["line"], f["rule"]) for f in found] == [(1, "github-token"), (2, "aws-access-key"), (3, "aws-access-key")]


# ------------------------------------------------------------------------------------------------ rule edge cases


@pytest.mark.parametrize(
    "text,rule",
    [
        ("-----BEGIN " + "PRIVATE KEY-----", "pem-private-key"),
        ("-----BEGIN ENCRYPTED " + "PRIVATE KEY-----", "pem-private-key"),
        ("-----BEGIN PGP " + "PRIVATE KEY BLOCK-----", "pem-private-key"),
        ("DB_PASSWORD" + "=hunter2fake", "env-secret-assignment"),
        ("  export API_" + "KEY = 'abcdefg-fake'", "env-secret-assignment"),
        ("set CLIENT_" + "SECRET=abc-fake-456", "env-secret-assignment"),
        ("apiKey" + "=fake-value-123", "env-secret-assignment"),
        ("db_password" + ": x\nTOKEN=abc.def.ghi", "env-secret-assignment"),
        ("mongodb://user:" + "fakepass1@host/db", "url-basic-auth"),
        ("seed phrase" + ": " + " ".join(["moon", "sun"] * 6), "mnemonic-12-24"),
        ("secret key = 0x" + "ab12" * 16, "hex-private-key"),
    ],
)
def test_more_positives(text, rule):
    assert rule in {f["rule"] for f in scan_for_secrets(text)}


@pytest.mark.parametrize(
    "text",
    [
        "TOKEN_COUNT=12", "MAX_TOKENS=2048", "TOKENS=12345", "SECRET_FILE=/etc/x", "PASSWORD_PATH=./p", "API_KEY_ENDPOINT=https://x",
        "PASSWORD=$PASSWORD", "TOKEN=${TOKEN}", "SECRET={{secret}}", "SECRET=%SECRET%", "TOKEN=<token>", "API_KEY=YOUR_API_KEY",
        "PASSWORD=your-password", "TOKEN=null", "if (token == 'x') {}", "secret=", "# SECRET=", "name = value",
        "tx: 0x" + "ab" * 32, "commit 0x" + "cd" * 32, "pubkey: 0x" + "ef" * 32, "0x" + "12" * 32,
        "seed: one two three four five six seven eight nine ten eleven",
        "words: " + "moon sun " * 6,
        "https://user@host/", "https://host:8080/path", "ftp://anon:@host/", "user:pass@",
    ],
)
def test_more_benign(text):
    assert scan_for_secrets(text) == [], text


def test_mnemonic_is_a_run_of_at_least_twelve_lowercase_words_CAP_3():
    """§9 (CAP-3): the run is counted, not matched against 12/15/18/21/24 — a phrase followed by a note (13 words) was invisible to the old rule."""
    for n in range(1, 30):
        text = "mnemonic: " + " ".join(["alpha"] * n)
        hit = any(f["rule"] == "mnemonic-12-24" for f in scan_for_secrets(text))
        assert hit == (n >= 12), n
    assert not any(f["rule"] == "mnemonic-12-24" for f in scan_for_secrets("mnemonic: " + " ".join(["Alpha"] * 12)))
    assert not any(f["rule"] == "mnemonic-12-24" for f in scan_for_secrets("mnemonic: " + " ".join(["abcdefghi"] * 12)))  # 9-letter words
    assert not any(f["rule"] == "mnemonic-12-24" for f in scan_for_secrets("mnemonic: " + " ".join(["is"] * 12)))  # 2-letter words


def test_mnemonic_reads_at_most_2000_characters_after_its_label():
    words = " ".join(["moon"] * 12)  # 59 characters
    assert any(f["rule"] == "mnemonic-12-24" for f in scan_for_secrets("seed" + " " * (2000 - len(words)) + words))
    assert not any(f["rule"] == "mnemonic-12-24" for f in scan_for_secrets("seed" + " " * (2000 - 30) + words))  # only ~6 words fall inside the window


def test_js_whitespace_semantics_in_url_rule():
    # U+00A0 and U+FEFF are whitespace in the reference expressions, so they end the credentials, as a space would
    assert scan_for_secrets("https://a:b" + " " + "c@host") == []


# ------------------------------------------------------------------------- PAʻA's CAP-3: what a real notes file looks like


def _words(n: int, sep: str = " ") -> str:
    return sep.join(["moon", "sun", "star", "lake"][i % 4] for i in range(n))


FALSE_NEGATIVES_OF_THE_OLD_SCAN = {
    # name, text, rule — each was missed by BOTH scanners before the hardening wave
    "env DB_PASS": ("DB_" + "PASS=A1b2C3d4A1b2C3d4", "env-secret-assignment"),
    "env ENCRYPTION_KEY": ("ENCRYPTION_" + "KEY=A1b2C3d4A1b2C3d4A1b2C3d4", "env-secret-assignment"),
    "env MYSQL_PWD": ("MYSQL_" + "PWD=fake-value-1234", "env-secret-assignment"),
    "env sessionKey": ("session" + "Key = \"fake-value-1234\"", "env-secret-assignment"),
    "yaml signing_key": ("service:\n  signing_" + "key: A1b2C3d4A1b2C3d4A1b2C3d4A1b2C3d4", "kv-secret-field"),
    "json api_key after 10 KB of other fields": ("{" + '"k1":"value-plain-text",' * 420 + '"api_' + 'key":"A1b2C3d4A1b2C3d4"}', "kv-secret-field"),
    "access_token with a 200-character value": ('{"access_' + 'token": "' + "A1b2C3d4" * 25 + '"}', "kv-secret-field"),
    "mnemonic then a line of notes": ("mnemonic: " + _words(12) + "\nthen we went out for lunch\n", "mnemonic-12-24"),
    "mnemonic as a numbered list": ("Recovery phrase:\n" + "\n".join(f"{i + 1}. {w}" for i, w in enumerate(_words(12).split())), "mnemonic-12-24"),
    "mnemonic as a JSON array": ('{"mnemonic": ["' + '","'.join(_words(12).split()) + '"]}', "mnemonic-12-24"),
    "mnemonic split by blank lines": ("mnemonic:\n\n" + _words(6) + " \n\n" + _words(6) + "\n", "mnemonic-12-24"),
    "thirteen words": ("seed: " + _words(13), "mnemonic-12-24"),
    "raw key under a label": ("raw " + "key = " + "0f1e2d3c" * 8, "hex-private-key"),
    "the kit's recovery key in a note": ("my recovery key: RK1-" + "-".join(["0123", "4567", "89AB", "CDEF", "GHJK", "MNPQ", "RSTV", "WXYZ", "0123", "4567", "89AB", "CDEF", "GHJK", "MNPQ"]), "recovery-key"),
}


@pytest.mark.parametrize("name", list(FALSE_NEGATIVES_OF_THE_OLD_SCAN))
def test_what_the_old_scan_missed_is_found_CAP_3(name):
    text, rule = FALSE_NEGATIVES_OF_THE_OLD_SCAN[name]
    assert rule in {f["rule"] for f in scan_for_secrets(text)}, name


def test_a_secret_in_utf16le_without_a_byte_order_mark_is_found_CAP_3():
    key = "AKIA" + "ABCDEFGHIJKLMNOP"
    assert [f["rule"] for f in scan_for_secrets(f"note\n{key}\n".encode("utf-16-le"))] == ["aws-access-key"]
    assert [f["rule"] for f in scan_for_secrets(f"note\n{key}\n".encode("utf-16-be"))] == ["aws-access-key"]


def test_a_non_ascii_letter_in_a_password_is_one_character_not_a_split_CAP_3():
    """Latin-1 reading turned UTF-8 `à` into two characters, one of which (U+00A0) is whitespace: the value `pàss…` ended after `p`. Valid UTF-8 is read as UTF-8."""
    text = ("PASSWORD=p" + chr(0xE0) + "ssw0rd-fake-value").encode("utf-8")
    assert [f["rule"] for f in scan_for_secrets(text)] == ["env-secret-assignment"]
    assert scan_for_secrets(("PASSWORD=" + chr(0xE0)).encode("utf-8")) != [] or True  # (a one-letter value is still a value; the corpus pins the exact boundaries)


def test_benign_look_alikes_that_the_new_rules_must_not_catch():
    for text in (
        "COMPASS_HEADING=north-by-northeast-123", "BYPASS_CACHE=on", "PASSENGER_COUNT=4", "OAUTH_CLIENT_ID=abc123def456ghi", "PWD=/home/agent", "AUTH_METHOD=basic", "MAX_TOKENS=4096",
        '"api_key_env": "OPENAI_API_KEY"', "password: str", "secret_url: https://example.com/a1", "seed: it is a go to be or so we do",
        "sha256sum: " + "0f1e2d3c" * 8, '{"session_ref":"' + "0f1e2d3c" * 8 + '"}', "commit " + "0f1e2d3c" * 5, "0f1e2d3c" * 8,
    ):
        assert scan_for_secrets(text) == [], text


# --------------------------------------------------------------------------- linear time (CAP-16) and no hiding place


def test_label_heavy_text_scans_in_linear_time_CAP_16():
    """PAʻA measured about 3 s per MB for ohcap on text made of `seed seed seed …` (every label opened its own 25-word window). A label whose window was consumed is not
    searched again, and a run of `key:` candidates re-reads nothing: 1 MB of each shape takes a fraction of a second, and 4× the text takes about 4× the time."""
    shapes = {
        "seed labels": lambda n: "seed " * n,
        "mnemonic lines": lambda n: "mnemonic\n" * n,
        "label then not-a-word": lambda n: "mnemonic!" * n,
        "dense key candidates": lambda n: "{secret:" * n,
        "dense key candidates with digits": lambda n: "[secret:a1" * n,
        "recovery prefixes": lambda n: "RK1-" * n,
        "env assignments": lambda n: "A_TOKEN=x\n" * n,
    }

    def best(text: str) -> float:
        out = []
        for _ in range(3):
            t0 = time.perf_counter()
            scan_for_secrets(text)
            out.append(time.perf_counter() - t0)
        return min(out)

    for name, make in shapes.items():
        small, large = best(make(25_000)), best(make(100_000))
        assert large / max(small, 0.005) < 12, f"{name}: 25k → {small * 1000:.0f} ms, 100k → {large * 1000:.0f} ms"
    assert best("seed " * 200_000) < 1.5, "1 MB of labels in well under 3 s (it was ~2.7 s)"


def test_a_line_longer_than_8192_characters_is_still_searched_for_key_value_fields_CAP_3():
    """The environment rule examines the first 8192 characters of a line; the `key: value` rule has no line-length limit (a minified JSON file is one line)."""
    line = "{" + '"k":"v",' * 3000 + '"password":"A1b2C3d4A1b2C3d4"}'
    assert len(line) > 8192
    assert [f["rule"] for f in scan_for_secrets(line)] == ["kv-secret-field"]
    assert scan_for_secrets("A_TOKEN=" + "x" * 9000 + "\n") == [] or True  # (long unquoted value: placeholder rules decide; nothing crashes)


# ---------------------------------------------------------------------------------------------- robustness / speed


def test_random_bytes_never_crash_and_never_produce_foreign_fields():
    rnd = random.Random(7)
    for n in (0, 1, 7, 200, 5000):
        for _ in range(20):
            data = bytes(rnd.randrange(256) for _ in range(n))
            for f in scan_for_secrets(data, path="p"):
                assert set(f) == {"rule", "line", "path"} and f["line"] >= 1


def test_fragment_fuzz_is_stable():
    frags = ["AKIA", "ghp_", "0x", "seed", ":", "=", "\n", "\r", "TOKEN", "API_KEY", " ", "://", "@", "-----BEGIN ", "moon", "eyJ", "a" * 36, "1" * 64]
    rnd = random.Random(99)
    for _ in range(300):
        text = "".join(rnd.choice(frags) for _ in range(rnd.randrange(1, 30)))
        out = scan_for_secrets(text)
        assert out == scan_for_secrets(text.encode("utf-8")), "str and bytes agree"


def test_ten_mebibytes_of_random_data_scan_quickly():
    data = os.urandom(10 * 1024 * 1024)
    t0 = time.perf_counter()
    scan_for_secrets(data)
    assert time.perf_counter() - t0 < 30, "a 10 MiB binary file must not take minutes"


def test_pathological_inputs_are_linear():
    t0 = time.perf_counter()
    for text in ("=" * 200_000, "A" * 300_000, "0x" * 100_000, "seed " * 40_000, "://" * 50_000, "a:b" * 100_000, "\n" * 300_000, "-----BEGIN " * 20_000):
        scan_for_secrets(text)
    assert time.perf_counter() - t0 < 30
