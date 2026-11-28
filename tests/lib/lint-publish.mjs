// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// LAW L19 — NO DEPLOY, NO PUBLIC REPO, NO POST, NO SPEND WITHOUT A SPECIFIC BLESS: the pure checkers and the shim helpers. Not a test file.
//   publishProblems(files)   STATIC: what the kit's code could DO — a spawned `git push`, `gh`, `wrangler`, `npm publish`, `ssh`, `curl -X POST https://…`, `sendmail`, a literal chat/social API URL,
//                            a literal non-loopback POST, a raw transaction outside the card — separated from what it DESCRIBES: help text and READMEs may say "wrangler deploy" (the owner's manual step);
//                            a string is never a call, and a regular-expression literal is never a string. Docs are not scanned; code and executable manifests are.
//   stageScriptProblems()    tools/stage-preview.sh may rsync ONLY to its one directory, and must refuse any other before it does anything else
//   makeShims()              a bin dir whose git, gh, wrangler, npm, npx, curl, wget, ssh, scp, rsync, sendmail … append their argv to a log and exit 0 (so a call is visible AND harmless)
//   shimProblems(), netProblems()   what a logged call or a refused connection means
import { mkdirSync, writeFileSync, chmodSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tokenize, calls, fileKind, pyAnalyze, violation } from './lint-core.mjs';

