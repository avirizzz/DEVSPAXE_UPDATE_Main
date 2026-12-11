// Tutor phase 2 in the controller: the hint ladder, the AI, modes, the
// scripted debug, and saving into the note. The AI is faked through
// __setControllerDeps; nothing here touches the network.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  __resetTutorForTests, getTutorState, openTutor, closeTutor, takeRequests, reportSignal, registerAnchor,
  registerTutorNote, setSession, patchSession, setAiStatus, setMode, bumpSeq,
} from '../../src/lib/tutor/bus.js';
import {
  __setControllerDeps, requestHint, nextHintLevel, showSolution, canShowSolution, followUp, switchMode,
  startDesign, startReview, startDebugSession, debugAnswer, escalateDebug, endDebug, saveToNote,
  refreshAiStatus, handleUserText, runSkill, runRequest, aiRetrySeconds, FALLBACK_TEXT, AI_HINT_LIMIT_TEXT, PENDING_TEXT,
} from '../../src/lib/tutor/controller.js';
import { MODE_BLURBS } from '../../src/lib/tutor/modes.js';

const CODE = 'x = 1\nprint(y)\n';
const TRACE = 'Traceback (most recent call last):\n  File "main.py", line 2, in <module>\n    print(y)\nNameError: name \'y\' is not defined';
const sig = (over = {}) => ({
  language: 'python', error: TRACE, output: 'partial', exitCode: 1, stdin: '',
  testCases: [], testResults: {}, getCode: () => CODE, codeAtRun: CODE, ...over,
});
const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Notes about stacks.' }] }] };
const PID = 'b1:error:py-name';
const HINTS = [
  'Python does not know the name "y" at this point.',
  'It was never created, it is spelled differently elsewhere, or it is created later or in another scope.',
  'Where do you create "y", and is it spelled exactly the same here?',
];

let note; let calls; let reply; let clock;
function setup({ connected = true, readOnly = false, noteId = 'n1' } = {}) {
  note = { ledger: null, callouts: [], readOnly };
  registerTutorNote({
    noteId, getDoc: () => DOC, scrollEl: () => null,
    insertCallout: (json) => { if (note.readOnly) return false; note.callouts.push(json); return true; },
    getLedger: () => note.ledger,
    setLedger: (l) => { if (note.readOnly) return false; note.ledger = l; return true; },
  });
  registerAnchor('b1', { resolve: () => null, reveal: () => {} });
  calls = { ask: [], status: 0, route: [] };
  reply = (body) => ({ ok: true, text: `AI ${body.kind} L${body.level}`, level: body.level, mode: body.mode, model: 'm1', fallback: false, guard: 'ok', quota: { remainingRequests: 5 } });
  clock = 1_000_000;
  __setControllerDeps({
    now: () => clock,
    getStatus: async () => { calls.status += 1; return { connected }; },
    askTutor: async (body) => { calls.ask.push(body); return reply(body); },
    routeAI: async (text, flags) => { calls.route.push([text, flags]); return { ok: false, code: 'offline' }; },
  });
  openTutor();
}
const S = () => getTutorState().session;
const tutorMsgs = () => getTutorState().messages.filter((m) => m.role === 'tutor');
const last = () => tutorMsgs().at(-1);

beforeEach(() => { __resetTutorForTests(); });
afterEach(() => { __setControllerDeps(null); });

describe('bus session', () => {
  test('setSession starts over, patchSession merges, bad values are ignored', () => {
    setAiStatus({ connected: true, model: 'm' });
    setSession({ problemId: 'p', mode: 'examiner', level: 9, maxLevel: -2, fullAnswer: 'yes', bogus: 1 });
    assert.deepEqual([S().problemId, S().mode, S().level, S().maxLevel, S().fullAnswer, 'bogus' in S()], ['p', 'examiner', 6, 0, false, false]);
    patchSession({ mode: 'nope', level: 2.7 });
    assert.deepEqual([S().mode, S().level, S().problemId], ['examiner', 2, 'p']);
    setSession({});
    assert.deepEqual([S().problemId, S().mode, S().ai.connected, S().ai.model], [null, 'tutor', true, 'm']);
    assert.equal(setMode('reviewer'), true);
    assert.equal(setMode('boss'), false);
    assert.equal(S().mode, 'reviewer');
  });

  test('a note switch resets the session but keeps the AI status', () => {
    registerTutorNote({ noteId: 'a', getDoc: () => null });
    setSession({ problemId: 'p', level: 3 });
    setAiStatus({ connected: true, retryAt: 5 });
    registerTutorNote({ noteId: 'b', getDoc: () => null });
    assert.deepEqual([S().problemId, S().level, S().ai.connected, S().ai.retryAt], [null, 0, true, 5]);
  });
});

