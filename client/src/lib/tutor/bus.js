import { useSyncExternalStore } from 'react';

// How the rest of the app reaches the tutor: open or close it, hand it work
// ("explain this block's error"), tell it what a code block last did, and let
// it see the note that's open and where things are on screen.
//
// This file is loaded with the app, so it imports nothing but React; the
// skills and the panel are loaded when the tutor is first opened.
//
// state: {
//   open       the panel is open (remembered between visits)
//   available  a note the tutor can work on is on screen
//   noteId     the note the conversation belongs to
//   messages   the conversation, newest last (the newest 100). A message is
//              { id, at, role, text, result?, suggestions?, mode?, kind?, level?,
//              source?: 'local' | 'ai', model?, guard?, saved?, problemId?,
//              pending? (an AI reply still on its way), error? }
//   overlay    the hint pinned to the note: { id, target, title, hints, level },
//              showing hints[0..level]
//   quiz       the quiz in progress
//   requests   work waiting for the panel: [{ id, skill, blockId?, testId? }]
//   signals    what each code block last did: { [blockId]: signal }
//   session    the problem being worked on (see freshSession); a new note
//              starts a new one, keeping only `ai`
//   seq        goes up whenever work in flight should be dropped: capture it
//              before an await and compare after
//   app        the app around the tutor: { ready (registerTutorApp has run),
//              view: 'home'|'editor'|'graph'|'settings'|'trash'|'vault',
//              noteTitle }
//   agent      the app agent: { running, runId, step, pendingConfirm:
//              { id, tool, args, preview } | null }. Agent work is guarded by
//              runId (not noteId: the agent may open another note mid-run)
// }
// The conversation is kept across notes: a note switch adds a divider message
// ({ kind: 'divider' }). Agent messages: { kind: 'actions', chips: [{ label,
// status: 'done'|'failed'|'declined', action? }] } and { kind: 'confirm',
// confirmId, preview: { title, lines: [[label, value]] }, status:
// 'pending'|'approved'|'declined'|'expired' }.
// Every change makes a new state object; nothing in it is edited in place.

const KEY = 'devspaxe_tutor';
const MAX_MESSAGES = 100;
// the same skills as router.js and modes as modes.js, repeated here to keep this file import-free
const SKILLS = ['error', 'test', 'quiz', 'hint', 'debug', 'design', 'review'];
const MODES = ['tutor', 'examiner', 'reviewer'];
const ROLES = ['user', 'tutor'];
const MAX_LEVEL = 6;

// Only `open` is remembered, and only `open` is read back: whatever else is in
// storage never reaches the state.
function readOpen() { try { return JSON.parse(localStorage.getItem(KEY) || '{}')?.open === true; } catch { return false; } }
function writeOpen(open) { try { localStorage.setItem(KEY, JSON.stringify({ open })); } catch { /* storage blocked, or none (Node) */ } }

// The problem in hand:
//   problemId  ladder.js problemIdFor, or null before there is one
//   mode       'tutor' | 'examiner' | 'reviewer'
//   kind       what was last asked ('hint', 'debug', 'design', ...), or null
//   skill      'error' | 'test' when the problem came from a block, else null
//   level      the hint level last given on it (0-6); maxLevel the highest reached
//   fullAnswer the solution has been shown
//   blockId    the block it is about, or null
//   debug      the scripted debug in progress: { session, question, target, done, canEscalate } | null
//   about      the selection this conversation is about (see setTutorSelection), or null
//   ai         { connected: true | false | null (not asked yet), model?, fallback?, quota?, retryAt? }
const AI_KEYS = ['connected', 'model', 'fallback', 'quota', 'retryAt'];
const freshSession = (ai = { connected: null }) => ({
  problemId: null, mode: 'tutor', kind: null, skill: null, level: 0, maxLevel: 0, fullAnswer: false, blockId: null, debug: null, about: null, ai,
});
const VIEWS = ['home', 'editor', 'graph', 'settings', 'trash', 'vault'];
const MAX_PROMPT = 2000;
export const CONFIRM_TIMEOUT_MS = 5 * 60_000;
const freshApp = () => ({ ready: false, view: 'home', noteTitle: null });
const freshAgent = (runId = 0) => ({ running: false, runId, step: 0, pendingConfirm: null });
const fresh = (open) => ({
  open, available: false, noteId: null, messages: [], overlay: null, quiz: null, requests: [], signals: {}, session: freshSession(), seq: 0,
  app: freshApp(), agent: freshAgent(), selection: null,
});

