# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Canonical JSON (restricted RFC 8785) and its strict parser (spec §1, §13.1) — and strict base64url."""

from __future__ import annotations

import json
import random

import pytest

from ohcap import CapsuleError, b64u, canonicalize, parse_canonical, parse_strict
from ohcap.canon import MAX_DEPTH, MAX_SAFE_INT


def cls(fn, *a, **k):
    with pytest.raises(CapsuleError) as ei:
        fn(*a, **k)
    return ei.value.cls


# ---------------------------------------------------------------------------------------------------- canonicalize


def test_keys_sorted_no_whitespace_utf8():
    assert canonicalize({"b": 1, "a": [True, False, None], "c": {"z": "x", "y": 0}}) == b'{"a":[true,false,null],"b":1,"c":{"y":0,"z":"x"}}'


@pytest.mark.parametrize(
    "value,expected",
    [
        ("quote\"back\\slash", b'"quote\\"back\\\\slash"'),
        ("\b\t\n\f\r", b'"\\b\\t\\n\\f\\r"'),
        ("\x00\x01\x1f", b'"\\u0000\\u0001\\u001f"'),  # lowercase hex, never short forms for the rest
        ("\x7f", b'"\x7f"'),  # DEL is not escaped by JCS
        ("/slash/", b'"/slash/"'),  # forward slash is not escaped
        ("\u2028\u2029", '"\u2028\u2029"'.encode()),  # not escaped either
        ("caf\u00e9 \U0001F33A", '"caf\u00e9 \U0001F33A"'.encode()),  # raw UTF-8, astral characters included
    ],
)
def test_string_escaping_is_jcs(value, expected):
    assert canonicalize(value) == expected


def test_integers_and_booleans():
    assert canonicalize([0, -1, 7, MAX_SAFE_INT, -MAX_SAFE_INT]) == b"[0,-1,7,9007199254740992,-9007199254740992]"
    assert canonicalize([True, 1]) == b"[true,1]"  # bool is not int


@pytest.mark.parametrize(
    "bad",
    [1.0, 0.5, float("nan"), float("inf"), MAX_SAFE_INT + 1, -MAX_SAFE_INT - 1, b"bytes", {1, 2}, {"caf\u00e9": 1},
     {1: "x"}, "lone\ud800surrogate", object(), complex(1, 2)],
    ids=lambda v: type(v).__name__ + ("-nonascii" if isinstance(v, dict) and any(isinstance(k, str) for k in v) else ""),
)
def test_canonicalize_refuses_what_is_outside_the_subset(bad):
    assert cls(canonicalize, bad) == "bad-json"


def test_nesting_limit():
    ok = cur = []
    for _ in range(MAX_DEPTH):
        nxt: list = []
        cur.append(nxt)
        cur = nxt
    assert canonicalize(ok).startswith(b"[[")
    deeper = [ok]
    assert cls(canonicalize, deeper) == "bad-json"


def test_matches_json_dumps_on_random_documents():
    """Property: for documents in the restricted subset, canonical bytes = sorted-keys, compact, ensure_ascii=False dumps."""
    rnd = random.Random(20261128)
    alphabet = ["a", "B", "\n", '"', "\\", "\u00e9", "\U0001F33A", " ", "/", "\x01", "\x7f", "\u2028", "0", "-"]

    def val(d=0):
        t = rnd.randrange(7 if d < 4 else 4)
        if t == 0:
            return None
        if t == 1:
            return rnd.choice([True, False])
        if t == 2:
            return rnd.randint(-(2**53), 2**53)
        if t == 3:
            return "".join(rnd.choice(alphabet) for _ in range(rnd.randrange(8)))
        if t in (4, 5):
            return [val(d + 1) for _ in range(rnd.randrange(4))]
        return {"".join(rnd.choice("abcXYZ_-.0") for _ in range(rnd.randrange(1, 5))): val(d + 1) for _ in range(rnd.randrange(4))}

    for _ in range(400):
        v = val()
        want = json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        assert canonicalize(v) == want
        assert parse_strict(want) == v
        assert parse_canonical(want) == v


