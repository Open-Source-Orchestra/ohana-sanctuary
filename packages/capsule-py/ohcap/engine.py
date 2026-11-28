# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The shared core of deep verify and restore: open the manifest, authenticate and decrypt chunks, cut group streams
into files and check every file's SHA-256.

Order of checks per needed chunk, in index order (spec vectors README §1.4 (9)): missing → name ≠ SHA-256 of the bytes →
tag failure → wrong plaintext length. File hashes (10) are judged after the chunks: a hash mismatch is *remembered* and
raised only after every needed chunk passed, so a chunk-level failure always wins over a file-level one.
"""

from __future__ import annotations

import hashlib
from typing import Callable, Iterable, Protocol

from . import b64u
from .errors import CapsuleError
from .header import capsule_aad
from .manifest import FileInfo, GroupInfo, Manifest, parse_manifest
from .prims import InvalidTag, aead_open, be64, ct_equal, hkdf, sha256_hex
from .source import chunk_object_name

MANIFEST_INFO = b"ohana-capsule/0.1/manifest"
CHUNK_INFO = b"ohana-capsule/0.1/chunk/"

Fetch = Callable[[str, "int | None"], "bytes | None"]


def open_manifest(header: dict, cdk: bytes, manifest_enc: bytes) -> Manifest:
    """Decrypt and validate the manifest (``manifest-decrypt-failed`` / ``manifest-malformed``)."""
    key = hkdf(cdk, MANIFEST_INFO, 32)
    try:
        plain = aead_open(key, b64u.decode_fixed(header["manifest"]["nonce"], 12), capsule_aad(header) + b"manifest", manifest_enc)
    except InvalidTag:
        raise CapsuleError("manifest-decrypt-failed", "the manifest does not authenticate under this key") from None
    return parse_manifest(plain, header)


def expected_plain_len(group: GroupInfo, k: int, chunk_size: int) -> int:
    """Plaintext length of the ``k``-th chunk (0-based) of ``group``: ``chunk_size`` except the last, which is the remainder."""
    return min(chunk_size, group.bytes - k * chunk_size)


def open_chunk(header: dict, aad: bytes, cdk: bytes, index: int, name: str, plain_len: int, fetch: Fetch) -> bytes:
    """Fetch chunk ``index`` (file name ``name``), check its name, authenticate it and check its length. Returns plaintext."""
    # no chunk file of this capsule is longer than chunk_size + 16 (the tag): that is all a hostile store can make us read
    data = fetch(chunk_object_name(name), header["chunk_size"] + 16 + 1)
    if data is None:
        raise CapsuleError("chunk-missing", f"chunk {index} is missing")
    # an oversized store object simply fails the hash check (§13.9)
    if len(data) > header["chunk_size"] + 16 or not ct_equal(sha256_hex(data), name):
        raise CapsuleError("chunk-hash-mismatch", f"chunk {index} does not match its name")
    total = header["chunks"]["count"]
    key = hkdf(cdk, CHUNK_INFO + str(index).encode("ascii"), 32)
    try:
        plain = aead_open(key, b"\x00\x00\x00\x00" + be64(index), aad + be64(index) + be64(total), data)
    except InvalidTag:
        raise CapsuleError("chunk-decrypt-failed", f"chunk {index} does not authenticate") from None
    if len(plain) != plain_len:
        raise CapsuleError("chunk-length-mismatch", f"chunk {index} has the wrong plaintext length")
    return plain


class Sink(Protocol):
    def begin(self, f: FileInfo) -> None: ...
    def write(self, data: bytes) -> None: ...
    def end(self, f: FileInfo, sha_ok: bool) -> None: ...


class GroupFeeder:
    """Cuts a group's plaintext stream into its files (in manifest order), hashing each, reporting to a ``Sink``."""

    def __init__(self, files: list[FileInfo], sink: Sink):
        self.files = iter(files)
        self.sink = sink
        self.cur: FileInfo | None = None
        self.remaining = 0
        self.hasher = hashlib.sha256()
        self.first_bad: FileInfo | None = None

    def _end(self, f: FileInfo) -> None:
        ok = ct_equal(self.hasher.hexdigest(), f.sha256)
        self.sink.end(f, ok)
        if not ok and self.first_bad is None:
            self.first_bad = f

    def start(self) -> None:
        """Begin the next non-empty file (empty files begin and end immediately)."""
        while True:
            f = next(self.files, None)
            if f is None:
                self.cur = None
                return
            self.sink.begin(f)
            self.hasher = hashlib.sha256()
            if f.bytes == 0:
                self._end(f)
                continue
            self.cur, self.remaining = f, f.bytes
            return

    def feed(self, data: bytes) -> None:
        view = memoryview(data)
        while len(view):
            if self.cur is None:
                raise CapsuleError("stream-length-mismatch", "the group stream is longer than its files")
            take = view[: self.remaining]
            piece = bytes(take)
            self.sink.write(piece)
            self.hasher.update(piece)
            self.remaining -= len(piece)
            view = view[len(piece):]
            if self.remaining == 0:
                done = self.cur
                self._end(done)
                self.start()

    def finish(self) -> None:
        if self.cur is not None:
            raise CapsuleError("stream-length-mismatch", "the group stream is shorter than its files")


