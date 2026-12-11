// Task 'agent': the in-app assistant that drives the UI through tool calls.
//
// Trust model: everything in the request (messages, appContext, tool results)
// and everything the model returns (text, tool names, tool args) is untrusted.
// The request is strictly validated; model tool calls are checked against
// agent-tools.json (types, enums, lengths, caps, id format, required, no extra
// keys) and only the first valid one is returned. The client executes it and
// confirms destructive tools with the user. Code solutions are stripped from
// plain-text replies.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const groq = require('./groq');
const { guardReply, ruleCheck, stripCode } = require('./guard');
const TOOLS = require('./agent-tools.json');

class AgentBadRequest extends Error {}

const SYSTEM = fs.readFileSync(path.join(__dirname, 'prompts', 'agent.md'), 'utf8').trim();

const DEFAULT_AGENT_MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];
const INPUT_BUDGET_CHARS = 10000;
const CONTEXT_CAP_CHARS = 3500;
const MAX_TOKENS_AGENT = 500;
const GUARD_TIMEOUT_MS = 8000;
const MAX_STEP = 4;
const MAX_MESSAGES = 12;
const MAX_CONTENT = 2000;
const MAX_ARGS_JSON = 1000;
const MAX_TITLE = 200;
const ID_MAX = 64;
const ID_RE = /^[A-Za-z0-9_-]+$/;
const SAFE_FAIL_TEXT = "I couldn't do that safely. Try rephrasing.";
const CODE_NOTE = ' For help with code, open the note and ask the tutor there.';
const STRICT_LINE = 'Your previous reply gave away code or a copyable solution. Reply again with no code at all.';
const MODES = ['tutor', 'examiner', 'reviewer'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const get = (o, k) => (hasOwn(o, k) ? o[k] : undefined);

// ─── Tool schemas (checked once at load: a bad file fails at startup) ─────────

const SUPPORTED = {
  string: ['type', 'description', 'minLength', 'maxLength', 'pattern', 'enum'],
  integer: ['type', 'description', 'minimum', 'maximum'],
  boolean: ['type', 'description'],
  array: ['type', 'description', 'minItems', 'maxItems', 'items'],
};

function checkLeaf(s, where) {
  if (!isObj(s) || !hasOwn(SUPPORTED, s.type)) throw new Error(`agent-tools.json: ${where} has an unsupported type`);
  for (const k of Object.keys(s)) {
    if (!SUPPORTED[s.type].includes(k)) throw new Error(`agent-tools.json: ${where} uses unsupported keyword ${k}`);
  }
  if (s.type === 'string' && !Array.isArray(s.enum) && !Number.isInteger(s.maxLength)) {
    throw new Error(`agent-tools.json: ${where} needs maxLength or enum`);
  }
  if (s.type === 'integer' && !(Number.isInteger(s.minimum) && Number.isInteger(s.maximum))) {
    throw new Error(`agent-tools.json: ${where} needs minimum and maximum`);
  }
  if (s.type === 'array') {
    if (!Number.isInteger(s.maxItems)) throw new Error(`agent-tools.json: ${where} needs maxItems`);
    if (!isObj(s.items) || s.items.type === 'array') throw new Error(`agent-tools.json: ${where} needs scalar items`);
    checkLeaf(s.items, `${where}[]`);
  }
}

const TOOL_MAP = new Map();
for (const t of TOOLS) {
  const p = t && t.parameters;
  if (!t || typeof t.name !== 'string' || typeof t.description !== 'string' || !isObj(p)
      || p.type !== 'object' || p.additionalProperties !== false || !isObj(p.properties) || !Array.isArray(p.required)) {
    throw new Error('agent-tools.json: every tool needs name, description and a closed object schema');
  }
  if (TOOL_MAP.has(t.name)) throw new Error(`agent-tools.json: duplicate tool ${t.name}`);
  for (const r of p.required) if (!hasOwn(p.properties, r)) throw new Error(`agent-tools.json: ${t.name} requires unknown ${r}`);
  for (const [k, s] of Object.entries(p.properties)) checkLeaf(s, `${t.name}.${k}`);
  TOOL_MAP.set(t.name, t);
}
Object.freeze(TOOLS);

function leafOk(v, s) {
  switch (s.type) {
    case 'string':
      if (typeof v !== 'string') return false;
      if (Array.isArray(s.enum)) return s.enum.includes(v);
      if (Number.isInteger(s.minLength) && v.length < s.minLength) return false;
      if (v.length > s.maxLength) return false;
      return !s.pattern || new RegExp(s.pattern).test(v);
    case 'integer':
      return Number.isInteger(v) && v >= s.minimum && v <= s.maximum;
    case 'boolean':
      return typeof v === 'boolean';
    case 'array':
      if (!Array.isArray(v) || v.length > s.maxItems) return false;
      if (Number.isInteger(s.minItems) && v.length < s.minItems) return false;
      return v.every((x) => leafOk(x, s.items));
    default:
      return false;
  }
}

// args must be a plain object matching the tool's schema exactly.
function argsValid(name, args) {
  const tool = TOOL_MAP.get(name);
  if (!tool || !isObj(args)) return false;
  const { properties, required } = tool.parameters;
  for (const k of Object.keys(args)) if (!hasOwn(properties, k)) return false;
  for (const r of required) if (!hasOwn(args, r)) return false;
  return Object.entries(args).every(([k, v]) => leafOk(v, properties[k]));
}

// First call whose name is allowlisted and whose raw args parse and validate.
function pickToolCall(toolCalls) {
  for (const c of Array.isArray(toolCalls) ? toolCalls : []) {
    if (!c || typeof c.name !== 'string' || !TOOL_MAP.has(c.name)) continue;
    let args;
    try {
      const raw = typeof c.args === 'string' && c.args.trim() ? c.args : '{}';
      args = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!argsValid(c.name, args)) continue;
    const id = typeof c.id === 'string' && c.id.length <= ID_MAX && ID_RE.test(c.id) ? c.id : `call_${crypto.randomUUID()}`;
    return { id, name: c.name, args };
  }
  return null;
}

// ─── Request validation ────────────────────────────────────────────────────────

function str(v, name, max, { optional = false } = {}) {
  if (v === undefined || v === null) {
    if (optional) return undefined;
    throw new AgentBadRequest(`${name} is required`);
  }
  if (typeof v !== 'string') throw new AgentBadRequest(`${name} must be a string`);
  if (v.length > max) throw new AgentBadRequest(`${name} must be at most ${max} characters`);
  return v;
}

function id(v, name) {
  str(v, name, ID_MAX);
  if (!ID_RE.test(v)) throw new AgentBadRequest(`${name} must be a valid id`);
  return v;
}

function list(v, name, max) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new AgentBadRequest(`${name} must be an array`);
  if (v.length > max) throw new AgentBadRequest(`${name} may have at most ${max} items`);
  return v;
}

