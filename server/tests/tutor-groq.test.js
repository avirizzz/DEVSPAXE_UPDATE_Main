// Groq client: model fallback, rate limits, timeouts, quota headers, and
// that the API key never escapes into errors or logs. All fetches are fake.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { chat, parseDuration, ENDPOINT } = require('../tutor/groq');

const KEY = 'gsk_TEST_SECRET_KEY_do_not_leak_123';
const MODELS = ['m-big', 'm-mid', 'm-small'];
const MESSAGES = [{ role: 'user', content: 'hi' }];

const ok = (text, headers = {}) => ({ status: 200, headers, body: { choices: [{ message: { content: text } }] } });

// Each entry: a response spec, 'hang' (never resolves until aborted), or an Error to reject with.
function fakeFetch(script) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(opts.body) });
    const step = script[calls.length - 1];
    if (step === undefined) throw new Error('unexpected extra fetch');
    if (step === 'hang') {
      return new Promise((_, reject) => {
        opts.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    if (step instanceof Error) throw step;
    const body = typeof step.body === 'string' ? step.body : JSON.stringify(step.body ?? {});
    return new Response(body, { status: step.status, headers: step.headers || {} });
  };
  fn.calls = calls;
  return fn;
}

const run = (fetchImpl, extra = {}) => chat({ models: MODELS, messages: MESSAGES, maxTokens: 300, apiKey: KEY, fetchImpl, ...extra });

test('first model succeeds: text, no fallback, quota, request shape', async () => {
  const f = fakeFetch([ok('  Think about the base case.  ', { 'x-ratelimit-remaining-requests': '14399', 'x-ratelimit-remaining-tokens': '5800' })]);
  const out = await run(f, { temperature: 0.3, responseFormat: { type: 'json_object' } });
  assert.deepEqual(out, { text: 'Think about the base case.', model: 'm-big', fallback: false, quota: { remainingRequests: 14399, remainingTokens: 5800 } });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, ENDPOINT);
  assert.equal(f.calls[0].opts.method, 'POST');
  assert.equal(f.calls[0].opts.headers.Authorization, `Bearer ${KEY}`);
  assert.deepEqual(f.calls[0].body, { model: 'm-big', messages: MESSAGES, max_tokens: 300, temperature: 0.3, response_format: { type: 'json_object' } });
});

test('quota is empty when headers are missing or junk', async () => {
  const out = await run(fakeFetch([ok('x', { 'x-ratelimit-remaining-requests': 'abc' })]));
  assert.deepEqual(out.quota, {});
});

test('429 falls back to the next model', async () => {
  const f = fakeFetch([{ status: 429, headers: { 'retry-after': '5' } }, ok('hint')]);
  const out = await run(f);
  assert.equal(out.model, 'm-mid');
  assert.equal(out.fallback, true);
  assert.deepEqual(f.calls.map((c) => c.body.model), ['m-big', 'm-mid']);
});

test('503 falls back to the next model', async () => {
  const f = fakeFetch([{ status: 503 }, { status: 503 }, ok('hint')]);
  const out = await run(f);
  assert.equal(out.model, 'm-small');
  assert.equal(out.fallback, true);
});

test('all 429 -> rate_limited with the soonest retryAfterSec', async () => {
  const f = fakeFetch([
    { status: 429, headers: { 'retry-after': '30' } },
    { status: 429, headers: { 'x-ratelimit-reset-requests': '2m59.56s', 'x-ratelimit-reset-tokens': '7.66s' } },
    { status: 429, headers: { 'x-ratelimit-reset-tokens': '12.2s' } },
  ]);
  await assert.rejects(run(f), (err) => err.code === 'rate_limited' && err.retryAfterSec === 13);
  assert.equal(f.calls.length, 3);
});

test('all 429 without headers -> rate_limited with default retryAfterSec', async () => {
  const f = fakeFetch([{ status: 429 }, { status: 429 }, { status: 429 }]);
  await assert.rejects(run(f), (err) => err.code === 'rate_limited' && err.retryAfterSec === 60);
});

test('mix of 429 and 503 with no success -> upstream', async () => {
  const f = fakeFetch([{ status: 429 }, { status: 503 }, { status: 429 }]);
  await assert.rejects(run(f), (err) => err.code === 'upstream');
});

