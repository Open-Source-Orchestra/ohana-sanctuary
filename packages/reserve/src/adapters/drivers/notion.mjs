// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Notion driver for the object storage adapter (src/adapters/storage-object.mjs): one child PAGE per ciphertext object under a page the owner shares with an internal
// integration; the bytes travel as base64 in `code` blocks and come back through the blocks API — deterministic, on the configured origin, zero dependencies.
//
// Facts this rests on (read 20 Dec 2026 on https://developers.notion.com/reference/ — the pages named after each line; re-check before a real run):
//   headers        `Authorization: Bearer <integration token>`, `Notion-Version: 2026-12-01` (the latest; 2026-03-11 still accepted), JSON bodies — reference/versioning
//   create page    POST /v1/pages { parent: { page_id }, properties: { title: { title: [{ type: 'text', text: { content } }] } }, children: [...] } → page object { id, … };
//                  under a page parent `title` is the only property; children ≤ 100 blocks — reference/post-page
//   append         PATCH /v1/blocks/{block_id}/children { children: [...] } — 100 children per request, two levels of nesting — reference/patch-block-children
//   read           GET /v1/blocks/{block_id}/children?page_size=100[&start_cursor=…] → { results, has_more, next_cursor } — reference/get-block-children
//   code block     { object: 'block', type: 'code', code: { rich_text: [{ type: 'text', text: { content } }], language: 'plain text' } } — reference/block ("Code")
//   limits         rich text `text.content` ≤ 2,000 characters · any array of rich text ≤ 100 elements · a payload ≤ 1,000 blocks and 500 KB · 429 with Retry-After
//                  (180 requests per minute on most plans) — reference/request-limits
//   errors         401 unauthorized · 403 restricted_resource · 404 object_not_found ("make sure the page is shared with your connection") · 400 validation_error ·
//                  409 conflict_error · 429 rate_limited · 503 may have saved the write — reference/status-codes
//   File Upload    POST /v1/file_uploads → send parts → attach as a `file` block: the API refuses a filename whose extension is not a supported type (ciphertext has none),
//                  and a Notion-hosted file reads back only through an "authenticated URL valid for one hour" on another host — reference/file-upload, reference/file-object
// Why code blocks are PRIMARY and the File Upload API is not built: this kit's rule (tested) is that a driver speaks to its configured origin only and never follows a URL
// found in data; the File Upload read-back is exactly a time-limited URL to a third host, and the type allow-list would force a lie about the content type. Base64 in
// code blocks costs 4/3 of the bytes and a few requests per object, and reads back exactly through the same API — the honest trade for an object that is ciphertext anyway.
// Layout of one object page: title = the capsule path; child 1 = a paragraph `ohana-object/0.1 sha256:<hex> bytes:<n>` (for humans and for headObject()); then code
// blocks, each up to 100 rich-text pieces of 2,000 characters (200,000 characters = 150,000 bytes a block); CODE_BLOCKS_PER_REQUEST blocks a request to stay under 500 KB.
// What this driver does with that: ref = the page id; place() = the parent page id; NOT write-once (every put is a new child page; the adapter's sha-256 names the bytes);
// 401/403 → cloud_auth; a parent not shared → 404 → put_failed with Notion's own advice; 429 → put_failed (no retry here — the Reserve records the copy as failed and the
// next rest tries again); limits.maxBytes defaults to 8 MiB (this kit's cap: 8 MiB → about 11 MB of base64 → ~75 code blocks → ~38 requests); no delete, no trash (law L5).
// Reading back is STRICT (PAʻA CLOUD-3): the reassembled text must be canonical base64 — the alphabet only, `=` only as the final padding, a length that is a multiple of four,
// and a decode→encode round trip that gives the same text — anything else (a human-added block, an edited piece, padding mid-stream) is `integrity`, a TAMPERED copy the Reserve
// quarantines (spec §8), never `get_failed`, which the Reserve would count as a missing copy and fall through. A failed PATCH leaves a torso page that is never indexed; the next
// rest writes a new page, so orphans can accumulate against the plan's block limit — said in docs/STORAGE-CLOUD.md §3 (the kit has no delete to clean them, law L5).
// place() = `<API host>/<parent page id>` (CLOUD-11): a consent names the endpoint too. Every request carries `timeoutMs` (a constructor option; CLOUD-4).
import { createHash } from 'node:crypto';
import { ReserveError } from '../../util.mjs';
import { checkOrigin, checkTimeout, request, problem, json, DEFAULT_TIMEOUT_MS } from './http.mjs';

