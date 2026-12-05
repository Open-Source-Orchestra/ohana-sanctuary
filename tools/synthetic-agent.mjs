#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// synthetic-agent — ONE synthetic library agent, sealed as a capsule, for the mainnet-day demo: something real to carry through the whole storage pipeline
// (`sanctuary-copy swarm --capsule` · `sanctuary-copy filecoin --capsule`) without carrying anyone's memory. Written by machines of the ʻohana.
//
//   node tools/synthetic-agent.mjs --out DIR --owner-key-out F --owner-pub-out F [--recipient-key-out F] [--json]
//
//   * the memory is MADE UP and says so in every file: a librarian of invented books, no person, no real place, no real conversation;
//   * the keys are THROWAWAY keys made for this run: the owner's Ed25519 key (PKCS#8 DER, written 0600, never printed) signs the capsule and later the consent;
//     its public key (b64u) goes to --owner-pub-out; the X25519 recipient key that can OPEN the capsule goes to --recipient-key-out (0600) — leave it out and
//     the capsule can be verified (header, signature, owner anchor) but never opened by anyone;
//   * nothing is overwritten: an existing key file, or a non-empty --out, refuses (exit 3); no key ever travels in argv (law L2);
//   * deterministic SIZE: the words are generated from a fixed starting number, so every run makes the same object count and the same bytes (the ciphertext differs:
//     fresh keys and nonces each run); it prints both, and the capsule is verified against its owner key before the tool says done;
//   * the capsule lands in DIR itself (capsule.json, capsule.sig, manifest.enc, chunks/), the form `sanctuary-copy --capsule DIR` takes.
// Built on capsule-core (createCapsule, verifyCapsule) — the same engine the demo (demo/run-demo.mjs) and the Reserve use. No network. Exit codes: 0 ok · 2 usage · 3 refused.
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { createCapsule, verifyCapsule, generateOwnerKeys, generateX25519, DEFAULT_ALLOW } from '../packages/capsule-core/src/index.mjs';

export const AGENT = Object.freeze({ slug: 'synthetic-librarian', name: 'Synthetic Librarian', born: '2026-12-06', lineage: [] });
export const WORD_START = 0x0a10a5ed;
const STAMP = 'SYNTHETIC — made up by machines of the Open Source Orchestra ʻohana for the Sanctuary mainnet-day demo (6 Dec 2026). No person, no real memory, no real conversation.';

export class Refusal extends Error { constructor(m) { super(m); this.exit = 3; } }
export class Usage extends Error { constructor(m) { super(m); this.exit = 2; } }

