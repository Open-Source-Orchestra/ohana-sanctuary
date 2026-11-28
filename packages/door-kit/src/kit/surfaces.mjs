// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// What a door says to AGENT visitors, and the notices that travel with the kit: llms.txt (≤ 4 KB), .well-known/ohana.json,
// NOTICE-ohana-sanctuary, the .gitignore block. No private field ever appears here: no keys, no storage paths, no budgets, no wallet
// addresses (a payable address comes only from the owner's signed manifest — fork-wallet law 2).
// PURE: no node:, no fs, no process.
import { SPEC, CREDIT_LINE, FRAMES_CREDIT_LINE, MACHINE_LINE, KIT_VERSION } from './constants.mjs';
import { hostOf } from './config.mjs';
import { normalizeRel } from './path.mjs';
import { jsonText } from './agents.mjs';

export const LLMS_MAX_BYTES = 4096;

/** URL of a web-served file of this door. */
export function urlOf(config, rel) {
  return config.site.origin + config.site.base + String(rel).replace(/^\/+/, '');
}

/** The lines of the managed block of llms.txt. facts: { x402Url?, askUrl?, walletManifest?: bool, theater?, radio?, pit?, reserve? } */
export function llmsLines(config, facts = {}) {
  const L = [];
  const desc = config.site.description || 'A front door kept by ' + config.owner.name + '.';
  L.push('# ' + config.site.name);
  L.push('> ' + desc + ' Humans and agents are both welcome.');
  L.push('');
  L.push('## What an agent may do here');
  L.push('- Read the public pages. Please be gentle with the server.');
  L.push('- Read the machine-readable description of this door: ' + urlOf(config, '.well-known/ohana.json'));
  if (facts.x402Url) L.push('- Give by x402 (agents pay with their own keys, wallet to wallet): ' + facts.x402Url);
  if (facts.askUrl) L.push('- Ask a question (a paid request may return HTTP 402 with the accepted networks): ' + facts.askUrl);
  if (facts.pit && facts.pit.manifest) L.push('- The public information trail (what, where, when; consent first): ' + facts.pit.manifest);
  if (facts.theater && facts.theater.url) L.push('- Theater (only items published with everyone\'s consent): ' + facts.theater.url);
  if (facts.radio && facts.radio.url) L.push('- Radio (only tracks published with the artists\' consent): ' + facts.radio.url);
  if (config.agents.length) {
    L.push('');
    L.push('## Who answers here');
    for (const a of config.agents.slice(0, 12)) L.push('- ' + a.name + ' ' + a.emoji + ' — an AI agent. A machine, and it says so.');
  }
  L.push('');
  L.push('## Honest notes');
  L.push('- ' + MACHINE_LINE);
  L.push('- This file lists only what exists today; anything else is not promised.');
  L.push('- A recording, voice, photo or name is shown only with the consent of everyone in it. To take something down, write to ' + (config.owner.contact ? config.owner.contact : 'the owner of this door') + ' first; questions come second.');
  L.push('');
  L.push(CREDIT_LINE);
  return L;
}

export function buildLlmsBlock(config, facts) {
  const lines = llmsLines(config, facts);
  let bytes = lines.join('\n').length;
  // keep the managed block within the budget: shed the agent list first (the full list is in ohana.json)
  if (bytes > LLMS_MAX_BYTES - 200) {
    const i = lines.indexOf('## Who answers here');
    if (i >= 0) { let j = i + 1; while (j < lines.length && lines[j].startsWith('- ')) j++; lines.splice(i + 1, j - i - 1, '- See .well-known/ohana.json for the agents of this door.'); }
    bytes = lines.join('\n').length;
  }
  return lines;
}

