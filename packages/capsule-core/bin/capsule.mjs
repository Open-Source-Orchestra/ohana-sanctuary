#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
import { main } from '../src/cli.mjs';

process.exitCode = await main(process.argv.slice(2));
