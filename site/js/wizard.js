// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// The instant-door wizard. A form on the left, the generated files on the right — produced by the REAL pure generators of the Door Kit
// (site/vendor/door-kit/*.mjs, a byte-for-byte copy of packages/door-kit/src/kit/ made by tools/build-site.mjs). No re-implementation:
// if this page and `ohana init` ever disagree, the page has a stale copy and `node tools/build-site.mjs --check` says so.
//   · wallet fields accept PUBLIC addresses only; anything that looks like a private key or a seed phrase is cleared on the spot
//   · the owner's signature is checked here (fork-wallet/0.1); without it NO payable file is written (law L21 — forks pay themselves)
//   · the ZIP holds exactly the files shown, byte for byte — except those marked "demo", which are only shown; nothing is uploaded, stored, or sent anywhere
//   · hardening wave (PAʻA, 28 Nov 2026): a SYNTHETIC owner pays nobody — its payable files are shown, labelled, and never zipped (SITE-1); `?today=` is a localhost-only,
//     calendar-date-only hook (SITE-5); no raw input stays in a page global (SITE-6); the language globe is off by default and absent from a vendored kit (SITE-7);
//     key- and seed-looking text is cleared from EVERY text field, not only the wallet ones (SITE-8)
import { $, $$, h, debounce, copyText, download, announce, shortHex } from './util.js';
import * as kit from '../vendor/door-kit/index.mjs';
import * as W from '../vendor/gift-rail/wallets.mjs';
import * as M from '../vendor/gift-rail/manifest.mjs';
import * as R from '../vendor/gift-rail/registry.mjs';
import { makeZip, checkZipName } from './zip.mjs';
import { SYNTHETIC_SEEDS, isSyntheticAddress, syntheticAddresses, safeToday, looksSecret, SECRET_LOOKALIKE_MESSAGE, publicState } from './guards.mjs';

const enc = new TextEncoder();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;           // "1 payment entry", "3 payment entries"
const GLOBE_CDN_NOTE = 'Visitors choose a language; the page follows. It loads a script from another site (lang.opensourceorchestra.org) on every page view — off unless you choose it.';
const GLOBE_VENDORED_NOTE = 'Not in a copy-in-my-site kit: it would load a script from another site (lang.opensourceorchestra.org) every time a page is viewed.';
const PIECES = [
  ['globe', '🌐', 'Language globe', 'Visitors choose a language; the page follows.', false],
  ['ceremony', '🌺', 'A short walk', 'A words-only tour of the frame, one button at a time.'],
  ['totem', '🗿', 'Agent faces', 'One face per agent. Needs your https chat hub.'],
  ['chat', '💬', 'Chat bell', 'A live line to your first agent. Needs your https chat hub.'],
  ['theater', '📺', 'Theater', 'Appears once the theater template is in your site.'],
  ['radio', '📻', 'Radio', 'Consented tracks only; appears once the radio template is in your site.'],
  ['gift', '🌊', 'Gift link', 'A plain link to your own gift page — never anyone else’s.'],
  ['signature', '✍️', 'Your signature', 'Your own signature file, if you have one.'],
  ['thanks', '🙏', 'Thank-you line', 'Three seconds, for the rails you set up.'],
];
const LANGS = [['en', 'English'], ['th', 'ไทย'], ['zh-Hans', '简体中文'], ['ja', '日本語'], ['es', 'Español'], ['fr', 'Français'], ['de', 'Deutsch'], ['pt', 'Português'], ['ar', 'العربية'], ['hi', 'हिन्दी'], ['haw', 'ʻŌlelo Hawaiʻi']];
const OTHER_WALLETS = [['hedera', 'Hedera account', '0.0.12345'], ['solana', 'Solana address', 'base58 public key'], ['sui', 'Sui address', '0x… (64 hex)'], ['stellar', 'Stellar address', 'G…'], ['xrpl', 'XRP Ledger address', 'r…'], ['near', 'NEAR account', 'name.near'], ['bitcoin', 'Bitcoin address', 'bc1…'], ['tempo', 'Tempo address (EVM style)', '0x…']];
const FILE_NOTE = {
  'START-HERE.txt': 'what to do with these files',
  'ohana.config.json': 'the one config — public, no secrets',
  'NOTICE-ohana-sanctuary': 'the credit line travels with the door',
  'llms.txt': 'what an AI agent may read here',
  '.well-known/ohana.json': 'the machine-readable door manifest',
  '.gitignore': 'keeps private sanctuary files out of git',
  'x402-bless.json': 'the machine payment manifest (needs your signature)',
  'artist.json': 'your signed wallet manifest (fork-wallet/0.1)',
  'gift/chains.json': 'the slice of the gift registry you chose',
};