describe('the hint ladder', () => {
  test('levels 0-2 are local; level 3 goes to the AI with context; the ledger follows', async () => {
    setup();
    reportSignal('b1', sig());
    let r = await requestHint();
    assert.deepEqual([r.ok, r.level], [true, 0]);
    let m = last();
    assert.deepEqual([m.text, m.mode, m.level, m.source, m.problemId, m.kind], [HINTS[2], 'tutor', 0, 'local', PID, 'hint']);
    assert.deepEqual(getTutorState().overlay.target, { kind: 'code-line', blockId: 'b1', line: 2 });
    assert.deepEqual(getTutorState().overlay.hints, [HINTS[2]]);
    assert.equal(note.ledger.problems[PID].maxLevel, 0);
    assert.equal(calls.ask.length, 0);

    await nextHintLevel();
    assert.equal(last().text, HINTS[0]);
    await nextHintLevel();
    assert.equal(last().text, HINTS[1]);
    assert.deepEqual([S().level, S().maxLevel, note.ledger.problems[PID].maxLevel], [2, 2, 2]);
    assert.equal(calls.ask.length, 0);

    r = await nextHintLevel();
    assert.deepEqual([r.ok, r.level], [true, 3]);
    const [body] = calls.ask;
    assert.deepEqual([body.task, body.mode, body.kind, body.level, body.problemId], ['reply', 'tutor', 'hint', 3, PID]);
    assert.equal(body.context.code, CODE);
    assert.equal(body.context.error, TRACE);
    assert.equal(body.context.output, 'partial');
    assert.equal(body.context.language, 'python');
    assert.deepEqual(body.context.localHints, HINTS);
    assert.equal(body.context.noteExcerpt, 'Notes about stacks.');
    assert.ok(body.history.length <= 4 && body.history.length > 0);
    assert.ok(body.history.every((h) => h.text !== PENDING_TEXT));
    m = last();
    assert.deepEqual([m.text, m.level, m.source, m.model, m.guard, m.pending], ['AI hint L3', 3, 'ai', 'm1', 'ok', undefined]);
    assert.equal(tutorMsgs().filter((x) => x.pending).length, 0, 'the pending message was replaced');
    assert.deepEqual([S().level, S().maxLevel, note.ledger.problems[PID].maxLevel], [3, 3, 3]);
    assert.deepEqual([S().ai.connected, S().ai.model, S().ai.quota], [true, 'm1', { remainingRequests: 5 }]);
  });

  test('a failing test is a problem too, with its case in the context', async () => {
    setup();
    reportSignal('b1', sig({ error: '', testCases: [{ id: 't1', stdin: '3', expected: '9' }], testResults: { t1: { status: 'fail', actual: '6' } } }));
    const r = await requestHint();
    assert.equal(r.ok, true);
    assert.match(S().problemId, /^b1:test:t1$/);
    patchSession({ level: 3 });
    await requestHint();
    assert.match(calls.ask[0].context.failingTest, /Case 1 \(fail\)[\s\S]*Input:\n3[\s\S]*Expected:\n9[\s\S]*Got:\n6/);
  });

  test('without the AI the ladder stops at 2 and does not skip a level', async () => {
    setup({ connected: false });
    reportSignal('b1', sig());
    await requestHint();
    await nextHintLevel();
    await nextHintLevel();
    const r = await nextHintLevel();
    assert.deepEqual([r.ok, r.code], [false, 'not_connected']);
    assert.equal(last().text, AI_HINT_LIMIT_TEXT);
    assert.deepEqual([S().level, S().maxLevel], [2, 2]);
    assert.equal(calls.ask.length, 0);
  });

  test('no problem and no message: says so', async () => {
    setup();
    const r = await requestHint();
    assert.deepEqual([r.ok, r.code], [false, 'no_problem']);
  });

  test('a failed AI call leaves the level where it was', async () => {
    setup();
    reportSignal('b1', sig());
    reply = () => ({ ok: false, code: 'upstream' });
    await requestHint();
    patchSession({ level: 2, maxLevel: 2 });
    const r = await nextHintLevel();
    assert.deepEqual([r.ok, r.code], [false, 'upstream']);
    assert.equal(last().error, 'upstream');
    assert.deepEqual([S().level, S().maxLevel], [2, 2]);
    assert.equal(note.ledger.problems[PID].maxLevel, 0);
  });

  test('a read-only note still climbs in the session', async () => {
    setup({ readOnly: true });
    reportSignal('b1', sig());
    await requestHint();
    await nextHintLevel();
    assert.deepEqual([S().level, S().maxLevel, note.ledger], [1, 1, null]);
  });

  test('the AI level is never above the one asked for', async () => {
    setup();
    reportSignal('b1', sig());
    reply = (b) => ({ ok: true, text: 'x', level: 6, mode: b.mode });
    await requestHint();
    patchSession({ level: 3 });
    const r = await requestHint();
    assert.equal(r.level, 3);
    assert.equal(last().fullAnswer, undefined);
  });
});

