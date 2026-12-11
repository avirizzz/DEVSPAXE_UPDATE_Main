// The app agent: the student asks for something in the app ("make me a note
// on heaps", "what should I review"), the model picks a tool, the tool runs
// here, its result goes back, at most 4 tool runs a turn, then a reply.
//
// Every tool goes through executeTool: validated against the app's snapshot
// (ids the model made up are turned away), and tools that change or remove
// something wait for the student's OK (bus.requestConfirm). An OK re-checks
// against a fresh snapshot first; if the target has gone the card expires and
// nothing runs.
//
// A run is guarded by its own runId (bus.beginAgentRun), never by the note:
// open_note switches notes mid-run. Stop, closing the panel, a new message or
// another run end it; its answers are dropped and a fetch in flight aborted.

import {
  getTutorState, pushMessage, beginAgentRun, isAgentRun, setAgentStep, endAgentRun, requestConfirm,
  subscribeTutor, setAiStatus, CONFIRM_TIMEOUT_MS,
} from './bus';
import { getTool, validateTool, previewTool, runTool, lists, needsConfirm } from './tools';

export const MAX_TOOL_RUNS = 4;
const MAX_MESSAGES = 12;
const MAX_CONTENT = 2000;
const MAX_ARGS_JSON = 1000;
const HISTORY_TURNS = 4;
const CTX_TITLE = 200;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DEFAULT_RETRY_SEC = 30;

export const AGENT_PENDING_TEXT = 'Thinking…';
export const STOPPED_TEXT = 'Stopped.';
export const LOOP_CAP_TEXT = "That needed more steps than I take in one go. Here's what got done; ask again to carry on.";
export const NO_APP_TEXT = 'Open the app (not a shared page) to have me find, create or organise notes.';
export const LOCAL_HELP_TEXT = [
  "The AI isn't connected, but these work without it:",
  '• open <title> (a note, notebook, subject, or home, graph, settings, trash)',
  '• new note on <topic> in <notebook>',
  '• new notebook <name>, new subject <name>',
  "• what's due",
  '• quiz me on <title>',
  '• pin <title>, unpin <title>',
  '• trash <title>',
  '• rename <title> to <new title>',
  '• move <note> to <notebook>; move <note>, <note> to <notebook>',
  '• move notebook <name> to <subject>',
  '• copy <note>, <note> into <notebook>; duplicate <note>',
  '• copy <note>, <note> into new notebook <name> (in subject <name>)',
  '• show pinned; what did I edit today (or yesterday)',
  '• find duplicates; find empty',
  '• restore <title>; show trash list',
].join('\n');
const FAILURE_TEXT = {
  unauthenticated: 'Sign in again to use the AI.',
  too_large: "That's too much to send to the AI. Try a shorter message.",
};
const GENERIC_FAILURE = "The AI couldn't answer just now. Try again in a moment.";
const busyText = (sec) => `The AI is busy (free-tier limit). Try again in ${sec}s.`;
const OFFLINE_CODES = new Set(['not_connected', 'offline']);

// Tools whose result is something to read, so the local path says it too.
const SPEAKS = new Set([
  'search_notes', 'related_notes', 'list_due', 'suggest_next', 'summarise_recent',
  'list_pinned', 'recent_notes', 'list_trash', 'find_duplicates', 'find_empty',
]);

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v == null ? '' : String(v));
const ctxTitle = (t) => str(t || 'Untitled').slice(0, CTX_TITLE);
const okId = (id) => id != null && ID.test(String(id));
const timeOf = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? t : null; };
// A result's chips (a tool may give several), or null.
const chipsOf = (r) => (Array.isArray(r?.chips) && r.chips.length ? r.chips : r?.chip ? [r.chip] : null);
const chipMessage = (chips) => ({ role: 'tutor', kind: 'actions', chips, text: chips.map((c) => c.label).join('. '), source: 'local' });
// What a result made (one or a list), for later tools in the run to resolve. Kept
// out of `data` by the bulk tools so a long list never crowds what the model is sent.
const createdOf = (r) => {
  const c = r?.created ?? r?.data?.created;
  return (Array.isArray(c) ? c : c ? [c] : []).filter(isObj);
};