function item(v, name, extra = {}) {
  if (!isObj(v)) throw new AgentBadRequest(`${name} must be an object`);
  const out = { id: id(get(v, 'id'), `${name}.id`), title: str(get(v, 'title'), `${name}.title`, MAX_TITLE) };
  for (const [k, fn] of Object.entries(extra)) {
    const val = fn(get(v, k), `${name}.${k}`);
    if (val !== undefined) out[k] = val;
  }
  return out;
}

const optId = (v, name) => (v === undefined || v === null ? undefined : id(v, name));
const dueAt = (v, name) => {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return str(v, name, 40);
};

function validateAppContext(raw) {
  if (!isObj(raw)) throw new AgentBadRequest('appContext must be an object');
  const view = str(get(raw, 'view'), 'appContext.view', 30, { optional: true });
  const noteRaw = get(raw, 'note');
  const note = noteRaw === undefined || noteRaw === null ? null : item(noteRaw, 'appContext.note');
  return {
    view,
    note,
    subjects: list(get(raw, 'subjects'), 'appContext.subjects', 30).map((s, i) => item(s, `appContext.subjects[${i}]`)),
    notebooks: list(get(raw, 'notebooks'), 'appContext.notebooks', 60)
      .map((s, i) => item(s, `appContext.notebooks[${i}]`, { subjectId: optId })),
    recent: list(get(raw, 'recent'), 'appContext.recent', 7).map((s, i) => item(s, `appContext.recent[${i}]`)),
    due: list(get(raw, 'due'), 'appContext.due', 10).map((s, i) => item(s, `appContext.due[${i}]`, { dueAt })),
  };
}

