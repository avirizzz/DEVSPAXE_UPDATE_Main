// Title text helpers shared by the tools and the local intents (here, not in
// intents.js, so tools.js can use them without an import cycle).

/** Lower-cased, punctuation turned into spaces, spaces collapsed. */
export const norm = (s) => String(s ?? '').toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// "the stacks note" → "stacks"
export const strip = (s) => norm(s).replace(/^(?:the|my)\s+/, '').replace(/\s+(?:note|notebook|subject)$/, '').trim();

const LONG_TITLE = 8; // normalized titles this long may be off by two edits; shorter ones by one
const MAX_EDITS = 2;

/** Levenshtein distance between a and b, or Infinity once it is sure to exceed `max`. */
export function editDistance(a, b, max = Infinity) {
  if (Math.abs(a.length - b.length) > max) return Infinity;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (row[j] < best) best = row[j];
    }
    if (best > max) return Infinity;
    prev = row;
  }
  return prev[b.length] <= max ? prev[b.length] : Infinity;
}

// "opne heaps" is not a typo this handles (the verb must be right); "binary serach" is.
function typoMatches(items, want) {
  let best = MAX_EDITS + 1;
  let out = [];
  for (const x of items) {
    let d = Infinity;
    for (const title of new Set([norm(x.title), strip(x.title)])) {
      if (!title) continue;
      d = Math.min(d, editDistance(want, title, title.length >= LONG_TITLE ? MAX_EDITS : 1));
    }
    if (d < best) { best = d; out = [x]; } else if (d === best && d <= MAX_EDITS) out.push(x);
  }
  return out;
}

/**
 * The items whose title best matches `query`: all exact matches, else
 * startsWith, else contains, else the closest within a typo (one edit, two for
 * titles of 8+ characters). Queries under 3 characters need an exact match.
 */
export function matchTitle(items, query) {
  const want = strip(query);
  if (!want) return [];
  const withTitle = items.filter((x) => x && x.title != null);
  const exact = withTitle.filter((x) => norm(x.title) === want || strip(x.title) === want);
  if (exact.length || want.length < 3) return exact;
  const starts = withTitle.filter((x) => norm(x.title).startsWith(want));
  if (starts.length) return starts;
  const contains = withTitle.filter((x) => norm(x.title).includes(want));
  if (contains.length) return contains;
  return typoMatches(withTitle, want);
}
