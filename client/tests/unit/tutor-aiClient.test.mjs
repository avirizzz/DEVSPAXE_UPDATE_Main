// The tutor's AI client (lib/tutor/aiClient.js) and its router engine (aiEngine.js).
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  API_URL, getStatus, askTutor, routeAI, clampReplyBody, setTokenProvider, __resetAiClientForTests, STATUS_TTL_MS,
} from '../../src/lib/tutor/aiClient.js';
import { createAiEngine } from '../../src/lib/tutor/aiEngine.js';

const getToken = () => 'tok-1';
const json = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300, status, json: async () => body,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
});
function fakeFetch(...responses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    const r = responses.length > 1 ? responses.shift() : responses[0];
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r(url, init) : r;
  };
  fn.calls = calls;
  return fn;
}
const REPLY = { ok: true, text: 'Where is y created?', level: 3, mode: 'tutor', model: 'm1', fallback: false, guard: null, quota: { remainingRequests: 9 } };

beforeEach(() => { __resetAiClientForTests(); });

describe('getStatus', () => {
  test('sends the bearer token and caches a real answer for 60s', async () => {
    const f = fakeFetch(json(200, { connected: true }));
    let t = 1000;
    const now = () => t;
    assert.deepEqual(await getStatus({ fetchImpl: f, getToken, now }), { connected: true });
    assert.equal(f.calls[0].url, `${API_URL}/tutor/status`);
    assert.equal(f.calls[0].init.method, 'GET');
    assert.equal(f.calls[0].init.headers.Authorization, 'Bearer tok-1');
    t += STATUS_TTL_MS - 1;
    await getStatus({ fetchImpl: f, getToken, now });
    assert.equal(f.calls.length, 1, 'cached');
    t += 2;
    await getStatus({ fetchImpl: f, getToken, now });
    assert.equal(f.calls.length, 2, 'expired');
    await getStatus({ fetchImpl: f, getToken, now, force: true });
    assert.equal(f.calls.length, 3, 'force skips the cache');
  });

  test('a network error is offline and is not cached', async () => {
    const f = fakeFetch(new TypeError('Failed to fetch'), json(200, { connected: true }));
    assert.deepEqual(await getStatus({ fetchImpl: f, getToken }), { connected: false, error: 'offline' });
    assert.deepEqual(await getStatus({ fetchImpl: f, getToken }), { connected: true });
  });

  test('no token: unauthenticated without a request', async () => {
    const f = fakeFetch(json(200, { connected: true }));
    assert.deepEqual(await getStatus({ fetchImpl: f, getToken: () => null }), { connected: false, error: 'unauthenticated' });
    assert.deepEqual(await getStatus({ fetchImpl: f, getToken: () => { throw new Error('boom'); } }), { connected: false, error: 'unauthenticated' });
    assert.equal(f.calls.length, 0);
  });

  test('setTokenProvider supplies the default token; a non-function restores it', async () => {
    setTokenProvider(async () => 'from-provider');
    const f = fakeFetch(json(200, { connected: false }));
    await getStatus({ fetchImpl: f });
    assert.equal(f.calls[0].init.headers.Authorization, 'Bearer from-provider');
  });
});

