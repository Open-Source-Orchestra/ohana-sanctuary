// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A loopback FAKE of the Notion API routes the notion driver uses — POST /v1/pages · PATCH /v1/blocks/{id}/children · GET /v1/blocks/{id}/children — with the documented
// shapes and refusals (developers.notion.com reference: post-page, patch-block-children, get-block-children, block, request-limits, status-codes, read 20 Dec 2026):
// a missing Notion-Version → 400 missing_version · a wrong bearer token → 401 unauthorized · a parent or block the integration cannot see → 404 object_not_found (with the
// "shared with your connection" advice) · more than 100 children, a rich-text piece over 2,000 characters, more than 100 rich-text elements, or a body over 500 KB → 400
// validation_error · an optional per-minute budget → 429 rate_limited with Retry-After · GET children paginates by page_size with start_cursor / has_more / next_cursor and
// returns `plain_text` on every rich-text element as the real API does. It is NOT Notion (no workspace, no users, no search). Tampering helpers alter a code block or drop a page.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const nerr = (res, status, code, message, extra = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...extra }); res.end(JSON.stringify({ object: 'error', status, code, message, request_id: randomUUID() })); };
const norm = (id) => String(id || '').replace(/-/g, '').toLowerCase();
const withPlain = (rt) => (Array.isArray(rt) ? rt.map((t) => ({ type: 'text', text: { content: t?.text?.content ?? '', link: null }, plain_text: t?.text?.content ?? '', href: null })) : []);

/** validate a children array like Notion would → an error message or null */
function checkChildren(children) {
  if (!Array.isArray(children)) return 'body.children should be an array';
  if (children.length > 100) return 'body.children should be ≤ `100`, instead was `' + children.length + '`';
  for (const b of children) {
    if (!b || b.object !== 'block' || typeof b.type !== 'string' || !b[b.type]) return 'body.children[].type / block body missing';
    const rt = b[b.type].rich_text;
    if (rt !== undefined) {
      if (!Array.isArray(rt) || rt.length > 100) return 'rich_text should be ≤ `100` elements';
      for (const t of rt) if (typeof t?.text?.content !== 'string' || t.text.content.length > 2000) return 'body.children[].rich_text[].text.content.length should be ≤ `2000`';
    }
    if (b.type === 'code' && b.code.language !== 'plain text') return 'code.language unsupported in the fake';
  }
  return null;
}

