// Runs the tutor's skills against the bus: picks the code block to look at,
// turns a SkillResult into a message and a hint pinned to the note, steps a
// quiz along, climbs the hint ladder (locally for levels 0-2 of errors and
// failing tests, through the AI beyond that), runs the scripted debug, the
// examiner and the reviewer, and saves replies into the note. The panel calls
// in here; nothing here renders.
//
// Work that awaits captures seq and noteId first, and drops its answer if
// either changed (another note, or work marked stale) or the panel was closed.
//
// The new actions resolve to { skill, ok, code?, message, level? } (message is
// the tutor message they pushed), or null when the work went stale.
//
// With the app registered (bus.registerTutorApp), typed text can also be an
// app command (intents.js) or a request for the app agent (agent.js); those
// are guarded by the agent's runId, not by seq or the note.

import {
  getTutorState, pushMessage, setOverlay, setQuiz, getAnchor, currentTutorNote,
  setSession, patchSession, setAiStatus, getTutorApp, stopAgent, clearTutorSelection,
} from './bus';
import { routeMessage, isConceptQuestion } from './router';
import { errorSkill, testSkill, quizSkill, hasError, hasFailing } from './skills';
import { checkAnswer } from './quiz';
import { nextLevel, localCanServe, localHintFor, problemIdFor, MAX_HINT_LEVEL, MAX_LEVEL } from './ladder';
import { MODES, COMMANDS, parseCommand } from './modes';
import { startDebug, advanceDebug } from './debugScript';
import { buildCalloutJSON, mergeLedger, normalizeLedger } from './noteStore';
import { askTutor, askAgent, getStatus } from './aiClient';
import { parse as parseIntent, commandText, isCompoundCommand } from './intents';
import { run as runAgent, runLocal } from './agent';

export const FALLBACK_TEXT = "That needs Spaxe AI's online model, which isn't connected right now. Here's what I can do without it:";
export const PENDING_TEXT = 'Thinking…';
export const AI_HINT_LIMIT_TEXT = "The AI isn't connected, so local hints stop at level 2.";
const NOTHING_TO_HINT = "There's no error or failing test to hint at yet. Run your code (or its tests) first.";
const LAST_HINT = "That was the most detailed hint. If you're still stuck, you can ask for the solution.";
const SOLUTION_LOCKED = 'The solution unlocks after the level-5 hint. Ask for another hint first.';
const NO_PROBLEM = "There's no problem in hand yet. Ask for a hint first.";
const NO_CODE_TO_REVIEW = 'Open or run a code block first, so there is code to review.';
const NO_DEBUG_TARGET = 'Run a code block first, then we can debug it together.';
const DEBUG_NOT_YET = 'Answer a few more of the questions first, then I can bring in the AI.';
const DROPPED = 'That answer was dropped: Spaxe AI was closed or moved on before it came back.';
const needsAi = (what) => `${what} needs the AI, which isn't connected right now.`;

const FAILURE_TEXT = {
  not_connected: "The AI isn't connected right now.",
  unauthenticated: 'Sign in again to use Spaxe AI.',
  offline: "Couldn't reach the server. Check your connection and try again.",
  too_large: "That's too much to send to the AI. Try a shorter message or a smaller block.",
};
const GENERIC_FAILURE = "The AI couldn't answer just now. Try again in a moment.";
const busyText = (sec) => `The AI is busy (free-tier limit). Try again in ${sec}s.`;

const NEEDS = { error: hasError, test: hasFailing };
const OTHER = { error: 'test', test: 'error' };
const AI_SKILLS = new Set(['hint', 'debug', 'design', 'review']);
const FAILING = new Set(['fail', 'error']);
const NOTE_EXCERPT_MAX = 2500;
const DEFAULT_RETRY_SEC = 30;

// ── dependencies (swapped in tests) ──

// api.js is loaded when an app tool first needs it (it reads Vite's env, so
// it must not load with this module in Node).
const loadApi = () => import('../api');
const DEFAULT_DEPS = Object.freeze({ askTutor, askAgent, getStatus, now: () => Date.now(), api: null, waitForNote: undefined });
let deps = { ...DEFAULT_DEPS };
const inflight = new Set(); // `${noteId}|${problemId}|${kind}` of AI replies on their way

/** Tests only: replace { askTutor, askAgent, getStatus, now, api, waitForNote }; null puts the real ones back. */
export function __setControllerDeps(patch) {
  deps = patch && typeof patch === 'object' ? { ...deps, ...patch } : { ...DEFAULT_DEPS };
  inflight.clear();
}

// ── staleness ──

function snapshot() {
  const s = getTutorState();
  return { seq: s.seq, noteId: s.noteId };
}
function isStale(snap) {
  const s = getTutorState();
  return s.seq !== snap.seq || s.noteId !== snap.noteId || !s.open;
}

const signalList = (signals) => (signals && typeof signals === 'object' ? Object.values(signals).filter((s) => s && typeof s === 'object') : []);
const atOf = (s) => Number(s?.at) || 0;
const session = () => getTutorState().session;

// The thread is kept across notes; what belongs to this note is after the last divider.
function noteMessages() {
  const all = getTutorState().messages;
  for (let i = all.length - 1; i >= 0; i -= 1) if (all[i].kind === 'divider') return all.slice(i + 1);
  return all;
}
const AGENT_KINDS = new Set(['divider', 'actions', 'confirm', 'choices']);

/**
 * The signal to work on: `blockId`'s when it has what `need` asks for (an
 * error, or a failing test), else the most recent one that does. Null if none.
 */
export function pickSignal(signals, need, blockId) {
  const has = NEEDS[need];
  if (!has) return null;
  if (blockId != null && signals && Object.hasOwn(signals, blockId) && has(signals[blockId])) return signals[blockId];
  let best = null;
  for (const s of signalList(signals)) {
    if (!has(s)) continue;
    if (!best || atOf(s) > atOf(best)) best = s;
  }
  return best;
}

// What else the tutor could do, for a result that came up empty.
function otherSkills(skill) {
  const list = signalList(getTutorState().signals);
  const out = [];
  if (skill !== 'error' && list.some(hasError)) out.push('error');
  if (skill !== 'test' && list.some(hasFailing)) out.push('test');
  if (skill !== 'quiz') out.push('quiz');
  return out;
}

