// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// @ohana-sanctuary/reserve — the ʻOhana Reserve (ohana-reserve/0.1). Public API; see README.md.
import { Reserve } from './reserve.mjs';
import { publicKeyOf, signDetached } from './capsule-bridge.mjs';
import { wakeSignatureMessage } from './policy.mjs';

/**
 * Create a Reserve.
 * @param {object} o
 * @param {string} o.dir            project directory (absolute); everything the Reserve owns lives under <dir>/sanctuary/
 * @param {object} o.ownerKeys      an OwnerKeys (from initKeys/loadKeys) or a plain { publicKey, secretKey, recovery?, passphrase? } bundle
 * @param {Buffer|string} o.refKey  the 32-byte agent_ref key only the owner holds
 * @param {Object<string,object>} o.runtimes   { name: runtime adapter } — the first is the default
 * @param {object[]} o.storage      storage adapters; every capsule is written to ALL of them (copies)
 * @param {Function|object} [o.clock]  () => Date|ms|iso, or { now() }
 * @param {Function} [o.rng]        (nBytes) => Buffer — ids and temp names only; never given to the capsule engine
 * @param {object} [o.capsule]      the capsule engine (default: packages/capsule-core); tests may wrap it with fault injection
 * @param {string} [o.tmpDir]       where drills restore plaintext (removed right after; a crash leaves it for recover() to remove); default <dir>/sanctuary/reserve/tmp
 * @param {object} [o.hooks]        TEST SEAM: { at(name) } is awaited at named points of rest/wake so a harness can kill the process there
 * @param {object} [o.anchors]      optional anchors adapter { name, anchor(receipt) → { network, topic, sequence, consensus_timestamp } } (packages/hcs-anchor); called after every receipt commit, never a gate
 */
export function createReserve(o = {}) {
  return new Reserve(o);
}

/** Sign a wake request for a `remote` caller: adds from.key and sig. The key must be listed in the agent's policy.wake.allowed_from_keys. */
export function signWakeRequest(req, secretKey) {
  const out = { ...req, from: { ...req.from, key: publicKeyOf(secretKey) } };
  delete out.sig;
  return { ...out, sig: signDetached(secretKey, wakeSignatureMessage(out)) };
}

