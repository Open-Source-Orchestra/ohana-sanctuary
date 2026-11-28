// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The JSON Schema of `ohana.config.json` (spec ohana-door/0.1). This module is the single source of truth; the file
// `schema/ohana-door-0.1.json` is generated from it by `tools/build-artifacts.mjs` and a test keeps them identical.
// Shape rules live here; safety rules (secret lookalikes, wallet checksums, path escapes, contrast, uniqueness) live in config.mjs.
// PURE: no node:, no fs, no process.
import { PIECES, WALLET_FAMILIES, CSP_MODES } from './constants.mjs';

// no < >, no C0/C1 controls (U+0085 NEL included), no line/paragraph separators and no bidi controls: they split a line for a Unicode-aware reader or reorder a name (PAʻA DOOR-8)
const TEXT = '^[^<>\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]+$';
const SLUG = '^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])$';
const HEX = '^#[0-9a-fA-F]{6}$';
const REL_PATH = '^[^\\u0000-\\u001f\\u007f]{1,240}$';
const HTTPS = '^https://[^\\s<>"\'\\\\]{1,2000}$';

const text = (max, extra = {}) => ({ type: 'string', minLength: 1, maxLength: max, pattern: TEXT, 'x-message': 'must be plain text (1–' + max + ' characters, no < > and no control, line-separator or bidi characters)', ...extra });
const bool = (def) => ({ type: 'boolean', default: def });
const relPath = (def) => ({ type: 'string', pattern: REL_PATH, ...(def !== undefined ? { default: def } : {}), 'x-message': 'must be a relative path inside the project' });
const walletOrNull = { type: ['string', 'null'], maxLength: 120, pattern: '^[^\\s<>"\']{1,120}$', 'x-message': 'must be a public address (never a key or seed phrase) or null' };

