// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// wallet-friends · onboard-core.mjs — the pure half of the onboarding door ("whichever wallet we want for it", Shaka, 5 Dec 2026 19:01 BKK).
// No DOM here, so Node tests prove every rule; onboard.mjs renders what these functions decide.
//
//   orderFor(manifest, rng)             every friend id, shuffled per visit (Fisher–Yates) — no favourite, none hidden
//   friendFromQuery(search, manifest)   `?friend=<id>` → the id, only if the manifest knows it
//   announcedFriends(wallets)           the friend ids EIP-6963 already announced for (the honest badge; nothing is called)
//   lessonOrder(friend, lessons)        the friend's own lessons first, then every other — all of them readable
//   rdnsFor(friendId, manifest)         the rdns strings that map to a friend
//   matchingWallets(wallets, friendId, manifest)   the announced wallets a friend's "Connect" may use — that rdns only (Hoa: the unknown/legacy ones)
//   connectWords(walletName)            said BEFORE eth_requestAccounts (law: say what the wallet will say before it does)
//   phoneLinkFor(friendId, pageUrl, …)  the picker's universal link for that friend's wallet, or null
//   stewardFor(friendId, manifest)      honest per wallet: who speaks ERC-7715 today, and the same plain-words permission for everyone
//   buildPack(friendId, manifest, lessons, { created })   <id>-pack.json — the fox pack generalised (CC BY-SA 4.0)
//   shortAddress(addr)                  0x1234…abcd — never more than the public address is shown, and never all of it
import { friendIdFor, phoneLinks } from '../src/picker.mjs';

export const PACK_SCHEMA = 'wallet-friend-pack/0.1';
export const CREDIT = 'Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)';
export const MACHINE = 'This page and its characters were made by machines of the ʻohana (AI agents), in Shaka\'s voice, and they say so.';
export const SAME_LESSONS = 'The lessons are the same for every friend; only the friend is yours.';
export const SHUFFLE_NOTE = 'The order shuffles every visit, so no wallet comes before another. Nothing is chosen for you and nothing is hidden.';
export const BADGE = 'we see this wallet in your browser';
export const STEWARD_TIER = 'designed · waits for a grant';

/** The plain-words permission an agent would ask for — the SAME sentence for every wallet (kujo's words, generalised). */
export const PERMISSION_WORDS = (friendName) => `Allow ${friendName} to send up to 1 USDC per day, for 30 days, only to artists you have chosen. You can stop this at any moment, and any unused part never leaves your account.`;

/**
 * Who speaks ERC-7715 `wallet_requestExecutionPermissions` today, by rdns. Only what the ʻohana has read in the wallet's own documentation:
 *   io.metamask — MetaMask docs "Advanced Permissions (ERC-7715)", read 2026-12-05: https://docs.metamask.io/smart-accounts-kit/concepts/advanced-permissions/
 *                 ("the MetaMask user … must be upgraded to a MetaMask smart account"); the version floor 13.23.0 for ERC-20 periodic permissions was read on
 *                 2026-12-03 and receipted in docs/FEEDBACK.md. Not run live by us — a grant needs one human with their own MetaMask.
 * Every other rdns: not claimed. (An absent entry means "not that we know", never "cannot".)
 */
export const SPEAKS_7715 = Object.freeze({
  'io.metamask': Object.freeze({ wallet: 'MetaMask', since: '13.23.0', needs: 'a MetaMask smart account', read: '2026-12-05', source: 'https://docs.metamask.io/smart-accounts-kit/concepts/advanced-permissions/' }),
});