/** Point at a result's target on the note and pin its hints there (first hint showing). */
export function pointAt(result, overlayId) {
  const target = result?.target;
  if (!target || typeof target !== 'object') return;
  const key = target.kind === 'text' ? 'note' : target.blockId;
  try {
    getAnchor(key)?.reveal(target);
  } catch (err) {
    console.error('tutor: could not reveal the target', err);
  }
  setOverlay({ id: overlayId, target, title: result.title ?? '', hints: Array.isArray(result.hints) ? result.hints : [], level: 0 });
}

function deliver(result) {
  const suggestions = result.suggestions ?? (result.ok ? undefined : otherSkills(result.skill));
  const out = suggestions ? { ...result, suggestions } : result;
  const msg = pushMessage({ role: 'tutor', text: out.title, result: out, ...(suggestions && { suggestions }) });
  if (msg && out.ok && out.target) pointAt(out, msg.id);
  return out;
}

const say = (text, extra = {}) => pushMessage({ role: 'tutor', text, source: 'local', ...extra });

// ── the AI's status ──

/** Seconds left before the AI may be asked again after a rate limit; 0 when it may. */
export function aiRetrySeconds() {
  const left = Number(session().ai?.retryAt) - deps.now();
  return Number.isFinite(left) && left > 0 ? Math.ceil(left / 1000) : 0;
}

async function ensureAiStatus() {
  let st;
  try { st = await deps.getStatus(); } catch { st = { connected: false, error: 'offline' }; }
  const connected = st?.connected === true;
  if (session().ai?.connected !== connected) setAiStatus({ connected });
  return connected;
}

/** Ask the server whether the AI is there (not cached) and record it. → { connected, error? } */
export async function refreshAiStatus() {
  let st;
  try { st = await deps.getStatus({ force: true }); } catch { st = { connected: false, error: 'offline' }; }
  const connected = st?.connected === true;
  setAiStatus({ connected });
  return typeof st?.error === 'string' ? { connected, error: st.error } : { connected };
}

// ── what the AI is told ──

function codeOf(signal) {
  if (typeof signal?.getCode === 'function') {
    try {
      const c = signal.getCode();
      if (typeof c === 'string') return c;
    } catch { /* fall back on the code it last ran */ }
  }
  return typeof signal?.codeAtRun === 'string' ? signal.codeAtRun : '';
}

const str = (v) => (v == null ? '' : String(v));

function failingSummary(signal, testId) {
  if (!hasFailing(signal)) return undefined;
  const results = signal.testResults && typeof signal.testResults === 'object' ? signal.testResults : {};
  const cases = signal.testCases.filter((tc) => tc && typeof tc === 'object');
  const failing = (tc) => FAILING.has(results[tc.id]?.status);
  const tc = cases.find((c) => c.id === testId && failing(c)) ?? cases.find(failing);
  if (!tc) return undefined;
  const r = results[tc.id] ?? {};
  return [
    `Case ${cases.indexOf(tc) + 1} (${str(r.status)})`,
    `Input:\n${str(tc.stdin)}`,
    `Expected:\n${str(tc.expected)}`,
    `Got:\n${str(r.actual)}`,
    r.error ? `Error:\n${str(r.error)}` : '',
  ].filter(Boolean).join('\n');
}

function docText(node, parts, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 60) return;
  if (node.type === 'text' && typeof node.text === 'string') { parts.push(node.text); return; }
  if (!Array.isArray(node.content)) return;
  for (const child of node.content) docText(child, parts, depth + 1);
  if (node.type !== 'doc') parts.push('\n');
}

/** The first 2500 characters of the open note's plain text ('' when there is none). */
function noteExcerpt() {
  let doc;
  try { doc = currentTutorNote()?.getDoc?.() ?? null; } catch { doc = null; }
  const parts = [];
  docText(doc, parts);
  return parts.join('').replace(/\n{3,}/g, '\n\n').trim().slice(0, NOTE_EXCERPT_MAX);
}

function codeContext(signal, testId) {
  if (!signal) return {};
  const c = {};
  if (typeof signal.language === 'string') c.language = signal.language;
  const code = codeOf(signal);
  if (code) c.code = code;
  if (hasError(signal)) c.error = str(signal.error);
  const failing = failingSummary(signal, testId);
  if (failing) c.failingTest = failing;
  if (str(signal.output).trim()) c.output = str(signal.output);
  return c;
}

// The selection in hand: the one attached now, else the one this conversation is about.
const selectionNow = () => getTutorState().selection ?? session().about ?? null;

function contextFor(signal, result) {
  const c = { ...codeContext(signal, result?.meta?.testId) };
  const sel = selectionNow();
  if (sel) {
    c.selection = sel.text;
    c.selectionLabel = sel.label;
  }
  const excerpt = noteExcerpt();
  if (excerpt) c.noteExcerpt = excerpt;
  if (result?.ok && Array.isArray(result.hints)) c.localHints = result.hints.slice(0, 3);
  return c;
}

// The most recent signal with code in it.
function latestCodeSignal() {
  let best = null;
  for (const s of signalList(getTutorState().signals)) {
    if (codeOf(s).trim() && (!best || atOf(s) > atOf(best))) best = s;
  }
  return best;
}

function sessionSignal(s = session()) {
  const signals = getTutorState().signals;
  if (s.blockId != null && Object.hasOwn(signals, s.blockId)) return signals[s.blockId];
  // code selected in a block: that block is the one in question
  const selBlock = selectionNow()?.blockId;
  if (selBlock != null && Object.hasOwn(signals, selBlock)) return signals[selBlock];
  return latestCodeSignal();
}

const baseContext = (s = session()) => contextFor(sessionSignal(s), null);

function historyTurns(excludeIds) {
  const skip = new Set(excludeIds.filter((id) => id != null));
  return noteMessages()
    .filter((m) => !m.pending && !skip.has(m.id) && !AGENT_KINDS.has(m.kind) && (m.role === 'user' || m.role === 'tutor') && str(m.text).trim())
    .slice(-4)
    .map((m) => ({ role: m.role, text: str(m.text) }));
}

// ── problems and the ledger ──

// The block's error (or failing test) when it has one, else the newest error or failing test anywhere.
function problemSignal(signals, blockId) {
  if (blockId != null && signals && Object.hasOwn(signals, blockId)) {
    const b = signals[blockId];
    if (hasError(b)) return { skill: 'error', signal: b };
    if (hasFailing(b)) return { skill: 'test', signal: b };
  }
  const e = pickSignal(signals, 'error');
  const t = pickSignal(signals, 'test');
  if (e && (!t || atOf(e) >= atOf(t))) return { skill: 'error', signal: e };
  return t ? { skill: 'test', signal: t } : null;
}

