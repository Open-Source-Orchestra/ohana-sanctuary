/* ── gift: the pennies-of-aloha card, v2 (PROPOSAL · gift-rail registry · hardened after PAʻA GIFT-1, 28 Nov 2026) ─────────────
 * The 🌊 gift door (`"gift": true`) keeps its href (SEO, middle-click, no-JS), but a TAP opens this card instead of navigating —
 * and the card now comes from the DATASET, not from the code:
 *   gift.wallets   URL of the door OWNER's signed artist.json (fork-wallet/0.1) — the ONLY source of the recipient
 *   gift.registry  URL of the gift-rail chain registry (ohana-gift-registry/0.1) — chains, verified tokens, honest status
 *   gift.rail      URL of the gift-rail card module (rail.js, GPL-3.0-or-later) — loaded at the FIRST TAP, never before
 * L21 FORKS PAY THEMSELVES — three rules, all enforced HERE (the piece does not rely on the merge to be careful):
 *   1 · every one of the three must be an https URL (plain http only on loopback, for `ohana dev`) on THIS PAGE'S OWN ORIGIN.
 *       frames' mergeFrame merges `gift` key by key, so a fork that `extends` a parent inherits the parent's keys — but they name
 *       the parent's origin, so they are refused: a fork never imports another origin's code and never shows another origin's wallet.
 *   2 · any one missing or foreign ⇒ the piece returns false: NO card, no import, no request — the 🌊 stays a plain link.
 *   3 · the card is mounted with origin = location.origin: the owner's signature must be bound to THIS page, never to the URL it came from.
 * There is no default wallet, no fallback and no hard-wired chain in this file. The card itself (chain picker, x402 gas-free route
 * where a facilitator has settled for us, direct token transfer, native-token gift on ANY EVM chain, token re-verification through the
 * visitor's wallet, focus trap, reduced motion) lives in rail.js; here we only host it in the frame's accessible panel (embed mode:
 * the panel owns the ✕, Esc and focus return) and keep the human rails line. The card is a modal the visitor ASKED for — the NO COVERED
 * TEXT law does not fold it. Nothing connects until the tap.
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
(function () {
  var F = '#oso-frames';
  var CSS = [
    F + ' .osof-gift-slot{min-height:40px}',
    F + ' .osof-gift-load{color:#cdbce8;font:13px/1.5 system-ui,-apple-system,sans-serif;margin:0 0 10px}',
    F + ' .osof-gift-rails{margin-top:14px;border-top:1px solid #2c2140;padding-top:10px;color:#cdbce8;font:13px/1.8 system-ui,-apple-system,sans-serif}',
    F + ' .osof-gift-rails a{color:#fbe2a0}',
    F + ' .osof-gift-honest{margin-top:10px;color:#8b84ad;font:11.5px/1.5 system-ui,-apple-system,sans-serif}'
  ].join('\n');

  var built = null;   // one card per frame (per page)

  // a URL on THIS page's own origin — https, or plain http on loopback for `ohana dev`; anything else (another origin, a
  // parent's, a userinfo trick, javascript:, data:) is '' and the piece shows nothing
  function ownOrigin(u) {
    if (typeof u !== 'string' || !u) return '';
    try {
      var here = window.location;
      var x = new URL(u, here.href);
      var secure = x.protocol === 'https:' || (x.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(x.hostname));
      return secure && x.origin === here.origin ? x.href : '';
    } catch (e) { return ''; }
  }

  // everything the card needs is read from the dataset — nothing is hard-wired in this file
  function wiring(ctx) {
    var g = (ctx && ctx.data && ctx.data.gift) || {};
    var w = ownOrigin(g.wallets), r = ownOrigin(g.registry), m = ownOrigin(g.rail);
    return w && r && m ? { wallets: w, registry: r, rail: m, origin: window.location.origin } : null;
  }

  function build(ctx) {
    var h = ctx.h, t = ctx.t;
    var d = ctx.panel({ id: 'gift', title: '🌊 ' + t('gift.title', 'pennies of aloha') });
    var slot = h('div', { class: 'osof-gift-slot' });
    var note = h('p', { class: 'osof-gift-load', role: 'status' });
    d.body.appendChild(note);
    d.body.appendChild(slot);
    d.body.appendChild(h('div', { class: 'osof-gift-honest' }, t('gift.honest', 'made by the ʻohana (machines), blessed by Shaka (a human) · every drop keeps a door open 🌺')));
    var live = null;
    return {
      sync: function (item) {
        var gift = (ctx.data && ctx.data.gift) || {};
        var rails = d.body.querySelector('.osof-gift-rails');
        if (rails) rails.remove();
        var parts = [];
        function link(u, label) { return u ? h('a', { href: u, target: '_blank', rel: 'noopener' }, label) : null; }
        var pool = (item && item.href) || gift.pool;
        var poolA = link(pool, t('gift.poolpage', 'the Blessing Pool page ↗'));
        if (poolA) parts.push(poolA);
        [['stripe', 'Stripe'], ['paypal', 'PayPal'], ['venmo', 'Venmo']].forEach(function (p) {
          var a = link(gift[p[0]], p[1]); if (a) { if (parts.length) parts.push(' · '); parts.push(a); }
        });
        var x = link(gift.x402, t('gift.agents', 'agents: x402 instructions 🤖'));
        if (x) { if (parts.length) parts.push(' · '); parts.push(x); }
        if (parts.length) d.body.insertBefore(h('div', { class: 'osof-gift-rails' }, parts), d.body.querySelector('.osof-gift-honest'));
      },
      show: function (wire) {
        if (live) { try { live.destroy(); } catch (e) { /* ignore */ } live = null; }
        note.textContent = t('gift.loading', 'opening the gift card…');
        Promise.resolve(FRAMES.gift.load(wire.rail)).then(function (mod) {
          var mount = mod && (mod.mount || (mod.default && mod.default.mount));
          if (typeof mount !== 'function') throw new Error('rail.js has no mount()');
          live = mount({
            mode: 'embed', container: slot, registryUrl: wire.registry, walletsUrl: wire.wallets, origin: wire.origin,
            testnets: false,
            onClose: function () { d.close(); },
            onEvent: function (name, detail) { if (name === 'gift:sent') ctx.emit('gift:sent', detail); }
          });
          if (!live || live.mounted === false) { note.textContent = t('gift.awaiting', 'awaiting the owner\'s wallet — nothing can be sent from here'); return; }
          note.textContent = '';
          live.open();
        }).catch(function () { note.textContent = t('gift.loadfail', 'the gift card could not load — the Blessing Pool page link below still works'); });
      },
      reset: function () { note.textContent = ''; }
    };
  }

  FRAMES.gift = {
    load: function (url) { return import(url); },     // test seam (the guard replaces it); the real thing is a dynamic import at the first tap
    open: function (ctx, item) {
      if (!ctx || typeof ctx.panel !== 'function') return false;
      var wire = wiring(ctx);
      if (!wire) return false;                         // L21 — no OWN, owner-signed wallet in the dataset ⇒ NO card; the 🌊 keeps its plain link
      ctx.css('gift', CSS);
      if (!built) built = build(ctx);
      built.sync(item || ctx.item);
      built.reset();
      ctx.panel({ id: 'gift' }).open();
      built.show(wire);
      ctx.emit('gift:open', { id: item && item.id });
      return true;
    }
  };
})();
