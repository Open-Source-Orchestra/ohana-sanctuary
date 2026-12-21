// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// S3 driver for the object storage adapter (src/adapters/storage-object.mjs): Amazon S3 and every S3-compatible store the owner may choose — MinIO, Cloudflare R2,
// Backblaze B2, … — through four documented operations, signed with AWS Signature Version 4 implemented here with node:crypto (zero dependencies).
//
// Facts this rests on (read 20 Dec 2026; re-check before a real run):
//   SigV4   https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html — canonical request = method \n canonical URI \n canonical query \n canonical
//           headers (lower-case, sorted, trimmed, each ending "\n") \n signed headers (";"-joined) \n hashed payload; string to sign = "AWS4-HMAC-SHA256" \n
//           YYYYMMDDTHHMMSSZ \n YYYYMMDD/region/s3/aws4_request \n hex(sha256(canonical request)); signing key = HMAC chain over "AWS4"+secret, date, region, service,
//           "aws4_request"; `Authorization: AWS4-HMAC-SHA256 Credential=<id>/<scope>, SignedHeaders=…, Signature=<hex>`. UriEncode: every byte but A-Z a-z 0-9 - . _ ~,
//           upper-case hex, "/" kept in an object key. For S3 the `x-amz-content-sha256` header is required (hash of the payload, or UNSIGNED-PAYLOAD); a session token
//           rides as `x-amz-security-token` in the signed headers.
//   PutObject   https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html — `If-None-Match: *` uploads only when the key does not exist, else 412
//           Precondition Failed (409 ConditionalRequestConflict during a race: retry); a single PUT carries up to 5 GiB (the user guide's "Uploading objects").
//   GetObject   https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html — a missing key is 404 NoSuchKey with s3:ListBucket, 403 AccessDenied without it.
//   ListObjectsV2  https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html — `GET /?list-type=2&prefix=…&continuation-token=…`, up to 1,000 keys per
//           page, XML <ListBucketResult> with <Contents><Key>…</Key><Size>…</Size></Contents>, <IsTruncated> and <NextContinuationToken>.
//   Conditional writes on the compatibles: Cloudflare R2 evaluates `If-None-Match` on PutObject atomically (developers.cloudflare.com/r2 — "Conditional operations",
//           S3 API compatibility table, read 20 Dec 2026 from the ʻohana's docs cache); MinIO supports If-None-Match and If-Match on PutObject (docs.min.io S3 API
//           compatibility; blog "Leading the Way: MinIO's Conditional Write Feature"); Backblaze B2 does NOT — its S3 API answers 501 NotImplemented to a conditional
//           PutObject (reported in several open projects, Nov–Dec 2026; B2's own docs list no conditional headers) → `writeOnce: false` for B2, said in the docs.
//
// What this driver does with that:
//   * path-style URLs by default (`https://<endpoint>/<bucket>/<key>` — what MinIO and R2 take; AWS too), `virtualHost: true` for `https://<bucket>.<endpoint>/<key>`;
//   * the payload hash is the real sha-256 of the bytes (never UNSIGNED-PAYLOAD): the signature then covers the ciphertext itself;
//   * `x-amz-meta-sha256` is written with every object, so a re-put of the SAME bytes after a 412 is recognised by HEAD and reported as stored (idempotent), while a
//     412 over OTHER bytes is `put_failed` — the write-once promise the Reserve wants from a copy; a 501 to the condition says plainly "set writeOnce: false";
//   * credentials are an INJECTED object { accessKeyId, secretAccessKey, sessionToken? } (or a function returning one, for rotation) that the OWNER's script loads
//     from a 0600 file (tools/cloud-live.mjs); this library never reads a file or the process environment for them; describe() shows the key id's first 4 characters;
//   * every request goes to the configured origin through drivers/http.mjs (https, or loopback http for the fake; redirect: 'manual'); 401/403 → `cloud_auth`;
//   * no DeleteObject anywhere (law L5): the owner's key should not even hold s3:DeleteObject (docs/STORAGE-CLOUD.md);
//   * a ref IS a capsule path: isRef holds it to the kit's own path rules (no `.`/`..` segments, no control characters — PAʻA CLOUD-7: fetch would normalise `/../` away while the
//     signed canonical URI keeps it, so such a ref could only ever end as a misdiagnosed 403), and the adapter refuses it as `bad_index` before any request;
//   * every request carries `timeoutMs` (default DEFAULT_TIMEOUT_MS of drivers/http.mjs, a constructor option) and a GET body is capped at `maxBytes` before and while it is read (CLOUD-4).
import { createHash, createHmac } from 'node:crypto';
import { ReserveError } from '../../util.mjs';
import { splitStoragePath } from '../path.mjs';
import { checkOrigin, checkTimeout, request, readBody, problem, DEFAULT_TIMEOUT_MS } from './http.mjs';