function resolveProblem({ blockId, problemId } = {}) {
  const s = getTutorState();
  const current = problemId == null || problemId === s.session.problemId;
  const found = problemSignal(s.signals, blockId ?? (current ? s.session.blockId : undefined));
  if (!found) return null;
  const result = found.skill === 'error' ? errorSkill(found.signal) : testSkill(found.signal);
  if (!result?.ok) return null;
  const id = problemIdFor({ skill: found.skill, blockId: found.signal.blockId, entryId: result.meta?.entryId, testId: result.meta?.testId });
  return { ...found, result, problemId: id, blockId: found.signal.blockId ?? null };
}

function ledgerEntry(problemId) {
  const ctx = currentTutorNote();
  if (typeof ctx?.getLedger !== 'function') return null;
  try {
    const problems = normalizeLedger(ctx.getLedger()).problems;
    return Object.hasOwn(problems, problemId) ? problems[problemId] : null;
  } catch (err) {
    console.error('tutor: could not read the ledger', err);
    return null;
  }
}

// Make `problemId` the problem in hand (a different one starts at level 0 with
// what the ledger remembers); the same one only gets the new mode and kind.
function beginProblem({ problemId, mode, kind, skill = null, blockId = null, debug }) {
  const s = session();
  if (s.problemId === problemId) {
    patchSession({ mode, kind, ...(debug !== undefined && { debug }) });
    return;
  }
  const entry = ledgerEntry(problemId);
  setSession({
    problemId, mode, kind, skill, blockId, level: 0,
    maxLevel: entry?.maxLevel ?? 0, fullAnswer: entry?.fullAnswer === true, ...(debug !== undefined && { debug }),
  });
}

// A level was given on `problemId`: the session follows it, and the note's
// ledger remembers the highest one (a read-only note just doesn't save it).
function recordLevel(problemId, mode, level, { fullAnswer = false } = {}) {
  const s = session();
  if (s.problemId === problemId) {
    patchSession({ level, maxLevel: Math.max(s.maxLevel, level), ...(fullAnswer && { fullAnswer: true }) });
  }
  const ctx = currentTutorNote();
  if (typeof ctx?.getLedger !== 'function' || typeof ctx?.setLedger !== 'function') return;
  try {
    const ledger = normalizeLedger(ctx.getLedger());
    const prev = Object.hasOwn(ledger.problems, problemId) ? ledger.problems[problemId] : null;
    if (prev && prev.maxLevel >= level && (!fullAnswer || prev.fullAnswer)) return;
    ctx.setLedger(mergeLedger(ledger, problemId, { level, mode, fullAnswer }, new Date(deps.now())));
  } catch (err) {
    console.error('tutor: could not update the ledger', err);
  }
}

const chatId = () => problemIdFor({ n: deps.now().toString(36) });

// ── one AI reply ──

function failureText(res) {
  if (res?.code === 'rate_limited') return busyText(retrySec(res));
  return FAILURE_TEXT[res?.code] ?? GENERIC_FAILURE;
}
function retrySec(res) {
  const n = Math.ceil(Number(res?.retryAfterSec));
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_RETRY_SEC;
}

// Ask the AI for one reply. A pending message shows meanwhile and is replaced
// by the reply (or by why there is none). The level the reply is filed under
// is never above the one asked for.
async function aiTurn({ snap, kind, mode, level, problemId, message, context, excludeIds = [], target, title }) {
  const meta = { mode, kind, problemId };
  const wait = aiRetrySeconds();
  if (wait) return { ok: false, code: 'rate_limited', message: say(busyText(wait), { ...meta, error: 'rate_limited' }) };
  const key = `${snap.noteId}|${problemId}|${kind}`;
  if (inflight.has(key)) return { ok: false, code: 'in_flight', message: null };
  inflight.add(key);
  const pending = pushMessage({ role: 'tutor', text: PENDING_TEXT, pending: true, source: 'ai', level, ...meta });
  let res;
  try {
    res = await deps.askTutor({
      task: 'reply', mode, kind, level, problemId, message, history: historyTurns([...excludeIds, pending?.id]), context,
    });
  } catch (err) {
    res = { ok: false, code: 'offline', error: String(err?.message ?? err) };
  } finally {
    inflight.delete(key);
  }
  if (isStale(snap)) {
    // the thread outlives the note, so the pending message is replaced wherever it still is
    if (pending && getTutorState().messages.some((m) => m.id === pending.id)) {
      pushMessage({ id: pending.id, role: 'tutor', text: DROPPED, source: 'local', error: 'dropped', ...meta });
    }
    return null;
  }
  if (!res?.ok || typeof res.text !== 'string' || !res.text.trim()) {
    const code = res?.code ?? 'upstream';
    if (code === 'rate_limited') setAiStatus({ retryAt: deps.now() + retrySec(res) * 1000 });
    if (code === 'not_connected') setAiStatus({ connected: false });
    const msg = pushMessage({ id: pending?.id, role: 'tutor', text: failureText(res), source: 'local', error: code, ...meta });
    return { ok: false, code, message: msg };
  }
  setAiStatus({ connected: true, model: res.model, fallback: res.fallback === true, quota: res.quota, retryAt: null });
  const given = Number.isInteger(res.level) ? Math.min(level, Math.max(0, res.level)) : level;
  const msg = pushMessage({
    id: pending?.id, role: 'tutor', text: res.text, source: 'ai', ...meta, level: given,
    ...(res.model && { model: res.model }), ...(res.guard != null && { guard: res.guard }), ...(res.fallback === true && { fallback: true }),
    ...(given === MAX_LEVEL && { fullAnswer: true }),
    ...(Array.isArray(res.suggestions) && res.suggestions.length && { suggestions: res.suggestions }),
  });
  if (msg && target) pointAt({ title: title ?? '', hints: [res.text], target }, msg.id);
  return { ok: true, message: msg, level: given };
}

// ── hints ──

function alreadyHinted(problemId) {
  return noteMessages().some((m) => m.role === 'tutor' && m.kind === 'hint' && m.problemId === problemId && !m.pending && !m.error && Number.isInteger(m.level));
}

