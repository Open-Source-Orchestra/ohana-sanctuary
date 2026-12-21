// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// Storj driver for the object storage adapter (src/adapters/storage-object.mjs): the THIRD side of the triangle of memory in thirds v0.2 — Shaka's call, 21 Dec 2026 16:02 BKK:
// "a three layer consensus storage mechanism with Storj, Filecoin, and Swarm". Storj's hosted S3-compatible gateway, spoken through the kit's own SigV4 driver (drivers/s3.mjs):
// this file adds nothing on the wire — it fixes the gateway's facts, names the provider `storj` (so a consent record names Storj and not "some S3"), and says plainly what Storj is.
//
// Facts this rests on (read 21 Dec 2026; re-check before a real run):
//   Gateway     https://storj.dev/dcs/api/s3/s3-compatible-gateway — the hosted gateway `https://gateway.storjshare.io` routes to the nearest region; S3 credentials come from an
//               ACCESS GRANT (the web wizard, or `uplink share --register sj://bucket/prefix/` — restrict it to ONE bucket); source github.com/storj/gateway-mt (AGPL).
//               Storj's own AWS CLI examples use region `us-1` (storj.io blog, presigned URLs). Path-style URLs.
//   S3 table    https://storj.dev/dcs/api/s3/s3-compatibility — PutObject · HeadObject full, GetObject and ListObjectsV2 partial (encrypted keys list in encrypted order), no
//               object size limit, 1,280-byte encrypted object names, 2 KiB metadata; conditional PutObject (If-None-Match) is NOT listed → writeOnce: false here (a same-bytes
//               re-put is still recognised by the s3 driver's x-amz-meta-sha256 HEAD; other bytes under a key are overwritten at the gateway — the adapter's index + hash catch it).
//   Encryption  https://storj.dev/learn/concepts/encryption-key/design-decision-server-side-encryption — the hosted gateway uses SERVER-SIDE encryption: "your Access Grant is
//               encrypted using your Access Key. That means that you are passing your decryption information to the Storj-hosted authservice running within GatewayMT"; end-to-end
//               needs the self-hosted Gateway-ST or uplink. This kit stores CIPHERTEXT only, so the gateway's layer wraps bytes it cannot read anyway — said with no stronger claim.
//   Pricing     https://storj.dev/dcs/pricing/simplified + https://www.storj.io/pricing (both read 21 Dec 2026; "Simplified pricing", in effect since 1 Jul 2026): Standard tier
//               $7 per TB-month of storage and $7 per TB of egress (Advanced $10/TB storage, $7/TB egress); MINIMUM STORAGE DURATION 30 days (an object deleted earlier is billed
//               for the remainder); MINIMUM OBJECT SIZE 50 kB (a smaller object is billed as 50 kB); a $5 MINIMUM MONTHLY FEE on every active account — accounts paying with USDC are
//               exempt; usage rounded up to whole GB per tier total (base 10: 1 TB = 1,000 GB); no API fees; segment fees gone. RENT: the copy lives while it is paid — proof() reports
//               no runway (the gateway has no deal to ask), so the Reserve's reserve-tank rule watches the owner's Storj balance from outside the kit.
//   What it is  satellites (metadata, audits, payments) and the hosted gateway are run by Storj Labs; the bytes are erasure-coded across independent storage node operators — the
//               registry's honest class `network-with-operator`: a network, with an operator; not a public pin (nobody reads the bucket without the owner's credentials: exposure
//               `private-cloud`) and not the owner's own disk.
import { ReserveError } from '../../util.mjs';
import { createObjectStorage } from '../storage-object.mjs';
import { createS3Driver } from './s3.mjs';

