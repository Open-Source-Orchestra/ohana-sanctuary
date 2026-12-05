# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The shared ohatag/0.1 vectors (../../spec/vectors/ohatag-v1.json), run by Python. The Node side (test/envelope.test.mjs) runs the same file:
byte-identical output for every valid case, a refusal for every invalid case, the same parse verdicts. Every digest in the file is synthetic."""

import base64
import json
import pathlib
import sys
import unittest

HERE = pathlib.Path(__file__).resolve()
sys.path.insert(0, str(HERE.parents[1]))
import hcs_anchor as H  # noqa: E402

VECTORS = json.loads((HERE.parents[2] / "spec" / "vectors" / "ohatag-v1.json").read_text("utf-8"))


class SharedVectors(unittest.TestCase):
    def test_file_shape(self):
        self.assertEqual(VECTORS["spec"], H.VERSION)
        self.assertEqual(VECTORS["max_bytes"], H.MAX_ANCHOR_BYTES)
        self.assertEqual(VECTORS["kind_regex"], H.KIND_RE.pattern.replace(r"\Z", "$"))  # Python anchors with \Z (see hcs_anchor.py)
        self.assertTrue(VECTORS["valid"] and VECTORS["invalid"] and VECTORS["parse"])

    def test_valid_cases_are_byte_exact(self):
        for v in VECTORS["valid"]:
            with self.subTest(note=v["note"]):
                raw = H.build_anchor(v["sha256_in"], v["kind"])
                self.assertEqual(raw, v["bytes_ascii"].encode("ascii"))
                self.assertEqual(base64.b64encode(raw).decode("ascii"), v["bytes_base64"])
                self.assertEqual(len(raw), v["length"])
                self.assertLessEqual(len(raw), H.MAX_ANCHOR_BYTES)
                self.assertEqual(H.parse_anchor(raw), {"kind": v["kind"], "sha256": v["sha256_in"].lower()})

    def test_invalid_cases_are_refused(self):
        for v in VECTORS["invalid"]:
            with self.subTest(why=v["why"]):
                with self.assertRaises(ValueError):
                    H.build_anchor(v["sha256_in"], v["kind"])

    def test_parse_cases(self):
        for v in VECTORS["parse"]:
            with self.subTest(why=v["why"]):
                self.assertEqual(H.parse_anchor(base64.b64decode(v["raw_base64"])), v["expect"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
