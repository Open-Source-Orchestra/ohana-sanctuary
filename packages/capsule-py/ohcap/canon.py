# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Canonical JSON: RFC 8785 (JCS), **restricted** (spec §1).

Integers only (|n| ≤ 2^53, no floats), every object key ASCII and unique, UTF-8, no BOM, no whitespace, keys sorted by
code unit (= code point for ASCII), no lone surrogates. ``parse_strict`` is the matching strict parser; the header and
the manifest are parsed with it and must equal their own canonical form byte for byte (spec §13.1).
"""

from __future__ import annotations

import json
from typing import Any

from .errors import CapsuleError

MAX_SAFE_INT = 2**53
MAX_DEPTH = 64

# JCS string escaping: " and \ and the C0 controls; short forms for \b \t \n \f \r, otherwise lowercase \u00xx.
_ESC: dict[int, str] = {i: "\\u%04x" % i for i in range(0x20)}
_ESC.update({0x22: '\\"', 0x5C: "\\\\", 0x08: "\\b", 0x09: "\\t", 0x0A: "\\n", 0x0C: "\\f", 0x0D: "\\r"})


def _bad(msg: str) -> CapsuleError:
    return CapsuleError("bad-json", msg)


def _enc_string(s: str) -> str:
    try:
        s.encode("utf-8")  # lone surrogates cannot be encoded
    except UnicodeEncodeError:
        raise _bad("lone surrogate in string") from None
    return '"' + s.translate(_ESC) + '"'


def _enc(v: Any, depth: int, out: list[str]) -> None:
    if depth > MAX_DEPTH:
        raise _bad("nesting too deep")
    if v is None:
        out.append("null")
    elif v is True:
        out.append("true")
    elif v is False:
        out.append("false")
    elif isinstance(v, int) and not isinstance(v, bool):
        if abs(v) > MAX_SAFE_INT:
            raise _bad("integer out of range")
        out.append(str(int(v)))
    elif isinstance(v, str):
        out.append(_enc_string(v))
    elif isinstance(v, (list, tuple)):
        out.append("[")
        first = True
        for item in v:
            if not first:
                out.append(",")
            first = False
            _enc(item, depth + 1, out)
        out.append("]")
    elif isinstance(v, dict):
        keys = list(v.keys())
        for k in keys:
            if not isinstance(k, str):
                raise _bad("object key is not a string")
            if not k.isascii():
                raise _bad("object key is not ASCII")
        out.append("{")
        first = True
        for k in sorted(keys):
            if not first:
                out.append(",")
            first = False
            out.append(_enc_string(k))
            out.append(":")
            _enc(v[k], depth + 1, out)
        out.append("}")
    else:  # floats, bytes, sets, datetimes … are refused, never guessed
        raise _bad(f"unsupported value of type {type(v).__name__}")


def canonicalize(value: Any) -> bytes:
    """Canonical JSON bytes of ``value`` (raises ``CapsuleError('bad-json')`` for anything outside the restricted subset)."""
    out: list[str] = []
    _enc(value, 0, out)
    return "".join(out).encode("utf-8")


# ----------------------------------------------------------------------------------------------------------------- parse


def _reject_const(_name: str) -> Any:
    raise _bad("NaN/Infinity are not JSON")


def _reject_float(_text: str) -> Any:
    raise _bad("floats are not allowed")


def _parse_int(text: str) -> int:
    if text == "-0":
        raise _bad("negative zero")
    try:
        n = int(text)
    except ValueError:
        raise _bad("integer too long") from None
    if abs(n) > MAX_SAFE_INT:
        raise _bad("integer out of range")
    return n


def _pairs(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in pairs:
        if k in out:
            raise _bad("duplicate key")
        if not k.isascii():
            raise _bad("object key is not ASCII")
        out[k] = v
    return out


_DECODER = json.JSONDecoder(
    object_pairs_hook=_pairs, parse_float=_reject_float, parse_int=_parse_int, parse_constant=_reject_const, strict=True
)


def _check_tree(root: Any) -> None:
    """Iterative walk: nesting depth ≤ MAX_DEPTH and no lone surrogates in any string."""
    stack: list[tuple[Any, int]] = [(root, 0)]
    while stack:
        v, d = stack.pop()
        if d > MAX_DEPTH:
            raise _bad("nesting too deep")
        if isinstance(v, str):
            try:
                v.encode("utf-8")
            except UnicodeEncodeError:
                raise _bad("lone surrogate in string") from None
        elif isinstance(v, list):
            stack.extend((x, d + 1) for x in v)
        elif isinstance(v, dict):
            stack.extend((x, d + 1) for x in v.values())  # keys are ASCII (checked by the object hook), so only values can hold surrogates


def parse_strict(data: bytes | bytearray | memoryview | str) -> Any:
    """Parse JSON strictly: no BOM, no duplicate keys, no floats / NaN / Infinity / ``-0``, ASCII keys, integers ≤ 2^53,
    no raw control characters in strings, no lone surrogates, no trailing data."""
    if isinstance(data, str):
        text = data
    else:
        raw = bytes(data)
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            raise _bad("not valid UTF-8") from None
    if text.startswith("\U0000feff"):
        raise _bad("byte order mark")
    try:
        value = _DECODER.decode(text)
    except CapsuleError:
        raise
    except (json.JSONDecodeError, RecursionError, ValueError):
        raise _bad("not valid JSON") from None
    _check_tree(value)
    return value


def parse_canonical(data: bytes | bytearray | memoryview) -> Any:
    """``parse_strict`` and require that ``data`` already *is* its canonical form (byte equality)."""
    raw = bytes(data)
    value = parse_strict(raw)
    if canonicalize(value) != raw:
        raise _bad("not canonical JSON")
    return value


def canonicalize_json_text(text: str) -> bytes:
    return canonicalize(parse_strict(text))
