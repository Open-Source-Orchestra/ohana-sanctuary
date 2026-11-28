// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana.config.json: defaults · normalisation · validation (schema + safety laws). PURE: no node:, no fs, no process.
//
// validateConfig(raw, opts) → { ok, errors[], warnings[], config }
//   errors[]   { path, code, message, law? }   `law` set ⇒ a REFUSAL (CLI exit 3): secrets · wallet · path
//   warnings[] { path, code, message }
// Error messages never echo the offending value (a mistyped secret must not land in a log).
import {
  SPEC, PIECES, THIRD_PARTY_PIECES, DEFAULT_CHAINS, WALLET_FAMILIES, FRAMES_PARENT, ORIGINATOR, SYNTHETIC_DEMO_WALLETS,
} from './constants.mjs';
import { DOOR_SCHEMA } from './schema-door.mjs';
import { validateSchema } from './schema-validate.mjs';
import { scanValues, looksLikePrivateKeyOrSeed, looksLikeSecretText } from './secrets.mjs';
import { isChecksumAddress } from './keccak.mjs';
import { checkRel, normalizeRel, isWithin } from './path.mjs';
import { accentContrast } from './color.mjs';

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const str = (x) => (typeof x === 'string' ? x : undefined);
const clone = (x) => JSON.parse(JSON.stringify(x));

export function defaultConfig() {
  return {
    spec: SPEC,
    site: { name: 'Example Door', origin: 'https://example.org', emoji: '🌺', accent: '#e8c476', languages: ['en'], dir: '.', base: '/' },
    owner: { name: 'Alex', ens: null, wallets: { evm: null, hedera: null, solana: null, sui: null }, wallet_manifest: 'artist.json' },
    frame: { enabled: true, host: 'cdn', pieces: [...PIECES], dataset: 'frames/doors/example.org.json' },
    agents: [],
    chat: { hub: 'http://127.0.0.1:18400', mode: 'local', bell: 'bell/bell.config.json' },
    gift: { chains: [...DEFAULT_CHAINS], native: true, x402: true, amounts_usd: [0.01, 0.1, 1], ask_price_usd: 0.05, registry: 'gift/chains.json', links: {} },
    pit: { enabled: true, dir: 'pit', rooms: [] },
    theater: { enabled: true, dir: 'theater', halls: ['main'] },
    radio: { enabled: true, dir: 'radio', live: false },
    sanctuary: {
      enabled: true, dir: 'sanctuary',
      storage: [{ adapter: 'fs', root: 'sanctuary/copies/a' }, { adapter: 'fs', root: 'sanctuary/copies/b' }],
      rest: { idle_s: 600, min_copies: 2 },
    },
    agent_surfaces: { llms_txt: true, ohana_json: true, agent_card: false, x402_manifest: true },
  };
}

/** Host of an origin, as the frame sees it (lower case, no port, no leading "www."). */
export function hostOf(origin) {
  if (typeof origin !== 'string') return '';
  return origin.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/^www\./, '');
}

/** The frame's own dataset id (once-flags are kept per id): slug of the host, never equal to the parent's id. */
export function frameIdFor(host) {
  let id = String(host || 'door').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/g, '') || 'door';
  if (id === FRAMES_PARENT || id === 'oso-universe') id = id + '-door';
  return id;
}

export function datasetPathFor(host) { return 'frames/doors/' + host + '.json'; }

/** Path of a web-served file for this config (site.dir is the web root, relative to the project). */
export function webPath(config, rel) {
  const d = config && config.site && typeof config.site.dir === 'string' ? normalizeRel(config.site.dir) : '';
  return d ? d + '/' + rel : rel;
}

