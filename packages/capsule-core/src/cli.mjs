// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// The `capsule` command line. Law L2: keys and passphrases come from a FILE (mode 0600) or STDIN — never argv, never logs.
// Exit codes: 0 ok · 1 the operation failed (verify/restore/crypto) · 2 usage error · 3 refused by a law
// (a secret on the command line, a key file readable by others, secrets found in the source).
import { readFileSync } from 'node:fs';
import { stat, mkdir, open, lstat, readdir, rename, link, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { CapsuleError } from './errors.mjs';
import { b64u } from './bytes.mjs';
import { generateOwnerKeys, generateX25519, loadOwnerSecretKey, loadX25519SecretKey } from './keys.mjs';
import { createCapsule } from './create.mjs';
import { verifyCapsule } from './verify.mjs';
import { restoreCapsule } from './restore.mjs';
import { planSource, DEFAULT_ALLOW, readRegularFile } from './plan.mjs';
import { scanForSecrets } from './scan.mjs';

const USAGE = `capsule — client-side encrypted, signed agent-memory capsules (ohana-capsule/0.1)

  capsule keygen <outDir>                       write owner/recovery/ref keys (mode 0600) and print the PUBLIC keys
  capsule scan <dir> [--all] [--allow G]… [--deny G]… [--json]
  capsule create --src DIR --out DIR --slug S --name N --born YYYY-MM-DD [--lineage a,b,c]
                 --owner-key-file F --ref-key-file F --recipient KIND:KID:VALUE …
                 [--allow G]… [--deny G]… [--on-secret fail|exclude] [--seq N] [--previous ID] [--chunk-size N]
                 [--growth-file F] [--probes-file F] [--json]
        recipient: passphrase:KID:FILE|-  ·  x25519:KID:<b64u public key>  ·  raw:KID:FILE
  capsule verify <dir> [--deep (--passphrase-file F|- | --key-file F | --x25519-key-file F) [--kid KID]]
                 (--owner-pub B64U | --allow-untrusted) [--previous DIR] [--json]
  capsule restore <dir> --dest DIR [--hydrate core|project|full] [--project NAME]
                 (--passphrase-file F|- | --key-file F | --x25519-key-file F) [--kid KID] (--owner-pub B64U | --allow-untrusted) [--json]

TRUST ANCHOR: verify and restore refuse a capsule (owner-untrusted, exit 1) unless you name the owner public key you expect (--owner-pub; it is
public — \`capsule keygen\` prints it) or accept the risk with --allow-untrusted. Anyone who knows your public recovery key can build a capsule
addressed to you; only the owner key tells yours from theirs.

Secrets are read ONLY from files (mode 0600) or stdin ("-"). Options such as --passphrase=… or --key=… are refused (exit 3).
Losing every key loses the capsule: it is client-side encrypted and we cannot read or recover it.
Exit codes: 0 ok · 1 failed · 2 usage · 3 refused by a law.`;

const SECRET_OPTION_NAMES = new Set([
  'passphrase', 'password', 'passwd', 'pass', 'pw', 'key', 'secret', 'token', 'mnemonic', 'seed', 'private-key', 'secret-key', 'owner-key', 'ref-key',
  'recipient-key', 'x25519-key', 'raw-key', 'api-key', 'apikey',
]);

class Refusal extends Error {}
class Usage extends Error {}

const COMMANDS = {
  keygen: { flags: ['force', 'json'], values: [], multi: [], positionals: 1 },
  scan: { flags: ['all', 'json'], values: [], multi: ['allow', 'deny'], positionals: 1 },
  create: {
    flags: ['json'],
    values: ['src', 'out', 'slug', 'name', 'born', 'lineage', 'owner-key-file', 'ref-key-file', 'on-secret', 'seq', 'previous', 'chunk-size', 'growth-file', 'probes-file'],
    multi: ['recipient', 'allow', 'deny'], positionals: 0,
  },
  verify: { flags: ['deep', 'json', 'allow-untrusted'], values: ['passphrase-file', 'key-file', 'x25519-key-file', 'kid', 'owner-pub', 'previous'], multi: [], positionals: 1 },
  restore: { flags: ['json', 'allow-untrusted'], values: ['dest', 'hydrate', 'project', 'passphrase-file', 'key-file', 'x25519-key-file', 'kid', 'owner-pub'], multi: [], positionals: 1 },
};

const printable = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);

