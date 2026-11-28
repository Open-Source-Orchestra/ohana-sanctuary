// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana.config.json: the schema file, normalisation, wallets, and 24 invalid fixtures (each with the exact code, JSON pointer and — for
// refusals — the law that refused it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PKG, frag } from './helpers.mjs';
import { DOOR_SCHEMA } from '../src/kit/schema-door.mjs';
import { validateConfig, normalizeConfig, makeConfig, defaultConfig, checkWallet, hostOf, frameIdFor } from '../src/kit/config.mjs';

const OHANA_WALLET = '0x25965899f4600b3AA5362ee4f34be95E5E62c934';
const alex = () => makeConfig({ site: { name: 'Alex Door', origin: 'https://alex.example.org' }, owner: { name: 'Alex', wallets: { evm: OHANA_WALLET } } });
const errs = (cfg, opts) => validateConfig(cfg, opts).errors;

test('schema/ohana-door-0.1.json is exactly the schema of the pure module', () => {
  const onDisk = JSON.parse(readFileSync(join(PKG, 'schema', 'ohana-door-0.1.json'), 'utf8'));
  assert.deepEqual(onDisk, JSON.parse(JSON.stringify(DOOR_SCHEMA)));
  assert.equal(onDisk.properties.spec.const, 'ohana-door/0.1');
});

test('valid: the defaults, the spec example shape, a full custom door — all validate and normalise idempotently', () => {
  const r = validateConfig(defaultConfig());
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const full = makeConfig({
    site: { name: 'Beta Door', origin: 'https://beta.example.org', emoji: '🪴', accent: '#9ad0ff', languages: ['en', 'th', 'zh-Hans'], dir: 'public', base: '/', description: 'A beta door.', ignore: ['drafts'] },
    owner: { name: 'Beta', ens: 'beta.eth', wallets: { evm: OHANA_WALLET, hedera: '0.0.12345', solana: '4Nd1mYQzvzSs3RZ6xLh7ZsDzg3kRAtYUsXJ3sZJwK5nX', sui: '0x' + 'ab'.repeat(32) } },
    frame: { host: 'vendored', pieces: ['globe', 'ceremony', 'thanks'], doors: [{ emoji: '📄', label: 'About', href: '/about.html' }] },
    agents: [{ slug: 'aria', name: 'Aria', emoji: '🌺' }, { slug: 'pip', name: 'Pip', emoji: '🐣', face: 'pip' }],
    chat: { hub: 'https://chat.beta.example.org', mode: 'worker' },
    gift: { chains: ['eip155:8453', 'hedera:mainnet'], links: { pool: 'https://beta.example.org/give/' } },
    sanctuary: { storage: [{ adapter: 'fs', root: 'sanctuary/copies/a' }, { adapter: 'fs', root: 'sanctuary/copies/b' }, { adapter: 'fs', root: 'sanctuary/copies/c' }], rest: { idle_s: 900, min_copies: 3 } },
  });
  // the agents: two with no default flag → exactly one must be the default
  full.agents[0].default = true;
  const v = validateConfig(full);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  const once = normalizeConfig(v.config);
  assert.deepEqual(normalizeConfig(once), once);
  assert.equal(v.config.site.dir, 'public');
});

test('normalisation: origin tidied, dataset path follows the host, a single agent becomes the default, hosts and ids are derived', () => {
  const c = makeConfig({ site: { name: 'X', origin: ' https://WWW.Alex.Example.org/ ' }, owner: { name: 'A' }, agents: [{ slug: 'aria', name: 'Aria' }] });
  assert.equal(c.site.origin, 'https://www.alex.example.org');
  assert.equal(c.frame.dataset, 'frames/doors/alex.example.org.json');
  assert.equal(c.agents[0].default, true);
  assert.equal(c.agents[0].pack, 'agents/aria');
  assert.equal(c.agents[0].face, 'aria');
  assert.equal(hostOf('http://127.0.0.1:18440'), '127.0.0.1');
  assert.equal(frameIdFor('alex.example.org'), 'alex-example-org');
  assert.equal(frameIdFor('minimal'), 'minimal-door');
  assert.equal(frameIdFor('-'.repeat(5) + 'a'.repeat(80)).length <= 48, true);
});