describe('the solution', () => {
  test('locked below level 5; at 5 it asks for kind solution level 6 and records fullAnswer', async () => {
    setup();
    reportSignal('b1', sig());
    await requestHint();
    let r = await showSolution();
    assert.deepEqual([r.ok, r.code], [false, 'locked']);
    assert.equal(canShowSolution(), false);
    assert.equal(calls.ask.length, 0);
    for (let i = 0; i < 5; i += 1) await nextHintLevel();
    assert.deepEqual([S().level, S().maxLevel], [5, 5]);
    r = await nextHintLevel();
    assert.equal(r.code, 'last_level', 'hints cap at 5');
    assert.equal(canShowSolution(), true);
    r = await showSolution();
    assert.equal(r.ok, true);
    const body = calls.ask.at(-1);
    assert.deepEqual([body.kind, body.level], ['solution', 6]);
    assert.deepEqual([last().level, last().fullAnswer], [6, true]);
    assert.deepEqual([S().fullAnswer, S().maxLevel], [true, 6]);
    assert.deepEqual([note.ledger.problems[PID].fullAnswer, note.ledger.problems[PID].maxLevel], [true, 6]);
  });

  test('a ledger that already reached 5 unlocks it for the same problem', async () => {
    setup();
    note.ledger = { v: 1, problems: { [PID]: { maxLevel: 5, mode: 'tutor', fullAnswer: false, updatedAt: '2026-01-01T00:00:00.000Z' } } };
    reportSignal('b1', sig());
    await requestHint();
    assert.deepEqual([S().level, S().maxLevel], [0, 5]);
    assert.equal((await showSolution()).ok, true);
  });

  test('a downgraded reply does not count as the full answer', async () => {
    setup();
    reportSignal('b1', sig());
    await requestHint();
    patchSession({ maxLevel: 5 });
    reply = () => ({ ok: true, text: 'not the code', level: 5 });
    await showSolution();
    assert.equal(S().fullAnswer, false);
    assert.equal(last().fullAnswer, undefined);
  });
});

