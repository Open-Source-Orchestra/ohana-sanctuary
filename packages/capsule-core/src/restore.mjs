// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// restoreCapsule (spec §8, §10). Plaintext only ever exists in a private STAGING directory next to `destDir`;
// it is renamed into place only after every chunk authenticated, every file hash matched and the whole report
// was written. Any integrity failure deletes the staging directory: no partial plaintext is ever left behind.
import { mkdir, lstat, readdir, open, rm, rmdir, rename, chmod, writeFile, utimes } from 'node:fs/promises';
import { dirname, basename, join, resolve, sep } from 'node:path';
import { CapsuleError, toFailure } from './errors.mjs';
import { systemRng } from './crypto.mjs';
import { canonicalize } from './canonical.mjs';
import { fsSource, normalizeSource } from './source.mjs';
import { readAndCheckHeader, openCapsuleManifest, makeChunkReader, groupPieces, consumeGroup } from './engine.mjs';
import { formatCreated } from './header.mjs';
import { runProbes } from './probes.mjs';
import { RESTORE_REPORT_NAME } from './paths.mjs';
import { normalizeOpenRecipient } from './wrap.mjs';
import { SPEC } from './crypto.mjs';

const STAGING_MARK = '.ohcap-staging';

function bad(msg) {
  return new CapsuleError('bad-options', msg);
}

async function checkDest(destDir) {
  let st = null;
  try {
    st = await lstat(destDir);
  } catch (e) {
    if (e.code !== 'ENOENT') throw new CapsuleError('dest-unusable', `destination cannot be inspected (${e.code || 'error'})`);
  }
  if (st === null) return { exists: false };
  if (st.isSymbolicLink()) throw new CapsuleError('dest-is-symlink', 'destination is a symbolic link: refusing to restore through it');
  if (!st.isDirectory()) throw new CapsuleError('dest-not-directory', 'destination exists and is not a directory');
  if ((await readdir(destDir)).length > 0) throw new CapsuleError('dest-not-empty', 'destination directory is not empty: restore never overwrites');
  return { exists: true };
}

const STALE_MARKER_MS = 24 * 60 * 60 * 1000;

/** The staging name is derived from the destination name: every character outside [A-Za-z0-9_-] becomes "_", at most 96 characters (spec §13.9). */
export const stagingBase = (name) => name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 96);

/**
 * May this directory be removed as the leftover of a dead restore? (Spec §13.9, hardening wave CAP-10.) A pure function so the
 * rule is testable: a real directory (never a symlink) owned by us, holding the marker as a regular file, whose pid names no
 * running process — OR whose marker is older than a day (pids are reused, above all in containers).
 */
export function staleStagingVerdict({ isDirectory, isSymlink, uid, myUid, markerIsFile, markerAgeMs, pidAlive }) {
  if (!isDirectory || isSymlink) return false;
  if (myUid !== null && myUid !== undefined && uid !== myUid) return false;
  if (!markerIsFile) return false;
  return !pidAlive || markerAgeMs > STALE_MARKER_MS;
}

/** Remove staging directories left behind by a restore whose process died (marker file + dead pid, or a day-old marker). */
async function sweepStaleStaging(parent, base) {
  let names;
  try {
    names = await readdir(parent);
  } catch {
    return;
  }
  const re = new RegExp(`^\\.${stagingBase(base)}\\.ohcap-restore-(\\d+)-[0-9a-f]{16}$`);
  const myUid = typeof process.getuid === 'function' ? process.getuid() : null;
  for (const n of names) {
    const m = re.exec(n);
    if (!m) continue;
    const pid = Number(m[1]);
    let pidAlive = true;
    try {
      process.kill(pid, 0);
    } catch (e) {
      pidAlive = e.code !== 'ESRCH';
    }
    const dir = join(parent, n);
    try {
      const st = await lstat(dir);
      const mark = await lstat(join(dir, STAGING_MARK));
      if (staleStagingVerdict({
        isDirectory: st.isDirectory(), isSymlink: st.isSymbolicLink(), uid: st.uid, myUid,
        markerIsFile: mark.isFile(), markerAgeMs: Date.now() - mark.mtimeMs, pidAlive,
      })) await rm(dir, { recursive: true, force: true });
    } catch {
      // not ours, no marker, or already gone
    }
  }
}

async function writeAll(fh, buf) {
  let off = 0;
  while (off < buf.length) {
    const { bytesWritten } = await fh.write(buf, off, buf.length - off);
    off += bytesWritten;
  }
}

function fileSink(staging) {
  let fh = null;
  let target = null;
  return {
    async start(f) {
      const parts = f.path.split('/');
      target = resolve(staging, ...parts);
      if (!target.startsWith(staging + sep)) throw new CapsuleError('unsafe-path', 'a restored path would leave the destination');
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      fh = await open(target, 'wx', 0o600);
    },
    async write(piece) {
      await writeAll(fh, piece);
    },
    async finish(f, ok) {
      const h = fh;
      fh = null;
      await h.close();
      if (ok) await chmod(target, (f.mode & 0o755) | 0o600);
    },
    async abort() {
      if (fh) await fh.close().catch(() => {});
      fh = null;
    },
  };
}