export const NOTION_ENDPOINT = 'https://api.notion.com';
export const NOTION_VERSION = '2026-12-01'; // reference/versioning, read 20 Dec 2026
export const RICH_TEXT_MAX = 2000; // characters per text.content — reference/request-limits
export const RICH_TEXT_PER_BLOCK = 100; // elements per rich_text array — same page
export const CODE_BLOCKS_PER_REQUEST = 2; // 2 × 200,000 characters + JSON ≈ 420 KB < the 500 KB payload limit — same page
export const CHILDREN_PER_REQUEST = 100; // reference/patch-block-children
export const NOTION_MAX_BYTES = 8 * 1024 * 1024; // this kit's cap for one object, not a Notion number (see the header)
export const HEADER_SPEC = 'ohana-object/0.1';
const ID_RE = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** strict base64 → bytes, or null when the text is not the canonical base64 of any byte string (alphabet, padding only at the tail, length % 4, exact round trip) */
export function strictBase64(text) {
  if (typeof text !== 'string' || !B64_RE.test(text) || text.length % 4 !== 0) return null;
  const bytes = Buffer.from(text, 'base64');
  return bytes.toString('base64') === text ? bytes : null;
}

/** the base64 of `bytes` cut into code blocks of ≤ RICH_TEXT_PER_BLOCK pieces of ≤ RICH_TEXT_MAX characters → [[piece, …], …] */
export function base64Blocks(bytes) {
  const b64 = Buffer.from(bytes).toString('base64');
  const pieces = [];
  for (let i = 0; i < b64.length; i += RICH_TEXT_MAX) pieces.push(b64.slice(i, i + RICH_TEXT_MAX));
  const blocks = [];
  for (let i = 0; i < pieces.length; i += RICH_TEXT_PER_BLOCK) blocks.push(pieces.slice(i, i + RICH_TEXT_PER_BLOCK));
  return blocks;
}
export const codeBlock = (pieces) => ({ object: 'block', type: 'code', code: { rich_text: pieces.map((content) => ({ type: 'text', text: { content } })), language: 'plain text' } });
export const headerLine = (sha256, bytes) => `${HEADER_SPEC} sha256:${sha256} bytes:${bytes}`;
export function parseHeaderLine(text) {
  const m = new RegExp(`^${HEADER_SPEC.replace(/[./]/g, '\\$&')} sha256:([0-9a-f]{64}) bytes:(0|[1-9]\\d{0,15})$`).exec(String(text || '').trim());
  return m ? { sha256: m[1], bytes: Number(m[2]) } : null;
}
/** the plain text of a rich_text array (Notion returns `plain_text`; a creation body carries text.content) */
const plain = (rt) => (Array.isArray(rt) ? rt.map((t) => (typeof t?.plain_text === 'string' ? t.plain_text : typeof t?.text?.content === 'string' ? t.text.content : '')).join('') : '');
const notionCode = (b) => (b && typeof b.code === 'string' ? b.code.replace(/[^a-z_]/g, '').slice(0, 40) : '');

/**
 * createNotionDriver({ parentPageId, tokenProvider, endpoint?, version?, maxBytes?, fetchImpl? })
 *   parentPageId   the page the owner made and shared with the integration ("Connections" on the page); every object becomes a child page of it
 *   tokenProvider  async () => '<internal integration token>' — the owner's; called at every request, never stored
 *   timeoutMs      one request's whole wait (default DEFAULT_TIMEOUT_MS)
 */
