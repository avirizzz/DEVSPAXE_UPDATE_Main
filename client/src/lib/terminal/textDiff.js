// Line diffs for `diff` and `git diff`: unified format, 3 lines of context.

const MAX_CELLS = 25_000_000; // past this the table would be too big — just say the files differ

/** → [{ op: ' ' | '-' | '+', line }] or null if too large */
export function diffLines(a, b) {
  const x = a.length && a[a.length - 1] === '' ? a.slice(0, -1) : a;
  const y = b.length && b[b.length - 1] === '' ? b.slice(0, -1) : b;
  // common start and end are cheap to take off first
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const xm = x.slice(s, x.length - e);
  const ym = y.slice(s, y.length - e);
  const n = xm.length;
  const m = ym.length;
  if ((n + 1) * (m + 1) > MAX_CELLS) return null;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = xm[i] === ym[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = x.slice(0, s).map((line) => ({ op: ' ', line }));
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && xm[i] === ym[j]) { ops.push({ op: ' ', line: xm[i] }); i++; j++; }
    else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) { ops.push({ op: '-', line: xm[i] }); i++; } // removals first, as git shows them
    else { ops.push({ op: '+', line: ym[j] }); j++; }
  }
  for (const line of x.slice(x.length - e)) ops.push({ op: ' ', line });
  return ops;
}

/**
 * Unified diff text (without the ---/+++ header), or '' when equal.
 * paint(op, text) colours a line (identity when output isn't a terminal).
 */
export function unifiedHunks(aText, bText, { context = 3, paint = (op, t) => t } = {}) {
  const ops = diffLines(String(aText).split('\n'), String(bText).split('\n'));
  if (!ops) return paint('@', 'Files differ (too large to compare line by line)\n');
  if (!ops.some((o) => o.op !== ' ')) return '';
  let out = '';
  let k = 0;
  while (k < ops.length) {
    while (k < ops.length && ops[k].op === ' ') k++;
    if (k >= ops.length) break;
    const start = Math.max(0, k - context);
    let end = k;
    // extend while changes are within 2×context of each other
    for (;;) {
      while (end < ops.length && ops[end].op !== ' ') end++;
      let next = end;
      while (next < ops.length && ops[next].op === ' ') next++;
      if (next < ops.length && next - end <= context * 2) { end = next; continue; }
      end = Math.min(ops.length, end + context);
      break;
    }
    let aStart = 1;
    let bStart = 1;
    for (let q = 0; q < start; q++) { if (ops[q].op !== '+') aStart++; if (ops[q].op !== '-') bStart++; }
    const slice = ops.slice(start, end);
    const aLen = slice.filter((o) => o.op !== '+').length;
    const bLen = slice.filter((o) => o.op !== '-').length;
    out += `${paint('@', `@@ -${aLen ? aStart : aStart - 1},${aLen} +${bLen ? bStart : bStart - 1},${bLen} @@`)}\n`;
    for (const o of slice) out += `${paint(o.op, `${o.op}${o.line}`)}\n`;
    k = end;
  }
  return out;
}

export const ansiPaint = (tty) => (op, t) => {
  if (!tty) return t;
  if (op === '+') return `\x1b[32m${t}\x1b[0m`;
  if (op === '-') return `\x1b[31m${t}\x1b[0m`;
  if (op === '@') return `\x1b[36m${t}\x1b[0m`;
  if (op === 'h') return `\x1b[1m${t}\x1b[0m`;
  return t;
};
