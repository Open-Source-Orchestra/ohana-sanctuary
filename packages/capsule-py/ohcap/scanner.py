# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The secret scan (spec §9, corpus ``spec/vectors/secrets.json`` v2): default-deny, fail-closed.

``scan_for_secrets`` returns ``[{rule, line[, path]}]`` — **never the matched text**. A finding is a rule id and a 1-based
line number, nothing else (lines end at CRLF, LF or a lone CR). It is a heuristic net: it names what it can recognise and
proves nothing about the rest — the allow list is the primary defence.

**Decoding — every reading counts** (spec §9, vectors README §2): after ONE leading byte-order mark (``EF BB BF``, ``FF FE``, ``FE FF``) is
dropped, the bytes are read as UTF-8 (Latin-1 when they are not valid UTF-8), also as Latin-1 when the UTF-8 text is not ASCII, and — when
they hold a NUL byte — as UTF-16LE and as UTF-16BE; the scan reports what ANY reading shows (the same rule on the same line once; lines
are counted in the reading that shows the finding). A file's head is the attacker's to write: a BOM, a NUL pattern or a few bytes in front
of ASCII text must never decide how the rest is read. A text given as a ``str`` is its own and only reading (a leading U+FEFF is dropped).
Each rule stops after 1000 findings in one reading (the spec allows it, the reference does it: memory and time stay bounded).

