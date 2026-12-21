# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""``python3 -I -m ohcap {create,verify,restore}`` — the command line of ohcap.

Secrets never go on the command line (law L2): passphrases and keys are read from a **file with mode 0600** or from
**stdin** with ``-`` (one secret per run; one trailing line break is stripped). Any ``--passphrase=…`` / ``--key=…`` (or
``--password``, ``--secret``, ``--token``, ``--seed``, ``--mnemonic``, ``--private-key``, ``--owner-key``, ``--ref-key`` …, in
``--opt=value`` or ``--opt value`` form) is **refused with exit 3 before anything runs**; the value is never echoed, and
neither is the name of a file given for a secret (it may be a pasted secret).

Exit codes: **0** ok · **1** the operation failed (verify/restore/crypto; nothing written) · **2** usage error ·
**3** refused by a law (secret in argv, key file readable by others, secrets found in the source).
"""

from __future__ import annotations

import json
import os
import re
import stat
import sys
from typing import Any

from . import b64u
from .create import DEFAULT_ALLOW, create_capsule
from .errors import CapsuleError
from .fsio import open_regular, read_fd_limited
from .prims import load_ed25519_private, load_x25519_private
from .restore import restore_capsule
from .verify import verify_capsule
from .wraps import HybridKey, Passphrase, PassphraseRecipient, RawKey, RawRecipient, X25519Key, X25519Recipient

USAGE = """\
ohcap — client-side encrypted, signed agent-memory capsules (ohana-capsule/0.1), independent Python implementation

  ohcap create --src DIR --out DIR --slug S --name N --born YYYY-MM-DD [--lineage a,b,c]
               --owner-key-file F --ref-key-file F --recipient KIND:KID:VALUE …
               [--allow G]… [--deny G]… [--on-secret fail|exclude] [--seq N] [--previous ID] [--chunk-size N]
               [--growth-file F] [--probes-file F] [--json]
        recipient: passphrase:KID:FILE|-  ·  x25519:KID:<b64u public key>  ·  raw:KID:FILE
  ohcap verify <dir> [--deep (--passphrase-file F|- | --key-file F | --x25519-key-file F [--mlkem-key-file F]) [--kid KID]]
               (--owner-pub B64U|oid1:… | --owner-bundle FILE | --allow-untrusted) [--no-legacy] [--previous DIR] [--ref-key-file F] [--json]
  ohcap restore <dir> --dest DIR [--hydrate core|project|full] [--project NAME]
               (--passphrase-file F|- | --key-file F | --x25519-key-file F [--mlkem-key-file F]) [--kid KID]
               (--owner-pub B64U|oid1:… | --owner-bundle FILE | --allow-untrusted) [--no-legacy] [--ref-key-file F] [--json]

TRUST ANCHOR: verify and restore refuse a capsule (owner-untrusted, exit 1) unless you name the owner identity you expect — --owner-pub (it is
public — `capsule keygen` prints it: the Ed25519 key of a classical owner, or the owner_id "oid1:…" of a --pq bundle) or --owner-bundle (the public
owner-bundle.json of keygen --pq; the only anchor that also vouches for a 0.1 capsule sealed BEFORE the owner's upgrade, reported legacy; --no-legacy
closes that door) — or accept the risk with --allow-untrusted. A string anchor is typed by its shape: an Ed25519 key never anchors a 0.2 capsule, an
owner_id never anchors a 0.1 one. Anyone who knows your public recovery key can build a capsule addressed to you; only the owner identity tells
yours from theirs. A different owner is refused even with --allow-untrusted.

