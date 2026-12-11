// The tutor's line to the server's AI endpoints (/api/tutor, /api/tutor/status).
// Every call needs the signed-in user's bearer token. Nothing here throws:
// failures come back as { ok: false, code }, so the controller has one shape
// to handle.
//
// Node-importable on purpose: ../supabase reads Vite's import.meta.env when it
// loads, so it is only imported (lazily) by the default token provider, and
// tests pass `getToken` instead.

const DEFAULT_API_URL = 'http://localhost:5001/api';
function apiUrl() {
  let env;
  try { env = import.meta.env; } catch { env = undefined; }
  return env?.VITE_API_URL || DEFAULT_API_URL;
}
export const API_URL = apiUrl();

export const STATUS_TTL_MS = 60_000;
export const REPLY_TIMEOUT_MS = 45_000;
export const ROUTE_TIMEOUT_MS = 8_000;
const DEFAULT_RETRY_SEC = 30;

// The server's limits (server/ validates the same; clipping here keeps a long
// note or block from turning into a 400/413).
const LIMITS = Object.freeze({
  problemId: 80, message: 2000, historyItems: 4, historyText: 1200, routeMessage: 500,
  code: 12000, error: 2000, failingTest: 2000, output: 2000, noteExcerpt: 2500, selection: 6000, selectionLabel: 80,
  localHints: 3, localHint: 600, debugAnswers: 6, debugAnswer: 600, language: 40,
});
const KINDS = ['hint', 'followup', 'debug', 'design', 'review', 'solution', 'explain'];
const MODES = ['tutor', 'examiner', 'reviewer'];

// ── the session token ──

async function supabaseToken() {
  const { supabase } = await import('../supabase');
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token ?? null;
}
let tokenProvider = supabaseToken;
/** Replace where the bearer token comes from (a function returning it, or a promise of it). Anything else restores the default. */
export function setTokenProvider(fn) { tokenProvider = typeof fn === 'function' ? fn : supabaseToken; }

async function tokenFrom(getToken) {
  try {
    const t = await (typeof getToken === 'function' ? getToken : tokenProvider)();
    return typeof t === 'string' && t ? t : null;
  } catch {
    return null;
  }
}

// ── request plumbing ──

const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// A signal that aborts on the caller's signal or after `ms`, and the reason it did.
function deadline(outer, ms) {
  const ctl = new AbortController();
  const why = { reason: null };
  const timer = setTimeout(() => { why.reason = 'timeout'; ctl.abort(); }, ms);
  const onAbort = () => { why.reason = why.reason ?? 'aborted'; ctl.abort(); };
  if (outer?.aborted) onAbort();
  else outer?.addEventListener?.('abort', onAbort, { once: true });
  const done = () => { clearTimeout(timer); outer?.removeEventListener?.('abort', onAbort); };
  return { signal: ctl.signal, why, done };
}

const CODE_FOR_STATUS = { 400: 'bad_request', 401: 'unauthenticated', 403: 'unauthenticated', 413: 'too_large', 429: 'rate_limited', 503: 'not_connected' };

function retryAfter(body, res) {
  const fromBody = Number(body?.retryAfterSec);
  if (Number.isFinite(fromBody) && fromBody > 0) return Math.ceil(fromBody);
  const fromHeader = Number(res?.headers?.get?.('retry-after'));
  if (Number.isFinite(fromHeader) && fromHeader > 0) return Math.ceil(fromHeader);
  return DEFAULT_RETRY_SEC;
}

/**
 * One authenticated JSON call. → { ok: true, status, body } | { ok: false, code, status?, retryAfterSec?, error? }
 */
