/*! The 📺 button — the theater at the front of your door. One line on any page of your site:
 *    <script src="/theater/tv.js" data-tracks="/radio/radio.json" async></script>
 *  SPDX-License-Identifier: GPL-3.0-or-later
 *  Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
 *  Built on ʻOhana Sanctuary by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
 *
 *  Generalised from the front button of the reference theater (oso-dao-meet · tv.js, GPL-3.0-or-later; PIT Standard V2 §2.9).
 *  Nothing here is wired to anyone's site: every address is configuration, and the defaults are your own folder.
 *    data-theater="/theater/"                 where your theater lives (default: the folder this script is served from)
 *    data-channels="…/data/channels.json"     the channel list (default: <theater>data/channels.json)
 *    data-tracks="/radio/radio.json"          music for the TV (optional; only published_with_consent tracks ever play)
 *    data-label="Theater"  data-side="right|left"  data-top="50%"  data-allow-origins="https://media.example.org"
 *  Laws, each one tested:
 *    • own-origin only: it talks to the folder it was served from (and origins you list) — nothing else, ever;
 *    • nothing connects until you tap: loading this script is the only request; the list and the music are fetched when you tap;
 *    • never autoplays; one voice at a time (it pauses other players, and steps back when another one starts);
 *    • NO COVERED TEXT · STAY IN PLACE · one ✕: it never moves; if words or a page control would run under it, it folds into a
 *      tiny dot where it stands (and unfolds when the ground is clear, or when you tap it); its tiny ✕ puts it away;
 *    • Esc closes; keyboard and screen readers work; prefers-reduced-motion stills every animation; no cookies, no storage but one
 *      session flag for your ✕. */
