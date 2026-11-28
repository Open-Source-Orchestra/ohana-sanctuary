// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// SYNTHETIC identities for tests: keys are derived in code from public seed strings (never typed into a file, never funded).
// Nothing here is, or may ever become, a real wallet. Recipients in tests are these synthetic owners — never the ʻohana's.
import { keccak256 } from '../../src/keccak.mjs';
import { bytesToHex, utf8 } from '../../src/bytes.mjs';
import { createSyntheticSigner } from '../../src/demo-wallet.mjs';
import { canonicalStatement, personalMessageHash } from '../../src/wallets.mjs';

export const OWNER_SEED = 'ohana-gift-rail synthetic test key #1';
export const OTHER_SEED = 'ohana-gift-rail synthetic test key #2 (a different owner)';
export const FORK_SEED = 'ohana-gift-rail synthetic fork owner (a stranger who forked us)';

export const owner = () => createSyntheticSigner(OWNER_SEED);
export const other = () => createSyntheticSigner(OTHER_SEED);
export const forkOwner = () => createSyntheticSigner(FORK_SEED);

/** a signed fork-wallet/0.1 manifest for `origin`, signed by a synthetic key (offline, like the real owner would). */
export function signedManifest({ signer = owner(), origin = 'https://example.org', artist = 'Example Artist', signedAt = '2026-11-28T10:00:00+07:00', extraWallets = {} } = {}) {
  const statement = canonicalStatement({ artist, origin, evm: signer.address, signedAt });
  const signature = signer.personalSign(statement);
  return { protocol: 'fork-wallet/0.1', artist, slug: 'example', origin, wallets: { evm: signer.address, ...extraWallets }, statement, signature, scheme: 'eip191' };
}

export const hex = bytesToHex;
export { keccak256, utf8, personalMessageHash };

/**
 * The strings L21 ("forks pay themselves") says a fork's generated outputs must never contain unless the owner's own
 * config lists them. Assembled at run time from parts so that the ʻohana's wallet is not a literal anywhere in this tree
 * (a repo-wide scan for a hard-wired wallet must stay meaningful).
 */
export const OHANA_WALLET = ['0x2596', '5899f4600b3AA5362ee4f34be95E5E62c934'].join('');
export const OHANA_FORBIDDEN = [OHANA_WALLET.toLowerCase(), ['oso', 'artist', '.eth'].join('')];