Implemented independently from ``spec/vectors/README.md`` §2 (ECMAScript syntax there; the JavaScript ``\\s`` set is spelled
out here so ``\\x1c–\\x1f`` / U+0085 / U+FEFF behave as in the reference). Every rule is linear in the size of the text: no
per-line tables, no nested scans — a label window is skipped once consumed.
"""

from __future__ import annotations

import bisect
import re
from itertools import islice
from typing import Any

# JavaScript whitespace (\s): [\t\n\v\f\r, U+00A0, U+1680, U+2000-U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF]
_WS_CHARS = frozenset("\t\n\v\f\r \U000000a0\U00001680\U00002028\U00002029\U0000202f\U0000205f\U00003000\U0000feff") | frozenset(
    chr(c) for c in range(0x2000, 0x200B)
)  # the set, for membership tests
_WS = r"\t\n\v\f\r \U000000a0\U00001680\U00002000-\U0000200a\U00002028\U00002029\U0000202f\U0000205f\U00003000\U0000feff"  # regex class body

RULE_IDS = (
    "pem-private-key", "aws-access-key", "github-token", "slack-token", "stripe-live-key", "anthropic-key", "openai-key",
    "google-api-key", "jwt", "telegram-bot-token", "url-basic-auth", "env-secret-assignment", "hex-private-key",
    "mnemonic-12-24", "kv-secret-field", "recovery-key",
)
EXTRA_RULE_IDS = ("bearer-token",)
_ORDER = {r: i for i, r in enumerate(RULE_IDS + EXTRA_RULE_IDS)}

_A = re.ASCII
_MAX_FINDINGS = 1000  # per rule, per reading (spec: "an implementation may stop a rule after 1000 findings in one reading")

_SIMPLE: list[tuple[str, re.Pattern[str], tuple[str, ...]]] = [
    # (rule, pattern, literal prefilters: at least one must occur in the text for the rule to be able to fire)
    ("pem-private-key", re.compile(r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----", _A), ("-----BEGIN",)),
    (
        "aws-access-key",
        re.compile(r"(?<![A-Za-z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|ABIA|ACCA)[0-9A-Z]{16}(?![A-Za-z0-9])", _A),
        ("AKIA", "ASIA", "AGPA", "AIDA", "AROA", "AIPA", "ANPA", "ANVA", "ABIA", "ACCA"),
    ),
    (
        "github-token",
        re.compile(r"(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})(?![A-Za-z0-9_])", _A),
        ("ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_"),
    ),
    (
        "slack-token",
        re.compile(r"(?<![A-Za-z0-9])(?:xox[abprs]-[A-Za-z0-9-]{10,}|xapp-[0-9]-[A-Za-z0-9]+-[0-9]+-[A-Za-z0-9]+)", _A),
        ("xox", "xapp-"),
    ),
    ("stripe-live-key", re.compile(r"(?<![A-Za-z0-9_])[sr]k_live_[0-9A-Za-z]{16,}", _A), ("k_live_",)),
    ("anthropic-key", re.compile(r"(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{20,}", _A), ("sk-ant-",)),
    (
        "openai-key",
        re.compile(
            r"(?<![A-Za-z0-9_-])(?:sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}"
            r"|sk-[A-Za-z0-9]{20,}T3BlbkFJ[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{48}(?![A-Za-z0-9]))",
            _A,
        ),
        ("sk-",),
    ),
    ("google-api-key", re.compile(r"(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])", _A), ("AIza",)),
    (
        "jwt",
        re.compile(r"(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}", _A),
        ("eyJ",),
    ),
    (
        "telegram-bot-token",
        re.compile(r"(?<![A-Za-z0-9])[0-9]{8,10}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])", _A),
        (":",),
    ),
]

# the kit's own recovery key text `RK1-XXXX-…` (14 groups of 4; dashes, blanks or line breaks between; case ignored) — read on the RAW text, because the
# separator run counts characters (a CRLF is two of them)
_RECOVERY = re.compile(rf"(?<![A-Za-z0-9])RK1[-{_WS}]{{1,3}}(?:[0-9A-Za-z]{{4}}[-{_WS}]{{1,3}}){{13}}[0-9A-Za-z]{{4}}(?![A-Za-z0-9])", re.I | _A)

_URL = re.compile(
    rf"(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]{{1,15}}://[^{_WS}/:@]{{0,128}}:([^{_WS}/@]{{1,256}})@[^{_WS}/]{{1,256}}", _A
)
_URL_WORDS = frozenset(
    ("password", "passwd", "pass", "pwd", "secret", "changeme", "change-me", "example", "your-password")
)
_URL_SHAPES = (
    re.compile(r"\*{3,}"), re.compile(r"[xX]{3,}"), re.compile(r"\.{3,}"), re.compile(r"<.*>", re.S),
    re.compile(r"\$\{.*\}", re.S), re.compile(r"\{.*\}", re.S), re.compile(r"%[sd]"), re.compile(r"\[.*\]", re.S),
)

# ------------------------------------------------------------------------------------------------ env-secret-assignment
_ENV_LINE_CAP = 8192  # only the first 8192 characters of a line are examined
_ENV_LINE = re.compile(
    r"^[ \t]*(?:export[ \t]+|set[ \t]+)?([A-Za-z_][A-Za-z0-9_.-]{0,127})[ \t]*=(?!=)[ \t]*(.*)$", re.M | _A
)
_STRONG = r"SECRET|PASSWORD|PASSWD|PASSPHRASE|PRIVATE|API_?KEY|(?:ENCRYPTION|SIGNING|SESSION|MASTER|ACCESS)_?KEY"
_ENV_NAME_A = re.compile(rf"{_STRONG}|TOKEN", re.I | _A)
_ENV_STRONG = re.compile(_STRONG, re.I | _A)
_ENV_NAME_WORDS = frozenset(("PASS", "PWD", "AUTH", "CREDENTIAL", "CREDENTIALS"))
_ENV_BENIGN_LAST = frozenset(
    "LIMIT COUNT BUDGET MAX MIN SIZE TTL LENGTH USAGE TYPE URL URI PATH FILE ENDPOINT NAME TIMEOUT EXPIRES EXPIRY FORMAT "
    "MODE ENABLED DISABLED METHOD PROVIDER SCHEME REALM HEADER REQUIRED".split()
)
_ENV_WORDS = frozenset(
    "true false null none nil undefined yes no on off changeme change-me change_me example redacted placeholder todo tbd".split()
)
_ENV_REFS = ("op:", "vault:", "env:", "secretsmanager:", "ssm:", "kms:", "file:", "ref:")
_ENV_PATH = re.compile(r"(?:/|\./|\.\./|~/|file://|[A-Za-z]:[\\/])", re.I)
_ENV_MASK = re.compile(r"[xX*\U00002022._#-]+")
_ENV_VAR = re.compile(r"\$\{?[A-Za-z_][A-Za-z0-9_]*\}?\Z")  # a variable reference is the WHOLE value: `$DB_PASS` (or `${DB_PASS}`), not `$DB_PASS,x` or `$A.b`
_ENV_DIGITS = re.compile(r"[0-9]{1,10}")
_ENV_UNQUOTED = re.compile(rf"[^{_WS}#]*", _A)
_CAMEL = re.compile(r"(?<=[a-z])(?=[A-Z])")
_WORD_SPLIT = re.compile(r"[_.-]+")


def _name_words(name: str) -> list[str]:
    """``NAME`` split at ``_ - .`` and at lower→upper camelCase boundaries, upper-cased."""
    return [w.upper() for w in _WORD_SPLIT.split(_CAMEL.sub("_", name)) if w]


_NAME_CACHE: dict[str, tuple[bool, bool, bool]] = {}


def _name_class(name: str) -> tuple[bool, bool, bool]:
    """``(qualifies, strong, token_only)`` for an assignment NAME: matches (a) or has a word of (b), and is not benign by its LAST word; ``strong`` = matched through one of the
    non-TOKEN words of (a); ``token_only`` = matched (a) only through TOKEN. Memoised: a notes file repeats a handful of names a million times."""
    hit = _NAME_CACHE.get(name)
    if hit is None:
        strong = _ENV_STRONG.search(name) is not None
        words = _name_words(name)
        matched = strong or _ENV_NAME_A.search(name) is not None or any(w in _ENV_NAME_WORDS for w in words)
        benign_last = bool(words) and words[-1] in _ENV_BENIGN_LAST
        hit = (matched and not benign_last, strong, (not strong) and "TOKEN" in name.upper())
        if len(_NAME_CACHE) < 8192:
            _NAME_CACHE[name] = hit
    return hit


def _env_value(rest: str) -> str:
    """The VALUE of an assignment: the quoted string if it starts with a quote, else the text up to the first whitespace or ``#``, minus trailing ``;`` / ``,``."""
    if rest[:1] in ("'", '"'):
        q = rest[0]
        end = rest.find(q, 1)
        return rest[1:end] if end != -1 else rest[1:].rstrip()
    m = _ENV_UNQUOTED.match(rest)
    v = m.group(0) if m else ""
    while v and v[-1] in ";,":
        v = v[:-1]
    return v