# -------------------------------------------------------------------------------------------------------- parsing


@pytest.mark.parametrize(
    "text",
    [
        b'{"a":1,"a":2}',  # duplicate key
        b'{"a":1.5}', b'{"a":1e2}', b'{"a":1E2}', b'{"a":1.0}', b"[-0]", b"[NaN]", b"[Infinity]", b"[-Infinity]",
        b"[9007199254740993]", b"[-9007199254740993]", b"[" + b"9" * 5000 + b"]",
        b'{"caf\xc3\xa9":1}',  # non-ASCII key
        b'{"\\u00e9":1}',  # ... also when written as an escape
        b"\xef\xbb\xbf{}",  # BOM
        b"{} x", b"{}{}", b"", b"   ", b"[1,]", b"{'a':1}", b'{"a":1,}', b"[01]", b'["\t"]',  # raw tab inside a string
        b'["\x01"]', b'"\\ud800"', b'"\\udc00"', b'["\\ud800x"]', b"\xff\xfe[]", b"[1" + b"[" * 3000 + b"]",
        b"[" * 100 + b"]" * 100,  # nesting beyond MAX_DEPTH
    ],
)
def test_parse_strict_refuses(text):
    assert cls(parse_strict, text) == "bad-json"


def test_parse_strict_accepts_valid_json_with_whitespace_and_proto_key():
    assert parse_strict(b' {\n "a" : [1, true, null, "x"] } ') == {"a": [1, True, None, "x"]}
    assert parse_strict('{"__proto__":{"x":1}}') == {"__proto__": {"x": 1}}  # an ordinary key
    assert parse_strict(b'"\\ud83c\\udf3a"') == "\U0001F33A"  # a proper surrogate pair is fine
    assert parse_strict("\U0001F33A".join(['"', '"'])) == "\U0001F33A"


@pytest.mark.parametrize(
    "text",
    [
        b'{"a" : 1}',  # whitespace
        b'{"b":1,"a":2}',  # not sorted
        b'{"a":"\\u0041"}',  # non-minimal escape
        b'{"a":"\\u000A"}',  # escape where \n is required (and uppercase)
        b'{"a":"\\u001F"}',  # uppercase hex
        b'{"a":"\\/"}',  # escaped slash
        b'{"a":1}\n',  # trailing newline
    ],
)
def test_parse_canonical_requires_byte_equality(text):
    assert parse_strict(text)  # parses...
    assert cls(parse_canonical, text) == "bad-json"  # ...but is not canonical


def test_parse_canonical_roundtrip():
    doc = b'{"a":[1,2,{"b":"\\n"}],"c":"\xc3\xa9"}'
    assert canonicalize(parse_canonical(doc)) == doc


# ----------------------------------------------------------------------------------------------------- base64url


def test_b64u_roundtrip_and_known():
    assert b64u.encode(b"") == ""
    assert b64u.encode(b"\xfb\xff") == "-_8"
    for n in range(0, 40):
        data = bytes(range(n))
        assert b64u.decode(b64u.encode(data)) == data
    assert b64u.decode_fixed("AAAAAAAAAAAAAAAAAAAAAA", 16) == bytes(16)


@pytest.mark.parametrize(
    "bad",
    ["AA==", "AA=", "A", "AAAAA", "AB", "+/8", "ab cd", "ab\n", "\u00e9", "AAAAAAAAAAAAAAAAAAAAAB", "-_9", " ", "AAA\x00"],
    ids=repr,
)
def test_b64u_is_strict(bad):
    assert cls(b64u.decode, bad) == "bad-encoding"


def test_b64u_rejects_non_canonical_trailing_bits_but_accepts_canonical():
    assert b64u.decode("AA") == b"\x00"
    assert cls(b64u.decode, "AB") == "bad-encoding"  # 'B' carries non-zero trailing bits
    assert not b64u.is_canonical("AB") and b64u.is_canonical("AA", 1) and not b64u.is_canonical("AA", 2)
    assert not b64u.is_canonical(None) and not b64u.is_canonical(5)
    assert cls(b64u.decode_fixed, "AAAA", 4) == "bad-encoding"
