// HTTP surface of the tutor: GET /status and POST / (task 'reply' | 'route' | 'agent').
//
// Mounted behind requireAuth (see index.js); this module trusts req.user to
// exist and never authenticates by itself. It owns its own 32kb JSON parser,
// so it must be mounted BEFORE the app's global body parser.
//
// Secret handling: the Groq key is read from `env` per request and only ever
// handed to groq.chat(). Responses carry fixed error codes, never upstream
// messages; the single log line per request carries task, status, model and
// latency only — never bodies, code, notes, headers or env.
const express = require('express');
const groq = require('./groq');
const { guardReply } = require('./guard');
const prompts = require('./prompts');
const models = require('./models.json');
const agent = require('./agent');

const MODES = ['tutor', 'examiner', 'reviewer'];
const KINDS = ['hint', 'followup', 'debug', 'design', 'review', 'solution', 'explain'];
// The router may never pick 'solution' (route.md doesn't offer it): only an
// explicit student request unlocks level 6.
const ROUTE_KINDS = ['hint', 'followup', 'debug', 'design', 'review'];

const MAX_TOKENS_REPLY = 600;
const MAX_TOKENS_ROUTE = 120;
const GUARD_TIMEOUT_MS = 8000;
const DEFAULT_RETRY_AFTER_SEC = 60;
// ~2,500 input tokens for everything the student sends (message, context, history).
const INPUT_BUDGET_CHARS = 10000;
const CODE_WINDOW_LINES = 40;
const STRICT_LINE = 'Your previous reply gave away code or a copyable solution. Reply again with no code at all.';

class BadRequest extends Error {}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function str(v, name, max, { optional = false } = {}) {
  if (v === undefined || v === null) {
    if (optional) return undefined;
    throw new BadRequest(`${name} is required`);
  }
  if (typeof v !== 'string') throw new BadRequest(`${name} must be a string`);
  if (v.length > max) throw new BadRequest(`${name} must be at most ${max} characters`);
  return v;
}

function arr(v, name, max) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new BadRequest(`${name} must be an array`);
  if (v.length > max) throw new BadRequest(`${name} may have at most ${max} items`);
  return v;
}

const CONTEXT_STRINGS = { language: 20, code: 12000, error: 2000, failingTest: 2000, output: 2000, noteExcerpt: 2500, selection: 6000, selectionLabel: 80 };

function validateContext(raw) {
  if (raw === undefined || raw === null) return {};
  if (!isObj(raw)) throw new BadRequest('context must be an object');
  const ctx = {};
  for (const [key, max] of Object.entries(CONTEXT_STRINGS)) {
    const v = str(hasOwn(raw, key) ? raw[key] : undefined, `context.${key}`, max, { optional: true });
    if (v !== undefined) ctx[key] = v;
  }
  ctx.localHints = arr(hasOwn(raw, 'localHints') ? raw.localHints : undefined, 'context.localHints', 3)
    .map((h, i) => str(h, `context.localHints[${i}]`, 300));
  ctx.debugAnswers = arr(hasOwn(raw, 'debugAnswers') ? raw.debugAnswers : undefined, 'context.debugAnswers', 6).map((d, i) => {
    const name = `context.debugAnswers[${i}]`;
    if (!isObj(d)) throw new BadRequest(`${name} must be an object`);
    const step = d.step;
    const okStep = (typeof step === 'string' && step.length <= 80) || (typeof step === 'number' && Number.isFinite(step));
    if (!okStep) throw new BadRequest(`${name}.step must be a string (at most 80 characters) or a number`);
    return { step, answer: str(d.answer, `${name}.answer`, 600) };
  });
  return ctx;
}

