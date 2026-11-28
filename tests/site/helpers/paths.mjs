// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const SITE = join(REPO, 'site');
export const PKG = (name) => join(REPO, 'packages', name);