/**
 * @param {object} o
 * @param {string} [o.dir]        capsule directory (default source); optional when `source` is given
 * @param {string} o.destDir      must not exist, or be an empty directory (never overwritten)
 * @param {object} o.recipient    { type:'passphrase', passphrase } | { type:'x25519', secretKey } | { type:'raw', key } | { type:'hybrid-x25519-mlkem768', secretKey: HybridRecipientKey } (+ optional kid)
 * @param {'core'|'project'|'full'} [o.hydrate='core']
 * @param {string} [o.project]    project name (with or without the `project:` prefix) when hydrate is 'project'
 * @param {(rel:string)=>Promise<Buffer|null>} [o.source] supplies capsule objects; called only for what is needed
 * @param {string|Buffer|object} [o.expectedOwnerPub] the trust anchor: restore only a capsule signed by this owner (else `owner-untrusted`) — a b64u owner_pub / owner_id, or the hybrid bundle { ed25519_pub, mldsa65_pub }
 * @param {boolean} [o.allowUntrusted] explicit opt-out (only `true` counts): without an anchor the capsule is otherwise refused with `owner-untrusted`
 * @param {boolean} [o.acceptLegacy=true] false: a 0.1 capsule matched only by a bundle anchor's Ed25519 half is `owner-untrusted` (the upgraded owner closed the classical door)
 * @param {Date|string|number|(()=>any)} [o.now] clock (report timestamps)
 * @returns {Promise<{ok:boolean, report:object, destDir:string|null, kept:boolean, trusted:boolean}>}
 */
export async function restoreCapsule(o) {
  if (!o || typeof o !== 'object') throw bad('restoreCapsule needs an options object');
  const { destDir, recipient, hydrate = 'core', project, source: userSource, expectedOwnerPub, allowUntrusted, acceptLegacy = true, now } = o;
  if (typeof destDir !== 'string' || destDir.length === 0) throw bad('destDir is required');
  if (!userSource && typeof o.dir !== 'string') throw bad('either dir or source is required');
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
  const source = userSource ? normalizeSource(userSource) : fsSource(o.dir);
  const abs = resolve(destDir);
  const parent = dirname(abs);
  let staging = null;
  let sink = null;
  let cdk = null;
  let trusted = false; // sigOk && idOk && ownerMatches — about the capsule's provenance, whatever happens to the restore later

  const failed = async (e) => {
    if (sink) await sink.abort().catch(() => {});
    if (staging) await rm(staging, { recursive: true, force: true }).catch(() => {});
    report.failures.push(toFailure(e));
    report.finished = clock();
    report.files_restored = 0;
    report.bytes_restored = 0;
    report.ok = false;
    return { ok: false, report, destDir: null, kept: false, trusted };
  };

  try {
    const dest = await checkDest(abs);
    const checked = await readAndCheckHeader(source, { expectedOwnerPub, allowUntrusted, acceptLegacy });
    const { header } = checked;
    report.spec = header.spec; // a 0.2 capsule's report says 0.2
    report.capsule_id = header.capsule_id;
    trusted = checked.trusted;
    report.owner_trusted = trusted;

    const opened = await openCapsuleManifest(source, header, recipient);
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

    // ── staging ──
    await mkdir(parent, { recursive: true });
    await sweepStaleStaging(parent, basename(abs));
    const tag = `${process.pid}-${systemRng(8).toString('hex')}`;
    staging = resolve(parent, `.${stagingBase(basename(abs))}.ohcap-restore-${tag}`);
    await mkdir(staging, { mode: 0o700 });
    await writeFile(join(staging, STAGING_MARK), String(process.pid), { mode: 0o600 });

    const readChunk = makeChunkReader({ header, manifest, tables, source, cdk, capAad });
    sink = fileSink(staging);
    const restored = new Set();
    for (const g of wanted) {
      await consumeGroup(g.files, groupPieces(readChunk, g), sink);
      for (const f of g.files) { restored.add(f.path); report.files_restored++; report.bytes_restored += f.bytes; }
      const t = new Date();
      await utimes(join(staging, STAGING_MARK), t, t); // heartbeat: a restore that is still working is never "older than a day"
    }

    // ── probes (data only) ──
    const probed = await runProbes(manifest.probes, restored, staging);
    report.probes = probed.results;
    report.probes_skipped = probed.skipped;
    for (const r of probed.results) if (!r.ok) report.failures.push({ class: 'probe-failed', message: `probe "${r.id}" did not pass` });
    report.finished = clock();
    report.ok = report.failures.length === 0;

    await writeFile(join(staging, RESTORE_REPORT_NAME), canonicalize(report), { mode: 0o600 });
    await rm(join(staging, STAGING_MARK), { force: true });
    try {
      if (dest.exists) await rmdir(abs);
      await rename(staging, abs);
    } catch (e) {
      // someone else filled the destination while we were restoring: never merge, never overwrite
      if (['ENOTEMPTY', 'EEXIST', 'ENOTDIR'].includes(e.code)) throw new CapsuleError('dest-not-empty', 'the destination was created or filled by another process while restoring');
      throw e;
    }
    staging = null;
    return { ok: report.ok, report, destDir: abs, kept: true, trusted };
  } catch (e) {
    return failed(e);
  } finally {
    if (cdk) cdk.fill(0);
  }
}