function validateReply(body) {
  if (!MODES.includes(body.mode)) throw new BadRequest(`mode must be one of ${MODES.join(', ')}`);
  if (!KINDS.includes(body.kind)) throw new BadRequest(`kind must be one of ${KINDS.join(', ')}`);
  if (!Number.isInteger(body.level) || body.level < 0 || body.level > 6) {
    throw new BadRequest('level must be an integer from 0 to 6');
  }
  let level = body.level;
  // Level 6 (full solution) is server-enforced: only with an explicit 'solution' request.
  if (body.kind === 'solution') {
    if (level !== 6) throw new BadRequest("kind 'solution' requires level 6");
  } else if (level === 6) {
    level = 5;
  }
  const problemId = str(body.problemId, 'problemId', 80, { optional: true });
  const message = str(body.message, 'message', 2000);
  const history = arr(body.history, 'history', 4).map((h, i) => {
    if (!isObj(h)) throw new BadRequest(`history[${i}] must be an object`);
    if (h.role !== 'user' && h.role !== 'tutor') throw new BadRequest(`history[${i}].role must be 'user' or 'tutor'`);
    return { role: h.role, text: str(h.text, `history[${i}].text`, 1200) };
  });
  const context = validateContext(body.context);
  return { mode: body.mode, kind: body.kind, level, problemId, message, history, context };
}

function validateRoute(body) {
  const message = str(body.message, 'message', 500);
  if (typeof body.hasError !== 'boolean') throw new BadRequest('hasError must be a boolean');
  if (typeof body.hasFailing !== 'boolean') throw new BadRequest('hasFailing must be a boolean');
  return { message, hasError: body.hasError, hasFailing: body.hasFailing };
}

// ─── Trimming ──────────────────────────────────────────────────────────────────

// Cut `text` to `max` chars keeping position `center` in view.
function sliceAround(text, center, max) {
  if (text.length <= max) return text;
  if (max <= 0) return '';
  const start = Math.max(0, Math.min(center - Math.floor(max / 2), text.length - max));
  return text.slice(start, start + max);
}

const clip = (text, max) => {
  if (text.length <= max) return text;
  return max <= 0 ? '' : `${text.slice(0, max - 1)}…`;
};

// First plausible source line number in an error / failing-test message.
function errorLine(...sources) {
  for (const s of sources) {
    if (typeof s !== 'string') continue;
    const m = s.match(/\bline\s+(\d{1,6})\b/i) || s.match(/:(\d{1,6}):(?:\d+:)?/);
    if (m) return Number(m[1]);
  }
  return null;
}

function trimCode(code, max, lineNo) {
  const lines = code.split('\n');
  if (lineNo && lineNo >= 1 && lineNo <= lines.length) {
    const from = Math.max(0, lineNo - 1 - CODE_WINDOW_LINES);
    const to = Math.min(lines.length, lineNo + CODE_WINDOW_LINES);
    const header = from > 0 || to < lines.length ? `(lines ${from + 1}-${to} of ${lines.length}, around line ${lineNo})\n` : '';
    const windowLines = lines.slice(from, to);
    const body = windowLines.join('\n');
    const offset = windowLines.slice(0, lineNo - 1 - from).join('\n').length;
    return header + sliceAround(body, offset, Math.max(0, max - header.length));
  }
  return clip(code, max);
}

// Keep the student's <context> block from being closed early by their own data.
const neutralize = (s) => s.replace(/<\s*\/?\s*context\s*>/gi, (t) => t.replace(/</g, '‹').replace(/>/g, '›'));