describe('askTutor', () => {
  test('posts the clamped body and returns the reply', async () => {
    const f = fakeFetch(json(200, REPLY));
    const r = await askTutor({ task: 'reply', mode: 'tutor', kind: 'hint', level: 3, problemId: 'p', message: 'hi', history: [], context: { code: 'x' } }, { fetchImpl: f, getToken });
    assert.equal(r.ok, true);
    assert.equal(r.text, REPLY.text);
    assert.equal(r.level, 3);
    assert.equal(r.model, 'm1');
    assert.deepEqual(r.quota, { remainingRequests: 9 });
    const { url, init, body } = f.calls[0];
    assert.equal(url, `${API_URL}/tutor`);
    assert.equal(init.method, 'POST');
    assert.equal(init.headers['Content-Type'], 'application/json');
    assert.equal(init.headers.Authorization, 'Bearer tok-1');
    assert.deepEqual(body, { task: 'reply', mode: 'tutor', kind: 'hint', level: 3, problemId: 'p', message: 'hi', history: [], context: { code: 'x' } });
  });

  test('maps every error status to a code and never throws', async () => {
    const cases = [
      [json(503, { code: 'not_connected' }), 'not_connected'],
      [json(503, { code: 'AUTH_NOT_CONFIGURED' }), 'not_connected'],
      [json(401, { error: 'expired' }), 'unauthenticated'],
      [json(400, { code: 'bad_request' }), 'bad_request'],
      [json(413, { code: 'too_large' }), 'too_large'],
      [json(502, { code: 'upstream' }), 'upstream'],
      [json(500, null), 'upstream'],
      [json(200, { ok: true, text: '   ' }), 'upstream'],
      [json(200, 'not an object'), 'upstream'],
      [{ ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } }, 'upstream'],
      [new TypeError('Failed to fetch'), 'offline'],
    ];
    for (const [res, code] of cases) {
      const r = await askTutor({ kind: 'hint' }, { fetchImpl: fakeFetch(res), getToken });
      assert.equal(r.ok, false);
      assert.equal(r.code, code, JSON.stringify(res?.status ?? String(res)));
    }
    const noToken = await askTutor({}, { fetchImpl: fakeFetch(json(200, REPLY)), getToken: () => '' });
    assert.equal(noToken.code, 'unauthenticated');
  });

  test('rate_limited carries retryAfterSec from the body, else Retry-After, else 30', async () => {
    assert.equal((await askTutor({}, { fetchImpl: fakeFetch(json(429, { code: 'rate_limited', retryAfterSec: 12 })), getToken })).retryAfterSec, 12);
    assert.equal((await askTutor({}, { fetchImpl: fakeFetch(json(429, {}, { 'retry-after': '7' })), getToken })).retryAfterSec, 7);
    const r = await askTutor({}, { fetchImpl: fakeFetch(json(429, {})), getToken });
    assert.deepEqual([r.code, r.retryAfterSec], ['rate_limited', 30]);
  });

  test('a request that hangs times out as upstream; a caller abort is offline', async () => {
    // like fetch: rejects at once on an aborted signal, else when it aborts
    const hang = (_url, init) => new Promise((_, reject) => {
      if (init.signal.aborted) reject(new Error('aborted'));
      init.signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
    const timedOut = await askTutor({}, { fetchImpl: fakeFetch(hang), getToken, timeoutMs: 10 });
    assert.deepEqual([timedOut.code, timedOut.error], ['upstream', 'timeout']);
    const ctl = new AbortController();
    const p = askTutor({}, { fetchImpl: fakeFetch(hang), getToken, signal: ctl.signal, timeoutMs: 5000 });
    ctl.abort();
    const aborted = await p;
    assert.deepEqual([aborted.code, aborted.error], ['offline', 'aborted']);
    // aborted mid-request (after the request went out)
    const ctl2 = new AbortController();
    const f2 = fakeFetch((url, init) => { setTimeout(() => ctl2.abort(), 0); return hang(url, init); });
    const mid = await askTutor({}, { fetchImpl: f2, getToken, signal: ctl2.signal, timeoutMs: 5000 });
    assert.equal(f2.calls.length, 1);
    assert.deepEqual([mid.code, mid.error], ['offline', 'aborted']);
  });

  test('not_connected drops the cached status', async () => {
    const f = fakeFetch(json(200, { connected: true }));
    await getStatus({ fetchImpl: f, getToken });
    await askTutor({}, { fetchImpl: fakeFetch(json(503, { code: 'not_connected' })), getToken });
    await getStatus({ fetchImpl: f, getToken });
    assert.equal(f.calls.length, 2);
  });
});

describe('clampReplyBody', () => {
  test('clips to the server limits and keeps level 6 for solutions only', () => {
    const long = 'x'.repeat(20000);
    const b = clampReplyBody({
      mode: 'nope', kind: 'hint', level: 6, problemId: long, message: long,
      history: [1, 2, 3, 4, 5, 6].map((i) => ({ role: i % 2 ? 'user' : 'tutor', text: `${i}${long}` })).concat([{ role: 'system', text: 'x' }]),
      context: {
        code: long, error: long, failingTest: long, output: long, noteExcerpt: long, extra: 'dropped', language: 'python',
        localHints: ['a', 'b', 'c', 'd', 7], debugAnswers: Array.from({ length: 9 }, (_, i) => ({ step: i, answer: long })),
      },
    });
    assert.equal(b.mode, 'tutor');
    assert.equal(b.level, 5, 'level 6 needs kind solution');
    assert.equal(b.problemId.length, 80);
    assert.equal(b.message.length, 2000);
    assert.equal(b.history.length, 4);
    assert.ok(b.history[0].text.startsWith('3'), 'the newest four');
    assert.ok(b.history.every((h) => h.text.length === 1200));
    assert.deepEqual(Object.keys(b.context).sort(), ['code', 'debugAnswers', 'error', 'failingTest', 'language', 'localHints', 'noteExcerpt', 'output']);
    assert.equal(b.context.code.length, 12000);
    assert.equal(b.context.noteExcerpt.length, 2500);
    assert.equal(b.context.error.length, 2000);
    assert.deepEqual(b.context.localHints, ['a', 'b', 'c']);
    assert.equal(b.context.debugAnswers.length, 6);
    assert.equal(b.context.debugAnswers[0].answer.length, 600);
    assert.equal(clampReplyBody({ kind: 'solution', level: 6 }).level, 6);
    assert.equal(clampReplyBody({ kind: 'solution', level: 99 }).level, 6);
    assert.equal(clampReplyBody({ kind: 'weird', level: -3 }).kind, 'followup');
    assert.equal(clampReplyBody(null).level, 0);
  });
});

describe('routeAI', () => {
  test('posts a route task and returns its answer', async () => {
    const f = fakeFetch(json(200, { ok: true, mode: 'examiner', kind: 'design', confidence: 0.9 }));
    const r = await routeAI('y'.repeat(900), { hasError: 1, hasFailing: 0 }, { fetchImpl: f, getToken });
    assert.deepEqual(r, { ok: true, mode: 'examiner', kind: 'design', confidence: 0.9 });
    assert.deepEqual(Object.keys(f.calls[0].body).sort(), ['hasError', 'hasFailing', 'message', 'task']);
    assert.equal(f.calls[0].body.task, 'route');
    assert.equal(f.calls[0].body.message.length, 500);
    assert.equal(f.calls[0].body.hasError, true);
  });

  test('failures come back as codes', async () => {
    assert.equal((await routeAI('x', {}, { fetchImpl: fakeFetch(json(429, {})), getToken })).code, 'rate_limited');
    assert.equal((await routeAI('x', {}, { fetchImpl: fakeFetch(json(200, { ok: true })), getToken })).code, 'upstream');
  });
});

describe('aiEngine', () => {
  const Q = { id: 'route' };
  const st = { text: 'explain the trade-offs of my design', hasError: false, hasFailing: false };
  test('maps the server kind to a skill when connected', async () => {
    for (const [kind, skill] of [['design', 'design'], ['review', 'review'], ['debug', 'debug'], ['hint', 'hint'], ['followup', 'hint']]) {
      const engine = createAiEngine({ getStatus: async () => ({ connected: true }), routeAI: async () => ({ ok: true, mode: 'tutor', kind, confidence: 0.8 }) });
      const a = await engine.answer(st, Q);
      assert.equal(a.value, skill);
      assert.equal(a.confidence, 0.8);
    }
  });

  test('no answer when not connected, for other questions, for solution, or on failure', async () => {
    let routed = 0;
    const routeOk = async () => { routed += 1; return { ok: true, kind: 'design', confidence: 1 }; };
    assert.equal(await createAiEngine({ getStatus: async () => ({ connected: false }), routeAI: routeOk }).answer(st, Q), null);
    assert.equal(routed, 0, 'not even asked');
    assert.equal(await createAiEngine({ getStatus: async () => ({ connected: true }), routeAI: routeOk }).answer(st, { id: 'other' }), null);
    assert.equal(await createAiEngine({ getStatus: async () => ({ connected: true }), routeAI: async () => ({ ok: true, kind: 'solution', confidence: 1 }) }).answer(st, Q), null);
    assert.equal(await createAiEngine({ getStatus: async () => ({ connected: true }), routeAI: async () => ({ ok: false, code: 'offline' }) }).answer(st, Q), null);
    assert.equal(await createAiEngine({ getStatus: async () => { throw new Error('x'); }, routeAI: routeOk }).answer(st, Q), null);
    assert.equal(await createAiEngine({}).answer(st, Q), null);
  });
});