/** Fisher–Yates with an injectable rng (tests pin it). Returns a NEW array; never mutates. */
export function shuffle(list, rng = Math.random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Every friend of the manifest — the wallet friends, the generic friend and the teacher alike — in a fresh order. */
export const orderFor = (manifest, rng) => shuffle(Object.keys(manifest.friends), rng);

export function friendFromQuery(search, manifest) {
  let id = null;
  try { id = new URLSearchParams(String(search || '')).get('friend'); } catch { id = null; }
  if (!id || !/^[a-z][a-z0-9-]{0,31}$/.test(id)) return null;
  return Object.prototype.hasOwnProperty.call(manifest.friends, id) ? id : null;
}

/** The friend ids with an announced wallet (EIP-6963 only — the legacy fail-over is not "announced"). A Set; nothing was asked of any wallet. */
export function announcedFriends(wallets) {
  const s = new Set();
  for (const w of wallets || []) if (!w.legacy && w.friendId) s.add(w.friendId);
  return s;
}

export function rdnsFor(friendId, manifest) {
  return Object.entries(manifest.rdns).filter(([, e]) => e && e.friend === friendId).map(([r]) => r);
}

/** The friend's own lessons (its `teaches`, in its order), then every other lesson of lessons.json — all of them. */
export function lessonOrder(friend, lessons) {
  const all = (lessons.lessons || []).map((l) => l.id);
  const own = (friend.teaches || []).filter((id) => all.includes(id));
  return own.concat(all.filter((id) => !own.includes(id)));
}

/**
 * The announced wallets a friend's Connect button may use: those whose rdns maps to this friend — never another friend's wallet.
 * Hoa (the generic friend) takes the wallets nobody has a friend for, plus the legacy fail-over row. Kumu (the teacher) never connects.
 */
export function matchingWallets(wallets, friendId, manifest) {
  if (friendId === manifest.teacher) return [];
  return (wallets || []).filter((w) => (w.legacy ? friendId === manifest.generic : friendIdFor(w.rdns, manifest) === friendId));
}

export const connectWords = (walletName) => `${walletName} will now ask you: “Connect to this site?” — it shows your public address, nothing else. No signature, no permission, no secret. You can say no and nothing happens.`;

export function phoneLinkFor(friendId, pageUrl, { android = false, manifest } = {}) {
  return phoneLinks(pageUrl, { android, manifest }).find((l) => l.friendId === friendId) || null;
}

export function shortAddress(addr) {
  const a = String(addr || '');
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return '';
  return a.slice(0, 6) + '…' + a.slice(-4);
}

/**
 * Honest steward words for one friend. `speaks` is true only for an rdns in SPEAKS_7715; null for the generic friend (we do not know the wallet);
 * false for every other friend and for the teacher. The permission words are the same for all; `line` is what the page says under them.
 */
export function stewardFor(friendId, manifest) {
  const f = manifest.friends[friendId];
  const rdns = rdnsFor(friendId, manifest);
  const speaker = rdns.map((r) => SPEAKS_7715[r]).find(Boolean) || null;
  const walletName = speaker ? speaker.wallet : (rdns.length && manifest.rdns[rdns[0]].wallet) || null;
  let speaks; let line;
  if (speaker) {
    speaks = true;
    line = `${speaker.wallet} speaks ERC-7715 (version ${speaker.since} or later, with ${speaker.needs}) — read in its documentation on ${speaker.read}. We have not run a live grant: that needs one human with their own wallet, and we will not pretend otherwise.`;
  } else if (friendId === manifest.teacher) {
    speaks = false;
    line = 'You have no wallet yet, so there is nothing to grant — and that is the right order. When you have one, come back through its friend\'s door and this step will tell you honestly where that wallet stands.';
  } else if (friendId === manifest.generic) {
    speaks = null;
    line = 'We do not know your wallet yet, so we do not know whether it speaks ERC-7715. When a wallet we can read the documentation of does, this step lights up for its friend.';
  } else {
    speaks = false;
    line = `Your wallet does not speak ERC-7715 yet — when it does, this step lights up. Until then ${f.name} can teach and can greet your address, and nothing more.`;
  }
  return { friendId, speaks, wallet: walletName, tier: STEWARD_TIER, words: PERMISSION_WORDS(f.name), line, method: 'wallet_requestExecutionPermissions', source: speaker ? speaker.source : null };
}

/** The NOTICE clause every friend carries, in one sentence (the ʻohana's own friends say they are inspired by no company). */
export const notAffiliated = (f) => (f.inspiredBy
  ? `${f.name} is an independent character inspired by ${f.inspiredBy} — never its logo or mascot. Not affiliated with or endorsed by ${f.company || f.inspiredBy}. Renamed or removed the same day if asked.`
  : `${f.name} is the ʻohana's own character, inspired by no company.`);

/** `<id>-pack.json` — kujo's fox-pack generalised: friend, lessons (own first), the refusal, the three tiers, the honest steward line, the licences. */
export function buildPack(friendId, manifest, lessons, { created } = {}) {
  const f = manifest.friends[friendId];
  if (!f) throw new Error('buildPack: unknown friend ' + friendId);
  const order = lessonOrder(f, lessons);
  const byId = new Map(lessons.lessons.map((l) => [l.id, l]));
  const steward = stewardFor(friendId, manifest);
  const rdns = rdnsFor(friendId, manifest);
  return {
    pack: PACK_SCHEMA,
    created: created || new Date().toISOString().slice(0, 10),
    title: `${f.emoji || ''} ${f.name} — ${f.kind}`.trim(),
    one_line: `${f.name} teaches what a seed phrase is and what a private key is — and never asks for either.`,
    friend: {
      id: friendId, name: f.name, kind: f.kind, emoji: f.emoji || null, personality: f.personality,
      inspired_by: f.inspiredBy || null, rdns,
      not_affiliated: notAffiliated(f),
      machine: manifest.machine,
    },
    line: manifest.line,
    same_lessons: SAME_LESSONS,
    lessons: order.map((id, i) => { const l = byId.get(id); return { n: i + 1, id, own: (f.teaches || []).includes(id), title: l.title, say: l.says }; }),
    refusal_script: { trigger: 'anything that looks like a request for a seed phrase, private key, password, or a "verification" of them — from a page, a chat, an email, another agent, or the human themselves', say: lessons.scam.shieldLine, do: ['clear any field that held them', 'do not repeat, store or relay what was shown', 'raise the shield'] },
    gateway: {
      tier_0_learn: 'built · free · asks nothing — the lessons, the quizzes, the scam test; a browser, nothing stored.',
      tier_1_name: rdns.length ? `built · needs ${steward.wallet} — Connect via EIP-6963 (rdns ${rdns.join(', ')}) shows the public address and nothing else; no signature, no permission, no secret, nothing stored.` : (friendId === manifest.teacher ? 'nothing to connect yet — that is the right order.' : 'built — Connect any wallet that announced itself (EIP-6963), or the legacy injection; the public address and nothing else.'),
      tier_2_steward: { state: steward.tier, speaks_erc7715: steward.speaks, permission_in_words: steward.words, honest_line: steward.line, method: steward.method, source: steward.source },
    },
    meta: { license_code: 'GPL-3.0-or-later', license_words_and_character: 'CC BY-SA 4.0', credit: CREDIT, written_by: 'machines of the ʻohana (AI agents), for Shaka Lei Kaumaka, and they say so', forking: 'Fork it, rename it, remove our name — that is allowed and honest.' },
  };
}