describe('AI errors and staleness', () => {
  test('rate_limited: busy message, retryAt, no call until it passes', async () => {
    setup();
    reportSignal('b1', sig());
    await requestHint();
    patchSession({ level: 3 });
    reply = () => ({ ok: false, code: 'rate_limited', retryAfterSec: 20 });
    let r = await requestHint();
    assert.equal(r.code, 'rate_limited');
    assert.equal(last().text, 'The AI is busy (free-tier limit). Try again in 20s.');
    assert.equal(S().ai.retryAt, clock + 20_000);
    clock += 5000;
    assert.equal(aiRetrySeconds(), 15);
    r = await requestHint();
    assert.equal(r.code, 'rate_limited');
    assert.match(last().text, /in 15s/);
    assert.equal(calls.ask.length, 1, 'not asked while waiting');
    clock += 16_000;
    reply = (b) => ({ ok: true, text: 'ok', level: b.level });
    assert.equal((await requestHint()).ok, true);
    assert.equal(S().ai.retryAt, null);
  });

  test('not_connected marks the AI as not connected', async () => {
    setup();
    reportSignal('b1', sig());
    reply = () => ({ ok: false, code: 'not_connected' });
    patchSession({ problemId: PID, level: 3, blockId: 'b1', skill: 'error' });
    await requestHint();
    assert.equal(S().ai.connected, false);
    assert.equal(last().error, 'not_connected');
  });

  test('askTutor throwing is handled as offline', async () => {
    setup();
    __setControllerDeps({ askTutor: async () => { throw new Error('boom'); } });
    reportSignal('b1', sig());
    patchSession({ problemId: PID, level: 3, blockId: 'b1', skill: 'error' });
    const r = await requestHint();
    assert.equal(r.code, 'offline');
  });

  test('closing mid-request drops the reply and replaces the pending message', async () => {
    setup();
    reportSignal('b1', sig());
    patchSession({ problemId: PID, level: 3, blockId: 'b1', skill: 'error' });
    const p = requestHint();
    await Promise.resolve(); await Promise.resolve();
    closeTutor();
    assert.equal(await p, null);
    assert.equal(tutorMsgs().some((m) => m.pending), false);
    assert.match(last().text, /dropped/);
    assert.equal(note.ledger, null, 'nothing recorded');
  });

  test('a note switch mid-request writes nothing to either note', async () => {
    setup();
    reportSignal('b1', sig());
    patchSession({ problemId: PID, level: 3, blockId: 'b1', skill: 'error' });
    let release;
    __setControllerDeps({ askTutor: () => new Promise((res) => { release = res; }) });
    const p = requestHint();
    await new Promise((r) => setTimeout(r, 0));
    const first = note;
    setup({ noteId: 'n2' });
    release({ ok: true, text: 'late', level: 3 });
    assert.equal(await p, null);
    // the thread outlives the note: the late answer is not shown, its pending message says it was dropped
    const msgs = getTutorState().messages;
    assert.ok(msgs.every((m) => m.text !== 'late' && !m.pending));
    assert.equal(msgs.filter((m) => m.error === 'dropped').length, 1);
    assert.equal(first.ledger, null);
    bumpSeq();
  });

  test('a second request for the same problem while one is in flight is ignored', async () => {
    setup();
    reportSignal('b1', sig());
    patchSession({ problemId: PID, level: 3, blockId: 'b1', skill: 'error' });
    const [a, b] = await Promise.all([requestHint(), requestHint()]);
    assert.equal(calls.ask.length, 1);
    assert.deepEqual([a.ok, b.code], [true, 'in_flight']);
  });

  test('refreshAiStatus records the answer; a throwing getStatus is not connected', async () => {
    setup();
    assert.deepEqual(await refreshAiStatus(), { connected: true });
    assert.equal(S().ai.connected, true);
    __setControllerDeps({ getStatus: async () => { throw new Error('x'); } });
    assert.deepEqual(await refreshAiStatus(), { connected: false, error: 'offline' });
    assert.equal(S().ai.connected, false);
  });
});

