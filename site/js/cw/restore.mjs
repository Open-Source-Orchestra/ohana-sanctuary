// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · restoreCapsule (spec §8, §10, §13.6), IN MEMORY. There is no destination directory in a browser: the
// restored tree comes back as a Map (path → bytes) and is handed to the caller ONLY if every check passed — any
// integrity failure returns `files: null` (and wipes the partial plaintext it held). The one exception is a failed
// PROBE: the files authenticated, so they are kept (`kept: true`, report `ok:false`) and the caller decides.
// `reportText` is the canonical-JSON text of the report — byte for byte what capsule-core writes to restore-report.json.
// `modes` carries `mode & 0o755 | 0o600` per file (for a zip export); a restored file is DATA, nothing is ever executed.
import { CapsuleError, toFailure } from './errors.mjs';
import { fromUtf8 } from './bytes.mjs';
import { canonicalize } from './canonical.mjs';
import { SPEC } from './crypto.mjs';
import { resolveCapsuleInput } from './source.mjs';
import { readAndCheckHeader, openCapsuleManifest, makeChunkReader, groupPieces, consumeGroup } from './engine.mjs';
import { formatCreated } from './header.mjs';
import { runProbes } from './probes.mjs';
import { normalizeOpenRecipient } from './wrap.mjs';
import { makeProgress } from './progress.mjs';

const bad = (msg) => new CapsuleError('bad-options', msg);

/**
 * @param {object} o
 * @param {Map<string,Uint8Array>} [o.files]  the capsule objects, or
 * @param {Function} [o.source]               async (relPath) => Uint8Array|null — called ONLY for capsule.json, capsule.sig,
 *                                            manifest.enc and the chunk files the hydration level needs, each at most once
 * @param {object} o.recipient   {type:'passphrase',passphrase,kid?} | {type:'x25519',secret:Uint8Array(32),kid?} | {type:'raw',key:Uint8Array(32),kid?}
 * @param {'core'|'project'|'full'} [o.hydrate='core']
 * @param {string} [o.project]   project name (with or without the `project:` prefix) when hydrate is 'project'
 * @param {string|Uint8Array} [o.expectedOwnerPub]  the TRUST ANCHOR: restore only a capsule signed by this owner key (else `owner-untrusted`)
 * @param {boolean} [o.allowUntrusted]  explicit opt-out (only `true` counts): without an anchor the capsule is otherwise refused with `owner-untrusted`
 * @param {Date|string|number|(()=>any)} [o.now]    clock (report timestamps)
 * @param {(fraction:number, phase:string)=>void} [o.onProgress]  phases: unlock → chunks
 * @returns {Promise<{ok:boolean, report:object, reportText:string, files:Map<string,Uint8Array>|null, modes:Map<string,number>|null, kept:boolean, trusted:boolean}>}
 */
export async function restoreCapsule(o) {
  if (!o || typeof o !== 'object') throw bad('restoreCapsule needs an options object');
  const { recipient, hydrate = 'core', project, expectedOwnerPub, allowUntrusted, acceptLegacy = true, now, onProgress } = o;
  const source = resolveCapsuleInput(o);
  if (!['core', 'project', 'full'].includes(hydrate)) throw bad('hydrate must be core, project or full');
  if (hydrate === 'project' && (typeof project !== 'string' || project.length === 0)) throw bad('hydrate "project" needs a project name');
  if (hydrate !== 'project' && project !== undefined) throw bad('project is only valid with hydrate "project"');
  if (!recipient) throw bad('recipient is required');
  normalizeOpenRecipient(recipient); // caller misuse (malformed credential) throws; a WRONG key is a returned failure

  const clock = () => formatCreated(now);
  const projectName = hydrate === 'project' ? (project.startsWith('project:') ? project : `project:${project}`) : null;
  const report = {
    spec: SPEC, capsule_id: null, hydrate, project: projectName, started: clock(), finished: null,
    files_total: 0, files_restored: 0, bytes_restored: 0, skipped_by_hydration: [], excluded_at_export: [],
    failures: [], probes: [], probes_skipped: [], owner_trusted: false, ok: false,
  };
  const text = () => fromUtf8(canonicalize(report));
  const prog = makeProgress(onProgress, [['unlock', 0.35], ['chunks', 0.65]]);
  let cdk = null;
  let files = null;
  let trusted = false; // sigOk ∧ idOk ∧ ownerMatches — about the capsule's provenance, whatever happens to the restore later

  const failed = (e) => {
    if (files) for (const b of files.values()) b.fill(0); // best effort: no partial plaintext is left around
    files = null;
    report.failures.push(toFailure(e));
    report.finished = clock();
    report.files_restored = 0;
    report.bytes_restored = 0;
    report.ok = false;
    return { ok: false, report, reportText: text(), files: null, modes: null, kept: false, trusted };
  };

  try {
    const checked = await readAndCheckHeader(source, { expectedOwnerPub, allowUntrusted, acceptLegacy });
    const { header } = checked;
    report.spec = header.spec; // a 0.2 capsule's report says 0.2
    report.capsule_id = header.capsule_id;
    trusted = checked.trusted;
    report.owner_trusted = trusted;

    const opened = await openCapsuleManifest(source, header, recipient, { onProgress: prog('unlock') });
    prog('unlock')(1);
    cdk = opened.cdk;
    const { manifest, tables, capAad } = opened;
    report.files_total = manifest.files.length;
    report.excluded_at_export = manifest.blocked.map(({ path, reason }) => ({ path, reason }));

    const wanted = [];
    for (const g of tables.groupByName.values()) {
      if (g.kind === 'core' || hydrate === 'full' || (hydrate === 'project' && g.name === projectName)) wanted.push(g);
    }
    if (hydrate === 'project' && !tables.groupByName.has(projectName)) throw new CapsuleError('project-not-found', 'this capsule has no such project group');
    const wantedNames = new Set(wanted.map((g) => g.name));
    report.skipped_by_hydration = manifest.files.filter((f) => !wantedNames.has(f.group)).map((f) => f.path);

    const readChunkRaw = makeChunkReader({ header, manifest, tables, source, cdk, capAad });
    const totalChunks = wanted.reduce((a, g) => a + g.chunks.length, 0);
    let chunksDone = 0;
    const readChunk = async (i) => {
      const plain = await readChunkRaw(i);
      chunksDone++;
      prog('chunks')(chunksDone / Math.max(1, totalChunks));
      return plain;
    };
    files = new Map();
    const modes = new Map();
    for (const g of wanted) {
      await consumeGroup(g.files, groupPieces(readChunk, g), (f, bytes) => {
        files.set(f.path, bytes);
        modes.set(f.path, (f.mode & 0o755) | 0o600);
      });
      for (const f of g.files) { report.files_restored++; report.bytes_restored += f.bytes; }
    }

    // ── probes (data only) ──
    const probed = await runProbes(manifest.probes, new Set(files.keys()), files);
    report.probes = probed.results;
    report.probes_skipped = probed.skipped;
    for (const r of probed.results) if (!r.ok) report.failures.push({ class: 'probe-failed', message: `probe "${r.id}" did not pass` });
    report.finished = clock();
    report.ok = report.failures.length === 0;
    prog('chunks')(1);
    return { ok: report.ok, report, reportText: text(), files, modes, kept: true, trusted };
  } catch (e) {
    return failed(e);
  } finally {
    if (cdk) cdk.fill(0);
  }
}