export async function startFakeNotion({ token, sharedPages = ['a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6'], version = '2026-12-01', budgetPerMinute = Infinity } = {}) {
  const pages = new Map(); // id → { parent, title, children: [block] }
  for (const p of sharedPages) pages.set(norm(p), { parent: null, title: 'shared root', children: [] });
  const requests = [];
  const state = { budget: budgetPerMinute, used: 0 };
  const block = (b) => { const id = randomUUID(); const out = { object: 'block', id, type: b.type, has_children: false, in_trash: false }; out[b.type] = { ...b[b.type], rich_text: withPlain(b[b.type].rich_text) }; return out; };
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: { ...req.headers }, bytes: raw.length });
      if (!req.headers['notion-version']) return nerr(res, 400, 'missing_version', 'Notion-Version header failed validation: Notion-Version header should be defined, instead was `undefined`.');
      if (req.headers['notion-version'] !== version && req.headers['notion-version'] !== '2026-03-11') return nerr(res, 400, 'invalid_request', `Invalid version: ${req.headers['notion-version']}`);
      if (req.headers.authorization !== `Bearer ${token}`) return nerr(res, 401, 'unauthorized', 'API token is invalid.');
      if (++state.used > state.budget) return nerr(res, 429, 'rate_limited', 'You have been rate limited. Please try again later.', { 'retry-after': '30' });
      if (raw.length > 500 * 1024) return nerr(res, 400, 'validation_error', 'body is too large (500KB max)');
      let body = null;
      if (raw.length) { try { body = JSON.parse(raw.toString('utf8')); } catch { return nerr(res, 400, 'invalid_json', 'Error parsing JSON body.'); } }
      if (req.method === 'POST' && url.pathname === '/v1/pages') {
        const parentId = norm(body?.parent?.page_id);
        if (!parentId || !pages.has(parentId)) return nerr(res, 404, 'object_not_found', `Could not find page with ID: ${body?.parent?.page_id}. Make sure the relevant pages and databases are shared with your connection.`);
        const title = body?.properties?.title?.title?.[0]?.text?.content;
        if (typeof title !== 'string' || title.length > 2000) return nerr(res, 400, 'validation_error', 'body.properties.title is required for a page under a page');
        const bad = checkChildren(body.children ?? []); if (bad) return nerr(res, 400, 'validation_error', 'body failed validation: ' + bad);
        const id = randomUUID();
        pages.set(norm(id), { parent: parentId, title, children: (body.children ?? []).map(block) });
        pages.get(parentId).children.push({ object: 'block', id, type: 'child_page', has_children: true, in_trash: false, child_page: { title } });
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ object: 'page', id, parent: { type: 'page_id', page_id: parentId }, properties: { title: { id: 'title', type: 'title', title: withPlain(body.properties.title.title) } }, in_trash: false, url: `https://www.notion.so/${norm(id)}` }));
      }
      const kids = /^\/v1\/blocks\/([^/]+)\/children$/.exec(url.pathname);
      if (kids) {
        const id = norm(kids[1]);
        const page = pages.get(id);
        if (!page) return nerr(res, 404, 'object_not_found', `Could not find block with ID: ${kids[1]}. Make sure the relevant pages and databases are shared with your connection.`);
        if (req.method === 'PATCH') {
          const bad = checkChildren(body?.children); if (bad) return nerr(res, 400, 'validation_error', 'body failed validation: ' + bad);
          const made = body.children.map(block); page.children.push(...made);
          res.writeHead(200, { 'content-type': 'application/json' });
          return res.end(JSON.stringify({ object: 'list', results: made, next_cursor: null, has_more: false, type: 'block', block: {} }));
        }
        if (req.method === 'GET') {
          const size = Math.max(1, Math.min(100, Number(url.searchParams.get('page_size') ?? 100) || 100));
          const start = url.searchParams.get('start_cursor') ? Number(Buffer.from(url.searchParams.get('start_cursor'), 'base64').toString()) : 0;
          const slice = page.children.slice(start, start + size);
          const more = start + size < page.children.length;
          res.writeHead(200, { 'content-type': 'application/json' });
          return res.end(JSON.stringify({ object: 'list', results: slice, next_cursor: more ? Buffer.from(String(start + size)).toString('base64') : null, has_more: more, type: 'block', block: {} }));
        }
      }
      return nerr(res, 400, 'invalid_request_url', 'Invalid request URL');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    parentPageId: norm(sharedPages[0]),
    requests,
    pages,
    state,
    /** the object page's code blocks as one base64 string (what a reader would reassemble) */
    base64Of(id) { return (pages.get(norm(id))?.children ?? []).filter((b) => b.type === 'code').map((b) => b.code.rich_text.map((t) => t.plain_text).join('')).join(''); },
    /** alter one character in the middle of the first code block (a page edited by a human, or a sync that changed a byte) */
    flip(id) { const p = pages.get(norm(id)); const c = p.children.find((b) => b.type === 'code'); const t = c.code.rich_text[0]; const s = t.plain_text; const i = s.length >> 1; const ch = s[i] === 'A' ? 'B' : 'A'; t.plain_text = t.text.content = s.slice(0, i) + ch + s.slice(i + 1); },
    /** the page is gone (trashed and emptied by the owner) */
    drop(id) { const p = pages.get(norm(id)); pages.delete(norm(id)); if (p?.parent) { const par = pages.get(p.parent); par.children = par.children.filter((b) => norm(b.id) !== norm(id)); } },
    close: () => new Promise((r) => server.close(r)),
  };
}
