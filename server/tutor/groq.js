// Groq chat-completions client (OpenAI-compatible) with model fallback.
//
// Secret handling: the API key is only ever placed in the Authorization
// header. Thrown errors carry fixed messages built from status codes and
// model names — never the upstream body, the request options, or a `cause`
// — and this module never logs. As a second line of defence every string
// that leaves this module is passed through redact().
const ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

class TutorUpstreamError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'TutorUpstreamError';
    this.code = code; // 'rate_limited' | 'upstream'
    Object.assign(this, extra);
  }
}

function redact(str, apiKey) {
  if (typeof str !== 'string' || !apiKey) return str;
  return str.split(apiKey).join('[redacted]');
}

// Groq reset headers look like "2m59.56s", "7.66s", "120ms" or "1h2m3s".
function parseDuration(value) {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let total = 0;
  let matched = '';
  let m;
  while ((m = re.exec(s))) {
    const n = Number(m[1]);
    total += m[2] === 'h' ? n * 3600 : m[2] === 'm' ? n * 60 : m[2] === 's' ? n : n / 1000;
    matched += m[0];
  }
  return matched === s ? total : null;
}

// retry-after (seconds or HTTP date) wins; otherwise the longer of the
// request/token reset windows. Returns whole seconds >= 1, or null.
function retryAfterFrom(headers) {
  const ra = headers.get('retry-after');
  if (ra != null && String(ra).trim() !== '') {
    const secs = /^\d+(\.\d+)?$/.test(String(ra).trim()) ? Number(ra) : (Date.parse(ra) - Date.now()) / 1000;
    if (Number.isFinite(secs)) return Math.max(1, Math.ceil(secs));
  }
  const resets = [headers.get('x-ratelimit-reset-requests'), headers.get('x-ratelimit-reset-tokens')]
    .map(parseDuration)
    .filter((n) => Number.isFinite(n));
  if (!resets.length) return null;
  return Math.max(1, Math.ceil(Math.max(...resets)));
}

function parseQuota(headers) {
  const quota = {};
  const r = parseInt(headers.get('x-ratelimit-remaining-requests'), 10);
  const t = parseInt(headers.get('x-ratelimit-remaining-tokens'), 10);
  if (Number.isFinite(r)) quota.remainingRequests = r;
  if (Number.isFinite(t)) quota.remainingTokens = t;
  return quota;
}

// Reasoning models (e.g. qwen3) may prefix the answer with <think>…</think>.
function cleanText(text) {
  return text.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '').trim();
}

const DEFAULT_RETRY_AFTER_SEC = 60;
const MAX_TOOL_CALLS = 8;
const MAX_ERROR_BODY_CHARS = 4000;

// Does a 400 body say this model couldn't do what we asked: tool calling
// (e.g. code 'tool_use_failed') when tools were sent, or valid JSON
// ('json_validate_failed') when JSON mode was on? Then the next model gets a
// try. The body is inspected here and never surfaced.
async function modelCantDoIt(res, { tools, json }) {
  try {
    const text = (await res.text()).slice(0, MAX_ERROR_BODY_CHARS);
    const err = JSON.parse(text)?.error;
    if (!err || typeof err !== 'object') return false;
    const fields = [err.code, err.message, err.type].filter((v) => typeof v === 'string');
    if (tools && fields.some((v) => /tool/i.test(v))) return true;
    return json && err.code === 'json_validate_failed';
  } catch {
    return false;
  }
}

// gpt-oss models reason before answering, and those tokens count against
// max_tokens; at the default effort a short budget runs out before any answer.
const isGptOss = (model) => /^openai\/gpt-oss-/.test(model);

// OpenAI-style message.tool_calls → [{ id, name, args (raw JSON string) }].
// Shapes are checked loosely here; the caller validates names and args.
function parseToolCalls(list, apiKey) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const c of list.slice(0, MAX_TOOL_CALLS)) {
    const fn = c && typeof c === 'object' ? c.function : null;
    if (!fn || typeof fn !== 'object' || typeof fn.name !== 'string') continue;
    let args = fn.arguments;
    if (args && typeof args === 'object') args = JSON.stringify(args);
    if (typeof args !== 'string') args = '';
    out.push({
      id: typeof c.id === 'string' ? redact(c.id, apiKey) : '',
      name: redact(fn.name, apiKey),
      args: redact(args, apiKey),
    });
  }
  return out;
}