function validateTutorContext(raw) {
  if (raw === undefined || raw === null) return null;
  if (!isObj(raw)) throw new AgentBadRequest('tutorContext must be an object');
  const out = {};
  const mode = get(raw, 'mode');
  if (mode !== undefined && mode !== null) {
    if (!MODES.includes(mode)) throw new AgentBadRequest(`tutorContext.mode must be one of ${MODES.join(', ')}`);
    out.mode = mode;
  }
  for (const k of ['level', 'maxLevel']) {
    const v = get(raw, k);
    if (v === undefined || v === null) continue;
    if (!Number.isInteger(v) || v < 0 || v > 6) throw new AgentBadRequest(`tutorContext.${k} must be an integer from 0 to 6`);
    out[k] = v;
  }
  for (const k of ['fullAnswer', 'problem']) {
    const v = get(raw, k);
    if (v === undefined || v === null) continue;
    if (typeof v !== 'boolean') throw new AgentBadRequest(`tutorContext.${k} must be a boolean`);
    out[k] = v;
  }
  return out;
}

function validateMessages(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw new AgentBadRequest('messages must be a non-empty array');
  if (raw.length > MAX_MESSAGES) throw new AgentBadRequest(`messages may have at most ${MAX_MESSAGES} items`);
  const out = [];
  let pending = null; // tool_call ids from the preceding assistant turn still awaiting a result
  raw.forEach((m, i) => {
    const name = `messages[${i}]`;
    if (!isObj(m)) throw new AgentBadRequest(`${name} must be an object`);
    const role = get(m, 'role');
    if (role !== 'tool' && pending && pending.size) throw new AgentBadRequest(`${name}: every tool call needs a tool result next`);
    if (role === 'user') {
      out.push({ role, content: str(get(m, 'content'), `${name}.content`, MAX_CONTENT) });
      pending = null;
    } else if (role === 'assistant') {
      const calls = get(m, 'tool_calls');
      if (calls === undefined || calls === null) {
        out.push({ role, content: str(get(m, 'content'), `${name}.content`, MAX_CONTENT) });
        pending = null;
        return;
      }
      if (!Array.isArray(calls) || calls.length !== 1) throw new AgentBadRequest(`${name}.tool_calls must hold exactly one call`);
      const content = str(get(m, 'content'), `${name}.content`, MAX_CONTENT, { optional: true }) || '';
      if (content) throw new AgentBadRequest(`${name}.content must be empty with tool_calls`);
      const c = calls[0];
      if (!isObj(c)) throw new AgentBadRequest(`${name}.tool_calls[0] must be an object`);
      const callId = id(get(c, 'id'), `${name}.tool_calls[0].id`);
      const toolName = get(c, 'name');
      if (typeof toolName !== 'string' || !TOOL_MAP.has(toolName)) throw new AgentBadRequest(`${name}.tool_calls[0].name is not a known tool`);
      const args = get(c, 'args');
      if (!isObj(args)) throw new AgentBadRequest(`${name}.tool_calls[0].args must be an object`);
      // Echo of a call this server returned: it must still match the schema.
      if (!argsValid(toolName, args)) throw new AgentBadRequest(`${name}.tool_calls[0].args do not match the tool`);
      const argsJson = JSON.stringify(args);
      if (argsJson.length > MAX_ARGS_JSON) throw new AgentBadRequest(`${name}.tool_calls[0].args is too large`);
      out.push({ role, content: '', tool_calls: [{ id: callId, name: toolName, args }], argsJson });
      pending = new Set([callId]);
    } else if (role === 'tool') {
      const callId = id(get(m, 'tool_call_id'), `${name}.tool_call_id`);
      if (!pending || !pending.has(callId)) throw new AgentBadRequest(`${name} does not answer the preceding tool call`);
      const toolName = get(m, 'name');
      if (typeof toolName !== 'string' || !TOOL_MAP.has(toolName)) throw new AgentBadRequest(`${name}.name is not a known tool`);
      pending.delete(callId);
      out.push({ role, tool_call_id: callId, name: toolName, content: str(get(m, 'content'), `${name}.content`, MAX_CONTENT) });
    } else {
      throw new AgentBadRequest(`${name}.role must be 'user', 'assistant' or 'tool'`);
    }
  });
  if (pending && pending.size) throw new AgentBadRequest('every tool call needs a tool result');
  const last = out[out.length - 1].role;
  if (last !== 'user' && last !== 'tool') throw new AgentBadRequest('the last message must be from the user or a tool');
  return out;
}

