// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The kit as a LIBRARY (docs/FORK-YOUR-FAMILY.md, CHANGELOG.md 1.0.0): one git-tag dependency, one subpath per package.
// Test id: e2e/library-entry.
//   1 · every target of the root package.json "exports" map exists (a wildcard's folder exists)
//   2 · the browser entries (capsule-web · door-kit · gift-rail/browser · ens-names) reach NO non-relative import: no `node:`, no bare package
//   3 · gift-rail/browser = gift-rail minus the file-system registry loader, name for name
//   4 · the family-birth chain through the package's OWN name (Node self-reference = what a consumer's import sees):
//       soul keys (WebCrypto) → the door (buildKit, pure) → the agent's first capsule + restore → the five lines signed by a SYNTHETIC wallet → x402-bless
// MUTATION TWIN: the graph walker flags a planted `import 'node:fs'`.
// Offline: no network, no port, nothing written outside memory.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO } from '../lib/env.mjs';

const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));

/** every non-relative specifier reachable from `entry` through relative imports (comments stripped first) */
function foreignImports(entry, read = (f) => readFileSync(f, 'utf8')) {
  const seen = new Set(), bad = [], stack = [resolve(entry)];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const src = read(f).replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"\n;]*?\bfrom\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const sp = m[1] || m[2] || m[3];
      if (sp.startsWith('.')) stack.push(resolve(dirname(f), sp)); else bad.push(sp);
    }
  }
  return { files: seen.size, bad: [...new Set(bad)] };
}

describe('e2e/library-entry', () => {
  it('1 · the root package stays private (law L19) and every exports target exists', () => {
    assert.equal(pkg.private, true, 'consumed by git tag, never `npm publish` (law L19)');
    assert.ok(pkg.exports && typeof pkg.exports === 'object', 'the root package.json carries an exports map');
    for (const [key, target] of Object.entries(pkg.exports)) {
      const p = join(REPO, target.replace(/\*$/, ''));
      assert.ok(existsSync(p), `${key} → ${target} exists`);
      if (target.endsWith('*')) assert.ok(statSync(p).isDirectory(), `${key}: a wildcard points into a folder`);
    }
  });

  it('2 · the browser entries reach no node: import and no bare package', () => {
    for (const key of ['./capsule-web', './door-kit', './gift-rail/browser', './ens-names']) {
      const { files, bad } = foreignImports(join(REPO, pkg.exports[key]));
      assert.ok(files > 1, key + ' walked its graph');
      assert.deepEqual(bad, [], key + ' is browser-pure');
    }
    // mutation twin: a planted node: import is seen
    const fake = { [resolve('/x/a.mjs')]: "import { b } from './b.mjs';\n", [resolve('/x/b.mjs')]: "// import 'node:path'\nimport { readFileSync } from 'node:fs';\n" };
    assert.deepEqual(foreignImports('/x/a.mjs', (f) => fake[f]).bad, ['node:fs']);
  });

  it('3 · gift-rail/browser = gift-rail minus the file-system registry loader', async () => {
    const node = await import(pathToFileURL(join(REPO, pkg.exports['./gift-rail'])).href);
    const web = await import(pathToFileURL(join(REPO, pkg.exports['./gift-rail/browser'])).href);
    const fsOnly = ['loadRegistry', 'validateRegistryFull', 'readRegistryRaw', 'REGISTRY_PATH', 'SCHEMA_PATH'];
    assert.deepEqual(Object.keys(web).sort(), Object.keys(node).filter((k) => !fsOnly.includes(k)).sort());
  });

  it('4 · the family-birth chain, through the package name', async () => {
    const cw = await import(pkg.name + '/capsule-web');
    const { makeConfig, buildKit } = await import(pkg.name + '/door-kit');
    const gift = await import(pkg.name + '/gift-rail/browser');
    const chains = JSON.parse(readFileSync(join(REPO, pkg.exports['./gift-rail/chains.json']), 'utf8'));
    const { createSyntheticSigner } = await import(pathToFileURL(join(REPO, 'packages', 'gift-rail', 'src', 'demo-wallet.mjs')).href);
    const origin = 'https://kai-family.example';

    const owner = await cw.generateOwnerKeys();                         // 1 · soul keys, client side
    const rec = cw.newRecoveryKey();
    const kit = buildKit(makeConfig({ site: { name: 'Kai Family', origin }, owner: { name: 'Kai' }, agents: [{ slug: 'aria', name: 'Aria', emoji: '🌺', role: 'door steward' }], frame: { host: 'vendored' } }), { level: 2, today: '2026-12-26' });
    assert.ok(kit.ok, 'the door builds: ' + JSON.stringify(kit.errors));
    assert.ok(kit.files.has('agents/aria/SOUL.md') && kit.files.has('.well-known/ohana.json'), 'the door holds the agent pack and the agent surface');

    const enc = new TextEncoder();                                      // 2 · her first capsule, in memory
    const files = new Map([...kit.files].filter(([p]) => p.startsWith('agents/aria/')).map(([p, c]) => [p.slice('agents/aria/'.length), typeof c === 'string' ? enc.encode(c) : c]));
    const cap = await cw.createCapsule({ files, agent: { slug: 'aria', name: 'Aria', born: '2026-12-26', lineage: ['kai', 'aria'] }, policy: { allow: ['**'] },
      recipients: [{ type: 'raw', kid: rec.kid, key: rec.key }], owner, refKey: cw.randomBytes(32), requireRecovery: true, now: '2026-12-26T01:00:00Z' });
    const back = await cw.restoreCapsule({ files: cap.files, recipient: { type: 'raw', kid: rec.kid, key: rec.key }, hydrate: 'full', expectedOwnerPub: owner.publicKey });
    assert.ok(back.ok && back.trusted, 'restored and trusted');
    assert.match(new TextDecoder().decode(back.files.get('SOUL.md')), /machine/i, 'her soul says she is a machine');

    const w = await createSyntheticSigner('library-entry · nobody owns this wallet'); // 3 · the gift rail
    const statement = gift.canonicalStatement({ artist: 'Kai', origin, evm: w.address, signedAt: '2026-12-26T01:00:00Z' });
    const manifest = { protocol: gift.PROTOCOL, artist: 'Kai', slug: 'kai', origin, wallets: { evm: w.address }, statement, signature: w.personalSign(statement), scheme: gift.SCHEME };
    const ver = gift.verifyOwnerManifest(manifest, { origin, now: Date.parse('2026-12-26T02:00:00Z') });
    assert.ok(ver.ok, 'the wallet manifest verifies: ' + ver.reasons);
    const bless = gift.buildX402Bless(chains, gift.resolveRecipients(ver));
    assert.ok(bless.accepts.length >= 1 && bless.accepts.every((a) => a.payTo.toLowerCase() === w.address.toLowerCase()), 'payable only to the signed address');
  });
});
