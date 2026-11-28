// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Constants shared by every pure generator of the Door Kit (ohana-door/0.1).
// PURE: no node: imports, no fs/process/path — this module also runs in the browser wizard.

export const SPEC = 'ohana-door/0.1';
export const KIT_NAME = 'ohana-door-kit';
export const KIT_VERSION = '0.1.0-alpha.0';
/** Marker version written into every `<!-- ohana:<piece>:start v0.1 -->` comment. */
export const MARK_VERSION = 'v0.1';

export const FRAMES_CDN = 'https://frames.opensourceorchestra.org';
export const FRAMES_SCHEMA_URL = FRAMES_CDN + '/schema/frame-0.1.json';
/** The base dataset a forker's door frame extends. NOT the universe: see docs/SPEC-NOTES.md (28 Nov, finding F-1). */
export const FRAMES_PARENT = 'minimal';
export const FRAMES_VENDOR_DIR = 'vendor/frames';

export const CREDIT_LINE = 'Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';
export const FRAMES_CREDIT_LINE = 'Built on Open Source Orchestra Frames by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';
export const MACHINE_LINE = 'The agents on this door are AI agents (machines), and they say so.';

export const PIECES = ['globe', 'ceremony', 'totem', 'chat', 'theater', 'radio', 'gift', 'signature', 'thanks'];
/** The language bridge is a script from another site (lang.opensourceorchestra.org): a door that wants NO third-party code leaves it out. */
export const THIRD_PARTY_PIECES = ['globe'];
/** frame.csp: where the kit manages a Content-Security-Policy <meta> — 'pit' (the default: only the theater and radio pages, which ship the placeholder block), 'all' (every page that wears the frame), 'off'. */
export const CSP_MODES = ['pit', 'all', 'off'];
export const LANG_ORIGIN = 'https://lang.opensourceorchestra.org';
export const DEFAULT_CHAINS = ['eip155:1', 'eip155:8453', 'eip155:10', 'eip155:42161', 'hedera:mainnet'];
export const WALLET_FAMILIES = ['evm', 'hedera', 'solana', 'sui', 'stellar', 'xrpl', 'near', 'bitcoin', 'tempo'];

/** Plum glass behind the frame's buttons (docs/DOORS.md: keep the accent ≥ 4.5:1 on it). */
export const PLUM_BACKGROUNDS = ['#161226', '#231b40'];
export const MIN_ACCENT_CONTRAST = 4.5;

/** Exit codes of the CLI (spec/door-0.1.md §2). */
export const EXIT = { OK: 0, CHECK: 1, USAGE: 2, LAW: 3 };

/**
 * L21 FORKS PAY THEMSELVES — what a forker's generated files must never carry unless the owner's own config lists it.
 * (the frames `gift` card — v0.1.8 through v0.1.11 — hard-wires this wallet; the kit never emits a `gift:true` door.)
 */
export const ORIGINATOR = {
  wallet: '0x25965899f4600b3AA5362ee4f34be95E5E62c934',
  ens: 'osoartist.eth',
  // payment surfaces of the originator (rails in frames/universe.json `gift`, and the hard-wired x402 resource)
  rails: [
    'shakaleikaumaka.com/x402-bless.json',
    'blessingpool.com',
    'paypal.me/shakalei',
    'venmo.com/u/jordanham',
  ],
};

/**
 * SITE-1 (kit side) — the wallets of the site's synthetic demo (site/js/guards.mjs SYNTHETIC_SEEDS): their keys are derived from PUBLIC seed strings, so anyone can move
 * what they hold. A door whose owner wallet is one of them pays nobody (law L21: forks pay themselves) — refused by validateConfig and therefore by the doctor.
 * Public addresses, lower-cased. test/security-config.test.mjs re-derives them from the seeds, so a changed seed fails there.
 */
export const SYNTHETIC_DEMO_WALLETS = Object.freeze([
  '0x9231b6e2efc2f5b4b9262fbb1bda9fa56a30b0db',
  '0x714697f5ec53e164d0dd6941049402346d50d02b',
  '0xa1f9e31860291ab20d2e77ca0798c416507680c7',
]);

/** Words the honest-status law (L6) forbids in any string the kit generates. */
export const FORBIDDEN_CLAIMS = [
  [/\bpermanent(?:ly)?\b/i, 'permanent'],
  [/\bguarantee[sd]?\b/i, 'guaranteed'],
  [/zero[- ]knowledge/i, 'zero-knowledge'],
  [/\bunhackable\b/i, 'unhackable'],
  [/\b(?:the|world['’]?s)\s+first\b|\bfirst[- ](?:ever|of its kind)\b/i, 'first'],
];