def _env_is_placeholder(value: str, digits_benign: bool) -> bool:
    if value == "":
        return True
    low = value[:16].lower()  # every case-insensitive test below looks at a prefix, or at a whole value of at most 11 characters (the word list)
    if _ENV_VAR.match(value) or value.startswith("$(") or "${" in value or "`" in value:
        return True
    if (value.startswith("<") and value.endswith(">")) or (value.startswith("{{") and value.endswith("}}")):
        return True
    if len(value) >= 2 and value.startswith("%") and value.endswith("%"):
        return True
    if _ENV_MASK.fullmatch(value) or (len(value) <= 11 and low in _ENV_WORDS):
        return True
    if low.startswith(("your-", "your_", "your ")):
        return True
    if _ENV_PATH.match(value) or low.startswith(_ENV_REFS):
        return True
    if _ENV_DIGITS.fullmatch(value) and digits_benign:  # 1–10 digits when the NAME matched only through TOKEN: MAX_TOKENS=4096 is a count (DB_PASS=1 is not "a count")
        return True
    return False


def _env_hits(text: str) -> list[int]:
    out: list[int] = []
    for m in _ENV_LINE.finditer(text):
        start = m.start()
        rest = m.group(2)
        if m.end() - start > _ENV_LINE_CAP:  # only the first 8192 characters of the line count
            if m.start(1) - start >= _ENV_LINE_CAP:
                continue
            rest = rest[: max(0, _ENV_LINE_CAP - (m.start(2) - start))]
        qualifies, _strong, token_only = _name_class(m.group(1))
        if not qualifies:
            continue
        if _env_is_placeholder(_env_value(rest), token_only):
            continue
        out.append(start)
        if len(out) >= _MAX_FINDINGS:
            break
    return out


# --------------------------------------------------------------------------------------------------------- kv-secret-field
# the occurrences K of password|passwd|passphrase|secret|api[_-]?key|private[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|(?:encryption|signing|session|master)[_-]?key,
# written grouped by first letter (the regex engine then skips most positions at once: 18× faster on ordinary text), matched case-blind
_KV_K_BODY = (
    r"p(?:assword|asswd|assphrase|rivate[_-]?key)|s(?:ecret|igning[_-]?key|ession[_-]?key)|a(?:pi[_-]?key|ccess[_-]?token|uth[_-]?token)"
    r"|c(?:lient[_-]?secret)|e(?:ncryption[_-]?key)|m(?:aster[_-]?key)"
)
_KV_K_LOWER = re.compile(_KV_K_BODY, _A)  # on the lower-cased text of an ASCII file (same offsets)
_KV_K = re.compile(_KV_K_BODY, re.I | _A)  # on the text itself (a file with other characters: lower-casing could shift offsets)
_KV_RUN_RIGHT = re.compile(r"[A-Za-z0-9_.-]*", _A)
_KV_VALUE_MAX = 4096
_KV_EXCLUDED = re.compile(r"[ \t\r\n\"',;]")  # a character that ends a VALUE
_KV_ENV_NAME = re.compile(r"[A-Z0-9]+(?:_[A-Z0-9]+)+\Z")
_KV_URL = re.compile(r"[a-z][a-z0-9+.-]*://[^@]*\Z", re.I | _A)
_KV_DELIM = frozenset(" \t\r\n{,[")
_LETTER = re.compile(r"[A-Za-z]")
_DIGIT = re.compile(r"[0-9]")