test('other HTTP errors fail immediately as upstream (no fallback)', async () => {
  const f = fakeFetch([{ status: 401, body: { error: { message: `Invalid API Key ${KEY}` } } }]);
  await assert.rejects(run(f), (err) => err.code === 'upstream' && err.status === 401 && !err.message.includes(KEY));
  assert.equal(f.calls.length, 1);
});

test('timeout aborts the attempt and throws upstream/timeout', async () => {
  const f = fakeFetch(['hang']);
  const t0 = Date.now();
  await assert.rejects(run(f, { timeoutMs: 40 }), (err) => err.code === 'upstream' && err.reason === 'timeout');
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(f.calls[0].opts.signal.aborted, true);
});

test('malformed success body -> upstream', async () => {
  await assert.rejects(run(fakeFetch([{ status: 200, body: 'not json' }])), (err) => err.code === 'upstream');
  await assert.rejects(run(fakeFetch([{ status: 200, body: { choices: [] } }])), (err) => err.code === 'upstream');
});

test('missing api key or models -> upstream without calling fetch', async () => {
  const f = fakeFetch([]);
  await assert.rejects(chat({ models: MODELS, messages: MESSAGES, fetchImpl: f }), (err) => err.code === 'upstream');
  await assert.rejects(chat({ models: [], messages: MESSAGES, apiKey: KEY, fetchImpl: f }), (err) => err.code === 'upstream');
  assert.equal(f.calls.length, 0);
});

test('strips a leading <think> block from reasoning models', async () => {
  const out = await run(fakeFetch([ok('<think>secret reasoning</think>\nWhat do you expect?')]));
  assert.equal(out.text, 'What do you expect?');
});

test('parseDuration handles Groq reset formats', () => {
  assert.equal(parseDuration('7.66s'), 7.66);
  assert.equal(parseDuration('120ms'), 0.12);
  assert.ok(Math.abs(parseDuration('2m59.56s') - 179.56) < 1e-9);
  assert.equal(parseDuration('1h'), 3600);
  assert.equal(parseDuration('12'), 12);
  assert.equal(parseDuration('soon'), null);
  assert.equal(parseDuration(null), null);
});

// --- secret handling -------------------------------------------------------
const methods = ['log', 'error', 'warn', 'info', 'debug', 'trace'];
const originals = {};
let logged = [];
afterEach(() => { for (const m of methods) if (originals[m]) console[m] = originals[m]; });
function spyConsole() {
  logged = [];
  for (const m of methods) { originals[m] = console[m]; console[m] = (...a) => logged.push(a); }
}
const leaks = (err) => {
  const own = Object.getOwnPropertyNames(err).map((k) => { try { return String(err[k]); } catch { return ''; } });
  return [err.message, err.stack, JSON.stringify(err), String(err.cause ?? ''), ...own].some((s) => s && s.includes(KEY));
};

test('the key never appears in errors or console output', async () => {
  spyConsole();
  const scenarios = [
    [{ status: 401, body: { error: { message: `bad key ${KEY}` } } }],
    [{ status: 500, body: `oops ${KEY}` }],
    [new Error(`connect failed with Authorization: Bearer ${KEY}`)],
    ['hang'],
    [{ status: 429 }, { status: 429 }, { status: 429 }],
    [{ status: 503 }, { status: 503 }, { status: 503 }],
  ];
  for (const script of scenarios) {
    let caught;
    try { await run(fakeFetch(script), { timeoutMs: 30 }); } catch (err) { caught = err; }
    assert.ok(caught, 'expected a failure');
    assert.equal(leaks(caught), false, `key leaked for ${JSON.stringify(script[0]?.status ?? String(script[0]))}`);
    assert.equal('cause' in caught, false);
  }
  // A model echoing the key back gets it redacted too.
  const out = await run(fakeFetch([ok(`your key is ${KEY}`)]));
  assert.equal(out.text.includes(KEY), false);
  assert.equal(JSON.stringify(logged).includes(KEY), false);
  assert.equal(logged.length, 0, 'groq client must not log');
});

// ─── Tools ─────────────────────────────────────────────────────────────────────