// ── the snapshot the tools see ──

function readSnapshot(app) {
  try {
    const s = app?.getSnapshot?.();
    return isObj(s) ? s : null;
  } catch (err) {
    console.error('tutor: the app snapshot failed', err);
    return null;
  }
}

// What this run created may not be in the app's lists yet (they reload
// asynchronously), so it is added to what the tools can resolve.
function withCreated(snapshot, created) {
  if (!snapshot || !created?.length) return snapshot;
  const l = lists(snapshot);
  const add = (list, items) => [...list, ...items.filter((c) => !list.some((x) => String(x.id) === String(c.id)))];
  const of = (kind) => created.filter((c) => c.kind === kind);
  return {
    ...snapshot,
    subjects: add(l.subjects, of('subject').map((c) => ({ id: c.id, title: c.title }))),
    notebooks: add(l.notebooks, of('notebook').map((c) => ({ id: c.id, title: c.title, subjectId: c.subjectId ?? null }))),
    notes: add(l.notes, of('note').map((c) => ({ id: c.id, title: c.title, notebookId: c.notebookId, pinned: false, review_at: null, review_step: 0 }))),
  };
}

const freshSnapshot = (getTutorApp, cache) => {
  const app = typeof getTutorApp === 'function' ? getTutorApp() : null;
  return { app, snapshot: app ? withCreated(readSnapshot(app), cache?.created) : null };
};

/** What the model is told about the app, within the server's caps. */
export function buildAppContext(snapshot, viewHint) {
  const l = lists(snapshot);
  const view = str(snapshot?.view ?? viewHint ?? '').slice(0, 30);
  const active = l.notes.find((n) => String(n.id) === String(l.activeNoteId));
  const recent = l.notes.filter((n) => okId(n.id)).map((n) => ({ n, at: timeOf(n.updated_at) ?? 0 })).sort((a, b) => b.at - a.at).slice(0, 7)
    .map(({ n }) => ({ id: String(n.id), title: ctxTitle(n.title) }));
  const due = l.notes.filter((n) => okId(n.id) && timeOf(n.review_at) != null).sort((a, b) => timeOf(a.review_at) - timeOf(b.review_at)).slice(0, 10)
    .map((n) => ({ id: String(n.id), title: ctxTitle(n.title), dueAt: str(n.review_at).slice(0, 40) }));
  return {
    ...(view && { view }),
    note: active && okId(active.id) ? { id: String(active.id), title: ctxTitle(active.title) } : null,
    subjects: l.subjects.filter((s) => okId(s.id)).slice(0, 30).map((s) => ({ id: String(s.id), title: ctxTitle(s.title) })),
    notebooks: l.notebooks.filter((nb) => okId(nb.id)).slice(0, 60).map((nb) => ({
      id: String(nb.id), title: ctxTitle(nb.title), ...(okId(nb.subjectId) && { subjectId: String(nb.subjectId) }),
    })),
    recent,
    due,
  };
}

// ── one tool, through the confirm gate ──

const declinedResult = (reason) => ({ ok: false, declined: true, reason, summary: 'The user declined this action, so nothing was done.' });

/**
 * Validate and run one tool call. Tools that need a confirm for these args
 * (needsConfirm) show a confirm card (taking the place of message `replaceId`
 * when given) and run only on an OK, after re-validating against a fresh
 * snapshot (which must still need, and get, that same OK). `local` marks a
 * call the student asked for directly (an intent), never one from the model.
 * Never throws.
 * → { ok, summary, chip?, data?, error?, declined?, expired?, confirmed?, carded? (a confirm card was shown) }
 */