let state = fresh(readOpen());
const listeners = new Set();
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
function set(patch) {
  const openChanged = 'open' in patch && patch.open !== state.open;
  state = { ...state, ...patch };
  if (openChanged) writeOpen(state.open);
  // a subscriber that throws must not keep the others from hearing, or break the caller
  listeners.forEach((l) => { try { l(); } catch (err) { console.error('tutor: a subscriber failed', err); } });
}

let ids = 0;
const newId = () => `${(++ids).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const getTutorState = () => state;
export function useTutorState() { return useSyncExternalStore(subscribe, getTutorState, getTutorState); }
/** For code outside React: call `listener` after every change. Returns the unsubscribe. */
export const subscribeTutor = subscribe;

// ── open, close, and work for the panel ──

// Keeps only what a request is made of, so a click event handed over by
// `onClick={openTutor}` is not queued as work. A skill wins over a prompt.
function toRequest(r) {
  if (!r || typeof r !== 'object') return null;
  if (SKILLS.includes(r.skill)) {
    const request = { id: newId(), skill: r.skill };
    if (r.blockId != null) request.blockId = r.blockId;
    if (r.testId != null) request.testId = r.testId;
    return request;
  }
  const prompt = typeof r.prompt === 'string' ? r.prompt.trim().slice(0, MAX_PROMPT) : '';
  return prompt ? { id: newId(), prompt } : null;
}

/**
 * Open the tutor; with `{ skill, blockId?, testId? }` or `{ prompt }`, also
 * queue that as work for it (a prompt is handled as if typed).
 */
export function openTutor(request) {
  const queued = toRequest(request);
  if (!queued) { if (!state.open) set({ open: true }); return; }
  set({ open: true, requests: [...state.requests, queued] });
}
/** Close the tutor and take its hint off the note. A running agent stops (a pending confirm is declined). */
export function closeTutor() {
  stopAgent();
  if (!state.open && state.overlay === null) return;
  set({ open: false, overlay: null });
}
export const toggleTutor = () => (state.open ? closeTutor() : openTutor());

/** The queued work, oldest first; the queue is left empty. */
export function takeRequests() {
  const taken = state.requests;
  if (!taken.length) return [];
  set({ requests: [] });
  return taken;
}

// ── the conversation ──

/**
 * Add a message: { role: 'user' | 'tutor', text, result?, suggestions? }.
 * `id` and `at` are filled in when left out. A message whose id is already in
 * the conversation replaces that one, in place. Returns the stored message, or
 * null when it was not one (no role).
 */
export function pushMessage(msg) {
  if (!msg || typeof msg !== 'object' || !ROLES.includes(msg.role)) return null;
  const index = msg.id == null ? -1 : state.messages.findIndex((m) => m.id === msg.id);
  const replaced = index >= 0 ? state.messages[index] : null;
  const message = { ...msg, id: msg.id ?? newId(), text: String(msg.text ?? ''), at: msg.at ?? replaced?.at ?? Date.now() };
  const messages = replaced
    ? state.messages.map((m) => (m === replaced ? message : m))
    : [...state.messages, message].slice(-MAX_MESSAGES);
  set({ messages });
  return message;
}

// ── the hint pinned to the note ──

/** Show `{ target, title, hints, level? }` on the note, or take it off with null. */
export function setOverlay(overlay) {
  if (!overlay || typeof overlay !== 'object') {
    if (state.overlay !== null) set({ overlay: null });
    return;
  }
  const hints = Array.isArray(overlay.hints) ? [...overlay.hints] : [];
  const last = Math.max(0, hints.length - 1);
  const level = Math.min(last, Math.max(0, Math.trunc(Number(overlay.level) || 0)));
  set({ overlay: { ...overlay, id: overlay.id ?? newId(), target: overlay.target ?? null, title: overlay.title ?? '', hints, level } });
}
/** Reveal one more hint. False once the last one is showing (or nothing is). */
export function nextHint() {
  const o = state.overlay;
  if (!o || o.level >= o.hints.length - 1) return false;
  set({ overlay: { ...o, level: o.level + 1 } });
  return true;
}

/** The quiz in progress, or null when there is none. Pass a new object for every step. */
export function setQuiz(quiz) {
  const next = quiz ?? null;
  if (next === null && state.quiz === null) return;
  set({ quiz: next });
}

// ── the problem in hand ──

const clampLevel = (n) => Math.min(MAX_LEVEL, Math.max(0, Math.trunc(Number(n)) || 0));

// Only the session's own keys, each checked; `ai` is never set through here.
function cleanSession(base, patch) {
  const p = patch && typeof patch === 'object' ? patch : {};
  const next = { ...base };
  if ('problemId' in p) next.problemId = typeof p.problemId === 'string' && p.problemId !== '' ? p.problemId : null;
  if ('mode' in p && MODES.includes(p.mode)) next.mode = p.mode;
  if ('kind' in p) next.kind = typeof p.kind === 'string' && p.kind !== '' ? p.kind : null;
  if ('skill' in p) next.skill = typeof p.skill === 'string' && p.skill !== '' ? p.skill : null;
  if ('level' in p) next.level = clampLevel(p.level);
  if ('maxLevel' in p) next.maxLevel = clampLevel(p.maxLevel);
  if ('fullAnswer' in p) next.fullAnswer = p.fullAnswer === true;
  if ('blockId' in p) next.blockId = usable(p.blockId) ? p.blockId : null;
  if ('debug' in p) next.debug = p.debug && typeof p.debug === 'object' ? p.debug : null;
  // the selection a conversation is about, kept so follow-ups still see it
  if ('about' in p) next.about = p.about && typeof p.about === 'object' && typeof p.about.text === 'string' ? p.about : null;
  return next;
}

/** Start a new problem: everything but `ai` goes back to its default, then `patch` applies. */
export function setSession(patch) {
  set({ session: cleanSession(freshSession(state.session.ai), patch) });
}
/** Change some of the problem in hand; unknown keys and bad values are ignored. */
export function patchSession(patch) {
  set({ session: cleanSession(state.session, patch) });
}
/** Switch mode; anything that is not one of the three modes is ignored. Returns whether it took. */
export function setMode(mode) {
  if (!MODES.includes(mode)) return false;
  if (state.session.mode !== mode) patchSession({ mode });
  return true;
}
/** Merge what is known about the AI: { connected, model, fallback, quota, retryAt }. */
export function setAiStatus(patch) {
  if (!patch || typeof patch !== 'object') return;
  const ai = { ...state.session.ai };
  for (const key of AI_KEYS) if (key in patch) ai[key] = patch[key];
  if ('connected' in patch) ai.connected = patch.connected === true ? true : patch.connected === false ? false : null;
  set({ session: { ...state.session, ai } });
}

/** Mark work in flight as out of date. Returns the new seq. */
export function bumpSeq() {
  set({ seq: state.seq + 1 });
  return state.seq;
}

// ── what the code blocks last did ──

const usable = (key) => key != null && key !== '';

/** Merge `patch` into what's known about a block. `at` becomes now unless the patch gives it. */
export function reportSignal(blockId, patch) {
  if (!usable(blockId)) return;
  const prev = Object.hasOwn(state.signals, blockId) ? state.signals[blockId] : null;
  const next = patch && typeof patch === 'object' ? patch : null;
  set({ signals: { ...state.signals, [blockId]: { ...prev, ...next, blockId, at: next?.at ?? Date.now() } } });
}
export function clearSignal(blockId) {
  if (!usable(blockId) || !Object.hasOwn(state.signals, blockId)) return;
  const signals = { ...state.signals };
  delete signals[blockId];
  set({ signals });
}

// ── where things are on screen ──
// A block registers an anchor under its id, the note's text under 'note':
// { resolve(target) → { rect, visible } | null, reveal(target) }.
// Anchors are looked up when needed; registering one is not a state change.
const anchors = new Map(); // key → { anchor }, one per registration

export function registerAnchor(key, anchor) {
  if (!usable(key) || typeof anchor?.resolve !== 'function' || typeof anchor?.reveal !== 'function') return () => {};
  const entry = { anchor };
  anchors.set(key, entry);
  // a late unregister must not remove the anchor that has since replaced this one
  return () => { if (anchors.get(key) === entry) anchors.delete(key); };
}
export const getAnchor = (key) => anchors.get(key)?.anchor ?? null;

// ── the note that's open ──
let registration = null; // { ctx: { noteId, title?, getDoc(), scrollEl(), insertCallout(json), getLedger(), setLedger(ledger) } }
const noteWaiters = new Set(); // { noteId, resolve, timer }

function titleFor(ctx) {
  if (typeof ctx.title === 'string' && ctx.title.trim()) return ctx.title.trim();
  try {
    const notes = appEntry?.getSnapshot()?.notes;
    const found = Array.isArray(notes) ? notes.find((n) => n && String(n.id) === String(ctx.noteId)) : null;
    if (typeof found?.title === 'string' && found.title.trim()) return found.title.trim();
  } catch { /* a snapshot that fails just leaves the title unknown */ }
  return null;
}

// The thread is kept across notes; a divider marks where the new one starts
// (replacing a divider that nothing was said after).
function withDivider(messages, title) {
  if (!messages.length) return messages;
  const divider = { id: newId(), at: Date.now(), role: 'tutor', kind: 'divider', text: title ? `Now in "${title}"` : 'Now in this note' };
  const kept = messages.at(-1)?.kind === 'divider' ? messages.slice(0, -1) : messages;
  return [...kept, divider].slice(-MAX_MESSAGES);
}

/**
 * The note on screen. A different note than last time starts the note's work
 * over: hint, quiz, block signals and session go (what is known about the AI
 * stays), and seq goes up so answers still on their way for the old note are
 * dropped. The conversation stays, with a divider. Queued requests, `open`
 * and the agent stay. Returns the unregister.
 */
export function registerTutorNote(ctx) {
  if (!ctx || !usable(ctx.noteId)) return () => {};
  const entry = { ctx };
  registration = entry;
  if (ctx.noteId !== state.noteId) {
    set({
      available: true, noteId: ctx.noteId, messages: withDivider(state.messages, titleFor(ctx)),
      overlay: null, quiz: null, signals: {}, session: freshSession(state.session.ai), seq: state.seq + 1, selection: null,
    });
  } else if (!state.available) set({ available: true });
  for (const w of [...noteWaiters]) if (w.noteId === ctx.noteId) settleWaiter(w, true);
  return () => {
    if (registration !== entry) return; // another note has registered since
    registration = null;
    set({ available: false, selection: null });
  };
}
export const currentTutorNote = () => registration?.ctx ?? null;

// ── what the student has selected in the note ──
// selection: { kind: 'code' | 'text', text, label, blockId?, language?, startLine?, endLine?, at } | null
// Set by the code blocks (Monaco) and the note body (Tiptap) as the selection
// changes; it stays while focus moves to the panel, so a message typed there
// is about it. Cleared when the selection collapses in its editor, when the
// student removes it from the composer, or when the note changes.
export const SELECTION_MAX = 6000;
const SELECTION_KINDS = ['code', 'text'];

/** Attach the current editor selection (null or empty text clears it). */
export function setTutorSelection(sel) {
  if (!sel || typeof sel !== 'object' || !SELECTION_KINDS.includes(sel.kind) || typeof sel.text !== 'string' || !sel.text.trim()) {
    if (state.selection) set({ selection: null });
    return;
  }
  const text = sel.text.length > SELECTION_MAX ? sel.text.slice(0, SELECTION_MAX) : sel.text;
  const prev = state.selection;
  const next = {
    kind: sel.kind,
    text,
    truncated: sel.text.length > SELECTION_MAX,
    label: typeof sel.label === 'string' && sel.label.trim() ? sel.label.trim().slice(0, 80) : (sel.kind === 'code' ? 'Selected code' : 'Selected text'),
    blockId: sel.blockId ?? null,
    language: typeof sel.language === 'string' ? sel.language : null,
    startLine: Number.isInteger(sel.startLine) ? sel.startLine : null,
    endLine: Number.isInteger(sel.endLine) ? sel.endLine : null,
  };
  if (prev && prev.text === next.text && prev.label === next.label && prev.blockId === next.blockId) return;
  set({ selection: { ...next, at: Date.now() } });
}

/** Drop the selection; with `blockId`, only if it came from that block (pass 'text' for the note body). */
export function clearTutorSelection(blockId) {
  const sel = state.selection;
  if (!sel) return;
  if (blockId !== undefined && (blockId === 'text' ? sel.kind !== 'text' : sel.blockId !== blockId)) return;
  set({ selection: null });
}

function settleWaiter(w, value) {
  if (!noteWaiters.delete(w)) return;
  clearTimeout(w.timer);
  w.resolve(value);
}

/** Resolves true once the note `noteId` is registered (at once if it already is), false after `ms`. */
export function waitForNote(noteId, ms = 4000) {
  if (!usable(noteId)) return Promise.resolve(false);
  if (registration?.ctx.noteId === noteId) return Promise.resolve(true);
  return new Promise((resolve) => {
    const w = { noteId, resolve, timer: null };
    w.timer = setTimeout(() => settleWaiter(w, false), Math.max(0, Number(ms) || 0));
    w.timer?.unref?.();
    noteWaiters.add(w);
  });
}

// ── the app around the tutor ──
// Dashboard registers { getSnapshot() → { view, activeNoteId, subjects, notebooks,
// notes, features }, actions: { openNote(noteId, notebookId), openSubject(id),
// openNotebook(id), navigate(view), goHome(), reloadTree(), refreshNotes(),
// patchNote(id, patch), togglePin(id, pinned), trash(id), addToReview(id),
// markReviewed(note, { hard }?), removeFromReview(id) } }.
let appEntry = null;

/** Register the app for the agent. Returns the unregister (which also stops the agent). */
export function registerTutorApp(app) {
  if (!app || typeof app.getSnapshot !== 'function' || !app.actions || typeof app.actions !== 'object') return () => {};
  const entry = { getSnapshot: app.getSnapshot, actions: app.actions };
  appEntry = entry;
  if (!state.app.ready) set({ app: { ...state.app, ready: true } });
  return () => {
    if (appEntry !== entry) return;
    appEntry = null;
    stopAgent();
    set({ app: { ...state.app, ready: false } });
  };
}
/** The registered app ({ getSnapshot, actions }), or null. */
export const getTutorApp = () => appEntry;

/** Dashboard keeps the tutor told which view is showing (and the open note's title). */
export function setAppView({ view, noteTitle } = {}) {
  const next = {
    ...state.app,
    ...(VIEWS.includes(view) && { view }),
    ...(noteTitle !== undefined && { noteTitle: typeof noteTitle === 'string' && noteTitle.trim() ? noteTitle : null }),
  };
  if (next.view === state.app.view && next.noteTitle === state.app.noteTitle) return;
  set({ app: next });
}

/** Should the panel show? Open, and either the app or a note is there. */
export const selectPanelVisible = (s) => !!s?.open && (!!s.app?.ready || !!s.available);

// ── the agent run and its confirm gate ──
let confirmWaiter = null; // { id, runId, resolve, timer }

function settleConfirm(reason) {
  const w = confirmWaiter;
  if (!w) return false;
  confirmWaiter = null;
  clearTimeout(w.timer);
  if (state.agent.pendingConfirm?.id === w.id) set({ agent: { ...state.agent, pendingConfirm: null } });
  w.resolve({ approved: reason === 'approved', reason });
  return true;
}

/** Start an agent run (any earlier one is superseded). Returns its runId. */
export function beginAgentRun() {
  settleConfirm('superseded');
  const runId = state.agent.runId + 1;
  set({ agent: { running: true, runId, step: 0, pendingConfirm: null } });
  return runId;
}
/** Is `runId` the run going on now? */
export const isAgentRun = (runId) => state.agent.running && state.agent.runId === runId;
export function setAgentStep(runId, step) {
  if (!isAgentRun(runId) || state.agent.step === step) return;
  set({ agent: { ...state.agent, step } });
}
export function endAgentRun(runId) {
  if (!isAgentRun(runId)) return;
  settleConfirm('stopped');
  set({ agent: { ...state.agent, running: false, step: 0, pendingConfirm: null } });
}

/**
 * Ask the user to OK a tool call. → { id, decision: Promise<{ approved, reason }> },
 * reason 'approved' | 'declined' | 'stopped' | 'superseded' | 'timeout'.
 * Only one confirm is pending at a time; a new one declines the old.
 */
export function requestConfirm(runId, { tool, args, preview } = {}, { timeoutMs = CONFIRM_TIMEOUT_MS } = {}) {
  if (!isAgentRun(runId)) return { id: null, decision: Promise.resolve({ approved: false, reason: 'stopped' }) };
  settleConfirm('superseded');
  const id = newId();
  const decision = new Promise((resolve) => {
    const timer = setTimeout(() => { if (confirmWaiter?.id === id) settleConfirm('timeout'); }, timeoutMs);
    timer?.unref?.();
    confirmWaiter = { id, runId, resolve, timer };
  });
  set({ agent: { ...state.agent, pendingConfirm: { id, tool, args, preview } } });
  return { id, decision };
}

/** The user's answer to the pending confirm `id`. False when it is not the one pending. */
export function confirmAgent(id, approved) {
  if (!confirmWaiter || id == null || confirmWaiter.id !== id) return false;
  return settleConfirm(approved === true ? 'approved' : 'declined');
}

/** Stop the agent: a pending confirm is declined and the run's answers are dropped. */
export function stopAgent() {
  settleConfirm('stopped');
  if (!state.agent.running) return;
  set({ agent: freshAgent(state.agent.runId + 1) });
}

/** Tests only: back to a closed, empty tutor with nothing registered. Storage is left alone. */
export function __resetTutorForTests() {
  // anything still waiting is answered, so no test is left hanging on it
  settleConfirm('stopped');
  for (const w of [...noteWaiters]) settleWaiter(w, false);
  state = fresh(false);
  listeners.clear();
  anchors.clear();
  registration = null;
  appEntry = null;
}
