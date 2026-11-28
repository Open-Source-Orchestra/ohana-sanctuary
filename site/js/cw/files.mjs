// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · a picked folder → the entries createCapsule takes. `<input type="file" webkitdirectory>` hands over a FileList
// whose items carry `webkitRelativePath` ("aria/core/SOUL.md"). Every file is read fully into memory; nothing leaves the page.
import { CapsuleError } from './errors.mjs';
import { DEFAULT_MAX_FILE_BYTES } from './plan.mjs';

/**
 * @param {FileList|ArrayLike<{name:string, webkitRelativePath?:string, size?:number, arrayBuffer:()=>Promise<ArrayBuffer>}>} list
 * @param {{stripRoot?:boolean, maxFileBytes?:number}} [opts]  stripRoot (default true): drop the one folder name every path starts with (the folder that was picked)
 * @returns {Promise<{files:{path:string, bytes:Uint8Array, mode:number}[], skipped:{path:string, reason:string}[]}>}
 *   an ARRAY (not a Map): two files with the same path must reach createCapsule's collision check, not overwrite each other
 */
export async function readFileList(list, { stripRoot = true, maxFileBytes = DEFAULT_MAX_FILE_BYTES } = {}) {
  const listLike = list === undefined || list === null || (typeof list === 'object' && (typeof list.length === 'number' || typeof list[Symbol.iterator] === 'function'));
  if (!listLike) throw new CapsuleError('bad-options', 'readFileList needs a FileList or an array of File objects');
  const items = Array.from(list ?? []);
  const named = items.map((f) => {
    if (!f || typeof f.arrayBuffer !== 'function') throw new CapsuleError('bad-options', 'every item must be a File (it needs arrayBuffer())');
    const path = typeof f.webkitRelativePath === 'string' && f.webkitRelativePath !== '' ? f.webkitRelativePath : f.name;
    if (typeof path !== 'string' || path === '') throw new CapsuleError('bad-options', 'every file needs a name');
    return { f, path };
  });
  let cut = 0;
  if (stripRoot && named.length > 0) {
    const root = named[0].path.split('/')[0];
    if (named.every((n) => n.path.startsWith(`${root}/`))) cut = root.length + 1;
  }
  const files = [];
  const skipped = [];
  for (const { f, path } of named) {
    const rel = path.slice(cut);
    if (typeof f.size === 'number' && f.size > maxFileBytes) { skipped.push({ path: rel, reason: 'too-large' }); continue; }
    files.push({ path: rel, bytes: new Uint8Array(await f.arrayBuffer()), mode: 0o644 });
  }
  return { files, skipped };
}