export { Reserve };
export { buildPublicView } from './publicview.mjs';
export { readRegistrySync, Registry } from './registry.mjs';
export { ciphertextDrill, canaryDrill, DRILL_KINDS, CANARY_REF } from './drills.mjs';
export { initKeys, loadKeys, OwnerKeys, ownerKeysFrom, keysDir, KEY_FILES } from './keys.mjs';
export { ReserveError } from './util.mjs';
export { STATES, TRANSITIONS, PUBLIC_LABEL, BEACON_WORD, canTransition } from './states.mjs';
export { RECEIPT_SPEC, RECEIPT_TYPES, buildReceipt, receiptLine, verifyReceipt, verifyReceiptChain, verifyReceiptLines } from './receipts.mjs';
export { DEFAULT_POLICY, normalizePolicy, validateWakeRequest, decideWake, inQuietHours } from './policy.mjs';
export { GROWTH_TYPES, LEDGER_PATH, readLedger, verifyEvents } from './ledger.mjs';
export { runProbes, validateProbeSpecs, PROBE_KINDS } from './probes.mjs';
export { reclaimSandbox, assertInside } from './sandbox.mjs';
export { honestMarker } from './adapters/runtime-common.mjs';
export { createMemStorage } from './adapters/storage-mem.mjs';
export { createFsStorage } from './adapters/storage-fs.mjs';
export { createCountingStorage } from './adapters/storage-counting.mjs';
export { createSwarmStorage, signConsent, checkConsent, consentCanonical, describePublicCopies, CONSENT_SPEC, CONSENT_SCOPE } from './adapters/storage-swarm.mjs';
export { consentAnchorOf, consentOwnerMatches, checkConsentSignature, judgeConsentOwnerAndSignature } from './consent-sig.mjs';
export { cidOfBytes, cidFromSha256Hex, parseCidV1Raw, humanCid, base32Encode, base32Decode } from './cid.mjs';
export { createFilecoinStorage, signFilecoinConsent, checkFilecoinConsent, filecoinConsentCanonical, assertFilecoinNetwork, describeFilecoinCopies, FILECOIN_CONSENT_SPEC, FILECOIN_CONSENT_SCOPE, FILECOIN_NETWORKS, MIN_UPLOAD_SIZE, MAX_UPLOAD_SIZE } from './adapters/storage-filecoin.mjs';
export { parsePieceCidV2, pieceCidClaimsSize } from './piece-cid.mjs';
export { createObjectStorage, signCloudConsent, checkCloudConsent, cloudConsentCanonical, assertObjectDriver, describeCloudCopies, CLOUD_CONSENT_SPEC, CLOUD_CONSENT_SCOPE, CLOUD_COPY_CHOICE, EXPOSURES } from './adapters/storage-object.mjs';
export { createS3Driver, signV4, S3_MAX_PUT_BYTES } from './adapters/drivers/s3.mjs';
export { createStorjDriver, createStorjStorage, STORJ_ENDPOINT, STORJ_REGION, STORJ_MAX_PUT_BYTES } from './adapters/drivers/storj.mjs';
export { createGDriveDriver, GDRIVE_MULTIPART_MAX_BYTES, GDRIVE_SCOPE } from './adapters/drivers/gdrive.mjs';
export { createNotionDriver, NOTION_VERSION, NOTION_MAX_BYTES } from './adapters/drivers/notion.mjs';
export { createFileverseDriver, FILEVERSE_CHAINS, FILEVERSE_MAX_BYTES } from './adapters/drivers/fileverse.mjs';
export { createThirdsStorage, verdictOf, thirdAnswer, THIRDS_SPEC, LEGACY_SPEC, READ_ORDER, TRIANGLE_ORDER, VERDICTS, ROLES, WRITE_STATES, DESIGN_SIDES, writeState, mirrorPlan, declaredVerdict } from './adapters/storage-thirds.mjs';
export { createClassedStorage, defaultClassify, CLASSES_SPEC } from './adapters/storage-classes.mjs';
export { createGitMirrorDriver, checkMirrorKey, GIT_MIRROR_MAX_BYTES, GITHUB_REPO_SOFT_BYTES, GITHUB_REPO_HARD_BYTES } from './adapters/drivers/git-mirror.mjs';
export { signForgetShare, checkForgetShare, checkForgetShares, checkCancelShare, normalizeHolders, coolingUntil, FORGET_SPEC, FORGET_ROLES, FORGET_COOLING_DAYS, FORGET_SHARE_SKEW_MS } from './forget.mjs';
export { ANCHOR_EVERY, ANCHOR_NETWORKS, ANCHOR_STATES, ANCHOR_LEDGER_SPEC, ANCHOR_RETRIES_PER_TICK, REST_ANCHORED_TYPES, DEFAULT_ANCHOR_POLICY, anchorPolicyProblems, normalizeAnchorPolicy, anchorDayOf, shouldAnchorOnCommit, reduceAnchorLedger, owedAnchors, summarizeAnchors } from './anchors.mjs';
export { createLocalRuntime } from './adapters/runtime-local.mjs';
export { createOpenAIRuntime } from './adapters/runtime-openai.mjs';
export { createTaurusRuntime, beaconLine, taurusLabel, BEACON_PREFIX } from './runtimes/taurus.mjs';
export { loadPresets, resolvePreset, normalisePreset, PRESETS_FILE } from './runtimes/presets.mjs';
export { createBrain } from './adapters/brain-local.mjs';
export { validateSkill, runSkill, SKILL_SPEC } from './skill.mjs';