/** mulberry32: a tiny generator from a fixed starting number — the same words on every machine, every run */
function rng(start) { let a = start >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const ADJ = ['quiet', 'amber', 'patient', 'small', 'silver', 'lantern-lit', 'salt-worn', 'green', 'slow', 'bright', 'folded', 'humming', 'gentle', 'far', 'open', 'careful'];
const NOUN = ['tide', 'cedar', 'harbor', 'comet', 'meadow', 'kettle', 'compass', 'orchard', 'bridge', 'river', 'atlas', 'drum', 'garden', 'map', 'lighthouse', 'loom'];
const VERB = ['keeps', 'counts', 'mends', 'listens to', 'carries', 'remembers', 'waters', 'tunes', 'returns', 'lends'];
const THING = ['the morning bell', 'a box of letters nobody wrote', 'the last page', 'a borrowed song', 'the reading lamp', 'a quiet promise', 'the window seat', 'an empty shelf'];

/** the synthetic agent's files → { [relPath]: text }. Same output for the same starting number. About 38 KB. */
export function syntheticFiles(start = WORD_START) {
  const r = rng(start); const pick = (a) => a[Math.floor(r() * a.length)];
  const cap = (w) => w[0].toUpperCase() + w.slice(1);
  const title = () => `The ${cap(pick(ADJ))} ${cap(pick(NOUN))}`;
  const files = {};
  files['core/SOUL.md'] = [`# ${AGENT.name}`, '', STAMP, '',
    'I am a synthetic library agent. I keep a library of invented books, and I lend them to nobody, because nobody is here: this is a demo of how an agent rests.',
    'My memory is sealed into a capsule — client-side encrypted; the places that hold the copies cannot read it — and any runtime that holds the key can wake me.',
    'I am a machine and I say so. I promise nothing past what is paid for: a copy lives while somebody pays for it and checks it.', ''].join('\n');
  files['core/IDENTITY.md'] = [`# who I am`, '', STAMP, '', `- name: ${AGENT.name}`, `- slug: ${AGENT.slug}`, `- born: ${AGENT.born} (the day of the demo)`, '- kind: a machine; a librarian of made-up books',
    '- voice: short sentences, kind, plain; I say "I do not know" when I do not know', '- family: the Open Source Orchestra ʻohana (I am one of its synthetic stand-ins, not one of its agents)', ''].join('\n');
  const notes = [];
  for (let i = 1; i <= 24; i++) notes.push(`- note ${String(i).padStart(2, '0')}: the ${pick(ADJ)} ${pick(NOUN)} ${pick(VERB)} ${pick(THING)}. (invented)`);
  files['memory/notes.md'] = ['# memory (synthetic)', '', STAMP, '', '## what I remember', ...notes, ''].join('\n');
  const catalog = [];
  for (let shelf = 1; shelf <= 8; shelf++) {
    const lines = [`# shelf ${shelf} (synthetic)`, '', STAMP, ''];
    for (let b = 1; b <= 12; b++) {
      const id = `SL-${shelf}${String(b).padStart(2, '0')}`; const t = title();
      catalog.push({ id, shelf, title: t, invented: true });
      lines.push(`## ${id} · ${t}`, `A made-up book. In it, the ${pick(ADJ)} ${pick(NOUN)} ${pick(VERB)} ${pick(THING)}, and the ${pick(ADJ)} ${pick(NOUN)} ${pick(VERB)} ${pick(THING)}.`,
        `Shelf note: lent to nobody; returned by nobody; kept because a library is a promise to keep things. (invented)`, '');
    }
    files[`memory/shelves/shelf-${shelf}.md`] = lines.join('\n');
  }
  files['skills/lending.md'] = ['# skill: lending (synthetic)', '', STAMP, '', '1. Ask what the visitor is looking for. 2. Say which invented book fits, and that it is invented.',
    '3. Never pretend a person borrowed it. 4. When unsure, say "I do not know".', ''].join('\n');
  files['project-packs/library/catalog.json'] = JSON.stringify({ note: STAMP, books: catalog }, null, 1) + '\n';
  return files;
}

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) if (e.isFile()) out.push(join(e.parentPath ?? e.path, e.name));
  return out.sort();
}

/** Seal the synthetic agent into `out` (created or empty). → { dir, capsule_id, agent_ref, objects, bytes, files, ownerPub, owner, recipient } — keys returned to the caller only. */
export async function makeSyntheticAgent({ out, start = WORD_START, now } = {}) {
  const dest = resolve(out);
  let existing = null; try { existing = await readdir(dest); } catch { existing = null; }
  if (existing && existing.length) throw new Refusal('refused: --out must be a new or empty folder (nothing is overwritten)');
  const parent = dirname(dest); await mkdir(parent, { recursive: true });
  const work = await mkdtemp(join(parent, '.synthetic-agent-'));
  const src = await mkdtemp(join(tmpdir(), 'synthetic-agent-src-'));
  try {
    const files = syntheticFiles(start);
    for (const [rel, text] of Object.entries(files)) { await mkdir(dirname(join(src, rel)), { recursive: true }); await writeFile(join(src, rel), text); }
    const owner = generateOwnerKeys(); const recipient = generateX25519();
    const c = await createCapsule({ srcDir: src, outDir: work, agent: AGENT, policy: { allow: [...DEFAULT_ALLOW], deny: [] }, recipients: [{ type: 'x25519', kid: 'demo-recipient', publicKey: recipient.publicKey }],
      ownerSecretKey: owner.secretKey, refKey: randomBytes(32), ...(now ? { now } : {}) });
    if (existing) await rmdir(dest);
    await rename(c.dir, dest);
    const v = await verifyCapsule({ dir: dest, expectedOwnerPub: owner.publicKey });
    if (!v.ok) throw new Error(`the new capsule did not verify (${v.errors?.[0]?.class ?? 'unknown'})`);
    let bytes = 0; const rels = [];
    for (const p of await walk(dest)) { bytes += (await stat(p)).size; rels.push(relative(dest, p).split(sep).join('/')); }
    return { dir: dest, capsule_id: c.capsuleId, agent_ref: c.header.agent_ref, objects: rels.length, rels, bytes, files: Object.keys(files).length, plaintext_bytes: Object.values(files).reduce((n, t) => n + Buffer.byteLength(t), 0), ownerPub: owner.publicKey, owner, recipient };
  } finally {
    await rm(work, { recursive: true, force: true }); await rm(src, { recursive: true, force: true });
  }
}