// Spend the char budget in priority order: message, error signal, code, the
// student's own debugging answers, hints, output, notes, then history (newest first).
function buildPrompt({ mode, kind, level, problemId, message, history, context: ctx }) {
  let left = INPUT_BUDGET_CHARS - message.length;
  const take = (text, cap) => {
    const out = clip(text, Math.max(0, Math.min(cap, left)));
    left -= out.length;
    return out;
  };
  const sections = [];
  const add = (label, text) => { if (text && text.trim()) sections.push(`## ${label}\n${neutralize(text)}`); };

  sections.push(`## Request\n${kind}${problemId ? ` (problem: ${neutralize(problemId)})` : ''}`);
  if (ctx.language) add('Language', ctx.language);
  // What the student selected comes first: it is what the question is about.
  if (ctx.selection) add(`Student selected${ctx.selectionLabel ? ` (${ctx.selectionLabel})` : ''}`, take(ctx.selection, 3500));
  if (ctx.error) add('Error', take(ctx.error, 1000));
  if (ctx.failingTest) add('Failing test', take(ctx.failingTest, 1000));
  if (ctx.code) {
    const cap = Math.max(0, Math.min(4500, left));
    const code = trimCode(ctx.code, cap, errorLine(ctx.error, ctx.failingTest));
    left -= code.length;
    add('Code', code);
  }
  if (ctx.debugAnswers.length) {
    add('Student debugging answers', ctx.debugAnswers.map((d) => `- Step ${d.step}: ${take(d.answer, 400)}`).join('\n'));
  }
  if (ctx.localHints.length) {
    add('Hints already shown', ctx.localHints.map((h) => `- ${take(h, 300)}`).join('\n'));
  }
  if (ctx.output) add('Program output', take(ctx.output, 800));
  if (ctx.noteExcerpt) add('Student notes (excerpt)', take(ctx.noteExcerpt, 1500));

  const turns = [];
  for (const h of history.slice(-4).reverse()) {
    if (left <= 0) break;
    const text = take(h.text, 800);
    if (text) turns.unshift({ role: h.role === 'tutor' ? 'assistant' : 'user', content: text });
  }

  const step = prompts.ladder[String(level)];
  const system = [
    prompts.base,
    prompts.modes[mode],
    // explaining the student's own selection is not a hint on a problem, so no ladder step
    mode === 'tutor' && kind !== 'explain' ? `Hint level L${level} (${step.label}): ${step.instruction}` : null,
    kind === 'debug' ? prompts.debug : null,
    kind === 'explain' ? prompts.explain : null,
    `Current hint level: L${level}`,
  ].filter(Boolean).join('\n\n');

  const user = `<context>\n${sections.join('\n\n')}\n</context>\n\n${message.trim() ? message : `(No message: the student asked for a ${kind}.)`}`;
  return { system, rest: [...turns, { role: 'user', content: user }] };
}

// ─── Router ────────────────────────────────────────────────────────────────────

function createTutorRouter({ fetchImpl = fetch, env = process.env, now = Date.now, limiters = [] } = {}) {
  const router = express.Router();
  const jsonParser = express.json({ limit: '32kb' });

  router.get('/status', (req, res) => {
    res.json({ connected: !!env.GROQ_API_KEY });
  });

  const fail = (res, status, code, extra = {}) => res.status(status).json({ ok: false, code, ...extra });

  router.post('/', ...limiters, (req, res, next) => {
    const started = now();
    res.locals.tutorTask = 'unknown';
    res.on('finish', () => {
      console.log(`[tutor] task=${res.locals.tutorTask} status=${res.statusCode} model=${res.locals.tutorModel || '-'} ${now() - started}ms`);
    });
    next();
  }, jsonParser, async (req, res) => {
    const body = req.body;
    if (!isObj(body)) return fail(res, 400, 'bad_request', { error: 'Body must be a JSON object' });
    const task = body.task;
    if (task !== 'reply' && task !== 'route' && task !== 'agent') {
      return fail(res, 400, 'bad_request', { error: "task must be 'reply', 'route' or 'agent'" });
    }
    res.locals.tutorTask = task;

    let input;
    try {
      input = task === 'reply' ? validateReply(body) : task === 'route' ? validateRoute(body) : agent.validateAgent(body);
    } catch (err) {
      if (err instanceof BadRequest || err instanceof agent.AgentBadRequest) return fail(res, 400, 'bad_request', { error: err.message });
      throw err;
    }

    const apiKey = env.GROQ_API_KEY;
    if (!apiKey) return fail(res, 503, 'not_connected');

    try {
      if (task === 'route') return await handleRoute(res, input, { apiKey, fetchImpl });
      if (task === 'agent') {
        const out = await agent.runAgent(input, { apiKey, fetchImpl, env, guardModels: models.guard });
        res.locals.tutorModel = out.model;
        return res.json(out);
      }
      return await handleReply(res, input, { apiKey, fetchImpl });
    } catch (err) {
      if (err instanceof groq.TutorUpstreamError) {
        if (err.code === 'rate_limited') {
          const retryAfterSec = Number.isInteger(err.retryAfterSec) && err.retryAfterSec > 0 ? err.retryAfterSec : DEFAULT_RETRY_AFTER_SEC;
          res.set('Retry-After', String(retryAfterSec));
          return fail(res, 429, 'rate_limited', { retryAfterSec });
        }
        return fail(res, 502, 'upstream');
      }
      return fail(res, 500, 'internal');
    }
  });

  // Body-parser failures for the route above (express.json errors carry `type`).
  router.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err?.type === 'entity.too.large') return fail(res, 413, 'too_large');
    if (err?.type === 'entity.parse.failed') return fail(res, 400, 'bad_request', { error: 'Body must be valid JSON' });
    const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 500 ? err.status : 500;
    return fail(res, status, status === 500 ? 'internal' : 'bad_request');
  });

  return router;
}