export async function executeTool(name, args, opts = {}) {
  const { runId, getTutorApp, controller, cache = { created: [] }, now, waitForNote, api, replaceId, timeoutMs = CONFIRM_TIMEOUT_MS, local = false } = opts;
  const vopts = { local: local === true };
  const tool = getTool(name);
  if (!tool) return { ok: false, error: 'unknown_tool', summary: `There is no tool called ${str(name).slice(0, 40)}.` };
  let { app, snapshot } = freshSnapshot(getTutorApp, cache);
  if (!app || !snapshot) return { ok: false, error: 'app_unavailable', summary: 'The app is not available right now.' };
  let v = validateTool(tool, args, snapshot, vopts);
  if (!v.ok) return { ok: false, error: v.error, summary: `Not done: ${v.error}.` };

  let confirmed = false;
  if (needsConfirm(tool, v.args)) {
    const preview = previewTool(tool, v.args, snapshot);
    const { id, decision } = requestConfirm(runId, { tool: name, args: v.args, preview }, { timeoutMs });
    if (!id) return declinedResult('stopped');
    const card = pushMessage({ ...(replaceId != null && { id: replaceId }), role: 'tutor', kind: 'confirm', confirmId: id, tool: name, preview, status: 'pending', text: preview.title, source: 'local' });
    const settle = (status, extra = {}) => {
      const current = getTutorState().messages.find((m) => m.id === card?.id) ?? card;
      if (current) pushMessage({ ...current, pending: false, status, ...extra });
    };
    const d = await decision;
    if (!d.approved) { settle('declined', { reason: d.reason }); return { ...declinedResult(d.reason), carded: true }; }
    if (!isAgentRun(runId)) { settle('declined', { reason: 'stopped' }); return { ...declinedResult('stopped'), carded: true }; }
    ({ app, snapshot } = freshSnapshot(getTutorApp, cache));
    v = app && snapshot ? validateTool(tool, args, snapshot, vopts) : { ok: false, error: 'the app is not available' };
    // what was OK'd is what runs: args that no longer need this confirm (or no longer validate) expire
    if (v.ok && !needsConfirm(tool, v.args)) v = { ok: false, error: 'the request changed' };
    if (!v.ok) {
      settle('expired');
      return { ok: false, expired: true, carded: true, error: 'target_missing', summary: `Not done: what it was about changed or is gone (${v.error}).` };
    }
    settle('approved');
    confirmed = true;
  }

  const ctx = { api, actions: app.actions ?? {}, snapshot, controller, cache, now, waitForNote };
  const result = await runTool(tool, v.args, ctx); // a missing api comes back as a failed result
  if (cache?.created) cache.created.push(...createdOf(result));
  return { ...result, ...(confirmed && { confirmed: true, carded: true }) };
}

// What goes back to the model about a result: ≤2000 characters of JSON.
export function resultContent(r) {
  const base = { ok: r?.ok === true, summary: str(r?.summary) };
  if (r?.error) base.error = str(r.error).slice(0, 200);
  if (r?.declined) base.declined = true;
  const full = r?.data === undefined ? base : { ...base, data: r.data };
  let text;
  try { text = JSON.stringify(full); } catch { text = ''; }
  if (text && text.length <= MAX_CONTENT) return text;
  try { text = JSON.stringify(base); } catch { text = '{"ok":false}'; }
  return text.slice(0, MAX_CONTENT);
}

// ── the conversation the model sees ──

const QUIET_KINDS = new Set(['divider', 'actions', 'confirm', 'choices']);
function historyMessages(excludeId) {
  return getTutorState().messages
    .filter((m) => m.id !== excludeId && !m.pending && !m.error && !QUIET_KINDS.has(m.kind) && (m.role === 'user' || m.role === 'tutor') && str(m.text).trim())
    .slice(-HISTORY_TURNS)
    .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: str(m.text).slice(0, MAX_CONTENT) }));
}

// Trim to the last 12 without splitting a call from its result; the first
// message must not be a tool result.
function trimMessages(messages) {
  let out = messages.slice(-MAX_MESSAGES);
  while (out.length && (out[0].role === 'tool' || (out[0].role === 'assistant' && out[0].tool_calls && out[1]?.role !== 'tool'))) out = out.slice(1);
  return out;
}

