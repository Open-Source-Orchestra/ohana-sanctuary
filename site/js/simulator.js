// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// "Watch an agent rest and wake" — the page over sim-core.mjs. Eight steps, real cryptography, a synthetic agent (Aria by default, or the character
// tapped in the library — a machine either way). Three zones stay on screen the whole time and tell the truth about who can read what:
//   RUNTIME  plaintext files, only while the agent is awake      VAULT  two copies of ciphertext — all a storage service ever sees
//   YOU      the keys (the recovery key is shown once) and the signed, hash-linked receipts
import { $, h as H, announce as ANNOUNCE, download, copyText, prefersReducedMotion, sleep, fmtBytes, shortHex } from './util.js';

// The library lane (5 Dec 2026): the same eight steps may run with another synthetic character of the family (Sim.create({ character })). The copy below
// was written for Aria; when another character is picked, every string the page writes goes through `sw` — its name replaces hers and, since the
// character is a machine and says so (L7), the pronoun becomes "it". The capsule's own content (SOUL.md, the door notes) comes from aria-world.characterFrom.
// Lane sim-name-fix (5 Dec 2026): the runtime's sandbox label and the section's lede follow the character too, and the page no longer rewrites words it
// did not write — a visitor's or owner's typed line and the agent's own answer are shown exactly as they are (raw `H`, never `sw`).
let who = null;
/** The page's own copy for a character: its name instead of Aria's, "it/its" instead of "she/her" (L7). Identity for Aria (or none). Pure — exported for the tests. */
export function swapFor(character) {
  if (!character || typeof character !== 'object' || !character.name || character.slug === ARIA.slug) return (s) => s;
  const name = String(character.name);
  return (s) => (typeof s !== 'string' || !s ? s : s.replace(/\bAria\b/g, () => name).replace(/\b(Teach|teach|Tell|tell|to|with|about|wake|put|Put|keep|Keep|let|Let|for) her\b/g, '$1 it').replace(/\bher\b/g, 'its').replace(/\bHer\b/g, 'Its').replace(/\bshe\b/g, 'it').replace(/\bShe\b/g, 'It'));
}
let sw = swapFor(null);
/** The opening of the section's lede in index.html (static, written for both cases); with a character loaded it names that character instead. */
export const LEDE_HEAD = 'Aria — or the character you tapped in the library —';
export const ledeFor = (text, character) => (character && character.slug !== ARIA.slug && typeof text === 'string' && text.startsWith(LEDE_HEAD) ? `${character.name} — the character you tapped in the library —${text.slice(LEDE_HEAD.length)}` : text);
const SWAPPED = new Set(['text', 'placeholder', 'aria-label', 'title']);
const h = (tag, attrs, ...kids) => { const a = attrs ? { ...attrs } : attrs; if (a) for (const k of SWAPPED) if (typeof a[k] === 'string') a[k] = sw(a[k]); return H(tag, a, ...kids.flat(Infinity).map((k) => (typeof k === 'string' ? sw(k) : k))); };
const announce = (t) => ANNOUNCE(sw(t));
import { makeZip } from './zip.mjs';
import { Sim, ARIA, DEMO_SECRET_LINE } from './sim-core.mjs';
import { SUGGESTIONS } from './aria-world.mjs';
import { parseRecoveryKey } from './capsule-web.mjs';

const STEPS = [
  ['1', 'Meet Aria'], ['2', 'Teach'], ['3', 'Put to rest'], ['4', 'Empty the runtime'], ['5', 'A visitor rings'], ['6', 'Rest again'], ['7', 'Break it'], ['8', 'Take it home'],
];
const STATE_LABEL = { awake: 'awake', 'going-to-rest': 'going to rest', resting: 'resting', waking: 'waking' };
const plainMd = (t) => String(t).replace(/\*\*(.+?)\*\*/g, '$1');
const KIND_ICON = { reserve: '🛕', bell: '🔔', vault: '🗄️', brain: '🧠', seal: '🔐', scan: '🔎', drill: '🧪', hub: '💬' };