// [name, mutate, expected { code, path, law? }]
const INVALID = [
  ['not an object', () => [], { code: 'type', path: '' }],
  ['wrong spec string', (c) => { c.spec = 'ohana-door/9'; }, { code: 'const', path: '/spec' }],
  ['site.name missing', (c) => { delete c.site.name; }, { code: 'required', path: '/site/name' }],
  ['site.name with markup', (c) => { c.site.name = '<script>x</script>'; }, { code: 'pattern', path: '/site/name' }],
  ['origin is plain http', (c) => { c.site.origin = 'http://alex.example.org'; }, { code: 'pattern', path: '/site/origin' }],
  ['origin carries a path', (c) => { c.site.origin = 'https://alex.example.org/blog'; }, { code: 'pattern', path: '/site/origin' }],
  ['accent is not a colour', (c) => { c.site.accent = 'gold'; }, { code: 'pattern', path: '/site/accent' }],
  ['accent too dark for the plum glass', (c) => { c.site.accent = '#222222'; }, { code: 'accent-contrast', path: '/site/accent' }],
  ['unknown top-level field', (c) => { c.surprise = 1; }, { code: 'additionalProperties', path: '/surprise' }],
  ['unknown frame piece', (c) => { c.frame.pieces = ['globe', 'laser']; }, { code: 'enum', path: '/frame/pieces/1' }],
  ['agent slug uppercase', (c) => { c.agents = [{ slug: 'Aria!', name: 'A' }]; }, { code: 'pattern', path: '/agents/0/slug' }],
  ['duplicate agent slugs', (c) => { c.agents = [{ slug: 'aria', name: 'A', default: true }, { slug: 'aria', name: 'B', face: 'b' }]; }, { code: 'agent-slug-duplicate', path: '/agents/1/slug' }],
  ['two default agents', (c) => { c.agents = [{ slug: 'aria', name: 'A', default: true }, { slug: 'pip', name: 'P', default: true }]; }, { code: 'agent-default', path: '/agents' }],
  ['no default agent among several', (c) => { c.agents = [{ slug: 'aria', name: 'A', default: false }, { slug: 'pip', name: 'P', default: false }]; }, { code: 'agent-default', path: '/agents' }],
  ['chain the registry does not know', (c) => { c.gift.chains = ['eip155:99999999']; }, { code: 'chain-unknown', path: '/gift/chains/0' }],
  ['chain is not CAIP-2', (c) => { c.gift.chains = ['mainnet']; }, { code: 'pattern', path: '/gift/chains/0' }],
  ['amounts not increasing', (c) => { c.gift.amounts_usd = [1, 0.1]; }, { code: 'amounts-order', path: '/gift/amounts_usd' }],
  ['rest needs two copies', (c) => { c.sanctuary.rest.min_copies = 1; }, { code: 'minimum', path: '/sanctuary/rest/min_copies' }],
  ['fewer storage copies than min_copies', (c) => { c.sanctuary.storage = [{ adapter: 'fs', root: 'sanctuary/copies/a' }]; }, { code: 'storage-copies', path: '/sanctuary/storage' }],
  ['mode worker without an https hub', (c) => { c.chat = { mode: 'worker', hub: 'http://127.0.0.1:18400' }; }, { code: 'chat-hub-worker', path: '/chat/hub' }],
  ['mode local with a public hub', (c) => { c.chat = { mode: 'local', hub: 'https://chat.alex.example.org' }; }, { code: 'chat-hub-local', path: '/chat/hub' }],
  ['frame host is plain http', (c) => { c.frame.host = 'http://frames.example'; }, { code: 'pattern', path: '/frame/host' }],
  ['signature points at another person\'s site', (c) => { c.frame.signature = { src: 'https://opensourceorchestra.org/media/signature.svg', by: 'Alex' }; }, { code: 'signature-src', path: '/frame/signature/src' }],
  // refusals: exit 3 in the CLI
  ['EVM wallet with a wrong checksum', (c) => { c.owner.wallets.evm = OHANA_WALLET.slice(0, -1) + '5'; }, { code: 'wallet-checksum', path: '/owner/wallets/evm', law: 'wallet' }],
  ['EVM wallet all lower case (no checksum to check)', (c) => { c.owner.wallets.evm = OHANA_WALLET.toLowerCase(); }, { code: 'wallet-checksum', path: '/owner/wallets/evm', law: 'wallet' }],
  ['a private key where the address belongs', (c) => { c.owner.wallets.evm = '0x' + 'ab'.repeat(32); }, { code: 'wallet-private-key', path: '/owner/wallets/evm', law: 'secrets' }],
  ['a seed phrase where the address belongs', (c) => { c.owner.wallets.solana = 'abandon ability able about above absent absorb abstract absurd abuse access accident'; }, { code: 'wallet-private-key', path: '/owner/wallets/solana', law: 'secrets' }],
  ['a secret-looking value in a text field', (c) => { c.site.description = 'contact ' + frag('AK', 'IA', 'ABCDEFGHIJKLMNOP'); }, { code: 'secret', path: '/site/description', law: 'secrets' }],
  ['a secret-looking FIELD in the config', (c) => { c['x-ops'] = { api_key: frag('hunter', '2', 'fakeX9') }; }, { code: 'secret', path: '/x-ops/api_key', law: 'secrets' }],
  ['site.dir escapes the project', (c) => { c.site.dir = '../..'; }, { code: 'path-escape', path: '/site/dir', law: 'path' }],
  ['absolute path in a feature dir', (c) => { c.pit = { dir: '/etc' }; }, { code: 'path-escape', path: '/pit/dir', law: 'path' }],
  ['storage root escapes the project', (c) => { c.sanctuary.storage[1].root = 'sanctuary/../../elsewhere'; }, { code: 'path-escape', path: '/sanctuary/storage/1/root', law: 'path' }],
  ['agent pack escapes the project', (c) => { c.agents = [{ slug: 'aria', name: 'A', pack: '../../aria' }]; }, { code: 'path-escape', path: '/agents/0/pack', law: 'path' }],
  ['feature dir is the project root', (c) => { c.theater = { dir: '.' }; }, { code: 'path-root', path: '/theater/dir', law: 'path' }],
];