Secrets are read ONLY from files (mode 0600) or stdin ("-"). Options such as --passphrase=… or --key=… are refused (exit 3).
Losing every key loses the capsule: it is client-side encrypted and we cannot read or recover it.
Exit codes: 0 ok · 1 failed · 2 usage · 3 refused by a law.
"""

_SECRET_WORDS = frozenset(
    "passphrase password passwd pass pwd key secret token seed mnemonic private privkey apikey credential credentials phrase".split()
)
_VALUE_OPTS = {
    "create": {"src", "out", "slug", "name", "born", "lineage", "owner-key-file", "ref-key-file", "recipient", "allow", "deny",
               "on-secret", "seq", "previous", "chunk-size", "growth-file", "probes-file"},
    "verify": {"passphrase-file", "key-file", "x25519-key-file", "mlkem-key-file", "kid", "owner-pub", "owner-bundle", "previous", "ref-key-file"},
    "restore": {"dest", "hydrate", "project", "passphrase-file", "key-file", "x25519-key-file", "mlkem-key-file", "kid", "owner-pub", "owner-bundle", "ref-key-file"},
}
_FLAG_OPTS = {"create": {"json"}, "verify": {"deep", "json", "allow-untrusted", "no-legacy"}, "restore": {"json", "allow-untrusted", "no-legacy"}}
_MULTI = {"recipient", "allow", "deny"}
_MAX_SECRET_FILE = 64 * 1024


class Usage(Exception):
    """exit 2"""


class Refused(Exception):
    """exit 3 — a law of the kit refuses"""


def esc(text: Any) -> str:
    """Make any text safe to print on a terminal: control, bidi and non-printable characters become \\x / \\u escapes."""
    out = []
    for c in str(text):
        o = ord(c)
        if c == "\\":
            out.append("\\\\")
        elif o < 0x20 or 0x7F <= o <= 0x9F or 0x202A <= o <= 0x202E or 0x2066 <= o <= 0x2069 or o in (0x2028, 0x2029, 0xFEFF):
            out.append("\\x%02x" % o if o < 256 else "\\u%04x" % o)
        elif 0xD800 <= o <= 0xDFFF:
            out.append("\\u%04x" % o)
        else:
            out.append(c)
    return "".join(out)


_STANDARD_SECRET_NAMES = frozenset(
    "passphrase password passwd pass pwd key secret token seed mnemonic private-key owner-key ref-key x25519-key recovery-key api-key apikey "
    "private_key owner_key ref_key api_key access-token client-secret seed-phrase".split()
)
_KNOWN_OPTIONS = frozenset().union(*_VALUE_OPTS.values(), *_FLAG_OPTS.values())


def is_secret_option(name: str) -> bool:
    """``--passphrase``, ``--key``, ``--owner-key``, ``--api-token`` … (names that would carry a secret). The options this
    CLI defines itself are never secret options — ``--on-secret`` (a policy word), ``--key-file`` (the *path* of a key) —
    but any other option whose name contains a secret word is refused, so an unknown flag can never carry a value into an
    error message."""
    low = name.lower()
    if low in _KNOWN_OPTIONS or low.endswith("-file") or low.endswith("-fd"):
        return False
    return any(t in _SECRET_WORDS for t in re.split(r"[-_]+", low))


def hygiene(argv: list[str]) -> None:
    """Refuse a secret on the command line before anything runs."""
    for tok in argv:
        if tok.startswith("--") and len(tok) > 2:
            name = tok[2:].split("=", 1)[0]
            if is_secret_option(name):
                # only the well-known option names are repeated back; anything else might itself be a pasted secret
                shown = name if name.lower() in _STANDARD_SECRET_NAMES else "<option>"
                raise Refused(
                    f"refused: --{shown} would put a secret on the command line, where process lists, shell history and logs keep it (law L2).\n"
                    'Put the secret in a file with mode 0600 and pass --passphrase-file <path> / --key-file <path> / --x25519-key-file <path>, '
                    'or pipe it on stdin and pass "-".'
                )


def parse_args(cmd: str, argv: list[str]) -> tuple[list[str], dict[str, Any]]:
    values, flags = _VALUE_OPTS[cmd], _FLAG_OPTS[cmd]
    pos: list[str] = []
    opts: dict[str, Any] = {}
    i = 0
    while i < len(argv):
        tok = argv[i]
        if tok == "-" or not tok.startswith("-"):
            pos.append(tok)
            i += 1
            continue
        if not tok.startswith("--") or len(tok) == 2:
            raise Usage("unknown option (see: ohcap help)")
        name, eq, val = tok[2:].partition("=")
        if name in flags:
            if eq:
                raise Usage(f"--{esc(name)} takes no value")
            opts[name] = True
            i += 1
            continue
        if name not in values:
            raise Usage(f"unknown option --{esc(name)[:40]}")
        if not eq:
            i += 1
            if i >= len(argv):
                raise Usage(f"--{name} needs a value")
            val = argv[i]
        if name in _MULTI:
            opts.setdefault(name, []).append(val)
        else:
            if name in opts:
                raise Usage(f"--{name} given twice")
            opts[name] = val
        i += 1
    return pos, opts


# --------------------------------------------------------------------------------------------------- secret reading


class _Stdin:
    used = False


def _read_secret_bytes(path: str, option: str) -> bytes:
    """Read a secret from a file (mode must not allow group/other access) or stdin (``-``). Never echoes the path."""
    if path == "-":
        if _Stdin.used:
            raise Usage("only one secret can be read from stdin per run")
        _Stdin.used = True
        return sys.stdin.buffer.read(_MAX_SECRET_FILE + 1)[:_MAX_SECRET_FILE]
    try:
        fd = open_regular(os.fsencode(path))
    except (OSError, CapsuleError):
        raise Usage(f"the file given for --{option} cannot be read") from None
    try:
        st = os.fstat(fd)
        if st.st_mode & 0o077:
            raise Refused(
                f"refused: the file given for --{option} is readable by group/others (mode {stat.S_IMODE(st.st_mode):o}); run: chmod 600 <file> (law L2)"
            )
        return read_fd_limited(fd, _MAX_SECRET_FILE + 1)[:_MAX_SECRET_FILE]
    except OSError:
        raise Usage(f"the file given for --{option} cannot be read") from None
    finally:
        os.close(fd)


def _strip_one_newline(data: bytes) -> bytes:
    if data.endswith(b"\r\n"):
        return data[:-2]
    if data.endswith(b"\n"):
        return data[:-1]
    return data


def _passphrase_from(path: str, option: str) -> str:
    data = _strip_one_newline(_read_secret_bytes(path, option))
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        raise Usage(f"the file given for --{option} is not UTF-8 text") from None


_HEX = re.compile(rb"[0-9a-fA-F]{64}")


def _key32_from(data: bytes, option: str) -> bytes:
    """32 raw bytes, 64 hex characters, or 43 base64url characters (one trailing line break tolerated)."""
    if len(data) == 32:
        return data
    text = _strip_one_newline(data)
    if _HEX.fullmatch(text):
        return bytes.fromhex(text.decode("ascii"))
    try:
        return b64u.decode_fixed(text.decode("ascii"), 32)
    except (UnicodeDecodeError, CapsuleError):
        raise Usage(f"the file given for --{option} is not a 32-byte key (raw, 64 hex or 43 base64url characters)") from None


def _key_file(path: str, option: str) -> bytes:
    return _key32_from(_read_secret_bytes(path, option), option)


def _private_key_file(path: str, option: str, loader) -> Any:
    data = _read_secret_bytes(path, option)
    for candidate in (data, _strip_one_newline(data)):
        try:
            return loader(candidate)
        except CapsuleError:
            continue
    try:
        return loader(_key32_from(data, option))
    except CapsuleError:
        raise Usage(f"the file given for --{option} does not hold a usable private key") from None


def _credential(opts: dict[str, Any]):
    given = [k for k in ("passphrase-file", "key-file", "x25519-key-file") if k in opts]
    if len(given) != 1:
        raise Usage("exactly one of --passphrase-file, --key-file, --x25519-key-file is required (add --mlkem-key-file to the x25519 one for a hybrid, post-quantum wrap)")
    kid = opts.get("kid")
    k = given[0]
    if k == "passphrase-file":
        return Passphrase(_passphrase_from(opts[k], k), kid)
    if k == "key-file":
        return RawKey(_key_file(opts[k], k), kid)
    x = _private_key_file(opts[k], k, load_x25519_private)
    if "mlkem-key-file" in opts:  # a 0.2 hybrid wrap opens with BOTH halves; the ML-KEM-768 half is the PKCS#8 file the reference wrote (0600)
        return HybridKey(x, _read_secret_bytes(opts["mlkem-key-file"], "mlkem-key-file"), kid)
    return X25519Key(x, kid)


# ---------------------------------------------------------------------------------------------------------- commands


def _emit(obj: Any) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False, indent=2) + "\n")


def _fail_exit(e: CapsuleError) -> int:
    sys.stderr.write(f"{e.cls}: {esc(e.message)}\n")
    return {"bad-options": 2, "bad-agent": 2, "bad-glob": 2, "bad-recipient": 2, "bad-key": 2, "bad-rng": 2, "bad-json": 2,
            "bad-encoding": 2, "secrets-found": 3}.get(e.cls, 1)


def _json_file(path: str, option: str) -> Any:
    try:
        fd = open_regular(os.fsencode(path))
    except (OSError, CapsuleError):
        raise Usage(f"--{option}: the file cannot be read") from None
    try:
        data = read_fd_limited(fd, 8 << 20)
    finally:
        os.close(fd)
    try:
        return json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise Usage(f"--{option}: the file is not valid JSON") from None


def _parse_recipient(spec: str):
    parts = spec.split(":", 2)
    if len(parts) != 3 or not parts[1]:
        raise Usage("--recipient must be KIND:KID:VALUE")
    kind, kid, value = parts
    if kind == "passphrase":
        return PassphraseRecipient(kid, _passphrase_from(value, "recipient passphrase"))
    if kind == "raw":
        return RawRecipient(kid, _key_file(value, "recipient raw"))
    if kind == "x25519":
        return X25519Recipient(kid, value)
    raise Usage("recipient kind must be passphrase, x25519 or raw")


def cmd_create(opts: dict[str, Any]) -> int:
    for r in ("src", "out", "slug", "name", "born", "owner-key-file", "ref-key-file"):
        if r not in opts:
            raise Usage(f"--{r} is required")
    if not opts.get("recipient"):
        raise Usage("at least one --recipient is required")
    int_opts: dict[str, int] = {}
    for k in ("seq", "chunk-size"):
        if k in opts:
            if not re.fullmatch(r"[0-9]{1,16}", opts[k]):
                raise Usage(f"--{k} must be a positive integer")
            int_opts[k] = int(opts[k])
    on_secret = opts.get("on-secret", "fail")
    if on_secret not in ("fail", "exclude"):
        raise Usage("--on-secret must be fail or exclude")
    recipients = [_parse_recipient(r) for r in opts["recipient"]]
    owner = _private_key_file(opts["owner-key-file"], "owner-key-file", load_ed25519_private)
    ref_key = _key_file(opts["ref-key-file"], "ref-key-file")
    growth = _json_file(opts["growth-file"], "growth-file") if "growth-file" in opts else []
    probes = _json_file(opts["probes-file"], "probes-file") if "probes-file" in opts else []
    lineage = [x for x in opts["lineage"].split(",") if x] if "lineage" in opts else []
    kwargs: dict[str, Any] = {}
    if "seq" in int_opts:
        kwargs["seq"] = int_opts["seq"]
    if "chunk-size" in int_opts:
        kwargs["chunk_size"] = int_opts["chunk-size"]
    try:
        res = create_capsule(
            src_dir=opts["src"], out_dir=opts["out"], agent={"slug": opts["slug"], "name": opts["name"], "born": opts["born"], "lineage": lineage},
            policy={"allow": opts.get("allow") or list(DEFAULT_ALLOW), "deny": opts.get("deny") or []},
            recipients=recipients, owner_secret_key=owner, ref_key=ref_key, previous=opts.get("previous"), growth=growth,
            probes=probes, on_secret=on_secret, **kwargs,
        )
    except CapsuleError as e:
        if e.cls == "secrets-found":
            sys.stderr.write(
                f"refusing to create a capsule: {len({f['path'] for f in e.findings or []})} file(s) look like they contain secrets (rule@line, never the text):\n"
            )
            for f in e.findings or []:
                sys.stderr.write(f"  {esc(f['path'])}: {f['rule']}@{f['line']}\n")
            sys.stderr.write(
                "Nothing was written. Remove the secret, deny the file (--deny GLOB), or use --on-secret exclude (the file is then left out and reported).\n"
            )
            return 3
        return _fail_exit(e)
    if "json" in opts:
        _emit({"capsule_id": res.capsule_id, "dir": res.dir, "seq": res.header["seq"], "chunks": res.report["chunks"],
               "included": res.report["included"], "blocked": res.report["blocked"], "warnings": res.report["warnings"]})
    else:
        print(f"OK — capsule {res.capsule_id} written to {esc(res.dir)}")
        print(f"  seq {res.header['seq']} · {res.report['chunks']} chunk(s) · {len(res.report['included'])} file(s) included · {len(res.report['blocked'])} excluded")
        for b in res.report["blocked"]:
            print(f"  excluded {esc(b['path'])}: {b['reason']}")
        for w in res.report["warnings"]:
            print(f"  warning: {w}")
        print("Keep owner key, recovery key and ref key safe and backed up in more than one place. Lose every key and the capsule is gone.")
    return 0


def _anchor_opts(opts: dict[str, Any]) -> dict[str, Any]:
    """The trust anchor from the CLI: ``--owner-pub`` (an Ed25519 owner_pub, or an owner_id ``oid1:…``) or ``--owner-bundle FILE`` (the public
    owner-bundle.json of ``capsule keygen --pq``: ``{ed25519_pub, mldsa65_pub}``, extra fields ignored) — the bundle is the one anchor that also
    vouches for a 0.1 capsule sealed before the owner's upgrade (``legacy``); ``--no-legacy`` closes that door."""
    if "owner-pub" in opts and "owner-bundle" in opts:
        raise Usage("give --owner-pub or --owner-bundle, not both")
    anchor: Any = opts.get("owner-pub")
    if "owner-bundle" in opts:
        j = _json_file(opts["owner-bundle"], "owner-bundle")
        if not isinstance(j, dict) or not isinstance(j.get("ed25519_pub"), str) or not isinstance(j.get("mldsa65_pub"), str):
            raise Usage("--owner-bundle must be a JSON file with ed25519_pub and mldsa65_pub (the owner-bundle.json of keygen --pq)")
        anchor = {"ed25519_pub": j["ed25519_pub"], "mldsa65_pub": j["mldsa65_pub"]}
    return {"expected_owner_pub": anchor, "allow_untrusted": "allow-untrusted" in opts, "accept_legacy": "no-legacy" not in opts}


