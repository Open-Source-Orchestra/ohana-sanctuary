// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// ohana gift config | verify | sign — the door's gift rail, wired to packages/gift-rail.
//   sign    prints the five-line statement the OWNER signs OFFLINE (fork-wallet/0.1); with --signature-file it writes artist.json — after verifying it.
//           The kit never holds a key, never asks for one, and never types an address for the owner.
//   config  writes gift/chains.json (the door's slice of the registry), gift/index.html + the browser card (gift/rail.js …), and — only when
//           artist.json verifies for THIS origin — x402-bless.json and the rails in .well-known/ohana.json. Then the frame's 🌊 door becomes a
//           plain link to gift/ (law L21: the frame's own gift card is never used on a fork).
//   verify  re-checks all of it offline: the registry slice, the owner's signature, accepts[] ⊆ registry, payTo = the signer, no originator rail.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFlags, usage, refuse, CliError } from '../args.mjs';
import { loadProject, packageDir } from '../io.mjs';
import { requireProject, resolveRoot, refresh, failFromBuild, registryChains } from '../project.mjs';
import { validateConfig, webPath } from '../../kit/config.mjs';
import { slugify } from '../../kit/agents.mjs';
import { urlOf } from '../../kit/surfaces.mjs';
import { l21ScanText, ownerListed } from '../../kit/l21.mjs';
import { normalizeRel, relative, dirname as kdir } from '../../kit/path.mjs';
import { EXIT, CREDIT_LINE } from '../../kit/constants.mjs';

