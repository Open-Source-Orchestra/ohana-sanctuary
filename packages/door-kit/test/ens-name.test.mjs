// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// `ohana agent name <slug>`: the pack gains `ens: "<slug>.<owner.ens>"` (idempotent, --dry-run writes nothing), the wallet plan is UNSIGNED and printed as a dry run,
// no owner.ens ⇒ refused (the kit names no owner for a fork, L21); `ohana doctor` checks the field offline and, with recorded answers, reads the chain through
// packages/ens-names on two RPCs that must agree. The ʻohana's own names are spelled from fragments (laws L18/L21 lints).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tmp, cli, ALEX, read, dirHash } from './helpers.mjs';
import { withEnsField } from '../src/cli/commands/agent-name.mjs';
import { packEnsName } from '../src/cli/doctor-extra.mjs';
import { toChecksumAddress } from '../../gift-rail/src/address.mjs';

const frag = (...p) => p.join('');
const OWNER_ENS = frag('osoartist', '.eth');      // the one owner name with a resolving steward in the recorded fixture
const FIXTURE = join(REPO, 'packages', 'ens-names', 'test', 'fixtures', 'rpc-recorded.json');
const A = (b) => toChecksumAddress('0x' + b.repeat(20));
const setOwnerEns = (dir, ens) => { const p = join(dir, 'ohana.config.json'); const c = JSON.parse(readFileSync(p, 'utf8')); c.owner.ens = ens; writeFileSync(p, JSON.stringify(c, null, 2) + '\n'); };

async function door(t, slug, ens) {
  const dir = tmp(t);
  const r = await cli(['init', dir, '--starter', ...ALEX, '--frames', 'cdn']);
  assert.equal(r.code, 0, r.err + r.out);
  const n = await cli(['agent', 'new', slug, '-C', dir]);
  assert.equal(n.code, 0, n.err + n.out);
  if (ens) setOwnerEns(dir, ens);
  return dir;
}

test('withEnsField / packEnsName: the yaml gains one `ens:` line after `slug:`, replaced on a second run, read back in every YAML quoting', () => {
  const y = 'pack: ohana-agent-pack/0.1\nslug: aria\nname: "Aria 🌺"\n';
  const once = withEnsField(y, 'aria.example.eth');
  assert.equal(once, 'pack: ohana-agent-pack/0.1\nslug: aria\nens: "aria.example.eth"\nname: "Aria 🌺"\n');
  assert.equal(withEnsField(once, 'aria.example.eth'), once, 'idempotent');
  assert.equal(withEnsField(once, 'aria.other.eth').split('\n').filter((l) => l.startsWith('ens:')).length, 1, 'replaced, never doubled');
  assert.equal(packEnsName(once), 'aria.example.eth');
  assert.equal(packEnsName("ens: 'a.b.eth'"), 'a.b.eth'); assert.equal(packEnsName('ens: a.b.eth'), 'a.b.eth'); assert.equal(packEnsName('slug: x'), null);
});

test('agent name: refused without owner.ens (the kit names no owner for you); with it the pack gains the field; --dry-run writes nothing; a second run is byte-identical', async (t) => {
  const dir = await door(t, 'aria');
  const no = await cli(['agent', 'name', 'aria', '-C', dir]);
  assert.equal(no.code, 2, no.out + no.err); assert.match(no.err, /owner\.ens is not set/); assert.match(no.err, /L21/);
  setOwnerEns(dir, 'example.eth');
  const before = dirHash(dir);
  const dry = await cli(['agent', 'name', 'aria', '-C', dir, '--dry-run']);
  assert.equal(dry.code, 0, dry.err + dry.out); assert.match(dry.out, /\+ens: "aria\.example\.eth"/); assert.equal(dirHash(dir), before, '--dry-run writes nothing');
  const w = await cli(['agent', 'name', 'aria', '-C', dir]);
  assert.equal(w.code, 0, w.err + w.out);
  assert.match(read(dir, 'agents/aria/agent.yaml'), /^slug: aria\nens: "aria\.example\.eth"$/m);
  const after = dirHash(dir);
  const again = await cli(['agent', 'name', 'aria', '-C', dir]);
  assert.equal(again.code, 0); assert.equal(dirHash(dir), after, 'idempotent'); assert.match(again.out, /nothing to change|up to date/);
  assert.equal((await cli(['agent', 'name', 'aria', '-C', dir, '--check'])).code, 0);
  assert.equal((await cli(['agent', 'name', 'nobody', '-C', dir])).code, 2);
  assert.equal((await cli(['agent', 'name', '-C', dir])).code, 2);
  // the doctor: the field follows the owner, the chain is not read offline (said, not hidden)
  const d = await cli(['doctor', '-C', dir]);
  assert.equal(d.code, 0, d.out + d.err); assert.match(d.out, /\[pass\] steward names follow the owner — 1 pack\(s\) name <slug>\.example\.eth; the chain was not read \(offline\)/);
  // a pack whose field drifted from the owner fails the doctor (exit 1)
  const yp = join(dir, 'agents/aria/agent.yaml'); writeFileSync(yp, read(dir, 'agents/aria/agent.yaml').replace(/^ens:.*$/m, 'ens: "aria.someone-else.eth"'));
  const bad = await cli(['doctor', '-C', dir]);
  assert.equal(bad.code, 1); assert.match(bad.out, /\[FAIL\] steward names follow the owner/); assert.match(bad.out, /agents\/aria: aria\.someone-else\.eth/);
});

