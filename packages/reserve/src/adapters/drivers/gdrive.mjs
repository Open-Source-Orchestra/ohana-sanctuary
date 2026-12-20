// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Google Drive driver for the object storage adapter (src/adapters/storage-object.mjs): one file per ciphertext object in ONE folder the owner picks, through the
// Drive API v3 REST surface and the standard `fetch` (zero dependencies). The owner's OAuth is the owner's: the driver takes a `tokenProvider()` that returns a current
// bearer access token (the owner's script refreshes it with the owner's refresh token and client); the kit never stores, logs or prints it.
//
// Facts this rests on (read 20 Dec 2026 on developers.google.com/workspace/drive; re-check before a real run):
//   multipart upload   POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart — body `multipart/related; boundary=…` (RFC 2387): part 1 the metadata as
//                      `application/json; charset=UTF-8` ({ name, parents: [folderId], mimeType, appProperties }), part 2 the media; "small file (5 MB or less)"; 200 → the File
//                      resource ({ id, name, … }) — guides/manage-uploads
//   download           GET https://www.googleapis.com/drive/v3/files/{fileId}?alt=media → the bytes — guides/manage-downloads ("Download blob file content")
//   list               GET https://www.googleapis.com/drive/v3/files?q='<folderId>' in parents and trashed = false&fields=nextPageToken,files(id,name,size,appProperties)&pageSize=1000[&pageToken=…] — guides/search-files
//   scopes             https://www.googleapis.com/auth/drive.file — "non-sensitive", create and read the files the app itself made: enough for this driver — guides/api-specific-auth
//   errors             JSON { error: { code, message, errors: [{ reason, … }] } } — 401 authError (expired/invalid token), 403 (insufficientFilePermissions, storageQuotaExceeded,
//                      userRateLimitExceeded, …), 404 notFound (also "no read access"), 429 rateLimitExceeded — guides/handle-errors
//   quotas             files.create = 50 quota units, files.get alt=media = 200, files.list = 100; 1,000,000 units per minute per project — guides/limits (the Standard tier is free of charge)
// What this driver does with that:
//   * the file name is the capsule path (Drive names may hold "/"), mimeType application/octet-stream, appProperties { ohana_key, ohana_sha256 } so a human or a later tool can
//     match files to objects without this adapter's index; the folder is the one place: place() = the folder id; the object's ref = Drive's file id;
//   * NOT write-once: Drive happily keeps several files of one name in a folder; the Reserve's object paths are unique per capsule anyway and the adapter's sha-256 check names the bytes;
//   * objects above the multipart limit (5 MB) are refused by the adapter before any request (limits.maxBytes); the resumable upload for larger ones is not built;
//   * every request goes to the configured origin (default https://www.googleapis.com; a loopback http origin for the fake) through drivers/http.mjs; 401 and 403 → cloud_auth with
//     Google's `reason` word; 404 on download → null; `supportsAllDrives=true` so a folder on a shared drive works too;
//   * no files.delete, no trash (law L5); the owner's folder is the owner's hands;
//   * place() = `<API host>/<folder id>` — a consent names the endpoint too, so a yes against Google's API is not a yes against any other host configured for that id (PAʻA CLOUD-11);
//   * every request carries `timeoutMs` (a constructor option, default DEFAULT_TIMEOUT_MS of drivers/http.mjs); a download is capped at `maxBytes` before and while it is read (CLOUD-4).
import { createHash, randomBytes } from 'node:crypto';
import { ReserveError } from '../../util.mjs';
import { checkOrigin, checkTimeout, request, readBody, problem, json, DEFAULT_TIMEOUT_MS } from './http.mjs';

export const GDRIVE_ENDPOINT = 'https://www.googleapis.com';
export const GDRIVE_MULTIPART_MAX_BYTES = 5 * 1024 * 1024; // "Multipart upload … a small file (5 MB or less)", guides/manage-uploads, read 20 Dec 2026
export const GDRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const ID_RE = /^[A-Za-z0-9_-]{8,256}$/;
const UPLOAD = '/upload/drive/v3/files';
const FILES = '/drive/v3/files';

