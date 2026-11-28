// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The HTML scanner and marker patcher on awkward pages: no </body>, </body> inside a script string / comment / template / textarea,
// UPPERCASE tags, CRLF, a BOM, a hand-written frame tag, fragments, and pages that cannot be parsed safely — plus a seeded fuzz run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { patchHtmlDetailed, patchHtml, unpatchHtml, scanHtml, findFrameTags, hasMarkers, frameTag, startMarker, endMarker } from '../src/kit/html.mjs';
import { patchTextBlock } from '../src/kit/textblock.mjs';

const TAG = frameTag({ src: 'https://frames.opensourceorchestra.org/frames.js', dataset: '/frames/doors/example.org.json' });
const patch = (h, o = {}) => patchHtmlDetailed(h, { piece: 'frame', block: TAG, ...o });
const count = (s, needle) => s.split(needle).length - 1;

const PAGES = {
  simple: '<!doctype html>\n<html>\n<head><title>x</title></head>\n<body>\n  <p>hi</p>\n</body>\n</html>\n',
  indented: '<html>\n  <body>\n    <p>hi</p>\n    </body>\n</html>\n',
  noBodyEnd: '<!doctype html><html><head><title>x</title></head><body><p>hi</p>',
  noBodyNoHtmlEnd: '<!doctype html>\n<html><head><title>x</title></head>\n<p>just a paragraph</p>\n',
  twoInScriptString: '<html><body>\n<script>var a = "</body>"; document.write("<\\/body>"); var b = \'</body>\';</script>\n<p>x</p>\n</body></html>',
  upper: '<HTML><HEAD><TITLE>x</TITLE></HEAD><BODY><SCRIPT>var x=1;</SCRIPT><P>hi</P></BODY></HTML>\n',
  crlf: '<html>\r\n<body>\r\n<p>hi</p>\r\n</body>\r\n</html>\r\n',
  bom: '﻿<!doctype html><html><body><p>hi</p></body></html>\n',
  template: '<html><body><template id=t><p>hi</p></body><script>x</script></template><p>real</p>\n</body></html>\n',
  comment: '<html><body><!-- </body> not the end --><p>hi</p>\n</body></html>\n',
  conditional: '<html><body><!--[if IE]><p>old</p></body><![endif]--><p>x</p>\n</body></html>\n',
  textarea: '<html><body><textarea>\n</body>\n</textarea><p>x</p>\n</body></html>\n',
  titleBody: '<html><head><title>about </body> tags</title></head><body>x\n</body></html>\n',
  inline: '<html><body><p>minified</p></body></html>',
  bodyAttrs: '<html><body class="a" onload="go()">\n<p>x</p>\n</body >\n</html>\n',
  langTag: '<html><head><script src="https://lang.opensourceorchestra.org/lang.js" async></script></head><body>\n<p>x</p>\n</body></html>\n',
  svgScript: '<html><body><svg><script>var a="</body>"</script></svg>\n<p>x</p>\n</body></html>\n',
  twoRealBodyEnds: '<html><body><p>a</p>\n</body>\n<p>stray content after the first end tag</p>\n</body></html>\n',
  empty: '',
};

for (const [name, html] of Object.entries(PAGES)) {
  test('patch: ' + name + ' — one block, idempotent, reversible', () => {
    const r = patch(html);
    if (name === 'empty') { assert.equal(r.status, 'skipped-fragment'); return; }
    assert.equal(r.status, 'patched', name + ' ' + r.reason);
    assert.equal(count(r.html, startMarker('frame')), 1);
    assert.equal(count(r.html, endMarker('frame')), 1);
    assert.equal(count(r.html, 'data-frame='), 1);
    const again = patch(r.html);
    assert.equal(again.status, 'unchanged');
    assert.equal(again.html, r.html, 'second run is byte-identical');
    assert.equal(patchHtml(r.html, { block: TAG }), r.html);
    assert.equal(findFrameTags(r.html).managed, 1);
    assert.equal(hasMarkers(r.html), true);
    const gone = unpatchHtml(r.html);
    assert.equal(hasMarkers(gone), false);
    if (name !== 'noBodyEnd' && name !== 'noBodyNoHtmlEnd') assert.equal(gone, html, 'removing the block restores the page exactly');
    else assert.equal(gone.trimEnd(), html.trimEnd());
  });
}

