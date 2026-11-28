// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// sample-media — SYNTHETIC content for the templates and the tests (law L18: synthetic until blessed).
// Pure JavaScript: a WAV writer that makes sine-wave melodies (8 kHz, 8-bit, mono — about 8 KB per second, every file
// ≤ 60 KB), plus WebVTT captions and word-timing JSON. Nobody is recorded here; every sample says so, out loud.
// Deterministic: the same call always produces the same bytes (the templates are regenerated from this file).

const TAU = Math.PI * 2;

/** notes: [{ f: Hz, at: seconds, dur: seconds, amp?: 0..1 }] → a complete WAV file (Buffer) */
export function sineWav({ seconds, sampleRate = 8000, notes }) {
  const n = Math.round(seconds * sampleRate);
  const data = Buffer.alloc(n, 128);
  for (const note of notes) {
    const amp = note.amp ?? 0.6;
    const a = Math.round(note.at * sampleRate), len = Math.round(note.dur * sampleRate);
    const atk = Math.min(Math.round(0.02 * sampleRate), len >> 1), rel = Math.min(Math.round(0.05 * sampleRate), len >> 1);
    for (let i = 0; i < len && a + i < n; i++) {
      const env = i < atk ? i / atk : i > len - rel ? (len - i) / rel : 1;
      const v = data[a + i] - 128 + Math.round(127 * amp * env * Math.sin((TAU * note.f * i) / sampleRate));
      data[a + i] = 128 + Math.max(-127, Math.min(127, v));
    }
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + n, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate, 28); h.writeUInt16LE(1, 32); h.writeUInt16LE(8, 34); h.write('data', 36); h.writeUInt32LE(n, 40);
  return Buffer.concat([h, data]);
}
/** duration of a PCM WAV (seconds) read from its header, or null. `total` = the file's full size when `buf` holds only the start of it */
export function wavSeconds(buf, total = buf.length) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
  let off = 12, rate = 0, align = 0, bytes = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4), size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') { rate = buf.readUInt32LE(off + 12); align = buf.readUInt16LE(off + 20); }
    if (id === 'data') { bytes = Math.min(size, total - off - 8); break; }
    off += 8 + size + (size & 1);
  }
  return rate && align ? Math.round((bytes / align / rate) * 1000) / 1000 : null;
}