async function hint({ blockId, problemId, message, userId, advance = false } = {}) {
  const snap = snapshot();
  const p = resolveProblem({ blockId, problemId });
  const before = session();
  let id;
  if (p) {
    id = p.problemId;
    beginProblem({ problemId: id, mode: 'tutor', kind: 'hint', skill: p.skill, blockId: p.blockId });
  } else if (before.problemId && before.mode === 'tutor') {
    id = before.problemId;
    patchSession({ kind: 'hint' });
  } else if (message) {
    id = chatId();
    setSession({ problemId: id, mode: 'tutor', kind: 'hint' });
  } else {
    return { skill: 'hint', ok: false, code: 'no_problem', message: say(NOTHING_TO_HINT, { mode: 'tutor', kind: 'hint' }) };
  }
  const meta = { mode: 'tutor', kind: 'hint', problemId: id };
  let level = session().level;
  if (advance && before.problemId === id && alreadyHinted(id)) {
    if (level >= MAX_HINT_LEVEL) return { skill: 'hint', ok: false, code: 'last_level', message: say(LAST_HINT, { ...meta, level }) };
    level = nextLevel(level);
  }

  const local = p && localCanServe(p.skill, level) ? localHintFor(p.result, level) : null;
  if (local) {
    const msg = say(local, { ...meta, level, ...(p.result.target && { target: p.result.target }) });
    recordLevel(id, 'tutor', level);
    if (msg && p.result.target) pointAt({ title: p.result.title, hints: [local], target: p.result.target }, msg.id);
    return { skill: 'hint', ok: true, level, message: msg };
  }

  const connected = await ensureAiStatus();
  if (isStale(snap)) return null;
  if (!connected) return { skill: 'hint', ok: false, code: 'not_connected', message: say(p ? AI_HINT_LIMIT_TEXT : NOTHING_TO_HINT, meta) };
  const r = await aiTurn({
    snap, ...meta, level, message: message || `Give me a level ${level} hint.`,
    context: p ? contextFor(p.signal, p.result) : baseContext(), excludeIds: [userId],
    target: p?.result.target, title: p?.result.title,
  });
  if (!r) return null;
  if (r.ok) recordLevel(id, 'tutor', r.level);
  return { skill: 'hint', ...r };
}

/** A hint on the current problem at its current level (0 for a new problem). */
export function requestHint({ blockId, problemId } = {}) {
  return hint({ blockId, problemId });
}

/** One level more help (capped at 5) on the problem in hand. Examiner and reviewer go one level deeper too. */
export function nextHintLevel() {
  const s = session();
  if (s.mode === 'examiner' || s.mode === 'reviewer') {
    if (!s.problemId) return Promise.resolve({ skill: s.mode === 'examiner' ? 'design' : 'review', ok: false, code: 'no_problem', message: say(NO_PROBLEM, { mode: s.mode }) });
    const level = nextLevel(s.level);
    const message = 'Can you give me a bit more help with this?';
    return s.mode === 'examiner' ? design(message, null, level) : review({ message, level });
  }
  return hint({ advance: true });
}

/** True when the problem in hand has reached the level-5 hint, so the solution may be shown. */
export const canShowSolution = () => !!session().problemId && session().maxLevel >= MAX_HINT_LEVEL;

/** The full solution (level 6), only after the level-5 hint on this problem. */
export async function showSolution() {
  const s = session();
  if (!s.problemId) return { skill: 'solution', ok: false, code: 'no_problem', message: say(NO_PROBLEM, { mode: s.mode }) };
  const meta = { mode: s.mode, kind: 'solution', problemId: s.problemId };
  if (s.maxLevel < MAX_HINT_LEVEL) return { skill: 'solution', ok: false, code: 'locked', message: say(SOLUTION_LOCKED, meta) };
  const snap = snapshot();
  const connected = await ensureAiStatus();
  if (isStale(snap)) return null;
  if (!connected) return { skill: 'solution', ok: false, code: 'not_connected', message: say(needsAi('Showing the solution'), meta) };
  const p = s.skill ? resolveProblem({ blockId: s.blockId, problemId: s.problemId }) : null;
  const same = p && p.problemId === s.problemId;
  const r = await aiTurn({
    snap, ...meta, level: MAX_LEVEL, message: 'Show me the full solution.',
    context: same ? contextFor(p.signal, p.result) : baseContext(s),
  });
  if (!r) return null;
  if (r.ok) recordLevel(s.problemId, s.mode, r.level, { fullAnswer: r.level === MAX_LEVEL });
  return { skill: 'solution', ...r };
}

/** Ask about a tutor message: same mode, level and problem as it. AI only. */
export async function followUp(messageId, text) {
  const t = str(text).trim();
  const target = getTutorState().messages.find((m) => m.id === messageId);
  if (!t || !target) return null;
  const s = session();
  const mode = MODES.includes(target.mode) ? target.mode : s.mode;
  const raw = Number.isInteger(target.level) ? target.level : s.level;
  const level = Math.min(MAX_HINT_LEVEL, Math.max(0, raw)); // level 6 is only ever asked for as 'solution'
  const problemId = target.problemId ?? s.problemId ?? chatId();
  const meta = { mode, kind: 'followup', problemId };
  const user = pushMessage({ role: 'user', text: t, mode, problemId, replyTo: messageId });
  const snap = snapshot();
  const connected = await ensureAiStatus();
  if (isStale(snap)) return null;
  if (!connected) return { skill: 'followup', ok: false, code: 'not_connected', message: say(needsAi('A follow-up'), meta) };
  const context = s.problemId === problemId ? baseContext(s) : contextFor(null, null);
  const r = await aiTurn({ snap, ...meta, level, message: t, context, excludeIds: [user?.id] });
  return r && { skill: 'followup', ...r };
}

// ── modes ──

function enterMode(mode, { blockId } = {}) {
  const s = session();
  if (mode === 'tutor') {
    if (s.mode === 'tutor') return;
    setSession({ mode: 'tutor' });
  } else {
    const skill = mode === 'examiner' ? 'design' : 'review';
    const b = mode === 'reviewer' ? (blockId ?? (s.mode === mode ? s.blockId : null) ?? latestCodeSignal()?.blockId ?? null) : null;
    const problemId = problemIdFor({ skill, blockId: b, mode });
    if (s.mode === mode && s.problemId === problemId) return;
    beginProblem({ problemId, mode, kind: skill, blockId: b, debug: null });
  }
}

/**
 * Switch to 'tutor', 'examiner' or 'reviewer' (the panel's tabs). Only the mode
 * changes: the conversation, and the selection it is about, carry on, and
 * nothing is posted (the tabs say what each mode does). False for anything else.
 */
