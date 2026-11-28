// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The Content-Security-Policy the DOOR KIT writes into the `csp` block of a page that wears the frame — as DECIDED (28 Nov, integration issue
// I-11, option b): the room pages (theater, radio) ship a stand-alone policy that would stop the frame, so the kit regenerates the block from
// the door's config. This file is the tests' ORACLE of that decision: the shape, written down once, for the page-side tests to judge pages by
// (pit-kit's own tests cannot import the Door Kit's generator for its own sake; they import it to compare — see csp-block.test.mjs).
//
//   default-src 'none'; script-src 'self' <frame-origin>; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: <media-origins>;
//   media-src 'self' blob: <media-origins>; connect-src 'self' <hub-origin> <frame-origin>; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'
//
// `'unsafe-inline'` is in `style-src` ONLY, because the frame injects <style> elements and a style cannot run script; there is no `'unsafe-eval'`
// and no inline script anywhere (the pages carry none, and the tests below assert it). A frame served from the page's own origin (vendored)
// adds no frame origin.
import { escHtml } from '../../src/project.mjs';

export function kitPolicy({ frameOrigins = [], hubOrigins = [], mediaOrigins = [] } = {}) {
  const list = (xs) => (xs.length ? ' ' + [...new Set(xs)].sort().join(' ') : '');
  return [
    "default-src 'none'",
    `script-src 'self'${list(frameOrigins)}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${list(mediaOrigins)}`,
    `media-src 'self' blob:${list(mediaOrigins)}`,
    `connect-src 'self'${list(hubOrigins)}${list(frameOrigins)}`,
    "font-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'"
  ].join('; ');
}
export const kitCspMeta = (o) => `<meta http-equiv="Content-Security-Policy" content="${escHtml(kitPolicy(o))}">`;