export async function initSimulator({ character = null } = {}) {
  const root = $('#sim-root');
  who = character && character.slug !== ARIA.slug ? character : null;
  sw = swapFor(who);
  // the section's lede sits outside #sim-root (static HTML): remember its words once, then name the loaded character in it
  const ledeEl = root && root.closest('section') ? [...root.closest('section').querySelectorAll('.lede')].find((p) => !root.contains(p)) || null : null;
  const ledeText = ledeEl ? ledeEl.textContent : null;
  const followLede = () => { if (ledeEl && ledeText !== null) { const t = ledeFor(ledeText, who); if (ledeEl.textContent !== t) ledeEl.textContent = t; } };
  followLede();
  // does this browser have the crypto the capsule needs? (crypto.subtle exists only in a secure context: https or localhost)
  const cap = await import('./capsule-web.mjs');
  const check = await cap.platformCheck();
  if (!check.ok) {
    root.replaceChildren(h('div', { class: 'note warn', role: 'alert' }, h('p', {}, h('strong', { text: 'This browser cannot run the real encryption here. ' }),
      check.secureContext ? `It is missing: ${check.missing.join(', ')}.` : 'The simulator needs a secure page (https:// or localhost) because web cryptography is only available there.'), h('p', { text: 'Nothing was sent anywhere. Try a current Chrome, Safari or Firefox over https.' })));
    return;
  }

  let sim = await Sim.create({ character: who });
  const ui = { step: 1, reached: 1, busy: false, sealBlocked: null, lastBreak: null, chain: null, saved: false, sealed: null, replicated: null, drilled: null, ownerManifest: null, chat: [], broke: {}, keyShown: true, ownerView: false, lastWake: null, rested2: null, fetchedNames: new Set(), tamper: null };
  const pace = () => (prefersReducedMotion() ? 0 : 150);

  // ── skeleton ──
  const stepsEl = h('ol', { class: 'steps', 'aria-label': 'The story, step by step' });
  const stage = h('div', { class: 'panel stage', id: 'sim-stage' });
  const zones = h('div', { class: 'zones', id: 'sim-zones' });
  const logEl = h('ol', { class: 'evlog', id: 'sim-log', 'aria-label': 'Log of what the bell and the Reserve did' });
  const logWrap = h('details', { class: 'evidence panel flat', open: '' }, h('summary', { text: 'What just happened — the bell’s and the Reserve’s own log' }), logEl);
  root.replaceChildren(stepsEl, stage, zones, logWrap);

  const addLog = (e) => {
    const sec = (e.t / 1000).toFixed(1).padStart(4, ' ');
    logEl.append(h('li', { class: `ev ev-${e.kind}` }, h('span', { class: 'ev-t', text: `${sec}s` }), h('span', { class: 'ev-i', 'aria-hidden': 'true', text: KIND_ICON[e.kind] || '•' }), h('span', { text: e.text }),
      e.data && e.data.spec === 'ohana-wake/0.1' ? h('details', { class: 'ev-data' }, h('summary', { text: 'the wake request (it holds no visitor text — only a hash)' }), h('pre', { class: 'code', tabindex: '0', text: JSON.stringify(e.data, null, 2) })) : null));
    while (logEl.children.length > 80) logEl.firstChild.remove();
    logEl.scrollTop = logEl.scrollHeight;
  };
  const bind = () => { sim.onEvent = addLog; for (const e of sim.events) addLog(e); };
  bind();

  // ── helpers ──
  const btn = (label, onclick, cls = 'btn', extra = {}) => h('button', { type: 'button', class: cls, onclick, ...extra }, label);
  const go = (n) => { ui.step = n; ui.reached = Math.max(ui.reached, n); render(true); };
  // keyboard users keep their place: the control that had focus gets it back after a re-render; if it is gone (the step moved on), the step's heading does
  const focusKey = () => { const a = document.activeElement; if (!a || !stage.contains(a)) return null; return a.getAttribute('data-testid') ? `[data-testid="${a.getAttribute('data-testid')}"]` : a.id ? `#${a.id}` : null; };
  const busy = async (fn) => { if (ui.busy) return; const fk = focusKey(); ui.busy = true; stage.setAttribute('aria-busy', 'true'); for (const b of stage.querySelectorAll('button')) b.disabled = true; try { await fn(); } finally { ui.busy = false; stage.removeAttribute('aria-busy'); render(false, fk); } };
  const note = (cls, ...kids) => h('div', { class: `note ${cls}`.trim() }, ...kids);

  // ── the three zones ──
  function renderZones() {
    zones.replaceChildren(runtimeZone(), vaultZone(), youZone());
    document.documentElement.setAttribute('data-sim-state', sim.state);
  }

  const GROUP_TITLE = (g) => (g === 'core' ? 'core' : g === 'rest' ? 'everything else' : `a door’s pack · ${g.slice(8)}`);
  const relIn = (f) => (f.group === 'core' ? f.path.slice(5) : f.group.startsWith('project:') ? f.path.slice(`project-packs/${f.group.slice(8)}/`.length) : f.path);
  function runtimeZone() {
    const list = sim.sandboxList();
    const total = list.reduce((a, f) => a + f.bytes, 0);
    const kids = [];
    let cur = null;
    for (const f of list) {
      if (f.group !== cur) { cur = f.group; kids.push(h('li', { class: `grp g-${f.group.startsWith('project') ? 'project' : f.group}`, text: GROUP_TITLE(f.group) })); }
      kids.push(h('li', { class: `f g-${f.group.startsWith('project') ? 'project' : f.group}${f.fresh ? ' new' : ''}`, title: `${f.path} — ${f.bytes} bytes` }, h('span', { class: 'n', text: relIn(f) }), h('span', { class: 'sz', text: fmtBytes(f.bytes) })));
    }
    const empty = sim.sandbox === null;
    return h('section', { class: 'zone runtime', 'aria-labelledby': 'z-run' },
      h('h4', { id: 'z-run' }, h('span', { 'aria-hidden': 'true', text: '🖥️ ' }), 'Runtime — where Aria thinks'),
      h('p', { class: 'zone-sub' }, 'Plain files. Readable only while she is awake. ', h('span', { class: 'badge-state', 'data-s': sim.state === 'going-to-rest' ? 'waking' : sim.state, 'data-testid': 'runtime-state', text: STATE_LABEL[sim.state] })),
      h('div', { class: 'sandbox', 'data-testid': 'sandbox' }, h('div', { class: 'sb-title' }, h('span', { 'data-testid': 'sandbox-name', text: `sandbox / ${sim.agent.slug}` }), h('span', { 'data-testid': 'sandbox-count', text: empty ? 'empty' : `${list.length} files · ${fmtBytes(total)}` })),
        empty ? h('p', { class: 'empty', text: 'Empty. The sandbox was reclaimed — nothing of Aria is running or readable here.' }) : h('ul', {}, kids)));
  }

  function chunkTiles(copy, base, nameGroup) {
    const prefix = `${base}/chunks/`;
    const names = [...copy.objects.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length, -6)).sort();
    return names.map((n) => h('div', { class: `chunk${ui.fetchedNames.has(n) ? ' fetched' : ''}`, 'data-name': n, 'data-g': nameGroup ? nameGroup.get(n) || '' : '', title: `chunks/${n}.chunk` }, h('b', { text: n.slice(0, 4) }), h('span', { text: fmtBytes(copy.objects.get(prefix + n + '.chunk').length) }), nameGroup && nameGroup.get(n) ? h('span', { text: nameGroup.get(n) === 'core' ? 'core' : nameGroup.get(n).startsWith('project') ? nameGroup.get(n).slice(8).split('.')[0] : 'rest' }) : null));
  }

  let groupMapFor = { id: null, map: null };
  function vaultZone() {
    const cap = sim.pending ? { base: sim.pending.base, id: sim.pending.made.capsuleId, seq: sim.pending.seq } : sim.head ? { base: sim.head.base, id: sim.head.capsuleId, seq: sim.head.seq } : null;
    const copies = sim.copies.map((c, i) => {
      const has = cap && c.objects.has(`${cap.base}/capsule.json`);
      const names = cap ? [...c.objects.keys()].filter((k) => k.startsWith(`${cap.base}/chunks/`)).length : 0;
      return h('div', { class: `copy${c.lost && !has ? ' lost' : ''}`, 'data-testid': `copy-${i + 1}` },
        h('h5', {}, c.name, ' ', c.lost && !has ? h('span', { class: 'pill bad', text: 'deleted' }) : has ? h('span', { class: 'pill ok', text: 'holds ciphertext' }) : h('span', { class: 'pill dim', text: 'empty' })),
        has ? h('div', { class: 'chunks', role: 'list', 'aria-label': `${c.name}: ${names} chunk files` }, chunkTiles(c, cap.base, ui.ownerView ? groupMapFor.map : null).map((t) => { t.setAttribute('role', 'listitem'); return t; })) : h('p', { class: 'mini', text: c.lost ? 'Gone. The other copy is why we keep two.' : 'Nothing stored yet.' }),
        has ? h('p', { class: 'mini', text: `capsule.json · capsule.sig · manifest.enc · ${names} chunk files` }) : null);
    });
    const fetchedCount = ui.fetchedNames.size;
    const total = sim.head ? sim.head.header.chunks.count : 0;
    return h('section', { class: 'zone vault', 'aria-labelledby': 'z-vault' },
      h('h4', { id: 'z-vault' }, h('span', { 'aria-hidden': 'true', text: '🗄️ ' }), 'Vault — two copies of ciphertext'),
      h('p', { class: 'zone-sub', text: 'All a storage service ever sees. It cannot read it — and it does not know which chunk is which.' }),
      ...copies,
      cap && ui.step >= 3 ? h('label', { class: 'check', style: 'margin:.6rem 0 0;min-height:44px' }, h('input', { type: 'checkbox', checked: ui.ownerView, 'data-testid': 'owner-view', onchange: async (e) => { ui.ownerView = e.target.checked; if (ui.ownerView) await loadGroupMap(); renderZones(); } }), h('span', {}, h('span', { class: 'ct', text: 'Show the owner’s view' }), h('span', { class: 'cs', text: 'Colour each chunk by what your key says it holds. The vault cannot do this.' }))) : null,
      fetchedCount ? h('p', { class: 'counter', 'data-testid': 'fetch-counter', role: 'status', text: `Fetched ${fetchedCount} of ${total} chunks` }) : null);
  }

  async function loadGroupMap() {
    const cap = sim.pending ? sim.pending : sim.head;
    const capsule = sim.pending ? { base: sim.pending.base, capsuleId: sim.pending.made.capsuleId } : sim.head;
    if (!capsule) return;
    if (groupMapFor.id === capsule.capsuleId) return;
    try {
      const m = await sim.ownerView(sim.pending ? { base: sim.pending.base, files: sim.pending.made.files } : capsule);
      const map = new Map();
      for (const g of m.groups) for (const i of g.chunks) map.set(m.chunk_ct_sha256[i], g.name);
      groupMapFor = { id: capsule.capsuleId, map };
    } catch { groupMapFor = { id: null, map: null }; }
    void cap;
  }

  function youZone() {
    const recoveryShown = ui.keyShown && !ui.sealed;
    const keyBlock = h('div', { class: 'keybox' },
      h('p', { class: 'kv', style: 'margin:0' }, h('span', {}, 'Owner signing key (public) '), h('code', { text: shortHex(sim.owner.publicKey, 10, 6) })),
      h('p', { class: 'kv', style: 'margin:0' }, h('span', {}, 'The Reserve’s key (public) '), h('code', { text: shortHex(sim.reserveKey.publicKey, 10, 6) })),
      h('p', { class: 'kv', style: 'margin:0' }, h('span', {}, 'Recovery key '), h('code', { 'data-testid': 'recovery-mini', text: recoveryShown ? 'shown below, once' : ui.step >= 3 && ui.sealed ? 'RK1-••••-••••-…  (hidden: it is on your paper)' : 'not made yet' })));
    const rc = h('ol', { class: 'receipts', 'data-testid': 'receipts', 'aria-label': 'Signed receipts' }, sim.receipts.map((r) => receiptItem(r)));
    return h('section', { class: 'zone you', 'aria-labelledby': 'z-you' },
      h('h4', { id: 'z-you' }, h('span', { 'aria-hidden': 'true', text: '🗝️ ' }), 'You — keys and receipts'),
      h('p', { class: 'zone-sub', text: 'Only you hold what opens the capsule. Nothing here is ever sent anywhere.' }),
      keyBlock,
      sim.receipts.length ? rc : h('p', { class: 'mini', text: 'No receipts yet. A rest or a wake writes one: signed, and linked to the one before.' }));
  }

  function receiptItem(r, row) {
    return h('li', { class: 'receipt', 'data-seq': r.seq }, h('div', { class: 'rh' }, h('strong', { text: `#${r.seq} ${r.type}` }), h('span', { class: `pill ${row && (!row.sig_ok || !row.id_ok || !row.link_ok) ? 'bad' : 'ok'}`, text: row ? (row.sig_ok && row.id_ok && row.link_ok ? 'signature ✓ · link ✓' : 'does not verify') : 'signed' }), h('span', { class: 'mini', text: r.ts })),
      h('code', { text: `id ${shortHex(r.id, 10, 6)}${r.prev ? ` · prev ${shortHex(r.prev, 8, 4)}` : ' · prev —'}` }));
  }

  // ── the stage, step by step ──
  function head(n, title, intro) { return [h('p', { class: 'kicker', text: `Step ${n} of ${STEPS.length}` }), h('h3', { id: 'sim-step-title', tabindex: '-1', text: title }), intro ? h('p', { class: 'lede', style: 'margin-bottom:1rem;font-size:1rem', text: intro }) : null]; }
  const nextBtn = (label, to, disabled = false) => btn(label, () => go(to), 'btn primary', { disabled, 'data-testid': `next-${to}` });

  function step1() {
    const soulLine = new TextDecoder().decode(sim.sandbox ? sim.sandbox.get('core/SOUL.md') : new Uint8Array()).split('\n').find((l) => l.startsWith('I am')) || '';
    return [...head(1, 'Meet Aria', 'Aria is an AI agent — a machine, and her soul says so in its first line. She keeps the door of a pretend site, example.org, for a pretend owner. Everything about her is made up. Her memory is plain files: you can see them in the runtime below.'),
      h('div', { class: 'who' }, h('div', { class: 'av', 'aria-hidden': 'true', text: sim.agent.emoji }), h('div', {}, h('div', { class: 'nm', text: `${sim.agent.name} · ${sim.agent.role}` }), h('div', { class: 'st', text: `lineage: alex → ${sim.agent.slug} · a machine, and she says so` }))),
      h('blockquote', { class: 'soul-quote' }, plainMd(soulLine)),
      h('p', { class: 'hint', text: 'Her project pack for example.org holds the door’s notes, one skill and two tasks. Another door, other.org, has its own pack — you will see it stay sealed.' }),
      h('div', { class: 'row' }, nextBtn('Next: teach her something →', 2))];
  }

  function step2() {
    const out = h('div', { class: 'bubble-wrap', 'data-testid': 'teach-out', 'aria-live': 'polite' }, ...ui.chat.filter((m) => m.step === 2).map(bubbleOf));
    const input = h('input', { class: 'input', id: 'sim-teach', type: 'text', value: 'Visitors on Fridays get a free cup of tea.', maxlength: '200', 'aria-describedby': 'sim-teach-help' });
    const teach = (text) => busy(async () => {
      ui.chat.push({ step: 2, who: 'owner', text });
      const r = await sim.teach(text);
      ui.chat.push({ step: 2, who: 'agent', text: r.reply, refused: !r.ok, findings: r.findings });
      announce(r.ok ? 'Aria wrote it down.' : 'Aria refused: that looks like a credential.');
    });
    return [...head(2, 'Teach her something', 'Aria learns from her owner. Tell her one thing to remember — she writes it as a note in the door’s pack and records a growth event. Then try something she must refuse.'),
      h('form', { class: 'field', onsubmit: (e) => { e.preventDefault(); teach(input.value); } },
        h('label', { for: 'sim-teach', text: 'Tell Aria' }), h('div', { class: 'row', style: 'flex-wrap:nowrap' }, input, btn('Teach her', null, 'btn primary sm', { type: 'submit', 'data-testid': 'teach-go' })),
        h('span', { class: 'help', id: 'sim-teach-help', text: 'One short sentence. It stays in this page.' })),
      h('div', { class: 'row', style: 'margin:.6rem 0 1rem' }, btn('Tell her a made-up secret', () => teach(DEMO_SECRET_LINE), 'btn quiet sm', { 'data-testid': 'teach-secret' }), h('span', { class: 'mini', text: 'The text is obviously fake. Watch what she does — and what the scanner says.' })),
      out,
      note('', h('p', {}, h('strong', { text: 'Credentials are not memory. ' }), 'Aria refuses to write one down, and the capsule scan refuses to seal one — by name and line number, never by showing the text. The scan is a net, not a promise: it recognises the common shapes of a secret (keys, tokens, seed phrases, passwords in settings), so the allow-list — only named folders enter a capsule — is the main defence.')),
      h('div', { class: 'row', style: 'margin-top:1rem' }, nextBtn('Next: put Aria to rest →', 3))];
  }

  function bubbleOf(m) {
    if (m.who === 'owner') return H('div', { class: 'bubble visitor', text: m.text.includes(DEMO_SECRET_LINE) ? m.text.replace(DEMO_SECRET_LINE, '█████ (a made-up secret)') : m.text });   // the owner's own words: never rewritten
    return h('div', { class: 'bubble agent' }, H('span', { text: plainMd(m.text) }),                                                                                                        // the agent's own words: never rewritten
      m.findings && m.findings.length ? h('div', { class: 'mini', text: `Scanner: rule “${m.findings[0].rule}”, line ${m.findings[0].line} — never the text.` }) : null,
      h('div', { class: 'mini', text: `— ${sim.agent.name} · a machine (AI agent), answering from restored memory`.replace('answering from restored memory', m.step === 2 ? 'awake' : 'answering from restored memory') }));
  }

  // step 3 ---------------------------------------------------------------------------------------------------------------------
  function keyPanel() {
    const shown = ui.keyShown && !ui.sealed;
    const tip = h('p', { class: 'help', id: 'rk-tip', hidden: '', text: 'A passkey can be lost with its device; the recovery key is what brings your agent home.' });
    const info = h('button', { type: 'button', class: 'chip', style: 'min-width:44px;font-size:1rem', 'aria-label': 'Why a recovery key?', 'aria-expanded': 'false', 'aria-controls': 'rk-tip', title: 'A passkey can be lost with its device; the recovery key is what brings your agent home.', onclick: (e) => { const open = tip.hidden; tip.hidden = !open; e.currentTarget.setAttribute('aria-expanded', String(open)); } }, 'ⓘ');
    const check = h('input', { class: 'input', id: 'rk-check', type: 'text', spellcheck: 'false', autocapitalize: 'characters', autocomplete: 'off', placeholder: 'RK1-…', 'aria-describedby': 'rk-check-m' });
    const checkMsg = h('span', { class: 'msg neutral', id: 'rk-check-m', 'aria-live': 'polite' });
    const verify = () => {
      try { const k = parseRecoveryKey(check.value); const same = k.length === sim.recovery.key.length && k.every((b, i) => b === sim.recovery.key[i]); k.fill(0); checkMsg.className = `msg ${same ? 'ok' : 'bad'}`; checkMsg.textContent = same ? 'That matches your key ✓' : 'That is a valid key, but not this one.'; }
      catch (e) { checkMsg.className = 'msg bad'; checkMsg.textContent = e.message; }
    };
    return h('div', { class: 'panel flat', 'data-testid': 'key-panel' },
      h('p', { class: 'lbl', style: 'margin-top:0' }, 'Your recovery key ', info),
      tip,
      shown
        ? [h('code', { class: 'rk', 'data-testid': 'recovery-text', text: sim.recovery.text }),
          h('div', { class: 'row', style: 'margin:.6rem 0' }, btn('Copy', async () => { const ok = await copyText(sim.recovery.text); announce(ok ? 'Recovery key copied.' : 'Could not copy.'); }, 'btn quiet sm'), btn('Download (.txt)', () => download(`${sim.agent.slug}-recovery-key.txt`, sim.recoveryKeyFile(), 'text/plain'), 'btn quiet sm', { 'data-testid': 'rk-download' })),
          h('p', { class: 'help', text: 'Shown once. Write it on paper or save it in a password manager — somewhere only you can reach. If you lose every key, the memory is gone: no one, including us, can recover it.' }),
          h('label', { class: 'check', style: 'margin:.5rem 0' }, h('input', { type: 'checkbox', id: 'rk-saved', checked: ui.saved, 'data-testid': 'rk-saved', onchange: (e) => { ui.saved = e.target.checked; const b = $('#seal-go'); if (b) b.disabled = !ui.saved; } }), h('span', {}, h('span', { class: 'ct', text: 'I have written it down or saved it' }), h('span', { class: 'cs', text: 'It is a raw 32-byte key — the one thing that always brings Aria home.' }))),
          h('details', { class: 'evidence' }, h('summary', { text: 'Check my copy (type it back)' }), h('div', { class: 'field', style: 'margin:.4rem 0' }, h('label', { class: 'vh', for: 'rk-check', text: 'Type your recovery key to check it' }), check, checkMsg, btn('Check', verify, 'btn quiet sm', { style: 'margin-top:.4rem' })))]
        : h('p', { class: 'hint' }, 'The key was shown once and is now hidden here — it is on your paper. (This demo keeps a copy in memory so the story can go on; the download at the end can give it to you again.)'));
  }

  function step3() {
    const kids = [...head(3, 'Put Aria to rest', 'A rest is not a shutdown: Aria’s memory is sealed into an encrypted capsule, copied twice, tested with a real restore, and only then may the runtime go.'),
      note('warn', h('p', {}, h('strong', { text: 'Lose every key and the memory is gone. ' }), 'The capsule is encrypted on your side; the service holding it cannot read it, and no one can recover it for you.')),
      h('h4', { style: 'margin:1.2rem 0 .5rem', text: 'A · your keys' }), keyPanel(),
      h('h4', { style: 'margin:1.4rem 0 .5rem', text: 'B · seal the capsule' })];
    if (!ui.sealed) {
      kids.push(h('p', {}, 'Every file is scanned for credentials first, and the capsule only takes what a short allow-list names. Then each chunk is encrypted with its own key and the header is signed.'));
      if (ui.sealBlocked) {
        kids.push(note('warn', h('div', { 'data-testid': 'blocked-note' },
          h('p', {}, h('strong', { text: 'The scan stopped the rest. ' }), (ui.sealBlocked.findings.length === 1 ? '1 file looks like it holds a credential:' : `${ui.sealBlocked.findings.length} files look like they hold a credential:`)),
          h('ul', {}, ui.sealBlocked.findings.map((f) => h('li', {}, h('code', { text: f.path }), ` — rule `, h('code', { text: f.rule }), `, line ${f.line}`))),
          h('p', { class: 'mini', text: 'Only the file, the rule and the line are shown. The matched text is never printed, logged or kept.' }),
          h('div', { class: 'row' }, btn('Leave that file out and continue', () => doSeal('exclude'), 'btn primary', { 'data-testid': 'seal-exclude' }), btn('Keep Aria awake instead', () => { ui.sealBlocked = null; go(2); }, 'btn quiet')))));
      } else kids.push(h('div', { class: 'row' }, btn('Seal Aria’s memory', () => doSeal('fail'), 'btn primary', { id: 'seal-go', disabled: !ui.saved, 'data-testid': 'seal-go' }), !ui.saved ? h('span', { class: 'mini', text: 'Save the recovery key first.' }) : null));
    } else {
      kids.push(sealedView());
      kids.push(h('h4', { style: 'margin:1.4rem 0 .5rem', text: 'C · two copies, and a rehearsal' }));
      if (!ui.replicated) {
        kids.push(h('p', {}, 'Copy the capsule to two separate places, check each one without any key, then rehearse the restore into a clean place using the recovery key alone.'));
        kids.push(h('div', { class: 'row' }, btn('Copy twice and rehearse', () => doReplicate(), 'btn primary', { 'data-testid': 'replicate-go' })));
      } else {
        kids.push(h('ul', { class: 'checklist', 'data-testid': 'replicate-result' },
          ui.replicated.copies.map((c) => h('li', {}, h('span', { class: c.ok ? 'ok' : 'bad', text: c.ok ? '✓' : '✗' }), ` ${c.adapter}: every object present, hashes and signature verify — no key needed`)),
          h('li', {}, h('span', { class: ui.replicated.drill.ok ? 'ok' : 'bad', text: ui.replicated.drill.ok ? '✓' : '✗' }), ` Rehearsal: restored ${ui.replicated.drill.files_restored} of ${ui.replicated.drill.files_total} files with the recovery key alone; ${ui.replicated.drill.probes.filter((p) => p.ok).length} of ${ui.replicated.drill.probes.length} health probes pass (${ui.replicated.drill.probes.map((p) => p.id).join(', ')}).`)));
        kids.push(h('div', { class: 'row', style: 'margin-top:1rem' }, nextBtn('Next: empty the runtime →', 4, !(ui.replicated.drill.ok && ui.replicated.copies.every((c) => c.ok)))));
      }
    }
    return kids;
  }

  function sealedView() {
    const s = ui.sealed;
    const hdr = s.header;
    const m = ui.ownerManifest;
    const loss = s.report;
    return h('div', { 'data-testid': 'sealed' },
      note('ok', h('p', {}, h('strong', { text: `Sealed capsule #${s.seq}. ` }), `${loss.included.length} files in ${new Set(loss.included.map((f) => f.group)).size} groups · ${hdr.chunks.count} encrypted chunks · ${loss.blocked.length} left out.`)),
      h('p', { class: 'lbl', style: 'margin:1rem 0 .3rem', text: 'Loss report — what did not go in' }),
      loss.blocked.length ? h('ul', { class: 'checklist', 'data-testid': 'loss' }, loss.blocked.map((b) => h('li', {}, h('span', { class: 'bad', text: '✗' }), ' ', h('code', { text: b.path }), ` — ${b.reason}`))) : h('p', { class: 'hint', text: 'Nothing was left out.' }),
      h('div', { class: 'two-views' },
        h('div', { class: 'view service' }, h('h4', { text: 'What the service would see' }),
          h('pre', { tabindex: '0', role: 'region', 'aria-label': 'The public header', 'data-testid': 'service-view', text: JSON.stringify({ ...hdr, wrapped_keys: hdr.wrapped_keys.map((k) => ({ kid: k.kid, type: k.type, '…': 'wrapped key' })) }, null, 2) }),
          h('p', { class: 'mini', text: `Plus capsule.sig (${s.sigChars} characters), manifest.enc (${hdr.manifest.bytes} bytes) and ${hdr.chunks.count} chunk files. No names, no paths, no words.` }),
          h('details', { class: 'evidence' }, h('summary', { text: 'The chunk fingerprints (SHA-256 of each ciphertext file)' }), h('pre', { tabindex: '0', role: 'region', 'aria-label': 'Chunk fingerprints', 'data-testid': 'chunk-names', text: s.objects.filter((o) => o.name.startsWith('chunks/')).map((o) => `${o.name.slice(7, -6)}  ${o.bytes} B`).join('\n') }))),
        h('div', { class: 'view owner' }, h('h4', { text: 'What only your key can read' }),
          m ? h('pre', { tabindex: '0', role: 'region', 'aria-label': 'The decrypted manifest', 'data-testid': 'owner-view-text', text: manifestSummary(m) }) : h('p', { class: 'mini', text: 'Opening…' }))),
      h('p', { class: 'mini', style: 'margin-top:.6rem', text: `Signature: ${shortHex(s.sigText, 16, 6)} — verifies against the owner key in this page ✓` }));
  }

  function manifestSummary(m) {
    const lines = [`agent: ${m.agent.name} (${m.agent.slug}) · lineage ${m.agent.lineage.join(' → ')}`, ''];
    for (const g of m.groups) lines.push(`${g.name}  — ${g.chunks.length} chunk${g.chunks.length === 1 ? '' : 's'}, ${g.bytes} bytes`);
    lines.push('', 'files:');
    for (const f of m.files) lines.push(`  ${f.path}`);
    lines.push('', 'growth: ' + (m.growth.length ? m.growth.map((g) => g.type).join(', ') : 'none yet'));
    lines.push('blocked: ' + (m.blocked.length ? m.blocked.map((b) => `${b.path} (${b.reason})`).join('; ') : 'none'));
    lines.push('probes: ' + m.probes.map((p) => p.id).join(', '));
    return lines.join('\n');
  }

  async function doSeal(onSecret) {
    await busy(async () => {
      ui.keyShown = false;
      const r = await sim.seal({ onSecret });
      if (!r.ok) { ui.sealBlocked = r; ui.keyShown = true; announce('The scan stopped the rest: a file looks like a credential.'); return; }
      ui.sealBlocked = null;
      const sigBytes = sim.pending.made.files.get('capsule.sig');
      ui.sealed = { ...r, sigChars: sigBytes.length, sigText: new TextDecoder().decode(sigBytes) };
      try { ui.ownerManifest = await sim.ownerView({ base: sim.pending.base, files: sim.pending.made.files }); } catch (e) { console.error('[sim] owner view', e); ui.ownerManifest = null; }
      groupMapFor = { id: null, map: null };
      announce(`Sealed: ${r.header.chunks.count} encrypted chunks.`);
    });
  }

  async function doReplicate() {
    await busy(async () => {
      const copies = await sim.replicate();
      await sleep(pace());
      const drill = await sim.drill();
      ui.replicated = { copies, drill };
      announce(drill.ok ? 'Two copies verified and the rehearsal passed.' : 'The rehearsal failed.');
    });
  }

  // step 4 ---------------------------------------------------------------------------------------------------------------------
  function step4() {
    const kids = [...head(4, 'Empty the runtime', 'Two verified copies exist and a rehearsed restore worked. Now the runtime — the only place Aria’s memory is readable — can go. No AI decides deletion: you do.')];
    if (sim.state !== 'resting') {
      kids.push(note('', h('p', {}, 'The Reserve will refuse to reclaim anything unless both copies verified and the rehearsal passed — and unless you say so.')));
      kids.push(h('div', { class: 'row' }, btn('I approve: empty Aria’s runtime', () => busy(async () => { const r = await sim.reclaim({ approved: true }); ui.lastReceipt = r; ui.fetchedNames = new Set(); announce('The runtime was emptied. Aria is resting.'); }), 'btn primary', { 'data-testid': 'approve-reclaim' })));
    } else {
      const r = sim.receipts[0];
      kids.push(note('ok', h('p', {}, h('strong', { text: 'Aria is resting. ' }), 'Her runtime is empty. She exists only as two copies of ciphertext and your keys — and a signed receipt says so.')),
        h('ul', { class: 'receipts', style: 'margin-top:1rem' }, receiptItem(r)),
        h('details', { class: 'evidence' }, h('summary', { text: 'Read the receipt' }), h('pre', { class: 'code', tabindex: '0', 'data-testid': 'receipt-json', text: JSON.stringify(r, null, 2) })),
        h('div', { class: 'row', style: 'margin-top:1rem' }, nextBtn('Next: a visitor rings the bell →', 5)));
    }
    return kids;
  }

  // step 5 ---------------------------------------------------------------------------------------------------------------------
  function step5() {
    const log = h('div', { class: 'chat-log', 'data-testid': 'chat-log', role: 'log', 'aria-live': 'polite', 'aria-label': 'Visitor chat' }, ...ui.chat.filter((m) => m.step === 5).map((m) => (m.who === 'visitor' ? H('div', { class: 'bubble visitor', text: m.text }) : m.who === 'note' ? h('div', { class: 'bubble sys', text: m.text }) : h('div', { class: 'bubble agent' }, H('span', { text: plainMd(m.text) }), h('div', { class: 'mini', text: m.marker })))));   // a visitor's words and the agent's answer are shown as they are (raw H); only the page's own notes follow the character
    (globalThis.requestAnimationFrame || queueMicrotask)(() => { log.scrollTop = log.scrollHeight; });         // the log is rebuilt on every message and would start at the top: show the newest line (matters most on a narrow screen)
    const input = h('input', { class: 'input', id: 'sim-ask', type: 'text', maxlength: '200', placeholder: 'Say something to Aria…', 'aria-label': 'A visitor’s message' });
    const send = (text) => { const t = String(text).trim(); if (!t) return; input.value = ''; doRing(t); };
    const kids = [...head(5, 'A visitor rings the bell', 'Aria is asleep and nothing is running. A visitor types in the chat on the door. The bell — plain HTTP, no model — notices, asks the Reserve to wake Aria for example.org, and the Reserve fetches only what that one door needs.')];
    if (sim.state === 'resting') {
      const lost = sim.copies[0].lost;
      kids.push(h('div', { class: 'row', style: 'margin:0 0 1rem' }, btn(lost ? 'Copy 1 is deleted' : 'First, delete copy 1 (a disk dies)', () => { sim.deleteCopy(0); render(); announce('Copy 1 was deleted.'); }, 'btn quiet sm', { disabled: lost, 'data-testid': 'delete-copy-1' }), h('span', { class: 'mini', text: lost ? 'Aria will wake from copy 2.' : 'Optional: make it harder. She should still wake, from copy 2.' })));
    }
    kids.push(h('div', { class: 'chat' }, log,
      h('form', { class: 'chat-form', onsubmit: (e) => { e.preventDefault(); send(input.value); } }, h('label', { class: 'vh', for: 'sim-ask', text: 'A visitor’s message' }), input, btn('Send', null, 'btn primary sm', { type: 'submit', 'data-testid': 'ask-send' }))),
    h('div', { class: 'chips', style: 'margin:.7rem 0', role: 'group', 'aria-label': 'Things to ask' }, SUGGESTIONS.map((q) => h('button', { type: 'button', class: 'btn quiet sm', style: 'font-weight:500', onclick: () => send(q), text: q }))));
    if (ui.lastWake) {
      const w = ui.lastWake;
      kids.push(h('div', { class: 'panel flat', 'data-testid': 'wake-panel', style: 'margin-top:.6rem' },
        h('p', { class: 'counter', 'data-testid': 'wake-counter', text: w.ok ? `Fetched ${w.fetched.length} of ${w.chunkTotal} chunks — Core and example.org. ${w.chunkTotal - w.fetched.length} stayed asleep.` : `The wake failed: ${w.message || w.class}` }),
        w.ok ? h('p', { class: 'mini', text: `Served by: ${[...new Set(w.fetched.map((f) => f.copy))].join(', ')}${sim.copies[0].lost ? ' (copy 1 was deleted, so the Reserve fell through to copy 2)' : ''}. Other doors’ packs and the owner’s private notes were never fetched.` }) : null,
        w.ok ? h('ul', { class: 'checklist', 'data-testid': 'probes' }, w.probes.map((p) => h('li', {}, h('span', { class: p.ok ? 'ok' : 'bad', text: p.ok ? '✓' : '✗' }), ` probe: ${p.id}`))) : null));
    }
    if (ui.chat.some((m) => m.step === 5 && m.who === 'agent')) kids.push(h('div', { class: 'row', style: 'margin-top:1rem' }, nextBtn('Next: let Aria rest again →', 6)));
    return kids;
  }

  async function doRing(text) {
    await busy(async () => {
      ui.chat.push({ step: 5, who: 'visitor', text });
      if (sim.state === 'resting') {
        ui.chat.push({ step: 5, who: 'note', text: '🛕 Aria is waking — one moment' });
        ui.fetchedNames = new Set();
        render();
        let counter = 0;
        const w = await sim.wake(text, {
          onFetch: async (info) => { if (info.rel.startsWith('chunks/') && info.copy) { ui.fetchedNames.add(info.rel.slice(7, -6)); counter += 1; if (counter) { renderZones(); await sleep(pace()); } } },
        });
        ui.lastWake = w;
        if (!w.ok) { ui.chat.push({ step: 5, who: 'note', text: `Aria could not wake (${w.class}). She stays asleep; nothing was half-restored.` }); announce('The wake failed.'); return; }
        groupMapFor = { id: null, map: null };
        if (ui.ownerView) await loadGroupMap();
      }
      const a = await sim.ask(text);
      ui.chat.push({ step: 5, who: 'agent', text: a.text, marker: a.marker });
      announce('Aria answered.');
    });
  }

  // step 6 ---------------------------------------------------------------------------------------------------------------------
  function step6() {
    const kids = [...head(6, 'Rest again — and a receipt chain', 'After a quiet while Aria rests again. A capsule is a full snapshot, so the Reserve first carries forward everything she did not wake up with — opened on your side, with your key — then seals, copies, rehearses and, with your approval, empties the runtime.')];
    if (!ui.rested2) {
      kids.push(h('div', { class: 'row' }, btn('I approve: let Aria rest again', () => busy(async () => {
        ui.progress = [];
        const r = await sim.restAgain({ approved: true });
        ui.rested2 = r;
        ui.fetchedNames = new Set();
        groupMapFor = { id: null, map: null };
        ui.chain = await sim.verifyReceipts();
        announce(r.ok ? 'Aria is resting again. Three receipts, all verified.' : 'The rest failed.');
      }), 'btn primary', { 'data-testid': 'rest-again' })));
    } else {
      const r = ui.rested2;
      kids.push(note('ok', h('p', {}, h('strong', { text: 'Aria is resting again. ' }), `Carried forward ${r.carried} file${r.carried === 1 ? '' : 's'} from the groups that stayed asleep, sealed capsule #${r.sealed.seq} (it names #${r.sealed.seq - 1} as its predecessor), copied it twice, rehearsed a restore, emptied the runtime.`)));
      kids.push(h('h4', { style: 'margin:1.2rem 0 .5rem', text: 'The receipt chain — verified in this page' }));
      kids.push(h('ol', { class: 'receipts', 'data-testid': 'chain' }, sim.receipts.map((rc, i) => receiptItem(rc, ui.chain && ui.chain.rows[i]))));
      kids.push(h('p', { class: 'mini', text: ui.chain && ui.chain.ok ? `All ${ui.chain.count} receipts: id recomputed ✓, Ed25519 signature checked against the owner key ✓, each one names the one before ✓.` : 'The chain does not verify.' }));
      kids.push(h('div', { class: 'row', style: 'margin-top:.6rem' }, btn('Edit one receipt by a single second, then verify again', () => busy(async () => { ui.tamper = await sim.tamperedChain(1); announce('The edited chain does not verify.'); }), 'btn quiet sm', { 'data-testid': 'tamper-receipt' })));
      if (ui.tamper) kids.push(h('div', { class: 'result bad', role: 'status', 'data-testid': 'tamper-result' }, `The edited chain fails: ${[...new Set(ui.tamper.errors.map((e) => e.code))].join(', ')} — ${ui.tamper.errors[0].message}. A receipt is evidence, not a log line.`));
      kids.push(h('div', { class: 'row', style: 'margin-top:1rem' }, nextBtn('Next: try to break it →', 7)));
    }
    return kids;
  }

  // step 7 ---------------------------------------------------------------------------------------------------------------------
  const BREAKS = [
    ['flip-chunk', 'Flip one bit in a chunk'], ['swap-chunks', 'Swap two chunks'], ['flip-header', 'Change the public header'],
    ['flip-manifest', 'Flip a bit in the manifest'], ['wrong-key', 'Use the wrong key'], ['stranger', 'Present a stranger’s capsule'],
  ];
  function step7() {
    const kids = [...head(7, 'Break it', 'Everything that matters is checked, and checked before anything is trusted. Tamper with a copy of the capsule and see what the restore says — every failure is loud, specific, and leaves nothing half-restored.'),
      h('div', { class: 'breaks' }, BREAKS.map(([k, label]) => btn(label, () => busy(async () => { ui.broke[k] = await sim.breakIt(k); ui.lastBreak = k; announce('The restore refused.'); }), 'btn quiet break', { 'data-testid': `break-${k}` })))];
    const r = ui.lastBreak ? ui.broke[ui.lastBreak] : null;
    if (r) {
      kids.push(h('div', { class: `result ${r.unavailable ? '' : r.class ? 'bad' : 'ok'}`, 'data-testid': 'break-result', role: 'status' },
        r.unavailable ? r.message : [h('p', { style: 'margin:0 0 .4rem' }, h('strong', { text: r.what })),
          h('p', { style: 'margin:0 0 .3rem' }, 'Keyless check: ', h('strong', { text: r.verifyOk ? 'passes (this attack needs a key to notice)' : `fails — ${r.verifyClasses.join(', ')}` })),
          h('p', { style: 'margin:0 0 .3rem' }, 'Restore: ', h('strong', { text: r.class ? `refused — ${r.class}` : 'accepted' }), r.message ? ` — ${r.message}` : ''),
          r.why ? h('p', { style: 'margin:0 0 .3rem' }, r.why) : null,
          h('p', { class: 'mini', style: 'margin:0', text: `Files restored: ${r.restoredFiles}. Nothing partial is ever kept.` })]));
    }
    kids.push(h('div', { class: 'row', style: 'margin-top:1rem' }, nextBtn('Next: take it home →', 8)));
    return kids;
  }

  // step 8 ---------------------------------------------------------------------------------------------------------------------
  function step8() {
    const dl = (name, entries) => { if (!entries) { announce('Nothing to download: that copy is gone.'); return; } download(name, makeZip(entries), 'application/zip'); };
    return [...head(8, 'Take it home', 'Everything you just watched is yours to keep: the capsule, both copies, and the key. They are ordinary files.'),
      h('div', { class: 'row' },
        btn('⬇ Capsule (.zip)', () => dl(`${sim.agent.slug}-capsule.zip`, sim.exportCapsule()), 'btn primary', { 'data-testid': 'dl-capsule' }),
        btn('⬇ Copy 1 (.zip)', () => dl(`${sim.agent.slug}-copy-1.zip`, sim.exportCapsule(0)), 'btn quiet', { 'data-testid': 'dl-copy-1', disabled: sim.copies[0].lost && !sim.copies[0].objects.size }),
        btn('⬇ Copy 2 (.zip)', () => dl(`${sim.agent.slug}-copy-2.zip`, sim.exportCapsule(1)), 'btn quiet', { 'data-testid': 'dl-copy-2' }),
        btn('⬇ Recovery key (.txt)', () => download(`${sim.agent.slug}-recovery-key.txt`, sim.recoveryKeyFile(), 'text/plain'), 'btn quiet', { 'data-testid': 'dl-key' })),
      note('warn', h('p', {}, h('strong', { text: 'Say it plainly: ' }), 'if you lose every key, the memory is gone. The service that holds a capsule cannot read it — which is exactly why it cannot get it back for you.')),
      h('p', { class: 'hint', text: 'Honest limits: this is a simulation with a synthetic agent and a tiny deterministic brain. It shows the shape of the real thing — the same capsule format, the same checks — not a deployment, and not a promise about any service.' }),
      h('div', { class: 'row', style: 'margin-top:1rem' }, btn('↺ Start over', () => restart(who), 'btn quiet', { 'data-testid': 'start-over' }))];
  }

  /** Back to step 1 — with the same character, or another one of the family (the library's tap). Nothing is sealed by this: a human taps the steps. */
  async function restart(character = who) {
    who = character && character.slug !== ARIA.slug ? character : null;
    sw = swapFor(who); followLede();
    sim = await Sim.create({ character: who }); bind();
    Object.assign(ui, { step: 1, reached: 1, saved: false, sealed: null, sealBlocked: null, replicated: null, ownerManifest: null, chat: [], broke: {}, keyShown: true, ownerView: false, lastWake: null, rested2: null, fetchedNames: new Set(), tamper: null, lastBreak: null, chain: null });
    groupMapFor = { id: null, map: null }; logEl.replaceChildren(); for (const e of sim.events) addLog(e); render(true);
    return sim.agentInfo();
  }

  const STAGES = { 1: step1, 2: step2, 3: step3, 4: step4, 5: step5, 6: step6, 7: step7, 8: step8 };

  function renderSteps() {
    stepsEl.replaceChildren(...STEPS.map(([n, label], i) => {
      const k = i + 1;
      const b = h('button', { type: 'button', class: `stepbtn${k < ui.reached && k !== ui.step ? ' done' : ''}`, disabled: k > ui.reached, 'aria-current': k === ui.step ? 'step' : null, 'data-step': k, onclick: () => go(k) }, h('b', { text: n }), label);
      return h('li', {}, b);
    }));
  }

  function render(focus = false, keep = undefined) {
    const fk = keep === undefined ? (focus ? null : focusKey()) : keep;
    renderSteps();
    stage.replaceChildren(...STAGES[ui.step]().filter(Boolean));
    renderZones();
    stage.setAttribute('data-step', String(ui.step));
    root.setAttribute('data-sim-step', String(ui.step));
    // an earlier step is a recap: its action buttons are off (the story only moves forward); the way on and the stepper stay live
    if (ui.step < ui.reached) for (const el of stage.querySelectorAll('button:not([data-testid^="next-"]), input, textarea')) el.disabled = true;
    if (ui.busy) for (const b of stage.querySelectorAll('button')) b.disabled = true;
    if (focus) { const t = $('#sim-step-title'); if (t) t.focus({ preventScroll: false }); }
    else if (fk && !ui.busy) { const el = stage.querySelector(fk); if (el && !el.disabled) el.focus({ preventScroll: true }); else { const t = $('#sim-step-title'); if (t) t.focus({ preventScroll: true }); } }
    window.__sim = { get step() { return ui.step; }, sim, ui };
  }
  render();
  const api = { go, sim: () => sim, pick: restart, agent: () => sim.agentInfo() };
  window.__osk && (window.__osk.simulator = api);
  return api;
}
