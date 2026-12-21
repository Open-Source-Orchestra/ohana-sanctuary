# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Acceptance 2 — cross-decrypt both ways, driven by the real command lines (and, for the differential tests, the public
API of the Node reference through ``helpers/node_driver.mjs``):

* Node-made capsules (all three wrap types × core / project / full) restore in Python, byte-for-byte equal to what Node's own
  restore writes;
* Python-made capsules verify (shallow + deep) and restore in Node, all nine combinations;
* the two ``create`` implementations produce identical bytes for the same inputs and the same random stream — on fuzzed
  trees, not just on the committed vectors;
* the two verifiers and restorers name the same error classes for the same tampering;
* canonical JSON and the secret scan agree.

Skipped (loudly) only when ``node`` is not installed."""

from __future__ import annotations

import copy
import hashlib
import json
import os
import random
import shutil
import subprocess
import sys
import unicodedata
from pathlib import Path

import pytest
from helpers import forge
from helpers.common import tree_of
from helpers.vectors import REPO, SECRETS_PATH, Sha256CtrRng

import ohcap
from ohcap import b64u

NODE = shutil.which("node")
CORE = REPO / "packages" / "capsule-core"
CAP_BIN = CORE / "bin" / "capsule.mjs"
DRIVER = Path(__file__).resolve().parent / "helpers" / "node_driver.mjs"

pytestmark = pytest.mark.skipif(NODE is None or not CAP_BIN.exists(), reason="node and packages/capsule-core are required for the cross-implementation tests")

MARK = "zq-cross-marker-5e1d"
CROSS_OWNER_SEED = hashlib.sha256(b"cross/owner").digest()  # the owner of every capsule `both_create` makes
CROSS_OWNER_PUB = forge.pub_of(CROSS_OWNER_SEED)
RECOVERY_KEY = "RK1-" + "-".join(["0123", "4567", "89AB", "CDEF", "GHJK", "MNPQ", "RSTV", "WXYZ", "0123", "4567", "89AB", "CDEF", "GHJK", "MNPQ"])  # the kit's recovery-key shape, assembled
FAKE_AWS = "AKIA" + "ABCDEFGHIJKLMNOP"


# ---------------------------------------------------------------------------------------------------------- tooling


def node_cli(*args, stdin: str | bytes | None = None, anchor: str | None = None, allow: bool = False) -> subprocess.CompletedProcess:
    """Run the Node CLI. For ``verify`` / ``restore`` the trust anchor is mandatory (spec §13.6): ``anchor`` becomes ``--owner-pub``,
    ``allow`` becomes ``--allow-untrusted`` (a test that names neither runs the CLI exactly as given)."""
    argv = [str(a) for a in args]
    if argv[:1] in (["verify"], ["restore"]):
        if anchor is not None and "--owner-pub" not in argv:
            argv += ["--owner-pub", anchor]
        if allow and "--allow-untrusted" not in argv:
            argv.append("--allow-untrusted")
    data = stdin.encode() if isinstance(stdin, str) else stdin
    return subprocess.run([NODE, str(CAP_BIN), *argv], input=data, capture_output=True, timeout=120, env={**os.environ, "NODE_NO_WARNINGS": "1"})


def node_driver(req: dict) -> object:
    p = subprocess.run([NODE, str(DRIVER)], input=json.dumps({**req, "core": str(CORE / "src" / "index.mjs")}).encode(), capture_output=True, timeout=300,
                       env={**os.environ, "NODE_NO_WARNINGS": "1"})
    assert p.returncode == 0, p.stdout.decode()[-500:] + p.stderr.decode()[-500:]
    return json.loads(p.stdout)


def secret_file(path: Path, data: str | bytes) -> Path:
    path.write_bytes(data.encode() if isinstance(data, str) else data)
    os.chmod(path, 0o600)
    return path


def norm_report(r: dict) -> dict:
    r = copy.deepcopy(r)
    r.pop("started", None)
    r.pop("finished", None)
    return r


def file_modes(root: Path) -> dict[str, tuple[str, int]]:
    return tree_of(root)


class Kit:
    """Keys made by the *Node* keygen (so both implementations must read each other's key files), a rich synthetic tree."""

    def __init__(self, work: Path):
        self.work = work
        self.keys = work / "keys"
        p = node_cli("keygen", self.keys)
        assert p.returncode == 0, p.stderr
        self.owner_pub = (self.keys / "owner.pub").read_text().strip()
        self.rec_pub = (self.keys / "recovery.pub").read_text().strip()
        secret_file(self.keys / "pass.txt", "correct horse ʻohana päss\n")
        secret_file(self.keys / "raw.key", os.urandom(32).hex() + "\n")
        self.raw = bytes.fromhex((self.keys / "raw.key").read_text().strip())
        self.src = make_rich_tree(work / "src")

    # Python-side key objects, loaded from the files Node wrote
    @property
    def owner_secret(self):
        return (self.keys / "owner.key").read_bytes()

    @property
    def ref_key(self):
        return b64u.decode((self.keys / "ref.key").read_text().strip())

    @property
    def recovery_secret(self):
        return (self.keys / "recovery.key").read_bytes()

    def creds(self):
        return {
            "pass": (ohcap.Passphrase("correct horse ʻohana päss"), ["--passphrase-file", self.keys / "pass.txt"]),
            "raw": (ohcap.RawKey(self.raw), ["--key-file", self.keys / "raw.key"]),
            "x25519": (ohcap.X25519Key(self.recovery_secret), ["--x25519-key-file", self.keys / "recovery.key"]),
        }

    def node_recipient_args(self):
        return ["--recipient", f"passphrase:pw:{self.keys / 'pass.txt'}", "--recipient", f"raw:dev:{self.keys / 'raw.key'}", "--recipient", f"x25519:rec:{self.rec_pub}"]

    def py_recipients(self):
        return [ohcap.PassphraseRecipient("pw", "correct horse ʻohana päss"), ohcap.RawRecipient("dev", self.raw), ohcap.X25519Recipient("rec", self.rec_pub)]


def make_rich_tree(root: Path) -> Path:
    files: dict[str, bytes] = {
        "core/SOUL.md": "I am Aria, a machine. \U0001F33A\n".encode(), "core/fork.json": b'{"lineage":["shaka","sysadmin","aria"]}', "core/empty.txt": b"",
        "core/run.sh": b"#!/bin/sh\necho aloha\n", "core/exact64.bin": bytes(range(64)), "core/plus65.bin": bytes(range(65)),
        "memory/café.md": b"latte\n", "memory/notes.md": b"remember: the garden gate opens at dawn\n" * 9,
        "memory/ﬀ.md": b"ligature", "memory/\U0001F33A.md": b"flower", "memory/ʻolelo.md": b"okina",
        "memory/secret.md": f"my key {FAKE_AWS}\n".encode(), "memory/scratch.tmp": b"x", "skills/haiku/SKILL.md": b"# haiku\nfive seven five\n",
        "tasks/today.md": b"- water the plants\n", "project-packs/example.org/facts.md": b"example.org opens at nine.\n" * 5,
        "project-packs/example.org/plus127.bin": bytes(range(127)), "project-packs/zero.org/placeholder.txt": b"",
        "project-packs/other.net/tasks.md": b"other.net: water the plants\n" * 7, ".env": b"FOO=bar\n", ".git/config": b"[core]\n",
        "scratch/log.txt": b"not on the allow list", "vault/keys.txt": b"kept out by the built-in list", "node_modules/x/index.js": b"x",
    }
    modes = {"core/run.sh": 0o755, "core/SOUL.md": 0o600, "memory/notes.md": 0o444, "core/exact64.bin": 0o666}
    for rel, content in files.items():
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(content)
        os.chmod(p, modes.get(rel, 0o644))
    os.symlink("SOUL.md", root / "core" / "link.md")
    os.symlink("/etc/hostname", root / "memory" / "abs-link")
    return root


def included_expected(src: Path, secret_excluded: bool = True) -> dict[str, tuple[str, int]]:
    """What both implementations must restore at ``full``: allowed, not denied, not symlink, not secret."""
    skip_prefix = (".git/", "scratch/", "vault/", "node_modules/")
    out = {}
    for rel, (h, mode) in tree_of(src).items():
        if rel.startswith(skip_prefix) or rel == ".env" or rel.endswith(".tmp") or rel == "memory/secret.md":
            continue
        out[unicodedata.normalize("NFC", rel)] = (h, (mode & 0o755) | 0o600)
    return out


COMMON_ARGS = ["--slug", "aria", "--name", "Aria", "--born", "2026-11-28", "--lineage", "shaka,sysadmin,aria", "--chunk-size", "64", "--on-secret", "exclude", "--deny", "**/*.tmp"]
PROBES = [
    {"id": "identity", "kind": "file-contains", "path": "core/SOUL.md", "needle": "Aria"},
    {"id": "lineage-leaf", "kind": "json-path", "path": "core/fork.json", "pointer": "/lineage/2", "equals": "aria"},
    {"id": "facts", "kind": "file-contains", "path": "project-packs/example.org/facts.md", "needle": "opens at nine"},
]


@pytest.fixture()
def kit(work) -> Kit:
    return Kit(work)


# ======================================================================================= Node-made → Python restores


def test_node_made_capsule_restores_in_python_all_wraps_all_hydrations(work, kit):
    (work / "probes.json").write_text(json.dumps(PROBES))
    p = node_cli("create", "--src", kit.src, "--out", work / "node-out", "--owner-key-file", kit.keys / "owner.key", "--ref-key-file", kit.keys / "ref.key",
                 *kit.node_recipient_args(), *COMMON_ARGS, "--probes-file", work / "probes.json", "--json")
    assert p.returncode == 0, p.stderr.decode()
    made = json.loads(p.stdout)
    cap = made["dir"]
    assert {"path": "memory/secret.md", "reason": "secret:aws-access-key", "action": "excluded"} in made["blocked"]

    sv = ohcap.verify_capsule(dir=cap, expected_owner_pub=kit.owner_pub)
    assert sv.ok and sv.trusted and sv.capsule_id == made["capsule_id"], sv.errors
    full_expected = included_expected(kit.src)
    for name, (cred, node_cred) in kit.creds().items():
        assert ohcap.verify_capsule(dir=cap, deep=cred, ref_key=kit.ref_key, expected_owner_pub=kit.owner_pub).ok, name
        for hydrate, extra in (("core", []), ("project", ["--project", "example.org"]), ("full", [])):
            label = f"{name}-{hydrate}"
            node_dest, py_dest = work / f"node-{label}", work / f"py-{label}"
            n = node_cli("restore", cap, "--dest", node_dest, "--hydrate", hydrate, *extra, *node_cred, "--owner-pub", kit.owner_pub, "--json")
            assert n.returncode == 0, n.stderr.decode()
            res = ohcap.restore_capsule(dir=cap, dest_dir=py_dest, recipient=cred, hydrate=hydrate, project="example.org" if hydrate == "project" else None,
                                        expected_owner_pub=kit.owner_pub)
            assert res.ok, res.report["failures"]
            # Python writes exactly what Node writes: same files, same bytes, same modes
            assert file_modes(py_dest) == file_modes(node_dest), label
            # and the same report (timestamps aside)
            assert norm_report(res.report) == norm_report(json.loads(n.stdout)["report"]), label
            assert norm_report(json.loads((py_dest / "restore-report.json").read_text())) == norm_report(json.loads((node_dest / "restore-report.json").read_text()))
            if hydrate == "full":
                assert file_modes(py_dest) == full_expected
            assert res.report["probes"] and all(p["ok"] for p in res.report["probes"])


def test_node_made_capsule_with_a_project_that_is_empty_and_an_empty_core(work, kit):
    root = work / "tiny"
    (root / "project-packs" / "z").mkdir(parents=True)
    (root / "project-packs" / "z" / "zero.txt").write_bytes(b"")
    (root / "core").mkdir()
    (root / "core" / "e").write_bytes(b"")
    p = node_cli("create", "--src", root, "--out", work / "o", "--owner-key-file", kit.keys / "owner.key", "--ref-key-file", kit.keys / "ref.key", "--recipient",
                 f"raw:dev:{kit.keys / 'raw.key'}", "--slug", "a", "--name", "A", "--born", "2026-11-28", "--json")
    assert p.returncode == 0, p.stderr.decode()
    d = json.loads(p.stdout)["dir"]
    assert ohcap.verify_capsule(dir=d, deep=ohcap.RawKey(kit.raw), expected_owner_pub=kit.owner_pub).ok
    res = ohcap.restore_capsule(dir=d, dest_dir=work / "d", recipient=ohcap.RawKey(kit.raw), hydrate="full", expected_owner_pub=kit.owner_pub)
    assert res.ok and sorted(tree_of(work / "d")) == ["core/e", "project-packs/z/zero.txt"]


def test_node_made_capsule_python_tamper_detection(work, kit):
    p = node_cli("create", "--src", kit.src, "--out", work / "o", "--owner-key-file", kit.keys / "owner.key", "--ref-key-file", kit.keys / "ref.key",
                 "--recipient", f"raw:dev:{kit.keys / 'raw.key'}", *COMMON_ARGS, "--json")
    d = Path(json.loads(p.stdout)["dir"])
    chunk = sorted((d / "chunks").iterdir())[3]
    data = bytearray(chunk.read_bytes())
    data[0] ^= 1
    chunk.write_bytes(bytes(data))
    assert "chunk-hash-mismatch" in ohcap.verify_capsule(dir=d, expected_owner_pub=kit.owner_pub).classes()
    res = ohcap.restore_capsule(dir=d, dest_dir=work / "dest", recipient=ohcap.RawKey(kit.raw), hydrate="full", expected_owner_pub=kit.owner_pub)
    assert res.report["failures"][0]["class"] in ("chunk-hash-mismatch",) and not (work / "dest").exists()


# ======================================================================================= Python-made → Node restores


def test_python_made_capsule_verifies_and_restores_in_node_all_nine(work, kit):
    res = ohcap.create_capsule(
        src_dir=kit.src, out_dir=work / "py-out", agent={"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": ["shaka", "sysadmin", "aria"]},
        policy={"allow": list(ohcap.DEFAULT_ALLOW), "deny": ["**/*.tmp"]}, recipients=kit.py_recipients(), owner_secret_key=kit.owner_secret, ref_key=kit.ref_key,
        probes=PROBES, chunk_size=64, on_secret="exclude",
    )
    cap = res.dir
    assert {"path": "memory/secret.md", "reason": "secret:aws-access-key", "action": "excluded"} in res.report["blocked"]

    v = node_cli("verify", cap, "--owner-pub", kit.owner_pub, "--json")
    assert v.returncode == 0, v.stdout.decode()
    assert json.loads(v.stdout) == {"ok": True, "capsule_id": res.capsule_id, "trusted": True, "deep": False, "sig_alg": "ed25519", "legacy": False, "errors": []}
    # no anchor at all: BOTH refuse (owner-untrusted), and neither says "trusted"
    refused = node_cli("verify", cap, "--json")
    assert refused.returncode == 1 and json.loads(refused.stdout)["trusted"] is False
    assert [e["class"] for e in json.loads(refused.stdout)["errors"]] == ["owner-untrusted"]
    assert ohcap.verify_capsule(dir=cap).classes() == {"owner-untrusted"}
    full_expected = included_expected(kit.src)
    for name, (cred, node_cred) in kit.creds().items():
        d = node_cli("verify", cap, "--deep", *node_cred, "--json", anchor=kit.owner_pub)
        assert d.returncode == 0 and json.loads(d.stdout)["ok"] and json.loads(d.stdout)["deep"], (name, d.stdout.decode())
        for hydrate, extra in (("core", []), ("project", ["--project", "example.org"]), ("full", [])):
            label = f"{name}-{hydrate}"
            node_dest, py_dest = work / f"node-{label}", work / f"py-{label}"
            n = node_cli("restore", cap, "--dest", node_dest, "--hydrate", hydrate, *extra, *node_cred, "--owner-pub", kit.owner_pub, "--json")
            assert n.returncode == 0, (label, n.stdout.decode()[-800:], n.stderr.decode())
            r = ohcap.restore_capsule(dir=cap, dest_dir=py_dest, recipient=cred, hydrate=hydrate, project="example.org" if hydrate == "project" else None, expected_owner_pub=kit.owner_pub)
            assert r.ok
            assert file_modes(node_dest) == file_modes(py_dest), label
            assert norm_report(json.loads(n.stdout)["report"]) == norm_report(r.report), label
            if hydrate == "full":
                assert file_modes(node_dest) == full_expected
            assert all(p["ok"] for p in json.loads(n.stdout)["report"]["probes"])


def test_python_made_capsule_wrong_credentials_in_node(work, kit):
    res = ohcap.create_capsule(src_dir=kit.src, out_dir=work / "o", agent={"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": []}, policy={"allow": ["core/**"]},
                               recipients=kit.py_recipients(), owner_secret_key=kit.owner_secret, ref_key=kit.ref_key)
    secret_file(work / "wrong.key", os.urandom(32).hex())
    n = node_cli("restore", res.dir, "--dest", work / "d", "--key-file", work / "wrong.key", "--json", anchor=kit.owner_pub)
    assert n.returncode == 1 and json.loads(n.stdout)["report"]["failures"][0]["class"] == "wrong-key" and not (work / "d").exists()
    other = b64u.encode(bytes(range(32)))
    n = node_cli("restore", res.dir, "--dest", work / "d2", "--key-file", kit.keys / "raw.key", "--owner-pub", other, "--json")
    assert json.loads(n.stdout)["report"]["failures"][0]["class"] == "owner-untrusted" and not (work / "d2").exists()


def test_python_made_chain_verifies_in_node(work, kit):
    mk = lambda **kw: ohcap.create_capsule(  # noqa: E731
        src_dir=kit.src, out_dir=work / "chain", agent={"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": []}, policy={"allow": ["core/**"]},
        recipients=[ohcap.RawRecipient("dev", kit.raw)], owner_secret_key=kit.owner_secret, ref_key=kit.ref_key, **kw)
    one = mk(now="2026-11-28T04:00:00Z")
    two = mk(seq=2, previous=one.capsule_id, now="2026-11-28T05:00:00Z")
    assert node_cli("verify", two.dir, "--previous", one.dir, anchor=kit.owner_pub).returncode == 0
    assert node_cli("verify", one.dir, "--previous", two.dir, anchor=kit.owner_pub).returncode == 1
    assert ohcap.verify_capsule(dir=two.dir, previous_dir=one.dir, expected_owner_pub=kit.owner_pub).ok


# ===================================== the two creators are byte-identical on the same inputs + random stream (fuzzed)

NAMES = ["a", "b.md", "Notes.md", "notes.md", "café.md", "café.md", "ﬀ.txt", "\U0001F33A.md", "ʻohana.md", "z", ".hidden", "x y.txt", "UPPER.TXT", "é.md", "é.md", "n.tmp", "ab.key", "id_rsa"]
DIRS = ["core", "core/sub", "memory", "memory/deep/er", "skills/s1", "tasks", "project-packs/p1", "project-packs/p2", "project-packs/été", "scratch", "other", ".git", "vault", "node_modules/m", "Core", "project-packs"]
SIZES = [0, 1, 15, 16, 63, 64, 65, 127, 128, 129, 200, 333]


def _fold(p: str) -> str:
    return unicodedata.normalize("NFC", unicodedata.normalize("NFC", p).lower())


def fuzz_tree(root: Path, rnd: random.Random, n_files: int) -> None:
    """A random synthetic tree. Case/Unicode collisions are avoided here (test_differential_collisions has its own)."""
    files: set[str] = set()
    file_folds: dict[str, str] = {}
    dir_folds: dict[str, str] = {}

    def collides(path: str) -> bool:
        nfc = unicodedata.normalize("NFC", path)
        parts = nfc.split("/")
        if _fold(nfc) in file_folds or _fold(nfc) in dir_folds:
            return True
        for k in range(1, len(parts)):
            d = "/".join(parts[:k])
            fd = _fold(d)
            if fd in file_folds or (fd in dir_folds and dir_folds[fd] != d):
                return True
        return False

    for _ in range(n_files):
        rel = f"{rnd.choice(DIRS)}/{rnd.choice(NAMES)}"
        nfc = unicodedata.normalize("NFC", rel)
        if collides(rel):
            continue
        on_disk = rel if rnd.random() < 0.3 else nfc  # sometimes keep the decomposed spelling on disk
        p = root / on_disk
        try:
            p.parent.mkdir(parents=True, exist_ok=True)
            body = bytes(rnd.randrange(256) for _ in range(rnd.choice(SIZES)))
            if rnd.random() < 0.08:
                body = f"my key {FAKE_AWS}\n".encode() + body
            p.write_bytes(body)
            os.chmod(p, rnd.choice([0o644, 0o755, 0o600, 0o444, 0o666, 0o700]))
        except (FileExistsError, NotADirectoryError, IsADirectoryError):
            continue
        files.add(nfc)
        file_folds[_fold(nfc)] = nfc
        parts = nfc.split("/")
        for k in range(1, len(parts)):
            d = "/".join(parts[:k])
            dir_folds[_fold(d)] = d
    for _ in range(rnd.randrange(3)):
        try:
            os.symlink("target", root / rnd.choice(["core", "memory"]) / f"link{rnd.randrange(99)}")
        except (FileExistsError, FileNotFoundError):
            pass


def has_case_or_unicode_collision(root: Path) -> bool:
    seen: dict[str, str] = {}
    for p in root.rglob("*"):
        rel = unicodedata.normalize("NFC", p.relative_to(root).as_posix())
        f = _fold(rel)
        if f in seen and seen[f] != rel:
            return True
        seen[f] = rel
    return False


def both_create(work: Path, src: Path, label: str, *, policy, recipients_py, recipients_node, chunk_size, on_secret, seed_hex, probes=None, growth=None, seq=1, previous=None, now="2026-11-28T04:00:00Z",
                agent_over=None):
    owner_seed, ref_key = CROSS_OWNER_SEED, hashlib.sha256(b"cross/ref").digest()
    agent = {"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": ["shaka", "aria"], **(agent_over or {})}
    rng = Sha256CtrRng(seed_hex)
    try:
        py = ohcap.create_capsule(src_dir=src, out_dir=work / f"py-{label}", agent=agent, policy=policy, recipients=recipients_py, owner_secret_key=owner_seed, ref_key=ref_key,
                                  seq=seq, previous=previous, growth=growth or [], probes=probes or [], now=now, chunk_size=chunk_size, on_secret=on_secret, rng=rng)
        py_out = {"ok": True, "capsule_id": py.capsule_id, "dir": py.dir, "report": py.report, "draws": rng.draws}
    except ohcap.CapsuleError as e:
        py_out = {"ok": False, "error": {"class": e.cls, "findings": e.findings}, "draws": rng.draws}
    nd = node_driver({"op": "create", "srcDir": str(src), "outDir": str(work / f"node-{label}"), "agent": agent, "policy": policy, "recipients": recipients_node,
                      "ownerSeedHex": owner_seed.hex(), "refKeyHex": ref_key.hex(), "seq": seq, "previous": previous, "growth": growth or [], "probes": probes or [],
                      "now": now, "chunkSize": chunk_size, "onSecret": on_secret, "seedHex": seed_hex})
    return py_out, nd


def assert_same_capsule_bytes(py_out: dict, nd: dict, label: str) -> None:
    assert py_out["ok"] == nd["ok"], (label, py_out.get("error"), nd.get("error"))
    if not py_out["ok"]:
        assert py_out["error"]["class"] == nd["error"]["class"], (label, py_out["error"], nd["error"])
        if py_out["error"]["class"] == "secrets-found":
            norm = lambda fs: sorted((f["path"], f["rule"], f["line"]) for f in fs)  # noqa: E731
            assert norm(py_out["error"]["findings"]) == norm(nd["error"]["findings"]), label
        return
    assert py_out["capsule_id"] == nd["capsule_id"], label
    a, b = Path(py_out["dir"]), Path(nd["dir"])
    for name in ("capsule.json", "capsule.sig", "manifest.enc"):
        assert (a / name).read_bytes() == (b / name).read_bytes(), (label, name)
    assert {p.name: p.read_bytes() for p in (a / "chunks").iterdir()} == {p.name: p.read_bytes() for p in (b / "chunks").iterdir()}, label
    assert py_out["report"]["included"] == nd["report"]["included"], label
    assert py_out["report"]["blocked"] == nd["report"]["blocked"], label
    assert py_out["report"]["chunks"] == nd["report"]["chunks"] and py_out["report"]["warnings"] == nd["report"]["warnings"], label
    assert py_out["draws"] == nd["draws"], (label, "the same randomness was drawn, in the same order")


def test_differential_create_is_byte_identical_on_the_rich_tree_and_the_vector_tree(work, kit):
    owner_pub_unused = kit.rec_pub
    rec_py = [ohcap.RawRecipient("dev", kit.raw), ohcap.X25519Recipient("rec", owner_pub_unused), ohcap.PassphraseRecipient("pw", "päss ʻohana ✓")]
    rec_node = [{"type": "raw", "kid": "dev", "keyHex": kit.raw.hex()}, {"type": "x25519", "kid": "rec", "publicKey": owner_pub_unused}, {"type": "passphrase", "kid": "pw", "passphrase": "päss ʻohana ✓"}]
    for label, kw in {
        "default": dict(policy={"allow": list(ohcap.DEFAULT_ALLOW), "deny": ["**/*.tmp"]}, on_secret="exclude", chunk_size=64),
        "no-deny-key-bigchunks": dict(policy={"allow": list(ohcap.DEFAULT_ALLOW)}, on_secret="exclude", chunk_size=262144),
        "allow-all": dict(policy={"allow": ["**"], "deny": []}, on_secret="exclude", chunk_size=100),
        "fail-on-secret": dict(policy={"allow": list(ohcap.DEFAULT_ALLOW)}, on_secret="fail", chunk_size=64),
        "minimum-chunk": dict(policy={"allow": ["core/**", "project-packs/**"], "deny": ["core/exact64.bin"]}, on_secret="exclude", chunk_size=16),
    }.items():
        py_out, nd = both_create(work, kit.src, label, recipients_py=rec_py, recipients_node=rec_node, seed_hex=hashlib.sha256(label.encode()).hexdigest(), probes=PROBES, **kw)
        assert_same_capsule_bytes(py_out, nd, label)


@pytest.mark.parametrize("seed", range(24))
def test_differential_create_on_fuzzed_trees(work, seed):
    rnd = random.Random(seed * 7919 + 1)
    src = work / "src"
    src.mkdir()
    fuzz_tree(src, rnd, rnd.randrange(8, 40))
    if has_case_or_unicode_collision(src):
        pytest.skip("fuzz tree produced a case/Unicode collision (covered by test_differential_collisions)")
    rec_py = [ohcap.RawRecipient("dev", bytes([seed + 1]) * 32)]
    rec_node = [{"type": "raw", "kid": "dev", "keyHex": (bytes([seed + 1]) * 32).hex()}]
    policy = rnd.choice([{"allow": list(ohcap.DEFAULT_ALLOW)}, {"allow": ["**"], "deny": ["**/*.tmp", "other/**"]}, {"allow": ["core/**", "memory/**"], "deny": ["memory/deep/**"]},
                         {"allow": ["**/*.md", "project-packs/**"], "deny": ["**/n.*"]}])
    py_out, nd = both_create(work, src, f"fuzz{seed}", policy=policy, recipients_py=rec_py, recipients_node=rec_node, chunk_size=rnd.choice([16, 64, 100, 4096]),
                             on_secret=rnd.choice(["exclude", "exclude", "exclude", "fail"]), seed_hex=hashlib.sha256(f"fuzz{seed}".encode()).hexdigest())
    assert_same_capsule_bytes(py_out, nd, f"fuzz{seed}")


def test_differential_collisions_and_nothing_to_capsule(work):
    cases = {
        "case": {"memory/Readme.md": b"a", "memory/readme.md": b"b"},
        "dir-case": {"memory/Dir/x": b"a", "memory/dir/y": b"b"},
        "file-dir": {"memory/x": b"a", "memory/X/y": b"b"},
        "nfc-nfd": {"memory/café.md": b"a", "memory/café.md": b"b"},
        "nothing": {"scratch/x": b"a"},
        "only-secrets": {"memory/s.md": f"{FAKE_AWS}\n".encode()},
    }
    for label, files in cases.items():
        src = work / f"src-{label}"
        for rel, data in files.items():
            (src / rel).parent.mkdir(parents=True, exist_ok=True)
            (src / rel).write_bytes(data)
        py_out, nd = both_create(work, src, label, policy={"allow": list(ohcap.DEFAULT_ALLOW)}, recipients_py=[ohcap.RawRecipient("d", bytes(32))],
                                 recipients_node=[{"type": "raw", "kid": "d", "keyHex": bytes(32).hex()}], chunk_size=64, on_secret="exclude" if label == "only-secrets" else "fail",
                                 seed_hex="aa" * 32)
        assert not py_out["ok"] and not nd["ok"], label
        assert py_out["error"]["class"] == nd["error"]["class"] == {"case": "path-collision", "dir-case": "path-collision", "file-dir": "path-collision", "nfc-nfd": "path-collision",
                                                                    "nothing": "nothing-to-capsule", "only-secrets": "nothing-to-capsule"}[label], (label, py_out["error"], nd["error"])


def test_differential_not_allowed_listing_limit(work):
    src = work / "src"
    (src / "core").mkdir(parents=True)
    (src / "core" / "ok.md").write_text("ok")
    for i in range(2012):
        d = src / f"junk{i % 7}"
        d.mkdir(exist_ok=True)
        (d / f"f{i:04d}").write_text("")
    py_out, nd = both_create(work, src, "limit", policy={"allow": list(ohcap.DEFAULT_ALLOW)}, recipients_py=[ohcap.RawRecipient("d", bytes(32))],
                             recipients_node=[{"type": "raw", "kid": "d", "keyHex": bytes(32).hex()}], chunk_size=64, on_secret="fail", seed_hex="bb" * 32)
    assert_same_capsule_bytes(py_out, nd, "limit")


def test_differential_unsafe_names(work):
    src = work / "src"
    (src / "core").mkdir(parents=True)
    (src / "core" / "ok.md").write_text("ok")
    mem = src / "memory"
    mem.mkdir()
    for name in ("ctl\nname", "back\\slash", "bidi‮name", "esc\x1bseq", "del\x7f", "c1\x85x", "tab\tname", "nul-free-but-odd ​ zwsp", "C:drive", "ok-é.md"):
        (mem / name).write_text("x")
    (mem / os.fsdecode(b"bad-\xff-utf8")).write_text("x")
    d = mem / "ba\\d-dir"
    d.mkdir()
    (d / "f").write_text("x")
    py_out, nd = both_create(work, src, "unsafe", policy={"allow": list(ohcap.DEFAULT_ALLOW)}, recipients_py=[ohcap.RawRecipient("d", bytes(32))],
                             recipients_node=[{"type": "raw", "kid": "d", "keyHex": bytes(32).hex()}], chunk_size=64, on_secret="fail", seed_hex="cc" * 32)
    assert py_out["ok"] and nd["ok"]
    assert [i["path"] for i in py_out["report"]["included"]] == [i["path"] for i in nd["report"]["included"]]
    py_b = {b["path"]: b["reason"] for b in py_out["report"]["blocked"]}
    nd_b = {b["path"]: b["reason"] for b in nd["report"]["blocked"]}
    assert set(py_b) == set(nd_b), (sorted(set(py_b) ^ set(nd_b)), py_b, nd_b)
    assert {k: v.split(":")[0] for k, v in py_b.items()} == {k: v.split(":")[0] for k, v in nd_b.items()}
    assert py_b == nd_b, {k: (py_b[k], nd_b[k]) for k in py_b if py_b[k] != nd_b[k]}
    assert_same_capsule_bytes(py_out, nd, "unsafe")


# ======================================================================================== tamper: same classes, both ways


def tamper_ops(cap: Path) -> list[tuple[str, callable]]:
    chunks = sorted((cap / "chunks").iterdir())
    names = [p.name for p in chunks]
    ops: list[tuple[str, callable]] = []

    def flip(file: str, idx: int, mask: int = 1):
        def f(root: Path):
            p = root / file
            b = bytearray(p.read_bytes())
            b[idx % len(b)] ^= mask
            p.write_bytes(bytes(b))
        return f

    for idx in (0, 7, 40, 100, 300):
        ops.append((f"header-flip-{idx}", flip("capsule.json", idx)))
    for idx in (0, 20, 85):
        ops.append((f"sig-flip-{idx}", flip("capsule.sig", idx)))
    ops.append(("sig-flip-last-char-trailing-bits", flip("capsule.sig", 85, 1)))
    for idx in (0, 11, 12, 50, -1):
        ops.append((f"manifest-flip-{idx}", flip("manifest.enc", idx)))
    for k in (0, len(names) // 2, len(names) - 1):
        for idx in (0, 20, -1):
            ops.append((f"chunk{k}-flip-{idx}", flip(f"chunks/{names[k]}", idx)))
    ops.append(("chunk-swap", lambda r: (lambda a, b: ((r / "chunks" / names[0]).write_bytes(b), (r / "chunks" / names[1]).write_bytes(a)))((r / "chunks" / names[0]).read_bytes(), (r / "chunks" / names[1]).read_bytes())))
    ops.append(("chunk-delete-first", lambda r: (r / "chunks" / names[0]).unlink()))
    ops.append(("chunk-delete-last", lambda r: (r / "chunks" / names[-1]).unlink()))
    ops.append(("chunk-truncate", lambda r: (r / "chunks" / names[2]).write_bytes((r / "chunks" / names[2]).read_bytes()[:-3])))
    ops.append(("chunk-append", lambda r: open(r / "chunks" / names[2], "ab").write(b"x")))
    ops.append(("chunk-emptied", lambda r: (r / "chunks" / names[1]).write_bytes(b"")))
    ops.append(("delete-header", lambda r: (r / "capsule.json").unlink()))
    ops.append(("delete-sig", lambda r: (r / "capsule.sig").unlink()))
    ops.append(("delete-manifest", lambda r: (r / "manifest.enc").unlink()))
    ops.append(("sig-newline", lambda r: open(r / "capsule.sig", "ab").write(b"\n")))
    ops.append(("sig-short", lambda r: (r / "capsule.sig").write_bytes((r / "capsule.sig").read_bytes()[:-1])))
    ops.append(("sig-padded", lambda r: open(r / "capsule.sig", "ab").write(b"==")))
    ops.append(("sig-zeros", lambda r: (r / "capsule.sig").write_bytes(b"A" * 86)))
    ops.append(("header-pretty", lambda r: (r / "capsule.json").write_text(json.dumps(json.loads((r / "capsule.json").read_text()), indent=1))))
    ops.append(("header-newline", lambda r: open(r / "capsule.json", "ab").write(b"\n")))
    ops.append(("header-truncated", lambda r: (r / "capsule.json").write_bytes((r / "capsule.json").read_bytes()[:-5])))
    ops.append(("header-bom", lambda r: (r / "capsule.json").write_bytes(b"\xef\xbb\xbf" + (r / "capsule.json").read_bytes())))
    ops.append(("header-spec-future", lambda r: (r / "capsule.json").write_text((r / "capsule.json").read_text().replace("ohana-capsule/0.1", "ohana-capsule/0.2"))))
    ops.append(("header-suite", lambda r: (r / "capsule.json").write_text((r / "capsule.json").read_text().replace('"suite":"oc1"', '"suite":"oc9"'))))
    ops.append(("stray-root-file", lambda r: (r / "notes.txt").write_text("hello")))
    ops.append(("stray-chunk-file", lambda r: (r / "chunks" / "notes.txt").write_text("hello")))
    ops.append(("stray-valid-chunk-name", lambda r: (r / "chunks" / ("c" * 64 + ".chunk")).write_bytes(b"junk")))
    ops.append(("stray-dir", lambda r: (r / "extra").mkdir()))
    ops.append(("duplicate-chunk-under-another-name", lambda r: (r / "chunks" / ("d" * 64 + ".chunk")).write_bytes((r / "chunks" / names[0]).read_bytes())))
    ops.append(("symlinked-chunk", lambda r: ((r / "chunks" / names[1]).unlink(), os.symlink(r / "chunks" / names[0], r / "chunks" / names[1]))))
    # CAP-14: `chunks/` itself a link (to a real directory elsewhere inside, or outside, the capsule): a reader never follows a link below the capsule directory
    ops.append(("chunks-dir-is-a-symlink-to-a-sibling", lambda r: (shutil.move(str(r / "chunks"), str(r / "chunks-real")), os.symlink("chunks-real", r / "chunks"))))
    # CAP-11/14 (X-A11): a link, a directory or a FIFO in place of one of the three top-level objects is `source-unreadable` + `unexpected-entry` from verify, never an exception, never
    # `manifest-missing`, and never a wait (a FIFO opened for reading would block for ever)
    def replace_with(name, kind):
        def op(r):
            (r / name).rename(r / (name + ".real"))
            if kind == "symlink":
                os.symlink(name + ".real", r / name)
            elif kind == "directory":
                (r / name).mkdir()
            else:
                os.mkfifo(r / name)
        return op

    for obj in ("capsule.json", "capsule.sig", "manifest.enc"):
        for kind in ("symlink", "directory", "fifo"):
            ops.append((f"{obj}-is-a-{kind}", replace_with(obj, kind)))
    ops.append(("chunks-dir-is-a-symlink-outside", lambda r: (shutil.move(str(r / "chunks"), str(r.parent / (r.name + "-chunks-elsewhere"))), os.symlink(r.parent / (r.name + "-chunks-elsewhere"), r / "chunks"))))
    ops.append(("rename-flip-trick", lambda r: (lambda p: (lambda data: (p.unlink(), (r / "chunks" / (hashlib.sha256(data).hexdigest() + ".chunk")).write_bytes(data)))(bytes([p.read_bytes()[0] ^ 1]) + p.read_bytes()[1:]))(r / "chunks" / names[0])))
    ops.append(("nothing", lambda r: None))
    return ops


def node_judge(dirs: list[Path], key: bytes, base: Path, anchor: str | None = None, allow: bool = False) -> list[dict]:
    """Node's verdicts for many capsule directories in ONE process under one trust setting: shallow-verify classes and ``trusted``, deep-verify
    classes, header inspection, the first failure of a full restore with the raw ``key``, and the tree it wrote (``None`` when nothing was written)."""
    base.mkdir(parents=True, exist_ok=True)
    return node_driver({"op": "judge", "dirs": [str(d) for d in dirs], "keyHex": key.hex(), "destBase": str(base), "ownerPub": anchor, "allowUntrusted": allow})


def py_judge(cap: Path, key: bytes, dest: Path, anchor: str | None = None, allow: bool = False) -> dict:
    kw = dict(expected_owner_pub=anchor, allow_untrusted=allow)
    v = ohcap.verify_capsule(dir=cap, **kw)
    r = ohcap.restore_capsule(dir=cap, dest_dir=dest, recipient=ohcap.RawKey(key), hydrate="full", **kw)
    tree = {k: [h, m] for k, (h, m) in tree_of(dest).items()} if dest.exists() else None
    deep = ohcap.verify_capsule(dir=cap, deep=ohcap.RawKey(key), **kw)
    insp = ohcap.inspect_capsule_header(dir=cap, **kw)
    return {
        "verify": sorted(v.classes()), "trusted": v.trusted, "deep": sorted(deep.classes()), "inspect": sorted({e["class"] for e in insp["errors"]}), "inspect_trusted": insp["trusted"],
        "restore": r.report["failures"][0]["class"] if r.report["failures"] else None, "ok": r.ok, "restore_trusted": r.trusted, "owner_trusted": r.report["owner_trusted"], "tree": tree,
    }


def disagreements_of(labels: list[str], dirs: list[Path], key: bytes, work: Path, *, anchor: str | None, allow: bool = False, compare_verify: bool = True,
                     compare_deep: bool = False, compare_trust: bool = False) -> list[tuple]:
    """Where do Python and Node differ on these capsules? ``anchor`` is the owner key both are told to expect (``None`` = none), ``allow`` the opt-out."""
    nodes = node_judge(dirs, key, work / "node-dest", anchor, allow)
    bad = []
    for i, (label, cap) in enumerate(zip(labels, dirs)):
        py = py_judge(cap, key, work / "py-dest" / f"p{i}", anchor, allow)
        nd = nodes[i]
        # (the reference stops a deep verify after failed shallow checks and says so with a pseudo-class, `deep-skipped`, that is not in
        # §13.8; ohcap carries on and reports what else it finds — so deep class sets are compared only where the reference went deep)
        deep_comparable = compare_deep and "deep-skipped" not in nd["deep"]
        keys = ("restore", *(("verify",) if compare_verify else ()), *(("deep",) if deep_comparable else ()),
                *(("trusted", "inspect", "inspect_trusted", "restore_trusted", "owner_trusted") if compare_trust else ()))
        if any(py[k] != nd[k] for k in keys) or py["tree"] != nd["tree"]:
            bad.append((label, {k: (py[k], nd[k]) for k in keys if py[k] != nd[k]} or "trees differ"))
    return bad


def test_tamper_classes_agree_between_the_two_implementations(work, kit):
    res = ohcap.create_capsule(src_dir=kit.src, out_dir=work / "base-out", agent={"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": []},
                               policy={"allow": list(ohcap.DEFAULT_ALLOW), "deny": ["**/*.tmp"]}, recipients=[ohcap.RawRecipient("dev", kit.raw)],
                               owner_secret_key=kit.owner_secret, ref_key=kit.ref_key, chunk_size=64, on_secret="exclude")
    base = Path(res.dir)
    ops = tamper_ops(base)
    assert len(ops) >= 57
    labels, dirs = [], []
    for i, (name, op) in enumerate(ops):
        cap = work / "tampered" / f"t{i}"
        shutil.copytree(base, cap, symlinks=True)
        op(cap)
        labels.append(name)
        dirs.append(cap)
    bad = disagreements_of(labels, dirs, kit.raw, work, anchor=kit.owner_pub)
    assert bad == [], "\n".join(map(str, bad))


def test_random_bit_flips_agree(work, kit):
    res = ohcap.create_capsule(src_dir=kit.src, out_dir=work / "base-out", agent={"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": []},
                               policy={"allow": list(ohcap.DEFAULT_ALLOW)}, recipients=[ohcap.RawRecipient("dev", kit.raw)], owner_secret_key=kit.owner_secret,
                               ref_key=kit.ref_key, chunk_size=64, on_secret="exclude")
    base = Path(res.dir)
    rnd = random.Random(424242)
    files = [p for p in sorted(base.rglob("*")) if p.is_file()]
    labels, dirs = [], []
    for i in range(240):
        cap = work / "flipped" / f"f{i}"
        shutil.copytree(base, cap)
        target = rnd.choice(files).relative_to(base)
        data = bytearray((cap / target).read_bytes())
        data[rnd.randrange(len(data))] ^= 1 << rnd.randrange(8)
        (cap / target).write_bytes(bytes(data))
        labels.append(str(target)[:24])
        dirs.append(cap)
    bad = disagreements_of(labels, dirs, kit.raw, work, anchor=kit.owner_pub)
    assert bad == [], "\n".join(map(str, bad))


# ======================================================================================== canonical JSON and the scan


def random_doc(rnd: random.Random, depth: int = 0):
    t = rnd.randrange(7 if depth < 4 else 4)
    alphabet = ["a", "B", "\n", '"', "\\", "é", "\U0001F33A", " ", "/", "\x01", "\x7f", " ", "0", "-", "ﬀ", "\t", "\x1f", " "]
    if t == 0:
        return None
    if t == 1:
        return rnd.choice([True, False])
    if t == 2:
        return rnd.choice([0, 1, -1, 9007199254740992, -9007199254740992, rnd.randint(-(2**53), 2**53), rnd.randint(-1000, 1000)])
    if t == 3:
        return "".join(rnd.choice(alphabet) for _ in range(rnd.randrange(8)))
    if t in (4, 5):
        return [random_doc(rnd, depth + 1) for _ in range(rnd.randrange(4))]
    return {"".join(rnd.choice("abcXYZ_-.0 \"\\") for _ in range(rnd.randrange(1, 5))): random_doc(rnd, depth + 1) for _ in range(rnd.randrange(4))}


def test_canonical_json_agrees_on_random_documents():
    rnd = random.Random(31337)
    docs = [random_doc(rnd) for _ in range(600)]
    texts = [json.dumps(d, ensure_ascii=rnd.random() < 0.5) for d in docs]
    nodes = node_driver({"op": "canonicalize", "docs": texts})
    for d, t, n in zip(docs, texts, nodes):
        assert "hex" in n, (t, n)
        assert ohcap.canonicalize(d).hex() == n["hex"], t


def test_the_strict_parsers_agree_on_awkward_json():
    """Same bytes in, same canonical form — or the same refusal — out of ohcap.parse_strict and capsule-core's parseStrict."""
    texts: list[bytes] = [
        b'{"a":1}', b' {"b" : [1, 2 ,3 ] , "a" : null } ', b'{"a":1,"a":2}', b"[1.5]", b"[1.0]", b"[1e2]", b"[1E2]", b"[-0]", b"[0]", b"[01]", b"[1,]", b"[,1]", b"{,}", b"[NaN]", b"[Infinity]",
        b"[9007199254740992]", b"[9007199254740993]", b"[-9007199254740992]", b"[-9007199254740993]", b"[" + b"9" * 400 + b"]", b'{"caf\xc3\xa9":1}', b'{"\\u00e9":1}', b'{"a":"\xc3\xa9"}',
        b'{"a":"\\u00e9"}', b'"\\ud83c\\udf3a"', b'"\\ud83c"', b'"\\udf3a"', b'"\\ud83cx"', b'"\\u0000"', b"\"\x00\"", b"\"\t\"", b'"\\t"', b'"\\/"', b'"\\x"', b'"\xff"', b'"\xc3("',
        b"\xef\xbb\xbf{}", b"\xff\xfe{\x00}\x00", b"{} ", b"{}\n", b"{}{}", b"", b" ", b"\t[]", b"[]x", b"nul", b"null", b"true", b"false", b"tru", b'""', b'"a', b"'a'", b"[1 2]", b"{\"a\" 1}", b'{"a":1,}',
        b'{"__proto__":{"x":1}}', b'{"constructor":1}', b"[" * 64 + b"]" * 64, b"[" * 65 + b"]" * 65, b"[" * 5000 + b"]" * 5000, b'{"a":{"b":{"c":[1,{"d":"e"}]}}}',
        b'["\xe2\x80\xa8"]', b'["\xf0\x9f\x8c\xba"]', b'["\\u2028"]', b'{"b":1,"a":2}', b'{"a":1}\x00', b"\x00{}", b"1", b'"x"', b"-1", b"-", b"+1", b"1.", b".5", b"0x10", b"[1]]",
    ]
    nodes = node_driver({"op": "parse", "hexes": [t.hex() for t in texts]})
    diffs = []
    for text, n in zip(texts, nodes):
        try:
            py = {"hex": ohcap.canonicalize(ohcap.parse_strict(text)).hex()}
        except ohcap.CapsuleError as e:
            py = {"error": e.cls}
        if ("hex" in py) != ("hex" in n) or py.get("hex") != n.get("hex"):
            diffs.append((text[:40], py, n))
    assert diffs == [], "\n" + "\n".join(map(str, diffs))
    assert sum("hex" in n for n in nodes) > 10 and sum("error" in n for n in nodes) > 25, "the corpus exercises both outcomes"


def _scan_pairs(findings, required=None) -> list[tuple[str, int]]:
    required = set(ohcap.RULE_IDS) if required is None else required
    return sorted({(f["rule"], f["line"]) for f in findings if f["rule"] in required})


def test_secret_scan_agrees_on_the_corpus_and_on_fragment_fuzz():
    """The 128-case corpus — as BYTES, in its four encodings (UTF-8, UTF-16 with and without a BOM, Latin-1) — and 700 random strings of fragments: the same rules on the same lines."""
    from test_scanner import encoded

    corpus = json.loads(SECRETS_PATH.read_text(encoding="utf-8"))["cases"]
    blobs = [encoded(c) for c in corpus]
    assert len(blobs) >= 128 and {c.get("encoding") for c in corpus} >= {None, "utf16le", "utf16be", "utf16le-bom", "latin1"}
    rnd = random.Random(2718)
    frags = ["AKIA" + "ABCDEFGHIJKLMNOP", "ghp_" + "a1" * 18, "0x" + "ab12" * 16, "seed: ", "mnemonic ", "TOKEN=", "API_KEY = ", "export PASSWORD=", "x" * 12, "\n", "\r\n", "\r", " ", "-----BEGIN " + "PRIVATE KEY-----",
             "moon sun ", "https://u:" + "pw1234@h/", "tx: ", "hash ", "private_key = ", "sk-ant-" + "a" * 24, "eyJ" + "a" * 10 + "." + "eyJ" + "b" * 10 + "." + "c" * 10, "<token>", "${X}", "changeme", "12345", "your-key", "~/x",
             "DB_PASS=", "secret: ", "A1b2C3d4A1b2C3d4", RECOVERY_KEY, "raw key = ", "0f1e2d3c" * 8, "1. ", "[\"moon\",\"sun\"]"]
    texts = ["".join(rnd.choice(frags) for _ in range(rnd.randrange(1, 12))) for _ in range(700)]
    nodes_bytes = node_driver({"op": "scanbytes", "hexes": [b.hex() for b in blobs]})
    nodes_text = node_driver({"op": "scan", "texts": texts})
    diffs = [(corpus[i]["id"], _scan_pairs(ohcap.scan_for_secrets(b)), _scan_pairs(n)) for i, (b, n) in enumerate(zip(blobs, nodes_bytes)) if _scan_pairs(ohcap.scan_for_secrets(b)) != _scan_pairs(n)]
    diffs += [(t[:80], _scan_pairs(ohcap.scan_for_secrets(t)), _scan_pairs(n)) for t, n in zip(texts, nodes_text) if _scan_pairs(ohcap.scan_for_secrets(t)) != _scan_pairs(n)]
    assert not diffs, f"{len(diffs)} disagreements, first: {diffs[:3]}"


@pytest.mark.parametrize("seed", [101, 102, 103, 104])
def test_secret_scan_agrees_on_structured_input_CAP_3(seed):
    """CAP-3: environment assignments (names that do and do not qualify × placeholders × quoting), ``key: value`` fields, labelled 64-hex, seed phrases in every shape people
    write them (lists, JSON arrays, blank lines, a note after the words), the recovery key with every separator, mixed CR / LF / CRLF: the same rules on the same lines."""
    from helpers import scanfuzz

    texts = scanfuzz.texts(seed, 1500)
    nodes = node_driver({"op": "scan", "texts": texts})
    diffs = [(t[:200], _scan_pairs(ohcap.scan_for_secrets(t)), _scan_pairs(n)) for t, n in zip(texts, nodes) if _scan_pairs(ohcap.scan_for_secrets(t)) != _scan_pairs(n)]
    assert not diffs, f"{len(diffs)} of {len(texts)} disagree, first: {diffs[:2]}"


def test_secret_scan_agrees_on_every_name_and_value_of_the_env_and_kv_rules_CAP_3():
    """The cross product, not a sample: every environment NAME × every VALUE (plain and ``export``-ed), every ``key:`` name × value (JSON, YAML, inline)."""
    from helpers import scanfuzz as F

    texts = []
    for name in F.NAMES:
        for value in F.VALUES:
            texts += [f"{name}={value}", f"export {name} = {value}\n"]
    for name in F.KNAMES:
        for value in F.KV_VALUES:
            texts += ['{"' + name + '": "' + value + '"}', name + ": " + value, "  " + name + ":" + value + ",x"]
    nodes = node_driver({"op": "scan", "texts": texts})
    diffs = [(t[:120], _scan_pairs(ohcap.scan_for_secrets(t)), _scan_pairs(n)) for t, n in zip(texts, nodes) if _scan_pairs(ohcap.scan_for_secrets(t)) != _scan_pairs(n)]
    assert len(texts) > 10_000 and not diffs, f"{len(diffs)} of {len(texts)} disagree, first: {diffs[:3]}"


def test_secret_scan_decoding_agrees_every_reading_counts():
    """Decoding (§9, vectors README §2): the scan is the UNION of the readings — after one leading byte-order mark is dropped: UTF-8 (Latin-1 when invalid), Latin-1 too when the
    UTF-8 text is not ASCII, UTF-16LE and UTF-16BE when a NUL is there — and a BOM, a NUL pattern or a file head in front of ASCII hides nothing. The same findings from both
    implementations for every kind of head, no exception: this test used to allow ohcap to find MORE where the reference read one way (SPEC-NOTES X-B5, closed by X-A9)."""
    rnd = random.Random(5)
    samples = ["AKIA" + "ABCDEFGHIJKLMNOP", "ghp_" + "a1" * 18, "PASS" + "WORD=hunter2fake", "api_" + "key: A1b2C3d4A1b2C3d4", "DB_" + "PASS=p\u00e0ssw0rd-fake", "export DB_" + "PASS=FAKE0000FAKE",
               "private key 0x" + "ab12" * 16, "seed: " + " ".join(["moon", "sun"] * 6), RECOVERY_KEY, "-----BEGIN " + "PRIVATE KEY-----", "nothing here \u00e9\u00e8", "caf\u00e9 = 1", "just some notes",
               '{"session_ref":"' + "0f1e2d3c" * 8 + '"}']
    makers = {
        "utf8": lambda b: b, "utf8-bom": lambda b: b"\xef\xbb\xbf" + b, "utf8-bom-then-invalid": lambda b: b"\xef\xbb\xbf" + b + b"\xff", "invalid-utf8": lambda b: b + bytes([0xC3, 0x28, 0xFF]),
        "bom-ascii-le": lambda b: b"\xff\xfe" + b, "bom-ascii-be": lambda b: b"\xfe\xff" + b, "nul-head": lambda b: b"a\x00" * 4200 + b, "stray-nul": lambda b: b"x\n\x00\n" + b,
        "latin1-binary": lambda b: b + b"\x80\xff\x00q\x00q", "two-boms": lambda b: b"\xff\xfe\xff\xfe" + b, "odd-length-nul": lambda b: b + b"\x00",
    }
    encoders = {
        "utf16le": lambda s: s.encode("utf-16-le"), "utf16be": lambda s: s.encode("utf-16-be"), "utf16le-bom": lambda s: b"\xff\xfe" + s.encode("utf-16-le"), "utf16be-bom": lambda s: b"\xfe\xff" + s.encode("utf-16-be"),
        "utf16le-odd": lambda s: s.encode("utf-16-le") + b"x", "latin1": lambda s: s.encode("latin-1", "replace"),
    }
    cases = []
    for _ in range(900):
        text = rnd.choice(["\n", "\r\n", "\r"]).join(rnd.choice(samples) for _ in range(rnd.randrange(1, 4))) + rnd.choice(["", "\n"])
        kind = rnd.choice(list(makers) + list(encoders))
        cases.append((kind, makers[kind](text.encode()) if kind in makers else encoders[kind](text)))
    nodes = node_driver({"op": "scanbytes", "hexes": [d.hex() for _, d in cases]})
    for (kind, data), n in zip(cases, nodes):
        assert _scan_pairs(ohcap.scan_for_secrets(data)) == _scan_pairs(n), (kind, data[:60])
    # the reason for the union, stated plainly: a few bytes in front of a text do not hide its secret — in EITHER implementation
    key = ("AKIA" + "ABCDEFGHIJKLMNOP").encode()
    env = ("DB_" + "PASS=FAKE0000FAKE\n").encode()
    heads = [b"\xff\xfe" + key, b"\xfe\xff" + key, b"a\x00" * 4200 + key, b"\xef\xbb\xbf" + env]
    got = node_driver({"op": "scanbytes", "hexes": [h.hex() for h in heads]})
    for h, n in zip(heads, got):
        assert [f["rule"] for f in ohcap.scan_for_secrets(h)] == [f["rule"] for f in n] != [], h[:8]


def test_secret_scan_stops_a_rule_after_1000_findings_like_the_reference():
    """Spec §9 lets a scanner stop a rule after 1000 findings in one reading; the reference does, and so does ohcap — the FIRST 1000 matches of each rule in text order, counted AFTER
    the placeholder filters (a thousand benign look-alikes do not hide a real value behind them), per reading. Memory and time stay bounded on a file of nothing but keys."""
    key = "AKIA" + "ABCDEFGHIJKLMNOP"
    other = "AKIA" + "ABCDEFGHIJKLMNOQ"
    h64 = "0f1e2d3c" * 8
    texts = {
        "aws 999": "\n".join(f"k{i} {key}" for i in range(999)), "aws 1000": "\n".join(f"k{i} {key}" for i in range(1000)), "aws 1001": "\n".join(f"k{i} {key}" for i in range(1001)),
        "aws 1500": "\n".join(f"k{i} {key}" for i in range(1500)), "two per line": "\n".join(f"k{i} {key} {other}" for i in range(600)),
        "env 1500": "\n".join(f"DB_" + f"PASS=x{i}abcd" for i in range(1500)), "two rules": "\n".join(f"DB_" + f"PASS=x{i}abcd {key}" for i in range(1500)),
        "placeholders then a real url": "\n".join(["https://user:" + "password@host/x"] * 1200) + "\n" + "https://user:" + "pw1234fake@host/x",
        "placeholders then a real env": "\n".join(["API_" + "KEY=changeme"] * 1200) + "\nDB_" + "PASS=realvalue12", "benign hex then a labelled one": "\n".join(["sha256: " + h64] * 1200) + "\nprivate key: " + h64,
        "benign kv then a real one": "\n".join(["pass" + "word: str"] * 1200) + "\npass" + "word: A1b2C3d4A1b2C3d4", "mnemonic lines": "\n".join(["se" + "ed: one two"] * 1200) + "\nse" + "ed: " + "moon sun " * 6,
        "recovery keys": "\n".join([RECOVERY_KEY] * 1300), "kv 1500": "\n".join(f'{{"api_' + f'key":"A1b2C3d4E5f6G7h8{i}"}}' for i in range(1500)),
        "hex 1500": "\n".join("private key = " + h64 for _ in range(1500)),
    }
    names = list(texts)
    nodes = node_driver({"op": "scan", "texts": [texts[n] for n in names]})
    for name, n in zip(names, nodes):
        py = ohcap.scan_for_secrets(texts[name])
        assert _scan_pairs(py) == _scan_pairs(n), name
    assert len(ohcap.scan_for_secrets(texts["aws 1500"])) == 1000 and len(ohcap.scan_for_secrets(texts["two per line"])) == 500
    assert [f["line"] for f in ohcap.scan_for_secrets(texts["placeholders then a real url"])] == [1201]
    # …per reading: 1500 keys in UTF-16 are read twice (LE and BE) and a UTF-8 reading finds nothing in the NUL-padded text — still at most 1000 per rule per reading
    wide = texts["aws 1500"].encode("utf-16-le")
    assert len(ohcap.scan_for_secrets(wide)) == 1000


# ================================ forged, correctly signed hostile capsules: the same verdict from both implementations


def test_forged_capsules_get_the_same_verdict_in_both_implementations(work):
    import test_hostile as H

    cases: dict[str, forge.Forged] = {}
    for name, bad in H.BAD_PATHS.items():
        cases[f"path:{name}"] = forge.build([("rest", [(bad, b"payload", 0o644)])])
    for name, fn in H.MANIFEST_FAULTS.items():
        cases[f"manifest:{name}"] = forge.build(H.PLAIN, manifest_edit=fn)
    for name, (fn, _expect) in H.HEADER_FAULTS.items():
        cases[f"header:{name}"] = forge.build(H.PLAIN, header_edit=fn)
    cases["collision:case"] = forge.build([("rest", [("memory/Readme.md", b"a", 0o644), ("memory/readme.md", b"b", 0o644)])])
    cases["collision:dir"] = forge.build([("rest", [("memory/A/b", b"a", 0o644), ("memory/a", b"b", 0o644)])])
    cases["collision:dup"] = forge.build([("rest", [("memory/x", b"a", 0o644), ("memory/x", b"b", 0o644)])])
    cases["unsorted-files"] = forge.build([("rest", [("memory/b.md", b"b", 0o644), ("memory/a.md", b"a", 0o644)])])
    cases["chunk:flip"] = forge.build(H.PLAIN, chunk_edit=H.flip(2))
    cases["chunk:short-plaintext"] = forge.build(H.PLAIN, plaintext_edit=lambda i, p: p[:-1] if i == 0 else p)
    cases["chunk:long-plaintext"] = forge.build(H.PLAIN, plaintext_edit=lambda i, p: p + b"x" if i == 1 else p)
    cases["file:bad-sha"] = forge.build(H.PLAIN, manifest_edit=lambda m: m["files"][0].update(sha256="0" * 64))
    cases["sound"] = forge.build(H.PLAIN)
    assert len(cases) > 130
    labels = list(cases)
    dirs = [f.write(work / "forged" / f"c{i}") for i, f in enumerate(cases.values())]
    # restore verdicts and trees must agree (shallow-verify sets of forged capsules are compared by the dedicated tests)
    bad = disagreements_of(labels, dirs, forge.KEK, work, anchor=forge.OWNER_PUB, compare_verify=False)
    assert bad == [], "\n" + "\n".join(map(str, bad))


# ============================== structured field mutation: every leaf of header and manifest replaced by awkward values

FUZZ_GROUPS = [
    ("core", [("core/SOUL.md", b"I am a fuzz machine.\n", 0o644), ("core/fork.json", b'{"lineage":["a","b"]}', 0o644)]),
    ("project:p1", [("project-packs/p1/f.md", b"facts about p1\n" * 3, 0o644)]),
    ("rest", [("memory/n.md", b"remember the dawn\n" * 9, 0o755)]),
]
FUZZ_PROBES = [
    {"id": "a", "kind": "file-contains", "path": "core/SOUL.md", "needle": "fuzz"},
    {"id": "b", "kind": "json-path", "path": "core/fork.json", "pointer": "/lineage/1", "equals": "b"},
    {"id": "c", "kind": "file-sha256", "path": "project-packs/p1/f.md", "sha256": hashlib.sha256(b"facts about p1\n" * 3).hexdigest()},
]
FUZZ_GROWTH = [{"t": "2026-11-28T04:00:00Z", "type": "skill_added", "ref": "skills/x", "hash": None}]
FUZZ_BLOCKED = [{"path": ".env", "reason": "deny:builtin", "action": "excluded"}, {"path": "scratch/x", "reason": "not-allowed", "action": "excluded"}]
POOL = [None, True, False, 0, 1, -1, 2, 255, 511, 512, 2**53, "", "x", "A" * 64, "a" * 64, "0" * 64, [], {}, [1], {"a": 1}, "café", "café", "‮", "core", "rest", "project:x",
        "2026-11-28T04:00:00Z", "ohana-capsule/0.1", "../x", "a/b", "x" * 300, "restore-report.json", ["core", "project", "full"]]


def _leaves(node, path=()):
    yield path
    if isinstance(node, dict):
        for k, v in node.items():
            yield from _leaves(v, path + (k,))
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from _leaves(v, path + (i,))


def _get(node, path):
    for p in path:
        node = node[p]
    return node


def _mutate(doc, rnd: random.Random):
    paths = [p for p in _leaves(doc) if p]
    path = rnd.choice(paths)
    parent = _get(doc, path[:-1])
    key = path[-1]
    kind = rnd.choice(["replace", "replace", "replace", "delete", "add-unknown", "swap"])
    desc = f"{kind}@{'/'.join(map(str, path))}"
    if kind == "replace":
        parent[key] = copy.deepcopy(rnd.choice(POOL))
        desc += f"={json.dumps(parent[key])[:30]}"
    elif kind == "delete":
        del parent[key]
    elif kind == "add-unknown":
        target = _get(doc, path) if isinstance(_get(doc, path), dict) else parent
        if isinstance(target, dict):
            target["zz_unknown"] = 1
    elif kind == "swap" and isinstance(parent, list) and len(parent) > 1:
        j = rnd.randrange(len(parent))
        parent[key], parent[j] = parent[j], parent[key]
    return desc


def _fuzz_cases(which: str, n: int, seed: int):
    rnd = random.Random(seed)
    base = forge.build(FUZZ_GROUPS, probes=FUZZ_PROBES, growth=FUZZ_GROWTH, blocked=FUZZ_BLOCKED)
    cases = []
    for _ in range(n):
        desc = []
        edit = lambda doc, d=desc, r=random.Random(rnd.random()): d.append(_mutate(doc, r))  # noqa: E731
        kw = {"manifest_edit": edit} if which == "manifest" else {"header_edit": edit}
        f = forge.build(FUZZ_GROUPS, probes=FUZZ_PROBES, growth=FUZZ_GROWTH, blocked=FUZZ_BLOCKED, **kw)
        cases.append((desc[0] if desc else "?", f))
    assert base.header["seq"] == 1
    return cases


@pytest.mark.parametrize("which,seed", [("manifest", s) for s in range(11, 17)] + [("header", s) for s in range(21, 25)])
def test_field_mutation_fuzz_same_verdict(work, which, seed):
    cases = _fuzz_cases(which, 50, seed)
    labels = [desc for desc, _ in cases]
    dirs = [f.write(work / "fuzz" / f"c{i}") for i, (_, f) in enumerate(cases)]
    bad = disagreements_of(labels, dirs, forge.KEK, work, anchor=forge.OWNER_PUB, compare_verify=False)
    assert bad == [], "\n" + "\n".join(map(str, bad))


# ======================== a restore killed in one implementation is cleaned up by the next restore in the OTHER one


def _wait_for(path: Path, proc: subprocess.Popen, what: str, seconds: float = 45) -> None:
    import time

    for _ in range(int(seconds / 0.05)):
        if path.exists():
            return
        if proc.poll() is not None:
            raise AssertionError(f"{what}: child exited early: {proc.stderr.read().decode()[-400:] if proc.stderr else ''}")
        time.sleep(0.05)
    raise AssertionError(f"{what}: timed out")


def _staging(parent: Path) -> list[Path]:
    return sorted(p for p in parent.iterdir() if ".ohcap-restore-" in p.name)


def test_a_staging_directory_left_by_a_killed_python_restore_is_swept_by_node(work, kit):
    import signal
    import sys
    import textwrap

    res = ohcap.create_capsule(src_dir=kit.src, out_dir=work / "o", agent={"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": []}, policy={"allow": list(ohcap.DEFAULT_ALLOW)},
                               recipients=[ohcap.RawRecipient("dev", kit.raw)], owner_secret_key=kit.owner_secret, ref_key=kit.ref_key, chunk_size=64, on_secret="exclude")
    pkg = Path(ohcap.__file__).resolve().parents[1]
    script = textwrap.dedent(f"""
        import os, sys, time
        sys.path.insert(0, {str(pkg)!r})
        import ohcap
        fs = ohcap.fs_source({res.dir!r})
        n = [0]
        def slow(name, limit=None):
            if name.startswith("chunks/"):
                n[0] += 1
                if n[0] == 4:
                    open({str(work / "armed")!r}, "w").write("x"); time.sleep(120)
            return fs(name, limit)
        slow.supports_limit = True
        ohcap.restore_capsule(source=slow, dest_dir={str(work / "dest")!r}, recipient=ohcap.RawKey(bytes.fromhex({kit.raw.hex()!r})), hydrate="full",
                              expected_owner_pub={kit.owner_pub!r})
    """)
    p = subprocess.Popen([sys.executable, "-I", "-c", script], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        _wait_for(work / "armed", p, "python child")
        assert len(_staging(work)) == 1 and not (work / "dest").exists()
        os.kill(p.pid, signal.SIGKILL)
        p.wait(timeout=10)
    finally:
        if p.poll() is None:
            p.kill()
    assert len(_staging(work)) == 1, "the killed Python restore left its staging directory"
    n = node_cli("restore", res.dir, "--dest", work / "dest", "--hydrate", "full", "--key-file", kit.keys / "raw.key", "--json", anchor=kit.owner_pub)
    assert n.returncode == 0, n.stderr.decode()
    assert _staging(work) == [], "Node's next restore to the same destination swept the Python staging directory"
    assert (work / "dest" / "core" / "SOUL.md").exists()


def test_a_staging_directory_left_by_a_killed_node_restore_is_swept_by_python(work, kit):
    import signal

    p0 = node_cli("create", "--src", kit.src, "--out", work / "o", "--owner-key-file", kit.keys / "owner.key", "--ref-key-file", kit.keys / "ref.key", "--recipient",
                  f"raw:dev:{kit.keys / 'raw.key'}", *COMMON_ARGS, "--json")
    cap = json.loads(p0.stdout)["dir"]
    js = work / "kill-node-restore.mjs"
    js.write_text(f"""
import {{ pathToFileURL }} from 'node:url';
import {{ writeFileSync }} from 'node:fs';
const cc = await import(pathToFileURL({str(CORE / 'src' / 'index.mjs')!r}).href);
const fs = cc.fsSource({cap!r});
let n = 0;
const source = async (name) => {{ if (name.startsWith('chunks/') && ++n === 4) {{ writeFileSync({str(work / 'armed-node')!r}, 'x'); await new Promise((r) => setTimeout(r, 120000)); }} return fs(name); }};
await cc.restoreCapsule({{ source, destDir: {str(work / 'dest')!r}, hydrate: 'full', expectedOwnerPub: {kit.owner_pub!r}, recipient: {{ type: 'raw', key: Buffer.from({kit.raw.hex()!r}, 'hex') }} }});
""")
    p = subprocess.Popen([NODE, str(js)], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        _wait_for(work / "armed-node", p, "node child")
        assert len(_staging(work)) == 1 and not (work / "dest").exists()
        os.kill(p.pid, signal.SIGKILL)
        p.wait(timeout=10)
    finally:
        if p.poll() is None:
            p.kill()
    assert len(_staging(work)) == 1, "the killed Node restore left its staging directory"
    res = ohcap.restore_capsule(dir=cap, dest_dir=work / "dest", recipient=ohcap.RawKey(kit.raw), hydrate="full", expected_owner_pub=kit.owner_pub)
    assert res.ok, res.report["failures"]
    assert _staging(work) == [], "Python's next restore to the same destination swept the Node staging directory"



def test_every_trailing_bits_variant_of_the_signature_file_gets_the_same_verdict(work, kit):
    """The 86th character carries 4 payload bits and 2 that must be zero. All 16 canonical last characters × 3 non-canonical
    variants each, plus out-of-alphabet and wrong-length files: same class from both implementations (a random capsule would
    only hit one of the 16 per run)."""
    alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    res = ohcap.create_capsule(src_dir=kit.src, out_dir=work / "o", agent={"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": []}, policy={"allow": ["core/**"]},
                               recipients=[ohcap.RawRecipient("dev", kit.raw)], owner_secret_key=kit.owner_secret, ref_key=kit.ref_key)
    good = (Path(res.dir) / "capsule.sig").read_text()
    variants = {f"noncanonical-{d}": good[:-1] + alphabet[(alphabet.index(good[-1]) & ~3) | d] for d in (1, 2, 3)}
    variants.update({f"last-{c}": good[:-1] + c for c in "+/=!"})
    variants.update({"short": good[:-1], "long": good + "A", "newline": good + "\n", "empty": "", "first-char": good.replace(good[0], "+", 1)})
    variants.update({f"canonical-last-{c}": good[:-1] + c for c in alphabet[::4]})  # all 16 canonical last characters: valid-looking, wrong
    labels, dirs = [], []
    for label, text in variants.items():
        d = work / "sigs" / label.replace("+", "plus").replace("/", "slash").replace("=", "eq").replace("!", "bang")
        shutil.copytree(res.dir, d)
        (d / "capsule.sig").write_text(text)
        labels.append(label)
        dirs.append(d)
    bad = disagreements_of(labels, dirs, kit.raw, work, anchor=kit.owner_pub)
    assert bad == [], "\n".join(map(str, bad))



def test_probes_agree_in_semantics_and_in_the_report_when_they_fail(work):
    """json-path (RFC 6901 incl. ~0 ~1 ~2, '-', leading zeros, BOM, duplicate keys, 1 vs true, 1 vs 1.5, huge numbers), file-contains
    (NFC vs NFD needles, binary files) and file-sha256: the same pass/fail for every probe, the same failure entries, the same report."""
    src = work / "src"
    files = {
        "core/a.json": json.dumps({"a": {"b~c": 1, "d/e": [10, 20, 30], "": "empty-key"}, "n": 2.0, "f": 1.5, "t": True, "z": None, "s": "caf\u00e9", "arr": [0, [1, 2], {"k": "v"}]}),
        "core/bom.json": "\ufeff{\"x\": 1}", "core/bad.json": "{\"x\": ", "core/dup.json": "{\"x\": 1, \"x\": 2}", "core/big.json": "{\"n\": 12345678901234567890}",
        "core/text.md": "caf\u00e9 \U0001F33A hello\nsecond line\n", "core/latin1.bin": b"\xff\xfe binary \xe9", "core/arr.json": "[1,2,3]", "core/scalar.json": "\"just a string\"",
    }
    for rel, c in files.items():
        p = src / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(c if isinstance(c, bytes) else c.encode("utf-8"))
    cases = [
        ("core/a.json", "/a/b~0c", 1), ("core/a.json", "/a/d~1e/1", 20), ("core/a.json", "/a/d~1e/01", 20), ("core/a.json", "/a/d~1e/-", 30), ("core/a.json", "/a/", "empty-key"),
        ("core/a.json", "", None), ("core/a.json", "/n", 2), ("core/a.json", "/f", 1), ("core/a.json", "/t", True), ("core/a.json", "/t", 1), ("core/a.json", "/z", None),
        ("core/a.json", "/s", "caf\u00e9"), ("core/a.json", "/s", "cafe\u0301"), ("core/a.json", "/arr/1", [1, 2]), ("core/a.json", "/arr/2", {"k": "v"}), ("core/a.json", "/arr/2", {"k": "w"}),
        ("core/a.json", "/missing", None), ("core/a.json", "/arr/9", 1), ("core/a.json", "/arr/1/0/x", 1), ("core/a.json", "/a/b~2c", 1), ("core/a.json", "/a/b~", 1),
        ("core/bom.json", "/x", 1), ("core/bad.json", "/x", 1), ("core/dup.json", "/x", 1), ("core/dup.json", "/x", 2), ("core/big.json", "/n", 1), ("core/latin1.bin", "/x", 1),
        ("core/arr.json", "/0", 1), ("core/arr.json", "/1", 2), ("core/arr.json", "", [1, 2, 3]), ("core/scalar.json", "", "just a string"), ("core/text.md", "", 1),
    ]
    probes = [{"id": f"j{i}", "kind": "json-path", "path": p, "pointer": ptr, "equals": eq} for i, (p, ptr, eq) in enumerate(cases)]
    probes += [{"id": f"c{i}", "kind": "file-contains", "path": "core/text.md", "needle": nd} for i, nd in enumerate(["caf\u00e9", "cafe\u0301", "\U0001F33A", "hello\nsecond", "HELLO", "line\n", "\u00e9 \U0001F33A h"])]
    probes += [{"id": "latin", "kind": "file-contains", "path": "core/latin1.bin", "needle": "binary"}, {"id": "latin2", "kind": "file-contains", "path": "core/latin1.bin", "needle": "\u00e9"},
               {"id": "sha-ok", "kind": "file-sha256", "path": "core/arr.json", "sha256": hashlib.sha256(b"[1,2,3]").hexdigest()},
               {"id": "sha-bad", "kind": "file-sha256", "path": "core/arr.json", "sha256": "0" * 64}]
    key = bytes(range(32))
    res = ohcap.create_capsule(src_dir=src, out_dir=work / "out", agent={"slug": "a", "name": "A", "born": "2026-11-28", "lineage": []}, policy={"allow": ["core/**"]},
                               recipients=[ohcap.RawRecipient("d", key)], owner_secret_key=bytes(range(1, 33)), ref_key=bytes(32), probes=probes)
    anchor = forge.pub_of(bytes(range(1, 33)))
    py = ohcap.restore_capsule(dir=res.dir, dest_dir=work / "py", recipient=ohcap.RawKey(key), hydrate="full", expected_owner_pub=anchor)
    kf = secret_file(work / "k.key", key.hex())
    nd = node_cli("restore", res.dir, "--dest", work / "nd", "--hydrate", "full", "--key-file", kf, "--json", anchor=anchor)
    node_report = json.loads(nd.stdout)["report"]
    assert not py.ok and not node_report["ok"] and 10 < len(py.report["failures"]) < len(probes), "a mixed bag: some pass, some fail"
    assert py.report["probes"] == node_report["probes"]
    assert norm_report(py.report) == norm_report(node_report), "the whole report, failure messages included"
    assert file_modes(work / "py") == file_modes(work / "nd"), "files are kept after a probe failure, identically"


def test_differential_which_rule_names_an_excluded_file(work):
    """A file can trip several rules: both implementations record one `secret:<rule>` entry per distinct rule that fired."""
    aws, gh, ant = FAKE_AWS, "ghp_" + "a1" * 18, "sk-ant-" + "b2" * 14
    mnemonic = "seed phrase: " + " ".join(["moon", "sun"] * 6)
    pem = "-----BEGIN " + "PRIVATE KEY-----"
    hexkey = "private_key = 0x" + "ab12" * 16
    url = "https://u:" + "pw1234fake@h/x"
    files = {
        "memory/a-same-line-env-and-aws.md": f"API_KEY={aws}\n", "memory/b-same-line-env-and-github.md": f"export TOKEN={gh}\n", "memory/c-reverse-order.md": f"{gh}\n{aws}\n",
        "memory/d-aws-first.md": f"x\n{aws}\n{gh}\n", "memory/e-three.md": f"{ant}\n{mnemonic}\n{pem}\n", "memory/f-hex-then-env.md": f"{hexkey}\nPASSWORD=hunter2fake\n",
        "memory/g-mnemonic-and-url.md": f"{mnemonic}\n{url}\n", "memory/h-crlf.md": f"line\r\n{aws}\r\n", "memory/i-env-only.md": "DB_PASSWORD=hunter2fake\n",
        "memory/j-same-line-two-vendors.md": f"{gh} {aws}\n", "core/ok.md": "fine",
    }
    src = work / "src"
    for rel, text in files.items():
        (src / rel).parent.mkdir(parents=True, exist_ok=True)
        (src / rel).write_text(text)
    py_out, nd = both_create(work, src, "reasons", policy={"allow": list(ohcap.DEFAULT_ALLOW)}, recipients_py=[ohcap.RawRecipient("d", bytes(32))],
                             recipients_node=[{"type": "raw", "kid": "d", "keyHex": bytes(32).hex()}], chunk_size=64, on_secret="exclude", seed_hex="dd" * 32)
    assert py_out["ok"] and nd["ok"]
    py_b = [(b["path"], b["reason"]) for b in py_out["report"]["blocked"]]
    nd_b = [(b["path"], b["reason"]) for b in nd["report"]["blocked"]]
    assert py_b == nd_b, set(py_b) ^ set(nd_b)
    assert len({p for p, _ in py_b}) == len(files) - 1 and len(py_b) > len(files) - 1, "several files are named by several rules"
    assert_same_capsule_bytes(py_out, nd, "reasons")


def test_differential_builtin_deny_list_case_insensitive_and_directory_forms(work):
    """CAP-2: the same blocked reasons and byte-identical capsules for case variants, directory forms, suffix forms, near-misses that must stay in, and a Kelvin sign."""
    names_out = [
        "memory/ref.key", "memory/REF.KEY", "memory/Ref.Key", "memory/ref.key.bak", "memory/.Env", "memory/.ENV.local", "memory/Credentials.json", "memory/CREDENTIALS", "memory/server.PEM",
        "memory/server.pem.old", "memory/ID_RSA", "memory/id_rsa.pub", "memory/.NETRC", "memory/Wallet.KeyStore", "memory/db.SQLite-WAL", "memory/ref." + chr(0x212A) + "ey",
        "memory/.SSH/id", "memory/.Git/config", "memory/Node_Modules/x/y.js", "memory/Vault/raw-key.txt", "memory/Credentials/payments.txt", "memory/credentials-old/x", "memory/.Env.d/prod",
        "memory/SECRETS/x.md", "memory/a/secrets/b/c.md", "memory/cafe" + chr(0x301) + "/credentials/x",
    ]
    names_in = ["core/SOUL.md", "memory/notes.md", "memory/secret.md", "memory/secret/x.md", "memory/keyboard.md", "memory/monkey.md", "memory/envelope.md", "memory/key", "memory/pem.txt",
                "memory/credential.txt", "memory/vaulted/x", "memory/my-vault/x", "memory/secrets.md", "memory/gitignore", "memory/id_ed25519"]
    src = work / "src"
    for rel in names_out + names_in:
        (src / rel).parent.mkdir(parents=True, exist_ok=True)
        (src / rel).write_text("plain text, nothing secret\n")
    py_out, nd = both_create(work, src, "deny", policy={"allow": ["**"], "deny": []}, recipients_py=[ohcap.RawRecipient("d", bytes(32))],
                             recipients_node=[{"type": "raw", "kid": "d", "keyHex": bytes(32).hex()}], chunk_size=64, on_secret="exclude", seed_hex="f1" * 32)
    assert py_out["ok"] and nd["ok"], (py_out.get("error"), nd.get("error"))
    assert_same_capsule_bytes(py_out, nd, "deny")
    included = {i["path"] for i in py_out["report"]["included"]}
    assert included == {unicodedata.normalize("NFC", p) for p in names_in}, included ^ set(names_in)
    reasons = {b["path"]: b["reason"] for b in py_out["report"]["blocked"]}
    assert reasons["memory/.SSH/"] == "deny:builtin" and reasons["memory/Credentials/"] == "deny:builtin" and reasons["memory/REF.KEY"] == "deny:builtin"


def test_differential_a_file_over_256_mib_is_blocked_too_large_by_both_and_the_rest_is_capsuled(work):
    """CAP-4 (spec §13.5): the same blocked list and byte-identical capsules; one huge (sparse) file stops nothing."""
    src = work / "src"
    for rel, text in {"core/SOUL.md": "I am Aria, a machine.\n", "memory/small.md": "fine\n", "memory/more.md": "also fine\n"}.items():
        (src / rel).parent.mkdir(parents=True, exist_ok=True)
        (src / rel).write_text(text)
    for name, size in (("huge.log", 256 * 1024 * 1024 + 1), ("enormous.bin", 3 * 1024 * 1024 * 1024)):
        with open(src / "memory" / name, "wb") as f:
            f.truncate(size)
    py_out, nd = both_create(work, src, "big", policy={"allow": list(ohcap.DEFAULT_ALLOW)}, recipients_py=[ohcap.RawRecipient("d", bytes(32))],
                             recipients_node=[{"type": "raw", "kid": "d", "keyHex": bytes(32).hex()}], chunk_size=64, on_secret="fail", seed_hex="c4" * 32)
    assert py_out["ok"] and nd["ok"], (py_out.get("error"), nd.get("error"))
    assert_same_capsule_bytes(py_out, nd, "big")
    assert {b["path"]: b["reason"] for b in py_out["report"]["blocked"]} == {"memory/huge.log": "too-large", "memory/enormous.bin": "too-large"}
    assert [i["path"] for i in py_out["report"]["included"]] == ["core/SOUL.md", "memory/more.md", "memory/small.md"]


def test_differential_group_edges_modes_and_special_files(work):
    """Group assignment edges, setuid/sticky/no-permission bits and a FIFO: byte-identical capsules."""
    src = work / "src"
    files = {
        "project-packs/loose.md": b"directly in project-packs: rest", "project-packs/p/only.md": b"p", "project-packs/p/deep/er/x.md": b"deep", "memory/core/x.md": b"not core",
        "core/a.md": b"a", "tasks/t.md": b"t", "skills/s/SKILL.md": b"s",
    }
    for rel, data in files.items():
        (src / rel).parent.mkdir(parents=True, exist_ok=True)
        (src / rel).write_bytes(data)
    for name, mode in (("setuid.sh", 0o4755), ("setgid.sh", 0o2755), ("sticky.dat", 0o1777), ("none.dat", 0o000), ("wx.dat", 0o333)):
        (src / "memory" / name).write_bytes(b"x")
        os.chmod(src / "memory" / name, mode)
    os.mkfifo(src / "memory" / "pipe")
    (src / "memory" / "readable-after.md").write_bytes(b"after the others")
    py_out, nd = both_create(work, src, "edges", policy={"allow": ["**"], "deny": []}, recipients_py=[ohcap.RawRecipient("d", bytes(32))],
                             recipients_node=[{"type": "raw", "kid": "d", "keyHex": bytes(32).hex()}], chunk_size=64, on_secret="exclude", seed_hex="e1" * 32)
    assert py_out["ok"] and nd["ok"]
    assert_same_capsule_bytes(py_out, nd, "edges")
    assert {b["path"]: b["reason"] for b in py_out["report"]["blocked"]}["memory/pipe"] == "not-regular-file"
    groups = {i["path"]: i["group"] for i in py_out["report"]["included"]}
    assert groups["project-packs/loose.md"] == "rest" and groups["project-packs/p/deep/er/x.md"] == "project:p" and groups["memory/core/x.md"] == "rest"


def test_differential_capsule_output_inside_the_source_and_the_chain(work):
    """A second capsule written into the same directory inside the source tree does not swallow the first — in both
    implementations, and both then write the very same bytes (same inputs, same chain fields, same random stream)."""
    owner_seed, ref_key = CROSS_OWNER_SEED, hashlib.sha256(b"cross/ref").digest()
    agent = {"slug": "aria", "name": "Aria", "born": "2026-11-28", "lineage": ["shaka", "aria"]}
    policy = {"allow": ["**"], "deny": []}
    src = work / "src"
    for rel, data in {"core/a.md": b"a", "memory/m.md": b"m" * 100, "project-packs/p/f.md": b"f"}.items():
        (src / rel).parent.mkdir(parents=True, exist_ok=True)
        (src / rel).write_bytes(data)
    recipients = [ohcap.RawRecipient("d", bytes(32))]
    first = ohcap.create_capsule(src_dir=src, out_dir=src / "capsules", agent=agent, policy=policy, recipients=recipients, owner_secret_key=owner_seed, ref_key=ref_key,
                                 now="2026-11-28T04:00:00Z", chunk_size=64, rng=Sha256CtrRng("e2" * 32))
    twin = work / "twin"
    shutil.copytree(src, twin)  # the same tree, first capsule included
    second = ohcap.create_capsule(src_dir=src, out_dir=src / "capsules", agent=agent, policy=policy, recipients=recipients, owner_secret_key=owner_seed, ref_key=ref_key,
                                  seq=2, previous=first.capsule_id, now="2026-11-28T05:00:00Z", chunk_size=64, rng=Sha256CtrRng("e3" * 32))
    nd = node_driver({"op": "create", "srcDir": str(twin), "outDir": str(twin / "capsules"), "agent": agent, "policy": policy,
                      "recipients": [{"type": "raw", "kid": "d", "keyHex": bytes(32).hex()}], "ownerSeedHex": owner_seed.hex(), "refKeyHex": ref_key.hex(), "seq": 2,
                      "previous": first.capsule_id, "growth": [], "probes": [], "now": "2026-11-28T05:00:00Z", "chunkSize": 64, "onSecret": "exclude", "seedHex": "e3" * 32})
    assert nd["ok"] and {"path": "capsules/", "reason": "capsule-output", "action": "excluded"} in nd["report"]["blocked"]
    assert any(b["path"] == "capsules/" and b["reason"] == "capsule-output" for b in second.report["blocked"])
    py_out = {"ok": True, "capsule_id": second.capsule_id, "dir": second.dir, "report": second.report, "draws": None}
    nd["draws"] = None
    assert_same_capsule_bytes(py_out, nd, "chain")
    assert node_cli("verify", second.dir, "--previous", first.dir, anchor=CROSS_OWNER_PUB).returncode == 0
    assert node_cli("verify", second.dir, "--previous", first.dir).returncode == 1  # no anchor: refused by the reference too
    assert ohcap.verify_capsule(dir=second.dir, previous_dir=first.dir, expected_owner_pub=CROSS_OWNER_PUB).ok



def test_differential_a_path_longer_than_2048_characters_is_blocked_in_full_by_both(work):
    """Regression for a reference bug found here: its validator capped `blocked.path` at 2048 characters although the creator records
    a too-long path in full, so one pathological file made it refuse the whole tree."""
    src = work / "src"
    (src / "core").mkdir(parents=True)
    (src / "core" / "ok.md").write_text("ok")
    deep = src / "memory"
    for _ in range(45):
        deep = deep / ("d" * 60)
    deep.mkdir(parents=True)
    (deep / "f.md").write_text("x")
    py_out, nd = both_create(work, src, "long", policy={"allow": list(ohcap.DEFAULT_ALLOW)}, recipients_py=[ohcap.RawRecipient("d", bytes(32))],
                             recipients_node=[{"type": "raw", "kid": "d", "keyHex": bytes(32).hex()}], chunk_size=64, on_secret="fail", seed_hex="aa" * 32)
    assert py_out["ok"] and nd["ok"], (py_out.get("error"), nd.get("error"))
    assert_same_capsule_bytes(py_out, nd, "long")
    long_entry = next(b for b in py_out["report"]["blocked"] if b["reason"] == "unsafe-path:path-too-long")
    assert len(long_entry["path"]) > 2048
    key_file = secret_file(work / "k.key", bytes(32).hex())
    for who in ("py", "nd"):
        d = (py_out if who == "py" else nd)["dir"]
        n = node_cli("restore", d, "--dest", work / f"node-{who}", "--hydrate", "full", "--key-file", key_file, "--json", anchor=CROSS_OWNER_PUB)
        assert json.loads(n.stdout)["ok"], who
        assert ohcap.restore_capsule(dir=d, dest_dir=work / f"py-{who}", recipient=ohcap.RawKey(bytes(32)), hydrate="full", expected_owner_pub=CROSS_OWNER_PUB).ok


# ================== exhaustive single-point mutation: EVERY leaf of a baseline header / manifest × EVERY awkward value


def _single_point_cases(which: str, step: int = 1):
    base = forge.build(FUZZ_GROUPS, probes=FUZZ_PROBES, growth=FUZZ_GROWTH, blocked=FUZZ_BLOCKED)
    doc = base.header if which == "header" else base.manifest
    paths = [p for p in _leaves(doc) if p and p != ("capsule_id",)]
    cases, n = [], 0
    for path in paths:
        for val in POOL + ["<DELETE>"]:
            n += 1
            if n % step:
                continue

            def edit(d, path=path, val=val):
                parent = _get(d, path[:-1])
                if val == "<DELETE>":
                    if isinstance(parent, dict):
                        del parent[path[-1]]
                    else:
                        parent.pop(path[-1])
                else:
                    parent[path[-1]] = copy.deepcopy(val)

            kw = {"manifest_edit": edit} if which == "manifest" else {"header_edit": edit}
            cases.append((f"{'/'.join(map(str, path))}={str(val)[:30]}", forge.build(FUZZ_GROUPS, probes=FUZZ_PROBES, growth=FUZZ_GROWTH, blocked=FUZZ_BLOCKED, **kw)))
    return cases


# every case is judged by default for the header (850) and every 5th for the manifest (≈ 690 of 3 434); OHCAP_EXHAUSTIVE=1 judges all of them (~30 s)
_STEP = 1 if os.environ.get("OHCAP_EXHAUSTIVE") else 5


@pytest.mark.parametrize("which,step", [("header", 1), ("manifest", _STEP)])
def test_every_leaf_times_every_awkward_value_gets_the_same_verdict(work, which, step):
    cases = _single_point_cases(which, step)
    assert len(cases) > (800 if which == "header" else 500)
    dirs = [f.write(work / "sp" / f"c{i}") for i, (_, f) in enumerate(cases)]
    bad = disagreements_of([label for label, _ in cases], dirs, forge.KEK, work, anchor=forge.OWNER_PUB, compare_verify=(which == "header"), compare_deep=True)
    assert bad == [], "\n" + "\n".join(map(str, bad[:30]))


def test_odd_wrap_shapes_get_the_same_verdict(work):
    """Passphrase-wrap parameters of the wrong type (``true`` is not 1), missing, extra; types that are lists or objects (unhashable!)."""
    import test_hostile as H

    def pw(**kw):
        def f(h):
            h["wrapped_keys"][0].update(type="passphrase", kdf="scrypt", N=32768, r=8, p=1, salt=b64u.encode(bytes(16)))
            h["wrapped_keys"][0].update(kw)
        return f

    def drop(field):
        def f(h):
            pw()(h)
            h["wrapped_keys"][0].pop(field)
        return f

    cases = {
        "p-true": pw(p=True), "N-string": pw(N="32768"), "r-null": pw(r=None), "kdf-missing": drop("kdf"), "N-missing": drop("N"), "well-formed": pw(), "kdf-upper": pw(kdf="SCRYPT"),
        "kdf-int": pw(kdf=1), "N-negative": pw(N=-1), "extra-field": pw(m=1), "raw-with-kdf": lambda h: h["wrapped_keys"][0].update(kdf="scrypt"),
        "raw-with-N": lambda h: h["wrapped_keys"][0].update(N=32768), "x25519-with-salt": lambda h: h["wrapped_keys"][0].update(type="x25519", eph=b64u.encode(bytes(32)), salt=b64u.encode(bytes(16))),
        "type-null": lambda h: h["wrapped_keys"][0].update(type=None), "type-list": lambda h: h["wrapped_keys"][0].update(type=["raw"]), "type-object": lambda h: h["wrapped_keys"][0].update(type={"a": 1}),
        "kid-int": lambda h: h["wrapped_keys"][0].update(kid=5), "kid-list": lambda h: h["wrapped_keys"][0].update(kid=["x"]), "wraps-object": lambda h: h.update(wrapped_keys={}),
        "wraps-null-entry": lambda h: h.update(wrapped_keys=[None]), "wraps-string-entry": lambda h: h.update(wrapped_keys=["raw"]),
    }
    labels = list(cases)
    dirs = [forge.build(H.PLAIN, header_edit=fn).write(work / "w" / f"c{i}") for i, fn in enumerate(cases.values())]
    bad = disagreements_of(labels, dirs, forge.KEK, work, anchor=forge.OWNER_PUB)
    assert bad == [], "\n".join(map(str, bad))
    for label, d in zip(labels, dirs):
        res = ohcap.restore_capsule(dir=d, dest_dir=work / "x" / label, recipient=ohcap.RawKey(forge.KEK), expected_owner_pub=forge.OWNER_PUB)
        assert not res.ok or label == "well-formed"
        assert not any(f["class"] == "internal-error" for f in res.report["failures"]), (label, "an awkward header must never crash the verifier")


def test_the_text_and_nesting_limits_agree_for_create_and_for_the_reader(work):
    """CAP-6: every row of ``helpers/limits.CASES`` (code points not UTF-16 units, no control character in a lineage entry, ``equals`` and growth nesting,
    growth entry size …) — (1) ``create`` makes the same capsule bytes or refuses with the same class in both implementations, (2) a correctly SIGNED
    manifest that carries the same values is accepted or refused identically by both readers."""
    from helpers import limits
    import test_hostile as H

    src = work / "src"
    (src / "core").mkdir(parents=True)
    (src / "core" / "SOUL.md").write_text("I am Aria, a machine.\n")
    recipients = dict(recipients_py=[ohcap.RawRecipient("d", bytes(32))], recipients_node=[{"type": "raw", "kid": "d", "keyHex": bytes(32).hex()}])
    labels, dirs = [], []
    for i, (case_id, (agent_over, growth, probes, expect)) in enumerate(limits.CASES.items()):
        py_out, nd = both_create(work / f"c{i}", src, "limits", policy={"allow": ["core/**"]}, chunk_size=64, on_secret="fail", seed_hex="b1" * 32, probes=probes, growth=growth,
                                 agent_over=agent_over, **recipients)
        assert py_out["ok"] == (expect == "ok"), (case_id, py_out.get("error"))
        if expect != "ok":
            assert py_out["error"]["class"] == nd["error"]["class"] == expect, (case_id, py_out["error"], nd["error"])
        assert_same_capsule_bytes(py_out, nd, case_id)
        # the reader: the same values inside a signed manifest
        def edit(m, agent_over=agent_over, growth=growth, probes=probes):
            m["agent"].update(agent_over)
            m["growth"], m["probes"] = copy.deepcopy(growth), copy.deepcopy(probes)

        if case_id in limits.NOT_FORGEABLE:
            continue
        labels.append(case_id)
        dirs.append(forge.build(H.PLAIN, manifest_edit=edit).write(work / "readers" / f"r{i}"))
    bad = disagreements_of(labels, dirs, forge.KEK, work, anchor=forge.OWNER_PUB, compare_verify=False, compare_deep=True)
    assert bad == [], "\n" + "\n".join(map(str, bad))
    for label, d in zip(labels, dirs):
        res = ohcap.restore_capsule(dir=d, dest_dir=work / "py-readers" / label, recipient=ohcap.RawKey(forge.KEK), hydrate="full", expected_owner_pub=forge.OWNER_PUB)
        first = res.report["failures"][0]["class"] if res.report["failures"] else None
        assert (first == "manifest-malformed") == (limits.CASES[label][3] == "manifest-malformed"), (label, first)


def test_a_restored_file_over_64_mib_fails_its_probe_in_both_implementations(work):
    """CAP-6: a probe reads at most 64 MiB of a restored file (a hostile capsule may restore a file of any size); longer = the probe fails, in both."""
    limit = 64 * 1024 * 1024
    probes = [{"id": "c", "kind": "file-contains", "path": "core/big.txt", "needle": "needle"}, {"id": "s", "kind": "file-sha256", "path": "core/big.txt", "sha256": "0" * 64}]
    dirs, labels = [], []
    for size in (limit, limit + 1):
        big = b"needle" + b"x" * (size - 6)
        f = forge.build([("core", [("core/big.txt", big, 0o644)])], chunk_size=1 << 20, probes=probes)
        # the sha256 probe is always wrong (so the restore is never "ok" for that reason alone): only the contains-probe tells the size cap apart
        dirs.append(f.write(work / f"big{size}"))
        labels.append(f"size={size}")
    for label, d in zip(labels, dirs):
        py = ohcap.restore_capsule(dir=d, dest_dir=work / "py" / label, recipient=ohcap.RawKey(forge.KEK), hydrate="full", expected_owner_pub=forge.OWNER_PUB)
        kf = secret_file(work / "k.key", forge.KEK.hex())
        nd = json.loads(node_cli("restore", d, "--dest", work / "nd" / label, "--hydrate", "full", "--key-file", kf, "--json", anchor=forge.OWNER_PUB).stdout)
        py_probes = {p["id"]: p["ok"] for p in py.report["probes"]}
        nd_probes = {p["id"]: p["ok"] for p in nd["report"]["probes"]}
        assert py_probes == nd_probes, (label, py_probes, nd_probes)
        assert py_probes["c"] == (label == f"size={limit}"), (label, py_probes)
        shutil.rmtree(work / "py" / label, ignore_errors=True)
        shutil.rmtree(work / "nd" / label, ignore_errors=True)


def test_a_capsule_directory_that_cannot_be_read_is_capsule_missing_in_both_X_SYS_1(work, kit):
    """Spec §13.8 (decided 28 Nov, SPEC-NOTES X-SYS-1): `capsule-missing` — the capsule directory itself cannot be read — is normative. The same verdict from both for a directory that does not
    exist, a regular file, a path below a regular file and an empty directory, in `verify` (shallow and deep), `inspect_capsule_header` and `restore`; the same words from both CLIs."""
    (work / "afile").write_text("x")
    (work / "empty").mkdir()
    dirs = [work / "nowhere", work / "afile", work / "afile" / "below", work / "empty"]
    labels = ["nonexistent", "a regular file", "below a regular file", "an empty directory"]
    bad = disagreements_of(labels, dirs, kit.raw, work, anchor=kit.owner_pub, compare_deep=True, compare_trust=True)
    assert bad == [], bad
    verdicts = {label: ohcap.verify_capsule(dir=d, expected_owner_pub=kit.owner_pub).classes() for label, d in zip(labels, dirs)}
    assert verdicts == {"nonexistent": {"capsule-missing"}, "a regular file": {"capsule-missing"}, "below a regular file": {"capsule-missing"}, "an empty directory": {"header-missing"}}
    py = subprocess.run([sys.executable, "-I", str(Path(ohcap.__file__).resolve().parents[1] / "bin" / "ohcap"), "verify", str(dirs[0]), "--owner-pub", kit.owner_pub, "--json"], capture_output=True)
    nd = node_cli("verify", dirs[0], "--json", anchor=kit.owner_pub)
    assert py.returncode == nd.returncode == 1 and json.loads(py.stdout) == json.loads(nd.stdout) and json.loads(py.stdout)["errors"][0]["class"] == "capsule-missing"


def test_manifest_count_and_size_caps_are_the_same_in_both_implementations(work):
    """CAP-5: every cap, at the last accepted value and the first refused one (characters are code points, §13.2), judged by the reference's
    ``validateManifest`` and by ``validate_manifest`` — the same verdict, and the verdict the table says."""
    from helpers import manifests
    from ohcap.errors import CapsuleError
    from ohcap.manifest import validate_manifest

    labels, paths, py = [], [], []
    for label, (builder, accepted) in manifests.CAP_CASES.items():
        m, h = builder()
        try:
            validate_manifest(m, h)
            verdict = None
        except CapsuleError as e:
            verdict = e.cls
        assert verdict == (None if accepted else "manifest-malformed"), (label, verdict)
        path = work / "caps" / f"c{len(paths)}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"manifest": m, "header": h}), encoding="utf-8")
        labels.append(label)
        paths.append(str(path))
        py.append(verdict)
    node = node_driver({"op": "manifest", "files": paths})
    bad = [(label, p, n) for label, p, n in zip(labels, py, node) if (n["class"] if not n["ok"] else None) != p]
    assert bad == [], bad


def test_trust_matrix_gets_the_same_verdict_in_both_implementations(work):
    """CAP-1 + CAP-8, spec §4 / §13.6: every kind of capsule × every anchor setting. Both implementations must give the same error classes, the
    same ``trusted`` (shallow verify, header inspection, restore result and report), and write the same tree — which is NOTHING whenever the
    capsule is refused. The expected values are asserted too, not only the agreement."""
    import test_hostile as H

    stranger_seed = hashlib.sha256(b"cross/stranger").digest()
    stranger_pub = forge.pub_of(stranger_seed)

    def corrupt(build, edit):
        def write(root):
            d = build.write(root)
            edit(d)
            return d
        return write

    def flip_sig(d):
        sig = (d / "capsule.sig").read_text()
        (d / "capsule.sig").write_text(("A" if sig[0] != "A" else "B") + sig[1:])

    def break_id(d):
        h = json.loads((d / "capsule.json").read_text())
        h["capsule_id"] = ("0" if h["capsule_id"][0] != "0" else "1") + h["capsule_id"][1:]
        (d / "capsule.json").write_text(json.dumps(h, sort_keys=True, separators=(",", ":")))

    honest = forge.build(H.PLAIN)
    kinds = {
        "honest": honest.write,
        "stranger": forge.build(H.PLAIN, owner_seed=stranger_seed).write,
        # the owner's PUBLIC key copied into a stranger's header: the signature cannot verify, so it is never "trusted" (CAP-8)
        "copied-owner-pub": forge.build(H.PLAIN, owner_seed=stranger_seed, header_edit=lambda h: h.update(owner_pub=forge.OWNER_PUB)).write,
        "bad-signature": corrupt(honest, flip_sig),
        "bad-capsule-id": corrupt(honest, break_id),
        "no-signature": corrupt(honest, lambda d: (d / "capsule.sig").unlink()),
    }
    labels = list(kinds)
    dirs = [make(work / "kinds" / label) for label, make in kinds.items()]
    settings = {
        "right anchor": dict(anchor=forge.OWNER_PUB), "wrong anchor": dict(anchor=stranger_pub), "no anchor": dict(anchor=None),
        "opt-out only": dict(anchor=None, allow=True), "right anchor + opt-out": dict(anchor=forge.OWNER_PUB, allow=True), "wrong anchor + opt-out": dict(anchor=stranger_pub, allow=True),
    }
    outcome: dict[tuple[str, str], dict] = {}
    for sname, kw in settings.items():
        bad = disagreements_of(labels, dirs, forge.KEK, work / sname.replace(" ", "-").replace("+", "and"), compare_trust=True, compare_deep=True, **kw)
        assert bad == [], f"[{sname}]\n" + "\n".join(map(str, bad))
        for i, label in enumerate(labels):
            outcome[(label, sname)] = py_judge(dirs[i], forge.KEK, work / "judged" / f"{sname}-{label}".replace(" ", "-").replace("+", "and"), kw["anchor"], kw.get("allow", False))

    def got(label, sname):
        return outcome[(label, sname)]

    for sname in settings:
        # the stranger-signed / copied-key / unsigned capsules are never trusted, whatever the anchor says
        for label in ("copied-owner-pub", "bad-signature", "bad-capsule-id", "no-signature"):
            assert not got(label, sname)["trusted"] and not got(label, sname)["restore_trusted"], (label, sname)
            assert got(label, sname)["restore"] is not None and got(label, sname)["tree"] is None, (label, sname)
    # honest capsule
    assert got("honest", "right anchor")["ok"] and got("honest", "right anchor")["trusted"] and got("honest", "right anchor")["owner_trusted"] is True
    assert got("honest", "right anchor + opt-out")["ok"] and got("honest", "right anchor + opt-out")["trusted"]  # the anchor wins over the opt-out
    for sname in ("no anchor", "wrong anchor", "wrong anchor + opt-out"):
        r = got("honest", sname)
        assert not r["ok"] and r["restore"] == "owner-untrusted" and r["tree"] is None and "owner-untrusted" in r["verify"] and not r["trusted"], sname
    r = got("honest", "opt-out only")
    assert r["ok"] and r["restore"] is None and r["tree"] and not r["trusted"] and not r["owner_trusted"] and r["verify"] == []
    # a stranger's capsule: trusted only if the caller names the STRANGER
    assert got("stranger", "wrong anchor")["ok"] and got("stranger", "wrong anchor")["trusted"], "the anchor is whatever the caller names"
    for sname in ("right anchor", "no anchor", "right anchor + opt-out"):
        assert not got("stranger", sname)["ok"] and got("stranger", sname)["restore"] == "owner-untrusted" and got("stranger", sname)["tree"] is None, sname
    assert got("stranger", "opt-out only")["ok"] and not got("stranger", "opt-out only")["trusted"]


def test_differential_previous_chain_verdicts(work):
    """`verify --previous`: skipped link, wrong sibling, other owner, other agent, seq jump, self, missing predecessor — same classes, under
    every trust setting. The predecessor is held to the SAME anchor as the capsule (a chain cannot hop to another owner's key)."""
    from helpers.common import AGENT, make_tree, basic_files

    src = make_tree(work / "src", basic_files())
    key, seed = bytes(range(32)), hashlib.sha256(b"a").digest()
    anchor = forge.pub_of(seed)

    def mk(out, **kw):
        base = dict(src_dir=src, out_dir=work / out, agent=dict(AGENT), policy={"allow": list(ohcap.DEFAULT_ALLOW)}, recipients=[ohcap.RawRecipient("d", key)],
                    owner_secret_key=seed, ref_key=bytes(32), now="2026-11-28T04:00:00Z")
        base.update(kw)
        return ohcap.create_capsule(**base)

    one = mk("c")
    two = mk("c", seq=2, previous=one.capsule_id, now="2026-11-28T05:00:00Z")
    three = mk("c", seq=3, previous=two.capsule_id, now="2026-11-28T06:00:00Z")
    alt2 = mk("c2", seq=2, previous=one.capsule_id, now="2026-11-28T05:30:00Z")
    other_owner = mk("c3", seq=2, previous=one.capsule_id, owner_secret_key=hashlib.sha256(b"zz").digest())
    other_agent = mk("c4", seq=2, previous=one.capsule_id, agent={**AGENT, "slug": "bria"})
    bad_seq = mk("c5", seq=5, previous=one.capsule_id)
    cases = {
        "2<-1": (two.dir, one.dir, []), "3<-2": (three.dir, two.dir, []), "3<-1": (three.dir, one.dir, ["previous-mismatch"]), "1<-2": (one.dir, two.dir, ["previous-mismatch"]),
        "sibling": (two.dir, alt2.dir, ["previous-mismatch"]), "other owner": (other_owner.dir, one.dir, ["previous-mismatch"]), "other agent": (other_agent.dir, one.dir, ["previous-mismatch"]),
        "seq jump": (bad_seq.dir, one.dir, ["previous-mismatch"]), "self": (two.dir, two.dir, ["previous-mismatch"]), "missing": (two.dir, str(work / "nope"), ["previous-invalid"]),
        "predecessor of another owner": (two.dir, other_owner.dir, ["previous-mismatch"]),
    }
    # no opt-out, the anchor named: a capsule of another owner is refused outright (and still reported as a broken link)
    expect_anchored = {**{k: v[2] for k, v in cases.items()}, "other owner": ["owner-untrusted", "previous-mismatch"], "predecessor of another owner": ["previous-invalid"]}
    for label, (cur, prev, expect) in cases.items():
        for mode, kw, cli in (("anchored", dict(expected_owner_pub=anchor), dict(anchor=anchor)), ("opt-out", dict(allow_untrusted=True), dict(allow=True)),
                              ("no anchor", {}, {})):
            nd = json.loads(node_cli("verify", cur, "--previous", prev, "--json", **cli).stdout)
            py = ohcap.verify_capsule(dir=cur, previous_dir=prev, **kw)
            assert sorted(py.classes()) == sorted({e["class"] for e in nd["errors"]}), (label, mode, py.classes(), nd["errors"])
            assert py.trusted == nd["trusted"], (label, mode)
            if mode == "anchored":
                assert sorted(py.classes()) == expect_anchored[label], (label, py.classes())
            if mode == "opt-out":
                assert sorted(py.classes()) == expect and not py.trusted, (label, py.classes())
            if mode == "no anchor":
                assert "owner-untrusted" in py.classes() and not py.trusted, (label, py.classes())
