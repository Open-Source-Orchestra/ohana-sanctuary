#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// pit-kit — PIT, a theater and a radio, installed. The `ohana` door kit calls the same functions; this is the small standalone CLI.
//   exit codes: 0 ok · 1 a check failed / changes pending (--check) · 2 usage · 3 refused by a law (consent, secrets, unmarked pages)
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { initPit, buildPit, checkPit } from '../src/pit.mjs';
import { initTheater, addChannel, setChannelConsent, revokeChannel, listChannels } from '../src/theater.mjs';
import { initRadio, addTrack, setTrackConsent, revokeTrack, listTracks } from '../src/radio.mjs';
import { scanTimeHonest, formatTimeFindings } from '../src/time-honest.mjs';
import { ConsentError } from '../src/consent.mjs';
import { PitError } from '../src/model.mjs';
import { unifiedDiff, PathError, MarkerError } from '../src/fsx.mjs';
import { THEATER_SAMPLES, RADIO_SAMPLES, sampleFiles } from '../src/sample-media.mjs';

const SECRETISH = /pass(?:word|phrase)?|secret|token|private[-_]?key|mnemonic|seed|api[-_]?key|^key$/i; // `--key` too: a flag with that name is a secret on the command line, whatever this tool would do with it
const REPEAT = new Set(['speaker', 'link']);
const BOOL = new Set(['json', 'dry-run', 'check', 'sample', 'upgrade', 'scrub', 'allow-pii', 'no-time-honest', 'help']);

function parse(argv) {
  const pos = []; const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const eq = a.indexOf('='); const name = (eq > 0 ? a.slice(2, eq) : a.slice(2));
    if (SECRETISH.test(name)) { const e = new PitError(`pit-kit takes no secrets on the command line (--${name} refused; law L2). It needs none.`, 'refused'); throw e; }
    let val = true;
    if (eq > 0) val = a.slice(eq + 1); else if (!BOOL.has(name) && i + 1 < argv.length && !argv[i + 1].startsWith('--')) val = argv[++i];
    if (REPEAT.has(name)) (flags[name] ||= []).push(val); else flags[name] = val;
  }
  return { pos, flags };
}
const HELP = `pit-kit — PIT (pit-manifest/0.2), a theater and a radio, installed

  pit-kit init <dir> --name N --url https://example.org/ --contact you@example.org [--takedown URL|mailto:…] [--slug s] [--license L] [--event E] [--location L]
  pit-kit build <dir>                         regenerate every derived file (a re-run changes nothing)
  pit-kit check <dir> [--now ISO] [--no-time-honest] [--json]
  pit-kit theater init <dir> [--sample] [--name N] [--halls main,second] [--upgrade]
  pit-kit theater add <dir> <media> --title T [--id i] [--consent private|notes_only|consent_confirmed_media_not_attached|published_with_consent]
        [--confirmed-by W] [--confirmed-at DATE] [--line L] [--captions f.vtt] [--transcript words.json] [--poster p.png] [--hall h] [--subtitle S] [--lede L] [--speaker S]… [--recorded-at DATE]
  pit-kit theater consent <dir> <id> <state> [--confirmed-by W] [--confirmed-at DATE] [--line L] [--media f] [--captions f] [--by W] [--note N]
  pit-kit theater revoke <dir> <id> --by WHO [--note N] [--scrub]
  pit-kit theater list <dir>
  pit-kit radio init|add|consent|revoke|list …    (same shapes; add takes an audio file, --artist, --credit, --license, --lyrics f, --chords f)
  pit-kit time-honest <dir> [--now ISO] [--grace-days N] [--json]
  pit-kit sample-media <outDir>               write the synthetic sample files (sine waves, captions, word timing)
every command accepts --dry-run (prints a unified diff, changes nothing) and --check (exit 1 when anything would change); --now ISO for reproducible runs`;

