// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Test-only driver: lets the Python tests call the Node reference (capsule-core) through its public API, one JSON request on
// stdin, one JSON reply on stdout. The deterministic random stream (spec/vectors/README.md §1.1) lives here, in the test
// tooling — never in the library.  ops: canonicalize | parse | scan | scanbytes | create | judge | manifest
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const req = JSON.parse(readFileSync(0, 'utf8'));
const cc = await import(pathToFileURL(req.core).href);

const sha256ctr = (seedHex) => {
  const seed = Buffer.from(seedHex, 'hex');
  let j = 0n, buf = Buffer.alloc(0);
  const draws = [];
  const rng = (n) => {
    while (buf.length < n) {
      const c = Buffer.alloc(8); c.writeBigUInt64BE(j++);
      buf = Buffer.concat([buf, createHash('sha256').update(seed).update(c).digest()]);
    }
    const out = buf.subarray(0, n); buf = buf.subarray(n); draws.push(n);
    return Buffer.from(out);
  };
  return { rng, draws };
};

const errInfo = (e) => ({ class: e && e.class ? e.class : 'internal-error', message: String(e && e.message || e).slice(0, 300), findings: e && e.findings || null });

try {
  if (req.op === 'canonicalize') {
    const out = req.docs.map((text) => {
      try { return { hex: cc.canonicalize(JSON.parse(text)).toString('hex') }; } catch (e) { return { error: errInfo(e).class }; }
    });
    process.stdout.write(JSON.stringify(out));
  } else if (req.op === 'parse') {
    // the strict parser: each input is given as hex of its BYTES; the reply is the canonical form or the error class
    process.stdout.write(JSON.stringify(req.hexes.map((h) => {
      try { return { hex: cc.canonicalize(cc.parseStrict(Buffer.from(h, 'hex'))).toString('hex') }; } catch (e) { return { error: errInfo(e).class }; }
    })));
  } else if (req.op === 'scan') {
    process.stdout.write(JSON.stringify(req.texts.map((t) => cc.scanForSecrets(t).map((f) => ({ rule: f.rule, line: f.line })))));
  } else if (req.op === 'scanbytes') {
    // the scan of raw BYTES (each input given as hex): decoding (BOM / NUL pattern / UTF-8 / Latin-1) is part of what is compared
    process.stdout.write(JSON.stringify(req.hexes.map((h) => cc.scanForSecrets(Buffer.from(h, 'hex')).map((f) => ({ rule: f.rule, line: f.line })))));
  } else if (req.op === 'create') {
    const { rng, draws } = sha256ctr(req.seedHex);
    const recipients = req.recipients.map((r) => (r.type === 'raw' ? { type: 'raw', kid: r.kid, key: Buffer.from(r.keyHex, 'hex') } : r));
    try {
      const res = await cc.createCapsule({
        srcDir: req.srcDir, outDir: req.outDir, agent: req.agent, policy: req.policy, recipients,
        ownerSecretKey: cc.ownerKeyFromSeed(Buffer.from(req.ownerSeedHex, 'hex')), refKey: Buffer.from(req.refKeyHex, 'hex'),
        seq: req.seq, previous: req.previous, growth: req.growth, probes: req.probes, now: req.now, chunkSize: req.chunkSize,
        onSecret: req.onSecret, rng,
      });
      process.stdout.write(JSON.stringify({ ok: true, capsule_id: res.capsuleId, dir: res.dir, report: res.report, draws }));
    } catch (e) {
      process.stdout.write(JSON.stringify({ ok: false, error: errInfo(e), draws }));
    }
  } else if (req.op === 'judge') {
    // one process judges many capsule directories under ONE trust setting (req.ownerPub = the anchor or null, req.allowUntrusted):
    // shallow-verify classes + `trusted`, deep-verify classes, header inspection, the full restore verdict (raw key) and the tree written
    const treeOf = (root) => {
      const out = {};
      const rec = (dir) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          const p = join(dir, e.name);
          if (e.isDirectory()) rec(p);
          else if (e.isFile() && relative(root, p) !== 'restore-report.json') out[relative(root, p)] = [createHash('sha256').update(readFileSync(p)).digest('hex'), statSync(p).mode & 0o777];
        }
      };
      rec(root);
      return out;
    };
    const key = Buffer.from(req.keyHex, 'hex');
    const trust = { expectedOwnerPub: req.ownerPub ?? undefined, allowUntrusted: req.allowUntrusted === true ? true : undefined };
    const classes = (r) => [...new Set(r.errors.map((e) => e.class))].sort();
    const out = [];
    for (let i = 0; i < req.dirs.length; i++) {
      const dir = req.dirs[i];
      const dest = join(req.destBase, `n${i}`);
      const row = {};
      try { const v = await cc.verifyCapsule({ dir, ...trust }); row.verify = classes(v); row.trusted = v.trusted; } catch (e) { row.verify = ['<threw ' + errInfo(e).class + '>']; row.trusted = null; }
      try { row.deep = classes(await cc.verifyCapsule({ dir, ...trust, deep: { recipient: { type: 'raw', key } } })); } catch (e) { row.deep = ['<threw ' + errInfo(e).class + '>']; }
      try { const h = await cc.inspectCapsuleHeader({ dir, ...trust }); row.inspect = classes(h); row.inspect_trusted = h.trusted; } catch (e) { row.inspect = ['<threw ' + errInfo(e).class + '>']; row.inspect_trusted = null; }
      try {
        const r = await cc.restoreCapsule({ dir, destDir: dest, hydrate: 'full', recipient: { type: 'raw', key }, ...trust });
        row.restore = r.report.failures[0]?.class ?? null;
        row.ok = r.ok;
        row.restore_trusted = r.trusted;
        row.owner_trusted = r.report.owner_trusted;
      } catch (e) { row.restore = '<threw ' + errInfo(e).class + '>'; row.ok = false; row.restore_trusted = null; row.owner_trusted = null; }
      row.tree = existsSync(dest) ? treeOf(dest) : null;
      out.push(row);
    }
    process.stdout.write(JSON.stringify(out));
  } else if (req.op === 'manifest') {
    // pure validation: each file holds {manifest, header}; the reply says whether the reference's validateManifest accepts it (and the class if not)
    const { validateManifest } = await import(pathToFileURL(join(dirname(fileURLToPath(pathToFileURL(req.core))), 'manifest.mjs')).href);
    process.stdout.write(JSON.stringify(req.files.map((f) => {
      const { manifest, header } = JSON.parse(readFileSync(f, 'utf8'));
      try { validateManifest(manifest, header); return { ok: true }; } catch (e) { return { ok: false, class: errInfo(e).class }; }
    })));
  } else {
    throw new Error('unknown op');
  }
} catch (e) {
  process.stdout.write(JSON.stringify({ fatal: String(e && e.stack || e) }));
  process.exitCode = 1;
}
