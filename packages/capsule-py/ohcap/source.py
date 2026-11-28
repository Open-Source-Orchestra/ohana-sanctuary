# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Storage sources: how restore reads a capsule.

A *source* is a callable ``source(name, limit=None) -> bytes | None`` over the object names ``capsule.json``,
``capsule.sig``, ``manifest.enc`` and ``chunks/<64 hex>.chunk`` (``None`` = not there). Restore calls it only for the
header, the signature, the manifest and the chunk files the hydration level needs, each at most once — so a counting
adapter can prove that selective restore touches only what it must. ``limit`` (when the source says it
``supports_limit``) caps the bytes read so a hostile oversized file cannot exhaust memory.
"""

from __future__ import annotations

import errno
import os
import re
import stat

from .errors import CapsuleError
from .fsio import O_CLOEXEC, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK, read_fd_limited

CHUNK_FILE_RE = re.compile(r"[0-9a-f]{64}\.chunk")
_OBJECT_RE = re.compile(r"capsule\.json|capsule\.sig|manifest\.enc|chunks/[0-9a-f]{64}\.chunk")
FIXED_NAMES = ("capsule.json", "capsule.sig", "manifest.enc")


def chunk_object_name(hex_name: str) -> str:
    return f"chunks/{hex_name}.chunk"


class FsSource:
    """Reads a capsule directory. Refuses symlinks (a symlinked object or ``chunks`` directory is never followed)."""

    supports_limit = True

    def __init__(self, directory: str | os.PathLike | bytes):
        self.root = os.fsencode(os.fspath(directory))

    def __call__(self, name: str, limit: int | None = None) -> bytes | None:
        if not _OBJECT_RE.fullmatch(name):
            raise CapsuleError("source-unreadable", "unknown object name")
        dir_fd = None
        try:
            if name.startswith("chunks/"):
                dir_fd = os.open(os.path.join(self.root, b"chunks"), os.O_RDONLY | O_CLOEXEC | O_DIRECTORY | O_NOFOLLOW)
                fd = os.open(name[7:].encode("ascii"), os.O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK, dir_fd=dir_fd)
            else:
                fd = os.open(os.path.join(self.root, name.encode("ascii")), os.O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK)
        except FileNotFoundError:
            return None
        except OSError as e:
            if e.errno in (errno.ELOOP, errno.ENOTDIR):  # a symlink (or a file) where a plain object/directory must be
                raise CapsuleError("source-unreadable", "a capsule object is a symbolic link or not what it must be") from None
            raise CapsuleError("source-unreadable", "a capsule object cannot be opened") from None
        finally:
            if dir_fd is not None:
                os.close(dir_fd)
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise CapsuleError("source-unreadable", "a capsule object is not a regular file")
            return read_fd_limited(fd, limit)
        except OSError:
            raise CapsuleError("source-unreadable", "a capsule object cannot be read") from None
        finally:
            os.close(fd)


def fs_source(directory: str | os.PathLike | bytes) -> FsSource:
    return FsSource(directory)


def call_source(source, name: str, limit: int | None) -> bytes | None:
    """Fetch ``name`` from ``source`` — any exception other than ``CapsuleError`` becomes ``source-unreadable`` (with no
    detail: it could carry paths or secrets)."""
    try:
        data = source(name, limit) if getattr(source, "supports_limit", False) else source(name)
    except CapsuleError:
        raise
    except Exception:  # noqa: BLE001
        raise CapsuleError("source-unreadable", "the storage source failed") from None
    if data is None:
        return None
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise CapsuleError("source-unreadable", "the storage source returned something that is not bytes")
    data = bytes(data)
    return data[:limit] if limit is not None else data


def list_capsule_files(directory: str | os.PathLike | bytes) -> list[str]:
    """The object names a storage adapter must copy: the three fixed files and ``chunks/<hex>.chunk``, sorted."""
    root = os.fsencode(os.fspath(directory))
    names = [n for n in FIXED_NAMES if os.path.isfile(os.path.join(root, n.encode()))]
    cdir = os.path.join(root, b"chunks")
    if os.path.isdir(cdir):
        names += sorted(
            "chunks/" + n.decode("ascii")
            for n in os.listdir(cdir)
            if CHUNK_FILE_RE.fullmatch(n.decode("ascii", "replace")) and os.path.isfile(os.path.join(cdir, n))
        )
    return names