def _kv_hits(text: str, lower: str) -> list[int]:
    """``key: value`` fields (spec vectors README §2). Linear: the run that ends a VALUE and the next letter / digit are found by pointers that only move forward, so a text of
    ten thousand ``{secret:`` costs what ten thousand ordinary lines cost (a VALUE can be 4096 characters long and is never re-read for each candidate)."""
    out: list[int] = []
    n = len(text)
    last_line_end = -1  # one finding per line: once a line has one, its other candidates are skipped
    ex_pos = dig_pos = let_pos = -1  # the next VALUE-ending character / digit / letter at or after the last q (pointers: only forward)
    finder = _KV_K_LOWER.finditer(lower) if text.isascii() else _KV_K.finditer(text)
    for m in finder:
        s, e = m.start(), m.end()
        if s <= last_line_end:
            continue
        left = _KV_RUN_RIGHT.match(text[max(0, s - 41) : s][::-1]).end()  # the run of name characters just before K (read backwards, anchored)
        right = _KV_RUN_RIGHT.match(text, e, min(n, e + 41)).end() - e
        if left > 40 or right > 40:  # a longer run does not qualify
            continue
        name_start, name_end = s - left, e + right
        p = name_start - 1
        if p >= 0 and text[p] in "\"'":
            p -= 1
        if p >= 0 and text[p] not in _KV_DELIM:  # NAME must follow the start of the text or a delimiter, after an optional quote
            continue
        q = name_end
        if q < n and text[q] in "\"'":
            q += 1
        while q < n and text[q] in " \t":
            q += 1
        if q >= n or text[q] != ":":
            continue
        q += 1
        while q < n and text[q] in " \t":
            q += 1
        if q < n and text[q] in "\"'":
            q += 1
        if ex_pos < q:
            x = _KV_EXCLUDED.search(text, q)
            ex_pos = x.start() if x else n
        end = min(ex_pos, q + _KV_VALUE_MAX)  # VALUE = text[q:end]
        if end - q < 8:
            continue
        if dig_pos < q:
            d = _DIGIT.search(text, q)
            dig_pos = d.start() if d else n
        if let_pos < q:
            l = _LETTER.search(text, q)
            let_pos = l.start() if l else n
        if dig_pos >= end or let_pos >= end:  # an ASCII letter AND an ASCII digit
            continue
        value = text[q:end]
        if _KV_ENV_NAME.match(value) or _KV_URL.match(value) or value[0] in "$<%" or value.startswith("{{"):
            continue
        words = _name_words(text[name_start:name_end])
        if words and words[-1] in _ENV_BENIGN_LAST:
            continue
        if _env_is_placeholder(value, False):
            continue
        out.append(s)
        if len(out) >= _MAX_FINDINGS:
            break
        nl = text.find("\n", s)
        last_line_end = n if nl == -1 else nl
    return out


# ---------------------------------------------------------------------------------------------------------- hex-private-key
_HEX = re.compile(r"(?<![0-9A-Za-z])(?:0x)?[0-9a-fA-F]{64}(?![0-9A-Za-z])", _A)
_HEX_STRIP = frozenset(":=\"'`([{,>") | _WS_CHARS
_HEX_LABEL = re.compile(r"[A-Za-z0-9_ .-]*\Z", _A)
_HEX_BENIGN = frozenset(
    "tx txid txhash hash blockhash block digest commit pub pubkey public publickey address addr ref id prev root".split()
)
_HEX_SHA = re.compile(r"sha[0-9]+\Z|sha\Z")
_HEX_SECRETY = ("priv", "secret", "seed", "mnemonic", "key", "passphrase")
_CAMEL_SPACE = re.compile(r"(?<=[a-z0-9])(?=[A-Z])")