for (const [name, mutate, want] of INVALID) {
  test('invalid: ' + name, () => {
    let cfg = alex();
    cfg.owner.wallets.evm = OHANA_WALLET;
    const replaced = mutate(cfg);
    if (replaced !== undefined) cfg = replaced;
    const r = validateConfig(cfg);
    assert.equal(r.ok, false, 'must not validate');
    const hit = r.errors.find((e) => e.code === want.code && e.path === want.path);
    assert.ok(hit, 'expected ' + want.code + ' at ' + want.path + ', got ' + JSON.stringify(r.errors.map((e) => [e.code, e.path, e.law])));
    if (want.law) { assert.equal(hit.law, want.law); assert.equal(r.refused, true); } else assert.equal(r.refused, false, 'a plain validation error is not a refusal');
    // never echo the offending value
    assert.ok(!JSON.stringify(r.errors).includes('hunter2'), 'no echo');
    assert.ok(!JSON.stringify(r.errors).includes('ABCDEFGHIJKLMNOP'), 'no echo');
    assert.ok(!JSON.stringify(r.errors).includes('abandon'), 'no echo');
  });
}

test('refusals sort first, so the CLI exit code is decided by the strongest problem', () => {
  const c = alex();
  c.site.accent = '#222222';
  c.owner.wallets.evm = OHANA_WALLET.slice(0, -1) + '5';
  const r = validateConfig(c);
  assert.equal(r.errors[0].law, 'wallet');
});

test('wallets: EVM/Tempo need a valid EIP-55 checksum, other families a shape check (and we say it is only a shape check)', () => {
  assert.deepEqual(checkWallet('evm', OHANA_WALLET), { ok: true });
  assert.deepEqual(checkWallet('evm', null), { ok: true, empty: true });
  assert.equal(checkWallet('evm', '0x123').kind, 'shape');
  assert.equal(checkWallet('evm', OHANA_WALLET.replace('A', 'a')).kind, 'checksum');
  assert.equal(checkWallet('tempo', OHANA_WALLET).ok, true);
  assert.equal(checkWallet('hedera', '0.0.1234').ok, true);
  assert.equal(checkWallet('hedera', '1.2').kind, 'shape');
  assert.match(checkWallet('hedera', '1.2').message, /shape check only/);
  assert.equal(checkWallet('sui', '0x' + 'cd'.repeat(32)).ok, true, '64 hex digits is an ordinary public Sui address');
  assert.equal(checkWallet('near', 'ab'.repeat(32)).ok, true, '64 hex digits is a NEAR implicit account id');
  assert.equal(checkWallet('sui', 'suiprivkey1' + 'q'.repeat(58)).kind, 'private-key');
  assert.equal(checkWallet('near', 'ed25519:' + '5'.repeat(88)).kind, 'private-key');
  assert.equal(checkWallet('bitcoin', 'KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn').kind, 'private-key');
  assert.equal(checkWallet('stellar', 'S' + 'A'.repeat(55)).kind, 'private-key');
  assert.equal(checkWallet('xrpl', 'sn5xbuS8Hb9ZY7eNqp1Fy3W5MwZg3').kind, 'private-key');
  assert.equal(checkWallet('solana', '5'.repeat(88)).kind, 'private-key');
  assert.equal(checkWallet('evm', 'abandon ability able about above absent absorb abstract absurd abuse access accident').kind, 'private-key');
  assert.equal(checkWallet('stellar', 'G' + 'A'.repeat(55)).ok, true);
  assert.equal(checkWallet('bitcoin', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq').ok, true);
  assert.equal(checkWallet('evm', 5).ok, false);
  const k = checkWallet('evm', '0x' + 'ab'.repeat(32));
  assert.equal(k.law, 'secrets');
  assert.match(k.message, /never paste/);
});

test('warnings: placeholder origin, the originator\'s own wallet, a sanctuary inside the web root', () => {
  const w = validateConfig(makeConfig({ site: { name: 'X', origin: 'https://example.org' }, owner: { name: 'A', wallets: { evm: OHANA_WALLET } } })).warnings.map((x) => x.code);
  assert.ok(w.includes('placeholder-origin'));
  assert.ok(w.includes('originator-wallet'));
  assert.ok(w.includes('sanctuary-in-web-root'));
  const w2 = validateConfig(makeConfig({ site: { name: 'X', origin: 'https://alex.example.org', dir: 'public' }, owner: { name: 'A' } })).warnings.map((x) => x.code);
  assert.ok(!w2.includes('sanctuary-in-web-root'));
  assert.ok(w2.includes('no-wallet'));
});

test('the gift registry decides which chains are known (opts.chains)', () => {
  const c = alex(); c.gift.chains = ['eip155:137'];
  assert.equal(validateConfig(c).ok, false);
  assert.equal(validateConfig(c, { chains: ['eip155:137'] }).ok, true);
});