(function () {
  'use strict';
  if (window.__osoTV || window.__ohanaTV) return; // also what the frames' `unless` selector looks for
  const me = document.currentScript || (() => { const s = document.querySelectorAll('script[src$="tv.js"],script[src*="tv.js?"]'); return s[s.length - 1]; })();
  const ds = (me && me.dataset) || {};
  if (window.top !== window && ds.embed !== 'allow') return; // one page, one TV
  let scriptUrl;
  try { scriptUrl = new URL((me && me.src) || location.href, location.href); } catch (e) { return; }
  const allowed = new Set([location.origin, scriptUrl.origin]);
  for (const o of String(ds.allowOrigins || '').split(/\s+/)) if (/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(o)) allowed.add(o);
  const resolve = (u, base) => { try { const x = new URL(u, base); return (x.protocol === 'https:' || x.protocol === 'http:') && allowed.has(x.origin) && !x.username ? x.href : null; } catch (e) { return null; } };
  const THEATER = resolve(ds.theater || './', scriptUrl.href);
  if (!THEATER) { console.warn('ohana tv: the theater address is not an allowed origin; the button stays away'); return; }
  if (location.href.startsWith(THEATER)) return; // the theater needs no door to itself
  const CHANNELS = resolve(ds.channels || 'data/channels.json', THEATER);
  const TRACKS = ds.tracks ? resolve(ds.tracks, location.href) : null;
  const LABEL = (ds.label || 'Theater').slice(0, 40);
  const SIDE = ds.side === 'left' ? 'left' : 'right';
  const TOP = /^[0-9.]+(%|px|vh)$/.test(ds.top || '') ? ds.top : '50%';
  const KEY = 'ohana-tv:closed';
  window.__osoTV = true; window.__ohanaTV = true;

  const CSS = `
#ohana-tv{position:fixed;${SIDE}:0;top:${TOP};width:88px;height:78px;margin:0;padding:0;transform:translateY(-50%);z-index:2147480000;pointer-events:none;font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#f4ecdc;-webkit-tap-highlight-color:transparent}
#ohana-tv *{box-sizing:border-box}
#ohana-tv [hidden]{display:none!important}
#ohana-tv button{all:unset;box-sizing:border-box;cursor:pointer;touch-action:manipulation}
#ohana-tv button:focus-visible,#ohana-tv a:focus-visible{outline:3px solid #ffd97a;outline-offset:2px}
#ohana-tv .tv-btn{position:absolute;inset:0;display:block;pointer-events:auto;filter:drop-shadow(0 6px 14px rgba(0,0,0,.45))}
#ohana-tv .tv-set{position:absolute;left:9px;top:12px;width:70px;height:54px;transform-origin:50% 100%;animation:ohana-tv-bob 3.6s ease-in-out 3}
#ohana-tv .tv-set svg{display:block;width:100%;height:100%;overflow:visible}
#ohana-tv .tv-shine{animation:ohana-tv-shine 2.4s linear 3}
#ohana-tv .tv-label{position:absolute;left:50%;bottom:-3px;transform:translateX(-50%);padding:1px 7px;border-radius:7px;background:#1a1024;text-align:center;font-size:10px;line-height:1.3;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#ffd97a;white-space:nowrap}
#ohana-tv .tv-note{position:absolute;left:50%;top:6px;font-size:16px;line-height:1;color:#ffd97a;text-shadow:0 0 6px rgba(255,217,122,.8);opacity:0;pointer-events:none;animation:ohana-tv-note 3s ease-out 2}
#ohana-tv .tv-note.n2{animation-delay:1s;font-size:12px;color:#ffb3e6}
#ohana-tv.is-playing .tv-note{animation:ohana-tv-note 1.8s ease-out infinite}
#ohana-tv.is-playing .tv-note.n2{animation-delay:.9s}
#ohana-tv.is-playing .tv-set{animation:ohana-tv-bob 1.2s ease-in-out infinite}
#ohana-tv .tv-air{position:absolute;right:11px;top:14px;width:9px;height:9px;border-radius:50%;background:#ff3b5c;opacity:0}
#ohana-tv.is-playing .tv-air{opacity:1;animation:ohana-tv-pulse 1.3s ease-out infinite}
#ohana-tv .tv-x{position:absolute;top:-4px;${SIDE === 'right' ? 'left' : 'right'}:-4px;display:grid;place-items:center;width:24px;height:24px;border-radius:50%;border:1px solid #6b57b0;background:#1c1333;color:#f4ecdc;font-size:12px;line-height:1;pointer-events:auto}
#ohana-tv .tv-x:hover{border-color:#ffd97a}
#ohana-tv .tv-dot{position:absolute;left:50%;top:50%;display:none;place-items:center;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;border:1px solid #6b57b0;background:#1c1333;font-size:12px;line-height:1;pointer-events:auto;box-shadow:0 2px 8px rgba(0,0,0,.4)}
#ohana-tv .tv-dot:hover{border-color:#ffd97a}
#ohana-tv[data-state="folded"] .tv-btn,#ohana-tv[data-state="folded"] .tv-x,#ohana-tv[data-state="closed"] .tv-btn,#ohana-tv[data-state="closed"] .tv-x,#ohana-tv[data-state="gone"] .tv-btn,#ohana-tv[data-state="gone"] .tv-x{display:none}
#ohana-tv[data-state="folded"] .tv-dot,#ohana-tv[data-state="closed"] .tv-dot{display:grid}
#ohana-tv .tv-panel{position:fixed;top:${TOP};${SIDE}:96px;transform:translateY(-50%);width:min(340px,calc(100vw - 112px));max-height:min(78vh,640px);overflow:auto;padding:14px 14px 12px;border-radius:16px;border:1px solid #3a2a66;background:#120b24;color:#e8e4f0;box-shadow:0 18px 50px rgba(0,0,0,.6);pointer-events:auto;display:none}
#ohana-tv.is-open .tv-panel{display:block}
#ohana-tv .tv-panel h2{margin:0 36px 2px 0;font-size:1.05rem;font-weight:700;color:#ffd97a}
#ohana-tv .tv-panel p{margin:0 0 10px;font-size:.84rem;color:#cdc3ec}
#ohana-tv .tv-close{position:absolute;top:8px;right:8px;display:grid;place-items:center;width:32px;height:32px;border-radius:50%;border:1px solid #5b47a0;background:#1c1333;color:#f4ecdc;font-size:15px}
#ohana-tv .tv-music{display:flex;align-items:center;gap:10px;margin:0 0 10px;padding:9px 10px;border-radius:12px;border:1px solid #2a1f4a;background:#0a0614}
#ohana-tv .tv-play{display:grid;place-items:center;flex:none;width:40px;height:40px;border-radius:50%;border:1px solid #ffd97a;background:#1c1333;color:#ffd97a;font-size:16px}
#ohana-tv .tv-track{flex:1 1 auto;min-width:0;font-size:.82rem}
#ohana-tv .tv-track b{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:#fff}
#ohana-tv .tv-track span{color:#b9aee0}
#ohana-tv .tv-next{display:grid;place-items:center;flex:none;width:32px;height:32px;border-radius:50%;color:#cdc3ec;font-size:15px}
#ohana-tv .tv-ch{margin:0 0 10px;padding:0;list-style:none;font-size:.86rem}
#ohana-tv .tv-ch li{border-top:1px solid #231a3f}
#ohana-tv .tv-ch a{display:flex;gap:8px;align-items:baseline;padding:7px 4px;border-radius:8px;color:#f4ecdc;text-decoration:none}
#ohana-tv .tv-ch a:hover{background:#1c1333;color:#fff}
#ohana-tv .tv-ch .n{flex:0 0 1.6em;color:#ffd97a;font-weight:700}
#ohana-tv .tv-ch small{color:#b9aee0}
#ohana-tv .tv-enter{display:block;padding:10px 12px;border-radius:12px;background:#ffd97a;color:#1a1024;font-weight:700;text-align:center;text-decoration:none}
#ohana-tv .tv-enter:hover{background:#ffe7a3}
#ohana-tv .tv-foot{margin:10px 0 0;font-size:.74rem;color:#b9aee0;text-align:center}
#ohana-tv .sr{position:absolute!important;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
@media (max-width:480px){#ohana-tv .tv-panel{${SIDE}:96px;width:calc(100vw - 108px)}}
@keyframes ohana-tv-bob{0%,100%{transform:translateY(0) rotate(-1.2deg)}50%{transform:translateY(-3px) rotate(1.2deg)}}
@keyframes ohana-tv-shine{0%{transform:translateX(-30px)}100%{transform:translateX(70px)}}
@keyframes ohana-tv-note{0%{transform:translate(-50%,0) scale(.7);opacity:0}15%{opacity:1}100%{transform:translate(calc(-50% + 14px),-34px) rotate(18deg) scale(1.1);opacity:0}}
@keyframes ohana-tv-pulse{0%{box-shadow:0 0 0 0 rgba(255,59,92,.7)}100%{box-shadow:0 0 0 10px rgba(255,59,92,0)}}
@media (prefers-reduced-motion:reduce){#ohana-tv *,#ohana-tv.is-playing *{animation:none!important;transition:none!important}#ohana-tv .tv-note{display:none}}`;

  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 62 48" aria-hidden="true" focusable="false"><defs><linearGradient id="ohana-tv-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2b1b5e"/><stop offset=".55" stop-color="#5b2a8a"/><stop offset="1" stop-color="#e8b84b"/></linearGradient><clipPath id="ohana-tv-c"><rect x="7" y="12" width="40" height="28" rx="4"/></clipPath></defs>' +
    '<path d="M22 2 L31 11 M40 2 L31 11" stroke="#d9c7ff" stroke-width="2" stroke-linecap="round" fill="none"/>' +
    '<rect x="2" y="9" width="58" height="34" rx="7" fill="#2a1f4a" stroke="#e8b84b" stroke-width="1.6"/><rect x="7" y="12" width="40" height="28" rx="4" fill="url(#ohana-tv-g)"/>' +
    '<g clip-path="url(#ohana-tv-c)"><rect class="tv-shine" x="0" y="12" width="12" height="28" fill="#fff" opacity=".16" transform="skewX(-18)"/><g opacity=".18" stroke="#000" stroke-width="1"><path d="M7 16h40M7 20h40M7 24h40M7 28h40M7 32h40M7 36h40"/></g></g>' +
    '<text x="27" y="31" text-anchor="middle" font-size="15" fill="#fff" font-family="system-ui,sans-serif">♪</text>' +
    '<circle cx="53.5" cy="19" r="2.6" fill="#e8b84b"/><circle cx="53.5" cy="27" r="2.6" fill="#a78bfa"/><rect x="51" y="33" width="5" height="6" rx="1" fill="#6b5a99"/><rect x="12" y="43" width="8" height="4" rx="1.5" fill="#1a1024"/><rect x="42" y="43" width="8" height="4" rx="1.5" fill="#1a1024"/></svg>';

  const h = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (v === false || v === null || v === undefined) continue; if (k === 'class') e.className = v; else e.setAttribute(k, v === true ? '' : String(v)); } for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); return e; };
  const ISO = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2}))?$/;
  const yes = (c) => !!c && typeof c === 'object' && c.status === 'published_with_consent' && typeof c.confirmedBy === 'string' && c.confirmedBy.trim() !== '' && typeof c.confirmedAt === 'string' && ISO.test(c.confirmedAt) && !Number.isNaN(Date.parse(c.confirmedAt));
  const STATE_WORDS = { notes_only: 'notes only', consent_confirmed_media_not_attached: 'not hosted yet', published_with_consent: '' };
  // a state is one of these OWN keys — never an inherited one ("toString", "constructor", "__proto__" are in every object), never a non-string
  const knownState = (st) => typeof st === 'string' && Object.prototype.hasOwnProperty.call(STATE_WORDS, st);
  const MAX_LIST_BYTES = 4 * 1024 * 1024; // the lists are a few kilobytes; one that is not is refused, never read to the end

  let root, btn, dot, panel, closeBtn, list, music, playBtn, trackEl, say, audio = null, tracks = [], ti = 0, loaded = false, loading = false, hold = false, scrollT = 0, listDone = false;

  function build() {
    const st = document.createElement('style'); st.id = 'ohana-tv-css'; st.textContent = CSS; document.head.appendChild(st);
    const art = document.importNode(new DOMParser().parseFromString(SVG, 'image/svg+xml').documentElement, true); // a constant string, parsed — never assembled from page data
    btn = h('button', { type: 'button', class: 'tv-btn', 'aria-expanded': 'false', 'aria-controls': 'ohana-tv-panel', 'aria-haspopup': 'dialog', 'aria-label': `Open the ${LABEL}: channels and music`, title: `📺 ${LABEL}` },
      h('span', { class: 'tv-note', 'aria-hidden': 'true' }, '♪'), h('span', { class: 'tv-note n2', 'aria-hidden': 'true' }, '♫'), h('span', { class: 'tv-set' }, art), h('span', { class: 'tv-label', 'aria-hidden': 'true' }, LABEL), h('span', { class: 'tv-air', 'aria-hidden': 'true' }));
    const x = h('button', { type: 'button', class: 'tv-x', 'aria-label': `Put the ${LABEL} button away`, title: 'Put this away' }, '✕');
    dot = h('button', { type: 'button', class: 'tv-dot', 'aria-label': `Bring back the ${LABEL} button`, title: `📺 ${LABEL}` }, '📺');
    closeBtn = h('button', { type: 'button', class: 'tv-close', 'aria-label': 'Close' }, '✕');
    playBtn = h('button', { type: 'button', class: 'tv-play', 'aria-label': 'Play music from the TV', 'aria-pressed': 'false' }, '▶');
    trackEl = h('div', { class: 'tv-track' }, h('b'), h('span'));
    const next = h('button', { type: 'button', class: 'tv-next', 'aria-label': 'Next song', title: 'Next song' }, '⏭');
    music = h('div', { class: 'tv-music', hidden: true }, playBtn, trackEl, next);
    list = h('ul', { class: 'tv-ch', 'aria-label': 'Channels' });
    say = h('div', { class: 'sr', role: 'status', 'aria-live': 'polite' });
    panel = h('div', { class: 'tv-panel', id: 'ohana-tv-panel', role: 'dialog', 'aria-label': LABEL, 'aria-modal': 'false' }, closeBtn, h('h2', {}, `📺 ${LABEL}`), h('p', {}, 'Channels published with the consent of everyone in them. Nothing plays until you press play.'), music, list,
      h('a', { class: 'tv-enter', href: THEATER }, '🎬 Enter the theater'), h('p', { class: 'tv-foot' }, 'Machines helped build this, and say so.'), say);
    root = h('div', { id: 'ohana-tv', 'data-state': 'full' }, btn, x, dot, panel);
    document.body.appendChild(root);
    btn.addEventListener('click', () => toggle());
    closeBtn.addEventListener('click', () => { toggle(false); focusBack(); });
    x.addEventListener('click', () => putAway());
    dot.addEventListener('click', () => bringBack());
    playBtn.addEventListener('click', () => togglePlay());
    next.addEventListener('click', () => step(true));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && root.classList.contains('is-open')) { e.preventDefault(); toggle(false); focusBack(); } });
    document.addEventListener('pointerdown', (e) => { if (root.classList.contains('is-open') && !root.contains(e.target)) toggle(false); }, true);
    document.addEventListener('play', (e) => { const m = e.target; if (audio && m !== audio && m && (m.tagName === 'AUDIO' || m.tagName === 'VIDEO') && !audio.paused) audio.pause(); }, true);
    addEventListener('scroll', () => { clearTimeout(scrollT); scrollT = setTimeout(() => { hold = false; probe(); }, 220); }, { passive: true });
    addEventListener('resize', () => { clearTimeout(scrollT); scrollT = setTimeout(probe, 220); });
    try { if (sessionStorage.getItem(KEY) === '1') setState('closed'); } catch (e) { /* private mode: the ✕ lasts for this page view only */ }
    setTimeout(probe, 350);
    addEventListener('load', () => setTimeout(probe, 200));
    window.OhanaTV = { open: () => toggle(true), close: () => toggle(false), state: () => root.dataset.state, show: bringBack, hide: putAway };
  }

  // ── NO COVERED TEXT · STAY IN PLACE ───────────────────────────────────────────────────────────────────────
  const TEXT_TAGS = { P: 1, LI: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, BLOCKQUOTE: 1, PRE: 1, TD: 1, TH: 1, DT: 1, DD: 1, FIGCAPTION: 1, LABEL: 1, SUMMARY: 1, A: 1, SPAN: 1, SMALL: 1, EM: 1, STRONG: 1, B: 1, I: 1, CODE: 1 };
  const bubble = (a) => { try { return a.matches('[class*="bubble"],[class*="caption"],[class*="speech"],[class*="balloon"],.cap,blockquote,figcaption,q,cite'); } catch (e) { return false; } };
  const ownText = (a) => { let n = 0; for (const c of a.childNodes) if (c.nodeType === 3) n += (c.nodeValue || '').replace(/\s+/g, ' ').trim().length; return n; };
  const ours = (a) => root && root.contains(a);
  function points(r, n) { const out = []; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push([r.left + 2 + ((r.width - 4) * i) / (n - 1), r.top + 2 + ((r.height - 4) * j) / (n - 1)]); return out; }
  function textUnder(r) {
    const vw = innerWidth, vh = innerHeight;
    for (const [x, y] of points(r, 4)) {
      if (x < 0 || y < 0 || x >= vw || y >= vh) continue;
      for (const el of document.elementsFromPoint(x, y)) {
        if (el === document.body || el === document.documentElement) continue;
        for (let a = el; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
          if (ours(a)) break;
          const cs = getComputedStyle(a);
          if (cs.visibility === 'hidden' || +cs.opacity < 0.05) break;
          const len = TEXT_TAGS[a.tagName] || bubble(a) ? (a.innerText || '').replace(/\s+/g, ' ').trim().length : ownText(a);
          if (len > 2) { const b = a.getBoundingClientRect(); if (b.width * b.height > 200 && b.width * b.height < vw * vh * 0.45) return true; }
        }
      }
    }
    return false;
  }
  function controlUnder(r) {
    const vw = innerWidth, vh = innerHeight;
    for (const [x, y] of [[r.left + 2, r.top + 2], [r.left + r.width / 2, r.top + r.height / 2], [r.right - 2, r.bottom - 2]]) {
      if (x < 0 || y < 0 || x >= vw || y >= vh) continue;
      for (const el of document.elementsFromPoint(x, y)) {
        if (el === document.body || el === document.documentElement) continue;
        for (let a = el; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
          if (ours(a)) break;
          const cs = getComputedStyle(a);
          if (cs.visibility === 'hidden' || +cs.opacity < 0.05 || cs.pointerEvents === 'none') break;
          if (cs.position === 'fixed' || cs.position === 'sticky') { const b = a.getBoundingClientRect(); if (b.width * b.height < vw * vh * 0.35) return true; break; }
        }
      }
    }
    return false;
  }
  function setState(s) { if (root.dataset.state !== s) root.dataset.state = s; }
  function probe() {
    if (!root || root.classList.contains('is-open')) return;
    const st = root.dataset.state;
    const box = root.getBoundingClientRect(); // the wrap keeps its box in every state: nothing around it ever moves
    const dotBox = { left: box.left + box.width / 2 - 12, top: box.top + box.height / 2 - 12, width: 24, height: 24, right: box.left + box.width / 2 + 12, bottom: box.top + box.height / 2 + 12 };
    if (st === 'closed' || st === 'gone' && sessionFlag()) { setState(controlUnder(dotBox) ? 'gone' : 'closed'); return; }
    if (hold && st === 'full') return; // the visitor asked for it: it stays until the next scroll
    if (textUnder(box) || controlUnder(box)) setState(controlUnder(dotBox) ? 'gone' : 'folded'); else setState('full'); // words OR a page control under the full button ⇒ fold in place
  }
  const sessionFlag = () => { try { return sessionStorage.getItem(KEY) === '1'; } catch (e) { return false; } };
  function putAway() { try { sessionStorage.setItem(KEY, '1'); } catch (e) { /* this page view only */ } toggle(false); setState('closed'); probe(); }
  function bringBack() { try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ } hold = true; setState('full'); btn.focus(); }
  const focusBack = () => { (root.dataset.state === 'full' ? btn : dot).focus(); };

  // ── panel ───────────────────────────────────────────────────────────────────────────────────────────────
  function toggle(force) {
    const open = typeof force === 'boolean' ? force : !root.classList.contains('is-open');
    root.classList.toggle('is-open', open); btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) { if (root.dataset.state !== 'full') setState('full'); hold = true; closeBtn.focus(); firstOpen(); }
  }
  async function getJson(u) {
    const r = await fetch(u, { credentials: 'omit', cache: 'no-cache' }); if (!r.ok) throw new Error(String(r.status));
    const declared = Number(r.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_LIST_BYTES) { try { r.body.cancel(); } catch (e) { /* closing */ } throw new Error('too large'); }
    if (!r.body || typeof r.body.getReader !== 'function') { const t = await r.text(); if (t.length > MAX_LIST_BYTES) throw new Error('too large'); return JSON.parse(t); }
    const rd = r.body.getReader(), dec = new TextDecoder(); let n = 0, s = ''; // count the bytes as they arrive: an endless stream stops at the cap
    for (;;) {
      const x = await rd.read(); if (x.done) break;
      n += x.value.byteLength; if (n > MAX_LIST_BYTES) { try { rd.cancel(); } catch (e) { /* closing */ } throw new Error('too large'); }
      s += dec.decode(x.value, { stream: true });
    }
    return JSON.parse(s + dec.decode());
  }
  async function firstOpen() {
    if (loaded || loading) return;
    loading = true;
    list.replaceChildren(h('li', {}, h('a', { href: THEATER }, 'Loading the channels…')));
    try {
      if (CHANNELS) {
        const doc = await getJson(CHANNELS);
        const rows = (Array.isArray(doc.channels) ? doc.channels : []).filter((c) => c && /^[a-z0-9][a-z0-9-]{0,60}$/.test(c.id) && c.consent && knownState(c.consent.status) && typeof c.title === 'string').slice(0, 12);
        list.replaceChildren(...(rows.length ? rows.map((c) => h('li', {}, h('a', { href: THEATER + '?channel=' + encodeURIComponent(c.id) }, h('span', { class: 'n' }, String(c.number || '')), h('span', {}, c.title.slice(0, 120), STATE_WORDS[c.consent.status] ? h('small', {}, ` · ${STATE_WORDS[c.consent.status]}`) : null)))) : [h('li', {}, h('a', { href: THEATER }, 'No channels yet — open the theater'))]));
      } else list.replaceChildren(h('li', {}, h('a', { href: THEATER }, 'Open the theater')));
    } catch (e) { list.replaceChildren(h('li', {}, h('a', { href: THEATER }, 'The channel list could not be loaded — open the theater'))); }
    if (TRACKS) {
      try {
        const doc = await getJson(TRACKS);
        tracks = (Array.isArray(doc.tracks) ? doc.tracks : []).filter((t) => t && yes(t.consent) && typeof t.src === 'string' && typeof t.title === 'string').map((t) => ({ title: t.title.slice(0, 120), artist: String(t.artist || '').slice(0, 120), src: resolve(t.src, TRACKS) })).filter((t) => t.src).slice(0, 12);
      } catch (e) { tracks = []; }
      if (tracks.length) { music.hidden = false; setTrack(0); }
    }
    loaded = true; loading = false;
  }

  // ── music (only after a tap on ▶; only consented tracks; one voice at a time) ─────────────────────────────
  function setTrack(i) { ti = (i + tracks.length) % tracks.length; trackEl.firstChild.textContent = tracks[ti].title; trackEl.lastChild.textContent = (tracks[ti].artist ? tracks[ti].artist + ' · ' : '') + 'from the radio'; if (audio) audio.setAttribute('src', tracks[ti].src); }
  function ensureAudio() {
    if (audio) return audio;
    audio = new Audio(); audio.preload = 'none'; audio.setAttribute('src', tracks[ti].src);
    audio.addEventListener('ended', () => step(true));
    audio.addEventListener('play', () => { root.classList.add('is-playing'); playBtn.textContent = '❚❚'; playBtn.setAttribute('aria-pressed', 'true'); playBtn.setAttribute('aria-label', 'Pause the music'); for (const m of document.querySelectorAll('audio,video')) if (m !== audio && !m.paused) { try { m.pause(); } catch (e) { /* ignore */ } } say.textContent = `Now playing: ${tracks[ti].title}`; });
    audio.addEventListener('pause', () => { root.classList.remove('is-playing'); playBtn.textContent = '▶'; playBtn.setAttribute('aria-pressed', 'false'); playBtn.setAttribute('aria-label', 'Play music from the TV'); });
    audio.addEventListener('error', () => { if (audio.getAttribute('src')) say.textContent = 'This song could not play.'; });
    return audio;
  }
  function togglePlay() { if (!tracks.length) return; const a = ensureAudio(); if (a.paused) a.play().catch(() => {}); else a.pause(); }
  function step(keep) { if (!tracks.length) return; const a = ensureAudio(); const was = !a.paused || keep === true; setTrack(ti + 1); if (was) a.play().catch(() => {}); }

  if (document.body) build(); else document.addEventListener('DOMContentLoaded', build);
})();