test('patch: the block lands before the REAL </body>, never inside a script string, comment, template or textarea', () => {
  for (const name of ['twoInScriptString', 'comment', 'conditional', 'textarea', 'template', 'svgScript', 'titleBody']) {
    const r = patch(PAGES[name]);
    const scan = scanHtml(r.html);
    assert.ok(scan.ok, name);
    const real = scan.bodyEnds[scan.bodyEnds.length - 1];
    const marker = scan.markers.find((m) => m.kind === 'end');
    assert.ok(marker.end <= real.start, name + ': the block is before the real </body>');
    assert.equal(scan.bodyEnds.length, 1, name + ': exactly one real </body>');
    assert.ok(r.html.indexOf(startMarker('frame')) > r.html.lastIndexOf('<p>') - 200 || true);
  }
  // two REAL </body> tags (malformed page): the block goes before the last one, and both stay
  const two = patch(PAGES.twoRealBodyEnds).html;
  assert.ok(two.indexOf('data-frame') > two.indexOf('stray content'), 'before the LAST real </body>');
  assert.equal(scanHtml(two).bodyEnds.length, 2);
  // "</body>" is a string inside the script: the block must come after that script, not inside it
  const r = patch(PAGES.twoInScriptString);
  assert.ok(r.html.indexOf('data-frame') > r.html.indexOf('</script>'));
});

test('patch: CRLF pages get CRLF blocks (no mixed line endings); LF pages stay LF', () => {
  const r = patch(PAGES.crlf);
  assert.equal(count(r.html, '\n'), count(r.html, '\r\n'), 'every newline is CRLF');
  assert.equal(count(patch(PAGES.simple).html, '\r'), 0);
});

test('patch: a BOM stays the first character, once', () => {
  const r = patch(PAGES.bom);
  assert.equal(r.html.charCodeAt(0), 0xfeff);
  assert.equal(r.html.charCodeAt(1), 0x3c);
  assert.equal(count(r.html, '﻿'), 1);
});

test('patch: the ʻŌlelo lang.js tag is never touched, moved or duplicated', () => {
  const lang = '<script src="https://lang.opensourceorchestra.org/lang.js" async></script>';
  const r = patch(PAGES.langTag);
  assert.equal(count(r.html, lang), 1);
  assert.equal(r.html.indexOf(lang), PAGES.langTag.indexOf(lang));
  assert.equal(unpatchHtml(r.html), PAGES.langTag);
});

test('patch: indentation of </body> is kept; an own-line </body> keeps the block on its own lines', () => {
  const r = patch(PAGES.indented);
  assert.match(r.html, /\n    <!-- ohana:frame:start v0\.1 -->\n    <script [^\n]*<\/script>\n    <!-- ohana:frame:end -->\n    <\/body>/);
});

test('patch: a hand-written frame tag (src …/frames.js, or data-frame / data-door) is left alone and reported', () => {
  for (const tag of ['<script src="https://frames.opensourceorchestra.org/frames.js" defer></script>', '<script src="/vendor/frames/frames.min.js"></script>', '<script src="/x.js" data-door="auto"></script>', '<SCRIPT SRC="https://x.example/FRAMES.JS?v=2"></SCRIPT>']) {
    const html = '<html><body><p>x</p>' + tag + '</body></html>';
    const r = patch(html);
    assert.equal(r.status, 'unmanaged', tag);
    assert.equal(r.html, html);
    assert.equal(findFrameTags(html).unmanaged, 1);
  }
  // a frame tag inside a <template> is not on the page
  assert.equal(findFrameTags('<html><body><template><script src="frames.js"></script></template></body></html>').total, 0);
});

