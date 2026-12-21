# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The manifest (spec §6, §13.2): validation of every field, group, file, offset and chunk range.

The plaintext manifest is authenticated (AES-GCM under the capsule data key) — but its *author* may still be a buggy or
hostile signer, so restore treats it as untrusted data: every path rule (§13.3), the ordering rules, the group/offset
arithmetic and the chunk bookkeeping are checked **before** any chunk is decrypted or any file is written.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from .canon import canonicalize, parse_canonical
from .errors import CapsuleError
from .globs import compile_all
from .header import HEX64_RE, is_int, valid_date, valid_timestamp
from .pathrules import find_collision, group_of, is_safe_segment, is_valid_path, unsafe_why, utf8_key
from .prims import SPEC

MANIFEST_KEYS = frozenset("spec agent groups files chunk_ct_sha256 growth blocked probes policy".split())
SLUG_RE = re.compile(r"[a-z0-9][a-z0-9._-]{0,63}")
GROWTH_TYPE_RE = re.compile(r"[a-z][a-z0-9_]{0,63}")
PROBE_ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,63}")
REASON_RE = re.compile(r"[a-z0-9][a-z0-9:_.+*-]{0,199}")
_CONTROL = re.compile("[\\x00-\\x1f\\x7f-\\x9f]")
PROBE_KINDS = {
    "file-contains": frozenset("id kind path needle".split()),
    "file-sha256": frozenset("id kind path sha256".split()),
    "json-path": frozenset("id kind path pointer equals".split()),
}
MAX_NOT_ALLOWED_LISTED = 2000

# Count and size caps (spec §13.9, CAP-5) — the numbers of the Node reference, so a manifest one implementation accepts the other accepts too, and a
# hostile (correctly signed) manifest cannot pin the verifier on work proportional to something it merely *claims*.
MAX_GLOBS = 256  # policy.allow, policy.deny: entries each
MAX_GROUPS = 100_000
MAX_GROWTH = 100_000
MAX_BLOCKED = 200_000
MAX_PROBES = 1000
MAX_BLOCKED_PATH = 65_536  # characters = Unicode code points (§13.2); a too-long path is recorded in full (§13.9)
MAX_POINTER = 1024  # characters


def _bad(msg: str) -> CapsuleError:
    return CapsuleError("manifest-malformed", msg)


def _well_formed(s: str) -> bool:
    """No lone surrogate (JavaScript ``isWellFormed``): the text can be written as UTF-8."""
    try:
        s.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def _text_ok(s: object, lo: int, hi: int, *, controls: bool) -> bool:
    if not isinstance(s, str) or not _well_formed(s) or not lo <= len(s) <= hi:
        return False
    return not (controls and _CONTROL.search(s))


MAX_NESTING = 16  # containers (arrays / objects) in a probe's ``equals`` and in a growth entry, counting the entry itself (§13.2)
MAX_ARRAY = 10_000
MAX_OBJECT_KEYS = 1000
MAX_SAFE = 2**53


def is_json_value(v: Any, depth: int = 0) -> bool:
    """The reference's ``isJsonValue``: restricted JSON of bounded shape — nesting ≤ 16 (a scalar at depth 17 is already too deep), arrays ≤ 10 000, objects ≤ 1 000 keys,
    integers within ±2^53, well-formed strings (no floats, no non-JSON types)."""
    if depth > MAX_NESTING:
        return False
    if v is None or isinstance(v, bool):
        return True
    if isinstance(v, int):
        return abs(v) <= MAX_SAFE
    if isinstance(v, str):
        return _well_formed(v)
    if isinstance(v, list):
        return len(v) <= MAX_ARRAY and all(is_json_value(x, depth + 1) for x in v)
    if isinstance(v, dict):
        return len(v) <= MAX_OBJECT_KEYS and all(is_json_value(x, depth + 1) for x in v.values())
    return False


# ------------------------------------------------------------------------------------------------ field validators
# Each returns ``None`` (fine) or a short message — callers map it to ``bad-agent`` / ``bad-options`` / ``manifest-malformed``.


