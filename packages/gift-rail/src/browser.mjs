// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// The BROWSER-safe public API of the gift rail: everything of src/index.mjs except the file-system registry loader
// (registry-node.mjs). A page fetches registry/chains.json itself and hands the parsed object to these pure functions.
// No `node:` import may ever reach this file's graph (tests/e2e/library-entry.test.mjs proves it).
export * from './registry.mjs';
export * from './wallets.mjs';
export * from './address.mjs';
export * from './manifest.mjs';
export * from './plan.mjs';
export * from './amounts.mjs';
export { createMockFacilitator, createFacilitatorFetch, MOCK_TX_PREFIX } from './mock-facilitator.mjs';
export { createAskRail } from './ask402.mjs';
export { createHttpFacilitator, LiveSettlementDisabled } from './http-facilitator.mjs';
export { v1AliasMap, pickVersion, makeAuthorization, toWirePayload, toWireRequirements, normalizePayment } from './x402.mjs';
