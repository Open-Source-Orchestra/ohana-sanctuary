// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// render.test.mjs — family.js run in Node (no document): the pure renderHTML() and select() of window.OhanaFamily:
//   · every member of family.json becomes a card, in registry order, with its name, meaning, "what I do", lesson, doors, credit, the machine line
//   · every drawing is role=img with a name that says "machines of the ʻohana" and is focusable (tabindex) — the fox gets its mount point and label
//   · data-pages filters by door, unknown doors are refused, the ✕ is there once per grid, the crow carries his canon call and lore
//   · text is escaped (a registry string with <b> never becomes markup) · the fox module is bundled verbatim (byte-equal to wallet-friends' fox.js minus its header and export keywords)
//   · MUTATION TWINS: a registry whose member lost its page list, and a script without the machines line, are caught by the same assertions
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PKG, WF } from '../tools/build.mjs';

const code = readFileSync(join(PKG, 'family.js'), 'utf8');
const reg = JSON.parse(readFileSync(join(PKG, 'family.json'), 'utf8'));
function load(src = code) { const g = {}; new Function('globalThis', src.replace(/\bglobalThis\.OhanaFamily\b/g, 'globalThis.OhanaFamily'))(g); return g.OhanaFamily; }
const F = load();
const count = (h, re) => (h.match(re) || []).length;
const escape = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