function parse(argv, spec) {
  const flags = new Set(spec.flags);
  const values = new Set(spec.values);
  const multi = new Set(spec.multi);
  const out = { positionals: [], flags: {}, values: {}, multi: {} };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === '--') { out.positionals.push(...argv.slice(i + 1)); break; }
    if (!tok.startsWith('--')) { out.positionals.push(tok); continue; }
    const eq = tok.indexOf('=');
    const name = eq === -1 ? tok.slice(2) : tok.slice(2, eq);
    if (flags.has(name)) {
      if (eq !== -1) throw new Usage(`option --${name} takes no value`);
      out.flags[name] = true;
    } else if (values.has(name) || multi.has(name)) {
      let v;
      if (eq !== -1) v = tok.slice(eq + 1);
      else if (i + 1 < argv.length && (!argv[i + 1].startsWith('--') || argv[i + 1] === '--')) v = argv[++i];
      else throw new Usage(`option --${name} needs a value`);
      if (multi.has(name)) (out.multi[name] ??= []).push(v);
      else out.values[name] = v;
    } else {
      throw new Usage(`unknown option --${name}`);
    }
  }
  if (out.positionals.length !== spec.positionals) throw new Usage(`expected ${spec.positionals} positional argument(s), got ${out.positionals.length}`);
  return out;
}

function refuseSecretsInArgv(argv) {
  for (const tok of argv) {
    if (!tok.startsWith('--')) continue;
    const name = tok.slice(2).split('=')[0].toLowerCase();
    if (SECRET_OPTION_NAMES.has(name)) {
      throw new Refusal(`refused: --${name} would put a secret on the command line, where process lists, shell history and logs keep it (law L2).\n`
        + 'Put the secret in a file with mode 0600 and pass --passphrase-file <path> / --key-file <path> / --x25519-key-file <path>, or pipe it on stdin and pass "-".');
    }
  }
}

function makeIo(io) {
  let stdinUsed = false;
  const readStdin = io.readStdin ?? (() => {
    try { return readFileSync(0); } catch { return Buffer.alloc(0); }
  });
  return {
    out: io.stdout ?? process.stdout,
    err: io.stderr ?? process.stderr,
    stdin() {
      if (stdinUsed) throw new Usage('stdin ("-") can be used for only one secret per invocation');
      stdinUsed = true;
      return readStdin();
    },
  };
}

/** Read a secret from a 0600 file or stdin ("-"); strips ONE trailing line break. */
async function readSecret(path, I, what) {
  let buf;
  if (path === '-') buf = I.stdin();
  else {
    let st;
    try {
      st = await stat(path);
    } catch {
      throw new Usage(`cannot read the file given for ${what} (its name is not echoed: it may be a pasted secret)`);
    }
    if (st.isFile() && (st.mode & 0o077) !== 0) {
      throw new Refusal(`refused: the file given for ${what} is readable by group/others (mode ${(st.mode & 0o777).toString(8)}); run: chmod 600 <file> (law L2)`);
    }
    try {
      buf = readFileSync(path);
    } catch {
      throw new Usage(`cannot read the file given for ${what}`);
    }
  }
  if (buf.length >= 2 && buf[buf.length - 2] === 0x0d && buf[buf.length - 1] === 0x0a) return buf.subarray(0, -2);
  if (buf.length >= 1 && buf[buf.length - 1] === 0x0a) return buf.subarray(0, -1);
  return buf;
}

/** CAP-7: a passphrase is TEXT. Decode it strictly (U+FFFD substitution would let distinct non-UTF-8 passphrases collide); a BOM is kept as a character. */
function passphraseText(buf, what) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch {
    throw new Usage(`the file given for ${what} is not UTF-8 text (a passphrase must be valid UTF-8; its name is not echoed)`);
  }
}

function parseRawKey(buf, what) {
  const text = buf.toString('utf8').trim();
  if (buf.length === 32) return Buffer.from(buf);
  if (/^[0-9a-fA-F]{64}$/.test(text)) return Buffer.from(text, 'hex');
  try {
    return b64u.decodeFixed(text, 32, what);
  } catch {
    throw new Usage(`${what} must hold 32 bytes (raw, 64 hex characters, or 43 base64url characters)`);
  }
}

async function loadCredential(values, I) {
  const given = ['passphrase-file', 'key-file', 'x25519-key-file'].filter((k) => values[k] !== undefined);
  if (given.length !== 1) throw new Usage('give exactly one of --passphrase-file, --key-file, --x25519-key-file');
  const kid = values.kid;
  if (given[0] === 'passphrase-file') return { type: 'passphrase', kid, passphrase: passphraseText(await readSecret(values['passphrase-file'], I, '--passphrase-file'), '--passphrase-file') };
  if (given[0] === 'key-file') return { type: 'raw', kid, key: parseRawKey(await readSecret(values['key-file'], I, '--key-file'), 'the raw key') };
  return { type: 'x25519', kid, secretKey: loadX25519SecretKey(await readSecret(values['x25519-key-file'], I, '--x25519-key-file')) };
}