export const S3_MAX_PUT_BYTES = 5 * 1024 * 1024 * 1024; // one PUT: 5 GiB (AWS user guide "Uploading objects"; R2 "Maximum object size 5 GiB" for a single upload)
const SERVICE = 's3';
const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const REGION_RE = /^[a-z0-9-]{1,32}$/;
const KEY_ID_RE = /^[A-Za-z0-9_-]{4,128}$/;
const AMZ_DATE = /^\d{8}T\d{6}Z$/;

const sha256Hex = (b) => createHash('sha256').update(b).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const hmacHex = (key, data) => createHmac('sha256', key).update(data).digest('hex');

/** AWS UriEncode: every byte except the unreserved set; upper-case hex; "/" kept only when `keepSlash` (object keys). */
export function uriEncode(s, keepSlash = false) {
  let out = '';
  for (const byte of Buffer.from(String(s), 'utf8')) {
    const ch = String.fromCharCode(byte);
    if (/[A-Za-z0-9\-._~]/.test(ch) || (keepSlash && ch === '/')) out += ch;
    else out += '%' + byte.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

/** `20261220T160530Z` and `20261220` from a millisecond clock. */
export function amzDate(ms) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) throw new ReserveError('bad_adapter', 's3 driver: the clock gave no date');
  const iso = d.toISOString(); // 2026-12-20T16:05:30.123Z
  const stamp = iso.slice(0, 19).replace(/[-:]/g, '') + 'Z';
  return { stamp, day: stamp.slice(0, 8) };
}

