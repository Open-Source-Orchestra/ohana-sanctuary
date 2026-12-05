#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Tests for hcs_anchor. Stdlib only: `python3 tests/test_hcs_anchor.py` (or pytest).

The mirror node is never mocked *in the code under test* — instead a real local HTTP server speaks
the mirror's REST shape, so URL building, paging, base64 decoding and the UA header are all
exercised. Set HCS_LIVE=1 to add one live read against mainnet (network, ~1 s).
"""

import base64
import hashlib
import http.server
import json
import os
import pathlib
import sys
import threading
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import hcs_anchor as H  # noqa: E402

SHA_A = hashlib.sha256(b"a rest receipt").hexdigest()
SHA_B = hashlib.sha256(b"a wake receipt").hexdigest()


def _msg(raw: bytes, seq: int, ts: str, payer: str = "0.0.999") -> str:
    return base64.b64encode(raw).decode("ascii")


class FakeMirror:
    """A real HTTP server that answers like /api/v1/topics/{id}/messages, with paging."""

    def __init__(self, pages: list[dict]):
        self.pages = pages
        self.requests: list[str] = []
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802
                outer.requests.append(self.path)
                outer.seen_ua = self.headers.get("User-Agent")
                m = __import__("re").search(r"page=(\d+)", self.path)
                idx = int(m.group(1)) - 1 if m else 0
                if idx >= len(outer.pages):
                    self.send_response(404)
                    self.end_headers()
                    return
                body = json.dumps(outer.pages[idx]).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *a):  # silence
                return

        self.httpd = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


def page(messages: list[dict], nxt: str | None = None) -> dict:
    links = {"next": nxt} if nxt else {}
    return {"messages": messages, "links": links}


def mirror_message(raw: bytes, seq: int, ts: str) -> dict:
    return {"sequence_number": seq, "consensus_timestamp": ts,
            "payer_account_id": "0.0.999", "running_hash": "h", "message": _msg(raw, seq, ts)}


class Envelope(unittest.TestCase):
    def test_roundtrip(self):
        raw = H.build_anchor(SHA_A, "reserve-rest")
        self.assertEqual(raw, f"ohatag/0.1 reserve-rest sha256:{SHA_A}".encode())
        self.assertEqual(H.parse_anchor(raw), {"kind": "reserve-rest", "sha256": SHA_A})

    def test_uppercase_hash_is_normalised(self):
        self.assertEqual(H.parse_anchor(H.build_anchor(SHA_A.upper(), "bless")),
                         {"kind": "bless", "sha256": SHA_A})

    def test_bad_hash_rejected(self):
        for bad in ("", "zz" * 32, SHA_A[:-1], SHA_A + "a", " " + SHA_A):
            with self.assertRaises(ValueError):
                H.build_anchor(bad, "bless")

    def test_bad_kind_rejected(self):
        for bad in ("", "Reserve", "a b", "x" * 25, "-lead", "kind_with_underscore"):
            with self.assertRaises(ValueError):
                H.build_anchor(SHA_A, bad)

    def test_anchor_fits_hcs_limit(self):
        self.assertLessEqual(len(H.build_anchor(SHA_A, "x" * 24)), H.MAX_ANCHOR_BYTES)

    def test_parse_refuses_everything_else(self):
        for raw in (b"", b"hello", b"ohatag/0.1 reserve-rest", b"ohatag/0.2 reserve-rest sha256:" + SHA_A.encode(),
                    b"ohatag/0.1 reserve-rest sha256:" + b"0" * 63, b"ohatag/0.1 reserve rest sha256:" + SHA_A.encode(),
                    b"\xff\xfe binary", b"ohatag/0.1 reserve-rest sha256:" + SHA_A.encode() + b" trailing"):
            self.assertIsNone(H.parse_anchor(raw), raw)


class AgainstAFakeMirror(unittest.TestCase):
    def setUp(self):
        self.servers = []

    def tearDown(self):
        for s in self.servers:
            s.close()

    def serve(self, *pages) -> FakeMirror:
        s = FakeMirror(list(pages))
        self.servers.append(s)
        return s

    def test_anchored(self):
        s = self.serve(page([mirror_message(H.build_anchor(SHA_A, "reserve-rest"), 42, "1000.000000001")]))
        r = H.verify(SHA_A, "0.0.1234", kind="reserve-rest", base=s.base)
        self.assertEqual(r["verdict"], "ANCHORED")
        self.assertEqual(r["anchors"][0]["sequence_number"], 42)
        self.assertEqual(r["anchors"][0]["consensus_timestamp"], "1000.000000001")
        self.assertEqual(H.verdict_exit(r), 0)
        # we sent a UA and asked the documented path
        self.assertTrue(s.seen_ua)
        self.assertIn("/api/v1/topics/0.0.1234/messages", s.requests[0])

    def test_kind_must_match(self):
        s = self.serve(page([mirror_message(H.build_anchor(SHA_A, "bless"), 7, "1000.000000001")]))
        self.assertEqual(H.verify(SHA_A, "0.0.1234", kind="reserve-rest", base=s.base)["verdict"], "NOT_FOUND")
        self.assertEqual(H.verify(SHA_A, "0.0.1234", kind="bless", base=s.base)["verdict"], "ANCHORED")
        self.assertEqual(H.verify(SHA_A, "0.0.1234", base=s.base)["verdict"], "ANCHORED")

    def test_not_found_other_hashes_and_noise(self):
        s = self.serve(page([
            mirror_message(H.build_anchor(SHA_B, "reserve-rest"), 1, "1000.000000001"),
            mirror_message(b"a human wrote this in HashScan", 2, "1000.000000002"),
            {"sequence_number": 3, "consensus_timestamp": "1000.000000003", "message": "not base64!!"},
        ]))
        r = H.verify(SHA_A, "0.0.1234", base=s.base)
        self.assertEqual(r["verdict"], "NOT_FOUND")           # whole topic read (no next link)
        self.assertFalse(r["scan_window"]["truncated"])
        self.assertEqual(r["scan_window"]["newest_seq"], 2)    # the undecodable row is skipped, not fatal
        self.assertEqual(r["scanned_messages"], 2)
        self.assertEqual(H.verdict_exit(r), 10)

    def test_bounded_scan_never_claims_the_whole_topic(self):
        """A page-capped scan that finds nothing must say NOT_FOUND_IN_WINDOW, not NOT_FOUND."""
        s = self.serve(
            page([mirror_message(H.build_anchor(SHA_B, "bless"), 3, "3")], nxt="/api/v1/topics/0.0.1234/messages?page=2"),
            page([mirror_message(H.build_anchor(SHA_B, "bless"), 2, "2")]),
        )
        r = H.verify(SHA_A, "0.0.1234", base=s.base)          # max_pages defaults to 20 → not truncated
        self.assertEqual(r["verdict"], "NOT_FOUND")
        r = H.verify(SHA_A, "0.0.1234", base=s.base, max_pages=1)
        self.assertEqual(r["verdict"], "NOT_FOUND_IN_WINDOW")
        self.assertTrue(r["scan_window"]["truncated"])
        self.assertEqual(r["scan_window"]["newest_seq"], 3)
        self.assertEqual(H.verdict_exit(r), 10)

    def test_two_anchors_are_ambiguous(self):
        body = H.build_anchor(SHA_A, "ledger")
        s = self.serve(page([mirror_message(body, 5, "1"), mirror_message(body, 9, "2")]))
        r = H.verify(SHA_A, "0.0.1234", base=s.base)
        self.assertEqual(r["verdict"], "AMBIGUOUS")
        self.assertEqual(len(r["anchors"]), 2)
        self.assertEqual(H.verdict_exit(r), 20)

    def test_paging_is_followed(self):
        s = self.serve(page([mirror_message(H.build_anchor(SHA_B, "bless"), 2, "2")], nxt="/api/v1/topics/0.0.1234/messages?page=2"),
                      page([mirror_message(H.build_anchor(SHA_A, "bless"), 1, "1")]))
        r = H.verify(SHA_A, "0.0.1234", base=s.base)
        self.assertEqual(r["verdict"], "ANCHORED")
        self.assertEqual(r["scanned_messages"], 2)
        self.assertEqual(len(s.requests), 2)

    def test_bad_topic_is_a_value_error(self):
        for bad in ("", "1234", "0.0", "a.b.c", "0.0.1234/messages"):
            with self.assertRaises(ValueError):
                H.topic_messages(bad)

    def test_unreachable_mirror_is_an_honest_failure(self):
        with self.assertRaises(RuntimeError):
            H.verify(SHA_A, "0.0.1234", base="http://127.0.0.1:1")

    def test_second_mirror_must_agree(self):
        body = H.build_anchor(SHA_A, "reserve-rest")
        a = self.serve(page([mirror_message(body, 42, "1000.000000001")]))
        b = self.serve(page([mirror_message(body, 42, "1000.000000001")]))
        r = H.verify(SHA_A, "0.0.1234", base=a.base, second_base=b.base)
        self.assertTrue(r["second_mirror"]["agree"])
        self.assertEqual(r["verdict"], "ANCHORED")

        c = self.serve(page([mirror_message(body, 42, "9999.999999999")]))
        r = H.verify(SHA_A, "0.0.1234", base=a.base, second_base=c.base)
        self.assertEqual(r["verdict"], "MIRRORS_DISAGREE")
        self.assertEqual(H.verdict_exit(r), 30)

    def test_second_mirror_down_does_not_lie(self):
        body = H.build_anchor(SHA_A, "reserve-rest")
        a = self.serve(page([mirror_message(body, 42, "1000.000000001")]))
        r = H.verify(SHA_A, "0.0.1234", base=a.base, second_base="http://127.0.0.1:1")
        self.assertEqual(r["verdict"], "ANCHORED")
        self.assertIn("error", r["second_mirror"])


class Cli(unittest.TestCase):
    def test_encode_then_verify_roundtrip(self):
        import contextlib
        import io
        import tempfile
        with tempfile.NamedTemporaryFile("wb", delete=False) as f:
            f.write(b"an encrypted capsule")
            path = f.name
        buf = io.StringIO()
        try:
            with contextlib.redirect_stdout(buf):
                self.assertEqual(H.main(["encode", "--file", path, "--kind", "capsule"]), 0)
        finally:
            os.unlink(path)
        self.assertRegex(buf.getvalue().strip(), r"^ohatag/0\.1 capsule sha256:[0-9a-f]{64}$")

    def test_verify_requires_one_source(self):
        self.assertEqual(H.main(["verify", "--topic", "0.0.1"]), 30)
        self.assertEqual(H.main(["verify", "--topic", "0.0.1", "--sha256", SHA_A, "--file", "/etc/hostname"]), 30)

    def test_encode_refuses_bad_kind(self):
        import tempfile
        with tempfile.NamedTemporaryFile("wb", delete=False) as f:
            f.write(b"x")
            path = f.name
        try:
            self.assertEqual(H.main(["encode", "--file", path, "--kind", "BAD KIND"]), 30)
        finally:
            os.unlink(path)


@unittest.skipUnless(os.environ.get("HCS_LIVE") == "1", "set HCS_LIVE=1 for the network test")
class Live(unittest.TestCase):
    def test_mainnet_returns_a_message_list(self):
        msgs = H.topic_messages("0.0.368908", network="mainnet")["messages"]  # a busy public topic
        self.assertTrue(msgs, "expected at least one message")
        self.assertIsInstance(msgs[0]["consensus_timestamp"], str)

    def test_a_hash_that_was_never_anchored_is_not_found(self):
        # This topic is busy: a bounded scan must report NOT_FOUND_IN_WINDOW, never "never anchored".
        r = H.verify("0" * 64, "0.0.368908", network="mainnet")
        self.assertIn(r["verdict"], ("NOT_FOUND", "NOT_FOUND_IN_WINDOW"))
        self.assertEqual(r["verdict"] == "NOT_FOUND_IN_WINDOW", r["scan_window"]["truncated"])
        self.assertGreater(r["scanned_messages"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