def agent_problem(agent: Any) -> str | None:
    if not isinstance(agent, dict) or set(agent.keys()) != {"slug", "name", "born", "lineage"}:
        return "agent must be {slug, name, born, lineage}"
    if not (isinstance(agent["slug"], str) and SLUG_RE.fullmatch(agent["slug"])):
        return "agent.slug must match ^[a-z0-9][a-z0-9._-]{0,63}$"
    if not _text_ok(agent["name"], 1, 200, controls=True):
        return "agent.name must be 1..200 characters without control characters"
    if not valid_date(agent["born"]):
        return "agent.born must be a real YYYY-MM-DD date"
    lin = agent["lineage"]
    if not isinstance(lin, list) or len(lin) > 64 or not all(_text_ok(x, 1, 200, controls=True) for x in lin):
        return "agent.lineage must be at most 64 strings of 1..200 characters without control characters"
    return None


def growth_problem(growth: Any) -> str | None:
    if not isinstance(growth, list):
        return "growth must be a list"
    if len(growth) > MAX_GROWTH:
        return f"growth has more than {MAX_GROWTH} entries"
    for e in growth:
        if not isinstance(e, dict) or not {"t", "type", "ref", "hash"} <= set(e.keys()):
            return "growth entry needs t, type, ref, hash"
        if not valid_timestamp(e["t"]):
            return "growth.t must be an RFC 3339 UTC timestamp"
        if not (isinstance(e["type"], str) and GROWTH_TYPE_RE.fullmatch(e["type"])):
            return "growth.type must match ^[a-z][a-z0-9_]{0,63}$"
        if not _text_ok(e["ref"], 1, 1024, controls=True):
            return "growth.ref must be 1..1024 characters without control characters"
        if e["hash"] is not None and not (isinstance(e["hash"], str) and HEX64_RE.fullmatch(e["hash"])):
            return "growth.hash must be 64 lowercase hex characters or null"
        if not is_json_value(e):
            return "growth entry is too deeply nested or not restricted JSON"
        try:
            if len(canonicalize(e)) > 4096:
                return "growth entry larger than 4096 bytes"
        except CapsuleError:
            return "growth entry is not restricted JSON"
    return None


def probes_problem(probes: Any, file_paths: set[str]) -> str | None:
    if not isinstance(probes, list):
        return "probes must be a list"
    if len(probes) > MAX_PROBES:
        return f"more than {MAX_PROBES} probes"
    seen: set[str] = set()
    for p in probes:
        if not isinstance(p, dict) or not isinstance(p.get("kind"), str) or p["kind"] not in PROBE_KINDS:
            return "probe kind must be file-contains, file-sha256 or json-path"
        if set(p.keys()) != PROBE_KINDS[p["kind"]]:
            return "probe has missing or unknown fields"
        if not (isinstance(p["id"], str) and PROBE_ID_RE.fullmatch(p["id"])) or p["id"] in seen:
            return "probe id must match ^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$ and be unique"
        seen.add(p["id"])
        if not isinstance(p["path"], str) or p["path"] not in file_paths:
            return "probe path must be a file of this capsule"
        if p["kind"] == "file-contains" and not _text_ok(p["needle"], 1, 4096, controls=False):
            return "needle must be 1..4096 characters"
        if p["kind"] == "file-sha256" and not (isinstance(p["sha256"], str) and HEX64_RE.fullmatch(p["sha256"])):
            return "sha256 must be 64 lowercase hex characters"
        if p["kind"] == "json-path":
            ptr = p["pointer"]
            if not isinstance(ptr, str) or (ptr != "" and not ptr.startswith("/")) or not _well_formed(ptr) or len(ptr) > MAX_POINTER:
                return "pointer must be an RFC 6901 JSON pointer of at most 1024 characters"
            if not is_json_value(p["equals"]):
                return "equals must be restricted JSON nested at most 16 deep"
            try:
                canonicalize(p["equals"])
            except CapsuleError:
                return "equals must be restricted JSON"
    return None


def blocked_problem(blocked: Any) -> str | None:
    """Shape of the ``blocked`` list. Creators sort it by (path, reason) in UTF-8 byte order (§13.2); a *reader* does not
    reject another order — the list is report-only metadata, never used to name a file. ``path`` is any well-formed text
    (it can legitimately be empty: ``unsafe-path:empty-path``) and is never opened."""
    if not isinstance(blocked, list):
        return "blocked must be a list"
    if len(blocked) > MAX_BLOCKED:
        return f"blocked has more than {MAX_BLOCKED} entries"
    for b in blocked:
        if not isinstance(b, dict) or set(b.keys()) != {"path", "reason", "action"} or b["action"] != "excluded":
            return "blocked entry must be {path, reason, action: excluded}"
        p, r = b["path"], b["reason"]
        if not isinstance(p, str):
            return "blocked.path must be text"
        if not _well_formed(p):
            return "blocked.path is not valid Unicode text"
        if len(p) > MAX_BLOCKED_PATH:
            return f"blocked.path is longer than {MAX_BLOCKED_PATH} characters"
        if not (isinstance(r, str) and REASON_RE.fullmatch(r)):
            return "blocked.reason has an invalid shape"
    return None