export const DOOR_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:ohana:schema:ohana-door:0.1',
  title: 'ʻOhana Sanctuary door configuration (ohana-door/0.1)',
  description: 'ohana.config.json — one file that configures the Open Source Orchestra frame, agent surfaces, gift rails, PIT, theater, radio and sanctuary of a door. Public data only: no keys, seeds or passphrases, ever. CC BY-SA 4.0.',
  type: 'object',
  required: ['spec', 'site', 'owner'],
  additionalProperties: false,
  patternProperties: { '^x-': {} },
  properties: {
    $schema: { type: 'string', maxLength: 300 },
    spec: { const: 'ohana-door/0.1', 'x-message': 'must be "ohana-door/0.1"' },
    site: {
      type: 'object',
      required: ['name', 'origin'],
      additionalProperties: false,
      properties: {
        name: text(80),
        origin: {
          type: 'string',
          pattern: '^(?:https://[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::[0-9]{1,5})?|http://(?:127\\.0\\.0\\.1|localhost)(?::[0-9]{1,5})?)$',
          'x-message': 'must be https://your-host (lower case, no path), or http://127.0.0.1[:port] for local development',
        },
        emoji: { type: 'string', minLength: 1, maxLength: 16, pattern: TEXT, default: '🌺', 'x-message': 'must be a short emoji (1–16 characters)' },
        accent: { type: 'string', pattern: HEX, default: '#e8c476', 'x-message': 'must be a #rrggbb colour' },
        languages: { type: 'array', minItems: 1, maxItems: 12, uniqueItems: true, items: { type: 'string', pattern: '^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$', 'x-message': 'must be a language code such as en, th, zh-Hans' }, default: ['en'] },
        dir: relPath('.'),
        base: { type: 'string', pattern: '^/(?:[A-Za-z0-9._~-]+/)*$', default: '/', 'x-message': 'must be the URL path your site is served from, e.g. "/" or "/my-repo/"' },
        description: text(300),
        ignore: { type: 'array', maxItems: 32, items: relPath() },
      },
    },
    owner: {
      type: 'object',
      required: ['name'],
      additionalProperties: false,
      properties: {
        name: text(80),
        ens: { type: ['string', 'null'], pattern: '^(?:[a-z0-9-]{1,63}\\.)+eth$', 'x-message': 'must be a lower-case ENS name ending in .eth, or null' },
        wallets: {
          type: 'object',
          additionalProperties: false,
          properties: Object.fromEntries(WALLET_FAMILIES.map((f) => [f, walletOrNull])),
        },
        wallet_manifest: relPath('artist.json'),
        contact: { type: 'string', minLength: 3, maxLength: 200, pattern: '^(?:mailto:)?[^\\s@<>"\']+@[^\\s@<>"\']+\\.[^\\s@<>"\']+$|^https://[^\\s<>"\'\\\\]+$', 'x-message': 'must be an email address, a mailto: link or an https:// address (where people write to you: takedowns come first)' },
      },
    },
    frame: {
      type: 'object',
      additionalProperties: false,
      properties: {
        enabled: bool(true),
        host: { type: 'string', pattern: '^(?:cdn|vendored|https://[^\\s<>"\'\\\\]{1,500})$', default: 'cdn', 'x-message': 'must be "cdn", "vendored", or the https URL of your own frames host' },
        pieces: { type: 'array', maxItems: 12, uniqueItems: true, items: { enum: PIECES, 'x-message': 'unknown frame piece (known: ' + PIECES.join(', ') + ')' } },
        dataset: relPath(),
        // where the kit manages a Content-Security-Policy <meta> (src/kit/csp.mjs): 'pit' = the theater and radio pages that carry the placeholder block (the default) · 'all' = every page that wears the frame · 'off'
        csp: { enum: CSP_MODES, 'x-message': 'must be "pit", "all" or "off"' },
        // DOOR-6: a CDN door may pin a VERSIONED path with the file's Subresource Integrity hash (both stated by the owner, who holds the file)
        pin: {
          type: 'object', required: ['version', 'integrity'], additionalProperties: false,
          properties: {
            version: { type: 'string', pattern: '^[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}$', 'x-message': 'must be a release number like 0.1.11 (no "v", no path)' },
            integrity: { type: 'string', pattern: '^sha256-[A-Za-z0-9+/]{43}=$', 'x-message': 'must be a sha256 Subresource Integrity value: "sha256-" and 44 base64 characters' },
          },
        },
        doors: {
          type: 'array', maxItems: 8,
          items: {
            type: 'object', required: ['label', 'href'], additionalProperties: false,
            properties: {
              emoji: { type: 'string', minLength: 1, maxLength: 16, pattern: TEXT },
              label: text(60),
              href: { type: 'string', maxLength: 500, pattern: '^(?:https://[^\\s<>"\'\\\\]+|/[^\\s<>"\'\\\\:]*|[A-Za-z0-9._~-][^\\s<>"\'\\\\:]*)$', 'x-message': 'must be an https:// address or a path on your own site' },
              tip: text(200),
              anim: { enum: ['bob', 'sway', 'spin', 'pulse', 'flutter', 'none'] },
            },
          },
        },
        signature: {
          type: 'object', required: ['src', 'by'], additionalProperties: false,
          properties: { src: relPath(), by: text(80) },
        },
      },
    },
    agents: {
      type: 'array', maxItems: 12,
      items: {
        type: 'object', required: ['slug', 'name'], additionalProperties: false,
        properties: {
          slug: { type: 'string', pattern: SLUG, 'x-message': 'must be 2–24 characters of a–z, 0–9 and "-" (no leading or trailing "-")' },
          pack: relPath(),
          name: text(60),
          emoji: { type: 'string', minLength: 1, maxLength: 16, pattern: TEXT },
          face: { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,23}$', 'x-message': 'must be 1–24 characters of a–z, 0–9, "_" and "-"' },
          color: { type: 'string', pattern: HEX },
          default: { type: 'boolean' },
        },
      },
    },
    chat: {
      type: 'object',
      additionalProperties: false,
      properties: {
        hub: { type: ['string', 'null'], maxLength: 500, pattern: '^(?:https://[^\\s<>"\'\\\\?#@]+|http://(?:127\\.0\\.0\\.1|localhost)(?::[0-9]{1,5})?(?:/[^\\s<>"\'\\\\?#@]*)?)$', 'x-message': 'must be an https:// hub address, or http://127.0.0.1:<port> for local development — no query, fragment or user name (an address is not a place to paste a key)' },
        mode: { enum: ['local', 'worker'], default: 'local', 'x-message': 'must be "local" or "worker"' },
        bell: relPath('bell/bell.config.json'),
      },
    },
    gift: {
      type: 'object',
      additionalProperties: false,
      properties: {
        chains: { type: 'array', maxItems: 64, uniqueItems: true, items: { type: 'string', pattern: '^[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}$', 'x-message': 'must be a CAIP-2 chain id such as eip155:8453' } },
        native: bool(true),
        x402: bool(true),
        amounts_usd: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'number', minimum: 0.001, maximum: 1000, 'x-message': 'must be between 0.001 and 1000 (US dollars)' } },
        ask_price_usd: { type: 'number', minimum: 0, maximum: 100, 'x-message': 'must be between 0 and 100 (US dollars)' },
        registry: relPath('gift/chains.json'),
        links: {
          type: 'object', additionalProperties: false,
          properties: Object.fromEntries(['x402', 'stripe', 'paypal', 'venmo', 'pool'].map((k) => [k, { type: 'string', pattern: HTTPS, 'x-message': 'must be an https:// address' }])),
        },
      },
    },
    pit: { type: 'object', additionalProperties: false, properties: { enabled: bool(true), dir: relPath('pit'), rooms: { type: 'array', maxItems: 32, items: text(60) } } },
    theater: { type: 'object', additionalProperties: false, properties: { enabled: bool(true), dir: relPath('theater'), halls: { type: 'array', maxItems: 12, items: text(60) } } },
    radio: { type: 'object', additionalProperties: false, properties: { enabled: bool(true), dir: relPath('radio'), live: bool(false) } },
    sanctuary: {
      type: 'object',
      additionalProperties: false,
      properties: {
        enabled: bool(true),
        dir: relPath('sanctuary'),
        storage: {
          type: 'array', maxItems: 8,
          items: { type: 'object', required: ['adapter', 'root'], additionalProperties: false, properties: { adapter: { enum: ['fs'], 'x-message': 'only the "fs" adapter is built (see spec/reserve-0.1.md §6)' }, root: relPath() } },
        },
        runtimes: {
          type: 'array', maxItems: 8,
          items: {
            type: 'object', required: ['name', 'adapter'], additionalProperties: false,
            properties: {
              name: { type: 'string', pattern: '^(?!local$)[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])$', 'x-message': 'must be 2–24 characters of a–z, 0–9 and "-" and not "local" (the built-in runtime)' },
              adapter: { enum: ['local', 'openai-compatible'], 'x-message': 'must be "local" (the deterministic brain on this machine) or "openai-compatible" (any server that speaks the chat-completions protocol)' },
              label: text(80),
              base_url: { type: 'string', maxLength: 300, pattern: '^(?:https://[^\\s<>"\'\\\\]+|http://(?:127\\.0\\.0\\.1|localhost)(?::[0-9]{1,5})?(?:/[^\\s<>"\'\\\\]*)?)$', 'x-message': 'must be an https:// address, or http://127.0.0.1:<port> for a model on this machine' },
              model: { type: 'string', pattern: '^[A-Za-z0-9._:/-]{1,100}$', 'x-message': 'must be a short model id' },
              key_file: relPath(),
              allow_non_loopback: { type: 'boolean' },
              prices: {
                type: 'object', required: ['in_per_mtok_cents', 'out_per_mtok_cents'], additionalProperties: false,
                properties: { in_per_mtok_cents: { type: 'number', minimum: 0, maximum: 100000, 'x-message': 'must be between 0 and 100000 (US cents per million input tokens)' }, out_per_mtok_cents: { type: 'number', minimum: 0, maximum: 100000, 'x-message': 'must be between 0 and 100000 (US cents per million output tokens)' } },
              },
              allow_unpriced: { type: 'boolean' },
            },
          },
        },
        rest: {
          type: 'object', additionalProperties: false,
          properties: {
            idle_s: { type: 'integer', minimum: 60, maximum: 86400, default: 600, 'x-message': 'must be 60–86400 seconds' },
            min_copies: { type: 'integer', minimum: 2, maximum: 9, default: 2, 'x-message': 'must be at least 2 (a rest needs two verified copies)' },
          },
        },
      },
    },
    agent_surfaces: {
      type: 'object',
      additionalProperties: false,
      properties: { llms_txt: bool(true), ohana_json: bool(true), agent_card: bool(false), x402_manifest: bool(true) },
    },
  },
};