def _anchor_given(opts: dict[str, Any]) -> bool:
    return "owner-pub" in opts or "owner-bundle" in opts


def _failure_line(cls: str, message: str, owner_pub_given: bool) -> str:
    if cls == "owner-untrusted" and not owner_pub_given:
        return (
            "  owner-untrusted: no --owner-pub was given: anyone can sign a capsule addressed to your public recovery key, so an unanchored capsule is not treated as yours.\n"
            "    pass --owner-pub <b64u|oid1:…> (the owner identity `capsule keygen` printed; it is public), --owner-bundle <owner-bundle.json> for a --pq owner, or --allow-untrusted to accept the risk"
        )
    return f"  {cls}: {esc(message)}"


def cmd_verify(pos: list[str], opts: dict[str, Any]) -> int:
    if len(pos) != 1:
        raise Usage(f"expected 1 positional argument(s), got {len(pos)}")
    deep = _credential(opts) if "deep" in opts else None
    if "deep" not in opts and any(k in opts for k in ("passphrase-file", "key-file", "x25519-key-file", "kid")):
        raise Usage("a key is only used with --deep")
    ref_key = _key_file(opts["ref-key-file"], "ref-key-file") if "ref-key-file" in opts else None
    try:
        res = verify_capsule(dir=pos[0], deep=deep, previous_dir=opts.get("previous"), ref_key=ref_key, **_anchor_opts(opts))
    except CapsuleError as e:
        return _fail_exit(e)
    if "json" in opts:
        _emit({"ok": res.ok, "capsule_id": res.capsule_id, "trusted": res.trusted, "deep": res.deep, "sig_alg": res.sig_alg, "legacy": res.legacy, "errors": res.errors})
    elif res.ok:
        print(f"OK — capsule {res.capsule_id} ({'deep: every chunk authenticated, every file hash matched' if res.deep else 'shallow: no key was used'})")
        if res.trusted:
            print("  signed by the expected owner key")
        else:
            print("  UNTRUSTED — the signature is valid, but the owner key was NOT checked (--allow-untrusted): this capsule may have been made by anyone")
        if res.deep and not res.agent_ref_checked:
            print("  agent_ref was not checked (needs the ref key: --ref-key-file)")
    else:
        print(f"FAILED — {len(res.errors)} problem(s):")
        for e in res.errors:
            print(_failure_line(e["class"], e["message"], _anchor_given(opts)))
    return 0 if res.ok else 1


