// Failing-test pointer for the in-note tutor. Pure functions, no DOM/React.
// It points at WHAT differs and asks a guiding question; it never produces a fix.

// Same normalisation CodeBlock uses when it grades a test case.
export const normalizeOutput = (s) => String(s ?? '').replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim();

// Thresholds
export const LARGE_VALUE = 1e6;   // |n| >= this counts as a "large" number
export const LARGE_TOKENS = 50;   // or an input with this many tokens or more
const REL_TOL = 1e-3;             // float-precision: relative tolerance...
const ABS_TOL = 1e-2;             // ...or absolute tolerance, whichever is larger

const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const INT_RE = /^[+-]?\d+$/;
const isNum = (t) => NUM_RE.test(t);
const isInt = (t) => INT_RE.test(t);
const squash = (s) => s.replace(/\s+/g, '');
const words = (s) => s.split(/\s+/).filter(Boolean);

function numericKind(expLine, actLine) {
  const e = words(expLine);
  const a = words(actLine);
  if (e.length !== a.length || !e.length) return null;
  const idx = e.findIndex((t, i) => t !== a[i]);
  if (idx < 0) return null;
  // every token must be equal or a number pair
  for (let i = 0; i < e.length; i++) if (e[i] !== a[i] && !(isNum(e[i]) && isNum(a[i]))) return null;
  const x = Number(e[idx]);
  const y = Number(a[idx]);
  const bothInt = isInt(e[idx]) && isInt(a[idx]);
  if (x === y && !bothInt) return 'int-vs-float';
  if (bothInt && Math.abs(x - y) === 1) return 'off-by-one';
  if (!bothInt && Math.abs(x - y) <= Math.max(ABS_TOL, REL_TOL * Math.max(Math.abs(x), Math.abs(y)))) return 'float-precision';
  return null;
}

export function compareOutput(expected, actual) {
  const exp = normalizeOutput(expected);
  const act = normalizeOutput(actual);
  const el = exp.split('\n');
  const al = act.split('\n');
  const common = Math.min(el.length, al.length);
  let diff = -1;
  for (let i = 0; i < common; i++) if (el[i] !== al[i]) { diff = i; break; }
  const at = (i) => ({ line: i + 1, expectedLine: el[i] ?? '', actualLine: al[i] ?? '' });
  const res = (kind, i) => (i == null ? { kind, line: null, expectedLine: '', actualLine: '' } : { kind, ...at(i) });

  if (exp === act) return res('match');
  if (act === '') return { kind: 'empty', line: 1, expectedLine: el[0], actualLine: '' };

  if (squash(exp) === squash(act)) {
    // equal ignoring whitespace; includes line-break differences
    const i = diff >= 0 ? diff : 0;
    return res('whitespace', i);
  }
  if (exp.toLowerCase() === act.toLowerCase()) return res('case', diff >= 0 ? diff : 0);

  if (diff >= 0) {
    const nk = numericKind(el[diff], al[diff]);
    // numeric kinds only when this is the first line that differs
    if (nk) return res(nk, diff);
  }
  if (diff < 0) {
    if (al.length > el.length) return res('extra-lines', common);
    return res('missing-lines', common);
  }
  const e = el[diff];
  const a = al[diff];
  if (e !== a && (e.startsWith(a) || a.startsWith(e))) return res('prefix', diff);
  return res('different', diff);
}

export function stdinTraits(stdin) {
  const tokens = words(String(stdin ?? ''));
  const out = [];
  if (!tokens.length) return ['empty'];
  if (tokens.length === 1) out.push('single');
  const nums = tokens.filter(isNum).map(Number);
  if (nums.some((n) => n < 0)) out.push('negative');
  if (nums.some((n) => n === 0)) out.push('zero');
  if (nums.some((n) => Math.abs(n) >= LARGE_VALUE) || tokens.length >= LARGE_TOKENS) out.push('large');
  // skip a leading count header ("3\n a b c") so it doesn't look like a repeat
  const data = tokens.length > 1 && isInt(tokens[0]) && Number(tokens[0]) === tokens.length - 1 ? tokens.slice(1) : tokens;
  if (new Set(data).size < data.length) out.push('duplicates');
  return out;
}