def stream_groups(header: dict, manifest: Manifest, cdk: bytes, groups: Iterable[GroupInfo], fetch: Fetch, sink: Sink) -> None:
    """Restore-style pass: fail at the first chunk-level problem; file-hash mismatches are raised after all chunks."""
    aad = capsule_aad(header)
    chunk_size = header["chunk_size"]
    first_bad: FileInfo | None = None
    for g in groups:
        feeder = GroupFeeder(manifest.files_of(g.name), sink)
        feeder.start()
        for k, index in enumerate(g.chunks):
            plain = open_chunk(header, aad, cdk, index, manifest.chunk_names[index], expected_plain_len(g, k, chunk_size), fetch)
            feeder.feed(plain)
        feeder.finish()
        if feeder.first_bad is not None and first_bad is None:
            first_bad = feeder.first_bad
        done = getattr(sink, "group_done", None)
        if done is not None:  # (restore's sink refreshes its staging marker: "still working", §13.9)
            done()
    if first_bad is not None:
        raise CapsuleError("file-hash-mismatch", f"{first_bad.path} does not match its recorded SHA-256")


class _HashOnly:
    def begin(self, f: FileInfo) -> None:
        pass

    def write(self, data: bytes) -> None:
        pass

    def end(self, f: FileInfo, sha_ok: bool) -> None:
        pass


def deep_check(header: dict, manifest: Manifest, cdk: bytes, fetch: Fetch) -> list[CapsuleError]:
    """Verify-deep pass: every chunk is checked independently (the *set* of problems is reported); a group whose chunks
    all verified also has every file hash checked."""
    errors: list[CapsuleError] = []
    aad = capsule_aad(header)
    chunk_size = header["chunk_size"]
    for g in manifest.groups:
        feeder = GroupFeeder(manifest.files_of(g.name), _HashOnly())
        feeder.start()
        group_ok = True
        for k, index in enumerate(g.chunks):
            try:
                plain = open_chunk(header, aad, cdk, index, manifest.chunk_names[index], expected_plain_len(g, k, chunk_size), fetch)
            except CapsuleError as e:
                errors.append(e)
                group_ok = False
                continue
            if group_ok:
                try:
                    feeder.feed(plain)
                except CapsuleError as e:
                    errors.append(e)
                    group_ok = False
        if group_ok:
            try:
                feeder.finish()
            except CapsuleError as e:
                errors.append(e)
            if feeder.first_bad is not None:
                errors.append(CapsuleError("file-hash-mismatch", f"{feeder.first_bad.path} does not match its recorded SHA-256"))
    return errors