const TOOL = { name: 'open_note', description: 'Open a note.', parameters: { type: 'object', properties: { noteId: { type: 'string' } }, required: ['noteId'], additionalProperties: false } };
const toolOk = (calls, content = null) => ({ status: 200, body: { choices: [{ message: { content, tool_calls: calls } }] } });

test('tools and tool_choice are sent; tool_calls come back as raw-arg calls', async () => {
  const f = fakeFetch([toolOk([{ id: 'call_1', type: 'function', function: { name: 'open_note', arguments: '{"noteId":"n1"}' } }])]);
  const out = await run(f, { tools: [TOOL], toolChoice: 'auto' });
  assert.deepEqual(f.calls[0].body.tools, [{ type: 'function', function: TOOL }]);
  assert.equal(f.calls[0].body.tool_choice, 'auto');
  assert.deepEqual(out.toolCalls, [{ id: 'call_1', name: 'open_note', args: '{"noteId":"n1"}' }]);
  assert.equal(out.text, '');
  assert.equal(out.fallback, false);
});

test('without tools the request has no tools/tool_choice and the result no toolCalls', async () => {
  const f = fakeFetch([ok('hi')]);
  const out = await run(f, { toolChoice: 'auto' });
  assert.equal('tools' in f.calls[0].body, false);
  assert.equal('tool_choice' in f.calls[0].body, false);
  assert.equal('toolCalls' in out, false);
});

test('tools-unsupported 400 falls back to the next model, only when tools were sent', async () => {
  const bad = { status: 400, body: { error: { message: 'tool calling is not supported with this model', code: 'invalid_request_error' } } };
  const f = fakeFetch([bad, toolOk([], 'plain answer')]);
  const out = await run(f, { tools: [TOOL], toolChoice: 'auto' });
  assert.equal(out.model, 'm-mid');
  assert.equal(out.fallback, true);
  assert.equal(out.text, 'plain answer');

  await assert.rejects(run(fakeFetch([bad])), (e) => e.code === 'upstream' && e.status === 400);
  // A 400 unrelated to tools still fails fast with tools.
  const other = { status: 400, body: { error: { message: 'context length exceeded', code: 'context_length_exceeded' } } };
  await assert.rejects(run(fakeFetch([other]), { tools: [TOOL] }), (e) => e.code === 'upstream' && e.status === 400);
});

test('429 with tools falls back; no text and no tool calls is an error; key redacted in tool calls', async () => {
  const f = fakeFetch([{ status: 429, headers: { 'retry-after': '5' } }, toolOk([{ id: KEY, function: { name: 'open_note', arguments: { noteId: KEY } } }, { bogus: true }])]);
  const out = await run(f, { tools: [TOOL] });
  assert.equal(out.model, 'm-mid');
  assert.equal(out.toolCalls.length, 1);
  assert.equal(JSON.stringify(out).includes(KEY), false);
  assert.equal(out.toolCalls[0].args, '{"noteId":"[redacted]"}');
  await assert.rejects(run(fakeFetch([toolOk(undefined, null)]), { tools: [TOOL] }), (e) => e.code === 'upstream' && !e.message.includes(KEY));
});

test('json_validate_failed 400 falls back only in JSON mode; tool-ish 400 without tools fails fast', async () => {
  const bad = { status: 400, body: { error: { message: 'Failed to generate JSON.', code: 'json_validate_failed' } } };
  const out = await run(fakeFetch([bad, ok('{"mode":"tutor"}')]), { responseFormat: { type: 'json_object' } });
  assert.equal(out.model, 'm-mid');
  assert.equal(out.fallback, true);
  await assert.rejects(run(fakeFetch([bad])), (e) => e.code === 'upstream' && e.status === 400);
  const toolish = { status: 400, body: { error: { message: 'tool calling is not supported', code: 'tool_use_failed' } } };
  await assert.rejects(run(fakeFetch([toolish]), { responseFormat: { type: 'json_object' } }), (e) => e.status === 400);
});

test('gpt-oss models get reasoning_effort low; others do not', async () => {
  const f = fakeFetch([{ status: 404, body: {} }, ok('a')]);
  await chat({ models: ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'], messages: MESSAGES, apiKey: KEY, fetchImpl: f });
  assert.equal(f.calls[0].body.reasoning_effort, 'low');
  assert.equal('reasoning_effort' in f.calls[1].body, false);
});