export function switchMode(mode) {
  if (!MODES.includes(mode)) return false;
  if (session().mode !== mode) patchSession({ mode });
  return true;
}

async function design(text, userId, level) {
  enterMode('examiner');
  const s = session();
  const meta = { mode: 'examiner', kind: 'design', problemId: s.problemId };
  const snap = snapshot();
  const connected = await ensureAiStatus();
  if (isStale(snap)) return null;
  if (!connected) return { skill: 'design', ok: false, code: 'not_connected', message: say(needsAi('Examiner mode'), meta) };
  const asked = level ?? s.level;
  const r = await aiTurn({
    snap, ...meta, level: asked, message: text || "I'd like you to examine the design in this note.",
    context: baseContext(s), excludeIds: [userId],
  });
  if (!r) return null;
  if (r.ok) recordLevel(s.problemId, 'examiner', r.level);
  return { skill: 'design', ...r };
}

/** Examiner mode: the AI questions the design (`text` is what the student says about it). */
export function startDesign(text) {
  enterMode('examiner');
  const t = str(text).trim();
  const user = t ? pushMessage({ role: 'user', text: t, mode: 'examiner', problemId: session().problemId }) : null;
  return design(t, user?.id);
}

async function review({ blockId, message, userId, level } = {}) {
  if (blockId != null || session().mode !== 'reviewer') enterMode('reviewer', { blockId });
  const s = session();
  const meta = { mode: 'reviewer', kind: 'review', problemId: s.problemId };
  const signal = sessionSignal(s);
  if (!signal || !codeOf(signal).trim()) return { skill: 'review', ok: false, code: 'no_code', message: say(NO_CODE_TO_REVIEW, meta) };
  const snap = snapshot();
  const connected = await ensureAiStatus();
  if (isStale(snap)) return null;
  if (!connected) return { skill: 'review', ok: false, code: 'not_connected', message: say(needsAi('Reviewer mode'), meta) };
  const r = await aiTurn({
    snap, ...meta, level: level ?? s.level, message: message || 'Please review this code.',
    context: contextFor(signal, null), excludeIds: [userId],
    target: signal.blockId != null ? { kind: 'block', blockId: signal.blockId } : null, title: 'Review',
  });
  if (!r) return null;
  if (r.ok) recordLevel(s.problemId, 'reviewer', r.level);
  return { skill: 'review', ...r };
}

/** Reviewer mode: the AI reviews `blockId`'s code (or the latest code block's). */
export function startReview({ blockId } = {}) {
  return review({ blockId });
}

// ── the scripted debug ──

function locate(signal) {
  if (!hasError(signal)) return null;
  const r = errorSkill(signal);
  return r.ok ? (r.meta?.line ?? null) : null;
}

function debugTarget(t) {
  if (!t || typeof t !== 'object' || t.blockId == null) return null;
  if (t.kind === 'line' && Number.isInteger(t.line)) return { kind: 'code-line', blockId: t.blockId, line: t.line };
  return { kind: 'block', blockId: t.blockId };
}

const debugState = (view) => ({ session: view.session, question: view.question, target: view.target, done: view.done, canEscalate: view.canEscalate });

function showDebugStep(view) {
  const s = session();
  const msg = say(view.question, { mode: 'tutor', kind: 'debug', problemId: s.problemId, level: s.level });
  const target = debugTarget(view.target);
  if (msg && target) pointAt({ title: 'Debugging', hints: [view.question], target }, msg.id);
  return { skill: 'debug', ok: true, message: msg, done: view.done, canEscalate: view.canEscalate };
}

/** Start the six-question debug on `blockId` (or the block with the latest problem, or the latest code). */
export function startDebugSession({ blockId } = {}) {
  const st = getTutorState();
  const signal = (blockId != null && Object.hasOwn(st.signals, blockId) ? st.signals[blockId] : null)
    ?? problemSignal(st.signals, st.session.blockId)?.signal ?? latestCodeSignal();
  if (!signal) return { skill: 'debug', ok: false, code: 'no_signal', message: say(NO_DEBUG_TARGET, { mode: 'tutor', kind: 'debug' }) };
  const view = startDebug(signal, { locate });
  const p = resolveProblem({ blockId: signal.blockId });
  const own = p && p.blockId === signal.blockId;
  beginProblem({
    problemId: own ? p.problemId : problemIdFor({ n: `${str(signal.blockId)}:debug` }),
    mode: 'tutor', kind: 'debug', skill: own ? p.skill : null, blockId: signal.blockId ?? null, debug: debugState(view),
  });
  return showDebugStep(view);
}

/** The student's answer to the current debug question. Null when no debug is running. */
export function debugAnswer(text) {
  const d = session().debug;
  if (!d?.session) return null;
  const t = str(text).trim();
  if (t) pushMessage({ role: 'user', text: t, mode: 'tutor', kind: 'debug', problemId: session().problemId });
  const signals = getTutorState().signals;
  const blockId = d.session.blockId;
  const signal = blockId != null && Object.hasOwn(signals, blockId) ? signals[blockId] : null;
  const view = advanceDebug(d.session, t, signal, { locate });
  patchSession({ debug: debugState(view) });
  return showDebugStep(view);
}

/** Hand the debug, with the student's answers so far, to the AI. Needs canEscalate and the AI. */
export async function escalateDebug() {
  const s = session();
  const d = s.debug;
  const meta = { mode: 'tutor', kind: 'debug', problemId: s.problemId };
  if (!d?.session || !d.canEscalate) return { skill: 'debug', ok: false, code: 'not_yet', message: say(DEBUG_NOT_YET, meta) };
  const snap = snapshot();
  const connected = await ensureAiStatus();
  if (isStale(snap)) return null;
  if (!connected) return { skill: 'debug', ok: false, code: 'not_connected', message: say(needsAi('Going further with the debug'), meta) };
  const signals = getTutorState().signals;
  const blockId = d.session.blockId;
  const signal = blockId != null && Object.hasOwn(signals, blockId) ? signals[blockId] : null;
  const p = signal ? resolveProblem({ blockId }) : null;
  const context = contextFor(signal, p && p.blockId === blockId ? p.result : null);
  context.debugAnswers = d.session.answers.map((a) => ({ step: a.step, answer: str(a.answer) }));
  const r = await aiTurn({
    snap, ...meta, level: Math.min(MAX_HINT_LEVEL, s.level),
    message: 'I worked through the debugging questions. Help me find the root cause.', context,
    target: blockId != null ? { kind: 'block', blockId } : null, title: 'Debugging',
  });
  return r && { skill: 'debug', ...r };
}

