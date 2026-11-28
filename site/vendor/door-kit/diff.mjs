// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// A small unified-diff writer (`--dry-run` prints these). Line based; common prefix/suffix are trimmed first and the middle is
// aligned with an LCS table (bounded: a very large middle is shown as one replace hunk). PURE: no node:, no fs, no process.

function splitLines(s) {
  if (s === '') return [];
  const parts = s.split('\n');
  if (parts[parts.length - 1] === '') parts.pop();
  return parts.map((l) => l.replace(/\r$/, ''));
}

/** → array of { op: ' ' | '-' | '+', line } */
function diffLines(a, b) {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const am = a.slice(pre, a.length - suf);
  const bm = b.slice(pre, b.length - suf);
  const ops = [];
  for (let i = 0; i < pre; i++) ops.push({ op: ' ', line: a[i] });
  if (am.length * bm.length > 4_000_000) {
    for (const l of am) ops.push({ op: '-', line: l });
    for (const l of bm) ops.push({ op: '+', line: l });
  } else {
    const n = am.length; const m = bm.length;
    const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = am[i] === bm[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    let i = 0; let j = 0;
    while (i < n && j < m) {
      if (am[i] === bm[j]) { ops.push({ op: ' ', line: am[i] }); i++; j++; }
      else if (t[i + 1][j] >= t[i][j + 1]) { ops.push({ op: '-', line: am[i] }); i++; }
      else { ops.push({ op: '+', line: bm[j] }); j++; }
    }
    while (i < n) ops.push({ op: '-', line: am[i++] });
    while (j < m) ops.push({ op: '+', line: bm[j++] });
  }
  for (let i = a.length - suf; i < a.length; i++) ops.push({ op: ' ', line: a[i] });
  return ops;
}

/** Unified diff of two texts. `oldText === null` means a new file. Returns '' when nothing differs. */
export function unifiedDiff(oldText, newText, path, context = 3) {
  const created = oldText === null || oldText === undefined;
  const a = splitLines(created ? '' : oldText);
  const b = splitLines(newText);
  if (!created && oldText === newText) return '';
  const ops = diffLines(a, b);
  const head = (created ? '--- /dev/null\n' : '--- a/' + path + '\n') + '+++ b/' + path + '\n';
  const hunks = [];
  let k = 0;
  const idxA = []; const idxB = [];
  { let ia = 0; let ib = 0; for (const o of ops) { idxA.push(ia); idxB.push(ib); if (o.op !== '+') ia++; if (o.op !== '-') ib++; } }
  while (k < ops.length) {
    while (k < ops.length && ops[k].op === ' ') k++;
    if (k >= ops.length) break;
    let start = Math.max(0, k - context);
    let end = k;
    let lastChange = k;
    while (end < ops.length) {
      if (ops[end].op !== ' ') lastChange = end;
      if (end - lastChange > context * 2) break;
      end++;
    }
    end = Math.min(ops.length, lastChange + context + 1);
    const slice = ops.slice(start, end);
    const la = slice.filter((o) => o.op !== '+').length; const lb = slice.filter((o) => o.op !== '-').length;
    const sa = (la === 0 ? idxA[start] : idxA[start] + 1); const sb = (lb === 0 ? idxB[start] : idxB[start] + 1);
    hunks.push('@@ -' + sa + ',' + la + ' +' + sb + ',' + lb + ' @@\n' + slice.map((o) => o.op + o.line).join('\n') + '\n');
    k = end;
  }
  return head + hunks.join('');
}
