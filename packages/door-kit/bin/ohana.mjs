#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
import { main } from '../src/cli/main.mjs';

// a closed pipe (`ohana … | head`) is not an error and never a stack trace
for (const s of [process.stdout, process.stderr]) s.on('error', (e) => { if (e && e.code === 'EPIPE') process.exit(0); });

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
  // a sibling package may leave a timer behind (the bell's drain waits out its cap): once the work is done and the output written, a CLI does not wait for strays.
  // unref'd: when nothing is left, the process ends by itself, at once.
  setTimeout(() => process.exit(code), 150).unref();
}, (e) => {
  process.stderr.write('ohana: ' + String((e && e.message) || e).split('\n')[0] + '\n');
  process.exitCode = 1;
});
