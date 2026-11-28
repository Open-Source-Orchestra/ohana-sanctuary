// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The 3-page sample static site (templates/site-starter/ is generated from this module by tools/build-artifacts.mjs and a test
// keeps the two identical). Words CC BY-SA 4.0; synthetic content only. PURE: no node:, no fs, no process.
import { CREDIT_LINE } from './constants.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// REUSE-IgnoreStart  (the tag below is written INTO the sample site's style sheet; it is not this file's own licence)
const CSS = `/* SPDX-License-Identifier: CC-BY-SA-4.0 */
/* Sample styles for the starter site. */
:root { color-scheme: light; }
body { margin: 0; background: #f7f3ec; color: #2a2233; font: 17px/1.65 Georgia, "Times New Roman", serif; }
header, main, footer { max-width: 42rem; margin: 0 auto; padding: 0 1rem; }
header { padding-top: 2.5rem; padding-bottom: .5rem; }
header h1 { margin: 0 0 .25rem; font-size: 2rem; line-height: 1.15; }
nav a { margin-right: 1rem; color: #7a2f6b; }
main { padding-top: 1rem; padding-bottom: 3rem; }
h2 { margin-top: 2.2rem; color: #3a1f4f; }
a { color: #7a2f6b; }
footer { padding-top: 1rem; padding-bottom: 4rem; font-size: .85rem; color: #5d5468; border-top: 1px solid #ded4c4; }
`;
// REUSE-IgnoreEnd

function page(name, file, title, lede, body) {
  const nav = [['index.html', 'Home'], ['about.html', 'About'], ['contact.html', 'Contact']]
    .map(([f, t]) => (f === file ? '<a href="' + f + '" aria-current="page">' + t + '</a>' : '<a href="' + f + '">' + t + '</a>')).join('\n      ');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} · ${esc(name)}</title>
  <meta name="description" content="${esc(lede)}">
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header>
    <h1>${esc(name)}</h1>
    <nav aria-label="Pages">
      ${nav}
    </nav>
  </header>
  <main>
    <h2>${esc(title)}</h2>
    <p>${esc(lede)}</p>
${body}
  </main>
  <footer>
    <p>A sample page made by the Door Kit. The words are yours to replace. ${esc(CREDIT_LINE)}</p>
  </footer>
</body>
</html>
`;
}

const LOREM = [
  'This paragraph is placeholder text. It is here so that you can see how the frame treats a page with real words on it: the frame holds the edge of the screen and never sits on top of what you are reading.',
  'Replace every sentence with your own. The pages, the links between them and the styles are plain files that you own; nothing here needs a build step, a server or an account.',
  'When a visitor taps the small flower at the top, the frame walks around itself in words, one button at a time. Nothing plays until a visitor presses play, and no chat opens until a visitor asks for it.',
];

export function starterSiteFiles(opts = {}) {
  const name = opts.name || 'Example Door';
  const files = new Map();
  files.set('index.html', page(name, 'index.html', 'Welcome', 'A small sample door. It has three pages, and it can wear an Open Source Orchestra frame.', LOREM.map((p) => '    <p>' + esc(p) + '</p>').join('\n') + '\n    <p>Read <a href="about.html">about this door</a> or <a href="contact.html">how to reach us</a>.</p>'));
  files.set('about.html', page(name, 'about.html', 'About', 'Who keeps this door, and what it is for.', '    <p>' + esc('This is sample text about a sample door. The people who keep it are made up, and so is everything they say. Write your own story here: who you are, what you make, and why the door is open.') + '</p>\n' + LOREM.map((p) => '    <p>' + esc(p) + '</p>').join('\n')));
  files.set('contact.html', page(name, 'contact.html', 'Contact', 'How to reach the people behind this door.', '    <p>' + esc('There is no real address here. Add your own: an email, a form, a place on a map. A door that cannot be knocked on is only a picture of a door.') + '</p>\n' + LOREM.slice(0, 2).map((p) => '    <p>' + esc(p) + '</p>').join('\n')));
  files.set('style.css', CSS);
  return files;
}