async function readJsonFile(path, what) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Usage(`cannot read ${what} as JSON`);
  }
}

/** The library speaks in API option names; the CLI speaks in flags. */
function failureLine(f, opts) {
  if (f.class === 'owner-untrusted' && !opts.values['owner-pub']) {
    return `  owner-untrusted: no --owner-pub was given: anyone can sign a capsule addressed to your public recovery key, so an unanchored capsule is not treated as yours.\n`
      + '    pass --owner-pub <b64u> (the owner public key `capsule keygen` printed; it is public), or --allow-untrusted to accept the risk';
  }
  return `  ${f.class}: ${printable(f.message)}`;
}

function emit(I, opts, human, json) {
  if (opts.flags.json) I.out.write(`${JSON.stringify(json, null, 2)}\n`);
  else I.out.write(`${human.join('\n')}\n`);
}

// ───────────────────────── commands ─────────────────────────

async function cmdKeygen(opts, I) {
  const dir = resolve(opts.positionals[0]);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const owner = generateOwnerKeys();
  const rec = generateX25519();
  const files = [
    ['owner.key', owner.secretKey.export({ type: 'pkcs8', format: 'pem' })],
    ['owner.pub', `${owner.publicKey}\n`],
    ['recovery.key', rec.secretKey.export({ type: 'pkcs8', format: 'pem' })],
    ['recovery.pub', `${rec.publicKey}\n`],
    ['ref.key', `${b64u.encode(randomBytes(32))}\n`],
  ];
  for (const [name] of files) {
    try {
      await lstat(join(dir, name));
      if (!opts.flags.force) throw new Refusal(`refused: ${name} already exists in ${printable(dir)} (never overwritten without --force)`);
    } catch (e) {
      if (e instanceof Refusal) throw e;
    }
  }
  // CAP-12: each file is written to a private temp file (created with the final mode: `open(…, 'w', mode)` would keep the OLD mode of an
  // existing file), fsynced, and moved into place — `rename` replaces a symlink itself instead of writing through it, and without
  // --force `link` fails if the name appeared in the meantime (never an overwrite).
  for (const [name, content] of files) {
    const isSecret = name.endsWith('.key');
    const tmpPath = join(dir, `.${name}.tmp-${randomBytes(6).toString('hex')}`);
    const fh = await open(tmpPath, 'wx', isSecret ? 0o600 : 0o644);
    try {
      await fh.writeFile(content);
      await fh.sync();
    } finally {
      await fh.close();
    }
    try {
      if (opts.flags.force) await rename(tmpPath, join(dir, name));
      else {
        await link(tmpPath, join(dir, name));
        await unlink(tmpPath);
      }
    } catch (e) {
      await unlink(tmpPath).catch(() => {});
      if (e && e.code === 'EEXIST') throw new Refusal(`refused: ${name} already exists in ${printable(dir)} (never overwritten without --force)`);
      throw e;
    }
  }
  emit(I, opts, [
    `keys written to ${printable(dir)} (secret files mode 0600)`,
    `owner public key:    ${owner.publicKey}`,
    `recovery public key: ${rec.publicKey}`,
    'Keep owner.key, recovery.key and ref.key safe and backed up in more than one place.',
    'Lose every key and the capsule is gone: it is client-side encrypted and we cannot read or recover it.',
  ], { dir, owner_pub: owner.publicKey, recovery_pub: rec.publicKey });
  return 0;
}