const SPEC = { bool: ['dry-run', 'check', 'help'], string: ['dir', 'signed-at', 'artist', 'signature-file'], alias: { '-h': 'help', '-C': 'dir' } };
const SRC = () => join(packageDir(), '..', 'gift-rail', 'src');
const FRIENDS_SRC = () => join(packageDir(), '..', 'wallet-friends');
// the wallet-friends files rail.js imports from `friends.base` (packages/wallet-friends, 5 Dec 2026): drawings, the picker, the lessons, the fox, the
// not-affiliated NOTICE. Copied verbatim beside the card so the page makes no request off its own origin. The manifest maps rdns → drawing and holds no
// address (law L21: payees come from the owner's gift config, never from here); a forker extends it by editing gift/friends/friends.json + src/art.mjs.
export const FRIENDS_FILES = Object.freeze(['friends.json', 'NOTICE', 'src/picker.mjs', 'src/friends.mjs', 'src/teach.mjs', 'src/art.mjs', 'src/lessons.json', 'art/jokufr/fox.js', 'art/jokufr/fox.css']);
export const haveFriends = () => existsSync(join(FRIENDS_SRC(), 'friends.json'));
/** The wallet-friends copy a door carries, verbatim, as Map<'friends/<rel>', text>; empty when the package is not built. */
export function friendsBundle() {
  const out = new Map();
  if (!haveFriends()) return out;
  for (const rel of FRIENDS_FILES) out.set('friends/' + rel, readFileSync(join(FRIENDS_SRC(), rel), 'utf8'));
  return out;
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function loadGiftRail() {
  const u = (f) => import(pathToFileURL(join(SRC(), f)).href);
  const [wallets, manifest, registry, node] = await Promise.all([u('wallets.mjs'), u('manifest.mjs'), u('registry.mjs'), u('registry-node.mjs')]);
  return { wallets, manifest, registry, node };
}

/** rail.js and every module it can load (the card imports its core at the first tap), verbatim, as Map<name, text>. */
export function railBundle() {
  const out = new Map();
  const visit = (name) => {
    if (out.has(name)) return;
    const text = readFileSync(join(SRC(), name), 'utf8');
    out.set(name, text);
    // relative imports may sit in a subfolder (src/swap/*.mjs since 5 Dec 2026) and point back up (`../address.mjs`): resolve each one against the importing file
    for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.\.?\/[A-Za-z0-9_./-]+\.(?:mjs|js))['"]/g)) visit(posix.normalize(posix.join(posix.dirname(name), m[1])));
  };
  visit('rail.js');
  return out;
}

export function giftPage(cfg) {
  const wm = normalizeRel(cfg.owner.wallet_manifest);
  const toManifest = relative('gift', wm);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Give · ${esc(cfg.site.name)}</title>
<style>
  body { margin: 0; background: #f7f3ec; color: #2a2233; font: 17px/1.65 Georgia, "Times New Roman", serif; }
  main { max-width: 38rem; margin: 0 auto; padding: 2.5rem 1rem 4rem; }
  h1 { font-size: 1.9rem; line-height: 1.2; margin: 0 0 .5rem; }
  a { color: #7a2f6b; }
  button { min-height: 44px; padding: 8px 18px; font: inherit; background: #2a2233; color: #f7f3ec; border: 0; border-radius: 10px; cursor: pointer; }
  footer { margin-top: 2.5rem; font-size: .85rem; color: #5d5468; }
</style>
</head>
<body>
<main>
  <h1>Give to ${esc(cfg.owner.name)}</h1>
  <p>Gifts go straight from your wallet to ${esc(cfg.owner.name)}'s own wallet. Nobody in between holds anything, and nothing is stored about you. Nothing connects until you press the button.</p>
  <p><button id="give" type="button">Give</button></p>
  <noscript><p>This page needs JavaScript to open the card. The owner's wallet manifest is at <a href="${esc(toManifest)}">${esc(wm)}</a>.</p></noscript>
  <p><a href="${esc(cfg.site.base)}">Back to ${esc(cfg.site.name)}</a></p>
  <footer>${esc(CREDIT_LINE)}</footer>
</main>
<script type="module">
  import { mount } from './rail.js';
  const here = new URL('.', location.href);
  mount({ registryUrl: new URL('chains.json', here).href, walletsUrl: new URL(${JSON.stringify(toManifest)}, here).href, anchor: '#give'${haveFriends() ? ', friends: { base: new URL(\'friends/\', here).href } /* every wallet with its friend: loaded when the visitor taps Give, from this door\'s own copy */' : ''} });
</script>
</body>
</html>
`;
}

async function context(ctx, flags) {
  const root = resolveRoot(ctx, flags.dir);
  const raw = requireProject(root);
  const v = validateConfig(raw, { chains: registryChains() });
  if (!v.ok) failFromBuild(v);
  return { root, raw, cfg: v.config, snapshot: loadProject(root), W: (p) => webPath(v.config, p) };
}

function readManifest(snapshot, path) {
  const t = snapshot.files.get(path);
  if (t === undefined) return { state: 'absent' };
  try { return { state: 'present', manifest: JSON.parse(t) }; } catch (e) { return { state: 'broken' }; }
}

export async function giftConfig(argv, ctx) {
  const { flags } = parseFlags(argv, SPEC);
  const { root, raw, cfg, snapshot, W } = await context(ctx, flags);
  const G = await loadGiftRail().catch(() => { throw new CliError(EXIT.USAGE, 'package gift-rail is not built yet — `ohana gift` needs it'); });
  const registry = G.node.loadRegistry();
  let slice;
  try { slice = G.registry.sliceRegistry(registry, cfg.gift.chains); } catch (e) { throw usage(String(e.message)); }
  const extra = new Map();
  const notes = [];
  extra.set(W('gift/chains.json'), JSON.stringify(slice, null, 2) + '\n');
  extra.set(W('gift/index.html'), giftPage(cfg));
  for (const [name, text] of railBundle()) extra.set(W('gift/' + name), text);
  for (const [name, text] of friendsBundle()) extra.set(W('gift/' + name), text);
  const facts = {};
  const mpath = W(normalizeRel(cfg.owner.wallet_manifest));
  const m = readManifest(snapshot, mpath);
  if (m.state === 'absent') notes.push('awaiting the owner\'s signed wallet manifest (' + mpath + '): run `ohana gift sign` — until then the gift page says "awaiting the owner\'s wallet", no x402 manifest is written and no rail is claimed');
  else {
    const v = m.state === 'broken' ? { ok: false, reasons: ['malformed'] } : G.wallets.verifyOwnerManifest(m.manifest, { origin: cfg.site.origin });
    if (!v.ok) throw refuse(mpath + ' did not verify for ' + cfg.site.origin + ' (' + v.reasons.join(', ') + ') — no payment manifest is written from an unverified wallet; nothing was changed');
    const recipients = G.wallets.resolveRecipients(v);
    const url = urlOf(cfg, 'x402-bless.json');
    const bless = G.manifest.buildX402Bless(slice, recipients, { resource: { url, description: 'A gift to ' + cfg.owner.name } });
    extra.set(W('x402-bless.json'), JSON.stringify(bless, null, 2) + '\n');
    const r = G.manifest.buildRails(slice, recipients);
    facts.rails = { x402: r.x402, direct: r.direct, hand: r.hand };
    notes.push('x402-bless.json: ' + bless.accepts.length + ' accepts[] entr' + (bless.accepts.length === 1 ? 'y' : 'ies') + ' from the registry, payable only to the address ' + cfg.owner.name + ' signed');
  }
  return refresh(ctx, root, raw, { extra, facts, flags, verb: 'gift config', notes });
}

export async function giftSign(argv, ctx) {
  const { flags } = parseFlags(argv, SPEC);
  const { root, raw, cfg, snapshot, W } = await context(ctx, flags);
  const G = await loadGiftRail().catch(() => { throw new CliError(EXIT.USAGE, 'package gift-rail is not built yet — `ohana gift` needs it'); });
  const evm = cfg.owner.wallets.evm;
  if (!evm) throw usage('set owner.wallets.evm (your PUBLIC address) in ohana.config.json first — the kit never asks for a key');
  const signedAt = flags['signed-at'] || new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  let statement;
  try { statement = G.wallets.canonicalStatement({ artist: flags.artist || cfg.owner.name, origin: cfg.site.origin, evm, signedAt }); } catch (e) { throw usage(String(e.message)); }
  if (!flags['signature-file']) {
    ctx.line('Sign exactly these five lines with your wallet\'s "sign message" (personal_sign, EIP-191) — on your own device. The kit never sees a key.');
    ctx.line('');
    ctx.line(statement);
    ctx.line('');
    ctx.line('Then save the 0x… signature in a file and run:');
    ctx.line('  ohana gift sign --signed-at ' + signedAt + (flags.artist ? ' --artist ' + JSON.stringify(flags.artist) : '') + ' --signature-file <file>');
    return EXIT.OK;
  }
  let sig;
  try { sig = (flags['signature-file'] === '-' ? readFileSync(0, 'utf8') : readFileSync(resolve(ctx.cwd, flags['signature-file']), 'utf8')).trim(); } catch (e) { throw usage('cannot read the signature file'); }
  const wallets = { evm };
  for (const [k, w] of Object.entries(cfg.owner.wallets)) if (k !== 'evm' && w) wallets[k] = w;
  const artist = flags.artist || cfg.owner.name;
  const manifest = { protocol: 'fork-wallet/0.1', artist, slug: slugify(artist, 'owner'), origin: cfg.site.origin, wallets, statement, signature: sig, scheme: 'eip191' };
  const v = G.wallets.verifyOwnerManifest(manifest, { origin: cfg.site.origin });
  if (!v.ok) throw refuse('that signature does not verify for ' + cfg.site.origin + ' and ' + evm.slice(0, 8) + '… (' + v.reasons.join(', ') + ') — nothing was written. Check that --signed-at and --artist are exactly what was signed.');
  const extra = new Map([[W(normalizeRel(cfg.owner.wallet_manifest)), JSON.stringify(manifest, null, 2) + '\n']]);
  return refresh(ctx, root, raw, { extra, flags, verb: 'gift sign', notes: ['artist.json verified: signed by the owner of ' + evm.slice(0, 8) + '… for ' + cfg.site.origin + ' — run `ohana gift config` to publish the rails'] });
}

export async function giftVerify(argv, ctx) {
  const { flags } = parseFlags(argv, SPEC);
  const { cfg, snapshot, W } = await context(ctx, flags);
  const G = await loadGiftRail().catch(() => { throw new CliError(EXIT.USAGE, 'package gift-rail is not built yet — `ohana gift` needs it'); });
  const res = [];
  const R = (id, status, message, exit = 1) => res.push({ id, status, message, exit: status === 'fail' ? exit : 0 });
  const registry = G.node.loadRegistry();
  // 1 · the registry slice
  const st = snapshot.files.get(W('gift/chains.json'));
  if (st === undefined) R('gift.registry', 'fail', 'gift/chains.json is missing — run `ohana gift config`');
  else {
    const want = JSON.stringify(G.registry.sliceRegistry(registry, cfg.gift.chains));
    let have = null; try { have = JSON.stringify(JSON.parse(st)); } catch (e) { have = null; }
    R('gift.registry', have === want ? 'pass' : 'fail', have === want ? 'the slice equals the registry for the configured chains' : 'gift/chains.json differs from the registry — run `ohana gift config`');
  }
  // 2 · the owner's signature
  const mpath = W(normalizeRel(cfg.owner.wallet_manifest));
  const m = readManifest(snapshot, mpath);
  let verified = null;
  if (m.state === 'absent') R('gift.wallet', 'fail', mpath + ' is missing — awaiting the owner\'s signature (`ohana gift sign`)');
  else {
    const v = m.state === 'broken' ? { ok: false, reasons: ['malformed'] } : G.wallets.verifyOwnerManifest(m.manifest, { origin: cfg.site.origin });
    if (!v.ok) R('gift.wallet', 'fail', mpath + ' does not verify for ' + cfg.site.origin + ' (' + v.reasons.join(', ') + ')', 3);
    else if (cfg.owner.wallets.evm && v.evm !== cfg.owner.wallets.evm) R('gift.wallet', 'fail', 'the signed address differs from owner.wallets.evm in the configuration', 3);
    else { verified = v; R('gift.wallet', 'pass', 'signed by the owner of ' + v.evm.slice(0, 8) + '… for ' + v.origin); }
  }
  // 3 · x402-bless.json ⊆ registry, payable only to the signer
  const xt = snapshot.files.get(W('x402-bless.json'));
  if (xt !== undefined) {
    let x = null; try { x = JSON.parse(xt); } catch (e) { x = null; }
    const bad = [];
    if (!x || !Array.isArray(x.accepts)) bad.push('not a valid x402-bless.json');
    else {
      for (const v of G.manifest.acceptsViolations(x.accepts, registry)) bad.push(v);
      if (!verified) bad.push('there is no verified owner, so no entry may be payable');
      else for (const a of x.accepts) if (String(a.payTo).toLowerCase() !== verified.evm.toLowerCase()) { bad.push('an accepts[] entry pays someone other than the signer'); break; }
    }
    R('gift.x402', bad.length ? 'fail' : 'pass', bad.length ? bad.length + ' problem(s): ' + bad.slice(0, 3).join('; ') : 'accepts[] ⊆ registry, every payTo is the signer', bad.some((b) => /signer|verified/.test(b)) ? 3 : 1);
  } else R('gift.x402', 'skip', 'no x402-bless.json yet');
  // 4 · the browser card is the unmodified one; nothing of the originator
  const bundle = new Map([...railBundle(), ...friendsBundle()]);
  const stale = [...bundle].filter(([n, t]) => snapshot.files.get(W('gift/' + n)) !== t).map(([n]) => n);
  R('gift.card', snapshot.files.has(W('gift/index.html')) && !stale.length ? 'pass' : 'fail', snapshot.files.has(W('gift/index.html')) ? (stale.length ? 'gift/' + stale.join(', gift/') + ' differ from the gift-rail release — run `ohana gift config`' : 'gift/index.html and the card are in place, unmodified') : 'gift/index.html is missing — run `ohana gift config`');
  const listed = ownerListed(cfg);
  const leaks = [];
  for (const [p, t] of snapshot.files) if ((p.startsWith(W('gift') + '/') || p === W('x402-bless.json') || p === mpath) && l21ScanText(t, listed).length) leaks.push(p);
  R('gift.l21', leaks.length ? 'fail' : 'pass', leaks.length ? 'the originator\'s wallet/ENS/rails appear in ' + leaks.join(', ') : 'no originator wallet, ENS or rail in any gift file (law L21)', 3);
  const exit = res.some((r) => r.status === 'fail' && r.exit === 3) ? 3 : res.some((r) => r.status === 'fail') ? 1 : 0;
  ctx.line(ctx.paint('bold', 'ohana gift verify'));
  for (const r of res) ctx.line(ctx.paint(r.status === 'pass' ? 'green' : r.status === 'fail' ? 'red' : 'dim', '[' + (r.status === 'fail' ? 'FAIL' : r.status) + ']') + ' ' + r.id + ' — ' + r.message);
  return exit;
}

export async function cmdGift(argv, ctx) {
  const [sub, ...rest] = argv;
  if (!sub || sub === '--help' || sub === '-h') { ctx.line(GIFT_HELP); return EXIT.OK; }
  if (sub === 'config') return giftConfig(rest, ctx);
  if (sub === 'sign') return giftSign(rest, ctx);
  if (sub === 'verify') return giftVerify(rest, ctx);
  throw usage('unknown gift command "' + sub + '" (try: config, verify, sign)');
}

export const GIFT_HELP = `ohana gift sign [--signed-at ISO] [--artist NAME] [--signature-file FILE|-] [-C dir]   print the statement the owner signs OFFLINE; with a signature file, verify it and write artist.json
ohana gift config [-C dir] [--dry-run|--check]                                          write gift/ (chains slice, page, card), x402-bless.json (only for a verified owner), and refresh the frame + surfaces
ohana gift verify [-C dir]                                                              re-check the slice, the signature, accepts[] ⊆ registry, payTo = signer, law L21 (exit 1 failed · 3 refused)
  The kit never holds a key and never types an address for the owner: only the owner's own signature makes an address payable.`;

void dirname; void kdir;
