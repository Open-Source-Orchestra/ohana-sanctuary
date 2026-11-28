#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
#
# tools/stage-preview.sh — STAGE the preview site: copy site/ to /shared/public/sanctuary-preview/ and print the hosted URL.
# STAGING ONLY (law L19: no deploy, no publication without a specific bless): this script writes to exactly one directory and refuses any other.
# What it does, in order:
#   1. refuses unless site/ is current against its sources (node tools/build-site.mjs --check)
#   2. computes the hosted URL: https://<slug>-<tag>-<route>.taur.link/ with tag = the first 10 lowercase base32 characters of
#      hmac_sha256(bytes.fromhex(<dashboard seed>), "<slug>")   — the seed comes from $OHANA_DASH_SEED or the file $OHANA_DASH_SEED_FILE
#      (default /workspace/vault/dashboard-seed.hex, mode 0600); it is never printed, never put in argv, never written into the repository
#   3. builds a COPY of site/ for that origin (node tools/build-site.mjs --out TMP --origin URL: the door's own dataset names the hosted address;
#      site/ itself is not touched), then rsyncs it to the staging directory (--delete; the QA screenshots are not staged)
#   4. checks that the staged page says noindex, and prints the URL
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SLUG="sanctuary-preview"
DEST="/shared/public/${SLUG}"
ROUTE="${OHANA_DASH_ROUTE:-}"   # the tree's dashboard route key: set it in your own shell, never write it into a file
SEEDFILE="${OHANA_DASH_SEED_FILE:-/workspace/vault/dashboard-seed.hex}"

if [ "${OHANA_STAGE_DIR:-$DEST}" != "$DEST" ]; then
  echo "stage-preview: refused — this script stages to ${DEST} and nowhere else (publishing is a manual step that needs a specific bless)." >&2
  exit 3
fi

echo "stage-preview: checking that site/ is current…"
node "$ROOT/tools/build-site.mjs" --check

SEED="${OHANA_DASH_SEED:-}"
if [ -z "$SEED" ] && [ -r "$SEEDFILE" ]; then SEED="$(tr -d ' \n\r' < "$SEEDFILE")"; fi
URL=""
if [ -n "$SEED" ] && [ -n "$ROUTE" ]; then
  TAG="$(printf '%s' "$SEED" | python3 -I -c 'import sys,hmac,hashlib,base64; seed=bytes.fromhex(sys.stdin.read().strip()); print(base64.b32encode(hmac.new(seed, sys.argv[1].encode(), hashlib.sha256).digest()).decode().lower()[:10])' "$SLUG")"
  URL="https://${SLUG}-${TAG}-${ROUTE}.taur.link/"
fi
unset SEED

TMP="$(mktemp -d "${TMPDIR:-/workspace/tmp}/stage-XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
if [ -n "$URL" ]; then
  node "$ROOT/tools/build-site.mjs" --out "$TMP/site" --origin "${URL%/}" --quiet
else
  echo "stage-preview: no dashboard seed or route key (set OHANA_DASH_SEED or OHANA_DASH_SEED_FILE, and OHANA_DASH_ROUTE) — staging with the origin in tools/preview-origin.txt; the URL cannot be printed." >&2
  node "$ROOT/tools/build-site.mjs" --out "$TMP/site" --quiet
fi
mkdir -p "$DEST"
rsync -a --delete --exclude 'qa' --exclude '.*' "$TMP/site/" "$DEST/"
grep -q '<meta name="robots" content="noindex">' "$DEST/index.html" || { echo "stage-preview: the staged page lacks noindex — refusing to call it staged." >&2; exit 4; }
N="$(find "$DEST" -type f | wc -l | tr -d ' ')"
B="$(du -sk "$DEST" | cut -f1)"
echo "stage-preview: ${N} files, ${B} KiB staged in ${DEST}"
if [ -n "$URL" ]; then echo "stage-preview: ${URL}"; fi