async function call(method, path, payload, { fetchImpl, signal, getToken, timeoutMs }) {
  const token = await tokenFrom(getToken);
  if (!token) return { ok: false, code: 'unauthenticated', error: 'not signed in' };
  const f = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
  if (typeof f !== 'function') return { ok: false, code: 'offline', error: 'no fetch' };
  const d = deadline(signal, timeoutMs);
  if (d.signal.aborted) { d.done(); return { ok: false, code: 'offline', error: 'aborted' }; }
  let res;
  try {
    res = await f(`${API_URL}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
      signal: d.signal,
    });
  } catch {
    d.done();
    if (d.why.reason === 'timeout') return { ok: false, code: 'upstream', error: 'timeout' };
    return { ok: false, code: 'offline', error: d.why.reason === 'aborted' ? 'aborted' : 'offline' };
  }
  let body;
  try { body = await res.json(); } catch { body = null; }
  d.done();
  const status = Number(res?.status) || 0;
  if (res?.ok && isObj(body)) return { ok: true, status, body };
  if (res?.ok) return { ok: false, code: 'upstream', status, error: 'bad response' };
  const code = CODE_FOR_STATUS[status] ?? 'upstream';
  const out = { ok: false, code, status };
  if (code === 'rate_limited') out.retryAfterSec = retryAfter(body, res);
  if (typeof body?.error === 'string') out.error = body.error.slice(0, 300);
  else if (typeof body?.code === 'string') out.error = body.code.slice(0, 80);
  return out;
}

// ── /tutor/status ──

let statusCache = null; // { at, value } — only answers the server gave are kept
let statusInFlight = null;

/** Is the AI there? → { connected } (cached 60s), or { connected: false, error } when it couldn't be asked. */
export async function getStatus({ fetchImpl, force = false, getToken, now = Date.now } = {}) {
  const t = now();
  if (!force && statusCache && t - statusCache.at < STATUS_TTL_MS) return statusCache.value;
  if (!force && statusInFlight) return statusInFlight;
  const p = (async () => {
    const r = await call('GET', '/tutor/status', null, { fetchImpl, getToken, timeoutMs: ROUTE_TIMEOUT_MS });
    if (!r.ok) return { connected: false, error: r.code };
    const value = { connected: r.body.connected === true };
    statusCache = { at: now(), value };
    return value;
  })();
  statusInFlight = p;
  try { return await p; } finally { if (statusInFlight === p) statusInFlight = null; }
}
/** Forget the cached status (the server said it isn't connected after all). */
export function invalidateStatus() { statusCache = null; }

// ── /tutor, task 'reply' ──

function cleanContext(c) {
  if (!isObj(c)) return {};
  const out = {};
  for (const key of ['code', 'error', 'failingTest', 'output', 'noteExcerpt', 'selection', 'selectionLabel']) {
    const v = clip(c[key], LIMITS[key]);
    if (v.trim()) out[key] = v;
  }
  const language = clip(c.language, LIMITS.language);
  if (language) out.language = language;
  if (Array.isArray(c.localHints)) {
    const hints = c.localHints.filter((h) => typeof h === 'string' && h.trim()).slice(0, LIMITS.localHints).map((h) => h.slice(0, LIMITS.localHint));
    if (hints.length) out.localHints = hints;
  }
  if (Array.isArray(c.debugAnswers)) {
    const answers = c.debugAnswers.filter((a) => isObj(a) && typeof a.answer === 'string')
      .slice(0, LIMITS.debugAnswers).map((a) => ({ step: a.step, answer: a.answer.slice(0, LIMITS.debugAnswer) }));
    if (answers.length) out.debugAnswers = answers;
  }
  return out;
}

/**
 * The reply body as the server accepts it: fields clipped to its limits,
 * history trimmed to the last 4 turns, and level 6 only with kind 'solution'.
 */
export function clampReplyBody(body) {
  const b = isObj(body) ? body : {};
  const kind = KINDS.includes(b.kind) ? b.kind : 'followup';
  const raw = Math.trunc(Number(b.level));
  let level = Number.isFinite(raw) ? Math.min(6, Math.max(0, raw)) : 0;
  if (level === 6 && kind !== 'solution') level = 5;
  const history = (Array.isArray(b.history) ? b.history : [])
    .filter((h) => isObj(h) && (h.role === 'user' || h.role === 'tutor') && typeof h.text === 'string' && h.text.trim())
    .slice(-LIMITS.historyItems)
    .map((h) => ({ role: h.role, text: h.text.slice(0, LIMITS.historyText) }));
  return {
    task: 'reply',
    mode: MODES.includes(b.mode) ? b.mode : 'tutor',
    kind,
    level,
    problemId: clip(b.problemId, LIMITS.problemId),
    message: clip(b.message, LIMITS.message),
    history,
    context: cleanContext(b.context),
  };
}

/**
 * Ask the tutor model. → { ok: true, text, level, mode, model, fallback, guard, quota, suggestions? }
 * | { ok: false, code: 'not_connected' | 'rate_limited' | 'unauthenticated' | 'bad_request' | 'too_large' | 'upstream' | 'offline', retryAfterSec?, error? }
 */
export async function askTutor(body, { fetchImpl, signal, getToken, timeoutMs = REPLY_TIMEOUT_MS } = {}) {
  try {
    const r = await call('POST', '/tutor', clampReplyBody(body), { fetchImpl, signal, getToken, timeoutMs });
    if (!r.ok) {
      if (r.code === 'not_connected') invalidateStatus();
      return r;
    }
    const b = r.body;
    if (b.ok !== true || typeof b.text !== 'string' || !b.text.trim()) return { ok: false, code: 'upstream', error: 'empty reply' };
    const out = {
      ok: true,
      text: b.text,
      level: Number.isInteger(b.level) ? b.level : undefined,
      mode: MODES.includes(b.mode) ? b.mode : undefined,
      model: typeof b.model === 'string' ? b.model : undefined,
      fallback: b.fallback === true,
      guard: b.guard ?? undefined,
      quota: isObj(b.quota) ? b.quota : undefined,
    };
    if (Array.isArray(b.suggestions)) out.suggestions = b.suggestions.filter((s) => typeof s === 'string');
    return out;
  } catch (err) {
    return { ok: false, code: 'offline', error: String(err?.message ?? err).slice(0, 200) };
  }
}

// ── /tutor, task 'route' ──

/** Ask the model which kind of help a message wants. → { ok: true, mode, kind, confidence } | { ok: false, code, ... } */
export async function routeAI(text, { hasError, hasFailing } = {}, { fetchImpl, signal, getToken, timeoutMs = ROUTE_TIMEOUT_MS } = {}) {
  try {
    const payload = { task: 'route', message: clip(String(text ?? ''), LIMITS.routeMessage), hasError: !!hasError, hasFailing: !!hasFailing };
    const r = await call('POST', '/tutor', payload, { fetchImpl, signal, getToken, timeoutMs });
    if (!r.ok) {
      if (r.code === 'not_connected') invalidateStatus();
      return r;
    }
    const b = r.body;
    const confidence = Number(b.confidence);
    if (b.ok !== true || typeof b.kind !== 'string') return { ok: false, code: 'upstream', error: 'bad route' };
    return { ok: true, mode: MODES.includes(b.mode) ? b.mode : 'tutor', kind: b.kind, confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0 };
  } catch (err) {
    return { ok: false, code: 'offline', error: String(err?.message ?? err).slice(0, 200) };
  }
}

// ── /tutor, task 'agent' ──
// Messages are the server's: { role: 'user' | 'assistant', content },
// { role: 'assistant', content: '', tool_calls: [{ id, name, args }] } (exactly
// one call, args exactly as the server sent them) and { role: 'tool',
// tool_call_id, name, content }. Every call is followed by its result, and the
// last message is the user's or a tool's.

export const AGENT_LIMITS = Object.freeze({ messages: 12, content: 2000, argsJson: 1000, maxStep: 4 });
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

function cleanAgentMessage(m) {
  if (!isObj(m)) return null;
  if (m.role === 'tool') {
    if (!AGENT_ID.test(String(m.tool_call_id ?? '')) || typeof m.name !== 'string' || !m.name) return null;
    return { role: 'tool', tool_call_id: m.tool_call_id, name: m.name, content: clip(String(m.content ?? ''), LIMITS.message) };
  }
  if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
    const c = m.tool_calls[0];
    if (m.tool_calls.length !== 1 || !isObj(c) || !AGENT_ID.test(String(c.id ?? '')) || typeof c.name !== 'string' || !isObj(c.args)) return null;
    return { role: 'assistant', content: '', tool_calls: [{ id: c.id, name: c.name, args: c.args }] }; // args untouched: the server re-checks them
  }
  if (m.role !== 'user' && m.role !== 'assistant') return null;
  const content = clip(m.content, LIMITS.message);
  return content.trim() ? { role: m.role, content } : null;
}

/**
 * The agent body as sent: { task: 'agent', step (0-4), messages, appContext, tutorContext? }.
 * Messages are cut to the last 12 without splitting a call from its result
 * (an unpaired call or result is dropped, and so is a trailing assistant text).
 */
export function clampAgentBody(body) {
  const b = isObj(body) ? body : {};
  const raw = Math.trunc(Number(b.step));
  const cleaned = (Array.isArray(b.messages) ? b.messages : []).map(cleanAgentMessage).filter(Boolean);
  const paired = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    const m = cleaned[i];
    if (m.role === 'tool') continue; // a result without its call just before it
    if (m.tool_calls) {
      const next = cleaned[i + 1];
      if (next?.role === 'tool' && next.tool_call_id === m.tool_calls[0].id) { paired.push(m, next); i += 1; }
      continue;
    }
    paired.push(m);
  }
  let messages = paired.slice(-AGENT_LIMITS.messages);
  if (messages[0]?.role === 'tool') messages = messages.slice(1);
  while (messages.length && messages.at(-1).role === 'assistant' && !messages.at(-1).tool_calls) messages = messages.slice(0, -1);
  const out = {
    task: 'agent', step: Number.isFinite(raw) ? Math.min(AGENT_LIMITS.maxStep, Math.max(0, raw)) : 0, messages, appContext: isObj(b.appContext) ? b.appContext : {},
  };
  if (isObj(b.tutorContext)) out.tutorContext = b.tutorContext;
  return out;
}

/**
 * One step of the app agent. → { ok: true, type: 'tool_call', call: { id, name, args }, model, fallback, quota }
 * | { ok: true, type: 'message', text, model, fallback, quota } | { ok: false, code, retryAfterSec?, error? }. Never throws.
 */
export async function askAgent(body, { fetchImpl, signal, getToken, timeoutMs = REPLY_TIMEOUT_MS } = {}) {
  try {
    const r = await call('POST', '/tutor', clampAgentBody(body), { fetchImpl, signal, getToken, timeoutMs });
    if (!r.ok) {
      if (r.code === 'not_connected') invalidateStatus();
      return r;
    }
    const b = r.body;
    const meta = { model: typeof b.model === 'string' ? b.model : undefined, fallback: b.fallback === true, quota: isObj(b.quota) ? b.quota : undefined };
    if (b.ok === true && b.type === 'tool_call' && isObj(b.call) && typeof b.call.name === 'string' && b.call.name && AGENT_ID.test(String(b.call.id ?? '')) && isObj(b.call.args)) {
      return { ok: true, type: 'tool_call', call: { id: b.call.id, name: b.call.name, args: b.call.args }, ...meta };
    }
    if (b.ok === true && b.type === 'message' && typeof b.text === 'string' && b.text.trim()) return { ok: true, type: 'message', text: b.text, ...meta };
    return { ok: false, code: 'upstream', error: 'bad agent reply' };
  } catch (err) {
    return { ok: false, code: 'offline', error: String(err?.message ?? err).slice(0, 200) };
  }
}

/** Tests only. */
export function __resetAiClientForTests() {
  statusCache = null;
  statusInFlight = null;
  tokenProvider = supabaseToken;
}
