// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// REGRESSION (integration findings I-1 and I-2, task I, 28 Nov 2026 — docs/INTEGRATION-ISSUES.md):
// every file the Door Kit writes starts with an HTML comment (`<!-- SPDX-License-Identifier … -->`). Markup is not words:
//   I-1 · the SOUL's first comment line was taken as the agent's TAGLINE, so a woken Aria introduced herself to a visitor with a licence header;
//   I-2 · a comment line at the top of a memory file was indexed as a remembered FACT, so a question that shared a word with a licence header ("license", "public", "door")
//         was answered "From what I remember: <!-- SPDX-… -->".
// Both through the real loader (scope.mjs) and the real brain; a mutant that stops stripping comments must fail these.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { loadScope } from '../src/scope.mjs';
import { createBrain } from '../src/adapters/brain-local.mjs';
import { scanForSecrets } from '../src/capsule-bridge.mjs';
import { makeTmp, cleanupAfterAll } from './helpers/tmp.mjs';

cleanupAfterAll();
// REUSE-IgnoreStart
const SPDX = '<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->\n<!-- SPDX-FileCopyrightText: 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana -->\n<!-- Derived by ohana from ohana.config.json: public facts of this door only. -->';
// REUSE-IgnoreEnd
const put = async (dir, rel, text) => { await mkdir(dirname(join(dir, rel)), { recursive: true }); await writeFile(join(dir, rel), text); };

async function world({ soul, memory }) {
  const dir = await makeTmp('scope-comments-');
  await put(dir, 'core/SOUL.md', soul);
  await put(dir, 'core/fork.json', JSON.stringify({ lineage: ['owner', 'aria'] }));
  await put(dir, 'project-packs/a.example/memory/door.md', memory);
  return dir;
}
const AGENT = { name: 'Aria', emoji: '🌺', role: 'door steward' };

describe('HTML comments are markup, not words (I-1, I-2)', () => {
  test('I-1 · the tagline is the first line of words — never a leading <!-- … --> comment, single- or multi-line, closed or not', async () => {
    for (const lead of [`${SPDX}\n`, '<!-- a comment\nthat runs over two lines -->\n', `${SPDX}\n<!-- and another -->\n`]) {
      const dir = await world({ soul: `${lead}# Aria 🌺\n\nI am **Aria**, a steward of the garden. A machine, and I say so.\n`, memory: '- x y z\n' });
      const s = await loadScope(dir, { project: 'project:a.example', actor: 'visitor', agent: AGENT });
      assert.match(s.soul.tagline, /^I am \*\*Aria\*\*, a steward of the garden/, JSON.stringify(lead.slice(0, 30)));
      assert.ok(!s.soul.tagline.includes('<!--') && !s.soul.tagline.includes('SPDX'));
    }
    // a soul that is ONLY a comment has no tagline at all (never the comment); a comment that is never closed runs to the end, as in HTML
    for (const soul of [`${SPDX}\n`, '<!-- never closed\n# Aria\n\nI am Aria, hidden inside the comment.\n']) {
      const dir = await world({ soul, memory: '- x y z\n' });
      assert.equal((await loadScope(dir, { project: 'project:a.example', actor: 'visitor', agent: AGENT })).soul.tagline, '', JSON.stringify(soul.slice(0, 24)));
    }
  });

  test('I-1 · through the real brain: "who are you?" never shows markup to the visitor', async () => {
    const dir = await world({ soul: `${SPDX}\n# Aria\n\nI keep the door of Aria Door.\n`, memory: '- x y z\n' });
    const s = await loadScope(dir, { project: 'project:a.example', actor: 'visitor', agent: AGENT });
    const r = createBrain({ scan: scanForSecrets }).answer({ soul: s.soul, facts: s.facts, skills: s.skills, tasks: s.tasks, message: 'who are you?', context: { actor: 'visitor', project: 'project:a.example' } });
    assert.match(r.text, /I am a machine/);
    assert.match(r.text, /I keep the door of Aria Door/);
    assert.ok(!/<!--|-->|SPDX/.test(r.text), r.text);
  });

  test('I-2 · a comment line in a memory file is not a fact (a one-line comment, a multi-line comment, a comment between facts)', async () => {
    const memory = `${SPDX}\n# The door: Aria Door\n\n- Address: https://a.example\n<!-- an editor's note\nover two lines -->\n- Kept by: Example Owner\n- The tea is synthetic sencha. <!-- inline note -->\n`;
    const dir = await world({ soul: '# Aria\n\nI am Aria.\n', memory });
    const s = await loadScope(dir, { project: 'project:a.example', actor: 'visitor', agent: AGENT });
    assert.deepEqual(s.facts.map((f) => f.text), ['Address: https://a.example', 'Kept by: Example Owner', 'The tea is synthetic sencha.']);
    for (const q of ['what license do the public facts of this door carry?', 'tell me the editor note about the door']) {
      const r = createBrain({ scan: scanForSecrets }).answer({ soul: s.soul, facts: s.facts, skills: [], tasks: [], message: q, context: { actor: 'visitor', project: 'project:a.example' } });
      assert.ok(!/<!--|-->|SPDX|editor/.test(r.text), `${q} → ${r.text}`);
    }
  });

  test('I-2 · real words next to comment-like text are kept (an HTML tag that is not a comment, a comment-looking phrase inside a word list)', async () => {
    const dir = await world({ soul: '# Aria\n\nI am Aria.\n', memory: '- The sign says <b>open</b> every day.\n- Use the arrow -> to continue; "<!" alone is not a comment.\n' });
    const s = await loadScope(dir, { project: 'project:a.example', actor: 'visitor', agent: AGENT });
    assert.equal(s.facts.length, 2);
    assert.match(s.facts[0].text, /<b>open<\/b> every day/);
    assert.match(s.facts[1].text, /arrow -> to continue/);
  });
});