def _hex_is_secret_label(label_text: str) -> bool:
    tokens = [t for t in re.split(r"[^a-z0-9]+", _CAMEL_SPACE.sub(" ", label_text).lower()) if t]
    if any(t in _HEX_BENIGN or _HEX_SHA.match(t) for t in tokens):
        return False
    return any(any(s in t for s in _HEX_SECRETY) for t in tokens)


def _hex_hits(text: str) -> list[int]:
    out: list[int] = []
    for m in _HEX.finditer(text):
        line_start = text.rfind("\n", 0, m.start()) + 1
        before = text[max(line_start, m.start() - 48) : m.start()]
        end = len(before)
        while end > 0 and before[end - 1] in _HEX_STRIP:
            end -= 1
        label = _HEX_LABEL.search(before, 0, end)
        label_text = label.group(0) if label else ""
        if label_text and _hex_is_secret_label(label_text):
            out.append(m.start())
            if len(out) >= _MAX_FINDINGS:
                break
    return out


# --------------------------------------------------------------------------------------------------------------- mnemonic
_MN_LABEL = re.compile(
    r"(?<![A-Za-z0-9])(?:seed(?:[ \t]+phrase)?|mnemonic|recovery[ \t]+phrase)(?![A-Za-z0-9])", re.I | _A
)
_MN_SEPS = re.compile(r"[ \t,;:\"'`\[\](){}<>=.|0-9-]*")
_MN_WORD = re.compile(r"[a-z]{3,8}(?![A-Za-z])")
_MN_LINE = re.compile(r"(?:[ \t,;:\"'`\[\](){}<>=.|0-9-]|[a-z]{3,8}(?![A-Za-z]))*\Z")
_MN_WINDOW = 2000
_MN_MIN = 12


def _mnemonic_hits(text: str) -> list[int]:
    out: list[int] = []
    n = len(text)
    search_from = 0
    while True:
        m = _MN_LABEL.search(text, search_from)
        if not m:
            break
        pos = m.end()
        limit = min(n, pos + _MN_WINDOW)  # read at most 2000 characters after the label
        own_end = text.find("\n", pos, limit)
        own_end = limit if own_end == -1 else own_end
        words, ended = 0, False
        while True:  # the label's own line: words until the first token (or character) that is not a word / separator
            pos = _MN_SEPS.match(text, pos, own_end).end()
            if pos >= own_end:
                break
            w = _MN_WORD.match(text, pos, own_end)
            if not w:
                ended = True
                break
            words += 1
            pos = w.end()
        consumed = pos
        if not ended:  # later lines join only if the WHOLE line is separators and words; the first line with anything else ends the run
            p = own_end
            while p < limit:
                p += 1  # the line break
                if p >= limit:
                    break
                e = text.find("\n", p, limit)
                e = limit if e == -1 else e
                if not _MN_LINE.match(text, p, e):
                    break
                words += len(_MN_WORD_ALL.findall(text, p, e))
                consumed = e
                p = e
        if words >= _MN_MIN:
            out.append(m.start())
            if len(out) >= _MAX_FINDINGS:
                break
        search_from = max(consumed, m.end())
    return out


_MN_WORD_ALL = re.compile(r"[a-z]{3,8}")

_BEARER = re.compile(
    r"(?<![A-Za-z0-9])(?:Proxy-)?Authorization[ \t]*[:=][ \t]*[\"']?(?:Bearer|Basic|Token)[ \t]+[A-Za-z0-9._~+/=-]{20,}",
    re.I | _A,
)

_NL = re.compile(r"\r\n|\n|\r")


# ----------------------------------------------------------------------------------------------------------------- decode
def decode_text(data: bytes | str) -> str:
    """How a file becomes text for the scan: the FIRST reading of :func:`decode_views`."""
    return decode_views(data)[0]


_BOMS = (b"\xef\xbb\xbf", b"\xff\xfe", b"\xfe\xff")