/** Stop the scripted debug (typed messages are routed again). */
export function endDebug() {
  if (session().debug) patchSession({ debug: null });
}

// ── saving into the note ──

/** Save a tutor message into the note as a callout. True when it is (or already was) saved. */
export function saveToNote(messageId) {
  const msg = getTutorState().messages.find((m) => m.id === messageId);
  if (!msg || msg.role !== 'tutor' || msg.pending || msg.error || !str(msg.text).trim()) return false;
  if (msg.saved) return true;
  const ctx = currentTutorNote();
  if (typeof ctx?.insertCallout !== 'function') return false;
  const level = Number.isInteger(msg.level) ? msg.level : 0;
  const json = buildCalloutJSON({
    text: msg.text, mode: msg.mode, level, problemId: msg.problemId, source: msg.source === 'ai' ? 'ai' : 'local',
    fullAnswer: level === MAX_LEVEL && msg.fullAnswer === true, model: msg.model, now: new Date(deps.now()),
  });
  let ok = false;
  try { ok = ctx.insertCallout(json) === true; } catch (err) { console.error('tutor: could not save into the note', err); }
  if (!ok) return false;
  // the message may have been replaced while the note took the callout
  const current = getTutorState().messages.find((m) => m.id === messageId);
  if (current) pushMessage({ ...current, saved: true });
  return true;
}

// ── skills, requests and typed messages ──

/** Start a quiz on the open note, or say why there can't be one. */
export function startQuiz() {
  let doc = null;
  try {
    doc = currentTutorNote()?.getDoc?.() ?? null;
  } catch (err) {
    console.error('tutor: could not read the note', err);
  }
  const { result, questions } = quizSkill(doc);
  if (!result.ok) return deliver(result);
  setOverlay(null);
  setQuiz({ questions, index: 0, answers: [], done: false });
  return result;
}

function runAiSkill(skillId, { blockId, message, userId } = {}) {
  if (skillId === 'hint') return hint({ blockId, message, userId });
  if (skillId === 'debug') return Promise.resolve(startDebugSession({ blockId }));
  if (skillId === 'design') return design(message, userId);
  return review({ blockId, message, userId });
}

/**
 * Run one skill. error/test/quiz resolve to their SkillResult; hint, debug,
 * design and review to { skill, ok, code?, message }. Null for an unknown
 * skill, a local skill with no result, or work that went stale.
 */
export async function runSkill(skillId, { blockId, testId } = {}) {
  if (skillId === 'quiz') return startQuiz();
  if (AI_SKILLS.has(skillId)) return runAiSkill(skillId, { blockId });
  if (!Object.hasOwn(NEEDS, skillId)) return null;
  const snap = snapshot();
  const signals = getTutorState().signals;
  // Asked for without a block ("why is my code failing", /error): an error and
  // a failing test both answer "what went wrong", so when only the other one
  // is there, that one runs instead of a dead end.
  const skill = blockId == null && !pickSignal(signals, skillId) && pickSignal(signals, OTHER[skillId]) ? OTHER[skillId] : skillId;
  const signal = pickSignal(signals, skill, blockId);
  // the testId only means something on the block it came from
  const sameBlock = signal && blockId != null && signal.blockId === blockId;
  const result = await Promise.resolve(skill === 'error' ? errorSkill(signal) : testSkill(signal, sameBlock ? testId : undefined));
  if (isStale(snap) || !result) return null;
  return deliver(result);
}

/** Do the work in a request from the bus queue: { id, skill, blockId?, testId? } or { id, prompt } (handled as typed). */
export function runRequest(req) {
  if (!req || typeof req !== 'object') return Promise.resolve(null);
  if (req.skill == null && typeof req.prompt === 'string') return handleUserText(req.prompt);
  return runSkill(req.skill, { blockId: req.blockId, testId: req.testId });
}

// ── the app: intents and the agent ──

const NOT_IN_APP = 'That works from the app, where your notes are.';
const INTENT_HELP = {
  open: 'Nothing by that name. Try /open followed by a note, notebook or subject title.',
  new: 'Try /new note on <topic> in <notebook>, /new notebook <name> or /new subject <name>.',
  due: "Couldn't list what's due just now.",
};
const CHOICE_TEXT = 'Which one did you mean?';

function appSnapshot() {
  const app = getTutorApp();
  if (!app || !getTutorState().app?.ready) return null;
  try {
    const snap = app.getSnapshot();
    return snap && typeof snap === 'object' ? snap : null;
  } catch (err) {
    console.error('tutor: the app snapshot failed', err);
    return null;
  }
}

async function agentDeps(extra = {}) {
  let api = deps.api;
  if (!api) {
    try { api = await loadApi(); } catch (err) { console.error('tutor: could not load the api', err); api = null; }
  }
  return {
    askAgent: deps.askAgent, getTutorApp, controller: { startQuiz }, now: deps.now, api, waitForNote: deps.waitForNote,
    isConnected: ensureAiStatus, ...extra,
  };
}

// A parsed intent: one tool (through the confirm gate) or choices to pick from.
async function runIntent(intent) {
  if (Array.isArray(intent?.choices)) {
    const choices = intent.choices.map((c) => ({ label: str(c.label), tool: c.tool, args: c.args }));
    // the options are listed under the question as buttons, so the text doesn't repeat them
    const msg = say(CHOICE_TEXT, { kind: 'choices', choices, status: 'pending' });
    return { skill: 'intent', ok: true, choices: true, message: msg };
  }
  const result = await runLocal(intent, await agentDeps());
  return { skill: 'intent', tool: intent.tool, ...result };
}

/** Pick choice `index` of a choices message: its tool runs (a confirm tool still asks first). */
export async function runChoice(messageId, index) {
  const msg = getTutorState().messages.find((m) => m.id === messageId);
  const choice = msg?.kind === 'choices' && msg.status === 'pending' && Array.isArray(msg.choices) ? msg.choices[index] : null;
  if (!choice) return null;
  stopAgent();
  pushMessage({ ...msg, status: 'chosen', chosen: index });
  return runIntent({ tool: choice.tool, args: choice.args });
}

