// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana pit init|check · theater init|add · radio init|add — wired to packages/pit-kit (PIT Standard V2: pointers not payloads, consent travels).
// The kit calls pit-kit's library with this door's web root; afterwards it refreshes the frame and the agent surfaces from the files that
// now exist (the 📺 theater, 📻 radio and 📡 PIT pieces appear only for what is there — and the radio only for tracks published WITH CONSENT).
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { usage, refuse, CliError } from '../args.mjs';
import { packageDir } from '../io.mjs';
import { requireProject, resolveRoot, refresh, failFromBuild, registryChains } from '../project.mjs';
import { validateConfig, webPath } from '../../kit/config.mjs';
import { normalizeRel } from '../../kit/path.mjs';
import { EXIT } from '../../kit/constants.mjs';

const BOOL = new Set(['dry-run', 'check', 'json', 'sample', 'upgrade', 'scrub', 'allow-pii', 'help']);
const REPEAT = new Set(['speaker', 'link']);
const PATHY = new Set(['captions', 'transcript', 'poster', 'lyrics', 'chords', 'media']);
const DEFAULT_DIRS = { pit: 'pit', theater: 'theater', radio: 'radio' };

const lib = async () => {
  try { return await import(pathToFileURL(join(packageDir(), '..', 'pit-kit', 'src', 'index.mjs')).href); } catch (e) { throw new CliError(EXIT.USAGE, 'package pit-kit is not built yet — `ohana pit|theater|radio` need it'); }
};

function parse(argv, cwd) {
  const pos = []; const f = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h') { f.help = true; continue; }
    if (a === '-C') { f.dir = argv[++i]; continue; }
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const eq = a.indexOf('=');
    const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
    let val = true;
    if (!BOOL.has(name)) { val = eq > 0 ? a.slice(eq + 1) : argv[++i]; if (val === undefined) throw usage('--' + name + ' needs a value'); }
    if (PATHY.has(name) && typeof val === 'string' && !/^https?:/.test(val)) val = resolve(cwd, val);
    if (REPEAT.has(name)) (f[name] ||= []).push(val); else f[name] = val;
  }
  return { pos, f };
}

const spec = (f) => {
  const s = { id: f.id, title: f.title, subtitle: f.subtitle, lede: f.lede, hall: f.hall, recordedAt: f['recorded-at'], dateLabel: f['date-label'], speakers: f.speaker, speakersNote: f['speakers-note'], artist: f.artist, credit: f.credit, license: f.license, by: f.by, note: f.note, captions: f.captions, transcript: f.transcript, poster: f.poster, lyrics: f.lyrics, chords: f.chords };
  if (f['confirmed-by'] || f['confirmed-at'] || f.line) s.confirmation = { confirmedBy: f['confirmed-by'], confirmedAt: f['confirmed-at'], line: f.line };
  for (const k of Object.keys(s)) if (s[k] === undefined) delete s[k];
  if (f.consent) s.consent = f.consent;
  return s;
};

function report(ctx, res, label, dry) {
  for (const c of res.changes || []) if (c.action !== 'unchanged' && c.action !== 'absent') ctx.line(' ' + (c.action === 'created' ? '+' : c.action === 'removed' ? '-' : '~') + ' ' + c.path);
  ctx.line(label + ': ' + (res.created?.length ?? 0) + ' created · ' + (res.updated?.length ?? 0) + ' updated · ' + (res.unchanged?.length ?? 0) + ' unchanged' + (dry ? ' (nothing written)' : ''));
  for (const s of res.skipped || []) ctx.line(ctx.paint('dim', 'kept ' + s.path + ' — ' + s.reason));
  for (const w of res.warnings || []) ctx.line(ctx.paint('yellow', 'note: ') + w);
}