/** Canonical query string: each name and value UriEncoded, sorted by encoded name (then value). `params` = [[name, value], …]. */
export function canonicalQuery(params) {
  return params.map(([k, v]) => [uriEncode(k), uriEncode(v ?? '')]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('&');
}

/**
 * Sign one request (pure: no network). `headers` are the headers that WILL be sent, `host` included; all of them are signed.
 * → { authorization, signedHeaders, canonicalRequest, stringToSign } — the last two for tests and for the fake that re-derives them.
 * Shapes: create-signed-request.html (read 20 Dec 2026).
 */
export function signV4({ method, canonicalUri, query = [], headers, payloadHash, region, credentials, stamp }) {
  if (!AMZ_DATE.test(stamp)) throw new ReserveError('bad_adapter', 's3 driver: bad x-amz-date');
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/ +/g, ' ')]));
  const names = Object.keys(lower).sort();
  const canonicalHeaders = names.map((n) => `${n}:${lower[n]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalRequest = [method, canonicalUri, canonicalQuery(query), canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const day = stamp.slice(0, 8);
  const scope = `${day}/${region}/${SERVICE}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256Hex(canonicalRequest)].join('\n');
  const kDate = hmac('AWS4' + credentials.secretAccessKey, day);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, SERVICE);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = hmacHex(kSigning, stringToSign);
  return { authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`, signedHeaders, canonicalRequest, stringToSign, signature };
}

function checkCredentials(c) {
  if (!c || typeof c !== 'object' || typeof c.accessKeyId !== 'string' || !KEY_ID_RE.test(c.accessKeyId) || typeof c.secretAccessKey !== 'string' || c.secretAccessKey.length < 8) {
    throw new ReserveError('cloud_auth', 's3 driver: credentials must be { accessKeyId, secretAccessKey, sessionToken? } (loaded by the owner\'s script from a 0600 file)');
  }
  if (c.sessionToken !== undefined && (typeof c.sessionToken !== 'string' || c.sessionToken.length === 0)) throw new ReserveError('cloud_auth', 's3 driver: sessionToken must be a non-empty string when present');
  return c;
}

/** minimal XML helpers for the two answers we read (ListBucketResult, Error) — the shapes are flat */
const unescapeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
const tag = (xml, name) => { const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml); return m ? unescapeXml(m[1]) : null; };
export function errorCode(body) { return tag(String(body || ''), 'Code') || ''; }
export function parseListObjects(xml) {
  const s = String(xml || '');
  if (!/<ListBucketResult[\s>]/.test(s)) throw new ReserveError('get_failed', 's3 list: the answer is not a ListBucketResult');
  const items = [];
  const re = /<Contents>([\s\S]*?)<\/Contents>/g;
  let m;
  while ((m = re.exec(s))) {
    const key = tag(m[1], 'Key'); const size = tag(m[1], 'Size');
    if (key !== null) items.push({ key, bytes: size === null ? null : Number(size) });
  }
  return { items, truncated: tag(s, 'IsTruncated') === 'true', next: tag(s, 'NextContinuationToken') };
}

/**
 * createS3Driver({ endpoint, region, bucket, credentials, virtualHost?, writeOnce?, maxBytes?, fetchImpl?, now? })
 *   endpoint     origin only — `https://s3.<region>.amazonaws.com`, `https://<account>.r2.cloudflarestorage.com`, `https://s3.<region>.backblazeb2.com`, `http://127.0.0.1:9000` (MinIO on this machine / the fake)
 *   region       the SigV4 region (`us-east-1` default; R2 takes `auto`, B2 its bucket's region)
 *   bucket       the owner's bucket (made by the owner's hands; never created here)
 *   credentials  { accessKeyId, secretAccessKey, sessionToken? } or () => that object
 *   writeOnce    send `If-None-Match: *` on PutObject (default true; false for an endpoint that answers 501 to it — B2)
 *   timeoutMs    one request's whole wait (default DEFAULT_TIMEOUT_MS); a provider that never answers is `timeout`, never a hung rest
 */
export function createS3Driver({ endpoint, region = 'us-east-1', bucket, credentials, virtualHost = false, writeOnce = true, maxBytes = S3_MAX_PUT_BYTES, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const origin = checkOrigin(endpoint, 's3 driver endpoint');
  checkTimeout(timeoutMs, 's3 driver');
  if (typeof bucket !== 'string' || !BUCKET_RE.test(bucket)) throw new ReserveError('bad_adapter', 's3 driver: bucket must be a valid bucket name (lower-case letters, digits, dots, hyphens)');
  if (typeof region !== 'string' || !REGION_RE.test(region)) throw new ReserveError('bad_adapter', 's3 driver: region must be a short lower-case name (us-east-1, auto, …)');
  if (!(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= S3_MAX_PUT_BYTES)) throw new ReserveError('bad_adapter', `s3 driver: maxBytes must be 1..${S3_MAX_PUT_BYTES}`);
  if (typeof credentials !== 'function') checkCredentials(credentials);
  if (typeof fetchImpl !== 'function') throw new ReserveError('bad_adapter', 's3 driver needs fetch');
  const creds = () => checkCredentials(typeof credentials === 'function' ? credentials() : credentials);
  const u = new URL(origin);
  const host = virtualHost ? `${bucket}.${u.host}` : u.host;
  const base = virtualHost ? `${u.protocol}//${host}` : origin;
  const bucketOrigin = base; // what http.mjs holds every request to
  const objectUri = (key) => (virtualHost ? `/${uriEncode(key, true)}` : `/${uriEncode(bucket)}/${uriEncode(key, true)}`);
  const bucketUri = virtualHost ? '/' : `/${uriEncode(bucket)}`;

  /** build, sign and send one request; `payload` is a Buffer or null */
  async function send({ method, uri, query = [], extraHeaders = {}, payload = null, cap }) {
    const c = creds();
    const { stamp } = amzDate(now());
    const payloadHash = sha256Hex(payload ?? Buffer.alloc(0));
    const headers = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': stamp, ...(c.sessionToken ? { 'x-amz-security-token': c.sessionToken } : {}), ...extraHeaders };
    const { authorization } = signV4({ method, canonicalUri: uri, query, headers, payloadHash, region, credentials: c, stamp });
    const qs = canonicalQuery(query);
    const url = `${base}${uri}${qs ? '?' + qs : ''}`;
    const { host: _h, ...sendHeaders } = headers; // fetch sets Host itself from the URL; the value signed equals the one it sends
    return request(fetchImpl, bucketOrigin, url, { method, headers: { ...sendHeaders, authorization }, body: payload ?? undefined, timeoutMs, ...(cap !== undefined ? { maxBytes: cap } : {}) });
  }
  const authRefused = async (res, what) => new ReserveError('cloud_auth', `s3 ${what} answered ${res.status} ${errorCode(await problem(res)) || 'Forbidden'}: check the key, its policy (s3:PutObject, s3:GetObject, s3:ListBucket on this bucket) and the clock`);

  const driver = {
    kind: 's3',
    exposure: 'private-cloud',
    describe: () => ({ driver: 's3', endpoint: origin, bucket, region, virtual_host: virtualHost, write_once: writeOnce, timeout_ms: timeoutMs, access_key: (typeof credentials === 'function' ? '(provider)' : credentials.accessKeyId.slice(0, 4) + '…') }),
    place: () => `${host}/${bucket}`,
    limits: { maxBytes },
    // an S3 key is the capsule path itself (1,024 bytes max on AWS), so a ref must BE a storage path: relative, no `.`/`..`, no control characters (CLOUD-7)
    isRef: (ref) => { try { splitStoragePath(ref); return true; } catch { return false; } },
    async putObject(key, bytes) {
      const sha = sha256Hex(bytes);
      const extra = { 'content-type': 'application/octet-stream', 'x-amz-meta-sha256': sha, ...(writeOnce ? { 'if-none-match': '*' } : {}) };
      const res = await send({ method: 'PUT', uri: objectUri(key), extraHeaders: extra, payload: bytes });
      if (res.status === 200) return { ref: key };
      if (res.status === 412 || res.status === 409) {
        const head = await driver.headObject(key);
        if (head && head.sha256 === sha && head.bytes === bytes.length) return { ref: key, existed: true }; // the same ciphertext is already there: a repeated rest, not a conflict
        throw new ReserveError('put_failed', `s3 PUT: the key already exists with other bytes (${res.status}); a copy is write-once — choose another capsule path`);
      }
      if (res.status === 501 && writeOnce) throw new ReserveError('put_failed', 's3 PUT: this endpoint does not implement If-None-Match (501) — set writeOnce: false for it (Backblaze B2 does this)');
      if (res.status === 401 || res.status === 403) throw await authRefused(res, 'PUT');
      throw new ReserveError('put_failed', `s3 PUT answered ${res.status} ${errorCode(await problem(res))}`.trim());
    },
    async getObject(ref) {
      const res = await send({ method: 'GET', uri: objectUri(ref), cap: maxBytes });
      if (res.status === 404) return null;
      if (res.status === 401 || res.status === 403) throw await authRefused(res, 'GET');
      if (res.status !== 200) throw new ReserveError('get_failed', `s3 GET answered ${res.status} ${errorCode(await problem(res))}`.trim());
      return readBody(res, maxBytes);
    },
    async headObject(ref) {
      const res = await send({ method: 'HEAD', uri: objectUri(ref) });
      if (res.status === 404) return null;
      if (res.status === 401 || res.status === 403) throw await authRefused(res, 'HEAD');
      if (res.status !== 200) throw new ReserveError('get_failed', `s3 HEAD answered ${res.status}`);
      const len = Number(res.headers.get('content-length'));
      const meta = res.headers.get('x-amz-meta-sha256');
      return { bytes: Number.isSafeInteger(len) ? len : null, sha256: meta && /^[0-9a-f]{64}$/.test(meta) ? meta : null, etag: res.headers.get('etag') };
    },
    async listObjects(prefix = '') {
      const out = [];
      let token = null;
      for (let page = 0; page < 1000; page++) {
        const query = [['list-type', '2'], ['prefix', prefix], ['max-keys', '1000'], ...(token ? [['continuation-token', token]] : [])];
        const res = await send({ method: 'GET', uri: bucketUri, query });
        if (res.status === 401 || res.status === 403) throw await authRefused(res, 'LIST');
        if (res.status !== 200) throw new ReserveError('get_failed', `s3 ListObjectsV2 answered ${res.status} ${errorCode(await problem(res))}`.trim());
        const { items, truncated, next } = parseListObjects(await res.text());
        for (const it of items) out.push({ key: it.key, ref: it.key, bytes: it.bytes });
        if (!truncated || !next) return out;
        token = next;
      }
      throw new ReserveError('get_failed', 's3 ListObjectsV2: too many pages');
    },
  };
  return driver;
}

/**
 * Build the S3 driver from a PRESET row of src/adapters/providers.json (`presets[]`, e.g. `storj`: the hosted Storj gateway) plus what only the owner has — the bucket and
 * the credentials. A preset fills in endpoint, region and URL style and says whether the gateway keeps a conditional write; nothing else (no key, no grant, no price).
 *   createS3DriverFromPreset(preset, { bucket, credentials, endpoint?, timeoutMs?, fetchImpl?, now?, maxBytes? })  — `endpoint` overrides the preset's (a test's fake, a self-hosted gateway)
 */
export function createS3DriverFromPreset(preset, { bucket, credentials, endpoint, timeoutMs, fetchImpl, now, maxBytes } = {}) {
  if (!preset || typeof preset !== 'object' || preset.driver_kind !== 's3') throw new ReserveError('bad_adapter', 's3 driver: a preset row names driver_kind "s3"');
  if (typeof preset.endpoint !== 'string' || typeof preset.region !== 'string') throw new ReserveError('bad_adapter', 's3 driver: a preset row needs endpoint and region');
  return createS3Driver({
    endpoint: endpoint ?? preset.endpoint, region: preset.region, bucket, credentials,
    virtualHost: preset.path_style === false, writeOnce: preset.write_once === true,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}), ...(fetchImpl !== undefined ? { fetchImpl } : {}), ...(now !== undefined ? { now } : {}), ...(maxBytes !== undefined ? { maxBytes } : {}),
  });
}