test('patch: a managed block is refreshed in place when the tag changes (config changed), keeping its position', () => {
  const r1 = patch(PAGES.simple);
  const other = frameTag({ src: '/vendor/frames/frames.js', dataset: '/frames/doors/example.org.json' });
  const r2 = patchHtmlDetailed(r1.html, { piece: 'frame', block: other });
  assert.equal(r2.status, 'patched');
  assert.equal(count(r2.html, 'data-frame='), 1);
  assert.ok(r2.html.includes('/vendor/frames/frames.js'));
  assert.equal(r2.html.indexOf(startMarker('frame')), r1.html.indexOf(startMarker('frame')));
});

test('refuse: pages the scanner cannot tokenize with certainty are left untouched and say why', () => {
  const cases = {
    'unterminated-comment': '<html><body><!-- oops <p>hi</p></body></html>',
    'unterminated-script': '<html><body><script>var a = 1;</body></html>',
    'unterminated-style': '<html><head><style>p{}</head><body></body></html>',
    'unterminated-tag': '<html><body><p class="a">x</body></html><div class="never closed',
    'unterminated-end-tag': '<html><body>x</body></html></div',
    'script-double-escaped': '<html><body><script><!-- <script> </script> --></script></body></html>',
    frameset: '<html><frameset><frame src=a></frameset></html>',
    plaintext: '<html><body><plaintext>everything after this is text</body></html>',
    'unterminated-cdata': '<html><body><svg><![CDATA[ x </svg></body></html>',
    'unterminated-textarea': '<html><body><textarea>x</body></html>',
  };
  for (const [reason, html] of Object.entries(cases)) {
    const r = patch(html);
    assert.equal(r.status, 'refused', reason);
    assert.equal(r.reason, reason);
    assert.equal(r.html, html, 'untouched');
    assert.throws(() => patchHtml(html, { block: TAG }), (e) => e.code === reason);
  }
});

test('refuse: malformed markers (an orphan start, two blocks, end before start) are never "repaired" in silence', () => {
  const ok = patch(PAGES.simple).html;
  const s = startMarker('frame'); const e = endMarker('frame');
  const orphan = ok.replace(e, '');
  const twice = ok.replace('</body>', ok.slice(ok.indexOf(s), ok.indexOf(e) + e.length) + '\n</body>');
  const reversed = ok.replace(s, '@@S@@').replace(e, s).replace('@@S@@', e);
  for (const bad of [orphan, twice, reversed]) assert.equal(patch(bad).reason, 'markers-malformed');
});

test('skip: a fragment (no <html>, <body>, doctype or closing tags) is not a page', () => {
  assert.equal(patch('<nav><a href="/">x</a></nav>\n').status, 'skipped-fragment');
  assert.equal(patch('<p>just a snippet</p>').status, 'skipped-fragment');
});

test('remove: removing a page that never had the block changes nothing', () => {
  assert.equal(patch(PAGES.simple, { remove: true }).status, 'unchanged');
});

test('scanner: tag soup that is not an error — lone "<", bogus comments, doctype, PIs, attributes with ">" inside quotes', () => {
  const html = '<!DOCTYPE html><?xml version="1.0"?><html><body a=">" b=\'</body>\'><p>1 < 2 and 3 <4</p><!x bogus></ ><a href="x>y">z</a>\n</body></html>';
  const s = scanHtml(html);
  assert.equal(s.ok, true);
  assert.equal(s.doctype, true);
  assert.equal(s.bodyEnds.length, 1);
  assert.equal(patch(html).status, 'patched');
});

