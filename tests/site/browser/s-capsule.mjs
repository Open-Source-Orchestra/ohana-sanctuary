// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// capsule-web in Chromium: the SAME byte-exact vectors Node and Python pass, cross-restore with the Node reference both ways (all three wrap types,
// all three hydration levels), wrong key, tamper classes, the secret scan, and selective restore proven by counting what was fetched — in the page.
import { mkdirSync, writeFileSync, readFileSync, rmSync, mkdtempSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const TREE = {
  'core/SOUL.md': 'I am a test soul: a machine.\n'.repeat(5),
  'core/fork.json': '{"slug":"t","lineage":["t"]}\n',
  'project-packs/example.org/memory/notes.md': 'door notes — '.repeat(30),
  'project-packs/example.org/tasks/a.json': '{"id":"a","status":"open"}\n',
  'memory/café-☕.md': 'unicode path, NFC — '.repeat(20),
  'memory/empty.txt': '',
  'skills/readme.md': 'rest group — '.repeat(40),
};
const CHUNK = 64;
const AGENT = { slug: 't', name: 'Test', born: '2026-11-28', lineage: ['t'] };
const POLICY = { allow: ['core/**', 'memory/**', 'skills/**', 'project-packs/**'] };
const groupOf = (p) => (p.startsWith('core/') ? 'core' : p.startsWith('project-packs/example.org/') ? 'project' : 'rest');

export async function run(S) {
  const { scenario, assert, REPO, SITE } = S;
  const core = await import(pathToFileURL(join(REPO, 'packages/capsule-core/src/index.mjs')).href);
  const vectors = JSON.parse(readFileSync(join(SITE, 'data/vectors/capsule-v1.json'), 'utf8'));
  const b64 = (u8) => Buffer.from(u8).toString('base64');
  const tmpdir = () => mkdtempSync(join(process.env.TMPDIR || '/workspace/tmp', 'osk-cap-'));
  const expectedFor = (hydrate) => Object.fromEntries(Object.entries(TREE).filter(([p]) => hydrate === 'full' || (hydrate === 'core' ? groupOf(p) === 'core' : groupOf(p) !== 'rest')));

  await scenario('CAPSULE-WEB vectors in the browser: every conformance row (byte-exact create, every restore × recipient, negative and hostile cases, the shared secrets corpus) passes', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const { runConformance } = await import('./js/capsule-web-conformance.mjs');
      const [vectors, secrets] = await Promise.all([fetch('data/vectors/capsule-v1.json').then((r) => r.json()), fetch('data/vectors/secrets.json').then((r) => r.json())]);
      const t0 = performance.now();
      const rows = await runConformance({ vectors, secrets });
      return { rows: rows.map((r) => ({ name: r.name, ok: r.ok, detail: r.ok ? undefined : String(r.detail).slice(0, 200) })), ms: Math.round(performance.now() - t0), secure: window.isSecureContext };
    });
    assert(out.secure, 'the page is a secure context (localhost)');
    const bad = out.rows.filter((r) => !r.ok);
    assert(out.rows.length >= 100, `a real run: only ${out.rows.length} rows`);
    assert(bad.length === 0, `${bad.length} of ${out.rows.length} conformance rows FAIL in the browser: ${bad.slice(0, 4).map((b) => b.name + ' — ' + b.detail).join(' | ')}`);
    for (const must of [/byte-exact|capsule\.json/i, /passphrase/i, /x25519/i, /raw/i, /negative|tamper/i, /hostile/i, /secret/i]) assert(out.rows.some((r) => must.test(r.name)), `the run covers ${must}`);
    assert(vectors.recipients.length === 3, 'the vectors carry all three wrap types');
  });

  await scenario('CAPSULE-WEB → Node: a capsule created in the browser (passphrase + x25519 + raw wraps) verifies and restores with the Node reference at core, project and full, byte for byte', async ({ page }) => {
    const made = await page.evaluate(async ({ tree, chunk, agent, policy }) => {
      const cw = await import('./js/capsule-web.mjs');
      const enc = new TextEncoder();
      const owner = await cw.generateOwnerKeys();
      const x = await cw.generateX25519();
      const raw = cw.randomBytes(32);
      const refKey = cw.randomBytes(32);
      const t0 = performance.now();
      const r = await cw.createCapsule({
        files: new Map(Object.entries(tree).map(([p, t]) => [p, enc.encode(t)])), agent, policy, onSecret: 'fail',
        recipients: [{ type: 'passphrase', kid: 'owner-pass-1', passphrase: 'pässword ʻohana ✓' }, { type: 'x25519', kid: 'reserve-1', publicKey: x.publicKey }, { type: 'raw', kid: 'recovery-1', key: raw }],
        requireRecovery: true, owner, refKey, chunkSize: chunk,
      });
      const toB64 = (u) => { let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s); };
      return { ms: Math.round(performance.now() - t0), files: Object.fromEntries([...r.files].map(([k, v]) => [k, toB64(v)])), ownerPub: owner.publicKey, x25519: toB64(x.secret), raw: toB64(raw), chunks: r.header.chunks.count, kids: r.header.wrapped_keys.map((k) => `${k.type}:${k.kid}`) };
    }, { tree: TREE, chunk: CHUNK, agent: AGENT, policy: POLICY });
    assert(made.kids.join() === 'passphrase:owner-pass-1,x25519:reserve-1,raw:recovery-1', 'wraps: ' + made.kids.join());
    const dir = tmpdir();
    try {
      const cap = join(dir, 'cap');
      for (const [name, data] of Object.entries(made.files)) { mkdirSync(dirname(join(cap, name)), { recursive: true }); writeFileSync(join(cap, name), Buffer.from(data, 'base64')); }
      const v = await core.verifyCapsule({ dir: cap, expectedOwnerPub: made.ownerPub });
      assert(v.ok, 'Node verify (keyless): ' + JSON.stringify(v.errors));
      const deep = await core.verifyCapsule({ dir: cap, expectedOwnerPub: made.ownerPub, deep: { recipient: { type: 'raw', key: Buffer.from(made.raw, 'base64') } } });
      assert(deep.ok, 'Node deep verify: ' + JSON.stringify(deep.errors));
      const recips = {
        raw: { type: 'raw', kid: 'recovery-1', key: Buffer.from(made.raw, 'base64') },
        x25519: { type: 'x25519', kid: 'reserve-1', secretKey: core.x25519KeyFromSecret(Buffer.from(made.x25519, 'base64')) },
        passphrase: { type: 'passphrase', kid: 'owner-pass-1', passphrase: 'pässword ʻohana ✓' },
      };
      for (const [rt, recipient] of Object.entries(recips)) {
        for (const hydrate of rt === 'passphrase' ? ['full'] : ['core', 'project', 'full']) {
          const dest = join(dir, `out-${rt}-${hydrate}`);
          const r = await core.restoreCapsule({ dir: cap, destDir: dest, hydrate, ...(hydrate === 'project' ? { project: 'example.org' } : {}), recipient, expectedOwnerPub: made.ownerPub });
          assert(r.ok, `Node restores the browser's capsule with ${rt} at ${hydrate}: ${JSON.stringify(r.report.failures)}`);
          for (const [p, t] of Object.entries(expectedFor(hydrate))) assert(readFileSync(join(dest, p), 'utf8') === t, `${rt}/${hydrate}: ${p} differs`);
          assert(r.report.files_restored === Object.keys(expectedFor(hydrate)).length, `${rt}/${hydrate}: file count`);
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  await scenario('NODE → CAPSULE-WEB: a capsule created by the Node reference restores in the browser at every level with every wrap; wrong key, a flipped bit and swapped chunks fail with the documented classes and leave nothing', async ({ page }) => {
    const dir = tmpdir();
    try {
      const src = join(dir, 'src');
      for (const [p, t] of Object.entries(TREE)) { mkdirSync(dirname(join(src, p)), { recursive: true }); writeFileSync(join(src, p), t); }
      const owner = core.generateOwnerKeys();
      const x = core.generateX25519();
      const raw = randomBytes(32);
      const made = await core.createCapsule({ srcDir: src, outDir: join(dir, 'out'), agent: AGENT, policy: POLICY, recipients: [{ type: 'passphrase', kid: 'owner-pass-1', passphrase: 'correct horse ʻohana' }, { type: 'x25519', kid: 'recovery-1', publicKey: x.publicKey }, { type: 'raw', kid: 'device-1', key: raw }], ownerSecretKey: owner.secretKey, refKey: randomBytes(32), seq: 1, previous: null, chunkSize: CHUNK });
      const rels = await core.listCapsuleFiles(made.dir);
      const files = Object.fromEntries(rels.map((r) => [r, b64(readFileSync(join(made.dir, r)))]));
      const secret = b64(Buffer.from(x.exportSecretPkcs8()).subarray(-32));
      const res = await page.evaluate(async ({ files, ownerPub, secret, raw, expectedCounts }) => {
        const cw = await import('./js/capsule-web.mjs');
        const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
        const map = new Map(Object.entries(files).map(([k, v]) => [k, fromB64(v)]));
        const sha = async (u) => cw.sha256Hex(u);
        const out = { restores: [], neg: {} };
        const recips = { raw: { type: 'raw', key: fromB64(raw) }, x25519: { type: 'x25519', secret: fromB64(secret) }, passphrase: { type: 'passphrase', passphrase: 'correct horse ʻohana' } };
        for (const [rt, recipient] of Object.entries(recips)) for (const hydrate of rt === 'passphrase' ? ['full'] : ['core', 'project', 'full']) {
          const counting = cw.countingSource(cw.mapSource(map));
          const r = await cw.restoreCapsule({ source: counting.source, recipient, hydrate, ...(hydrate === 'project' ? { project: 'example.org' } : {}), expectedOwnerPub: ownerPub });
          out.restores.push({ rt, hydrate, ok: r.ok, files: r.files ? Object.fromEntries(await Promise.all([...r.files].map(async ([p, b]) => [p, await sha(b)]))) : null, chunkCalls: counting.chunkCalls().length, calls: counting.calls.length, dup: new Set(counting.calls).size !== counting.calls.length });
        }
        // negative cases
        const first = [...map.keys()].filter((k) => k.startsWith('chunks/')).sort();
        const clone = () => new Map([...map].map(([k, v]) => [k, v.slice()]));
        const tryRestore = async (m, recipient = recips.raw, extra = {}) => { const r = await cw.restoreCapsule({ files: m, recipient, hydrate: 'full', expectedOwnerPub: ownerPub, ...extra }); return { ok: r.ok, cls: r.report.failures[0] && r.report.failures[0].class, files: r.files === null }; };
        out.neg.wrongKey = await tryRestore(map, { type: 'raw', key: crypto.getRandomValues(new Uint8Array(32)) });
        out.neg.wrongPass = await tryRestore(map, { type: 'passphrase', passphrase: 'not the one' });
        const f = clone(); f.get(first[0])[0] ^= 1; out.neg.flip = await tryRestore(f);
        const sw = clone(); const a = sw.get(first[0]); sw.set(first[0], sw.get(first[1])); sw.set(first[1], a); out.neg.swap = await tryRestore(sw);
        const mf = clone(); mf.get('manifest.enc')[0] ^= 1; out.neg.manifest = await tryRestore(mf);
        const hd = clone(); hd.set('capsule.json', new TextEncoder().encode(new TextDecoder().decode(hd.get('capsule.json')).replace('"created":"20', '"created":"21'))); out.neg.header = await tryRestore(hd);
        out.neg.stranger = await tryRestore(map, recips.raw, { expectedOwnerPub: 'A'.repeat(43) });
        out.chunkTotal = first.length;
        return out;
      }, { files, ownerPub: owner.publicKey, secret, raw: b64(raw), expectedCounts: null });
      for (const r of res.restores) {
        assert(r.ok, `browser restores Node's capsule with ${r.rt} at ${r.hydrate}`);
        const want = expectedFor(r.hydrate);
        assert(Object.keys(r.files).sort().join() === Object.keys(want).sort().join(), `${r.rt}/${r.hydrate}: the right set of files`);
        for (const [p, h] of Object.entries(r.files)) assert(h === (await import('node:crypto')).createHash('sha256').update(want[p]).digest('hex'), `${r.rt}/${r.hydrate}: ${p} differs`);
        assert(!r.dup, `${r.rt}/${r.hydrate}: no object fetched twice`);
      }
      // selective restore: counted IN the page — core fetches fewer chunks than project, project fewer than full
      const chunkCalls = (rt, h) => res.restores.find((x) => x.rt === rt && x.hydrate === h).chunkCalls;
      const need = (h) => Math.ceil(Object.entries(expectedFor(h)).reduce((a, [, t]) => a + Buffer.byteLength(t), 0) / CHUNK);
      assert(chunkCalls('raw', 'core') < chunkCalls('raw', 'project') && chunkCalls('raw', 'project') < chunkCalls('raw', 'full'), `selective: core ${chunkCalls('raw', 'core')} < project ${chunkCalls('raw', 'project')} < full ${chunkCalls('raw', 'full')}`);
      assert(chunkCalls('raw', 'full') === res.chunkTotal, 'full fetches every chunk exactly once');
      void need;
      assert(res.neg.wrongKey.cls === 'wrong-key' && res.neg.wrongKey.files, 'wrong key → wrong-key, nothing returned');
      assert(res.neg.wrongPass.cls === 'wrong-key' && res.neg.wrongPass.files, 'wrong passphrase → wrong-key');
      assert(res.neg.flip.cls === 'chunk-hash-mismatch' && res.neg.flip.files, 'a flipped bit → chunk-hash-mismatch: ' + res.neg.flip.cls);
      assert(res.neg.swap.cls === 'chunk-hash-mismatch' && res.neg.swap.files, 'swapped chunks → chunk-hash-mismatch: ' + res.neg.swap.cls);
      assert(res.neg.manifest.cls === 'manifest-hash-mismatch' && res.neg.manifest.files, 'manifest bit → manifest-hash-mismatch: ' + res.neg.manifest.cls);
      assert(res.neg.header.cls === 'capsule-id-mismatch' && res.neg.header.files, 'header edit → capsule-id-mismatch: ' + res.neg.header.cls);
      assert(res.neg.stranger.cls === 'owner-untrusted' && res.neg.stranger.files, 'a stranger’s key → owner-untrusted: ' + res.neg.stranger.cls);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  // NOTE (Playwright, this container): a directory handed to <input webkitdirectory> with setInputFiles loses files whose NAMES are not ASCII (size 0, unreadable) —
  // an upload-harness limit, not a capsule-web one. Unicode paths are covered by the vectors (NFC `memory/café.md`) and the plan tests; this scenario uses ASCII names.
  await scenario('CAPSULE-WEB folder picker: a folder chosen with <input webkitdirectory> becomes a capsule (default-deny allow-list, credentials left out and recorded) and restores byte for byte', async ({ page }) => {
    const dir = tmpdir();
    try {
      const frag = ['aria', 'demo', 'key', '3f9a1c7e5b2d'].join('-');
      const tree = { 'core/SOUL.md': 'I am a machine.\n', 'core/fork.json': '{"slug":"t","lineage":["t"]}\n', 'memory/notes.md': 'a note\n', 'memory/plain-note.md': 'ascii path\n', 'memory/leaked.txt': `hello\n${['ARIA', 'DEMO', 'API', 'KEY'].join('_')}=${frag}\n`, 'memory/.env': 'X=1\n', 'scratch/log.txt': 'not on the allow-list\n' };
      const root = join(dir, 'my-agent');
      for (const [p, t] of Object.entries(tree)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), t); }
      await page.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'pick'; i.setAttribute('webkitdirectory', ''); i.multiple = true; document.body.append(i); });
      await page.locator('#pick').setInputFiles(root);
      const out = await page.evaluate(async ({ frag }) => {
        const cw = await import('./js/capsule-web.mjs');
        const input = document.getElementById('pick');
        const { files, skipped } = await cw.readFileList(input.files);
        const owner = await cw.generateOwnerKeys();
        const rk = cw.newRecoveryKey();
        const made = await cw.createCapsule({ files, agent: { slug: 't', name: 'T', born: '2026-11-28', lineage: ['t'] }, policy: { allow: ['core/**', 'memory/**'] }, onSecret: 'exclude', recipients: [{ type: 'raw', kid: rk.kid, key: rk.key }], requireRecovery: true, owner, refKey: cw.randomBytes(32) });
        const r = await cw.restoreCapsule({ files: made.files, recipient: { type: 'raw', key: rk.key }, hydrate: 'full', expectedOwnerPub: owner.publicKey });
        const sameBytes = r.ok && made.report.included.every((f) => { const src = files.find((x) => x.path === f.path); const got = r.files.get(f.path); return src && got && src.bytes.length === got.length && src.bytes.every((b, i) => b === got[i]); });
        let strict = null;
        try { await cw.createCapsule({ files, agent: { slug: 't', name: 'T', born: '2026-11-28', lineage: ['t'] }, policy: { allow: ['core/**', 'memory/**'] }, recipients: [{ type: 'raw', kid: rk.kid, key: rk.key }], owner, refKey: cw.randomBytes(32) }); } catch (e) { strict = { cls: e.class, leaked: JSON.stringify([e.message, e.findings]).includes(frag) }; }
        return { paths: files.map((f) => f.path).sort(), skipped, included: made.report.included.map((f) => f.path).sort(), blocked: made.report.blocked.map((b) => `${b.path}|${b.reason}`).sort(), ok: r.ok, sameBytes, strict, leaked: JSON.stringify([made.report, [...made.files.keys()]]).includes(frag) };
      }, { frag });
      assert(out.paths.includes('core/SOUL.md') && out.paths.every((p) => !p.startsWith('my-agent/')), 'the chosen folder’s own name is stripped: ' + out.paths.join());
      assert(out.included.join() === 'core/SOUL.md,core/fork.json,memory/notes.md,memory/plain-note.md', 'only the allow-list entered the capsule: ' + out.included.join());
      assert(out.blocked.includes('memory/.env|deny:builtin') && out.blocked.includes('memory/leaked.txt|secret:env-secret-assignment') && out.blocked.includes('scratch/log.txt|not-allowed'), 'every exclusion is recorded with its reason: ' + out.blocked.join());
      assert(out.ok && out.sameBytes, 'it restores byte for byte');
      assert(out.strict && out.strict.cls === 'secrets-found' && !out.strict.leaked && !out.leaked, 'by default a credential fails the seal closed, and its text appears nowhere');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  await scenario('CAPSULE-WEB secrets: a credential in an allowed file fails the seal closed (path · rule · line, never text); “exclude” records the reason; the recovery-key rule is enforced', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const cw = await import('./js/capsule-web.mjs');
      const enc = new TextEncoder();
      const owner = await cw.generateOwnerKeys();
      const raw = cw.randomBytes(32);
      const frag = ['aria', 'demo', 'key', '3f9a1c7e5b2d'].join('-');
      const line = `${['ARIA', 'DEMO', 'API', 'KEY'].join('_')}=${frag}`;
      const base = { agent: { slug: 't', name: 'T', born: '2026-11-28', lineage: ['t'] }, policy: { allow: ['core/**', 'memory/**'] }, recipients: [{ type: 'raw', kid: 'recovery-1', key: raw }], requireRecovery: true, owner, refKey: cw.randomBytes(32) };
      const files = new Map([['core/SOUL.md', enc.encode('I am a machine.')], ['memory/notes.md', enc.encode(`hello\n${line}\n`)]]);
      let fail = null;
      try { await cw.createCapsule({ ...base, files }); } catch (e) { fail = { cls: e.class, msg: e.message, findings: e.findings }; }
      const ex = await cw.createCapsule({ ...base, files, onSecret: 'exclude' });
      let noRec = null;
      try { await cw.createCapsule({ ...base, files: new Map([['core/SOUL.md', enc.encode('x')]]), recipients: [{ type: 'x25519', kid: 'reserve-1', publicKey: (await cw.generateX25519()).publicKey }] }); } catch (e) { noRec = e.class; }
      return { fail, blocked: ex.report.blocked, included: ex.report.included.map((f) => f.path), noRec, leaked: JSON.stringify([fail, ex.report, [...ex.files.keys()]]).includes(frag), scan: cw.scanForSecrets(line).map((f) => f.rule) };
    });
    assert(out.fail && out.fail.cls === 'secrets-found', 'fail closed: ' + JSON.stringify(out.fail).slice(0, 200));
    assert(out.fail.findings.every((f) => Object.keys(f).sort().join() === 'line,path,rule'), 'findings are path · rule · line only');
    assert(out.blocked.length === 1 && out.blocked[0].reason === 'secret:env-secret-assignment' && out.blocked[0].path === 'memory/notes.md', 'excluded and recorded: ' + JSON.stringify(out.blocked));
    assert(out.included.join() === 'core/SOUL.md', 'the secret file did not enter');
    assert(!out.leaked, 'the matched text never appears in an error, a report or a file name');
    assert(out.noRec === 'bad-recipient', 'a capsule without a recovery key is refused: ' + out.noRec);
  });
}
