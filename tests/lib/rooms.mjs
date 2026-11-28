// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The "rooms" of a generated door, made with the real `ohana` bin: the owner signs ONE statement offline with the gift-rail's fake wallet → the gift rail (`gift config`) →
// PIT, a theater and a radio, each with one item published WITH CONSENT and one that is not. Synthetic media only (sine waves; nobody is recorded).
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { PKG } from './env.mjs';
import { ohana, node } from './proc.mjs';
import { DOOR_HOST } from './door.mjs';

export const SIGNED_AT = '2026-11-28T08:00:00Z';
export const TAKEDOWN = 'takedown@' + DOOR_HOST;

/** The five lines `ohana gift sign` asks the owner to sign (parsed from what the CLI prints: the human flow, not a shortcut). */
export async function statementOf(root) {
  const r = await ohana(['gift', 'sign', '--signed-at', SIGNED_AT, '-C', root]);
  assert.equal(r.code, 0, r.err + r.out);
  const lines = r.out.split('\n');
  const first = lines.findIndex((l) => l === 'Fork Wallet Protocol v0.1');
  assert.ok(first >= 0, 'the statement is printed: ' + r.out.slice(0, 300));
  return lines.slice(first, first + 5).join('\n');
}

/**
 * gift sign (offline, the fake wallet signs) → gift config → gift verify → pit init → theater + radio (one published item each, one not) → pit check.
 * → { statement, theater: { id, title, media }, radio: { id, title, media }, privateTitle, refused }
 */
export async function makeRooms(root, owner, scratch) {
  mkdirSync(scratch, { recursive: true });
  // 1 · the owner's offline signature (the kit never sees a key; the fake wallet's keys are public by construction)
  const statement = await statementOf(root);
  writeFileSync(join(scratch, 'signature.txt'), owner.personalSign(statement) + '\n');
  const signed = await ohana(['gift', 'sign', '--signed-at', SIGNED_AT, '--signature-file', join(scratch, 'signature.txt'), '-C', root]);
  assert.equal(signed.code, 0, 'gift sign: ' + signed.err + signed.out);
  const cfg = await ohana(['gift', 'config', '-C', root]);
  assert.equal(cfg.code, 0, 'gift config: ' + cfg.err + cfg.out);
  const ver = await ohana(['gift', 'verify', '-C', root]);
  assert.equal(ver.code, 0, 'gift verify: ' + ver.out + ver.err);

  // 2 · PIT, theater, radio; synthetic media from the pit-kit's own maker
  const media = join(scratch, 'media');
  const mk = await node(join(PKG('pit-kit'), 'tools', 'make-sample-media.mjs'), [media]);
  assert.equal(mk.code, 0, mk.err);
  for (const args of [['pit', 'init', '--contact', TAKEDOWN], ['theater', 'init'], ['radio', 'init']]) {
    const r = await ohana([...args, '-C', root]);
    assert.equal(r.code, 0, args.join(' ') + ': ' + r.err + r.out);
  }
  const yes = ['--confirmed-by', 'Everyone in the room', '--confirmed-at', '2026-11-27', '--line', 'We all said yes'];
  const t1 = await ohana(['theater', 'add', join(media, 'theater', 'welcome-tone.wav'), '--title', 'Welcome tone (synthetic)', '--consent', 'published_with_consent', ...yes, '--captions', join(media, 'theater', 'welcome-tone.vtt'), '-C', root]);
  assert.equal(t1.code, 0, 'theater add: ' + t1.err + t1.out);
  const t2 = await ohana(['theater', 'add', join(media, 'theater', 'second-tone.wav'), '--title', 'Private rehearsal (synthetic)', '--consent', 'private', '-C', root]);
  assert.equal(t2.code, 0, 'theater add (private): ' + t2.err + t2.out);
  const r1 = await ohana(['radio', 'add', join(media, 'radio', 'sunrise-tone.wav'), '--title', 'Sunrise tone (synthetic)', '--artist', 'Example Owner', '--license', 'CC-BY-SA-4.0', '--consent', 'published_with_consent', ...yes, '-C', root]);
  assert.equal(r1.code, 0, 'radio add: ' + r1.err + r1.out);
  // a recording that is NOT cleared cannot be handed to the radio at all: the kit refuses (exit 3, law L8) and writes nothing
  const refused = await ohana(['radio', 'add', join(media, 'radio', 'evening-tone.wav'), '--title', 'Not cleared tone', '--artist', 'Example Owner', '--consent', 'notes_only', '-C', root]);
  const pc = await ohana(['pit', 'check', '-C', root]);
  assert.equal(pc.code, 0, 'pit check: ' + pc.out + pc.err);

  const web = join(root, 'public');
  const channels = JSON.parse(readFileSync(join(web, 'theater', 'data', 'channels.json'), 'utf8')).channels;
  const tracks = JSON.parse(readFileSync(join(web, 'radio', 'radio.json'), 'utf8')).tracks;
  const ch = channels.find((c) => /Welcome tone/.test(c.title));
  const tr = tracks.find((t) => /Sunrise tone/.test(t.title));
  assert.ok(ch && tr, 'the published items are in the public data');
  return {
    statement, refused, pitCheck: pc.out.trim(),
    theater: { id: ch.id, title: ch.title, media: ch.media && ch.media.audio && ch.media.audio.url },
    radio: { id: tr.id, title: tr.title, media: tr.src },
    privateTitle: 'Private rehearsal (synthetic)', notClearedTitle: 'Not cleared tone',
    neverNames: ['second-tone', 'evening-tone', 'takedown-demo', 'Private rehearsal', 'Not cleared'],
    webFiles: () => existsSync(web),
  };
}