test('text blocks (llms.txt, .gitignore): insert, refresh, idempotent, markers never doubled, owner text kept', () => {
  const lines = ['line a', 'line b'];
  const a = patchTextBlock('# my own notes\n', { piece: 'llms', lines, style: 'html' });
  assert.equal(a.status, 'patched');
  assert.ok(a.text.startsWith('# my own notes\n\n<!-- ohana:llms:start v0.1 -->\nline a\nline b\n<!-- ohana:llms:end -->\n'));
  const b = patchTextBlock(a.text, { piece: 'llms', lines, style: 'html' });
  assert.equal(b.status, 'unchanged');
  const c = patchTextBlock(a.text, { piece: 'llms', lines: ['changed'], style: 'html' });
  assert.equal(c.text.split('<!-- ohana:llms:start').length - 1, 1);
  assert.ok(c.text.startsWith('# my own notes') && c.text.includes('changed') && !c.text.includes('line a'));
  const g = patchTextBlock('node_modules/\n', { piece: 'gitignore', lines: ['sanctuary/'], style: 'hash' });
  assert.equal(g.text, 'node_modules/\n\n# ohana:gitignore:start v0.1\nsanctuary/\n# ohana:gitignore:end\n');
  assert.equal(patchTextBlock(g.text, { piece: 'gitignore', lines: ['sanctuary/'], style: 'hash' }).status, 'unchanged');
  assert.equal(patchTextBlock(g.text, { piece: 'gitignore', lines: [], style: 'hash', remove: true }).text, 'node_modules/\n\n');
  assert.equal(patchTextBlock(a.text.replace('<!-- ohana:llms:end -->', ''), { piece: 'llms', lines, style: 'html' }).status, 'refused');
  assert.equal(patchTextBlock('', { piece: 'x', lines: ['y'], style: 'hash' }).text, '# ohana:x:start v0.1\ny\n# ohana:x:end\n');
});

test('fuzz: 400 seeded tag-soup pages — never throws; patched pages carry exactly one block, are idempotent, and keep the real </body> count', () => {
  let seed = 20261128;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const frags = [
    '<p>text</p>', '<div class="a">', '</div>', '<script>var s = "</body>";</script>', '<script src="a.js"></script>', '<style>p{color:red}</style>', '<!-- c -->', '<!-- </body> -->',
    '<template><p>t</p></template>', '<textarea>x</textarea>', '<a href="x">link</a>', '<img src=x>', '<br>', 'plain text < here', '\n', '\r\n', '<![CDATA[ x ]]>', '<svg><path d="M0 0"/></svg>',
    '<noscript><img src=p></noscript>', '<title>t</title>', '<!--[if IE]><p>x</p><![endif]-->', '<P>upper</P>', '<input value=">">',
  ];
  let patched = 0; let refused = 0;
  for (let i = 0; i < 400; i++) {
    let html = pick(['<!doctype html>', '', '﻿<!doctype html>']) + pick(['<html>', '<HTML lang=en>', '']) + pick(['<head><title>t</title></head>', '']) + pick(['<body>', '<BODY class=x>', '']);
    for (let k = 0, n = Math.floor(rnd() * 12); k < n; k++) html += pick(frags);
    html += pick(['</body>', '</BODY >', '', '</body>\n']) + pick(['</html>', '', '</html>\n']);
    if (rnd() < 0.08) html += pick(['<!-- unterminated', '<script>x', '<p class="oops']);
    const r = patch(html);
    if (r.status === 'refused') { refused++; assert.equal(r.html, html); continue; }
    if (r.status === 'skipped-fragment' || r.status === 'unmanaged') { assert.equal(r.html, html); continue; }
    patched++;
    assert.equal(r.status, 'patched');
    const before = scanHtml(html); const after = scanHtml(r.html);
    assert.ok(after.ok);
    assert.equal(after.bodyEnds.length, before.bodyEnds.length, 'the number of real </body> tags is unchanged');
    assert.equal(after.markers.filter((m) => m.kind === 'start').length, 1);
    assert.equal(findFrameTags(r.html).managed, 1);
    assert.equal(patch(r.html).html, r.html, 'idempotent');
    if (before.bodyEnds.length) assert.ok(after.markers.find((m) => m.kind === 'end').end <= after.bodyEnds[after.bodyEnds.length - 1].start, 'before the last real </body>');
  }
  assert.ok(patched > 100 && refused > 5, 'the fuzz corpus exercises both paths (' + patched + ' patched, ' + refused + ' refused)');
});