const fmt = (t) => { const ms = Math.round(t * 1000); const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000), r = ms % 1000; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(r).padStart(3, '0')}`; };
export function vttFrom(cues) {
  return 'WEBVTT\n\n' + cues.map((c, i) => `${i + 1}\n${fmt(c.start)} --> ${fmt(c.end)}\n${c.speaker ? `<v ${c.speaker}>` : ''}${c.text}\n`).join('\n');
}
/** spread the words of each cue evenly across it */
export function wordsFrom(cues) {
  const words = [];
  for (const c of cues) {
    const ws = c.text.split(/\s+/).filter(Boolean);
    const span = (c.end - c.start - 0.2) / ws.length;
    ws.forEach((w, i) => words.push({ w, s: Math.round((c.start + 0.1 + i * span) * 1000) / 1000, e: Math.round((c.start + 0.1 + (i + 1) * span - 0.02) * 1000) / 1000 }));
  }
  return JSON.stringify({ spec: 'ohana-words/0.1', words }, null, 1) + '\n';
}

const SPEAKER = 'Sample voice (a machine)';
const C5 = 523.25, D5 = 587.33, E5 = 659.25, G5 = 783.99, A4 = 440, C6 = 1046.5, F5 = 698.46, A5 = 880, B4 = 493.88;

/** The synthetic theater: two playable channels, and one example of every other public state. */
export const THEATER_SAMPLES = [
  {
    id: 'welcome-tone', title: 'Welcome tone · a synthetic sample', subtitle: 'Sine waves with captions and word timing', hall: 'main', kind: 'audio',
    lede: 'A six-second melody made of sine waves. Nobody was recorded. Tap a line of the transcript to jump there; the lit word follows the sound.',
    recordedAt: '2026-11-28', dateLabel: '28 November 2026', speakers: [SPEAKER], speakersNote: 'a synthetic voice that exists only as text',
    state: 'published_with_consent', confirmation: { confirmedBy: 'The synthetic sample (nobody was recorded)', confirmedAt: '2026-11-28', line: 'Synthetic sample made of sine waves. No person is heard, so no one’s yes is needed; your own recordings need everyone’s yes.' },
    wav: { seconds: 6, notes: [{ f: C5, at: 0, dur: 1.4 }, { f: E5, at: 1.5, dur: 1.4 }, { f: G5, at: 3, dur: 1.4 }, { f: C6, at: 4.5, dur: 1.4 }] },
    cues: [
      { start: 0, end: 2, speaker: SPEAKER, text: 'This is a synthetic sample.' },
      { start: 2, end: 4, speaker: SPEAKER, text: 'Nobody was recorded: these are sine waves.' },
      { start: 4, end: 6, speaker: SPEAKER, text: 'Add your own recording with everyone’s yes.' }
    ],
    words: true
  },
  {
    id: 'second-tone', title: 'Second tone · captions without word timing', subtitle: 'A second synthetic channel', hall: 'main', kind: 'audio',
    lede: 'Five seconds of arpeggio. This channel has captions but no word timing, so whole lines light up.',
    recordedAt: '2026-11-28', dateLabel: '28 November 2026', speakers: [SPEAKER], speakersNote: 'a synthetic voice that exists only as text',
    state: 'published_with_consent', confirmation: { confirmedBy: 'The synthetic sample (nobody was recorded)', confirmedAt: '2026-11-28', line: 'Synthetic sample made of sine waves. No person is heard.' },
    wav: { seconds: 5, notes: [{ f: A4, at: 0, dur: 1.1 }, { f: C5, at: 1.25, dur: 1.1 }, { f: E5, at: 2.5, dur: 1.1 }, { f: A5, at: 3.75, dur: 1.1 }] },
    cues: [
      { start: 0, end: 1.8, speaker: SPEAKER, text: 'A second synthetic channel.' },
      { start: 1.8, end: 3.4, speaker: SPEAKER, text: 'It has captions but no word timing.' },
      { start: 3.4, end: 5, speaker: SPEAKER, text: 'Tap any line to jump there.' }
    ],
    words: false
  },
  {
    id: 'notes-demo', title: 'A gathering whose recording stays private', subtitle: 'Notes only', hall: 'main', kind: 'audio', state: 'notes_only',
    lede: 'Public-safe notes exist for this gathering: a few themes, no names. There is no recording on this site, and the page does not hold a link to one.',
    recordedAt: '2026-11-20', dateLabel: '20 November 2026'
  },
  {
    id: 'pending-demo', title: 'A recording whose yes is on record', subtitle: 'Consent confirmed · not hosted yet', hall: 'main', kind: 'audio', state: 'consent_confirmed_media_not_attached',
    lede: 'Everyone in this recording has said yes. The file is not hosted here yet, so the page can only tell you that — it cannot play it.',
    recordedAt: '2026-11-21', dateLabel: '21 November 2026',
    confirmation: { confirmedBy: 'Everyone in the room, on the recording', confirmedAt: '2026-11-21', line: 'Everyone in the room said yes out loud at the start of the recording.' }
  },
  {
    id: 'takedown-demo', title: 'A recording that was taken down', hall: 'main', kind: 'audio', state: 'revoked', revokeAfterPublish: true,
    recordedAt: '2026-11-22', dateLabel: '22 November 2026', speakers: [SPEAKER],
    confirmation: { confirmedBy: 'The synthetic sample (nobody was recorded)', confirmedAt: '2026-11-22', line: 'Synthetic sample used to show a takedown.' },
    wav: { seconds: 2, notes: [{ f: B4, at: 0, dur: 1.6 }] },
    cues: [{ start: 0, end: 2, speaker: SPEAKER, text: 'This sample was published and then taken down.' }], words: false
  }
];

/** The synthetic radio: two playable tracks (one with lyrics and chords) and one held track. */
export const RADIO_SAMPLES = [
  {
    id: 'sunrise-tone', title: 'Sunrise tone', artist: 'Sample Artist (synthetic)', credit: 'Generated by a script; nobody performed this.', license: 'CC-BY-SA-4.0', kind: 'track',
    lede: 'Seven seconds of sine waves with sample words and chords, to show how a track looks in the radio.',
    recordedAt: '2026-11-28', state: 'published_with_consent',
    confirmation: { confirmedBy: 'The synthetic sample (nobody performed this)', confirmedAt: '2026-11-28', line: 'Synthetic sample made of sine waves.' },
    wav: { seconds: 7, notes: [{ f: C5, at: 0, dur: 1.5 }, { f: G5, at: 1.75, dur: 1.5 }, { f: A5, at: 3.5, dur: 1.5 }, { f: F5, at: 5.25, dur: 1.5 }] },
    lyrics: 'Sample words, not a song.\nSine waves rise, sine waves fall,\nnobody sings at all.\n',
    chords: 'C      G      Am     F\nla     la     la     la\n'
  },
  {
    id: 'evening-tone', title: 'Evening tone', artist: 'Sample Artist (synthetic)', credit: 'Generated by a script; nobody performed this.', license: 'CC-BY-SA-4.0', kind: 'track',
    lede: 'Six seconds, no lyrics: tracks without words look just as good.',
    recordedAt: '2026-11-28', state: 'published_with_consent',
    confirmation: { confirmedBy: 'The synthetic sample (nobody performed this)', confirmedAt: '2026-11-28', line: 'Synthetic sample made of sine waves.' },
    wav: { seconds: 6, notes: [{ f: E5, at: 0, dur: 1.3 }, { f: D5, at: 1.5, dur: 1.3 }, { f: C5, at: 3, dur: 1.3 }, { f: A4, at: 4.5, dur: 1.3 }] }
  },
  {
    id: 'held-demo', title: 'A song waiting for its yes', artist: 'Sample Artist (synthetic)', kind: 'track', state: 'consent_confirmed_media_not_attached',
    lede: 'Listed so you can see the honest state: the yes is on record, the file is not hosted, so there is nothing to play.',
    recordedAt: '2026-11-27',
    confirmation: { confirmedBy: 'Sample Artist (synthetic)', confirmedAt: '2026-11-27', line: 'The synthetic artist said yes; the file is not attached.' }
  }
];

/** everything a sample needs as bytes/strings: { wav, vtt, words, lyrics, chords } */
export function sampleFiles(spec) {
  const out = {};
  if (spec.wav) out.wav = sineWav(spec.wav);
  if (spec.cues) { out.vtt = vttFrom(spec.cues); if (spec.words) out.words = wordsFrom(spec.cues); }
  if (spec.lyrics) out.lyrics = spec.lyrics;
  if (spec.chords) out.chords = spec.chords;
  return out;
}