export function createNotionDriver({ parentPageId, tokenProvider, endpoint = NOTION_ENDPOINT, version = NOTION_VERSION, maxBytes = NOTION_MAX_BYTES, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  const origin = checkOrigin(endpoint, 'notion driver endpoint');
  checkTimeout(timeoutMs, 'notion driver');
  if (typeof parentPageId !== 'string' || !ID_RE.test(parentPageId)) throw new ReserveError('bad_adapter', 'notion driver: parentPageId must be a Notion page id (32 hex, with or without hyphens)');
  if (typeof tokenProvider !== 'function') throw new ReserveError('bad_adapter', 'notion driver: tokenProvider must be a function returning the owner\'s integration token');
  if (typeof version !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(version)) throw new ReserveError('bad_adapter', 'notion driver: version must be a Notion-Version date');
  if (!(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= NOTION_MAX_BYTES)) throw new ReserveError('bad_adapter', `notion driver: maxBytes must be 1..${NOTION_MAX_BYTES}`);
  if (typeof fetchImpl !== 'function') throw new ReserveError('bad_adapter', 'notion driver needs fetch');
  const parent = parentPageId.replace(/-/g, '').toLowerCase();

  async function token() {
    let t;
    try { t = await tokenProvider(); } catch (e) { throw new ReserveError('cloud_auth', `notion driver: the token provider failed (${String((e && e.name) || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40)})`); }
    if (typeof t !== 'string' || t.length < 8 || /[\s\u0000-\u001f\u007f]/.test(t)) throw new ReserveError('cloud_auth', 'notion driver: the token provider returned no usable token');
    return t;
  }
  const send = async (path, { method = 'GET', body } = {}) => request(fetchImpl, origin, `${origin}${path}`, { method, headers: { authorization: `Bearer ${await token()}`, 'notion-version': version, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, timeoutMs });
  const place = `${new URL(origin).host}/${parent}`;
  const refused = async (res, what) => {
    const b = await json(res.clone()); const code = notionCode(b);
    if (res.status === 401 || res.status === 403) return new ReserveError('cloud_auth', `notion ${what} answered ${res.status} ${code}: check the integration token and that the page is shared with the connection`.replace(/  /g, ' '));
    if (res.status === 404) return new ReserveError(what === 'read' ? 'get_failed' : 'put_failed', `notion ${what} answered 404 ${code || 'object_not_found'}: the page does not exist or is not shared with the connection (Connections → add it)`);
    if (res.status === 429) return new ReserveError('put_failed', `notion ${what} answered 429 rate_limited: Retry-After ${res.headers.get('retry-after') ?? '?'} s — the next rest tries again`);
    return new ReserveError(what === 'read' ? 'get_failed' : 'put_failed', `notion ${what} answered ${res.status} ${code || (await problem(res)).slice(0, 80)}`.trim());
  };
  const pageId = (o) => (o && typeof o.id === 'string' && ID_RE.test(o.id) ? o.id.replace(/-/g, '').toLowerCase() : null);

  /** every first-level child block of `id`, in order (paginated) */
  async function children(id) {
    const out = [];
    let cursor = null;
    for (let page = 0; page < 10000; page++) {
      const res = await send(`/v1/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ''}`);
      if (res.status === 404) return null;
      if (res.status !== 200) throw await refused(res, 'read');
      const b = await json(res);
      if (!b || !Array.isArray(b.results)) throw new ReserveError('get_failed', 'notion read: not a block list');
      out.push(...b.results);
      if (b.has_more !== true) return out;
      if (typeof b.next_cursor !== 'string' || b.next_cursor === '') throw new ReserveError('get_failed', 'notion read: has_more without a cursor');
      cursor = b.next_cursor;
    }
    throw new ReserveError('get_failed', 'notion read: too many pages');
  }

  const driver = {
    kind: 'notion',
    exposure: 'private-cloud',
    describe: () => ({ driver: 'notion', endpoint: origin, parent_page: parent, version, write_once: false, timeout_ms: timeoutMs }),
    place: () => place,
    limits: { maxBytes },
    isRef: (ref) => typeof ref === 'string' && ID_RE.test(ref),
    async putObject(key, bytes) {
      const sha = createHash('sha256').update(bytes).digest('hex');
      const blocks = base64Blocks(bytes).map(codeBlock);
      const header = { object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: headerLine(sha, bytes.length) } }] } };
      const first = [header, ...blocks.slice(0, CODE_BLOCKS_PER_REQUEST)];
      const res = await send('/v1/pages', { method: 'POST', body: { parent: { page_id: parent }, properties: { title: { title: [{ type: 'text', text: { content: key.slice(0, RICH_TEXT_MAX) } }] } }, children: first } });
      if (res.status !== 200) throw await refused(res, 'create');
      const id = pageId(await json(res));
      if (!id) throw new ReserveError('put_failed', 'notion create: the answer carries no page id');
      for (let i = CODE_BLOCKS_PER_REQUEST; i < blocks.length; i += CODE_BLOCKS_PER_REQUEST) {
        const r = await send(`/v1/blocks/${id}/children`, { method: 'PATCH', body: { children: blocks.slice(i, i + CODE_BLOCKS_PER_REQUEST) } });
        if (r.status !== 200) throw await refused(r, 'append'); // the page exists with part of the object: it is NOT indexed (the caller gets no ref), so a later get never reads a torso
      }
      return { ref: id };
    },
    async getObject(ref) {
      if (!ID_RE.test(String(ref))) throw new ReserveError('get_failed', 'notion read: not a page id');
      const kids = await children(String(ref).replace(/-/g, '').toLowerCase());
      if (kids === null) return null;
      const codes = kids.filter((b) => b && b.type === 'code');
      const bytes = strictBase64(codes.map((b) => plain(b.code && b.code.rich_text)).join(''));
      // not the canonical base64 of any bytes: a human-added block, an edited piece, padding mid-stream — the page was TAMPERED with, it is not missing (CLOUD-3)
      if (bytes === null) throw new ReserveError('integrity', 'notion copy: the code blocks do not hold the base64 that was written');
      return bytes;
    },
    async headObject(ref) {
      if (!ID_RE.test(String(ref))) throw new ReserveError('get_failed', 'notion read: not a page id');
      const kids = await children(String(ref).replace(/-/g, '').toLowerCase());
      if (kids === null) return null;
      const head = kids.find((b) => b && b.type === 'paragraph');
      const parsed = head ? parseHeaderLine(plain(head.paragraph && head.paragraph.rich_text)) : null;
      return parsed ?? { bytes: null, sha256: null };
    },
    async listObjects(prefix = '') {
      const kids = await children(parent);
      if (kids === null) throw new ReserveError('get_failed', 'notion list: the parent page does not exist or is not shared with the connection');
      const out = [];
      for (const b of kids) {
        if (!b || b.type !== 'child_page' || !b.child_page || typeof b.child_page.title !== 'string') continue;
        const id = pageId(b);
        if (id && b.child_page.title.startsWith(prefix)) out.push({ key: b.child_page.title, ref: id });
      }
      return out;
    },
  };
  return driver;
}