def policy_problem(policy: Any) -> str | None:
    if not isinstance(policy, dict) or set(policy.keys()) != {"allow", "deny"}:
        return "policy must be {allow, deny}"
    for k in ("allow", "deny"):
        v = policy[k]
        if not isinstance(v, list):
            return f"policy.{k} must be a list"
        if len(v) > MAX_GLOBS:
            return f"policy.{k} has more than {MAX_GLOBS} globs"
        try:
            compile_all(v)
        except CapsuleError as e:
            return f"policy.{k}: {e.message}"
    return None


# ------------------------------------------------------------------------------------------------------------ manifest


@dataclass(frozen=True)
class GroupInfo:
    name: str
    kind: str
    chunks: tuple[int, ...]
    bytes: int


@dataclass(frozen=True)
class FileInfo:
    path: str
    sha256: str
    bytes: int
    group: str
    offset: int
    mode: int


@dataclass
class Manifest:
    raw: dict
    groups: list[GroupInfo] = field(default_factory=list)
    files: list[FileInfo] = field(default_factory=list)
    chunk_names: list[str] = field(default_factory=list)
    # built once, in one pass over the files (CAP-5): every lookup below is O(1), so nothing is O(groups × files)
    _by_name: dict[str, GroupInfo] = field(default_factory=dict, init=False, repr=False, compare=False)
    _files_by_group: dict[str, list[FileInfo]] = field(default_factory=dict, init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        self._by_name = {g.name: g for g in self.groups}
        buckets: dict[str, list[FileInfo]] = {g.name: [] for g in self.groups}
        for f in self.files:
            buckets.setdefault(f.group, []).append(f)
        self._files_by_group = buckets

    def group(self, name: str) -> GroupInfo | None:
        return self._by_name.get(name)

    def files_of(self, group: str) -> list[FileInfo]:
        """The files filed under ``group``, in stream order (the stored list — do not modify it)."""
        return self._files_by_group.get(group, [])

    def project_names(self) -> list[str]:
        return [g.name for g in self.groups if g.kind == "project"]


def _group_rank(name: str) -> tuple[int, bytes]:
    return (0, b"") if name == "core" else ((2, b"") if name == "rest" else (1, utf8_key(name)))


def validate_manifest(m: Any, header: dict) -> Manifest:
    """Validate ``m`` (a parsed manifest) against the header; return the typed view. Raises ``manifest-malformed``."""
    if not isinstance(m, dict):
        raise _bad("manifest is not an object")
    if m.get("spec") != header.get("spec", SPEC):  # the manifest names the same spec as its header (0.1 or 0.2)
        raise CapsuleError("unsupported-spec", "the manifest names no spec version, or not the one of its header")
    if set(m.keys()) != MANIFEST_KEYS:
        raise _bad("manifest has missing or unknown fields")
    msg = agent_problem(m["agent"])
    if msg:
        raise _bad(msg)
    chunk_size, total = header["chunk_size"], header["chunks"]["count"]

    # groups ---------------------------------------------------------------------------------------------------------
    raw_groups = m["groups"]
    if not isinstance(raw_groups, list) or not raw_groups:
        raise _bad("a capsule holds at least one group")
    if len(raw_groups) > MAX_GROUPS:
        raise _bad(f"more than {MAX_GROUPS} groups")
    groups: list[GroupInfo] = []
    next_chunk = 0
    for g in raw_groups:
        if not isinstance(g, dict) or set(g.keys()) != {"name", "kind", "chunks", "bytes"}:
            raise _bad("group must be {name, kind, chunks, bytes}")
        name, kind, chunks, nbytes = g["name"], g["kind"], g["chunks"], g["bytes"]
        if not isinstance(name, str) or kind not in ("core", "project", "rest"):
            raise _bad("group name/kind invalid")
        if kind == "core" and name != "core" or kind == "rest" and name != "rest":
            raise _bad("group name does not match its kind")
        if kind == "project" and not (name.startswith("project:") and is_valid_path(name[8:]) and is_safe_segment(name[8:])):
            raise _bad("project group name must be project:<one safe path segment>")
        if not is_int(nbytes) or nbytes < 0:
            raise _bad("group bytes invalid")
        n_chunks = -(-nbytes // chunk_size)
        # compare lengths before anything is built from `bytes`: a hostile size must not make us allocate
        if not isinstance(chunks, list) or len(chunks) != n_chunks or any(not is_int(c) or c != next_chunk + k for k, c in enumerate(chunks)):
            raise _bad("group chunks are not the consecutive range its size requires")
        next_chunk += n_chunks
        groups.append(GroupInfo(name, kind, tuple(chunks), nbytes))
    if next_chunk != total:
        raise _bad("chunk count of the groups differs from the header")
    ranks = [_group_rank(g.name) for g in groups]
    if len({g.name for g in groups}) != len(groups) or ranks != sorted(ranks):
        raise _bad("groups must be unique and ordered core, project:* (byte order), rest")
    gindex = {g.name: i for i, g in enumerate(groups)}

    # files ----------------------------------------------------------------------------------------------------------
    raw_files = m["files"]
    if not isinstance(raw_files, list) or not raw_files:
        raise _bad("a capsule holds at least one file")
    files: list[FileInfo] = []
    offsets = {g.name: 0 for g in groups}
    filed: set[str] = set()  # groups that hold at least one file — one pass, never a scan per group
    last_group, last_path = -1, b""
    for f in raw_files:
        if not isinstance(f, dict) or set(f.keys()) != {"path", "sha256", "bytes", "group", "offset", "mode"}:
            raise _bad("file must be {path, sha256, bytes, group, offset, mode}")
        path = f["path"]
        why = unsafe_why(path)
        if why is not None or path == "restore-report.json":
            raise _bad("a file path breaks the path rules")
        if not (isinstance(f["sha256"], str) and HEX64_RE.fullmatch(f["sha256"])):
            raise _bad("file sha256 invalid")
        if not is_int(f["bytes"]) or f["bytes"] < 0 or not is_int(f["offset"]) or not is_int(f["mode"]) or not 0 <= f["mode"] <= 0o777:
            raise _bad("file bytes/offset/mode invalid")
        group = f["group"]
        if group != group_of(path) or group not in gindex:
            raise _bad("a file is filed under the wrong group")
        gi, key = gindex[group], utf8_key(path)
        if gi < last_group or (gi == last_group and key <= last_path):
            raise _bad("files are not in stream order (group order, then path byte order)")
        if gi != last_group:
            last_group = gi
        last_path = key
        if f["offset"] != offsets[group]:
            raise _bad("a file offset is not the sum of the preceding sizes in its group")
        offsets[group] += f["bytes"]
        filed.add(group)
        files.append(FileInfo(path, f["sha256"], f["bytes"], group, f["offset"], f["mode"]))
    for g in groups:
        if offsets[g.name] != g.bytes:
            raise _bad("a group's size differs from the sum of its files")
        if g.name not in filed:
            raise _bad("a group exists only if a file is filed under it")
    if find_collision(f.path for f in files) is not None:
        raise _bad("file paths collide after case/Unicode folding")

    # chunk names ----------------------------------------------------------------------------------------------------
    names = m["chunk_ct_sha256"]
    if (
        not isinstance(names, list)
        or len(names) != total
        or not all(isinstance(n, str) and HEX64_RE.fullmatch(n) for n in names)
        or len(set(names)) != len(names)
    ):
        raise _bad("chunk_ct_sha256 must list one distinct lowercase sha-256 per chunk")

    # growth / blocked / probes / policy ------------------------------------------------------------------------------
    for problem in (
        growth_problem(m["growth"]),
        blocked_problem(m["blocked"]),
        probes_problem(m["probes"], {f.path for f in files}),
        policy_problem(m["policy"]),
    ):
        if problem:
            raise _bad(problem)
    return Manifest(raw=m, groups=groups, files=files, chunk_names=list(names))


def parse_manifest(data: bytes, header: dict) -> Manifest:
    """Decrypted manifest bytes → validated manifest. Canonical bytes required (spec §13.1)."""
    try:
        m = parse_canonical(data)
    except CapsuleError as e:
        raise _bad(f"manifest is not canonical JSON ({e.message})") from None
    return validate_manifest(m, header)