export const STORJ_ENDPOINT = 'https://gateway.storjshare.io';
export const STORJ_REGION = 'us-1';
export const STORJ_MAX_PUT_BYTES = 5 * 1024 * 1024 * 1024; // one PUT through the S3 driver (no multipart here); Storj itself names no object size limit
export const STORJ_MIN_BILLED_BYTES = 50_000;           // "Minimum object size 50 kB: objects smaller are billed as if they meet that minimum" (base 10)
export const STORJ_MIN_RETENTION_DAYS = 30;              // "Data deleted before 30 days will still be billed for the full 1 month period"
export const STORJ_FACTS = Object.freeze({
  read: '2026-12-21',
  storage_usd_per_tb_month: { standard: 7, advanced: 10 },
  egress_usd_per_tb: 7,
  minimum_monthly_usd: 5, minimum_monthly_exempt: 'accounts paying with USDC',
  minimum_object_bytes: STORJ_MIN_BILLED_BYTES, minimum_retention_days: STORJ_MIN_RETENTION_DAYS,
  economy: 'rent', sources: ['https://storj.dev/dcs/pricing/simplified', 'https://www.storj.io/pricing'],
});

/**
 * createStorjDriver({ bucket, credentials, endpoint = STORJ_ENDPOINT, region = STORJ_REGION, timeoutMs?, maxBytes?, now?, fetchImpl? })
 *   bucket       the owner's Storj bucket (made by the owner's hands; the access grant is restricted to it)
 *   credentials  { accessKeyId, secretAccessKey } from the access grant, or () => that object — loaded by the OWNER's script from a 0600 file (tools/cloud-live.mjs `storj` block)
 *   endpoint     the hosted gateway by default; a self-hosted Gateway-ST, or a test's fake, overrides it
 * The driver is the kit's s3 driver with Storj's facts fixed and the kind `storj`, so a consent record names Storj (`provider: 'storj'`).
 */
export function createStorjDriver({ bucket, credentials, endpoint = STORJ_ENDPOINT, region = STORJ_REGION, timeoutMs, maxBytes = STORJ_MAX_PUT_BYTES, now, fetchImpl } = {}) {
  if (!(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= STORJ_MAX_PUT_BYTES)) throw new ReserveError('bad_adapter', `storj driver: maxBytes must be 1..${STORJ_MAX_PUT_BYTES} (one PUT through the S3 gateway)`);
  const s3 = createS3Driver({ endpoint, region, bucket, credentials, virtualHost: false, writeOnce: false, maxBytes, ...(timeoutMs !== undefined ? { timeoutMs } : {}), ...(now !== undefined ? { now } : {}), ...(fetchImpl !== undefined ? { fetchImpl } : {}) });
  return {
    kind: 'storj',
    exposure: 'private-cloud',
    describe: () => ({ ...s3.describe(), driver: 'storj', via: 's3', operator: 'Storj Labs (satellites, auth service, hosted gateway); bytes erasure-coded across independent node operators', encryption: 'server-side at the hosted gateway (the access key decrypts the grant there); this kit stores ciphertext only', economy: 'rent', facts: STORJ_FACTS }),
    place: () => s3.place(),
    limits: { maxBytes },
    isRef: (ref) => s3.isRef(ref),
    putObject: (key, bytes) => {
      // a small object costs Storj's minimum (50 kB) — said, never hidden; nothing refused
      return s3.putObject(key, bytes).then((r) => ({ ...r, ...(bytes.length < STORJ_MIN_BILLED_BYTES ? { billed_as_bytes: STORJ_MIN_BILLED_BYTES } : {}) }));
    },
    getObject: (ref) => s3.getObject(ref),
    headObject: (ref) => s3.headObject(ref),
    listObjects: (prefix) => s3.listObjects(prefix),
  };
}

/**
 * createStorjStorage({ bucket, credentials, gate, index?, env?, name = 'storj', endpoint?, region?, … }) — the object storage adapter over the Storj driver in one line:
 * the owner's convenience for the third side of the triangle (`triangle: { swarm, filecoin, third: createStorjStorage({ … }) }`). The gate's consent names `provider: 'storj'`.
 */
export function createStorjStorage({ gate, index, env, name = 'storj', ...driverOptions } = {}) {
  const driver = createStorjDriver(driverOptions);
  return createObjectStorage({ driver, gate, name, ...(index !== undefined ? { index } : {}), ...(env !== undefined ? { env } : {}) });
}
