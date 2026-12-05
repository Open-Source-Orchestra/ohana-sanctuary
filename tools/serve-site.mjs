#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// node tools/serve-site.mjs [dir] [port] [--hosted] [--prefix /sanctuary/]  — serve site/ (or dir) on http://127.0.0.1:<port> (default 18440; ports 18440–18449 are the
// site's range). --prefix: serve the folder under that URL path only and 404 everything else (a rehearsal of a project site on a domain whose root is another site).
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, HOSTED_HEADERS } from './lib/static-server.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const pi = argv.indexOf('--prefix');
const prefix = pi >= 0 ? argv[pi + 1] : '/';
const args = argv.filter((a, i) => !a.startsWith('--') && (pi < 0 || i !== pi + 1)); // pi < 0: without --prefix the first positional (the dir) must not be dropped
const dir = resolve(args[0] || join(here, '..', 'site'));
const s = await startServer(dir, { port: Number(args[1] || 18440), headers: process.argv.includes('--hosted') ? HOSTED_HEADERS : {}, prefix });
console.log(`serving ${dir} at ${s.url}${prefix}  (Ctrl-C to stop)`);