def cmd_restore(pos: list[str], opts: dict[str, Any]) -> int:
    if len(pos) != 1:
        raise Usage(f"expected 1 positional argument(s), got {len(pos)}")
    if "dest" not in opts:
        raise Usage("--dest is required")
    hydrate = opts.get("hydrate", "core")
    if hydrate not in ("core", "project", "full"):
        raise Usage("--hydrate must be core, project or full")
    cred = _credential(opts)
    ref_key = _key_file(opts["ref-key-file"], "ref-key-file") if "ref-key-file" in opts else None
    try:
        res = restore_capsule(dir=pos[0], dest_dir=opts["dest"], recipient=cred, hydrate=hydrate, project=opts.get("project"), ref_key=ref_key, **_anchor_opts(opts))
    except CapsuleError as e:
        return _fail_exit(e)
    if "json" in opts:
        _emit({"ok": res.ok, "kept": res.kept, "trusted": res.trusted, "report": res.report})
    else:
        r = res.report
        if res.ok:
            print(f"OK — restored {r['files_restored']} of {r['files_total']} file(s), {r['bytes_restored']} byte(s), hydrate={r['hydrate']} into {esc(res.dest_dir)}")
            if r["skipped_by_hydration"]:
                print(f"  not restored at this hydration level: {len(r['skipped_by_hydration'])} file(s)")
            if r["excluded_at_export"]:
                print(f"  excluded when the capsule was made: {len(r['excluded_at_export'])} path(s) (see restore-report.json)")
            if r["owner_trusted"]:
                print("  signed by the expected owner key")
            else:
                print("  UNTRUSTED — the owner key was NOT checked (--allow-untrusted): the restored files may have been written by anyone; do not boot an agent from them unreviewed")
        else:
            print(f"FAILED — {len(r['failures'])} problem(s):", file=sys.stderr)
            for f in r["failures"]:
                print(_failure_line(f["class"], f["message"], _anchor_given(opts)), file=sys.stderr)
            print("  files kept (they authenticated); see restore-report.json" if res.kept else "  nothing was written", file=sys.stderr)
    return 0 if res.ok else 1


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    try:
        hygiene(argv)
        if not argv or argv[0] in ("help", "-h", "--help"):
            sys.stdout.write(USAGE)
            return 0
        cmd, rest = argv[0], argv[1:]
        if cmd not in _VALUE_OPTS:
            raise Usage(f'unknown command "{esc(cmd)[:40]}"')
        pos, opts = parse_args(cmd, rest)
        if cmd == "create":
            if pos:
                raise Usage(f"expected 0 positional argument(s), got {len(pos)}")
            return cmd_create(opts)
        if cmd == "verify":
            return cmd_verify(pos, opts)
        return cmd_restore(pos, opts)
    except Usage as e:
        sys.stderr.write(f"usage error: {e}\n(run \"ohcap help\")\n")
        return 2
    except Refused as e:
        sys.stderr.write(f"{e}\n")
        return 3
    except KeyboardInterrupt:
        sys.stderr.write("interrupted; nothing was left half-written\n")
        return 130
    except BrokenPipeError:
        return 1