def decode_views(data: bytes | str) -> list[str]:
    """Every way a file is read (spec §9): ``body`` = the bytes after ONE leading byte-order mark (it is not text); 1. UTF-8 when ``body`` is valid UTF-8 — strictly: no overlong
    forms, no surrogates — else Latin-1; 2. Latin-1 as well when reading 1 was UTF-8 and ``body`` is not all ASCII; 3. when ``body`` holds a NUL byte, UTF-16LE and UTF-16BE of the
    whole of it (an odd trailing byte is dropped; an unpaired surrogate becomes U+FFFD). A ``str`` is its own and only reading (a leading U+FEFF dropped)."""
    if isinstance(data, str):
        return [data[1:] if data[:1] == "\ufeff" else data]
    body = bytes(data)
    for bom in _BOMS:
        if body.startswith(bom):
            body = body[len(bom) :]
            break
    views: list[str] = []
    try:
        views.append(body.decode("utf-8"))
        if not body.isascii():
            views.append(body.decode("latin-1"))
    except UnicodeDecodeError:
        views.append(body.decode("latin-1"))
    if b"\x00" in body:
        paired = body[: len(body) - (len(body) % 2)]
        views.append(paired.decode("utf-16-le", errors="replace"))
        views.append(paired.decode("utf-16-be", errors="replace"))
    return views


# --------------------------------------------------------------------------------------------------------------- the scan


def _url_is_placeholder(value: str) -> bool:
    v = value.lower()
    return v in _URL_WORDS or any(rx.fullmatch(v) for rx in _URL_SHAPES)


def _scan_text(text: str, lower: str) -> list[tuple[int, str]]:
    """Return ``[(offset, rule)]`` for ``text`` whose line breaks are all ``\\n``; ``lower`` is the lower-cased text (only for the cheap pre-filters)."""
    hits: list[tuple[int, str]] = []
    for rule, rx, prefilters in _SIMPLE:
        if any(p in text for p in prefilters):
            hits.extend((m.start(), rule) for m in islice(rx.finditer(text), _MAX_FINDINGS))
    if "://" in text:
        found = 0
        for m in _URL.finditer(text):
            if not _url_is_placeholder(m.group(1)):
                hits.append((m.start(), "url-basic-auth"))
                found += 1
                if found >= _MAX_FINDINGS:
                    break
    if "=" in text:
        hits.extend((off, "env-secret-assignment") for off in _env_hits(text))
    hits.extend((off, "hex-private-key") for off in _hex_hits(text))
    if "seed" in lower or "mnemonic" in lower or "recovery" in lower:
        hits.extend((off, "mnemonic-12-24") for off in _mnemonic_hits(text))
    if "uthorization" in lower:
        hits.extend((m.start(), "bearer-token") for m in islice(_BEARER.finditer(text), _MAX_FINDINGS))
    if ":" in text:
        hits.extend((off, "kv-secret-field") for off in _kv_hits(text, lower))
    return hits


def _line_starts(text: str, pattern: str) -> list[int]:
    starts = [0]
    starts.extend(m.end() for m in re.finditer(pattern, text))
    return starts


def _findings_of(text: str) -> list[tuple[int, str]]:
    has_cr = "\r" in text
    norm = _NL.sub("\n", text) if has_cr else text  # one line-break kind so `^`, `$` and the line numbers follow spec §9: CRLF, LF or a lone CR
    lower = norm.lower()  # of the NORMALISED text: the key-candidate finder uses its offsets (an ASCII text keeps them)
    hits = _scan_text(norm, lower)
    out: list[tuple[int, str]] = []
    if hits:
        starts = _line_starts(norm, "\n")
        out.extend((bisect.bisect_right(starts, off), rule) for off, rule in hits)
    if "rk1" in lower:
        found = [m.start() for m in islice(_RECOVERY.finditer(text), _MAX_FINDINGS)]  # the RAW text: separators are counted in characters (CRLF = 2)
        if found:
            starts = _line_starts(text, r"\r\n|\n|\r") if has_cr else _line_starts(text, "\n")
            out.extend((bisect.bisect_right(starts, off), "recovery-key") for off in found)
    return out


def scan_for_secrets(data: bytes | str, *, path: str | None = None) -> list[dict[str, Any]]:
    """Scan ``data`` (bytes or text). Returns ``[{rule, line}]`` (plus ``path`` when given), sorted by line then rule.

    The result never contains, and this function never logs or raises with, the text that matched.
    """
    pairs: set[tuple[int, str]] = set()
    for text in decode_views(data):
        pairs.update(_findings_of(text))
    out: list[dict[str, Any]] = []
    for line, rule in sorted(pairs, key=lambda p: (p[0], _ORDER[p[1]])):
        item: dict[str, Any] = {"rule": rule, "line": line}
        if path is not None:
            item["path"] = path
        out.append(item)
    return out