function validateAgent(body) {
  const step = get(body, 'step');
  if (!Number.isInteger(step) || step < 0 || step > MAX_STEP) throw new AgentBadRequest(`step must be an integer from 0 to ${MAX_STEP}`);
  return {
    step,
    messages: validateMessages(get(body, 'messages')),
    appContext: validateAppContext(get(body, 'appContext')),
    tutorContext: validateTutorContext(get(body, 'tutorContext')),
  };
}

// ─── Prompt building ───────────────────────────────────────────────────────────

// Keep data from closing (or opening) the <context> block early.
const neutralize = (s) => s.replace(/<\s*\/?\s*context\s*>/gi, (t) => t.replace(/</g, '‹').replace(/>/g, '›'));
const oneLine = (s) => neutralize(String(s)).replace(/\s+/g, ' ').trim();

function renderContext(ctx, tutor, cap) {
  const lines = [];
  let left = cap;
  const push = (line) => {
    if (line.length + 1 > left) return false;
    lines.push(line);
    left -= line.length + 1;
    return true;
  };
  const section = (label, items, fmt) => {
    if (!items.length || !push(`${label}:`)) return;
    for (const it of items) if (!push(`- ${fmt(it)}`)) return;
  };
  if (ctx.view) push(`View: ${oneLine(ctx.view)}`);
  if (ctx.note) push(`Open note: ${oneLine(ctx.note.title)} (id: ${ctx.note.id})`);
  if (tutor && Object.keys(tutor).length) {
    push(`Tutor: ${Object.entries(tutor).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }
  section('Due for review', ctx.due, (d) => `${oneLine(d.title)} (id: ${d.id}${d.dueAt !== undefined ? `, due: ${oneLine(d.dueAt)}` : ''})`);
  section('Recent notes', ctx.recent, (n) => `${oneLine(n.title)} (id: ${n.id})`);
  section('Subjects', ctx.subjects, (s) => `${oneLine(s.title)} (id: ${s.id})`);
  section('Notebooks', ctx.notebooks, (n) => `${oneLine(n.title)} (id: ${n.id}${n.subjectId ? `, subject: ${n.subjectId}` : ''})`);
  return lines.join('\n');
}

const msgCost = (m) => (m.content ? m.content.length : 0) + (m.argsJson ? m.argsJson.length : 0);

// Group an assistant tool call with its result so trimming never orphans either.
function toUnits(messages) {
  const units = [];
  for (const m of messages) {
    if (m.role === 'tool' && units.length) units[units.length - 1].push(m);
    else units.push([m]);
  }
  return units;
}

function toGroq(m) {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.tool_call_id, content: neutralize(m.content) };
  if (m.tool_calls) {
    return {
      role: 'assistant',
      content: '',
      tool_calls: m.tool_calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: m.argsJson } })),
    };
  }
  return { role: m.role, content: neutralize(m.content) };
}

// Budget: the latest user message and the latest tool result are never cut;
// then the app context (capped); then older turns, newest first, until full.
function buildAgentMessages({ messages, appContext, tutorContext }) {
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  const lastTool = messages.map((m) => m.role).lastIndexOf('tool');
  const keep = new Set([messages[lastUser], messages[lastTool]].filter(Boolean));
  const units = toUnits(messages);
  const isProtected = (u) => u.some((m) => keep.has(m));
  const cost = (u) => u.reduce((n, m) => n + msgCost(m), 0);

  let left = INPUT_BUDGET_CHARS - units.filter(isProtected).reduce((n, u) => n + cost(u), 0);
  const context = renderContext(appContext, tutorContext, Math.max(0, Math.min(CONTEXT_CAP_CHARS, left)));
  left -= context.length;

  const kept = new Set(units.filter(isProtected));
  for (let i = units.length - 1; i >= 0; i--) {
    const u = units[i];
    if (kept.has(u)) continue;
    if (cost(u) > left) break; // drop this and everything older
    kept.add(u);
    left -= cost(u);
  }

  const system = `${SYSTEM}\n\n<context>\n${context}\n</context>`;
  const rest = units.filter((u) => kept.has(u)).flat().map(toGroq);
  return [{ role: 'system', content: system }, ...rest];
}

// ─── Run ──────────────────────────────────────────────────────────────────────

const MODEL_RE = /^[A-Za-z0-9._:/-]{1,100}$/;
function agentModels(env = {}) {
  const raw = typeof env.TUTOR_AGENT_MODELS === 'string' ? env.TUTOR_AGENT_MODELS : '';
  const list = raw.split(',').map((s) => s.trim()).filter((s) => MODEL_RE.test(s)).slice(0, 5);
  return list.length ? list : DEFAULT_AGENT_MODELS.slice();
}

async function runAgent(input, { apiKey, fetchImpl, env, guardModels }) {
  const messages = buildAgentMessages(input);
  const callAgent = (msgs, toolChoice) => groq.chat({
    models: agentModels(env),
    messages: msgs,
    tools: TOOLS,
    toolChoice,
    maxTokens: MAX_TOKENS_AGENT,
    temperature: 0.2,
    fetchImpl,
    apiKey,
  });

  const first = await callAgent(messages, input.step >= MAX_STEP ? 'none' : 'auto');
  const base = { ok: true, model: first.model, fallback: first.fallback, quota: first.quota || {} };

  if (first.toolCalls && first.toolCalls.length) {
    const call = pickToolCall(first.toolCalls);
    if (call) return { ...base, type: 'tool_call', call };
    return { ...base, type: 'message', text: SAFE_FAIL_TEXT };
  }

  let text = first.text;
  let chosen = first;
  let latest = first;
  const level = input.tutorContext ? input.tutorContext.level : undefined;
  if (typeof level === 'number' && level < 6) {
    let retried = null;
    // ruleCheck, regenerate and strip always run here. The guard model only
    // joins in with a problem in hand (tutorContext.problem): the agent sees
    // no code, so without a problem there is no solution for it to leak.
    const withModel = input.tutorContext.problem === true;
    const chatFn = withModel
      ? (opts) => groq.chat({ ...opts, models: guardModels, fetchImpl, apiKey, timeoutMs: GUARD_TIMEOUT_MS })
      : undefined;
    const regenerate = async () => {
      const [sys, ...rest] = messages;
      retried = await callAgent([{ role: 'system', content: `${sys.content}\n\n${STRICT_LINE}` }, ...rest], 'none');
      latest = retried;
      return retried.text;
    };
    const out = await guardReply({ text, level, chatFn, regenerate });
    text = out.text;
    if (out.guard === 'regenerated' && retried) chosen = retried;
  } else if (ruleCheck(text).givesAway) {
    text = `${stripCode(text)}${CODE_NOTE}`;
  }
  if (typeof text !== 'string' || !text.trim()) text = SAFE_FAIL_TEXT;
  return { ok: true, type: 'message', text, model: chosen.model, fallback: chosen.fallback, quota: latest.quota || {} };
}

module.exports = {
  AgentBadRequest,
  validateAgent,
  buildAgentMessages,
  pickToolCall,
  argsValid,
  agentModels,
  runAgent,
  TOOLS,
  SAFE_FAIL_TEXT,
  CODE_NOTE,
};