describe('typed messages and requests', () => {
  test('commands dispatch: /hint, /design, /review, /quiz', async () => {
    setup();
    reportSignal('b1', sig());
    let r = await handleUserText('/hint');
    assert.deepEqual([r.skill, r.ok, r.level], ['hint', true, 0]);
    r = await handleUserText('/design what about scaling?');
    assert.equal(r.skill, 'design');
    assert.deepEqual([S().mode, S().problemId], ['examiner', 'note:examiner']);
    let body = calls.ask.at(-1);
    assert.deepEqual([body.kind, body.mode, body.message], ['design', 'examiner', 'what about scaling?']);
    r = await handleUserText('/review');
    assert.equal(r.skill, 'review');
    body = calls.ask.at(-1);
    assert.deepEqual([body.kind, body.mode, body.context.code, body.problemId], ['review', 'reviewer', CODE, 'b1:reviewer']);
    r = await handleUserText('/quiz');
    assert.equal(r.skill, 'quiz');
  });

  test('an unsure message goes to the AI when connected (hint, then follow-up)', async () => {
    setup();
    await handleUserText('qwzx plorb');
    assert.equal(calls.route.length, 0, 'the AI router is not asked');
    assert.equal(calls.ask[0].kind, 'hint');
    assert.equal(calls.ask[0].message, 'qwzx plorb');
    assert.ok(calls.ask[0].history.every((h) => h.text !== 'qwzx plorb'), 'the message is not repeated in history');
    await handleUserText('blorp again');
    assert.equal(calls.ask[1].kind, 'followup');
    assert.equal(calls.ask[1].problemId, calls.ask[0].problemId);
  });

  test('the mode never changes behind the student: an unsure message is a conversation in the current mode', async () => {
    setup();
    __setControllerDeps({ routeAI: async () => { throw new Error('the AI router must not be asked'); } });
    const r = await handleUserText('qwzx plorb');
    assert.equal(r.skill, 'hint');
    assert.deepEqual([calls.ask.length, calls.ask[0].mode, S().mode], [1, 'tutor', 'tutor']);
  });

  test('not connected: the fallback, and the AI router is not asked', async () => {
    setup({ connected: false });
    const r = await handleUserText('qwzx plorb');
    assert.equal(r.skill, 'fallback');
    assert.equal(last().text, FALLBACK_TEXT);
    assert.equal(calls.route.length, 0);
  });

  test('runSkill and bus requests handle hint, debug, design and review', async () => {
    setup();
    reportSignal('b1', sig());
    for (const skill of ['hint', 'debug', 'design', 'review']) {
      const r = await runSkill(skill, { blockId: 'b1' });
      assert.ok(r, skill);
      assert.equal(r.skill, skill);
    }
    openTutor({ skill: 'debug', blockId: 'b1' });
    const [req] = takeRequests();
    assert.equal((await runRequest(req)).skill, 'debug');
  });

  test('design and review explain that they need the AI; review needs code', async () => {
    setup({ connected: false });
    let r = await startDesign('my design');
    assert.equal(r.code, 'not_connected');
    assert.match(last().text, /Examiner mode needs the AI/);
    r = await startReview();
    assert.equal(r.code, 'no_code');
    reportSignal('b1', sig());
    r = await startReview({ blockId: 'b1' });
    assert.equal(r.code, 'not_connected');
    assert.equal(calls.ask.length, 0);
  });
});

describe('follow-ups and modes', () => {
  test('followUp keeps the message mode, level and problem; level 6 is asked as 5', async () => {
    setup();
    reportSignal('b1', sig());
    patchSession({ problemId: PID, level: 3, blockId: 'b1', skill: 'error' });
    await requestHint();
    const target = last();
    patchSession({ level: 0, mode: 'reviewer' });
    await followUp(target.id, 'why there?');
    const body = calls.ask.at(-1);
    assert.deepEqual([body.kind, body.mode, body.level, body.problemId, body.message], ['followup', 'tutor', 3, PID, 'why there?']);
    const user = getTutorState().messages.filter((m) => m.role === 'user').at(-1);
    assert.equal(user.replyTo, target.id);
    patchSession({ maxLevel: 5, mode: 'tutor' });
    await showSolution();
    await followUp(last().id, 'and this?');
    assert.deepEqual([calls.ask.at(-1).kind, calls.ask.at(-1).level], ['followup', 5]);
    assert.equal(await followUp('missing', 'x'), null);
    assert.equal(await followUp(target.id, '   '), null);
  });

  test('followUp without the AI says it needs it', async () => {
    setup({ connected: false });
    reportSignal('b1', sig());
    await requestHint();
    const r = await followUp(last().id, 'why?');
    assert.equal(r.code, 'not_connected');
    assert.equal(calls.ask.length, 0);
  });

  test('switchMode changes only the mode: nothing is posted and the conversation carries on', () => {
    setup();
    setSession({ problemId: 'p1', mode: 'tutor', kind: 'hint', level: 2 });
    const n = getTutorState().messages.length;
    assert.equal(switchMode('boss'), false);
    assert.equal(switchMode('examiner'), true);
    assert.deepEqual([S().mode, S().problemId, S().level], ['examiner', 'p1', 2]);
    switchMode('examiner');
    switchMode('reviewer');
    switchMode('tutor');
    assert.deepEqual([S().mode, S().problemId], ['tutor', 'p1']);
    assert.equal(getTutorState().messages.length, n, 'no mode messages');
  });
});