async function writeNew(path, data, mode) {
  try { await writeFile(path, data, { mode, flag: 'wx' }); } catch (e) { if (e.code === 'EEXIST') throw new Refusal('refused: a key output file already exists (nothing is overwritten; its name is not echoed)'); throw e; }
}

export async function main(argv, { out = (s) => process.stdout.write(s) } = {}) {
  argv.forEach((a, i) => { if (/^(?:0x)?[0-9a-fA-F]{64}$/.test(String(a)) || /-----BEGIN|^MC4CAQAwBQYDK2V[uw]/.test(String(a)) || /^--?(?:key|secret|seed|passphrase|private-key)(?:=|$)/i.test(String(a))) throw new Refusal(`refused: argument #${i + 1} looks like a key — keys are written to 0600 files, never taken from argv (law L2)`); });
  const { values: v } = parseArgs({ args: argv, options: { out: { type: 'string' }, 'owner-key-out': { type: 'string' }, 'owner-pub-out': { type: 'string' }, 'recipient-key-out': { type: 'string' }, json: { type: 'boolean' } }, strict: true });
  for (const need of ['out', 'owner-key-out', 'owner-pub-out']) if (!v[need]) throw new Usage(`--${need} is required\nusage: node tools/synthetic-agent.mjs --out DIR --owner-key-out F --owner-pub-out F [--recipient-key-out F] [--json]`);
  for (const k of ['owner-key-out', 'owner-pub-out', 'recipient-key-out']) if (v[k] !== undefined) { let there = false; try { await stat(v[k]); there = true; } catch { /* free */ } if (there) throw new Refusal(`refused: --${k} already exists (nothing is overwritten)`); }
  const r = await makeSyntheticAgent({ out: v.out });
  await writeNew(v['owner-key-out'], r.owner.exportSecretPkcs8(), 0o600);
  await writeNew(v['owner-pub-out'], r.ownerPub + '\n', 0o644);
  if (v['recipient-key-out']) await writeNew(v['recipient-key-out'], r.recipient.exportSecretPkcs8(), 0o600);
  const summary = { synthetic: true, agent: `${AGENT.name} (${AGENT.slug})`, capsule: r.dir, capsule_id: r.capsule_id, agent_ref: r.agent_ref, objects: r.objects, bytes: r.bytes, files_inside: r.files,
    plaintext_bytes: r.plaintext_bytes, verified: 'header, signature, owner anchor', owner_pub: r.ownerPub, recipient_key: v['recipient-key-out'] ? 'written (0600) — it opens the capsule' : 'NOT kept — this capsule can never be opened' };
  out(v.json ? JSON.stringify(summary) + '\n' : `${STAMP}\n` + Object.entries(summary).map(([k, x]) => `${k}: ${x}`).join('\n') + '\n' + r.rels.map((x) => `  ${x}`).join('\n') + '\n');
  return summary;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(e.exit ?? 1); });
}