function runIntentCommand(parsed, raw) {
  pushMessage({ role: 'user', text: raw });
  const snap = appSnapshot();
  if (!snap) return Promise.resolve({ skill: 'intent', ok: false, code: 'no_app', message: say(NOT_IN_APP) });
  const intent = COMMANDS[parsed.command].intent;
  const sentence = commandText(intent, parsed.rest);
  const found = sentence ? parseIntent(sentence, snap) : null;
  if (!found) return Promise.resolve({ skill: 'intent', ok: false, code: 'no_match', message: say(INTENT_HELP[intent]) });
  return runIntent(found);
}

function runCommand(parsed, raw) {
  const spec = COMMANDS[parsed.command];
  // /tutor, /examiner, /reviewer: switch mode (the composer shows it); any text after is sent in that mode
  if (spec.setMode) {
    switchMode(spec.setMode);
    return parsed.rest ? handleUserText(parsed.rest) : Promise.resolve({ skill: 'mode', ok: true, mode: spec.setMode });
  }
  if (spec.intent) return runIntentCommand(parsed, raw);
  if (parsed.command !== '/debug') endDebug();
  const user = pushMessage({ role: 'user', text: raw });
  if (spec.skill) return runSkill(spec.skill);
  return runAiSkill(spec.kind, { message: parsed.rest, userId: user?.id });
}

// Not sure what was meant, but the AI is there: carry on the conversation in the current mode.
async function converse(text, userId, snap) {
  let s = session();
  if (!s.problemId) setSession({ problemId: chatId(), mode: s.mode, kind: 'followup' });
  s = session();
  const kind = s.mode === 'tutor' && !alreadyHinted(s.problemId) ? 'hint' : 'followup';
  // with no note on screen, the signals left from the last note are not what this is about
  const context = getTutorState().available ? baseContext(s) : contextFor(null, null);
  const r = await aiTurn({
    snap, mode: s.mode, kind, problemId: s.problemId, level: Math.min(MAX_HINT_LEVEL, s.level),
    message: text, context, excludeIds: [userId],
  });
  if (!r) return null;
  if (r.ok && kind === 'hint') recordLevel(s.problemId, s.mode, r.level);
  return { skill: kind, ...r };
}

// Anything typed with a selection attached: the AI answers it with the selection
// as context, in the current mode. The selection moves onto the conversation (session.about)
// so follow-ups keep it, and comes off the composer.
async function explainSelection(text, userId, snap, sel) {
  const s = session();
  setSession({ problemId: chatId(), mode: s.mode, kind: 'explain', blockId: sel.blockId ?? null, about: sel });
  clearTutorSelection();
  const r = await aiTurn({
    snap, mode: s.mode, kind: 'explain', problemId: session().problemId, level: Math.min(MAX_HINT_LEVEL, s.level),
    message: text, context: baseContext(), excludeIds: [userId],
  });
  return r ? { skill: 'explain', ...r } : null;
}

// Skills the agent path still runs locally: a sure error/test route when a
// block has an error or a failing test (either: runSkill runs the one that is
// there), and a quiz on the open note.
function localSkillFor(route, flags) {
  if (!route?.confident) return null;
  if (Object.hasOwn(NEEDS, route.skill) && (flags.hasError || flags.hasFailing)) return route.skill;
  if (route.skill === 'quiz' && getTutorState().available) return 'quiz';
  return null;
}

// ── which typed messages the agent gets ──

// The note tutor is in the middle of something the next message is probably
// about: a block's error or failing test, a design or a review, the scripted
// debug, or a selection. A plain conversation (a `chat:` problem with none of
// those) is not, so an app request after one still reaches the agent.
function workingOnProblem(s = session()) {
  if (!s.problemId) return false;
  return !s.problemId.startsWith('chat:') || s.debug != null || s.about != null || s.blockId != null || s.skill != null;
}

// Words that only the app side answers: its things, and what it does with them.
const APP_NOUN = /\b(?:notes?|notebooks?|subjects?)\b/i;
// ("binary search" and "linear search" are algorithms, not a search)
const APP_VERB = /\b(?:due|open|create|find|(?<!\b(?:binary|linear)\s)search|summari[sz]e|study|studied|plan|organi[sz]e|rename|move|trash|delete|quiz|learn\s+next|copy|duplicate|restore|group|pinned|empty|(?:edit(?:ed)?|change(?:d)?|work(?:ed)?\s+on)\s+(?:today|yesterday))\b/i;
// Talk about code: the note tutor has the code, the agent does not.
const CODE_TALK = /\b(?:code|bugs?|errors?|exceptions?|tests?|lines?|functions?|loops?|variables?|output|program|compil(?:e|er|ing)|crash(?:es|ed)?|fail(?:s|ed|ing)?)\b/i;

/** With a note open: does this read as a request about the app rather than the note's content or code? */
function looksAppRelated(text) {
  if (CODE_TALK.test(text)) return false;
  if (APP_NOUN.test(text)) return true;
  // "how does binary search work" is a question, not a search
  return APP_VERB.test(text) && !isConceptQuestion(text);
}

// On a note the agent takes only app requests (the note tutor, with the code
// and the note, takes the rest). On the home page it takes everything but a
// plain knowledge question, which one tutor reply answers.
function wantsAgent(text) {
  if (getTutorState().available) return looksAppRelated(text);
  return !isConceptQuestion(text) || APP_NOUN.test(text);
}

// ── small talk, answered here ──

const SMALL_TALK = [
  [/^(?:hi|hello|hey|yo|good (?:morning|evening))$/i, 'Hi! Ask me about your notes or your code, or say "what can you do".'],
  [/^(?:thanks?(?: you)?(?: so much)?|thx|ty)$/i, "You're welcome! Ask whenever you need more help."],
  [/^(?:ok(?:ay)?(?: got it)?|cool|nice|great|lol)$/i, "Glad that helps. I'm here if you need anything else."],
  [/^(?:bye|good night)$/i, 'Bye! Good luck with your studying.'],
];
const ABOUT_ME = /^(?:who are you|what can you do|help)$/i;
export const HELP_TEXT = [
  "I'm Spaxe AI, the study assistant in your notes. I can:",
  '- explain an error or a failing test in a code block, one hint at a time (the full solution only if you ask for it after the last hint)',
  '- answer a question about a topic, or about code or text you select in the note (select it, then ask)',
  '- quiz you on the open note ("quiz me")',
  '- open, create, find and organise your notes ("open heaps", "new note on tries in DSA", "what\'s due")',
  '- copy, move and group notes, restore from the trash, find duplicates or empty notes ("copy heaps and tries into DSA", "restore paging")',
  `Commands: ${Object.keys(COMMANDS).join(' ')}. /tutor, /examiner and /reviewer switch how I answer.`,
].join('\n');
// what trails a short message: punctuation, symbols and emoji (with their joiners)
const TRAILING = /(?:[\s\p{P}\p{S}\p{Extended_Pictographic}]|\u200d|\ufe0f)+$/u;