async function chat({
  models,
  messages,
  maxTokens,
  temperature,
  fetchImpl = fetch,
  apiKey,
  timeoutMs = 20000,
  responseFormat,
  tools,
  toolChoice,
} = {}) {
  if (!apiKey || typeof apiKey !== 'string') {
    throw new TutorUpstreamError('upstream', 'Tutor model is not configured');
  }
  if (!Array.isArray(models) || models.length === 0 || !models.every((m) => typeof m === 'string' && m)) {
    throw new TutorUpstreamError('upstream', 'No tutor models configured');
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new TutorUpstreamError('upstream', 'No messages to send');
  }

  const sendTools = Array.isArray(tools) && tools.length > 0;
  const toolDefs = sendTools
    ? tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }))
    : null;

  let rateLimited = 0;
  let retryAfterSec = null;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const body = { model, messages };
    if (Number.isFinite(maxTokens)) body.max_tokens = maxTokens;
    if (Number.isFinite(temperature)) body.temperature = temperature;
    if (responseFormat) body.response_format = responseFormat;
    if (isGptOss(model)) body.reasoning_effort = 'low';
    if (sendTools) {
      body.tools = toolDefs;
      if (toolChoice !== undefined) body.tool_choice = toolChoice;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    let json;
    try {
      res = await fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (res.ok) json = await res.json();
    } catch (err) {
      const timedOut = controller.signal.aborted;
      // Deliberately no `cause`: the original error may reference request options.
      throw new TutorUpstreamError(
        'upstream',
        redact(timedOut ? `Tutor model ${model} timed out` : `Tutor model ${model} request failed`, apiKey),
        { reason: timedOut ? 'timeout' : 'network', model },
      );
    } finally {
      clearTimeout(timer);
    }

    // 404 = model unknown or retired on Groq's side: try the next model instead of failing.
    if (res.status === 429 || res.status === 503 || res.status === 404) {
      if (res.status === 429) {
        rateLimited++;
        const ra = retryAfterFrom(res.headers);
        // The soonest any model frees up is when the client may retry.
        if (ra != null) retryAfterSec = retryAfterSec == null ? ra : Math.min(retryAfterSec, ra);
      }
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
      continue;
    }
    // A model that can't do tool calling or JSON mode: try the next one. Only when
    // we asked for those, so plain requests keep failing fast on a 400.
    if ((sendTools || responseFormat) && res.status === 400
      && (await modelCantDoIt(res, { tools: sendTools, json: !!responseFormat }))) continue;
    if (!res.ok) {
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
      throw new TutorUpstreamError('upstream', redact(`Tutor model ${model} failed with status ${res.status}`, apiKey), { status: res.status, model });
    }

    const msg = json?.choices?.[0]?.message;
    const raw = msg?.content;
    const toolCalls = sendTools ? parseToolCalls(msg?.tool_calls, apiKey) : [];
    if (typeof raw !== 'string' && !toolCalls.length) {
      throw new TutorUpstreamError('upstream', redact(`Tutor model ${model} returned no text`, apiKey), { model });
    }
    const out = {
      text: typeof raw === 'string' ? redact(cleanText(raw), apiKey) : '',
      model,
      fallback: i > 0,
      quota: parseQuota(res.headers),
    };
    // Only callers that sent tools get the field, so plain callers see the old shape.
    if (sendTools) out.toolCalls = toolCalls;
    return out;
  }

  if (rateLimited === models.length) {
    throw new TutorUpstreamError('rate_limited', 'Tutor models are rate limited', {
      retryAfterSec: retryAfterSec ?? DEFAULT_RETRY_AFTER_SEC,
    });
  }
  throw new TutorUpstreamError('upstream', 'Tutor models are unavailable');
}

module.exports = { chat, TutorUpstreamError, parseDuration, ENDPOINT };