export async function cmdPit(kind, argv, ctx) {
  const { pos, f } = parse(argv, ctx.cwd);
  const [sub] = pos;
  const subs = { pit: ['init', 'check'], theater: ['init', 'add'], radio: ['init', 'add'] }[kind];
  if (f.help || !sub) { ctx.line(HELP); return f.help ? EXIT.OK : EXIT.USAGE; }
  if (!subs.includes(sub)) throw usage('unknown ' + kind + ' command "' + sub + '" (try: ' + subs.join(', ') + ')');
  const P = await lib();
  const root = resolveRoot(ctx, f.dir);
  const raw = requireProject(root);
  const v = validateConfig(raw, { chains: registryChains() });
  if (!v.ok) failFromBuild(v);
  const cfg = v.config;
  for (const k of Object.keys(DEFAULT_DIRS)) if (normalizeRel(cfg[k].dir) !== DEFAULT_DIRS[k]) throw usage('pit-kit keeps its folders at pit/, theater/ and radio/ — set ' + k + '.dir to "' + DEFAULT_DIRS[k] + '" in ohana.config.json');
  const web = resolve(root, normalizeRel(cfg.site.dir) || '.');
  const dry = !!(f['dry-run'] || f.check);
  const ro = { dryRun: !!f['dry-run'], check: !!f.check, now: f.now, allowPii: !!f['allow-pii'], upgrade: !!f.upgrade };
  try {
    if (kind === 'pit' && sub === 'check') {
      const r = await P.checkPit(web, { now: f.now, timeHonest: !f['no-time-honest'] });
      if (f.json) ctx.line(JSON.stringify(r, null, 2));
      else { for (const e of r.errors) ctx.line('error   ' + e.code + (e.file ? ' ' + e.file : '') + ' — ' + e.message); for (const w of r.warnings) ctx.line('warning ' + w.code + ' — ' + w.message); ctx.line(r.ok ? 'pit check: ok' : 'pit check: ' + r.errors.length + ' problem(s)'); }
      return r.ok ? EXIT.OK : EXIT.CHECK;
    }
    let res; let label = kind + ' ' + sub;
    if (kind === 'pit') {
      const contact = f.contact || cfg.owner.contact;
      if (!contact) throw usage('pit init needs --contact (the takedown address of YOUR pit; the kit presets none) — or set owner.contact in ohana.config.json');
      res = await P.initPit(web, { name: f.name || cfg.site.name, url: cfg.site.origin + cfg.site.base, contact, takedown: f.takedown, slug: f.slug, license: f.license, event: f.event, location: f.location, ...ro });
    } else if (sub === 'init') {
      const o = { ...ro, name: f.name, sample: !!f.sample };
      if (kind === 'theater' && f.halls) o.halls = String(f.halls).split(',').map((x) => x.trim()).filter(Boolean);
      res = await (kind === 'theater' ? P.initTheater : P.initRadio)(web, o);
    } else {
      const media = pos[1];
      if (!f.title) throw usage(kind + ' add needs --title');
      if (!media && f.consent === 'published_with_consent') throw usage('publishing needs a media file');
      res = await (kind === 'theater' ? P.addChannel : P.addTrack)(web, media ? resolve(ctx.cwd, media) : media, { ...spec(f), ...ro });
    }
    report(ctx, res, label, dry);
    if (dry) return f.check && res.pending ? EXIT.CHECK : EXIT.OK;
    return refresh(ctx, root, raw, { flags: {}, verb: label });
  } catch (e) {
    if (e instanceof CliError) throw e;
    const law = (P && e instanceof P.ConsentError) || (e && e.name === 'ConsentError') || (e instanceof P.PitError && e.code === 'refused');
    if (law) throw refuse(e.message);
    if (e instanceof P.PitError) throw new CliError(e.code === 'schema' ? EXIT.CHECK : EXIT.USAGE, e.message);
    throw e;
  }
}

const HELP = `ohana pit init [--name N] [--contact EMAIL|URL] [--takedown URL] [--slug S] [--license L] [--event E] [--location L]     install PIT (pit-manifest/0.2) under pit/
ohana pit check [--json]                                                                          schemas · consent history · no media without consent · drift · time-honest sections
ohana theater init [--sample] [--halls main,second] [--name N]  ·  ohana theater add <media> --title T [--consent STATE --confirmed-by WHO --confirmed-at DATE --line "…"] [--captions f.vtt --transcript words.json --poster p.png --speaker S …]
ohana radio   init [--sample] [--name N]                        ·  ohana radio   add <audio> --title T --artist A [--credit C --license L --lyrics f --chords f] [--consent STATE …]
  Nothing is public without consent: a new item is a private draft until its consent state is published_with_consent (confirmed by whoever is in it). Every command accepts --dry-run (unified diff) and --check (exit 1 if anything would change).
  Takedown first, questions second: the contact is YOURS (pit init needs it; the kit presets none).`;
