// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A path-prefixed deploy of the site (build-site --out DIR --base /sanctuary/ --indexable --landing FILE): the frame tag, the dataset and the door links carry the
// prefix, no reference of any page escapes it, noindex is gone only when asked, the landing strip renders from a file outside the repository (no inline script,
// every text escaped, a javascript: link refused), and the static server under a prefix 404s the root. site/ itself stays the root build (--check still passes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderLanding, publishPage, BASE_RE, LANDING_MARK } from '../../tools/build-site.mjs';
import { startServer } from '../../tools/lib/static-server.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = process.env.TMPDIR || '/workspace/tmp';
const walk = (d, base = d, out = []) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p, base, out); else out.push(p.slice(base.length + 1)); } return out; };
const LANDING = {
  kicker: 'A kicker', title: 'A title & a title', lede: 'Synthetic data only. The repository is not public yet.',
  tries: [{ emoji: '🍴', label: 'Wizard', href: '#wizard', see: 'a zip', synthetic: 'the name' }, { emoji: '🌙', label: 'Simulator', href: '#simulator', see: 'encryption', synthetic: 'Aria' }, { emoji: '🧪', label: 'capsule-web', href: '#builders', see: 'vectors', synthetic: 'test data' }],
  links: [{ label: 'Video <b>', href: 'https://example.org/video/' }, { label: 'Home', href: 'https://example.org' }],
  credit: 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana', machines: 'Machines made this, and say so.',
};

test('renderLanding: plain HTML, escaped, every https link rel=noopener, no inline script or style attribute; a javascript: or root-absolute link is refused', () => {
  const html = renderLanding(LANDING);
  assert.match(html, /<section class="landing" id="landing"/);
  assert.ok(html.includes('A title &amp; a title') && html.includes('Video &lt;b&gt;'), 'escaped');
  assert.equal((html.match(/<a /g) || []).length, 5);
  assert.equal((html.match(/rel="noopener noreferrer"/g) || []).length, 2, 'the two https links carry noopener');
  assert.doesNotMatch(html, /<script|<style| style=|target=/);
  for (const bad of ['javascript:alert(1)', '/root', 'http://example.org/', 'data:text/html,x']) {
    assert.throws(() => renderLanding({ ...LANDING, links: [{ label: 'x', href: bad }] }), /landing link refused/, bad);
  }
  assert.throws(() => renderLanding({ ...LANDING, credit: '' }), /credit/);
});

test('publishPage: noindex leaves only when asked; the strip lands only at the marker of index.html; a page without the marker refuses the strip', () => {
  const page = `<head>\n<meta name="robots" content="noindex">\n</head><body>${LANDING_MARK}\n</body>`;
  assert.equal(publishPage(page, 'index.html', {}), page, 'nothing asked → nothing changed (the marker stays, an HTML comment)');
  assert.doesNotMatch(publishPage(page, 'index.html', { indexable: true }), /noindex/);
  assert.match(publishPage(page, 'index.html', { landing: LANDING }), /<section class="landing"/);
  assert.doesNotMatch(publishPage(page, 'blueprint/index.html', { landing: LANDING }), /<section class="landing"/, 'only index.html');
  assert.throws(() => publishPage('<body></body>', 'index.html', { landing: LANDING }), /no <!-- ohana:landing --> marker/);
  assert.ok(readFileSync(join(REPO, 'site/index.html'), 'utf8').includes(LANDING_MARK), 'site/index.html carries the marker');
});

test('BASE_RE: "/" and "/folder/" and "/a/b/" pass; no trailing slash, upper case, "//", ".." or a space fails', () => {
  for (const ok of ['/', '/sanctuary/', '/a/b-c/', '/v0.1/']) assert.ok(BASE_RE.test(ok), ok);
  for (const no of ['', 'sanctuary/', '/sanctuary', '/Sanctuary/', '//', '/a//b/', '/a b/', '/../']) assert.ok(!BASE_RE.test(no), no);
});

test('the CLI refuses --base, --indexable and --landing without --out (site/ stays the root build)', () => {
  for (const args of [['--base', '/x/'], ['--indexable'], ['--base', '/Bad/', '--out', join(TMP, 'never')]]) {
    const r = spawnSync(process.execPath, [join(REPO, 'tools/build-site.mjs'), ...args], { encoding: 'utf8' });
    assert.equal(r.status, 2, args.join(' ') + ': ' + r.stderr);
  }
});

