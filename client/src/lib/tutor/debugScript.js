// A scripted debugging conversation: six questions, from what the student
// expected to the root cause, each pointing at the part of the block to look
// at. Pure: sessions are plain data, every call returns a new one, nothing is
// mutated. No DOM, no React, safe to import in Node.

import { hasError } from './skills';

export const DEBUG_STEPS = Object.freeze([
  { id: 'expected', question: 'What did you expect the program to do?', target: 'output' },
  { id: 'actual', question: 'What actually happened? Look at the output.', target: 'output' },
  { id: 'log', question: 'What does the error or log say? Read its last line.', target: 'error' },
  { id: 'reproduce', question: 'Can you make it happen again on purpose? With which input?', target: 'output' },
  { id: 'narrow', question: 'Where does it first go wrong? Which line or value is the first surprise?', target: 'line' },
  { id: 'root', question: "What's the root cause, and why does it cause what you saw?", target: 'line' },
].map((s) => Object.freeze(s)));

const LOG_STEP = DEBUG_STEPS.findIndex((s) => s.id === 'log');
const ESCALATE_FROM = 3; // after expected, actual and log the student has done the looking
const MIN_ANSWER_CHARS = 3;
const MAX_ANSWER_CHARS = 2000; // keep sessions small however much is pasted in
const NON_ANSWERS = new Set(['idk', 'dunno', 'no idea', 'i dont know', 'i do not know', 'not sure']);

const NUDGE = "Take a guess, even a rough one; there's no wrong answer here.";
const SKIP_LOG = "There's no error message this time, so we'll skip reading the log.";
const DONE = "Nice work: you've traced it from what you expected to the root cause. Try your fix and run it again.";

const validLine = (n) => (Number.isInteger(n) && n > 0 ? n : null);

// The line the error points at: given outright, or worked out by `locate`
// (injected, so this file stays pure). A `locate` that throws counts as no line.
function lineFrom(signal, opts) {
  const given = validLine(opts?.line);
  if (given) return given;
  if (typeof opts?.locate !== 'function') return null;
  try { return validLine(opts.locate(signal)); } catch { return null; }
}

function targetFor(kind, blockId, line) {
  if (kind === 'line') return line ? { kind: 'line', blockId, line } : { kind: 'block', blockId };
  return { kind, blockId };
}

// "idk", "dunno.", "  ", "ok": not an answer to think about yet
function isNonAnswer(answer) {
  const text = typeof answer === 'string' ? answer : '';
  if (text.replace(/\s+/g, '').length < MIN_ANSWER_CHARS) return true;
  const plain = text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  return NON_ANSWERS.has(plain);
}

function view(session, { prefix = '', reask = false } = {}) {
  const done = session.step >= DEBUG_STEPS.length;
  const out = {
    session,
    question: done ? DONE : [prefix, DEBUG_STEPS[session.step].question].filter(Boolean).join(' '),
    target: done ? null : targetFor(DEBUG_STEPS[session.step].target, session.blockId, session.line),
    done,
    canEscalate: done || session.step >= ESCALATE_FROM,
  };
  if (reask) out.reask = true;
  return out;
}

const sessionOk = (s) => !!s && typeof s === 'object' && Number.isInteger(s.step)
  && s.step >= 0 && s.step <= DEBUG_STEPS.length && Array.isArray(s.answers);

/**
 * startDebug(signal, { line, locate }) → { session, question, target, done: false, canEscalate: false }
 * session = { step: 0, answers: [], blockId, line? }; target = { kind, blockId, line? }
 * with kind 'output' | 'error' | 'line' | 'block'. `line` (or `locate(signal)`)
 * is where the error points; without one a 'line' step targets the block.
 */
export function startDebug(signal, opts = {}) {
  const session = { step: 0, answers: [], blockId: signal?.blockId ?? null };
  const line = lineFrom(signal, opts);
  if (line) session.line = line;
  return view(session);
}

/**
 * advanceDebug(session, answer, signal, { line, locate }) → same shape as startDebug.
 * A blank, very short or "idk" answer asks the same step again (reask: true).
 * Otherwise the answer is kept and the next step is asked; the 'log' step is
 * skipped (and the student told so) when `signal` has no error. After the
 * last step done is true and `question` is the closing message (target null).
 * canEscalate is true from step 3 on, and once done. A session that is not a
 * debug session starts over.
 */
export function advanceDebug(session, answer, signal, opts = {}) {
  if (!sessionOk(session)) return startDebug(signal, opts);
  const line = lineFrom(signal, opts) ?? validLine(session.line);
  const base = { step: session.step, answers: [...session.answers], blockId: session.blockId ?? signal?.blockId ?? null };
  if (line) base.line = line;
  if (base.step >= DEBUG_STEPS.length) return view(base);
  if (isNonAnswer(answer)) return view(base, { prefix: NUDGE, reask: true });

  base.answers.push({ step: DEBUG_STEPS[base.step].id, answer: answer.trim().slice(0, MAX_ANSWER_CHARS) });
  let next = base.step + 1;
  let prefix = '';
  if (next === LOG_STEP && !hasError(signal)) { next += 1; prefix = SKIP_LOG; }
  return view({ ...base, step: next }, { prefix });
}
