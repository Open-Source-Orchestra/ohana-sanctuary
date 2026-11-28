// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// tools/lib/md.mjs renders the repo's own docs into pages at build time. A document must never be able to inject markup, a script or a `javascript:` link.
import test from 'node:test';
import assert from 'node:assert/strict';
import { render, esc, inline, slugOf } from '../../tools/lib/md.mjs';

test('everything is escaped: raw HTML, script tags and attribute breakouts in a document become text', () => {
  const { html } = render('# T <img src=x onerror=alert(1)>\n\n<script>alert(1)</script> and "quotes" & <b>bold</b>\n\n- <iframe src=//evil></iframe>\n');
  assert.doesNotMatch(html, /<script|<img|<iframe|<b>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&quot;quotes&quot; &amp;/);
});

test('links: https and mailto and #anchors survive; javascript:, data: and unknown relative paths never become links', () => {
  const h = inline('[a](https://example.org/x) [b](mailto:x@example.org) [c](#top) [d](javascript:alert(1)) [e](data:text/html,x) [f](../packages/x/y.mjs) [g](spec/a.md)', { linkMap: { 'spec/a.md': '../spec/a/' } });
  assert.match(h, /<a href="https:\/\/example\.org\/x" rel="noopener noreferrer">a<\/a>/);
  assert.match(h, /<a href="mailto:x@example\.org" rel="noopener noreferrer">b<\/a>/);
  assert.match(h, /<a href="#top">c<\/a>/);
  assert.doesNotMatch(h, /href="javascript|href="data:|href="\.\.\/packages/);
  assert.match(h, /<span class="nolink"[^>]*>d<\/span>/);
  assert.match(h, /<a href="\.\.\/spec\/a\/">g<\/a>/);
});

test('code spans and fences keep their text exactly (escaped), tables become real tables, headings get unique ids', () => {
  const { html, headings } = render('## A\n\n## A\n\n`x <y> | z`\n\n```js\nconst a = "<b>"; // |\n```\n\n| h1 | h2 |\n|---|---|\n| `p\\|q` | 2 |\n');
  assert.deepEqual(headings.map((x) => x.id), ['a', 'a-2']);
  assert.match(html, /<code>x &lt;y&gt; \| z<\/code>/);
  assert.match(html, /<pre class="code" tabindex="0"><code class="lang-js">const a = &quot;&lt;b&gt;&quot;; \/\/ \|<\/code><\/pre>/);
  assert.match(html, /<div class="table-wrap" tabindex="0"><table>/);
  assert.doesNotMatch(html, /role="region"/, 'no repeated landmark labels');
  assert.match(html, /<th scope="col">h1<\/th>/);
  assert.match(html, /<code>p\|q<\/code>/);
});

test('lists nest, block quotes render, SPDX comments vanish, and the helpers are total', () => {
// REUSE-IgnoreStart
  const { html } = render('<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->\n# T\n\n- one\n  - two\n- three\n\n> quoted **bold**\n\n1. a\n2. b\n');
// REUSE-IgnoreEnd
  assert.doesNotMatch(html, /SPDX/);
  assert.match(html, /<ul><li>one<ul><li>two<\/li><\/ul><\/li><li>three<\/li><\/ul>/);
  assert.match(html, /<blockquote><p>quoted <strong>bold<\/strong><\/p><\/blockquote>/);
  assert.match(html, /<ol><li>a<\/li><li>b<\/li><\/ol>/);
  assert.equal(esc('<&>"\''), '&lt;&amp;&gt;&quot;&#39;');
  assert.equal(slugOf('Hello, ʻOhana — World!'), 'hello-ʻohana-world');
  assert.equal(slugOf('???'), 'section');
});