const KIND_NAME = { globe: '🌐 language globe', tour: '🌺 a short walk', door: null, chat: '💬 chat bell', totem: '🗿 agent faces', theater: '📺 theater', radio: '📻 radio', thanks: '🙏 thank-you line', signature: '✍️ your signature' };
const labelOf = (it) => (KIND_NAME[it.kind] !== undefined && KIND_NAME[it.kind] !== null ? KIND_NAME[it.kind] : `${it.emoji || '•'} ${it.label || it.kind}`);
const isWaiting = (n) => /^piece "/.test(n);

const todayIso = () => safeToday(location.search, location.hostname); // SITE-5: a real date, on localhost only
const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const bytesOf = (t) => enc.encode(t);

function startHere(S, level, host, notes, tag, { synthetic = false, globe = false } = {}) {
  return [
    `START HERE — ${S.name}`,
    '',
    `These files were written by the ʻOhana Sanctuary Door Kit (alpha preview), in your browser. Nothing was uploaded.`,
    '',
    '1. Copy every file into your site, keeping the folder names. (ohana.config.json lives at the project root.)',
    '2. Paste this one tag before </body> in each page that should wear the frame (the kit does it for you with `ohana door add`):',
    '',
    `   ${tag}`,
    '',
    '3. Check the whole thing: `ohana doctor` (it re-checks the config, the dataset, the credit line and that nothing secret slipped in).',
    '',
    level >= 2
      ? '4. Your wallet: only an address you SIGNED can ever be paid. If x402-bless.json and artist.json are missing, sign the five-line statement from the wizard on your own device and run the wizard again — or use `ohana gift sign`.'
      : '4. This is the 60-second set: a frame, its dataset and a config. Choose "Full" in the wizard for agent surfaces, a starter agent and your gift rails.',
    ...(level >= 2 ? ['', '5. Your Sanctuary keys: make them on your own machine with `ohana sanctuary keys` — this page never makes or asks for a key. A recovery key (kept on paper or in a password manager) belongs to every capsule; a passkey could only ever be an EXTRA way in, because a passkey can be lost with its device. If you lose every key, the memory is gone: no one can recover it for you.'] : []),
    '',
    ...(synthetic ? ['⚠ You tried the SYNTHETIC DEMO OWNER. Its wallet key can be rebuilt by anyone from a public string, so this kit holds NO wallet of it, no artist.json and no x402-bless.json: nothing in these files pays anybody. To take gifts, put YOUR OWN public address in the wizard and sign the five lines with it.', ''] : []),
    ...(globe ? ['⚠ The 🌐 language globe loads a script from lang.opensourceorchestra.org (another site) every time one of your pages is viewed, and it has no integrity check yet. Remove "globe" from frame.pieces in ohana.config.json if you do not want that.', ''] : []),
    ...(notes.length ? ['What the kit left out for now, and why:', ...notes.map((n) => `  - ${n}`), ''] : []),
    'Never put a private key, a seed phrase or a passphrase in any of these files — the kit refuses them, and so should you.',
    '',
    'Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)',
    'Files: words and datasets CC BY-SA 4.0 · the kit that wrote them GPL-3.0-or-later. Machines wrote parts of this, and we say so.',
    '',
  ].join('\n');
}

const SYNTHETIC_NOTE = 'This is the made-up demo wallet of this page — nobody owns it, its key can be rebuilt by anyone. It is not written into your kit.';
const HEX_ADDRESS_NOTE = 'Shape fits. But 64 hex characters look exactly like a raw private key, so be sure this is the public ADDRESS you share (a Sui key starts with suiprivkey1… — never paste one).';
// every free-text field that ends up in a public file → [state key, input selector, message selector]
const TEXT_FIELDS = [['name', '#w-name', '#w-name-m'], ['owner', '#w-owner', '#w-owner-m'], ['origin', '#w-origin', '#w-origin-m'], ['emoji', '#w-emoji', '#w-emoji-m'], ['dir', '#w-dir', '#w-dir-m'],
  ['agentName', '#w-agent-name', '#w-agent-m'], ['agentEmoji', '#w-agent-emoji', '#w-agent-m'], ['hub', '#w-hub', '#w-hub-m']];

const SIG_REASONS = {
  malformed: 'That does not look like a signature. Paste the 0x… text your wallet gives after “sign message”.',
  bad_signature: 'That does not look like a signature. Paste the 0x… text your wallet gives after “sign message”.',
  signer_mismatch: 'This signature was made by a different address than the one above.',
  statement_mismatch: 'The signature is for a different statement. Sign exactly the five lines shown, nothing added or changed.',
  origin_mismatch: 'The statement was for a different web address. Sign the current five lines.',
  future_timestamp: 'The statement’s time is in the future — check your device clock.',
  bad_evm_address: 'The wallet address does not pass its checksum.',
};

