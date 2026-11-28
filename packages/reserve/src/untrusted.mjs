// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// What a model could read as a boundary (PAʻA HUB-6, the Reserve's half). A visitor's words go into a delimited DATA block; the block is only worth something if nothing inside it can
// look like its closer. So the words are FOLDED first — control characters out, NFKC (a fullwidth `＜＜＜` or a small-form `﹤﹤﹤` becomes the real triple), every invisible format
// character (\p{Cf}: zero-width, word joiner, BOM, soft hyphen, bidi marks, tag characters) removed — and only THEN is the angle triple defanged, so a closer split by an
// invisible character, or written in compatibility forms, is defanged too.
//
// This is the same function as the bell's `neutralise()` (packages/bell/src/untrusted.mjs). It is a copy because neither package imports the other (the Reserve has one sibling, the
// capsule engine); test/untrusted-block.test.mjs holds the two equal on a corpus and on 3 000 seeded random strings, so they cannot drift apart unnoticed.
// It is for the BLOCK only. Trade-off, stated: ZWJ emoji sequences and RTL/Persian joiners are not kept inside the block (the visitor's exact words are never changed elsewhere).

// eslint-disable-next-line no-control-regex
export const neutralise = (raw) => String(raw ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').normalize('NFKC').replace(/\p{Cf}/gu, '').replaceAll('<<<', '‹‹‹').replaceAll('>>>', '›››');
