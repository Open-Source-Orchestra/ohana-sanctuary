// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A loopback FAKE of the four S3 operations the s3 driver uses (PutObject · GetObject · HeadObject · ListObjectsV2), path-style, that VERIFIES AWS Signature Version 4
// the way the documentation describes it (https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html, read 20 Dec 2026): it re-derives the canonical request
// from what arrived on the wire (method, raw path, raw query sorted, the headers named in SignedHeaders, the payload hash), the string to sign and the signing key for the
// access key it knows, and compares. It fails closed the way S3 fails: an unknown access key → 403 InvalidAccessKeyId · a wrong secret or a changed byte → 403
// SignatureDoesNotMatch · a payload hash that is not the body's → 400 XAmzContentSHA256Mismatch · an x-amz-date more than 15 minutes off → 403 RequestTimeTooSkewed ·
// another bucket → 404 NoSuchBucket · a missing key → 404 NoSuchKey (GET, XML) / 404 (HEAD, no body) · `If-None-Match: *` over an existing key → 412 PreconditionFailed ·
// with `conditional: false` any If-None-Match → 501 NotImplemented (what Backblaze B2 answers) · ListObjectsV2 pages by `max-keys` with a continuation token.
// It is NOT S3 (no durability, no IAM policies, no regions); ETags are the MD5 of the body like a single-part S3 PUT. Tampering helpers let a test corrupt or drop a stored object.
import { createServer } from 'node:http';
import { createHash, createHmac } from 'node:crypto';

const sha256Hex = (b) => createHash('sha256').update(b).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const escapeXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const SKEW_MS = 15 * 60 * 1000;