describe('ohana-family · renderHTML in Node', () => {
  it('every member becomes a card, in order, with the words the registry holds', () => {
    const h = F.renderHTML();
    const ids = [...h.matchAll(/class="of-card" data-member="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(ids, Object.keys(reg.members), 'registry order');
    for (const [id, m] of Object.entries(reg.members)) {
      for (const k of ['name', 'meaning', 'personality', 'does', 'lesson', 'doc']) assert.ok(h.includes(escape(m[k])), id + '.' + k + ' on the card');
      for (const p of m.pages) assert.ok(h.includes(escape(reg.doors[p].label)), id + ' lives on ' + p);
    }
    assert.equal(count(h, /<li class="of-card"/g), Object.keys(reg.members).length);
    assert.equal(count(h, /class="of-x" aria-label="close the family">✕/g), 1, 'one ✕ per grid');
    assert.match(h, /the ʻohana are machines and say so/);
    assert.ok(h.includes(escape(reg.line)) && h.includes(escape(reg.credit)));
  });
  it('every drawing has a role, a name that says machines, and keyboard focus; the fox has its mount point', () => {
    const h = F.renderHTML();
    const wraps = count(h, /class="wf-wrap wf-wrap--auto" role="img" tabindex="0" aria-label="[^"]*a drawing made by machines of the ʻohana"/g);
    const foxes = count(h, /class="of-fox" data-fox="kujo" data-label="KuJo, a fox with an ukulele — a drawing made by machines of the ʻohana"/g);
    assert.equal(wraps + foxes, Object.keys(reg.members).length);
    assert.equal(foxes, 1);
    assert.equal(count(h, /class="wf-sp wf-sp1"/g), wraps, 'three sparkle layers per drawing (one of each)');
    assert.ok(/<svg focusable="false" aria-hidden="true" /.test(h), 'the inline svg is decorative inside its named wrap');
  });
  it('data-pages filters by door; an unknown door is refused; everyone when empty', () => {
    const onStage = F.select('buskerbot');
    assert.deepEqual(onStage, Object.keys(reg.members).filter((id) => reg.members[id].pages.includes('buskerbot')));
    assert.ok(!onStage.includes('waihona') && onStage.includes('mele') && onStage.includes('kaaak'));
    assert.deepEqual(F.select(''), Object.keys(reg.members));
    assert.deepEqual(F.select('support steward'), Object.keys(reg.members).filter((id) => reg.members[id].pages.some((p) => p === 'support' || p === 'steward')));
    assert.throws(() => F.select('nope'), /unknown door\(s\) nope/);
    assert.equal(count(F.renderHTML({ pages: 'buskerbot' }), /<li class="of-card"/g), onStage.length);
  });
  it('the crow carries his canon call and lore as data on the card; the doc is a code span unless a docBase is given', () => {
    const h = F.renderHTML();
    assert.ok(h.includes('data-call="KAAAK!!! I&#39;M KAAAK — KICK ASS AGENT ASSISTANT KIT"'));
    assert.ok(h.includes('crow assistant since he first started building agents'));
    assert.ok(h.includes('<code>docs/QUICKSTART.md</code>') && !/<a\s/.test(h), 'no link without a base (the repository is not public yet)');
    const h2 = F.renderHTML({ docBase: 'https://example.invalid/repo' });
    assert.ok(h2.includes('href="https://example.invalid/repo/docs/QUICKSTART.md"'));
  });
  it('escapes the registry text; the fox module is bundled verbatim', () => {
    const h = load(code.replace('"Sings while he explains; never rushes a stranger."', '"<b onmouseover=x>hi</b>"')).renderHTML();
    assert.ok(h.includes('&lt;b onmouseover=x&gt;hi&lt;/b&gt;') && !h.includes('<b onmouseover'));
    const fox = readFileSync(join(WF, 'art', 'kujo', 'fox.js'), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n').replace(/^export default mountFox;\s*$/m, '').replace(/^export (const|function|let)/gm, '$1');
    assert.ok(code.includes(fox), 'fox.js is inside family.js, as drawn');
  });
});

describe('ohana-family · one member alone (the shelves of the library, a door\'s own layout)', () => {
  it('memberHTML(id) draws every member of the registry by itself — the fox as his mount point, everyone else as a named wf-wrap with sparkles; an unknown id is refused', () => {
    for (const [id, m] of Object.entries(reg.members)) {
      const h = F.memberHTML(id);
      if (m.art === 'wallet-friends:kujo') assert.ok(h.startsWith('<div class="of-fox" data-fox="kujo"'), id);
      else { assert.ok(h.startsWith('<div class="wf-wrap wf-wrap--auto" role="img" tabindex="0" aria-label="' + escape(m.name)), id); assert.ok(h.includes('data-friend="' + id + '"') && h.includes('a drawing made by machines of the ʻohana') && count(h, /class="wf-sp /g) === 3, id); }
    }
    assert.throws(() => F.memberHTML('nobody'), /no member nobody/);
    for (const k of ['mountMember', 'cards', 'speak', 'mountAll']) assert.equal(typeof F[k], 'function', k + ' is exported for a page that lays the family out itself');
    assert.deepEqual(F.states, ['idle', 'wave', 'cheer', 'shield']);
  });
  it('the crow is the only member with a call, and his call is the canon line — one voice, held in the registry once', () => {
    const callers = Object.entries(reg.members).filter(([, m]) => m.call).map(([id]) => id);
    assert.deepEqual(callers, ['kaaak']);
    assert.equal(reg.members.kaaak.call, "KAAAK!!! I'M KAAAK — KICK ASS AGENT ASSISTANT KIT");
    assert.equal(count(code, /KICK ASS AGENT ASSISTANT KIT/g), 1, 'the words live in the registry alone; speak() reads them — no second copy in the script');
  });
});

describe('ohana-family · mutation twins', () => {
  it('a member without pages, a grid without the machines line, a second ✕ — each is caught', () => {
    const noPages = load(code.replace('"pages":["buskerbot","sanctuary"],"art":"own:nalu"', '"pages":[],"art":"own:nalu"'));
    assert.ok(!noPages.select('buskerbot').includes('nalu'), 'the twin: nalu vanished from the stage (the registry test would flag empty pages)');
    const noMachine = load(code.replace('the ʻohana are machines and say so', 'built with love'));
    assert.doesNotMatch(noMachine.renderHTML(), /machines and say so/);
    const twoX = load(code.replace('<ul class="of-grid">', '<button class="of-x" aria-label="close the family">✕</button><ul class="of-grid">'));
    assert.notEqual(count(twoX.renderHTML(), /class="of-x" aria-label="close the family">✕/g), 1);
    const lostArt = load(code.replace('"nalu": "<svg', '"nalu-gone": "<svg'));
    assert.throws(() => lostArt.memberHTML('nalu'), /no art for nalu/, 'the twin: a member whose drawing vanished cannot be mounted alone either');
    const secondVoice = load(code.replace('b.textContent = m.call;', "b.textContent = 'KAAAK!!! I\\'M KAAAK — KICK ASS AGENT ASSISTANT KIT';"));
    assert.notEqual(count(String(secondVoice.memberHTML && code.replace('b.textContent = m.call;', "b.textContent = 'KAAAK!!! I\\'M KAAAK — KICK ASS AGENT ASSISTANT KIT';")), /KICK ASS AGENT ASSISTANT KIT/g), 1, 'the twin: a script that carried the words itself has two voices');
  });
});
