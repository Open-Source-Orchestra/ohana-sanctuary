// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The pure, browser-safe surface of the Door Kit. Documented in packages/door-kit/API.md.
// Everything exported here is a function of its arguments: no node: imports, no fs, no process, no clock, no network.
export * from './constants.mjs';
export { validateConfig, normalizeConfig, makeConfig, defaultConfig, checkWallet, hostOf, frameIdFor, datasetPathFor, webPath } from './config.mjs';
export { DOOR_SCHEMA } from './schema-door.mjs';
export { validateSchema } from './schema-validate.mjs';
export { buildKit, applyFiles, pendingChanges, isPagePath } from './build.mjs';
export { buildDataset, buildFrameTag, framePaths, devOverlay } from './dataset.mjs';
export { validateDataset, mergeFrame, knownParent, parentNameOf } from './frames-merge.mjs';
export { FRAMES_SCHEMA, FRAMES_PARENTS, FRAMES_VERSION, FRAMES_RELEASES } from './frames-data.mjs';
export { patchHtml, patchHtmlDetailed, unpatchHtml, scanHtml, findFrameTags, hasMarkers, readMarkerBlock, frameTag } from './html.mjs';
export { buildCspPolicy, cspBlock, cspMetaTag, cspDirectives, classifyCspBlock, checkCspPolicy, parsePolicy, mediaOriginsOf, frameOrigin, hubOrigin, wantsLangBridge, isOrigin, originOf, CSP_PIECE } from './csp.mjs';
export { patchTextBlock } from './textblock.mjs';
export { buildDoctorChecks, summarize, checkReservePublicView, PUBLIC_STATES, ORIGINATOR_SIGNATURE_SHA256 } from './doctor.mjs';
export { deriveSandbox, doorPackText, SANDBOX_RULE } from './sandbox.mjs';
export { buildBellConfig, BELL_SPEC } from './bell.mjs';
export { deriveFacts } from './facts.mjs';
export { l21Dataset, l21Files, l21ScanText, l21Lane, giftTrueDoors, ownerListed, ownerPayees, payablePaths } from './l21.mjs';
export { scanText, scanValues, scanFiles, looksLikePrivateKeyOrSeed, looksLikeSecretText, RULE_IDS } from './secrets.mjs';
export { buildLlmsBlock, buildOhanaJson, buildNotice, gitignoreLines, urlOf, LLMS_MAX_BYTES } from './surfaces.mjs';
export { newAgentPack, adoptAgentPack, validateForkJson, scanPack, isDeniedPath, slugify, jsonText, isDate, checkSoul, readIdentity, SLUG_RE, SOUL_MACHINE_RE } from './agents.mjs';
export { starterSiteFiles } from './starter.mjs';
export { unifiedDiff } from './diff.mjs';
export { accentContrast, contrastRatio } from './color.mjs';
export { isChecksumAddress, toChecksumAddress, keccak256Hex } from './keccak.mjs';
export { sha256Hex, utf8Encode, utf8Decode } from './bytes.mjs';
export { checkRel, normalizeRel } from './path.mjs';