/** RFC 2387 multipart/related body: metadata JSON first, media second. → { body, contentType } */
export function multipartBody(metadata, bytes, boundary = randomBytes(16).toString('hex')) {
  const head = Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`, 'utf8');
  const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  return { body: Buffer.concat([head, Buffer.from(bytes), tail]), contentType: `multipart/related; boundary=${boundary}` };
}

/** Google's error `reason` (first of error.errors[].reason), from a parsed body; '' when absent */
export const googleReason = (b) => (b && b.error && Array.isArray(b.error.errors) && b.error.errors[0] && typeof b.error.errors[0].reason === 'string' ? b.error.errors[0].reason.replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) : '');

/**
 * createGDriveDriver({ folderId, tokenProvider, endpoint?, maxBytes?, fetchImpl? })
 *   folderId       the Drive folder the owner made and picked (its id from the folder's URL); the driver never creates folders
 *   tokenProvider  async () => '<current OAuth 2.0 access token>' — the owner's; called at every request, never stored
 *   endpoint       origin (default https://www.googleapis.com; a loopback http origin for the fake)
 *   timeoutMs      one request's whole wait (default DEFAULT_TIMEOUT_MS)
 */
export function createGDriveDriver({ folderId, tokenProvider, endpoint = GDRIVE_ENDPOINT, maxBytes = GDRIVE_MULTIPART_MAX_BYTES, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  const origin = checkOrigin(endpoint, 'gdrive driver endpoint');
  checkTimeout(timeoutMs, 'gdrive driver');
  if (typeof folderId !== 'string' || !ID_RE.test(folderId)) throw new ReserveError('bad_adapter', 'gdrive driver: folderId must be a Drive folder id (the owner picks the folder)');
  if (typeof tokenProvider !== 'function') throw new ReserveError('bad_adapter', 'gdrive driver: tokenProvider must be a function returning the owner\'s current access token');
  if (!(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= GDRIVE_MULTIPART_MAX_BYTES)) throw new ReserveError('bad_adapter', `gdrive driver: maxBytes must be 1..${GDRIVE_MULTIPART_MAX_BYTES} (the multipart upload limit)`);
  if (typeof fetchImpl !== 'function') throw new ReserveError('bad_adapter', 'gdrive driver needs fetch');

  async function token() {
    let t;
    try { t = await tokenProvider(); } catch (e) { throw new ReserveError('cloud_auth', `gdrive driver: the token provider failed (${String((e && e.name) || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40)})`); }
    if (typeof t !== 'string' || t.length < 8 || /[\s\u0000-\u001f\u007f]/.test(t)) throw new ReserveError('cloud_auth', 'gdrive driver: the token provider returned no usable access token');
    return t;
  }
  const send = async (path, { method = 'GET', query = {}, headers = {}, body, cap } = {}) => {
    const qs = new URLSearchParams({ supportsAllDrives: 'true', ...query }).toString();
    return request(fetchImpl, origin, `${origin}${path}?${qs}`, { method, headers: { authorization: `Bearer ${await token()}`, accept: 'application/json', ...headers }, body, timeoutMs, ...(cap !== undefined ? { maxBytes: cap } : {}) });
  };
  const place = `${new URL(origin).host}/${folderId}`;
  const refused = async (res, what) => {
    const b = await json(res.clone()); const reason = googleReason(b);
    if (res.status === 401 || res.status === 403) return new ReserveError('cloud_auth', `gdrive ${what} answered ${res.status} ${reason || ''}: check the access token, its scope (drive.file) and the folder's permissions`.replace(/  /g, ' '));
    if (res.status === 429) return new ReserveError('put_failed', `gdrive ${what} answered 429 ${reason || 'rateLimitExceeded'}: slow down and try again later`);
    return new ReserveError(what === 'upload' ? 'put_failed' : 'get_failed', `gdrive ${what} answered ${res.status} ${reason || (await problem(res)).slice(0, 80)}`.trim());
  };

  return {
    kind: 'gdrive',
    exposure: 'private-cloud',
    describe: () => ({ driver: 'gdrive', endpoint: origin, folder: folderId, scope: GDRIVE_SCOPE, write_once: false, timeout_ms: timeoutMs }),
    place: () => place,
    limits: { maxBytes },
    isRef: (ref) => typeof ref === 'string' && ID_RE.test(ref),
    async putObject(key, bytes) {
      const sha = createHash('sha256').update(bytes).digest('hex');
      const { body, contentType } = multipartBody({ name: key, parents: [folderId], mimeType: 'application/octet-stream', appProperties: { ohana_key: key, ohana_sha256: sha } }, bytes);
      const res = await send(UPLOAD, { method: 'POST', query: { uploadType: 'multipart', fields: 'id,name,size' }, headers: { 'content-type': contentType }, body });
      if (res.status !== 200) throw await refused(res, 'upload');
      const file = await json(res);
      if (!file || typeof file.id !== 'string' || !ID_RE.test(file.id)) throw new ReserveError('put_failed', 'gdrive upload: the answer carries no file id');
      if (file.size !== undefined && Number(file.size) !== bytes.length) throw new ReserveError('put_failed', 'gdrive upload: Drive reports another size than the bytes sent');
      return { ref: file.id };
    },
    async getObject(ref) {
      if (!ID_RE.test(String(ref))) throw new ReserveError('get_failed', 'gdrive download: not a file id');
      const res = await send(`${FILES}/${encodeURIComponent(ref)}`, { query: { alt: 'media' }, headers: { accept: 'application/octet-stream' }, cap: maxBytes });
      if (res.status === 404) return null;
      if (res.status !== 200) throw await refused(res, 'download');
      return readBody(res, maxBytes);
    },
    async headObject(ref) {
      if (!ID_RE.test(String(ref))) throw new ReserveError('get_failed', 'gdrive metadata: not a file id');
      const res = await send(`${FILES}/${encodeURIComponent(ref)}`, { query: { fields: 'id,name,size,appProperties,trashed' } });
      if (res.status === 404) return null;
      if (res.status !== 200) throw await refused(res, 'metadata');
      const f = await json(res);
      if (!f || typeof f !== 'object') throw new ReserveError('get_failed', 'gdrive metadata: not JSON');
      const size = Number(f.size);
      return { bytes: Number.isSafeInteger(size) ? size : null, sha256: f.appProperties && /^[0-9a-f]{64}$/.test(String(f.appProperties.ohana_sha256)) ? f.appProperties.ohana_sha256 : null, name: typeof f.name === 'string' ? f.name : null, trashed: f.trashed === true };
    },
    async listObjects(prefix = '') {
      const out = [];
      let pageToken;
      for (let page = 0; page < 1000; page++) {
        const res = await send(FILES, { query: { q: `'${folderId}' in parents and trashed = false`, fields: 'nextPageToken,files(id,name,size)', pageSize: '1000', includeItemsFromAllDrives: 'true', ...(pageToken ? { pageToken } : {}) } });
        if (res.status !== 200) throw await refused(res, 'list');
        const b = await json(res);
        if (!b || !Array.isArray(b.files)) throw new ReserveError('get_failed', 'gdrive list: not a file list');
        for (const f of b.files) if (typeof f.name === 'string' && typeof f.id === 'string' && f.name.startsWith(prefix)) out.push({ key: f.name, ref: f.id, bytes: Number.isSafeInteger(Number(f.size)) ? Number(f.size) : null });
        if (typeof b.nextPageToken !== 'string' || b.nextPageToken === '') return out;
        pageToken = b.nextPageToken;
      }
      throw new ReserveError('get_failed', 'gdrive list: too many pages');
    },
  };
}