function tutorContext() {
  const s = getTutorState().session;
  const out = {};
  if (['tutor', 'examiner', 'reviewer'].includes(s?.mode)) out.mode = s.mode;
  if (Number.isInteger(s?.level) && s.level >= 0 && s.level <= 6) out.level = s.level;
  // a problem in hand (any, a conversation too): the server then also asks its guard model
  if (s?.problemId) out.problem = true;
  return out;
}

function retrySec(res) {
  const n = Math.ceil(Number(res?.retryAfterSec));
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_RETRY_SEC;
}

// ── a turn ──

/**
 * Answer one message with the agent. deps: { askAgent, getTutorApp,
 * controller: { startQuiz }, now?, isConnected?() → Promise<boolean>, api,
 * userMessageId?, waitForNote?, confirmTimeoutMs? }.
 * → { ok, text?, toolRuns, stopped?, offline?, code? }. Never throws.
 */
export async function run(text, deps = {}) {
  const { askAgent, getTutorApp, controller, now = () => Date.now(), isConnected, api, userMessageId, waitForNote, confirmTimeoutMs } = deps;
  const runId = beginAgentRun();
  const abort = typeof AbortController === 'function' ? new AbortController() : null;
  const unsubscribe = subscribeTutor(() => { if (!isAgentRun(runId)) abort?.abort(); });
  const cache = { created: [] };
  let slot = null; // the message showing "Thinking…", to be replaced by what comes next
  let toolRuns = 0;
  const place = (msg) => {
    const exists = slot != null && getTutorState().messages.some((m) => m.id === slot);
    const stored = pushMessage({ ...msg, ...(exists && { id: slot }), role: 'tutor' });
    slot = null;
    return stored;
  };
  const say = (t, extra = {}) => place({ text: t, source: 'local', kind: 'agent', ...extra });
  const stopped = () => {
    if (slot != null && getTutorState().messages.some((m) => m.id === slot)) say(STOPPED_TEXT, { error: 'stopped' });
    return { ok: false, stopped: true, toolRuns };
  };
  const toolOpts = { runId, getTutorApp, controller, cache, now, waitForNote, api, ...(confirmTimeoutMs != null && { timeoutMs: confirmTimeoutMs }) };

  try {
    const t = str(text).trim();
    if (!t) return { ok: false, toolRuns };
    if (!(typeof getTutorApp === 'function' && getTutorApp())) { say(NO_APP_TEXT); return { ok: false, code: 'no_app', toolRuns }; }

    const retryAt = Number(getTutorState().session.ai?.retryAt);
    if (Number.isFinite(retryAt) && retryAt > now()) {
      say(busyText(Math.ceil((retryAt - now()) / 1000)), { error: 'rate_limited' });
      return { ok: false, code: 'rate_limited', toolRuns };
    }
    let connected = true;
    if (typeof isConnected === 'function') {
      try { connected = (await isConnected()) === true; } catch { connected = false; }
      if (!isAgentRun(runId)) return stopped();
    }
    if (!connected || typeof askAgent !== 'function') return await offline();

    const messages = [...historyMessages(userMessageId), { role: 'user', content: t.slice(0, MAX_CONTENT) }];
    for (let step = 0; step <= MAX_TOOL_RUNS; step += 1) {
      setAgentStep(runId, step);
      const { snapshot } = freshSnapshot(getTutorApp, cache);
      if (slot == null) slot = pushMessage({ role: 'tutor', text: AGENT_PENDING_TEXT, pending: true, source: 'ai', kind: 'agent' })?.id ?? null;
      let res;
      try {
        res = await askAgent(
          { task: 'agent', step, messages: trimMessages(messages), appContext: buildAppContext(snapshot, getTutorState().app?.view), tutorContext: tutorContext() },
          { signal: abort?.signal },
        );
      } catch (err) {
        res = { ok: false, code: 'offline', error: str(err?.message ?? err) };
      }
      if (!isAgentRun(runId)) return stopped();

      if (!res?.ok) {
        const code = res?.code ?? 'upstream';
        if (code === 'rate_limited') {
          setAiStatus({ retryAt: now() + retrySec(res) * 1000 });
          say(busyText(retrySec(res)), { error: code });
          return { ok: false, code, toolRuns };
        }
        if (code === 'not_connected') setAiStatus({ connected: false });
        if (OFFLINE_CODES.has(code) && step === 0) return await offline();
        say(FAILURE_TEXT[code] ?? GENERIC_FAILURE, { error: code });
        return { ok: false, code, toolRuns };
      }
      setAiStatus({ connected: true, model: res.model, fallback: res.fallback === true, quota: res.quota, retryAt: null });

      if (res.type === 'message') {
        place({ text: res.text, source: 'ai', kind: 'agent', ...(res.model && { model: res.model }), ...(res.fallback === true && { fallback: true }) });
        return { ok: true, text: res.text, toolRuns };
      }
      if (toolRuns >= MAX_TOOL_RUNS) {
        say(LOOP_CAP_TEXT, { error: 'loop_cap' });
        return { ok: false, code: 'loop_cap', toolRuns };
      }

      const call = res.call;
      const tool = getTool(call.name);
      const result = await executeTool(call.name, call.args, { ...toolOpts, replaceId: tool && tool.confirm !== false ? slot : undefined });
      if (result.carded) slot = null; // the confirm card took its place
      toolRuns += 1;
      if (!isAgentRun(runId)) return stopped();
      const chips = chipsOf(result);
      if (chips) place(chipMessage(chips));

      messages.push(
        { role: 'assistant', content: '', tool_calls: [{ id: call.id, name: call.name, args: call.args }] },
        { role: 'tool', tool_call_id: call.id, name: call.name, content: resultContent(result) },
      );
      // the server takes a call back only as it sent it, and only up to 1000 characters of args
      let argsLength = Infinity;
      try { argsLength = JSON.stringify(call.args).length; } catch { /* unsendable */ }
      if (argsLength > MAX_ARGS_JSON) {
        say(str(result.summary) || 'Done.');
        return { ok: result.ok === true, toolRuns };
      }
    }
    say(LOOP_CAP_TEXT, { error: 'loop_cap' });
    return { ok: false, code: 'loop_cap', toolRuns };
  } catch (err) {
    console.error('tutor: the agent failed', err);
    if (isAgentRun(runId)) say(GENERIC_FAILURE, { error: 'internal' });
    return { ok: false, code: 'internal', toolRuns };
  } finally {
    unsubscribe();
    endAgentRun(runId);
  }

  // Without the AI: the list of what works.
  async function offline() {
    say(LOCAL_HELP_TEXT, { offline: true });
    return { ok: false, offline: true, toolRuns };
  }
}

/**
 * Run one tool the student asked for directly (a local intent or a choice),
 * through the same confirm gate. Shows the result chip, and for tools that
 * find or list something, the result as text. deps as for run().
 */
export async function runLocal({ tool: name, args } = {}, deps = {}) {
  const { getTutorApp, controller, now = () => Date.now(), api, waitForNote, confirmTimeoutMs } = deps;
  const runId = beginAgentRun();
  try {
    const result = await executeTool(name, args, {
      runId, getTutorApp, controller, cache: { created: [] }, now, waitForNote, api, local: true, ...(confirmTimeoutMs != null && { timeoutMs: confirmTimeoutMs }),
    });
    if (!isAgentRun(runId)) return { ...result, stopped: true };
    if (result.declined || result.expired) return result;
    if (result.ok && SPEAKS.has(name)) pushMessage({ role: 'tutor', text: str(result.summary), source: 'local', kind: 'agent' });
    const chips = chipsOf(result);
    if (chips) pushMessage(chipMessage(chips));
    else if (!result.ok) pushMessage({ role: 'tutor', text: str(result.summary), source: 'local', kind: 'agent', error: result.error ?? 'failed' });
    return result;
  } finally {
    endAgentRun(runId);
  }
}