async function cmdScan(opts, I) {
  const dir = resolve(opts.positionals[0]);
  const policy = { allow: opts.multi.allow ?? [...DEFAULT_ALLOW], deny: opts.multi.deny ?? [] };
  const findings = [];
  let blocked = [];
  let included = [];
  if (opts.flags.all) {
    const walk = async (d, rel) => {
      for (const e of await readdir(d, { withFileTypes: true })) {
        const p = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) await walk(join(d, e.name), p);
        else if (e.isFile()) {
          const r = await readRegularFile(join(d, e.name), 1024 * 1024 * 1024);
          if (r.buf) for (const h of scanForSecrets(r.buf)) findings.push({ path: p.normalize('NFC'), rule: h.rule, line: h.line });
        }
      }
    };
    await walk(dir, '');
  } else {
    const plan = await planSource({ srcDir: dir, policy, onSecret: 'exclude' });
    findings.push(...plan.findings);
    blocked = plan.blocked;
    included = plan.files.map((f) => ({ path: f.path, bytes: f.bytes, group: f.group }));
  }
  findings.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line));
  const human = findings.length
    ? [`${findings.length} finding(s) — the text is never printed, only where to look:`, ...findings.map((f) => `  ${printable(f.path)}:${f.line}  ${f.rule}`)]
    : ['no secrets found by the 14 spec rules + 2 extras (a heuristic scan: it proves nothing about what it cannot name)'];
  if (!opts.flags.all) human.push(`would include ${included.length} file(s); would exclude ${blocked.length} entr${blocked.length === 1 ? 'y' : 'ies'}`);
  emit(I, opts, human, { findings, included, blocked });
  return findings.length ? 3 : 0;
}

async function cmdCreate(opts, I) {
  const v = opts.values;
  for (const need of ['src', 'out', 'slug', 'name', 'born', 'owner-key-file', 'ref-key-file']) if (v[need] === undefined) throw new Usage(`--${need} is required`);
  const specs = opts.multi.recipient ?? [];
  if (specs.length === 0) throw new Usage('at least one --recipient is required');
  const ownerKey = loadOwnerSecretKey(await readSecret(v['owner-key-file'], I, '--owner-key-file'));
  const refKey = parseRawKey(await readSecret(v['ref-key-file'], I, '--ref-key-file'), 'the ref key');
  const recipients = [];
  for (const spec of specs) {
    const m = /^(passphrase|x25519|raw):([^:]+):(.+)$/.exec(spec);
    if (!m) throw new Usage('--recipient must look like KIND:KID:VALUE with KIND = passphrase | x25519 | raw');
    const [, type, kid, value] = m;
    if (type === 'passphrase') recipients.push({ type, kid, passphrase: passphraseText(await readSecret(value, I, `--recipient ${type}:${kid}`), `--recipient ${type}:${kid}`) });
    else if (type === 'raw') recipients.push({ type, kid, key: parseRawKey(await readSecret(value, I, `--recipient ${type}:${kid}`), 'the raw key') });
    else recipients.push({ type, kid, publicKey: value });
  }
  const policy = { allow: opts.multi.allow ?? [...DEFAULT_ALLOW], deny: opts.multi.deny ?? [] };
  let result;
  try {
    result = await createCapsule({
      srcDir: resolve(v.src), outDir: resolve(v.out),
      agent: { slug: v.slug, name: v.name, born: v.born, lineage: v.lineage ? v.lineage.split(',').map((s) => s.trim()).filter(Boolean) : [] },
      policy, onSecret: v['on-secret'] ?? 'fail', recipients, ownerSecretKey: ownerKey, refKey,
      seq: v.seq === undefined ? 1 : Number(v.seq), previous: v.previous ?? null,
      chunkSize: v['chunk-size'] === undefined ? undefined : Number(v['chunk-size']),
      growth: v['growth-file'] ? await readJsonFile(v['growth-file'], '--growth-file') : [],
      probes: v['probes-file'] ? await readJsonFile(v['probes-file'], '--probes-file') : [],
    });
  } catch (e) {
    if (e instanceof CapsuleError && e.class === 'secrets-found') {
      I.err.write(`${printable(e.message)}\nNothing was written. Remove the secret, deny the file (--deny GLOB), or use --on-secret exclude (the file is then left out and reported).\n`);
      return 3;
    }
    throw e;
  }
  const { report } = result;
  emit(I, opts, [
    `capsule ${result.capsuleId} written to ${printable(result.dir)}`,
    `  seq ${result.header.seq} · ${report.chunks} chunk(s) · ${report.included.length} file(s) included · ${report.blocked.length} entr${report.blocked.length === 1 ? 'y' : 'ies'} excluded`,
    ...report.blocked.slice(0, 20).map((b) => `  excluded: ${printable(b.path)}  (${b.reason})`),
    ...(report.blocked.length > 20 ? [`  … and ${report.blocked.length - 20} more (see the report)`] : []),
    ...report.warnings.map((w) => `  warning: ${w}`),
    `  recipients: ${result.header.wrapped_keys.map((w) => `${w.kid} (${w.type})`).join(', ')}`,
    'Lose every key and this capsule is gone: it is client-side encrypted and we cannot read or recover it.',
  ], { capsule_id: result.capsuleId, dir: result.dir, seq: result.header.seq, chunks: report.chunks, included: report.included, blocked: report.blocked, warnings: report.warnings });
  return 0;
}