// ───────────────────────────────────────── the vocabulary ─────────────────────────────────────────
/** The tools that publish, deploy, post, send or spend. In `bannedCommand` each one says WHEN it counts. */
export const SHIM_TOOLS = ['git', 'gh', 'wrangler', 'npm', 'npx', 'pnpm', 'yarn', 'curl', 'wget', 'ssh', 'scp', 'sftp', 'rsync', 'sendmail', 'mail', 'docker', 'twine', 'vercel', 'netlify', 'firebase', 'flyctl', 'heroku', 'gcloud', 'aws', 'terraform', 'kubectl'];
const DEPLOY_TOOLS = new Set(['gh', 'wrangler', 'vercel', 'netlify', 'firebase', 'flyctl', 'fly', 'heroku', 'gcloud', 'aws', 'az', 'doctl', 'terraform', 'kubectl', 'helm', 'twine', 'vsce', 'ovsx']);
const MAIL_TOOLS = new Set(['sendmail', 'mail', 'mailx', 'msmtp', 'ssmtp', 'mutt', 'swaks']);
const REMOTE_SHELL = new Set(['ssh', 'scp', 'sftp', 'sshpass']);
const NPM_LIKE = new Set(['npm', 'npx', 'pnpm', 'yarn', 'bun', 'bunx']);
const NPM_BANNED = /^(?:publish|login|adduser|logout|token|access|dist-tag|owner|unpublish|deprecate|deploy|wrangler|vercel|netlify|firebase)$/;
const GIT_BANNED = /^(?:push|remote|send-email|request-pull)$/;
const POSTISH = /^(?:-X|--request|-d|--data(?:-\w+)*|--json|-F|--form|-T|--upload-file|--post-data|--post-file|--method|--body-data|--body-file)$/;
const LOOPBACK_URL = /^https?:\/\/(?:127\.\d+\.\d+\.\d+|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:[/?#]|$)/i;
const URLISH = /^https?:\/\//i;
/** The tools the kit's own tooling may spawn (nothing here publishes): the interpreter, local media and archive tools, diff/patch on local files, a lock, and git for READING. */
const SAFE_TOOLS = new Set(['node', 'python3', 'python', 'ffmpeg', 'ffprobe', 'flock', 'unzip', 'zip', 'tar', 'chmod', 'sh', 'bash', 'true', 'false', 'diff', 'patch']);
const SPAWN_FNS = new Set(['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']);
const WRAPPERS = new Set(['run', 'sh', 'shell', 'sync', 'cmd', 'command', 'system', 'execa', '$']);
const API_LITERALS = [
  /api\.telegram\.org/i, /hooks\.slack\.com/i, /discord(?:app)?\.com\/api\/webhooks/i, /api\.(?:twitter|x)\.com/i, /graph\.facebook\.com/i, /api\.mailgun\.net/i, /api\.sendgrid\.com/i, /smtp:\/\//i,
  /eth_sendRawTransaction/, /eth_sendTransaction/,
];

/**
 * Is `command args…` a publish, deploy, post, send or spend? → a reason, or null. `args` are the string literals that follow (flags, URLs, sub-commands).
 */
export function bannedCommand(command, args = []) {
  const cmd = String(command).split('/').pop().toLowerCase();
  const a = args.map(String);
  if (DEPLOY_TOOLS.has(cmd)) return `${cmd} (a deploy / publish tool)`;
  if (MAIL_TOOLS.has(cmd)) return `${cmd} (sends mail)`;
  if (REMOTE_SHELL.has(cmd)) return `${cmd} (a remote shell / copy)`;
  if (cmd === 'git') { const sub = a.find((x) => GIT_BANNED.test(x)); if (sub) return `git ${sub}`; }
  if (NPM_LIKE.has(cmd)) { const sub = a.find((x) => NPM_BANNED.test(x)); if (sub) return `${cmd} ${sub}`; }
  if (cmd === 'docker' && a.includes('push')) return 'docker push';
  if (cmd === 'cargo' && a.includes('publish')) return 'cargo publish';
  if (cmd === 'gem' && a.includes('push')) return 'gem push';
  if (cmd === 'rsync') return 'rsync (copies files to another place: only tools/stage-preview.sh may, to its one directory)';
  if (cmd === 'curl' || cmd === 'wget' || cmd === 'http' || cmd === 'xh') {
    const urls = a.filter((x) => URLISH.test(x)); const remote = urls.some((u) => !LOOPBACK_URL.test(u));
    if (remote && a.some((x) => POSTISH.test(x) || /^--data/.test(x))) return `${cmd} with a request body / method to a non-loopback URL`;
  }
  return null;
}

// ───────────────────────────────────────── static: code ─────────────────────────────────────────
const isNodeExec = (t) => t && t.k === 'id' && t.v === 'process';
/**
 * The string literals of a call's arguments, flattened and in order, and whether the command (first argument) is a literal.
 */
const literalsOf = (args) => args.filter((t) => t.k === 'str' || t.k === 'tpl').map((t) => t.v);

/** `import { execSync as x } from 'node:child_process'` / `const { spawnSync: sp } = require(...)` / `= await import(...)` → Map(alias → original name). */
function cpAliases(toks) {
  const map = new Map();
  toks.forEach((t, i) => {
    if (t.k !== 'str' || !/^(?:node:)?child_process$/.test(t.v)) return;
    let j = i - 1;
    for (let n = 0; n < 40 && j >= 0; n++, j--) if (toks[j].k === 'p' && toks[j].v === '}') break;
    if (j < 0 || toks[j].v !== '}') return;
    let o = j; for (let n = 0; n < 40 && o >= 0; n++, o--) if (toks[o].k === 'p' && toks[o].v === '{') break;
    const inner = toks.slice(o + 1, j).filter((x) => !(x.k === 'p' && x.v === ','));
    for (let k = 0; k < inner.length; k++) {
      if (inner[k].k === 'id' && inner[k + 1] && ((inner[k + 1].k === 'id' && inner[k + 1].v === 'as') || (inner[k + 1].k === 'p' && inner[k + 1].v === ':')) && inner[k + 2] && inner[k + 2].k === 'id') { map.set(inner[k + 2].v, inner[k].v); k += 2; }
    }
  });
  return map;
}

/** Look at one JavaScript file. `product` = it is shipped or run by the kit (not test code). → [{ line, why }] */
function jsProblems(rel, text, product) {
  const toks = tokenize(text);
  const out = [];
  const hasCp = toks.some((t) => t.k === 'str' && /^(?:node:)?child_process$/.test(t.v));
  const alias = cpAliases(toks);
  for (const c of calls(toks)) {
    const last0 = c.callee.split('.').pop();
    const last = c.callee.includes('.') ? last0 : (alias.get(last0) || last0);              // `import { execSync as x }` then x('…') is still execSync
    const lits = literalsOf(c.args);
    const first = c.args[0];
    const firstIsLiteral = Boolean(first && (first.k === 'str' || first.k === 'tpl'));
    // 1 · a spawn-family call (only when the file really imports child_process; `re.exec(…)` is not a spawn)
    const spawnLike = hasCp && SPAWN_FNS.has(last) && (last !== 'exec' || (firstIsLiteral && (c.callee === 'exec' || /^(?:child_process|cp)\./.test(c.callee))));
    // 2 · a wrapper around a spawn ("run('git', ['push'])": a runner-ish callee with the tool in COMMAND position), or a call named after the tool itself ("git('push')")
    const toolCall = SHIM_TOOLS.includes(last) || DEPLOY_TOOLS.has(last) || MAIL_TOOLS.has(last) || REMOTE_SHELL.has(last);
    const runnerish = WRAPPERS.has(last) || /^(?:run|exec|spawn|shell|sh|cmd|command|system|invoke|launch)\w*$/i.test(last);
    const isToolName = (l) => SHIM_TOOLS.includes(l) || DEPLOY_TOOLS.has(l) || MAIL_TOOLS.has(l) || REMOTE_SHELL.has(l);
    const literalTool = runnerish && firstIsLiteral && isToolName(first.v) ? first.v : null;
    const wrapped = toolCall || runnerish;
    if (spawnLike || wrapped) {
      let command = null; let rest = lits;
      if (toolCall) { command = last; rest = lits; }
      else if (literalTool) { command = literalTool; rest = lits.slice(1); }
      else if (firstIsLiteral) {
        const words = String(first.v).trim().split(/\s+/);
        if (words.length > 1 && /^(?:exec|execSync|sh|shell|system|cmd|command|run)$/.test(last)) { command = words[0]; rest = [...words.slice(1), ...lits.slice(1)]; } else { command = first.v; rest = lits.slice(1); }
      }
      if (command !== null) {
        const why = bannedCommand(command, rest);
        if (why) out.push({ line: c.line, why: `${c.callee}(…) runs ${why}` });
        else if (product && spawnLike && !SAFE_TOOLS.has(String(command).split('/').pop()) && String(command).split('/').pop() !== 'git') out.push({ line: c.line, why: `${c.callee}(…) runs "${command}", which is not one of the kit's known tools` });
      } else if (product && spawnLike && !(isNodeExec(first))) out.push({ line: c.line, why: `${c.callee}(…) spawns a command that is not a literal: nobody can show it does not publish` });
    }
    // 3 · a network write to a literal, non-loopback URL
    if (product && (last === 'fetch' || last === 'sendBeacon') && firstIsLiteral && URLISH.test(first.v) && !LOOPBACK_URL.test(first.v)) {
      const writes = last === 'sendBeacon' || lits.some((l) => /^(?:POST|PUT|DELETE|PATCH)$/i.test(l));
      if (writes) out.push({ line: c.line, why: `${last}(…) writes to ${first.v.slice(0, 60)}` });
    }
  }
  // 4 · a literal API of somewhere we must not post to, or a transaction sent
  if (product) {
    for (const t of toks) {
      if (t.k !== 'str' && t.k !== 'tpl') continue;
      for (const re of API_LITERALS) if (re.test(t.v)) out.push({ line: t.line, why: `the string "${t.v.slice(0, 60)}" names ${re.source.replace(/\\/g, '')}` });
    }
  }
  return out;
}

function pyProblems(rel, info, product) {
  const out = [];
  for (const c of info.calls || []) {
    const isSpawn = /^(?:subprocess\.\w+|os\.(?:system|popen|exec\w*|spawn\w*)|Popen|check_output|check_call)$/.test(c.callee);
    const lits = c.strings || [];
    if (isSpawn || SHIM_TOOLS.includes(lits[0])) {
      if (product && isSpawn) out.push({ line: c.line, why: `${c.callee}(…) spawns a process from product code` });
      const first = String(lits[0] || '').trim().split(/\s+/);
      const why = lits.length ? bannedCommand(first[0], [...first.slice(1), ...lits.slice(1)]) : null;
      if (why) out.push({ line: c.line, why: `${c.callee}(…) runs ${why}` });
    }
  }
  if (product) for (const i of info.imports || []) if (/^(?:smtplib|ftplib|telnetlib|requests|urllib\.request|http\.client|socket|xmlrpc\.client|poplib|imaplib)$/.test(i.name)) out.push({ line: i.line, why: `imports ${i.name}: product code that can reach a network` });
  if (product) for (const s of info.strings || []) for (const re of API_LITERALS) if (re.test(s.text)) out.push({ line: s.line, why: `the string "${s.text.slice(0, 60)}" names ${re.source.replace(/\\/g, '')}` });
  return out;
}

/** A shell script: every non-comment line; banned commands anywhere a command can stand. */
function shProblems(rel, text) {
  const out = [];
  text.split('\n').forEach((raw, k) => {
    let l = raw.trim();
    if (!l || l.startsWith('#')) return;
    const hash = l.search(/\s#/);                                                           // a trailing comment (when no quote is left open before it)
    if (hash > 0 && ((l.slice(0, hash).match(/["']/g) || []).length % 2 === 0)) l = l.slice(0, hash);
    for (const seg of l.split(/\|\||&&|;|\||\$\(|`/)) {
      const words = (seg.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((w) => w.replace(/^["']|["']$/g, ''));
      let i = 0; while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++;
      if (words[i] === 'sudo' || words[i] === 'exec' || words[i] === 'command' || words[i] === 'env') i++;
      if (i >= words.length) continue;
      const why = bannedCommand(words[i], words.slice(i + 1));
      if (why) out.push({ line: k + 1, why: `a shell line runs ${why}` });
    }
  });
  return out;
}

/** package.json: its scripts document what an owner runs; the kit's own must not deploy or publish, and every package must be `private`. */
function manifestProblems(rel, text, templateOwnerFiles) {
  const out = [];
  let j; try { j = JSON.parse(text); } catch { return [{ line: 1, why: 'package.json does not parse' }]; }
  if (j.private !== true) out.push({ line: 1, why: 'package.json is not "private": true (an accidental `npm publish` would work)' });
  if (j.publishConfig) out.push({ line: 1, why: 'package.json has publishConfig' });
  for (const [name, cmd] of Object.entries(j.scripts || {})) {
    const words = String(cmd).split(/\s+/);
    for (let i = 0; i < words.length; i++) { const why = bannedCommand(words[i], words.slice(i + 1)); if (why) out.push({ line: 1, why: `script "${name}" runs ${why}` }); }
    if (/^(?:publish|deploy|release|push|post|ship|prepublish\w*|postpublish)$/.test(name) && !templateOwnerFiles) out.push({ line: 1, why: `a script named "${name}"` });
  }
  return out;
}

/** Files whose very existence is publish/deploy automation. → reason or null */
export function automationFile(rel) {
  if (/^\.github\/|^\.circleci\/|^\.gitlab-ci\.ya?ml$|^\.travis\.ya?ml$|(?:^|\/)Jenkinsfile$|(?:^|\/)Makefile$|(?:^|\/)Procfile$|(?:^|\/)netlify\.toml$|(?:^|\/)vercel\.json$|(?:^|\/)fly\.toml$|(?:^|\/)render\.ya?ml$|(?:^|\/)\.npmrc$|(?:^|\/)Dockerfile$/.test(rel)) return 'automation that can publish or deploy by itself';
  if (/(?:^|\/)wrangler\.(?:toml|jsonc?)$/.test(rel)) return 'a real wrangler config (only wrangler.example.jsonc may ship: the owner makes the real one)';
  return null;
}

/**
 * STATIC. `files` = [{ rel, text }] — the whole repository. `isProduct(rel)` = shipped or run by the kit (packages/<name>/src and bin, templates, site/js, tools, demo …); every other code file is
 * a test and is held to the "no test pushes either" rule (literal publish commands only). Docs (md, html, txt) are not scanned: they may DESCRIBE the owner's manual step.
 * → [{ rel, line, why }]
 */
export function publishProblems(files, { isProduct }) {
  const out = [];
  const pyFiles = files.filter((f) => fileKind(f.rel, f.text) === 'py');
  const py = pyAnalyze(pyFiles.map(({ rel, text }) => ({ rel, text })));
  for (const { rel, text } of files) {
    const why = automationFile(rel);
    if (why && !/\.example\.[a-z]+$/.test(rel)) { out.push({ rel, line: 1, why }); continue; }
    const kind = fileKind(rel, text);
    const product = isProduct(rel);
    let found = [];
    if (kind === 'js') found = jsProblems(rel, text, product);
    else if (kind === 'py') found = pyProblems(rel, py[rel] || {}, product);
    else if (kind === 'sh') found = shProblems(rel, text);
    else if (/(?:^|\/)package\.json$/.test(rel)) found = manifestProblems(rel, text, /^templates\//.test(rel));
    for (const f of found) out.push({ rel, line: f.line, why: f.why });
  }
  return out;
}

/**
 * tools/stage-preview.sh (the one documented staging tool): its FIRST command must be the refusal of any directory but its own, and the only rsync must end at "$DEST/".
 * → [problem strings]
 */
export function stageScriptProblems(text) {
  const out = [];
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const firstCmd = lines.find((l) => !/^(?:set\s|[A-Za-z_][A-Za-z0-9_]*=)/.test(l));
  if (!firstCmd || !/^if \[ "\$\{OHANA_STAGE_DIR:-\$DEST\}" != "\$DEST" \]; then/.test(firstCmd)) out.push('the first command is not the refusal of a directory other than $DEST');
  const refusal = lines.findIndex((l) => /OHANA_STAGE_DIR/.test(l));
  if (!lines.slice(refusal, refusal + 4).some((l) => /exit 3/.test(l))) out.push('the refusal does not exit 3');
  const dest = lines.find((l) => /^DEST=/.test(l));
  if (!dest || !/^DEST="\/shared\/public\/\$\{SLUG\}"$/.test(dest)) out.push('DEST is not "/shared/public/${SLUG}"');
  const slug = lines.find((l) => /^SLUG=/.test(l));
  if (!slug || !/^SLUG="sanctuary-preview"$/.test(slug)) out.push('SLUG is not the constant "sanctuary-preview"');
  const rsyncs = lines.filter((l) => /(?:^|\s)rsync\s/.test(l));
  if (rsyncs.length !== 1) out.push(`${rsyncs.length} rsync commands (exactly one is allowed)`);
  else if (!/"\$DEST\/"\s*$/.test(rsyncs[0])) out.push('the rsync does not end at "$DEST/"');
  const copies = lines.filter((l) => /(?:^|\s)(?:cp|mv|scp|ssh|curl|wget|git)\s/.test(l));
  if (copies.length) out.push('other file-moving or network commands: ' + copies.map((c) => c.split(/\s+/)[0]).join(', '));
  return out;
}

// ───────────────────────────────────────── dynamic: shims and the guard ─────────────────────────────────────────
/** A bin dir of fake publishers. → { dir, log } — each shim appends "<name>\t<argv>" to `log` and exits 0. Put `dir` FIRST on PATH. */
export function makeShims(base, names = SHIM_TOOLS) {
  const dir = join(base, 'shim-bin'); const log = join(base, 'shim.log');
  mkdirSync(dir, { recursive: true });
  writeFileSync(log, '');
  for (const n of names) {
    const p = join(dir, n);
    writeFileSync(p, '#!/bin/sh\nprintf \'%s\\t%s\\n\' "$(basename "$0")" "$*" >> "$OHANA_SHIM_LOG"\nexit 0\n');
    chmodSync(p, 0o755);
  }
  return { dir, log };
}
/** The environment that makes a child process see the shims first and write to the logs. */
export const shimEnv = ({ dir, log }, netLog) => ({ PATH: dir + ':' + process.env.PATH, OHANA_SHIM_LOG: log, OHANA_NET_LOG: netLog });
/** A logged shim call is always a problem. */
export const shimProblems = (logText) => String(logText).split('\n').filter(Boolean).map((l) => `a publish tool was CALLED: ${l.replace('\t', ' ')}`);
/** A line of the network guard's log is a refused connection to somewhere that is not this machine. */
export const netProblems = (logText) => String(logText).split('\n').filter(Boolean).map((l) => { try { const j = JSON.parse(l); return `an outside connection was ATTEMPTED: ${j.how} ${j.host}${j.port ? ':' + j.port : ''}`; } catch { return 'an unreadable network-guard line'; } });
export const readLog = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
export { violation };