test('a prefixed, indexable build with a landing strip: every reference inside the prefix, no noindex, the strip present — and served under the prefix the root is 404', async () => {
  const dir = mkdtempSync(join(TMP, 'osk-prefix-'));
  const outDir = join(dir, 'out');
  const landingFile = join(dir, 'landing.json');
  writeFileSync(landingFile, JSON.stringify(LANDING));
  try {
    const r = spawnSync(process.execPath, [join(REPO, 'tools/build-site.mjs'), '--out', outDir, '--origin', 'https://example.org', '--base', '/sanctuary/', '--indexable', '--landing', landingFile, '--quiet'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const pages = walk(outDir).filter((f) => f.endsWith('.html') && !f.startsWith('previews/') && !f.startsWith('vendor/') && !f.startsWith('qa/'));
    assert.ok(pages.length >= 8, 'pages: ' + pages.length);
    for (const p of pages) {
      const html = readFileSync(join(outDir, p), 'utf8');
      assert.doesNotMatch(html, /<meta name="robots"/, p + ': indexable');
      assert.match(html, /<script src="\/sanctuary\/vendor\/frames\/frames\.js" data-frame="\/sanctuary\/frames\/doors\/example\.org\.json" defer><\/script>/, p + ': the frame tag carries the prefix');
      // no root-absolute reference outside the prefix (the wizard's example tag text in a <pre> is words, not a reference)
      const refs = [...html.replace(/<pre\b[\s\S]*?<\/pre>/g, '').matchAll(/\s(?:src|href|action|data-src|data-frame)="(\/[^"]*)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('/sanctuary/'));
      assert.deepEqual(refs, [], p + ': root-absolute references escaping the prefix');
      assert.match(html, /Open Source Orchestra/, p + ': the credit line');
    }
    const index = readFileSync(join(outDir, 'index.html'), 'utf8');
    assert.ok(index.includes('<section class="landing" id="landing"') && !index.includes(LANDING_MARK), 'the strip replaced the marker');
    assert.match(index, /Alpha preview · synthetic data only · nothing deployed or connected to real memory/, 'the honest banner stays');
    const ds = JSON.parse(readFileSync(join(outDir, 'frames/doors/example.org.json'), 'utf8'));
    const hrefs = JSON.stringify(ds).match(/"href":"[^"]*"/g);
    assert.ok(hrefs.length >= 4 && hrefs.every((h) => /"href":"(\/sanctuary\/|https:\/\/)/.test(h)), 'dataset door links: ' + hrefs.join(' '));
    assert.equal(JSON.parse(readFileSync(join(outDir, 'ohana.config.json'), 'utf8')).site.base, '/sanctuary/');
    // the same build without the flags is the root build: noindex on, marker untouched, tag at /
    const r2 = spawnSync(process.execPath, [join(REPO, 'tools/build-site.mjs'), '--out', join(dir, 'root'), '--origin', 'https://example.org', '--quiet'], { encoding: 'utf8' });
    assert.equal(r2.status, 0, r2.stderr);
    const rootIndex = readFileSync(join(dir, 'root/index.html'), 'utf8');
    assert.ok(/<meta name="robots" content="noindex">/.test(rootIndex) && rootIndex.includes(LANDING_MARK) && /src="\/vendor\/frames\/frames\.js"/.test(rootIndex));
    // served under the prefix: the root is 404, /sanctuary → 301 → /sanctuary/, the page and the frame are 200, a dot-file stays 404
    const srv = await startServer(outDir, { port: 18446, maxPort: 18449, prefix: '/sanctuary/' });
    try {
      const st = async (p, o = {}) => (await fetch(srv.url + p, { redirect: 'manual', ...o })).status;
      assert.equal(await st('/'), 404);
      assert.equal(await st('/index.html'), 404);
      assert.equal(await st('/vendor/frames/frames.js'), 404, 'a root-absolute reference that escaped the prefix would 404 here');
      assert.equal(await st('/sanctuary'), 301);
      assert.equal(await st('/sanctuary/'), 200);
      assert.equal(await st('/sanctuary/vendor/frames/frames.js'), 200);
      assert.equal(await st('/sanctuary/frames/doors/example.org.json'), 200);
      assert.equal(await st('/sanctuary/.git/config'), 404);
    } finally { await srv.close(); }
    await assert.rejects(startServer(outDir, { port: 18446, maxPort: 18449, prefix: 'sanctuary' }), /prefix must be/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('mutation twin: a build whose kit ignores site.base would leave the tag at the root — the assertion above catches it (checked on the pure function)', async () => {
  const { framePaths } = await import('../../packages/door-kit/src/kit/dataset.mjs');
  const { validateConfig } = await import('../../packages/door-kit/src/kit/config.mjs');
  const v = validateConfig({ spec: 'ohana-door/0.1', site: { name: 'x', origin: 'https://example.org', base: '/sanctuary/' }, owner: { name: 'the ʻohana' }, agents: [], frame: { host: 'vendored' }, sanctuary: { enabled: false } });
  const cfg = v.config;
  assert.ok(cfg && v.ok, 'config accepted: ' + JSON.stringify(v.errors));
  const p = framePaths(cfg);
  assert.equal(p.src, '/sanctuary/vendor/frames/frames.js');
  assert.equal(p.datasetUrl, '/sanctuary/frames/doors/example.org.json');
  const broken = framePaths({ ...cfg, site: { ...cfg.site, base: '/' } });
  assert.notEqual(broken.src, p.src, 'the twin: with base forgotten the tag sits at the root');
});