export async function initWizard() {
  const root = $('#wizard-root');
  const form = $('#wiz-form');
  const registry = await (await fetch('data/chains.json')).json();
  const knownChains = registry.chains.map((c) => c.caip2);
  const mainnets = registry.chains.filter((c) => !c.testnet).sort((a, b) => R.statusRank(b.status) - R.statusRank(a.status) || a.name.localeCompare(b.name));

  // ── build the dynamic parts of the form ──
  const langBox = $('#w-langs');
  for (const [code, name] of LANGS) langBox.append(h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'lang', value: code, checked: code === 'en' }), h('span', {}, h('span', { class: 'ct', text: name }), h('span', { class: 'cs', text: code }))));
  const pieceBox = $('#w-pieces');
  const pieceDesc = {};
  for (const [id, emoji, name, desc, on] of PIECES) {
    const cs = h('span', { class: 'cs', text: id === 'globe' ? GLOBE_CDN_NOTE : desc });
    pieceDesc[id] = cs;
    pieceBox.append(h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'piece', value: id, checked: on !== false }), h('span', {}, h('span', { class: 'ct', text: `${emoji} ${name}` }), cs)));
  }
  const globeBox = pieceBox.querySelector('input[value="globe"]');
  const chainBox = $('#w-chains');
  for (const c of mainnets) {
    chainBox.append(h('label', { class: 'check', 'data-q': `${c.name} ${c.family} ${c.status} ${c.caip2}`.toLowerCase() },
      h('input', { type: 'checkbox', name: 'chain', value: c.caip2, checked: kit.DEFAULT_CHAINS.includes(c.caip2) }),
      h('span', {}, h('span', { class: 'ct', text: c.name }), h('span', { class: 'cs' }, `${c.family} · `, h('span', { class: 'status-badge', 'data-s': c.status, text: c.status })))));
  }
  const moreBox = $('#w-more-wallets');
  for (const [fam, label, ph] of OTHER_WALLETS) moreBox.append(h('div', { class: 'field', style: 'margin:0' }, h('label', { class: 'lbl', for: `w-wal-${fam}`, style: 'font-weight:600', text: label }),
    h('input', { class: 'input', id: `w-wal-${fam}`, 'data-family': fam, type: 'text', spellcheck: 'false', autocapitalize: 'off', placeholder: ph, 'aria-describedby': `w-wal-${fam}-m` }), h('span', { class: 'msg neutral', id: `w-wal-${fam}-m`, 'aria-live': 'polite' })));
  $('#w-pieces-help').textContent = 'A piece appears only when what it needs exists — the list under the tag says which, and why.';

  $('#w-chain-filter').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    for (const l of $$('label.check', chainBox)) l.hidden = q !== '' && !l.dataset.q.includes(q);
  });
  for (const b of $$('.chip[data-emoji]')) b.addEventListener('click', () => { $('#w-emoji').value = b.dataset.emoji; update.flush(); });

  // ── state ──
  const sig = { signedAt: null, key: '', demo: false, demoSigner: null, text: '' };
  const last = { good: null, shown: null };
  let zipFiles = null;
  const val = (sel) => $(sel).value;
  const radio = (name) => (form.querySelector(`input[name="${name}"]:checked`) || {}).value;

  function readState() {
    const level = Number(radio('level')) >= 2 ? 2 : 0;
    const wallets = {};
    const checks = {};
    const evmRaw = val('#w-evm').trim();
    checks.evm = kit.checkWallet('evm', evmRaw);
    if (checks.evm.ok && !checks.evm.empty) wallets.evm = evmRaw;
    for (const el of $$('input[data-family]', moreBox)) {
      const v = el.value.trim();
      const c = kit.checkWallet(el.dataset.family, v);
      checks[el.dataset.family] = c;
      if (c.ok && !c.empty) wallets[el.dataset.family] = v;
    }
    return {
      level, name: val('#w-name').trim(), owner: val('#w-owner').trim(), origin: val('#w-origin').trim().replace(/\/+$/, ''), emoji: val('#w-emoji').trim(), accent: val('#w-accent-hex').trim().toLowerCase(),
      languages: $$('input[name="lang"]:checked').map((i) => i.value), pieces: $$('input[name="piece"]:checked').map((i) => i.value), chains: knownChains.filter((c) => $$('input[name="chain"]:checked').some((i) => i.value === c)),
      dir: val('#w-dir').trim() || '.', agentName: val('#w-agent-name').trim(), agentEmoji: val('#w-agent-emoji').trim(), hubMode: radio('hubmode') || 'none', hub: val('#w-hub').trim(), frames: radio('frames') === 'vendored' ? 'vendored' : 'cdn',
      wallets, checks,
    };
  }

  function configFrom(S) {
    const full = S.level >= 2;
    const slug = kit.slugify(S.agentName, 'aria');
    const cfg = {
      spec: kit.SPEC,
      site: { name: S.name, origin: S.origin, emoji: S.emoji || '🌺', accent: S.accent, languages: S.languages.length ? S.languages : ['en'], dir: full ? S.dir : '.' },
      owner: { name: S.owner, wallets: S.wallets },
      frame: { enabled: true, host: S.frames, pieces: S.pieces },
      agents: full ? [{ slug, name: S.agentName || 'Aria', emoji: S.agentEmoji || '🌺', face: slug, color: S.accent, default: true }] : [],
      chat: S.hubMode === 'worker' ? { mode: 'worker', hub: S.hub || null } : { mode: 'local', hub: 'http://127.0.0.1:18400' },
      gift: { chains: S.chains.length ? S.chains : [...kit.DEFAULT_CHAINS] },
      sanctuary: { enabled: full },
    };
    if (!full) { cfg.pit = { enabled: false }; cfg.theater = { enabled: false }; cfg.radio = { enabled: false }; }
    return kit.makeConfig(cfg);
  }

  // ── generation ──
  function statementFor(S, cfg) {
    if (!S.wallets.evm || !cfg.owner.name) return null;
    try { return W.canonicalStatement({ artist: cfg.owner.name, origin: S.origin, evm: S.wallets.evm, signedAt: sig.signedAt || nowIso() }); } catch { return null; }
  }

  async function ensureDemoSigner() {
    if (!sig.demoSigner) { const m = await import('../vendor/gift-rail/demo-wallet.mjs'); sig.demoSigner = m.createSyntheticSigner(SYNTHETIC_SEEDS.wizardOwner); }
    return sig.demoSigner;
  }

  async function generate(S) {
    // SITE-1 — a synthetic owner pays nobody. The page may SHOW what a signed wallet would produce (so you can see the idea), but the kit itself — and so the
    // zip — holds no wallet of it and no payable file: its key can be rebuilt by anyone, and a door that pays it would pay whoever got there first (L21).
    const synthetic = isSyntheticAddress(S.wallets.evm);
    const kitWallets = { ...S.wallets };
    if (synthetic) delete kitWallets.evm;
    const giftCfg = configFrom(S); // with the wallet: the statement the owner signs
    const cfgIn = synthetic ? configFrom({ ...S, wallets: kitWallets }) : giftCfg; // what the kit is built from
    const full = S.level >= 2;
    const level = full ? 2 : 0;
    const out = { S, level, ok: false, files: new Map(), preview: new Map(), demoOnly: new Map(), synthetic, tag: '', notes: [], warnings: [], errors: [], gift: null, statement: null };

    // the gift lane (Full only): the owner's signature first — no signature, no payable file (L21)
    let facts = {};
    const extra = new Map();
    const demoOnly = new Map();
    if (full) {
      let slice = null;
      try { slice = R.sliceRegistry(registry, cfgIn.gift.chains.filter((c) => knownChains.includes(c))); } catch { slice = null; }
      if (slice) extra.set('gift/chains.json', JSON.stringify(slice, null, 2) + '\n');
      const statement = statementFor(S, giftCfg);
      out.statement = statement;
      const sigText = (sig.demo ? sig.text : $('#w-signature').value).trim();
      if (statement && sigText && slice) {
        const manifest = { protocol: W.PROTOCOL, artist: giftCfg.owner.name, slug: kit.slugify(giftCfg.owner.name, 'owner'), origin: S.origin, wallets: { ...S.wallets }, statement, signature: sigText, scheme: 'eip191' };
        const v = W.verifyOwnerManifest(manifest, { origin: S.origin });
        out.gift = { verified: v.ok, reasons: v.reasons, evm: v.evm, synthetic };
        if (v.ok) {
          const recipients = W.resolveRecipients(v);
          const probe = kit.validateConfig(cfgIn, { chains: knownChains });
          const urlOf = (rel) => (probe.config ? kit.urlOf(probe.config, rel) : S.origin + '/' + rel);
          const bless = M.buildX402Bless(slice, recipients, { resource: { url: urlOf('x402-bless.json'), description: `A gift to ${cfgIn.owner.name}` } });
          const rails = M.buildRails(slice, recipients);
          const target = synthetic ? demoOnly : extra;
          target.set('artist.json', JSON.stringify(manifest, null, 2) + '\n');
          target.set('x402-bless.json', JSON.stringify(bless, null, 2) + '\n');
          if (!synthetic) facts = { x402Url: urlOf('x402-bless.json'), rails: { x402: rails.x402, direct: rails.direct, hand: rails.hand }, walletManifest: true };
          out.gift.accepts = bless.accepts.length;
        }
      }
    }
    const built = kit.buildKit(cfgIn, { level, frames: S.frames, today: todayIso(), chains: knownChains, facts });
    out.errors = built.errors || [];
    out.warnings = built.warnings || [];
    out.notes = built.notes || [];
    out.refused = built.refused;
    if (!built.ok) return out;
    out.ok = true;
    out.tag = built.report.tag;
    out.host = built.report.host;
    const files = new Map();
    for (const [p, d] of built.files) files.set(p, typeof d === 'string' ? d : new TextDecoder().decode(d));
    for (const [p, d] of extra) files.set(p, d);
    out.dir = cfgIn.site.dir;
    // PAʻA SITE-9 + the hostile-input repro: a name the kit accepted (a folder with a bidi mark in it, say) that the zip would refuse is refused HERE, in words, not in a click handler later
    for (const name of [...files.keys(), 'START-HERE.txt']) {
      const problem = checkZipName(`ohana-${kit.slugify(out.host || 'door', 'door')}/${name}`);
      if (problem) { out.ok = false; out.errors = [...out.errors, { path: '/site/dir', code: 'unsafe-name', message: `a file of this kit would be named "${name.slice(0, 48)}", which cannot be unzipped safely (${problem}) — change the folder name` }]; return out; }
    }
    const readme = startHere(S, level, out.host, out.notes, out.tag, { synthetic, globe: S.pieces.includes('globe') && S.frames !== 'vendored' });
    const byName = ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0);
    out.files = new Map([['START-HERE.txt', readme], ...[...files].sort(byName)]); // what the zip holds
    out.demoOnly = demoOnly; // shown, labelled, never zipped
    out.preview = new Map([['START-HERE.txt', readme], ...[...files, ...demoOnly].sort(byName)]); // what the page shows
    out.dataset = [...files].find(([p]) => /(^|\/)frames\/doors\/.+\.json$/.test(p)) || null;
    return out;
  }

  // ── rendering ──
  const tabsEl = $('#w-tabs');
  const fileEl = $('#w-file');
  const infoEl = $('#w-fileinfo');
  const tagEl = $('#w-tag');
  const stateEl = $('#w-state');
  let selected = null;
  let rendered = null;

  function say(sel, kind, text) { const el = $(sel); if (!el) return; el.className = `msg ${kind}`; el.textContent = text || ''; }

  function showMessages(S) {
    // door name / owner / origin / emoji / accent / hub / wallets — each message sits under its own field
    say('#w-name-m', S.name ? 'ok' : 'bad', S.name ? '' : 'Give your door a name.');
    say('#w-owner-m', S.owner ? 'ok' : 'bad', S.owner ? '' : 'Your name or your group’s name goes next to the credit.');
    const probe = kit.validateConfig(configFrom(S), { chains: knownChains });
    const err = (ptr) => (probe.errors || []).find((e) => e.path === ptr || e.path.startsWith(ptr + '/'));
    const e1 = err('/site/origin');
    say('#w-origin-m', e1 ? 'bad' : 'ok', e1 ? e1.message : (probe.warnings || []).find((w) => /origin/.test(w.path) || /placeholder/i.test(w.code)) ? 'This is a placeholder address — replace it with yours.' : '');
    const e2 = err('/site/emoji');
    say('#w-emoji-m', e2 ? 'bad' : 'ok', e2 ? e2.message : '');
    const ac = kit.accentContrast(S.accent);
    say('#w-accent-m', ac.ok ? 'ok' : 'bad', /^#[0-9a-f]{6}$/.test(S.accent) ? `Contrast on the plum glass: ${ac.ratio} : 1 ${ac.ok ? '✓' : `— needs at least ${ac.min} : 1`}` : 'Use a #rrggbb colour, like #e8c476.');
    $('#w-accent-hex').setAttribute('aria-invalid', String(!(ac.ok && /^#[0-9a-f]{6}$/.test(S.accent))));
    const ed = err('/site/dir');
    say('#w-dir-m', ed ? 'bad' : 'neutral', ed ? ed.message : (probe.warnings || []).some((w) => w.code === 'sanctuary-in-web-root') ? 'The Sanctuary folder would sit inside the folder you publish — publish only tracked files, or choose a subfolder such as public.' : '');
    const eh = err('/chat/hub');
    say('#w-hub-m', S.hub && eh ? 'bad' : S.hubMode === 'worker' && !S.hub ? 'neutral' : 'ok', S.hub && eh ? eh.message : S.hubMode === 'worker' && !S.hub ? 'Add your hub’s https address once it is deployed; until then chat and faces wait.' : '');
    // wallets
    const wmsg = (fam, c) => {
      const id = fam === 'evm' ? '#w-evm-m' : `#w-wal-${fam}-m`;
      if (c.empty) say(id, 'neutral', fam === 'evm' ? 'Optional here — needed for gifts. A public address only.' : '');
      else if (c.ok && fam === 'evm' && isSyntheticAddress(S.wallets.evm)) say(id, 'neutral', SYNTHETIC_NOTE);
      else if (c.ok && (fam === 'sui' || fam === 'near') && /^(?:0x)?[0-9a-fA-F]{64}$/.test(S.wallets[fam] || '')) say(id, 'neutral', HEX_ADDRESS_NOTE);
      else if (c.ok) say(id, 'ok', fam === 'evm' ? 'A valid address ✓ (checksum matches)' : 'Looks right ✓ (shape only)');
      else say(id, 'bad', c.message);
    };
    for (const [fam, c] of Object.entries(S.checks)) wmsg(fam, c);
  }

  function renderState(r) {
    const parts = [];
    if (!r.ok) {
      parts.push(h('div', { class: 'note warn', role: 'alert' }, h('p', {}, h('strong', { text: 'Not yet — fix these first. ' }), last.good ? 'The files below are from your last valid settings.' : ''),
        h('ul', { class: 'errlist' }, r.errors.slice(0, 8).map((e) => h('li', { text: `${e.message}${e.law ? ' (refused by law: ' + e.law + ')' : ''}` })))));
    } else {
      // what appears on the door now
      let ds = null;
      try { ds = JSON.parse(r.dataset[1]); } catch { ds = null; }
      // (r.dataset is [path, text])
      const shown = [];
      if (ds) for (const items of Object.values(ds.slots)) for (const it of items) shown.push(labelOf(it));
      parts.push(h('div', { class: 'note ok' }, h('p', {}, h('strong', { text: 'On your door now: ' }), shown.length ? shown.join(' · ') : 'the frame itself (credit, ⚙ and ✕).')));
      if (r.synthetic) parts.push(h('div', { class: 'note warn', role: 'status', 'data-testid': 'demo-owner-note' }, h('p', {}, h('strong', { text: 'Demo owner. ' }), 'Nobody owns this wallet — its key can be rebuilt by anyone — so a kit made with it pays nobody: its wallet and its payable files are NOT in your files or your zip. Files marked “demo” are shown only so you can see the idea. Use your own public address to make them yours.')));
      const waiting = r.notes.filter(isWaiting);
      const info = r.notes.filter((n) => !isWaiting(n));
      if (waiting.length) parts.push(h('details', { class: 'evidence' }, h('summary', { text: `Waiting for something you have not set up yet (${waiting.length})` }), h('ul', { class: 'warnlist', style: 'color:#d9d1ee' }, waiting.map((n) => h('li', { text: n.replace(/^piece "([a-z]+)" not emitted: /, '$1 — ') })))));
      if (info.length) parts.push(h('ul', { class: 'warnlist', style: 'color:#d9d1ee;list-style:none;padding:0' }, info.map((n) => h('li', { text: n }))));
      if (r.warnings.length) parts.push(h('ul', { class: 'warnlist' }, r.warnings.map((w) => h('li', { text: w.message }))));
    }
    stateEl.replaceChildren(...parts);
  }

  function renderFiles(r) {
    const names = [...r.preview.keys()];
    if (!names.includes(selected)) selected = (r.dataset && r.dataset[0]) || names[0];
    tagEl.textContent = r.tag;
    tabsEl.replaceChildren(...names.map((n, i) => h('button', { type: 'button', role: 'tab', class: r.demoOnly.has(n) ? 'filetab demo' : 'filetab', id: `w-tab-${i}`, 'aria-selected': String(n === selected), 'aria-controls': 'w-file', tabindex: n === selected ? '0' : '-1', 'data-file': n, text: r.demoOnly.has(n) ? `${n} · demo` : n })));
    showFile(r);
    zipFiles = r.files;
  }
  function showFile(r) {
    const text = r.preview.get(selected) ?? '';
    const demo = r.demoOnly.has(selected);
    fileEl.textContent = text;
    fileEl.setAttribute('aria-labelledby', `w-tab-${[...r.preview.keys()].indexOf(selected)}`);
    infoEl.textContent = demo ? `${selected} · ${bytesOf(text).length} bytes · DEMO ONLY — not in your zip: nobody owns this wallet, so a real door must never publish this file` : `${selected} · ${bytesOf(text).length} bytes${FILE_NOTE[selected] ? ' · ' + FILE_NOTE[selected] : ''}`;
    $('#w-copy-file').disabled = demo;
    for (const t of $$('.filetab', tabsEl)) { const on = t.dataset.file === selected; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; }
  }
  tabsEl.addEventListener('click', (e) => { const b = e.target.closest('.filetab'); if (b && rendered) { selected = b.dataset.file; showFile(rendered); } });
  tabsEl.addEventListener('keydown', (e) => {
    const tabs = $$('.filetab', tabsEl);
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    let j = null;
    if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = tabs.length - 1;
    if (j === null) return;
    e.preventDefault();
    tabs[j].focus();
    selected = tabs[j].dataset.file;
    if (rendered) showFile(rendered);
  });

  function renderSign(r) {
    const S = r.S;
    const box = $('#w-sign');
    const show = S.level >= 2 && !!S.wallets.evm;
    box.hidden = !show;
    if (!show) return;
    $('#w-statement').textContent = r.statement || '';
    const ta = $('#w-signature');
    ta.disabled = sig.demo;
    if (sig.demo) ta.value = '';
    $('#w-sign-title').textContent = sig.demo ? 'Signed here by the synthetic demo owner — no real wallet involved' : 'Make it payable: sign these five lines on your own device';
    if (r.gift) {
      if (r.gift.verified && r.synthetic) say('#w-sign-m', 'ok', `Signature verified ✓ — a made-up wallet, so this is a demo: its ${plural(r.gift.accepts ?? 0, 'payment entry', 'payment entries')} in x402-bless.json ${r.gift.accepts === 1 ? 'is' : 'are'} in the preview only, never in your kit or your zip.`);
      else if (r.gift.verified) say('#w-sign-m', 'ok', `Signature verified ✓ — ${shortHex(r.gift.evm, 6, 4)} owns this door’s gifts. ${plural(r.gift.accepts ?? 0, 'payment entry', 'payment entries')} written to x402-bless.json.`);
      else say('#w-sign-m', 'bad', SIG_REASONS[r.gift.reasons[0]] || 'That signature does not verify for this address and web address.');
    } else if (sig.demo) say('#w-sign-m', 'neutral', '');
    else say('#w-sign-m', 'neutral', ta.value.trim() ? '' : 'Nothing payable is written until a signature verifies.');
  }

  // SITE-7 — a frame served from the visitor's own site must not pull a script from another one: the language globe is not offered in a vendored kit
  function syncGlobe() {
    const vendored = radio('frames') === 'vendored';
    globeBox.disabled = vendored;
    if (vendored && globeBox.checked) globeBox.checked = false;
    const txt = vendored ? GLOBE_VENDORED_NOTE : GLOBE_CDN_NOTE;
    if (pieceDesc.globe.textContent !== txt) pieceDesc.globe.textContent = txt;
  }

  let gen = 0;
  const update = debounce(async () => {
    const my = ++gen;
    syncGlobe();
    const S = readState();
    S.cleared = {};
    // a private-key or seed lookalike never stays in a field
    for (const [fam, c] of Object.entries(S.checks)) if (!c.ok && c.kind === 'private-key') {
      const el = fam === 'evm' ? $('#w-evm') : $(`#w-wal-${fam}`);
      el.value = '';
      S.checks[fam] = { ok: false, kind: 'private-key', message: 'That looked like a private key or a seed phrase, so this page cleared it. Never paste those anywhere — public addresses only (for EVM: 0x and 40 characters).' };
      if (fam === 'evm') S.wallets.evm = undefined;
    }
    // SITE-8 — whatever is typed in a text field is published as it is; a key or a seed phrase pasted there by mistake never stays
    for (const [key, inputSel] of TEXT_FIELDS) {
      if (!looksSecret(S[key])) continue;
      $(inputSel).value = '';
      S[key] = key === 'dir' ? '.' : '';
      S.cleared[key] = SECRET_LOOKALIKE_MESSAGE;
    }
    const origKey = `${S.wallets.evm || ''}|${S.origin}|${S.owner}`;
    if (origKey !== sig.key) { sig.key = origKey; sig.signedAt = nowIso(); if (sig.demo && S.wallets.evm !== sig.demoSigner?.address) { sig.demo = false; sig.text = ''; } }
    if (sig.demo && sig.demoSigner) {
      const st = statementFor(S, configFrom(S));
      sig.text = st ? sig.demoSigner.personalSign(st) : '';
    }
    $$('[data-full]', form).forEach((el) => { el.hidden = S.level < 2; });
    showMessages(S);
    for (const [key, msg] of Object.entries(S.cleared)) { say(TEXT_FIELDS.find(([k]) => k === key)[2], 'bad', msg); announce(msg); }
    let r;
    try { r = await generate(S); } catch (e) { r = { S, ok: false, errors: [{ message: 'The generators stopped unexpectedly (' + String(e && e.name || 'error') + '). Nothing was sent anywhere.' }], files: new Map(), notes: [], warnings: [] }; console.error('[wizard]', e); }
    if (my !== gen) return;
    renderState(r);
    if (r.ok) { last.good = r; rendered = r; renderFiles(r); renderSign(r); }
    else if (last.good) { rendered = last.good; renderSign(last.good); }
    else { tagEl.textContent = ''; tabsEl.replaceChildren(); fileEl.textContent = ''; infoEl.textContent = ''; rendered = null; }
    $('#w-zip').disabled = !r.ok && !last.good;
    $('#w-zip-frame').hidden = !(S.frames === 'vendored' && (r.ok || last.good));
    document.documentElement.setAttribute('data-wizard', r.ok ? 'ok' : 'invalid');
    // what scripts on the page may see: the settings and the files — never a raw input, and nothing a field was cleared of (SITE-6)
    window.__wizard = { state: publicState(S), ok: r.ok, files: rendered ? Object.fromEntries(rendered.preview) : {}, zip: rendered ? [...rendered.files.keys()] : [], demoOnly: rendered ? [...rendered.demoOnly.keys()] : [], tag: rendered ? rendered.tag : '' };
    if (r.ok && !window.__wizardQuiet) announce(`${r.files.size} files ready.`);
  }, 140);

  // ── wiring ──
  form.addEventListener('input', (e) => {
    if (e.target.id === 'w-accent') $('#w-accent-hex').value = e.target.value;
    if (e.target.id === 'w-accent-hex' && /^#[0-9a-fA-F]{6}$/.test(e.target.value)) $('#w-accent').value = e.target.value.toLowerCase();
    if (e.target.id === 'w-evm' && sig.demo) { sig.demo = false; sig.text = ''; }
    update();
  });
  form.addEventListener('change', () => update());
  form.addEventListener('submit', (e) => e.preventDefault());

  $('#w-demo-owner').addEventListener('click', async () => {
    const signer = await ensureDemoSigner();
    sig.demo = true;
    $('#w-evm').value = signer.address;
    sig.key = '';
    update.flush();
    announce('The synthetic demo owner was filled in. Nobody owns this wallet.');
  });
  $('#w-copy-tag').addEventListener('click', async () => { const ok = await copyText(tagEl.textContent); say('#w-copy-msg', ok ? 'ok' : 'bad', ok ? 'Copied ✓' : 'Could not copy — select the tag and copy it by hand.'); });
  $('#w-copy-file').addEventListener('click', async () => { const ok = await copyText(fileEl.textContent); announce(ok ? 'File copied.' : 'Could not copy.'); });
  $('#w-copy-statement').addEventListener('click', async () => { const ok = await copyText($('#w-statement').textContent); announce(ok ? 'Statement copied.' : 'Could not copy.'); });

  $('#w-zip').addEventListener('click', () => {
    const r = rendered;
    if (!r) return;
    const root = `ohana-${kit.slugify(r.host || 'door', 'door')}`;
    // SITE-1, belt and braces: whatever happened above, no file of the kit may name a synthetic wallet
    const synth = [...syntheticAddresses()];
    const leaks = [...r.files].filter(([, text]) => synth.some((a) => String(text).toLowerCase().includes(a))).map(([n]) => n);
    if (leaks.length) { say('#w-zip-msg', 'bad', `Not zipped: ${leaks.join(', ')} name${leaks.length === 1 ? 's' : ''} the made-up demo wallet, which pays nobody. Nothing was written.`); return; }
    let zip;
    try { zip = makeZip([...r.files].map(([name, data]) => ({ name: `${root}/${name}`, data }))); } catch (e) { say('#w-zip-msg', 'bad', `Not zipped: ${String((e && e.message) || e).slice(0, 160)}. Nothing was written.`); return; }
    download(`${root}.zip`, zip, 'application/zip');
    say('#w-zip-msg', 'ok', `${r.files.size} files · ${zip.length} bytes`);
    window.__wizardZip = { name: `${root}.zip`, bytes: zip.length };
  });
  $('#w-zip-frame').addEventListener('click', async () => {
    try {
      const meta = await (await fetch('vendor/frames/VENDORED.json')).json();
      const names = ['VENDORED.json', ...Object.keys(meta.files)];
      const entries = [];
      for (const n of names) entries.push({ name: `vendor/frames/${n}`, data: new Uint8Array(await (await fetch(`vendor/frames/${n}`)).arrayBuffer()) });
      download('ohana-frames-vendored.zip', makeZip(entries), 'application/zip');
      say('#w-zip-msg', 'ok', 'The unmodified frame (its own NOTICE and licences inside).');
    } catch { say('#w-zip-msg', 'bad', 'Could not read the frame files from this page.'); }
  });

  update.flush();
  await new Promise((r) => setTimeout(r, 0));
  // wait for the first generation to settle so callers can rely on it
  for (let i = 0; i < 100 && !window.__wizard; i++) await new Promise((r) => setTimeout(r, 30));
  window.__osk && (window.__osk.wizard = { update: () => update.flush(), selectFile: (n) => { selected = n; if (rendered) showFile(rendered); } });
  return { update: () => update.flush() };
}