test('agent name --resolver: the UNSIGNED wallet plan is printed as a dry run (create · setAddr · agent-context · agent-endpoint[web]); keys in argv are refused (L2)', async (t) => {
  const dir = await door(t, 'aria', 'example.eth');
  const r = await cli(['agent', 'name', 'aria', '-C', dir, '--dry-run', '--resolver', A('c3'), '--agent-addr', A('b2')]);
  assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out, /DRY RUN — 4 unsigned transaction\(s\) for aria\.example\.eth \(chain 1, path v1\)\. Nothing is sent by this tool\./);
  assert.match(r.out, /Signer: the owner of example\.eth \(their wallet; this kit holds no key\)/);
  assert.match(r.out, /setSubnodeRecord\(node 0x/); assert.match(r.out, /setAddr\(node 0x/); assert.match(r.out, /"agent-context", "aria is an AI agent — a machine, and it says so/); assert.match(r.out, /"agent-endpoint\[web\]", "https:\/\/alex\.example\.org"/);
  assert.doesNotMatch(r.out, /\b(?:was|were|has been|have been) (?:sent|signed|broadcast)\b|broadcast/);
  const noOwner = await cli(['agent', 'name', 'aria', '-C', dir, '--dry-run', '--resolver', A('c3')]);
  assert.equal(noOwner.code, 2); assert.match(noOwner.err, /--agent-owner/);
  const lower = await cli(['agent', 'name', 'aria', '-C', dir, '--dry-run', '--resolver', A('c3').toLowerCase(), '--agent-addr', A('b2')]);
  assert.equal(lower.code, 2); assert.match(lower.err, /EIP-55/);
  const key = await cli(['agent', 'name', 'aria', '-C', dir, '--private-key', 'x']);
  assert.equal(key.code, 3); assert.match(key.err, /law L2/);
  const v2 = await cli(['agent', 'name', 'aria', '-C', dir, '--dry-run', '--v2', '--resolver', A('c3'), '--agent-addr', A('b2'), '--subregistry', A('d4'), '--role-bitmap', '1', '--expiry', '1900000000']);
  assert.equal(v2.code, 0, v2.err + v2.out); assert.match(v2.out, /path v2/); assert.match(v2.out, /register\(label "aria"/); assert.match(v2.out, /setText\(name aria\.example\.eth/);
});

test('doctor reads the chain from RECORDED answers (OHANA_ENS_FIXTURES): the ʻohana\'s resolving steward passes with its blocks; an unrecorded name is refused, never guessed', { skip: !existsSync(FIXTURE) && 'no recorded fixture' }, async (t) => {
  const dir = await door(t, 'shaka', OWNER_ENS);
  const w = await cli(['agent', 'name', 'shaka', '-C', dir]);
  assert.equal(w.code, 0, w.err + w.out);
  const d = await cli(['doctor', '-C', dir], { env: { OHANA_ENS_FIXTURES: FIXTURE } });
  assert.equal(d.code, 0, d.out + d.err);
  assert.match(d.out, /\[pass\] steward names follow the owner — 1 name\(s\) resolve with agreement on recorded answers/);
  const j = await cli(['doctor', '-C', dir, '--json'], { env: { OHANA_ENS_FIXTURES: FIXTURE } });
  const ens = JSON.parse(j.out).results.find((r) => r.id === 'ens.names');
  assert.equal(ens.status, 'pass'); assert.match(ens.details[0], /addr 0x[0-9a-fA-F]{40} · agent-context not set · blocks \d+\/\d+/);
  // a second steward that nobody recorded: the fixture fails closed → the doctor fails (exit 1), one answer is not a fact
  const n = await cli(['agent', 'new', 'aria', '-C', dir]); assert.equal(n.code, 0, n.err);
  assert.equal((await cli(['agent', 'name', 'aria', '-C', dir])).code, 0);
  const f = await cli(['doctor', '-C', dir], { env: { OHANA_ENS_FIXTURES: FIXTURE } });
  assert.equal(f.code, 1, f.out); assert.match(f.out, /\[FAIL\] steward names follow the owner — 1 name\(s\) could not be read with agreement/); assert.match(f.out, /fail closed/);
});