const out = (s = '') => process.stdout.write(s + '\n');
function report(res, flags, label) {
  if (flags.json) { out(JSON.stringify({ ok: true, ...res, changes: res.changes?.map(({ before, after, ...c }) => c) }, null, 2)); }
  else {
    for (const c of res.changes || []) {
      if (c.action === 'unchanged' || c.action === 'absent') continue;
      out(`${c.action.padEnd(7)} ${c.path}`);
      if ((flags['dry-run'] || flags.check) && !c.binary && (c.before !== undefined || c.after !== undefined)) out(unifiedDiff(c.path, c.before ?? null, c.after ?? null).trimEnd());
    }
    out(`${label}: ${res.created?.length ?? 0} created · ${res.updated?.length ?? 0} updated · ${res.removed?.length ?? 0} removed · ${res.unchanged?.length ?? 0} unchanged${res.dryRun ? ' (nothing written)' : ''}`);
    for (const s of res.skipped || []) out(`kept    ${s.path} — ${s.reason}`);
    for (const w of res.warnings || []) out(`note: ${w}`);
  }
  return flags.check && res.pending ? 1 : 0;
}
const runOpts = (f) => ({ dryRun: !!f['dry-run'], check: !!f.check, now: f.now, allowPii: !!f['allow-pii'], upgrade: !!f.upgrade });
const confirmation = (f) => (f['confirmed-by'] || f['confirmed-at'] || f.line ? { confirmedBy: f['confirmed-by'], confirmedAt: f['confirmed-at'], line: f.line } : undefined);
const spec = (f, extra = {}) => {
  const s = { id: f.id, title: f.title, subtitle: f.subtitle, lede: f.lede, hall: f.hall, recordedAt: f['recorded-at'], dateLabel: f['date-label'], speakers: f.speaker, speakersNote: f['speakers-note'], artist: f.artist, credit: f.credit, license: f.license, by: f.by, note: f.note, confirmation: confirmation(f), captions: f.captions, transcript: f.transcript, poster: f.poster, lyrics: f.lyrics, chords: f.chords, ...extra };
  for (const k of Object.keys(s)) if (s[k] === undefined) delete s[k];
  if (f.consent) s.consent = f.consent;
  return s;
};

