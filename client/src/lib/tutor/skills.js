// The tutor's three skills, as pure functions: a code block's last signal (or
// the note's doc) in, a SkillResult out. No state, no DOM, no React.
//
// SkillResult = { skill, ok, title, hints /* 1..3 */, target, blockId?, suggestions?, meta? }
// Target = { kind: 'code-line', blockId, line } | { kind: 'test-row', blockId, testId }
//        | { kind: 'block', blockId } | { kind: 'text', quote, nth? }
//
// Hints guide, they never solve: each one is a single line of prose, with no
// code fences and none of the student's code copied into it.

import { explainError } from './errors';
import { explainFailingTest } from './tests';
import { buildQuiz } from './quiz';

const NO_ERROR = "Run your code first; there's no error to explain yet.";
const NO_FAILING = 'No failing tests right now. Run your tests first.';
const NO_QUIZ = 'I couldn\'t find anything to quiz you on yet. Make key terms bold, write lines like "Term: definition", or put a sentence under each heading, then try again.';
const STALE = ' (from your last run)';
const TITLE_MAX = 60;

const FAILING = new Set(['fail', 'error']);

/** The signal has error text to explain. */
export const hasError = (signal) => !!signal && typeof signal === 'object' && String(signal.error ?? '').trim() !== '';

/** The signal has a test case whose last result failed or crashed. */
export function hasFailing(signal) {
  if (!signal || typeof signal !== 'object' || !Array.isArray(signal.testCases)) return false;
  const results = signal.testResults && typeof signal.testResults === 'object' ? signal.testResults : {};
  return signal.testCases.some((tc) => tc && FAILING.has(results[tc.id]?.status));
}

// One line of prose: whitespace collapsed (so no newlines), code fences removed.
const oneLine = (s) => String(s ?? '').replace(/`{3,}/g, '').replace(/\s+/g, ' ').trim();
const cleanHints = (hints) => (Array.isArray(hints) ? hints : []).map(oneLine).filter(Boolean).slice(0, 3);

function shortTitle(sentence) {
  const s = oneLine(sentence).replace(/[.!]+$/, '');
  if (s.length <= TITLE_MAX) return s;
  const cut = s.slice(0, TITLE_MAX);
  const space = cut.lastIndexOf(' ');
  return `${(space > 20 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/, '')}…`;
}

const validLine = (n) => (Number.isInteger(n) && n >= 1 ? n : null);
const withBlock = (blockId) => (blockId != null ? { blockId } : {});

// The editor's code now, or undefined when it can't be read.
function codeNow(signal) {
  if (typeof signal?.getCode !== 'function') return undefined;
  try {
    const c = signal.getCode();
    return typeof c === 'string' ? c : undefined;
  } catch {
    return undefined;
  }
}

function stamp(hint) {
  const base = hint.replace(/[.!?]+$/, '');
  return `${base}${STALE}${hint.slice(base.length) || '.'}`;
}

/** Explain the error a block's last run ended with. */
export function errorSkill(signal) {
  const blockId = signal?.blockId ?? null;
  if (!hasError(signal)) {
    return { skill: 'error', ok: false, title: 'No error to explain', hints: [NO_ERROR], target: null, ...withBlock(blockId) };
  }
  const now = codeNow(signal);
  const runCode = typeof signal.codeAtRun === 'string' ? signal.codeAtRun : undefined;
  // line numbers refer to the code that ran, not to whatever is in the editor now
  const ex = explainError({ error: signal.error, language: signal.language, code: runCode ?? now, stdin: signal.stdin, exitCode: signal.exitCode });
  const line = validLine(ex?.location?.line);
  let target = null;
  if (blockId != null) target = line ? { kind: 'code-line', blockId, line } : { kind: 'block', blockId };

  const hints = cleanHints(ex?.hints);
  if (!hints.length) hints.push('Read the first line of the error message: it names the kind of problem.');
  const stale = now !== undefined && runCode !== undefined && now !== runCode;
  if (stale) hints[0] = stamp(hints[0]);

  const kind = shortTitle(ex?.kind || 'Your code stopped with an error');
  return {
    skill: 'error',
    ok: true,
    title: line ? `Line ${line}: ${kind}` : kind,
    hints,
    target,
    ...withBlock(blockId),
    meta: { entryId: ex?.entryId ?? null, line, symbol: ex?.location?.symbol ?? null, stale },
  };
}

const MISMATCH_TITLE = {
  empty: 'printed nothing',
  'extra-lines': 'extra output',
  'missing-lines': 'output stops early',
  whitespace: 'spacing differs',
  case: 'letter case differs',
};

/** Explain a failing test case: `testId` when it is failing, else the first one that is. */
export function testSkill(signal, testId) {
  const blockId = signal?.blockId ?? null;
  const none = { skill: 'test', ok: false, title: 'No failing tests', hints: [NO_FAILING], target: null, ...withBlock(blockId) };
  if (!hasFailing(signal)) return none;

  const testCases = signal.testCases.filter((tc) => tc && typeof tc === 'object');
  const testResults = signal.testResults ?? {};
  const wanted = testId != null && FAILING.has(testResults[testId]?.status) ? testId : undefined;
  const r = explainFailingTest({ testCases, testResults, testId: wanted });
  if (!r || (!r.crashed && !r.hints?.length)) return none;

  const n = testCases.findIndex((tc) => tc.id === r.testId) + 1;
  const row = blockId != null ? { kind: 'test-row', blockId, testId: r.testId } : null;
  const meta = { testId: r.testId, caseNumber: n, crashed: !!r.crashed };

  if (r.crashed) {
    const tc = testCases[n - 1];
    const e = errorSkill({ ...signal, error: r.error, stdin: tc?.stdin, exitCode: testResults[r.testId]?.exitCode });
    if (!e.ok) {
      // crashed with no error text: fall back on what the test explainer says
      return { skill: 'test', ok: true, title: `Case ${n} crashed`, hints: cleanHints(r.hints), target: row, ...withBlock(blockId), meta };
    }
    const kind = shortTitle(e.title.replace(/^Line \d+: /, ''));
    const line = e.meta.line;
    return {
      skill: 'test',
      ok: true,
      title: line ? `Case ${n} crashed on line ${line}: ${kind}` : `Case ${n} crashed: ${kind}`,
      hints: e.hints,
      target: e.target?.kind === 'code-line' ? e.target : row,
      ...withBlock(blockId),
      meta: { ...meta, error: e.meta },
    };
  }

  const what = MISMATCH_TITLE[r.comparison?.kind] ?? "output doesn't match";
  return { skill: 'test', ok: true, title: `Case ${n}: ${what}`, hints: cleanHints(r.hints), target: row, ...withBlock(blockId), meta };
}

/** Questions from the note's doc, and a result to say what happened. */
export function quizSkill(doc, { max, rng } = {}) {
  let questions;
  try {
    questions = buildQuiz(doc, { ...(max != null && { max }), ...(rng && { rng }) });
  } catch {
    questions = [];
  }
  if (!Array.isArray(questions) || !questions.length) {
    return { result: { skill: 'quiz', ok: false, title: 'Nothing to quiz on yet', hints: [NO_QUIZ], target: null }, questions: [] };
  }
  const n = questions.length;
  return {
    result: {
      skill: 'quiz',
      ok: true,
      title: `Quiz: ${n} question${n === 1 ? '' : 's'} from this note`,
      hints: ['Answer each question in your own words; I check them against your note.'],
      target: null,
      meta: { count: n },
    },
    questions,
  };
}
