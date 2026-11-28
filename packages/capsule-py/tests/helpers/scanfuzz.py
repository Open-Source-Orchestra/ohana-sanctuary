# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""A generator of structured scan inputs for the differential against the Node reference (CAP-3): environment assignments, ``key: value`` fields, labelled
64-hex values, seed phrases in every shape people write them, the kit's recovery key with every separator, mixed with CR / LF / CRLF breaks. Everything is assembled
from fragments in code (no whole secret look-alike is typed into this file, law L18) and is deterministic for a seed. The point is to place both scanners on the same
BOUNDARIES: names that do and do not qualify, values that are and are not placeholders, a run of eleven words and a run of twelve, a separator of three characters and
of four."""

from __future__ import annotations

import random

E = chr(0xE9)  # é
NBSP, EMSP, BULLET = chr(0xA0), chr(0x2003), chr(0x2022)

NAMES = [
    "SECRET", "DB_PASS", "dbPass", "MYSQL_PWD", "REGISTRY_AUTH", "OAUTH_CLIENT_ID", "COMPASS_HEADING", "PASSENGER_COUNT", "aws_credentials", "AWS_CREDENTIALS", "TOKEN", "MAX_TOKENS",
    "access_key", "accessKey", "ACCESS_KEY", "ENCRYPTION_KEY", "Session-Key", "session.key", "api.key", "apikey", "API_KEY_URL", "PASS_FILE", "PASSWORD", "password", "passwd",
    "GPG_PASSPHRASE", "PRIVATE_KEY_PATH", "private_key", "client_secret", "SECRET_NAME", "AUTH_METHOD", "AUTH", "PWD", "PASS", "pass", "Pwd", "CREDENTIALS", "credential", "x", "name",
    "KEY_COUNT", "monkey", "MASTER_KEY", "master_key", "signingKey", "SIGNING_KEY", "a" * 128, "a" * 129, "_x_token", "my-token", "my.token", "TOKEN_LIMIT", "TOKEN_REQUIRED",
    "AUTH_HEADER", "SECRET_METHOD", "AUTHOR", "BYPASS", "bypass", "MyPass", "myPassword", "PASSWORD_TTL", "TokenType", "tokenType", "ApiKey", "APIKEY", "api_key", "Api-Key", "PASS_TOKEN",
]
VALUES = [
    "", "abc", "fake-value-123", '"quoted value"', "'x y'", '"unterminated', "1234", "4096", "12345678901", "$VAR", "$A.b", "$A,b", "$A}", "$A1b2C3d4}", "$A}}", "${A", "${VAR}", "a${VAR}", "$(cmd)", "a$(cmd)", "`x`", "a`x", "<tag>",
    "<your password>", "<tag", "{{ x }}", "{{x}}", "%X%", "%X", "xxxx", "XXXXXXXX", "********", BULLET * 3, "changeme", "Change-Me", "CHANGE_ME", "True", "NULL", "undefined", "/path/x",
    "./x", "../x", "~/x", "C:\\x", "c:/x", "file://x", "op://v/i/f", "file:x", "ref:abc", "env:X", "vault:secret/x", "your-key", "your_key", "your key", "YOUR_API_KEY", "Your-key", "a#b",
    "abc;", "abc,", "abc;,", "value # comment", "#hash", "x" * 50, "A1b2C3d4A1b2C3d4", "'a b' c", '"" x', "--", "_", "-", ".", "xX*", "#", "yes", "off", "TBD", "todo", "redacted",
    "placeholder", "example", "your", "your-", "1", "0", "\t", "  v  ", "v\tw", "https://example.com/x", "ftp://u:" + "p@h/", "true;", "false,", "$", "$1", "$ x", "${", "$(", "<>", "<a>b", "{{a}}b",
    "%a%b", "%%", "a" * 300, "caf" + E, "caf" + E + "-123",
]
WS = ["", " ", "  ", "\t", " \t"]
PREFIX = ["", "export ", "set ", "export\t", "  export ", "EXPORT ", "setx ", "# ", "let "]
BREAKS = ["\n", "\r\n", "\r", "\n\n", "\r\n\r\n"]
KNAMES = [
    "password", "api_key", "apiKey", "API-KEY", "secret", "client_secret", "client-secret", "access_token", "auth_token", "private_key", "private-key", "signing_key", "session_key", "master_key",
    "encryption_key", "passphrase", "passwd", "token", "db_password", "x-secret", "secret_url", "password_policy", "api_key_env", "secret_name", "access_token_url", "my.password", "PASSWORD", "Secret",
    "secretkey", "mysecret", "secret2", "client_secret_name", "authtoken", "auth-token", "api-key-id", "apikey", "privatekey",
]
KV_VALUES = [
    "A1b2C3d4A1b2C3d4", "abcdefgh", "12345678", "a1b2c3d", "a1b2c3d4", "OPENAI_API_KEY", "MY_ENV_VAR_2", "https://example.com/a1", "http://u:" + "p@h/x1", "$A1b2C3d4", "<A1b2C3d4>", "{{A1b2C3d4}}",
    "%A1b2C3d4%", "your-key-1234", "changeme1234", "/etc/a1b2c3d4", "~/a1b2c3d4", "op://v/a1b2c3d4", "xxxxxxx1", "str", "string", "A1" * 2100, "a1" * 10, "A1b2C3d4,tail", "A1b2C3d4;tail",
    'A1b2C3d4"tail', "A1b2C3d4'x", "ab-12.cd_34",
]
HEXV = "0f1e2d3c" * 8
HEX_LABELS = [
    "", "private key", "private_key", "privateKey", "secretKey", "secret", "Secret Key", "seed", "mnemonic", "passphrase", "key", "api key", "raw key", "sha256", "sha", "sha1sum", "hash", "file hash",
    "txHash", "tx", "commit", "digest", "blockHash", "pubkey", "public_key", "address", "ref", "session_ref", "id", "capsule_id", "prev", "root", "keyRef", "key id", "pubKey", "my wallet key is",
    "words", "seeds", "monkey", "key_hash", "hashKey", "SHA256", "Sha256Key", "kEy", "a" * 60 + " key", "x" * 40 + "seed",
]
WORDS = ["moon", "sun", "star", "lake", "fire", "wave", "sand", "tree", "river", "stone", "cloud", "wind", "rain", "abc", "alpha", "bravo", "charlie", "abcdefgh"]
ODD_WORDS = ["abcdefghi", "it", "is", "a", "Moon", "MOON", "moo1n", "mo-on", "mo_on", "moon2", "3moon", "sun,", "moon.", "moon!", "moon?", "caf" + E, "moon" + E, "m" + chr(0xF6) + "on"]
RK_GROUPS = ["0123", "4567", "89AB", "cdef", "GHJK", "MNPQ", "RSTV", "WXYZ", "ghjk", "01 3", "012", "01234", "0-23", E * 4]
RK_SEPS = ["-", "-", "-", " ", "--", "- ", " - ", "\n", "-\n", "-\r\n", "\r\n", " \r\n", "- \r\n", "\t", "----", "", NBSP, EMSP]


def make(seed: int):
    rnd = random.Random(seed)

    def env_line():
        return rnd.choice(WS) + rnd.choice(PREFIX) + rnd.choice(NAMES) + rnd.choice(WS) + rnd.choice(["=", "=", "=", "==", ":", " ="]) + rnd.choice(WS) + rnd.choice(VALUES)

    def kv_line():
        name = rnd.choice(KNAMES)
        if rnd.random() < 0.15:
            name = rnd.choice(["a" * rnd.randrange(35, 45), "b-" * rnd.randrange(15, 25)]) + name
        if rnd.random() < 0.15:
            name = name + rnd.choice(["x" * rnd.randrange(35, 45), "_" + "y" * rnd.randrange(35, 45)])
        q = rnd.choice(['"', "'", ""])
        pre = rnd.choice(["", " ", "  ", "{", "{ ", ", ", "[", "\t", "- ", "x ", "x,", "(", "a:", '"', ' "'])
        sep = rnd.choice([":", ": ", " : ", ":\t", " :", "=", ":", ":"])
        vq = rnd.choice(['"', "'", "", ""])
        return pre + q + name + q + sep + vq + rnd.choice(KV_VALUES) + vq + rnd.choice(["", "}", ",", " ", ',"x":1'])

    def hex_line():
        h = rnd.choice([HEXV, "0x" + HEXV, HEXV[:63], HEXV + "f", "0x" + HEXV[:63], "0X" + HEXV, HEXV.upper(), "0x" + "ab" * 32, "g" + HEXV[1:], "0x" + HEXV + "z"])
        sep = rnd.choice(["", " ", ": ", " = ", "=", '": "', '":"', "('", "[", "{", "> ", ", ", "  ", "\t", ":", " : "])
        return rnd.choice(["", "{", '{"', '"', "  ", "# "]) + rnd.choice(HEX_LABELS) + sep + h + rnd.choice(["", '"', '"}', ",", " ", " README.md", "'", ")"])

    def words(n):
        return [rnd.choice(WORDS) if rnd.random() < 0.9 else rnd.choice(WORDS + ODD_WORDS) for _ in range(n)]

    def mnemonic_block():
        label = rnd.choice(["seed", "Seed", "SEED", "seed phrase", "Seed Phrase", "seed  phrase", "seed\tphrase", "mnemonic", "Mnemonic", "recovery phrase", "Recovery Phrase", "recovery  phrase",
                            "my seed", "seeds", "seed-phrase", "reseed", "mnemonics", "x_seed", "seed_x"])
        ws = words(rnd.choice([0, 1, 5, 10, 11, 12, 12, 13, 15, 24, 25, 30]))
        sep = rnd.choice([" ", "  ", "\t", ", ", " - ", ". ", ";", " | ", '","', "', '", "-", ".", " 1 ", "2"])
        head = rnd.choice([": ", " ", "=", ":", " = ", ":\n", "\n", ": \n", "\n\n", '": ["', "(", "- ", ": 1. "])
        style = rnd.randrange(8)
        if style == 0:
            body = sep.join(ws)
        elif style == 1:
            body = "\n".join(" ".join(ws[i : i + 3]) for i in range(0, len(ws), 3))
        elif style == 2:
            body = "\n".join(f"{i + 1}. {w}" for i, w in enumerate(ws))
        elif style == 3:
            body = '["' + '","'.join(ws) + '"]'
        elif style == 4:
            body = " ".join(ws[:6]) + "\n\n" + " ".join(ws[6:])
        elif style == 5:
            body = " ".join(ws[: rnd.randrange(0, len(ws) + 1)]) + rnd.choice(["\nthen we went out\n", "\nWe never\n", "\n- note\n", "\n12345\n", "\n\n\n", "\nok\n"]) + " ".join(ws[6:])
        elif style == 6:
            body = ("\n" * rnd.randrange(1, 3)).join(" ".join(ws[i : i + 2]) for i in range(0, len(ws), 2))
        else:
            body = " ".join(ws) + rnd.choice(["", " !", " .", " ?", "\r", " moon" * 3, " x" * 5])
        if rnd.random() < 0.1:
            body += " " * rnd.choice([1990, 2000, 2010]) + " ".join(words(14))
        return label + head + body

    def recovery_line():
        groups = [rnd.choice(RK_GROUPS) for _ in range(14 + rnd.choice([0, 0, 0, -1, 1]))]
        out = rnd.choice(["RK1", "rk1", "Rk1", "RK2", "RK1", "xRK1", "1RK1", "RK 1", "RK1"])
        for g in groups:
            out += rnd.choice(RK_SEPS) + g
        return rnd.choice(["", "recovery key: ", '{"note":"', "keep "]) + out + rnd.choice(["", " ", '"}', "-", "x", " safe", "\n"])

    def noise():
        return rnd.choice(["hello world", "# comment", "", "key=value", "A" * 70, "0123456789abcdef" * 4, "https://u:" + "p4ss@host/x", "AKIA" + "B" * 16, "x" * rnd.randrange(0, 200), "line with {braces} and [brackets]"])

    gens, weights = [env_line, kv_line, hex_line, mnemonic_block, recovery_line, noise], [4, 4, 3, 3, 2, 1]

    def text():
        parts = [rnd.choices(gens, weights)[0]() for _ in range(rnd.randrange(1, 6))]
        out = parts[0]
        for p in parts[1:]:
            out += rnd.choice(BREAKS) + p
        return out + rnd.choice(["", "\n", "\r\n", "\r"])

    return text


def texts(seed: int, n: int) -> list[str]:
    make_text = make(seed)
    return [make_text() for _ in range(n)]