async function handleReply(res, input, { apiKey, fetchImpl }) {
  const { system, rest } = buildPrompt(input);
  const callReply = (sys) => groq.chat({
    models: models.reply,
    messages: [{ role: 'system', content: sys }, ...rest],
    maxTokens: MAX_TOKENS_REPLY,
    fetchImpl,
    apiKey,
  });

  const first = await callReply(system);
  res.locals.tutorModel = first.model;
  let chosen = first;
  let latest = first;
  let text = first.text;
  let guard = 'skipped-l6';

  if (input.level < 6) {
    let retried = null;
    // The rules (ruleCheck), regenerate and strip always run below level 6.
    // The guard model, which catches what the rules miss in a reply about a
    // problem, is asked only when the request carries code to give away: with
    // no code, error, failing test or selection there is no solution to leak.
    const c = input.context;
    const aboutCode = !!(c.code || c.error || c.failingTest || c.selection);
    const chatFn = aboutCode
      ? (opts) => groq.chat({ ...opts, models: models.guard, fetchImpl, apiKey, timeoutMs: GUARD_TIMEOUT_MS })
      : undefined;
    const regenerate = async () => {
      retried = await callReply(`${system}\n\n${STRICT_LINE}`);
      latest = retried;
      return retried.text;
    };
    // explaining their own selection may quote it back; the code block they are on counts as theirs too
    const ownCode = input.kind === 'explain' ? [input.context.selection, input.context.code].filter(Boolean).join('\n') : undefined;
    const out = await guardReply({ text: first.text, level: input.level, chatFn, regenerate, ownCode });
    text = out.text;
    guard = out.guard;
    if (guard === 'regenerated' && retried) chosen = retried;
  }

  res.locals.tutorModel = chosen.model;
  return res.json({
    ok: true,
    text,
    level: input.level,
    mode: input.mode,
    model: chosen.model,
    fallback: chosen.fallback,
    guard,
    quota: latest.quota || {},
  });
}

async function handleRoute(res, input, { apiKey, fetchImpl }) {
  const out = await groq.chat({
    models: models.route,
    messages: [
      { role: 'system', content: prompts.route },
      { role: 'user', content: JSON.stringify(input) },
    ],
    maxTokens: MAX_TOKENS_ROUTE,
    temperature: 0,
    responseFormat: { type: 'json_object' },
    fetchImpl,
    apiKey,
  });
  res.locals.tutorModel = out.model;

  let mode = 'tutor';
  let kind = 'followup';
  let confidence = 0;
  try {
    const m = typeof out.text === 'string' ? out.text.match(/\{[\s\S]*\}/) : null;
    const parsed = m ? JSON.parse(m[0]) : null;
    if (isObj(parsed) && MODES.includes(parsed.mode) && ROUTE_KINDS.includes(parsed.kind)) {
      mode = parsed.mode;
      kind = parsed.kind;
      const c = Number(parsed.confidence);
      confidence = Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0;
    }
  } catch {
    /* unparseable → defaults */
  }
  return res.json({ ok: true, mode, kind, confidence });
}

module.exports = { createTutorRouter, buildPrompt, trimCode, errorLine, INPUT_BUDGET_CHARS };