// The canned answer to a greeting, a thanks, or "what can you do"; null for anything else.
// A bare "help" is the help text only when nothing is wrong (else a block's
// error or failing test is what it asks about) and nothing is selected (else
// it is about the selection).
function smallTalkReply(text, { flags, sel }) {
  const t = text.replace(TRAILING, '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  for (const [re, reply] of SMALL_TALK) if (re.test(t)) return { skill: 'smalltalk', text: reply };
  if (!ABOUT_ME.test(t)) return null;
  if (/^help$/i.test(t) && (flags.hasError || flags.hasFailing || sel)) return null;
  return { skill: 'help', text: HELP_TEXT };
}

/**
 * A message typed into the panel. A pending confirm is declined and a running
 * agent stopped first. Then: 1) a slash command runs at once (/open, /new,
 * /due as app intents); 2) with the app there, a plain app command (intents.js)
 * runs through the confirm gate; 3) an answer to the running debug goes to it;
 * 4) small talk and "what can you do" are answered here; 5) with the app there,
 * nothing selected and no problem in hand (workingOnProblem), a sure local
 * error/test/quiz route runs, and the app agent takes what wantsAgent gives it;
 * 6) everything else goes to the note tutor: with a selection, the AI about
 * it; else a skill the local router is sure of, the AI when nothing is sure,
 * or what's possible without it.
 */
export async function handleUserText(text) {
  const t = str(text).trim();
  if (!t) return null;
  stopAgent();
  const parsed = parseCommand(t);
  if (parsed) return runCommand(parsed, t);

  const appSnap = appSnapshot();
  const intent = appSnap ? parseIntent(t, appSnap) : null;
  if (intent) {
    pushMessage({ role: 'user', text: t });
    return runIntent(intent);
  }

  const d = session().debug;
  if (d?.session && !d.done) return debugAnswer(t);

  const sel = getTutorState().selection;
  const list = signalList(getTutorState().signals);
  const flags = { hasError: list.some(hasError), hasFailing: list.some(hasFailing) };
  const talk = smallTalkReply(t, { flags, sel });
  if (talk) {
    pushMessage({ role: 'user', text: t });
    return { skill: talk.skill, ok: true, message: say(talk.text) };
  }

  const user = pushMessage({ role: 'user', text: t, ...(sel && { about: sel.label }) });
  // With a selection attached the question is about the note, so the note tutor takes it, not the agent.
  // A compound app command ("open heaps and quiz me") is the agent's, like any app command, problem in hand or not.
  const compound = !!appSnap && isCompoundCommand(t);
  if (appSnap && !sel && !session().debug && (compound || !workingOnProblem())) {
    let gate;
    try { gate = compound ? null : await routeMessage(t, flags); } catch { gate = null; }
    const local = localSkillFor(gate, flags);
    if (local) return runSkill(local);
    if (compound || wantsAgent(t)) {
      const r = await runAgent(t, await agentDeps({ userMessageId: user?.id }));
      return { skill: 'agent', ...r };
    }
  }

  const snap = snapshot();
  const connected = await ensureAiStatus();
  if (isStale(snap)) return null;
  // With a selection, whatever was typed goes to the AI about it, in the current mode.
  if (connected && sel) return explainSelection(t, user?.id, snap, sel);
  // Local engines only: the mode changes only by command, and what they are unsure of the AI answers as a conversation.
  let route;
  try {
    route = await routeMessage(t, flags);
  } catch (err) {
    console.error('tutor: routing failed', err);
    route = { confident: false, skill: null, suggestions: otherSkills(null) };
  }
  if (isStale(snap)) return null;
  if (route?.confident && route.skill) {
    if (AI_SKILLS.has(route.skill)) return runAiSkill(route.skill, { message: t, userId: user?.id });
    // sure it is about an error or a failing test, but there is neither: the AI (which sees the code) rather than a dead end
    if (Object.hasOwn(NEEDS, route.skill) && !flags.hasError && !flags.hasFailing && connected) return converse(t, user?.id, snap);
    return runSkill(route.skill);
  }
  if (connected) return converse(t, user?.id, snap);
  const suggestions = Array.isArray(route?.suggestions) && route.suggestions.length ? route.suggestions : otherSkills(null);
  pushMessage({ role: 'tutor', text: FALLBACK_TEXT, suggestions });
  return { skill: 'fallback', ok: false, title: FALLBACK_TEXT, hints: [FALLBACK_TEXT], target: null, suggestions };
}

// ── the quiz ──

/** Check an answer to the current question. Returns { correct, close, expected }, or null with no question open. */
export function answerQuiz(given) {
  const quiz = getTutorState().quiz;
  if (!quiz || quiz.done || !Array.isArray(quiz.questions)) return null;
  const q = quiz.questions[quiz.index];
  if (!q) return null;
  const res = checkAnswer(q, given);
  const answer = { questionId: q.id, given: String(given ?? ''), correct: res.correct, close: res.close };
  // answering the same question again replaces the earlier answer, so the score can't be padded
  const answers = [...(quiz.answers ?? []).filter((a) => a.questionId !== q.id), answer];
  setQuiz({ ...quiz, answers });
  const hint = res.correct ? 'Right.' : res.close ? `Close: it's spelled ${res.expected}.` : `The answer is ${res.expected}.`;
  const quote = q.source?.quote;
  if (typeof quote === 'string' && quote) {
    pointAt({ title: `Question ${quiz.index + 1}`, hints: [hint], target: { kind: 'text', quote, nth: 0 } }, `quiz-${q.id}`);
  }
  return res;
}

/** Go to the next question; after the last one the quiz is done and the hint comes off. */
export function nextQuestion() {
  const quiz = getTutorState().quiz;
  if (!quiz || quiz.done) return;
  const index = quiz.index + 1;
  if (index >= quiz.questions.length) {
    setQuiz({ ...quiz, done: true });
    setOverlay(null);
    return;
  }
  setQuiz({ ...quiz, index });
}

export function endQuiz() {
  setQuiz(null);
  setOverlay(null);
}