async function cmdVerify(opts, I) {
  const v = opts.values;
  const args = { dir: resolve(opts.positionals[0]) };
  if (v['owner-pub']) args.expectedOwnerPub = v['owner-pub'];
  if (opts.flags['allow-untrusted']) args.allowUntrusted = true;
  if (v.previous) args.previousDir = resolve(v.previous);
  if (opts.flags.deep) args.deep = { recipient: await loadCredential(v, I) };
  const res = await verifyCapsule(args);
  const human = res.ok
    ? [`OK — capsule ${res.capsuleId}${res.deep ? ' (deep: every chunk authenticated, every file hash matched)' : ' (shallow: no key was used)'}`,
      res.trusted ? '  signed by the expected owner key' : '  UNTRUSTED — the signature is valid, but the owner key was NOT checked (--allow-untrusted): this capsule may have been made by anyone']
    : [`FAILED — ${res.errors.length} problem(s):`, ...res.errors.map((e) => failureLine(e, opts))];
  emit(I, opts, human, { ok: res.ok, capsule_id: res.capsuleId, trusted: res.trusted, deep: res.deep, errors: res.errors });
  return res.ok ? 0 : 1;
}

async function cmdRestore(opts, I) {
  const v = opts.values;
  if (v.dest === undefined) throw new Usage('--dest is required');
  const hydrate = v.hydrate ?? 'core';
  const res = await restoreCapsule({
    dir: resolve(opts.positionals[0]), destDir: resolve(v.dest), recipient: await loadCredential(v, I), hydrate, project: v.project,
    expectedOwnerPub: v['owner-pub'] || undefined, allowUntrusted: opts.flags['allow-untrusted'] === true,
  });
  const r = res.report;
  const human = res.ok
    ? [`restored ${r.files_restored}/${r.files_total} file(s), ${r.bytes_restored} byte(s) → ${printable(res.destDir)}  (hydrate: ${r.hydrate}${r.project ? ` ${printable(r.project)}` : ''})`,
      `  left behind by hydration level: ${r.skipped_by_hydration.length} · left out at export: ${r.excluded_at_export.length}`,
      `  probes: ${r.probes.length ? r.probes.map((p) => `${p.id}=${p.ok ? 'ok' : 'FAIL'}`).join(' ') : 'none'}${r.probes_skipped.length ? ` · skipped ${r.probes_skipped.join(',')}` : ''}`,
      r.owner_trusted ? '  signed by the expected owner key' : '  UNTRUSTED — the owner key was NOT checked (--allow-untrusted): the restored files may have been written by anyone; do not boot an agent from them unreviewed']
    : [`restore FAILED${res.kept ? ' (files kept: they authenticated, but a probe failed)' : ' — nothing was written'}:`, ...r.failures.map((f) => failureLine(f, opts))];
  emit(I, opts, human, { ok: res.ok, kept: res.kept, trusted: res.trusted, report: r });
  return res.ok ? 0 : 1;
}

/** Run the CLI. `io` is injectable for tests: { stdout, stderr, readStdin }. Returns the exit code. */
export async function main(argv, io = {}) {
  const I = makeIo(io);
  try {
    if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
      I.out.write(`${USAGE}\n`);
      return argv.length === 0 ? 2 : 0;
    }
    refuseSecretsInArgv(argv);
    const cmd = argv[0];
    if (!(cmd in COMMANDS)) throw new Usage(`unknown command "${printable(cmd.slice(0, 40))}"`);
    const opts = parse(argv.slice(1), COMMANDS[cmd]);
    switch (cmd) {
      case 'keygen': return await cmdKeygen(opts, I);
      case 'scan': return await cmdScan(opts, I);
      case 'create': return await cmdCreate(opts, I);
      case 'verify': return await cmdVerify(opts, I);
      default: return await cmdRestore(opts, I);
    }
  } catch (e) {
    if (e instanceof Refusal) { I.err.write(`${e.message}\n`); return 3; }
    if (e instanceof Usage) { I.err.write(`usage error: ${e.message}\n(run "capsule help")\n`); return 2; }
    if (e instanceof CapsuleError) { I.err.write(`${e.class}: ${printable(e.message)}\n`); return e.class === 'bad-options' || e.class === 'bad-glob' || e.class === 'bad-recipient' || e.class === 'bad-key' || e.class === 'bad-agent' ? 2 : 1; }
    I.err.write(`unexpected failure (${printable(e && (e.code || e.name) ? e.code || e.name : 'unknown')})\n`);
    return 1;
  }
}