const clip = (s, n = 40) => { const t = String(s ?? '').replace(/\s+/g, ' '); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const cap = (s) => (s.length > 220 ? `${s.slice(0, 219)}…` : s);

const CAUSE = {
  empty: 'Usually the result is computed but never printed, or the input is never read.',
  whitespace: 'Usually it is extra or missing spaces or line breaks in how you join and print values.',
  case: 'Usually the text is built or compared with different letter casing than the task asks for.',
  'int-vs-float': 'Usually the division or conversion type: integer division and true division give different kinds of numbers.',
  'float-precision': 'Usually rounding: how many decimals you print, or when you round along the way.',
  'off-by-one': 'Usually loop bounds or a starting index, like < versus <= or counting from 0 versus 1.',
  'extra-lines': 'Usually a loop runs once too often, or a debug print is left in.',
  'missing-lines': 'Usually a loop stops early, or a branch never reaches its print.',
  prefix: 'Usually the output is cut short or has something extra tacked on the end of the line.',
  different: 'Usually the logic for this input takes a different path than you intended.',
};
const QUESTION = {
  empty: 'Does your program print anything on this input? Walk through where output happens.',
  whitespace: 'What separates your values when you print them, and what does the task expect?',
  case: 'Where does the text get its capitals, and is that the casing expected?',
  'int-vs-float': 'Which operation produces this number, and what type does it give back?',
  'float-precision': 'How is this number formatted when you print it?',
  'off-by-one': 'Trace the first and last step of your loop on this input. Where does it start and stop?',
  'extra-lines': 'Trace your loop on this input. How many times does it print?',
  'missing-lines': 'Trace your loop on this input. How many times does it print versus the expected?',
  prefix: 'Compare the two lines character by character. Where does yours stop or go on?',
  different: 'Trace this input by hand through your code. Where do you first get a different value?',
};
const TRAIT_Q = {
  empty: 'This is the only case with empty input. What does your code do when there is nothing to read?',
  single: 'This is the only case with a single value. What does your code do with just one?',
  negative: 'This is the only case with a negative number. What does your code do with one?',
  zero: 'This is the only case with a zero. What does your code do when a value is 0?',
  large: 'This is the only case with very large input. Could a value or a loop count be too big for something?',
  duplicates: 'This is the only case with repeated values. What does your code do when it sees the same one twice?',
};
const TRAIT_ORDER = ['empty', 'negative', 'zero', 'large', 'duplicates', 'single'];

function mismatchHint(n, c) {
  const where = c.line ? ` on line ${c.line}` : '';
  const got = `"${clip(c.actualLine)}"`;
  const want = `"${clip(c.expectedLine)}"`;
  switch (c.kind) {
    case 'empty': return `Case ${n}: your program printed nothing, but output was expected.`;
    case 'extra-lines': return `Case ${n}: your output has extra lines after line ${c.line - 1}, starting with ${got}.`;
    case 'missing-lines': return `Case ${n}: your output stops after line ${c.line - 1}, but line ${c.line} (${want}) was expected.`;
    case 'whitespace': return `Case ${n}: the text matches but spacing or line breaks differ${where}: you printed ${got}, expected ${want}.`;
    case 'case': return `Case ${n}: only letter casing differs${where}: you printed ${got} but ${want} was expected.`;
    case 'match': return `Case ${n}: the output matches the expected output.`;
    default: return `Case ${n}:${where} you printed ${got} but ${want} was expected.`;
  }
}

export function explainFailingTest({ testCases = [], testResults = {}, testId } = {}) {
  let idx;
  if (testId != null) idx = testCases.findIndex((t) => t.id === testId);
  else idx = testCases.findIndex((t) => ['fail', 'error'].includes(testResults?.[t.id]?.status));
  if (idx < 0) return null;
  const tc = testCases[idx];
  const r = testResults?.[tc.id];
  if (!r) return null;
  const n = idx + 1;

  const failing = stdinTraits(tc.stdin);
  const passing = testCases.filter((t) => testResults?.[t.id]?.status === 'pass');
  const seen = new Set(passing.flatMap((t) => stdinTraits(t.stdin)));
  const onlyFailing = failing.filter((t) => !seen.has(t));
  const traits = { failing, onlyFailing };
  const trait = passing.length ? TRAIT_ORDER.find((t) => onlyFailing.includes(t)) : null;

  if (r.status === 'error') {
    const hints = [
      `Case ${n}: your program crashed before finishing, so there is no output to compare.`,
      'The error message names the kind of error and usually the line. Start there.',
    ];
    if (trait) hints.push(TRAIT_Q[trait]);
    return { testId: tc.id, crashed: true, error: String(r.error ?? ''), comparison: null, traits, hints: hints.map(cap) };
  }

  const comparison = compareOutput(tc.expected, r.actual);
  if (comparison.kind === 'match') return { testId: tc.id, crashed: false, comparison, traits, hints: [] };
  const hints = [mismatchHint(n, comparison), CAUSE[comparison.kind], trait ? TRAIT_Q[trait] : QUESTION[comparison.kind]];
  return { testId: tc.id, crashed: false, comparison, traits, hints: hints.map(cap) };
}