describe('the scripted debug', () => {
  test('start, answer, point at the target, escalate with the answers', async () => {
    setup();
    reportSignal('b1', sig());
    let r = startDebugSession({ blockId: 'b1' });
    assert.equal(r.ok, true);
    assert.equal(S().debug.session.step, 0);
    assert.equal(S().kind, 'debug');
    assert.equal(S().problemId, PID);
    assert.deepEqual(getTutorState().overlay.target, { kind: 'block', blockId: 'b1' });
    assert.equal(getTutorState().overlay.hints[0], last().text);

    r = await escalateDebug();
    assert.equal(r.code, 'not_yet');

    // typed text goes to the running debug
    await handleUserText('it should print 1');
    assert.equal(S().debug.session.step, 1);
    debugAnswer('it crashed with an error');
    debugAnswer('NameError on y');
    assert.equal(S().debug.session.step, 3);
    assert.equal(S().debug.canEscalate, true);
    debugAnswer('every time I run it');
    assert.deepEqual(getTutorState().overlay.target, { kind: 'code-line', blockId: 'b1', line: 2 });

    r = await escalateDebug();
    assert.equal(r.ok, true);
    const body = calls.ask.at(-1);
    assert.equal(body.kind, 'debug');
    assert.deepEqual(body.context.debugAnswers.map((a) => a.step), ['expected', 'actual', 'log', 'reproduce']);
    assert.equal(body.context.code, CODE);

    endDebug();
    assert.equal(S().debug, null);
    await handleUserText('qwzx plorb');
    assert.notEqual(calls.ask.at(-1).kind, 'debug', 'typed text is routed again');
  });

  test('no block to debug; a non-answer is asked again', () => {
    setup();
    assert.equal(startDebugSession().code, 'no_signal');
    assert.equal(debugAnswer('x'), null);
    reportSignal('b1', sig());
    startDebugSession();
    debugAnswer('idk');
    assert.equal(S().debug.session.step, 0);
  });
});

describe('saveToNote', () => {
  test('inserts a callout from the message and marks it saved, once', async () => {
    setup();
    reportSignal('b1', sig());
    await requestHint();
    const m = last();
    assert.equal(saveToNote(m.id), true);
    assert.equal(note.callouts.length, 1);
    const json = note.callouts[0];
    assert.equal(json.type, 'tutorCallout');
    assert.deepEqual([json.attrs.mode, json.attrs.level, json.attrs.problemId, json.attrs.source, json.attrs.fullAnswer], ['tutor', 0, PID, 'local', false]);
    assert.equal(last().saved, true);
    assert.equal(saveToNote(m.id), true);
    assert.equal(note.callouts.length, 1, 'not saved twice');
  });

  test('refuses pending, failed, user and unknown messages, and a note that will not take it', async () => {
    setup();
    reportSignal('b1', sig());
    patchSession({ problemId: PID, level: 3, blockId: 'b1', skill: 'error' });
    reply = () => ({ ok: false, code: 'upstream' });
    await requestHint();
    assert.equal(saveToNote(last().id), false);
    const user = getTutorState().messages.find((x) => x.role === 'user') ?? (await handleUserText('/hint'), getTutorState().messages.find((x) => x.role === 'user'));
    assert.equal(saveToNote(user.id), false);
    assert.equal(saveToNote('nope'), false);
    reply = (b) => ({ ok: true, text: 'ok', level: b.level, model: 'm1' });
    await requestHint();
    note.readOnly = true;
    assert.equal(saveToNote(last().id), false);
    assert.equal(last().saved, undefined);
    note.readOnly = false;
    assert.equal(saveToNote(last().id), true);
    assert.deepEqual([note.callouts[0].attrs.source, note.callouts[0].attrs.model], ['ai', 'm1']);
  });
});