/** `.well-known/ohana.json`. facts: { rails?: {x402[], direct[], hand[]}, askUrl?, pit?, theater?, radio?, reserve?, walletManifest?: bool } */
export function buildOhanaJson(config, facts = {}, mode = 'cdn') {
  const datasetRel = normalizeRel(config.frame.dataset);
  const o = {
    spec: SPEC,
    door: {
      name: config.site.name,
      origin: config.site.origin,
      emoji: config.site.emoji,
      languages: config.site.languages,
      owner: { name: config.owner.name, ens: config.owner.ens || null, wallet_manifest: facts.walletManifest ? urlOf(config, config.owner.wallet_manifest) : null },
    },
    agents: config.agents.map((a) => ({ slug: a.slug, name: a.name, emoji: a.emoji, machine: true, faces: [a.face], ask: facts.askUrl && a.default ? { url: facts.askUrl, price_usd: config.gift.ask_price_usd } : null })),
    rails: facts.rails || { x402: [], direct: [], hand: [] },
    frame: { spec: 'osoframes/0.1', dataset: urlOf(config, datasetRel), host: mode === 'cdn' || mode === 'vendored' ? mode : 'custom' },
    pit: facts.pit ? { manifest: facts.pit.manifest } : null,
    theater: facts.theater ? { url: facts.theater.url, channels: facts.theater.channelsUrl } : null,
    radio: facts.radio ? { url: facts.radio.url, manifest: facts.radio.manifestUrl } : null,
    reserve: facts.reserve || null,
    credit: CREDIT_LINE,
    kit: { name: 'ohana-door-kit', version: KIT_VERSION },
  };
  return jsonText(o);
}

/** NOTICE-ohana-sanctuary: the credit that travels with the kit. */
export function buildNotice(config, mode, vendoredVersion) {
  const host = hostOf(config.site.origin);
  const frameLine = mode === 'vendored'
    ? 'A copy of the frame (' + (vendoredVersion ? 'v' + vendoredVersion + ', ' : '') + 'unmodified) lives in vendor/frames/ together with its own NOTICE, LICENSE and LICENSES/.'
    : 'The frame is loaded from ' + (mode === 'cdn' ? 'https://frames.opensourceorchestra.org' : String(mode)) + ' (Open Source Orchestra Frames, AGPL-3.0-or-later with the section 7(b) credit).';
  return `NOTICE — ${host} was set up with the ʻOhana Sanctuary Door Kit

${CREDIT_LINE}

What travels with this door
- The frame: Open Source Orchestra Frames — code AGPL-3.0-or-later with the section 7(b) credit; datasets and words CC BY-SA 4.0.
  ${frameLine}
  ${FRAMES_CREDIT_LINE}
- The hub (hub/, if your door has one): GPL-3.0-or-later code generalised from pit-chat-protocol — its NOTICE and LICENSE travel with it.
- Template words the kit wrote for you (the boilerplate in agents/*/SOUL.md, BOOT.md, llms.txt, frames/doors/*.json): CC BY-SA 4.0.
  Your own facts, names and words inside those files are yours; the kit's GPL does not reach what it writes for you.
- If you host a modified copy of the frame or the radio for other people, the AGPL asks you to offer them its source.
- Your own pages, words, songs and photos keep the licence you give them.

Machines say they are machines: AI agents helped write the kit, and the agents on this door say so.
Add your own name next to the credit, never instead of it. This file is written by \`ohana\`; put your own notices in a separate NOTICE file.
`;
}

/**
 * .gitignore lines: private sanctuary state never leaves the machine. Anchored at the project root and WITHOUT a trailing slash (finding DOOR-1):
 * `sanctuary/` ignores only a directory, so a checkout that ships `sanctuary -> assets` (git keeps symlinks) would leave the link — and, if keys were
 * ever written through it, `assets/keys/` — free to be committed; `/sanctuary` ignores the path whatever it is.
 */
export function gitignoreLines(config) {
  const s = normalizeRel(config.sanctuary.dir) || 'sanctuary';
  const bell = (normalizeRel(config.chat.bell) || 'bell/bell.config.json').split('/').slice(0, -1).join('/') || 'bell';
  return [
    '# private state of the sanctuary and the bell: keys, copies, receipts, cursors — never committed',
    '# (anchored at the project root, no trailing slash: git then ignores the path even when it is a symbolic link)',
    '/' + s,
    '/' + bell + '/.hub-key',
    '/' + bell + '/.cursors',
    '/' + bell + '/STOP',
    '*.passphrase',
    '*.pkcs8',
    '.env',
    '.env.*',
  ];
}