export async function startFakeS3({ accounts = {}, bucket = 'ohana-test', region = 'us-east-1', conditional = true, now = () => Date.now() } = {}) {
  const objects = new Map(); // key → { body, meta, etag }
  const requests = [];
  const err = (res, status, code, message = code) => { res.writeHead(status, { 'content-type': 'application/xml' }); res.end(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${escapeXml(message)}</Message></Error>`); };

  /** → null when the signature is good, else [status, code] */
  function verify(req, rawPath, rawQuery, body) {
    const auth = req.headers.authorization || '';
    const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(auth);
    if (!m) return [403, 'AccessDenied', 'missing or malformed Authorization header'];
    const [, keyId, day, reg, signedHeaders, signature] = m;
    const secret = accounts[keyId];
    if (typeof secret !== 'string') return [403, 'InvalidAccessKeyId', 'The AWS Access Key Id you provided does not exist in our records.'];
    if (reg !== region) return [400, 'AuthorizationHeaderMalformed', `the region '${reg}' is wrong; expecting '${region}'`];
    const stamp = req.headers['x-amz-date'];
    if (typeof stamp !== 'string' || !/^\d{8}T\d{6}Z$/.test(stamp) || stamp.slice(0, 8) !== day) return [403, 'AccessDenied', 'x-amz-date missing or not the credential day'];
    const t = Date.parse(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`);
    if (Math.abs(now() - t) > SKEW_MS) return [403, 'RequestTimeTooSkewed', 'The difference between the request time and the current time is too large.'];
    const claimed = req.headers['x-amz-content-sha256'];
    if (typeof claimed !== 'string') return [400, 'InvalidRequest', 'Missing required header for this request: x-amz-content-sha256'];
    if (claimed !== 'UNSIGNED-PAYLOAD' && claimed !== sha256Hex(body)) return [400, 'XAmzContentSHA256Mismatch', 'The provided \'x-amz-content-sha256\' header does not match what was computed.'];
    const names = signedHeaders.split(';');
    if (!names.includes('host') || !names.includes('x-amz-date') || !names.includes('x-amz-content-sha256')) return [403, 'AccessDenied', 'host, x-amz-date and x-amz-content-sha256 must be signed'];
    for (const h of Object.keys(req.headers)) if (/^x-amz-/.test(h) && !names.includes(h)) return [403, 'AccessDenied', `the x-amz header ${h} is not signed`];
    const canonicalHeaders = names.map((n) => `${n}:${String(req.headers[n] ?? '').trim().replace(/ +/g, ' ')}\n`).join('');
    const canonicalQuery = rawQuery === '' ? '' : rawQuery.split('&').map((kv) => { const i = kv.indexOf('='); return i < 0 ? [kv, ''] : [kv.slice(0, i), kv.slice(i + 1)]; }).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('&');
    const canonicalRequest = [req.method, rawPath, canonicalQuery, canonicalHeaders, signedHeaders, claimed].join('\n');
    const stringToSign = ['AWS4-HMAC-SHA256', stamp, `${day}/${region}/s3/aws4_request`, sha256Hex(canonicalRequest)].join('\n');
    const kSigning = hmac(hmac(hmac(hmac('AWS4' + secret, day), region), 's3'), 'aws4_request');
    const expect = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
    if (expect !== signature) return [403, 'SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided.'];
    return null;
  }

  const server = createServer((req, res) => {
    const q = req.url.indexOf('?');
    const rawPath = q < 0 ? req.url : req.url.slice(0, q);
    const rawQuery = q < 0 ? '' : req.url.slice(q + 1);
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      requests.push({ method: req.method, path: rawPath, query: rawQuery, headers: { ...req.headers }, bytes: body.length });
      const bad = verify(req, rawPath, rawQuery, body);
      if (bad) return err(res, ...bad);
      const segs = rawPath.split('/');
      const pathBucket = decodeURIComponent(segs[1] ?? '');
      if (pathBucket !== bucket) return err(res, 404, 'NoSuchBucket', 'The specified bucket does not exist');
      const key = segs.length > 2 ? decodeURIComponent(segs.slice(2).join('/')) : '';
      const params = new URLSearchParams(rawQuery);
      if (key === '' && req.method === 'GET' && params.get('list-type') === '2') {
        const prefix = params.get('prefix') ?? '';
        const max = Math.max(1, Math.min(1000, Number(params.get('max-keys') ?? 1000) || 1000));
        const start = params.get('continuation-token') ? Number(Buffer.from(params.get('continuation-token'), 'base64').toString('utf8')) : 0;
        const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
        const page = keys.slice(start, start + max);
        const truncated = start + max < keys.length;
        const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${escapeXml(bucket)}</Name><Prefix>${escapeXml(prefix)}</Prefix><KeyCount>${page.length}</KeyCount><MaxKeys>${max}</MaxKeys><IsTruncated>${truncated}</IsTruncated>${truncated ? `<NextContinuationToken>${Buffer.from(String(start + max)).toString('base64')}</NextContinuationToken>` : ''}${page.map((k) => `<Contents><Key>${escapeXml(k)}</Key><ETag>"${objects.get(k).etag}"</ETag><Size>${objects.get(k).body.length}</Size><StorageClass>STANDARD</StorageClass></Contents>`).join('')}</ListBucketResult>`;
        res.writeHead(200, { 'content-type': 'application/xml' });
        return res.end(xml);
      }
      if (key === '') return err(res, 400, 'InvalidRequest', 'no key');
      if (req.method === 'PUT') {
        const inm = req.headers['if-none-match'];
        if (inm !== undefined && !conditional) return err(res, 501, 'NotImplemented', 'A header you provided implies functionality that is not implemented');
        if (inm === '*' && objects.has(key)) return err(res, 412, 'PreconditionFailed', 'At least one of the pre-conditions you specified did not hold');
        const meta = {}; for (const [h, v] of Object.entries(req.headers)) if (h.startsWith('x-amz-meta-')) meta[h.slice(11)] = String(v);
        const etag = createHash('md5').update(body).digest('hex');
        objects.set(key, { body, meta, etag });
        res.writeHead(200, { etag: `"${etag}"` });
        return res.end();
      }
      const o = objects.get(key);
      if (req.method === 'HEAD') {
        if (!o) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-length': o.body.length, etag: `"${o.etag}"`, 'content-type': 'application/octet-stream', ...Object.fromEntries(Object.entries(o.meta).map(([k, v]) => ['x-amz-meta-' + k, v])) });
        return res.end();
      }
      if (req.method === 'GET') {
        if (!o) return err(res, 404, 'NoSuchKey', 'The specified key does not exist.');
        res.writeHead(200, { 'content-length': o.body.length, etag: `"${o.etag}"`, 'content-type': 'application/octet-stream', ...Object.fromEntries(Object.entries(o.meta).map(([k, v]) => ['x-amz-meta-' + k, v])) });
        return res.end(o.body);
      }
      return err(res, 405, 'MethodNotAllowed', 'The specified method is not allowed against this resource.');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    bucket,
    region,
    requests,
    objects,
    /** flip one bit in the middle of a stored object (a provider that altered or corrupted the bytes) */
    flip(key) { const o = objects.get(key); const b = Buffer.from(o.body); b[b.length >> 1] ^= 1; o.body = b; },
    /** the provider lost the object (or a lifecycle rule took it) */
    drop(key) { objects.delete(key); },
    close: () => new Promise((r) => server.close(r)),
  };
}