async function main(argv) {
  const { pos, flags: f } = parse(argv);
  const [cmd, sub] = pos;
  if (!cmd || f.help || cmd === 'help') { out(HELP); return cmd ? 0 : 2; }
  const ro = runOpts(f);
  switch (cmd) {
    case 'init': {
      if (!pos[1]) throw usage('init needs a folder');
      const res = await initPit(pos[1], { name: f.name, url: f.url, contact: f.contact, takedown: f.takedown, slug: f.slug, license: f.license, event: f.event, location: f.location, ...ro });
      return report(res, f, 'init');
    }
    case 'build': { if (!pos[1]) throw usage('build needs a folder'); return report(await buildPit(pos[1], ro), f, 'build'); }
    case 'check': {
      if (!pos[1]) throw usage('check needs a folder');
      const r = await checkPit(pos[1], { now: f.now, timeHonest: !f['no-time-honest'] });
      if (f.json) out(JSON.stringify(r, null, 2)); else { for (const e of r.errors) out(`error   ${e.code}${e.file ? ' ' + e.file : ''} — ${e.message}`); for (const w of r.warnings) out(`warning ${w.code} — ${w.message}`); out(r.ok ? `check: ok (${r.counts?.items ?? 0} items, ${r.counts?.published ?? 0} published, ${r.counts?.drafts ?? 0} private drafts)` : `check: ${r.errors.length} problem(s)`); }
      return r.ok ? 0 : 1;
    }
    case 'time-honest': {
      if (!pos[1]) throw usage('time-honest needs a folder');
      const r = await scanTimeHonest(pos[1], { now: f.now ? new Date(f.now) : new Date(), graceMs: (Number(f['grace-days']) || 0) * 86400000 });
      if (f.json) out(JSON.stringify(r, null, 2)); else { if (r.findings.length) out(formatTimeFindings(r)); out(r.ok ? `time-honest: ok (${r.scanned} files)` : `time-honest: ${r.findings.length} block(s) still promise a past`); }
      return r.ok ? 0 : 1;
    }
    case 'sample-media': {
      if (!pos[1]) throw usage('sample-media needs an output folder');
      await mkdir(pos[1], { recursive: true }); let n = 0;
      for (const s of [...THEATER_SAMPLES, ...RADIO_SAMPLES]) {
        const files = sampleFiles(s);
        for (const [k, ext] of [['wav', 'wav'], ['vtt', 'vtt'], ['words', 'words.json'], ['lyrics', 'lyrics.txt'], ['chords', 'chords.txt']]) if (files[k]) { await writeFile(join(pos[1], `${s.id}.${ext}`), files[k]); n++; }
      }
      out(`wrote ${n} synthetic files to ${pos[1]} (sine waves; nobody was recorded)`); return 0;
    }
    case 'theater': case 'radio': {
      const th = cmd === 'theater';
      if (!sub) throw usage(`${cmd} needs a subcommand: init add consent revoke list`);
      const dir = pos[2]; if (!dir) throw usage(`${cmd} ${sub} needs a folder`);
      if (sub === 'init') {
        const o = { ...ro, name: f.name, sample: !!f.sample };
        if (th && f.halls) o.halls = String(f.halls).split(',').map((x) => x.trim()).filter(Boolean);
        return report(await (th ? initTheater : initRadio)(dir, o), f, `${cmd} init`);
      }
      if (sub === 'add') {
        const media = pos[3]; if (!f.title) throw usage('add needs --title'); if (!media && f.consent === 'published_with_consent') throw usage('publishing needs a media file');
        const fn = th ? addChannel : addTrack;
        return report(await fn(dir, media, { ...spec(f), ...ro }), f, `${cmd} add`);
      }
      if (sub === 'consent') {
        const [, , , id, state] = pos; if (!id || !state) throw usage(`${cmd} consent <dir> <id> <state>`);
        const o = { ...spec(f, f.media ? { media: f.media } : {}), ...ro }; delete o.title;
        return report(await (th ? setChannelConsent : setTrackConsent)(dir, id, state, o), f, `${cmd} consent`);
      }
      if (sub === 'revoke') {
        const id = pos[3]; if (!id || !f.by) throw usage(`${cmd} revoke <dir> <id> --by WHO`);
        return report(await (th ? revokeChannel : revokeTrack)(dir, id, { by: f.by, note: f.note, scrub: !!f.scrub, ...ro }), f, `${cmd} revoke`);
      }
      if (sub === 'list') { const rows = await (th ? listChannels : listTracks)(dir); if (f.json) out(JSON.stringify(rows, null, 2)); else for (const r of rows) out(`${String(r.number ?? '·').padStart(3)}  ${r.state.padEnd(38)} ${r.id}${r.draft ? '  (private draft)' : ''}  ${r.title ?? ''}`); return 0; }
      throw usage(`unknown ${cmd} subcommand: ${sub}`);
    }
    default: throw usage(`unknown command: ${cmd}`);
  }
}
const usage = (m) => new PitError(m, 'usage');

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
  const law = e instanceof ConsentError || e instanceof PathError || e instanceof MarkerError || (e instanceof PitError && e.code === 'refused'); // refused by a rule the kit will not bend: consent, a path outside the site, a page it did not write
  const code = law ? 3 : e instanceof PitError && e.code === 'schema' ? 1 : 2;
  process.stderr.write(`${law ? 'refused' : 'error'}: ${e.message}\n`);
  if (e instanceof PitError && e.code === 'usage') process.stderr.write('(pit-kit help lists the commands)\n');
  process.exitCode = code;
});