const SHAPES = {
  hedera: /^0\.0\.[0-9]{1,10}$/,
  solana: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  sui: /^0x[0-9a-fA-F]{64}$/,
  stellar: /^G[A-Z2-7]{55}$/,
  xrpl: /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/,
  near: /^(?:[a-z0-9._-]{2,64}\.near|[0-9a-f]{64})$/,
  bitcoin: /^(?:bc1[ac-hj-np-z02-9]{11,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/,
};

// What a PRIVATE key or seed looks like, per family. 64 hex digits is a private key for an EVM chain but it is also the ordinary PUBLIC
// address format of Sui and the implicit account id of NEAR — so the bare-hex rule applies to the other families only.
const PRIVATE_SHAPES = [
  /^suiprivkey1[0-9a-z]{20,}$/,                       // Sui: exported private key
  /^ed25519:[1-9A-HJ-NP-Za-km-z]{60,}$/,              // NEAR: private key
  /^[xyzt]prv[1-9A-HJ-NP-Za-km-z]{100,}$/,            // Bitcoin: extended private key
  /^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/,               // Bitcoin: WIF private key
  /^s[1-9A-HJ-NP-Za-km-z]{24,33}$/,                   // XRPL: family seed (addresses start with "r")
  /^S[A-Z2-7]{55}$/,                                  // Stellar: secret seed (public keys start with "G")
  /^[1-9A-HJ-NP-Za-km-z]{85,90}$/,                    // Solana: base58 keypair (an address is 32–44 characters)
];
const HEX_KEY_OK_AS_ADDRESS = new Set(['sui', 'near']);

function looksPrivate(family, v) {
  if (looksLikePrivateKeyOrSeed(v) && !(HEX_KEY_OK_AS_ADDRESS.has(family) && /^(?:0x)?[0-9a-fA-F]{64}$/.test(v))) return true;
  return PRIVATE_SHAPES.some((rx) => rx.test(v));
}

/**
 * Check ONE public wallet address (wizard live feedback + CLI).
 * → { ok, empty?, kind?, law?, message? }.  kind: 'private-key' (looks like a key/seed: refuse) · 'checksum' · 'shape'.
 * EVM and Tempo addresses must carry a valid EIP-55 checksum; other families get a SHAPE check only (we say so).
 */
export function checkWallet(family, value) {
  if (value === null || value === undefined || value === '') return { ok: true, empty: true };
  if (typeof value !== 'string') return { ok: false, kind: 'shape', message: 'must be a public address (text) or null' };
  const v = value.trim();
  if (looksPrivate(family, v)) {
    return { ok: false, kind: 'private-key', law: 'secrets', message: 'this looks like a private key or a seed phrase — never paste one anywhere in the kit; it only ever needs your PUBLIC address' };
  }
  if (family === 'evm' || family === 'tempo') {
    if (!/^0x[0-9a-fA-F]{40}$/.test(v)) return { ok: false, kind: 'shape', message: 'must be 0x followed by 40 hexadecimal characters' };
    if (!isChecksumAddress(v)) {
      return { ok: false, kind: 'checksum', law: 'wallet', message: 'the EIP-55 checksum does not match (the upper/lower-case letters are part of the address) — copy the address straight from your wallet app; the kit never corrects or guesses an address' };
    }
    return { ok: true };
  }
  const rx = SHAPES[family];
  if (!rx) return { ok: false, kind: 'shape', message: 'unknown wallet family' };
  if (!rx.test(v)) return { ok: false, kind: 'shape', message: 'does not look like a ' + family + ' address (shape check only; the kit does not verify ownership)' };
  return { ok: true };
}

/** Fill defaults and tidy a config. Idempotent. Never throws; wrong types are kept as-is so validation can report them. */
export function normalizeConfig(raw) {
  const d = defaultConfig();
  const r = isObj(raw) ? raw : {};
  const out = {};
  out.spec = r.spec === undefined ? SPEC : r.spec;
  if (typeof r.$schema === 'string') out.$schema = r.$schema;

  // site
  const rs = isObj(r.site) ? r.site : {};
  const site = {
    name: typeof rs.name === 'string' ? rs.name.trim() : rs.name,
    origin: typeof rs.origin === 'string' ? rs.origin.trim().replace(/\/+$/, '').replace(/^(https?):\/\/([^/:]+)/i, (m, p, h) => p.toLowerCase() + '://' + h.toLowerCase()) : rs.origin,
    emoji: rs.emoji === undefined ? d.site.emoji : rs.emoji,
    accent: typeof rs.accent === 'string' ? rs.accent.trim().toLowerCase() : (rs.accent === undefined ? d.site.accent : rs.accent),
    languages: Array.isArray(rs.languages) ? rs.languages.map((x) => (typeof x === 'string' ? x.trim() : x)) : (rs.languages === undefined ? [...d.site.languages] : rs.languages),
    dir: rs.dir === undefined ? d.site.dir : rs.dir,
    base: rs.base === undefined ? d.site.base : rs.base,
  };
  if (rs.description !== undefined) site.description = typeof rs.description === 'string' ? rs.description.trim() : rs.description;
  if (rs.ignore !== undefined) site.ignore = rs.ignore;
  out.site = site;

  // owner
  const ro = isObj(r.owner) ? r.owner : {};
  const rw = isObj(ro.wallets) ? ro.wallets : {};
  const wallets = {};
  for (const f of WALLET_FAMILIES) {
    if (f in rw) wallets[f] = typeof rw[f] === 'string' ? rw[f].trim() : rw[f];
    else if (f in d.owner.wallets) wallets[f] = null;
  }
  for (const k of Object.keys(rw)) if (!(k in wallets)) wallets[k] = rw[k];
  out.owner = {
    name: typeof ro.name === 'string' ? ro.name.trim() : ro.name,
    ens: ro.ens === undefined ? null : ro.ens,
    wallets,
    wallet_manifest: ro.wallet_manifest === undefined ? d.owner.wallet_manifest : ro.wallet_manifest,
  };
  if (ro.contact !== undefined) out.owner.contact = typeof ro.contact === 'string' ? ro.contact.trim() : ro.contact;

  // frame
  const rf = isObj(r.frame) ? r.frame : {};
  const host = hostOf(typeof site.origin === 'string' ? site.origin : '');
  const frame = {
    enabled: rf.enabled === undefined ? true : rf.enabled,
    host: rf.host === undefined ? d.frame.host : rf.host,
    // a door that loads the frame from its own copy loads NO third-party code by default: the language globe fetches lang.js from another site, so it is left out of a vendored
    // door's default pieces (the owner adds "globe" to frame.pieces to have it — and the doctor names the script)
    pieces: rf.pieces === undefined ? PIECES.filter((p) => !(THIRD_PARTY_PIECES.includes(p) && (rf.host === undefined ? d.frame.host : rf.host) === 'vendored')) : rf.pieces,
    dataset: rf.dataset === undefined ? (host ? datasetPathFor(host) : d.frame.dataset) : rf.dataset,
  };
  if (rf.pin !== undefined) frame.pin = rf.pin;
  if (rf.csp !== undefined) frame.csp = rf.csp;
  if (rf.doors !== undefined) frame.doors = rf.doors;
  if (rf.signature !== undefined) frame.signature = rf.signature;
  out.frame = frame;

  // agents
  const ra = Array.isArray(r.agents) ? r.agents : [];
  out.agents = ra.map((a) => {
    if (!isObj(a)) return a;
    const slug = a.slug;
    const o = {
      slug,
      pack: a.pack === undefined ? (typeof slug === 'string' ? 'agents/' + slug : a.pack) : a.pack,
      name: typeof a.name === 'string' ? a.name.trim() : a.name,
      emoji: a.emoji === undefined ? d.site.emoji : a.emoji,
      face: a.face === undefined ? (typeof slug === 'string' ? slug : a.face) : a.face,
      color: typeof a.color === 'string' ? a.color.trim().toLowerCase() : (a.color === undefined ? site.accent : a.color),
    };
    if (a.default !== undefined) o.default = a.default;
    else if (ra.length === 1) o.default = true;
    else o.default = false;
    return o;
  });

  // chat
  const rc = isObj(r.chat) ? r.chat : {};
  out.chat = { hub: rc.hub === undefined ? d.chat.hub : rc.hub, mode: rc.mode === undefined ? d.chat.mode : rc.mode, bell: rc.bell === undefined ? d.chat.bell : rc.bell };

  // gift
  const rg = isObj(r.gift) ? r.gift : {};
  out.gift = {
    chains: rg.chains === undefined ? [...d.gift.chains] : rg.chains,
    native: rg.native === undefined ? true : rg.native,
    x402: rg.x402 === undefined ? true : rg.x402,
    amounts_usd: rg.amounts_usd === undefined ? [...d.gift.amounts_usd] : rg.amounts_usd,
    ask_price_usd: rg.ask_price_usd === undefined ? d.gift.ask_price_usd : rg.ask_price_usd,
    registry: rg.registry === undefined ? d.gift.registry : rg.registry,
    links: isObj(rg.links) ? clone(rg.links) : (rg.links === undefined ? {} : rg.links),
  };

  const feat = (key, defs) => {
    const rr = isObj(r[key]) ? r[key] : {};
    const o = {};
    for (const k of Object.keys(defs)) o[k] = rr[k] === undefined ? (Array.isArray(defs[k]) ? [...defs[k]] : defs[k]) : rr[k];
    return o;
  };
  out.pit = feat('pit', d.pit);
  out.theater = feat('theater', d.theater);
  out.radio = feat('radio', d.radio);

  const rsa = isObj(r.sanctuary) ? r.sanctuary : {};
  const rrest = isObj(rsa.rest) ? rsa.rest : {};
  out.sanctuary = {
    enabled: rsa.enabled === undefined ? true : rsa.enabled,
    dir: rsa.dir === undefined ? d.sanctuary.dir : rsa.dir,
    storage: rsa.storage === undefined ? clone(d.sanctuary.storage) : rsa.storage,
    rest: { idle_s: rrest.idle_s === undefined ? d.sanctuary.rest.idle_s : rrest.idle_s, min_copies: rrest.min_copies === undefined ? d.sanctuary.rest.min_copies : rrest.min_copies },
  };
  if (rsa.runtimes !== undefined) out.sanctuary.runtimes = rsa.runtimes;
  out.agent_surfaces = feat('agent_surfaces', d.agent_surfaces);
  for (const k of Object.keys(r)) if (k.startsWith('x-')) out[k] = r[k];
  return out;
}

/** Start from the defaults, lay `partial` over them (deep for the known sections) and normalise. */
export function makeConfig(partial) {
  const base = defaultConfig();
  const p = isObj(partial) ? partial : {};
  const merged = clone(base);
  for (const k of Object.keys(p)) {
    if (isObj(p[k]) && isObj(merged[k])) {
      merged[k] = { ...merged[k], ...clone(p[k]) };
      if (isObj(base[k]) && isObj(p[k].wallets)) merged[k].wallets = { ...base[k].wallets, ...clone(p[k].wallets) };
    } else merged[k] = clone(p[k]);
  }
  // a new origin means a new dataset path unless the caller pinned one
  if (isObj(p.site) && p.site.origin && !(isObj(p.frame) && p.frame.dataset)) delete merged.frame.dataset;
  return normalizeConfig(merged);
}

const PATH_SCALARS = [
  ['site', 'dir'], ['owner', 'wallet_manifest'], ['frame', 'dataset'], ['frame', 'signature', 'src'],
  ['chat', 'bell'], ['gift', 'registry'], ['pit', 'dir'], ['theater', 'dir'], ['radio', 'dir'], ['sanctuary', 'dir'],
];

function get(o, keys) { let c = o; for (const k of keys) { if (!isObj(c)) return undefined; c = c[k]; } return c; }
const ptr = (keys) => '/' + keys.join('/');

/**
 * Validate a raw config object.
 * opts: { chains?: Iterable<string> (CAIP-2 ids the registry knows; default DEFAULT_CHAINS) }
 */
/** Every free-text scalar of a configuration, as [JSON pointer, value] — the fields that are published on the door's surfaces. */
function freeTextFields(raw) {
  const out = [];
  const add = (pointer, v) => { if (typeof v === 'string') out.push([pointer, v]); };
  if (isObj(raw.site)) for (const k of ['name', 'description', 'emoji']) add('/site/' + k, raw.site[k]);
  if (isObj(raw.owner)) for (const k of ['name', 'ens']) add('/owner/' + k, raw.owner[k]);
  if (Array.isArray(raw.agents)) raw.agents.forEach((a, i) => { if (isObj(a)) for (const k of ['name', 'emoji']) add('/agents/' + i + '/' + k, a[k]); });
  if (isObj(raw.frame)) {
    if (Array.isArray(raw.frame.doors)) raw.frame.doors.forEach((d, i) => { if (isObj(d)) for (const k of ['label', 'tip', 'emoji']) add('/frame/doors/' + i + '/' + k, d[k]); });
    if (isObj(raw.frame.signature)) add('/frame/signature/by', raw.frame.signature.by);
  }
  return out;
}

export function validateConfig(raw, opts = {}) {
  const errors = [];
  const warnings = [];
  const E = (path, code, message, law) => errors.push(law ? { path, code, message, law } : { path, code, message });
  const W = (path, code, message) => warnings.push({ path, code, message });

  if (!isObj(raw)) {
    E('', 'type', 'the configuration must be a JSON object');
    return { ok: false, errors, warnings, config: null, refused: false };
  }

  // 1 · secret lookalikes anywhere in the config (laws L2/L3) — rule id and JSON path only
  for (const f of scanValues(raw)) E(f.path, 'secret', 'looks like a secret (' + f.rule + '); the configuration holds public data only — keep keys, tokens and passphrases in key files', 'secrets');

  // 1b · a key or a seed pasted into the wrong FREE-TEXT field is a bare 64-hex or an unlabelled word list — the scan above cannot see it, and it would land in every
  //      public surface (SITE-8; the web wizard's lane asked for this half). Rule id and JSON pointer only, never the text.
  for (const [pointer, v] of freeTextFields(raw)) if (looksLikeSecretText(v) && !errors.some((x) => x.path === pointer && x.law === 'secrets')) E(pointer, 'secret-lookalike-text', 'looks like a private key or a seed phrase pasted into the wrong field — this field is published on every surface of your door; clear it (keys stay in key files)', 'secrets');

  // 2 · wallets (fork-wallet law 2: nothing typed gets trusted blindly)
  if (isObj(raw.owner) && isObj(raw.owner.wallets)) {
    for (const f of Object.keys(raw.owner.wallets)) {
      if (!WALLET_FAMILIES.includes(f)) continue; // unknown family: the schema reports it
      const wv = raw.owner.wallets[f];
      // SITE-1 (kit side): the synthetic demo wallets pay nobody — anyone can derive their keys
      if (typeof wv === 'string' && SYNTHETIC_DEMO_WALLETS.includes(wv.trim().toLowerCase())) { E('/owner/wallets/' + f, 'synthetic-demo-wallet', 'this is a wallet of the web demo, whose key anyone can derive from a public seed — a door that pays it pays nobody (law L21: forks pay themselves). Use your own public address', 'l21'); continue; }
      const c = checkWallet(f, wv);
      if (!c.ok) E('/owner/wallets/' + f, c.kind === 'checksum' ? 'wallet-checksum' : c.kind === 'private-key' ? 'wallet-private-key' : 'wallet-shape', c.message, c.law);
      // a 64-hex Sui/NEAR address and a raw private key have the same shape: kept (real addresses), with a plain warning (SITE-8)
      else if ((f === 'sui' || f === 'near') && typeof wv === 'string' && /^(?:0x)?[0-9a-fA-F]{64}$/.test(wv.trim())) W('/owner/wallets/' + f, 'wallet-hex64', 'a ' + f + ' address is 64 hex characters — and so is a private key. Make sure this is the PUBLIC address (a Sui key starts with suiprivkey1); the kit cannot tell them apart');
    }
  }

  // 3 · every path-like field stays inside the project (nothing is written outside the target dir)
  const pathCheck = (value, path, allowRoot) => {
    if (typeof value !== 'string') return;
    if (allowRoot && (value === '.' || value === './')) return;
    const c = checkRel(value);
    if (!c.ok) E(path, 'path-escape', 'must be a relative path inside the project (' + c.reason + ')', 'path');
    else if (!allowRoot && c.path === '') E(path, 'path-root', 'must not be the project root', 'path');
  };
  for (const keys of PATH_SCALARS) pathCheck(get(raw, keys), ptr(keys), keys.join('.') === 'site.dir');
  if (isObj(raw.site) && Array.isArray(raw.site.ignore)) raw.site.ignore.forEach((p, i) => pathCheck(p, '/site/ignore/' + i, false));
  if (Array.isArray(raw.agents)) raw.agents.forEach((a, i) => { if (isObj(a)) pathCheck(a.pack, '/agents/' + i + '/pack', false); });
  if (isObj(raw.sanctuary) && Array.isArray(raw.sanctuary.storage)) raw.sanctuary.storage.forEach((s, i) => { if (isObj(s)) pathCheck(s.root, '/sanctuary/storage/' + i + '/root', false); });
  if (isObj(raw.sanctuary) && Array.isArray(raw.sanctuary.runtimes)) raw.sanctuary.runtimes.forEach((r, i) => { if (isObj(r) && r.key_file !== undefined) pathCheck(r.key_file, '/sanctuary/runtimes/' + i + '/key_file', false); });

  // 4 · the shape (JSON Schema)
  for (const e of validateSchema(DOOR_SCHEMA, raw)) {
    // wallet/path problems are already reported with their law; do not double-report the same pointer
    if (errors.some((x) => x.path === e.path && x.law)) continue;
    E(e.path, e.code, e.message);
  }

  const lawErrors = errors.filter((e) => e.law);
  const config = normalizeConfig(raw);

  // 5 · semantic rules on the normalised config (only when the shape is sound enough to reason about)
  if (!errors.some((e) => !e.law)) {
    const host = hostOf(config.site.origin);
    const dev = /^http:\/\//.test(config.site.origin);
    if (/^(?:example\.(?:org|com|net)|localhost|127\.0\.0\.1)$/.test(host)) W('/site/origin', dev ? 'dev-origin' : 'placeholder-origin', dev ? 'a local development origin — set your real https origin before you publish' : 'example.org is a placeholder — set your real origin before you publish');

    const ac = accentContrast(config.site.accent);
    if (!ac.ok) E('/site/accent', 'accent-contrast', 'the accent has contrast ' + ac.ratio + ':1 on the plum glass; the frame needs at least ' + ac.min + ':1 — choose a lighter colour');

    const ds = normalizeRel(config.frame.dataset);
    if (ds !== null) {
      if (!ds.endsWith('.json')) E('/frame/dataset', 'dataset-ext', 'the dataset must be a .json file');
      else if (/(?:^|\/)frames\/doors\/[^/]+$/.test(ds) && ds.split('/').pop() !== host + '.json') E('/frame/dataset', 'dataset-host', 'a file in frames/doors/ must be named after the host (' + host + '.json)');
    }
    if (config.frame.host !== 'cdn' && config.frame.host !== 'vendored' && !/^https:\/\//.test(config.frame.host)) E('/frame/host', 'frame-host', 'must be "cdn", "vendored" or an https URL');
    if (config.frame.pin && config.frame.host !== 'cdn') E('/frame/pin', 'pin-needs-cdn', 'a pinned version is a versioned path on the CDN — a vendored copy is pinned by the kit already (its hashes are checked by `ohana doctor`), and your own frames host publishes its own paths');
    if (config.frame.signature) {
      if (/^https?:|^\/\//i.test(String(config.frame.signature.src))) E('/frame/signature/src', 'signature-src', 'the signature must be a file of YOUR site (a signature is a person\'s own mark — never link another person\'s)');
    }

    // agents
    const slugs = new Set(); const faces = new Set(); let defaults = 0;
    config.agents.forEach((a, i) => {
      if (slugs.has(a.slug)) E('/agents/' + i + '/slug', 'agent-slug-duplicate', 'agent slugs must be unique');
      slugs.add(a.slug);
      if (faces.has(a.face)) E('/agents/' + i + '/face', 'agent-face-duplicate', 'agent faces must be unique');
      faces.add(a.face);
      if (a.default) defaults++;
      if (!/^agents\/[a-z0-9-]+$/.test(a.pack) && !isWithin('agents', normalizeRel(a.pack) || '')) W('/agents/' + i + '/pack', 'agent-pack-location', 'agent packs normally live under agents/');
    });
    if (config.agents.length && defaults !== 1) E('/agents', 'agent-default', 'exactly one agent must be the default (found ' + defaults + ')');

    // chat
    const hub = config.chat.hub;
    const loop = typeof hub === 'string' && /^http:\/\/(?:127\.0\.0\.1|localhost)/.test(hub);
    if (config.chat.mode === 'worker' && (!hub || loop)) E('/chat/hub', 'chat-hub-worker', 'mode "worker" needs the https:// address of your deployed hub');
    if (config.chat.mode === 'local' && hub && !loop) E('/chat/hub', 'chat-hub-local', 'mode "local" is for http://127.0.0.1:<port> only; use mode "worker" for a deployed hub');

    // gift
    const known = new Set(opts.chains ? [...opts.chains] : DEFAULT_CHAINS);
    config.gift.chains.forEach((c, i) => { if (!known.has(c)) E('/gift/chains/' + i, 'chain-unknown', 'this chain is not in the gift registry (add it with a verified registry entry first)'); });
    const amts = config.gift.amounts_usd;
    for (let i = 1; i < amts.length; i++) if (!(amts[i] > amts[i - 1])) { E('/gift/amounts_usd', 'amounts-order', 'amounts must be strictly increasing'); break; }

    // sanctuary
    if (config.sanctuary.enabled) {
      const roots = config.sanctuary.storage.map((s) => normalizeRel(s.root));
      if (new Set(roots).size !== roots.length) E('/sanctuary/storage', 'storage-duplicate', 'every storage copy needs its own folder');
      if (roots.length < config.sanctuary.rest.min_copies) E('/sanctuary/storage', 'storage-copies', 'rest.min_copies is ' + config.sanctuary.rest.min_copies + ' but only ' + roots.length + ' storage copies are configured');
    }

    // runtimes: a place an agent can be restored to (failover). Names unique; a model server must be said so explicitly if it is not on this machine
    const rts = config.sanctuary.runtimes || [];
    const rnames = new Set();
    rts.forEach((r, i) => {
      if (rnames.has(r.name)) E('/sanctuary/runtimes/' + i + '/name', 'runtime-duplicate', 'runtime names must be unique');
      rnames.add(r.name);
      if (r.adapter === 'openai-compatible') {
        if (!r.base_url || !r.model) E('/sanctuary/runtimes/' + i, 'runtime-openai', 'an openai-compatible runtime needs base_url and model');
        else {
          const onThisMachine = /^http:\/\/(?:127\.0\.0\.1|localhost)/.test(r.base_url);
          if (!onThisMachine && r.allow_non_loopback !== true) E('/sanctuary/runtimes/' + i + '/base_url', 'runtime-network', 'a model server that is not on this machine needs allow_non_loopback: true — nothing connects until you say so');
          if (!onThisMachine && !r.prices && r.allow_unpriced !== true) E('/sanctuary/runtimes/' + i + '/prices', 'runtime-unpriced', 'a model server that is not on this machine needs prices {in_per_mtok_cents, out_per_mtok_cents} so the cost budget can be enforced (or allow_unpriced: true if it costs you nothing)');
        }
      } else if (r.base_url || r.model || r.key_file || r.prices || r.allow_unpriced !== undefined) E('/sanctuary/runtimes/' + i, 'runtime-local', 'a local runtime takes no base_url, model, key_file or prices');
    });

    // feature dirs must not collide
    const dirs = [['pit', config.pit.dir], ['theater', config.theater.dir], ['radio', config.radio.dir], ['sanctuary', config.sanctuary.dir], ['frames', 'frames'], ['vendor', 'vendor']];
    const seen = new Map();
    for (const [name, d] of dirs) { const n = normalizeRel(d); if (n === null) continue; if (seen.has(n)) E('/' + name + '/dir', 'dir-collision', 'folders of different features must differ (also used by ' + seen.get(n) + ')'); else seen.set(n, name); }

    // warnings
    const evm = config.owner.wallets.evm, tempo = config.owner.wallets.tempo;
    if ([evm, tempo].some((w) => typeof w === 'string' && w.toLowerCase() === ORIGINATOR.wallet.toLowerCase())) {
      W('/owner/wallets', 'originator-wallet', 'this is the wallet of the original Open Source Orchestra door — gifts to YOUR door would reach them, not you (law L21: forks pay themselves)');
    }
    if (!Object.values(config.owner.wallets).some((w) => w)) W('/owner/wallets', 'no-wallet', 'no wallet yet — the gift rail stays closed until your public address is added and signed');
    const sd = normalizeRel(config.site.dir) || '';
    const sanc = normalizeRel(config.sanctuary.dir);
    if (config.sanctuary.enabled && sanc !== null && isWithin(sd, sanc)) W('/sanctuary/dir', 'sanctuary-in-web-root', 'the sanctuary folder is inside the folder you publish — publish only tracked files, or set site.dir to a subfolder (e.g. "public")');
  }

  errors.sort((a, b) => (b.law ? 1 : 0) - (a.law ? 1 : 0) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { ok: errors.length === 0, errors, warnings, config: errors.length ? null : config, refused: lawErrors.length > 0 };
}
