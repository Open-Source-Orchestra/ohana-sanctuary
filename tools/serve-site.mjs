#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// node tools/serve-site.mjs [dir] [port]  — serve site/ (or dir) on http://127.0.0.1:<port> (default 18440; ports 18440–18449 are the site's range).
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, HOSTED_HEADERS } from './lib/static-server.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const dir = resolve(args[0] || join(here, '..', 'site'));
const s = await startServer(dir, { port: Number(args[1] || 18440), headers: process.argv.includes('--hosted') ? HOSTED_HEADERS : {} });
console.log(`serving ${dir} at ${s.url}/  (Ctrl-C to stop)`);
