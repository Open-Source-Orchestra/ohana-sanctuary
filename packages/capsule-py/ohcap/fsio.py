# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Small, careful file-system helpers shared by create / verify / restore.

Everything that touches a path an *untrusted party* could influence opens it with ``O_NOFOLLOW`` and checks the opened
descriptor (``fstat``), never the name. Directory-relative creation uses ``dir_fd`` so a path can never walk out of the
staging directory, whatever a manifest says.
"""

from __future__ import annotations

import errno
import os
import shutil
import stat
from typing import Iterator

from .errors import CapsuleError

O_CLOEXEC = getattr(os, "O_CLOEXEC", 0)
O_NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)
O_DIRECTORY = getattr(os, "O_DIRECTORY", 0)
O_NONBLOCK = getattr(os, "O_NONBLOCK", 0)


def errno_code(exc: OSError) -> str:
    """``eacces`` · ``eio`` … (lowercase symbolic errno; ``unknown`` when there is none)."""
    return (errno.errorcode.get(exc.errno or 0, "unknown")).lower()


def open_regular(path: bytes | str) -> int:
    """Open a *regular file* for reading without following a final symlink and without blocking on FIFOs.
    Raises ``OSError`` (``ELOOP`` for a symlink) or ``CapsuleError('source-unreadable')`` for a non-regular file."""
    fd = os.open(path, os.O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            raise CapsuleError("source-unreadable", "not a regular file")
        return fd
    except BaseException:
        os.close(fd)
        raise


def read_fd_limited(fd: int, limit: int | None) -> bytes:
    """Read a descriptor to EOF, or at most ``limit`` bytes."""
    chunks: list[bytes] = []
    remaining = limit
    while True:
        want = 1 << 20 if remaining is None else min(1 << 20, remaining)
        if want == 0:
            break
        block = os.read(fd, want)
        if not block:
            break
        chunks.append(block)
        if remaining is not None:
            remaining -= len(block)
    return b"".join(chunks)


def iter_fd(fd: int, block: int = 1 << 20) -> Iterator[bytes]:
    while True:
        data = os.read(fd, block)
        if not data:
            return
        yield data


def write_new_file(path: str | bytes, data: bytes, mode: int = 0o644) -> None:
    """Create ``path`` (must not exist), write ``data``, fsync, set the exact ``mode`` (umask-independent)."""
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | O_CLOEXEC | O_NOFOLLOW, mode)
    try:
        view = memoryview(data)
        while view:
            n = os.write(fd, view)
            view = view[n:]
        os.fchmod(fd, mode)
        os.fsync(fd)
    finally:
        os.close(fd)


def fsync_dir(path: str | bytes) -> None:
    try:
        fd = os.open(path, os.O_RDONLY | O_CLOEXEC | O_DIRECTORY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def rmtree_quiet(path: str | bytes) -> None:
    """Delete a directory tree we created. Never follows symlinks (``shutil.rmtree`` refuses to on a symlinked root)."""
    try:
        shutil.rmtree(path)
    except FileNotFoundError:
        pass
    except OSError:
        # last resort: make everything writable and retry once
        for root, dirs, _files in os.walk(path):
            for d in dirs:
                try:
                    os.chmod(os.path.join(root, d), 0o700)
                except OSError:
                    pass
        shutil.rmtree(path, ignore_errors=True)
