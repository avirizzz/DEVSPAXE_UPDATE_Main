// The tutor's controller (lib/tutor/controller.js): skills run against the bus.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  __resetTutorForTests, getTutorState, openTutor, closeTutor, takeRequests, reportSignal,
  registerAnchor, registerTutorNote, bumpSeq, registerTutorApp, setSession, setTutorSelection, clearTutorSelection,
} from '../../src/lib/tutor/bus.js';
import {
  __setControllerDeps, runChoice, switchMode,
  runRequest, runSkill, handleUserText, pointAt, startQuiz, answerQuiz, nextQuestion, endQuiz, pickSignal, FALLBACK_TEXT,
} from '../../src/lib/tutor/controller.js';

const CODE = 'x = 1\nprint(y)\n';
const TRACE = 'Traceback (most recent call last):\n  File "main.py", line 2, in <module>\n    print(y)\nNameError: name \'y\' is not defined';
const sig = (over = {}) => ({
  language: 'python', error: TRACE, output: '', exitCode: 1, stdin: '',
  testCases: [], testResults: {}, getCode: () => CODE, codeAtRun: CODE, ...over,
});
const t = (text, bold) => ({ type: 'text', text, ...(bold ? { marks: [{ type: 'bold' }] } : {}) });
const DOC = { type: 'doc', content: [
  { type: 'paragraph', content: [t('A '), t('stack', true), t(' is a LIFO structure.')] },
  { type: 'paragraph', content: [t('A '), t('queue', true), t(' is a FIFO structure.')] },
] };

let reveals;
function setup({ doc = DOC } = {}) {
  registerTutorNote({ noteId: 'n1', getDoc: () => doc, scrollEl: () => null });
  reveals = [];
  const anchor = (key) => ({ resolve: () => null, reveal: (target) => reveals.push([key, target]) });
  registerAnchor('b1', anchor('b1'));
  registerAnchor('note', anchor('note'));
}
const tutorMessages = () => getTutorState().messages.filter((m) => m.role === 'tutor');

beforeEach(() => { __resetTutorForTests(); });

describe('requests and skills', () => {
  test('openTutor(req) → takeRequests → runRequest pushes a message and pins an overlay', async () => {
    setup();
    reportSignal('b1', sig());
    openTutor({ skill: 'error', blockId: 'b1' });
    const reqs = takeRequests();
    assert.equal(reqs.length, 1);
    const result = await runRequest(reqs[0]);
    assert.equal(result.ok, true);
    const [msg] = tutorMessages();
    assert.equal(msg.text, result.title);
    assert.equal(msg.result.skill, 'error');
    const { overlay } = getTutorState();
    assert.equal(overlay.id, msg.id);
    assert.deepEqual(overlay.target, { kind: 'code-line', blockId: 'b1', line: 2 });
    assert.equal(overlay.level, 0);
    assert.deepEqual(overlay.hints, result.hints);
    assert.deepEqual(reveals, [['b1', overlay.target]]);
    assert.equal(getTutorState().requests.length, 0);
  });

  test('crashed test goes down the error path', async () => {
    setup();
    reportSignal('b1', sig({ error: '', testCases: [{ id: 't1', stdin: '', expected: '1' }], testResults: { t1: { status: 'error', error: TRACE } } }));
    openTutor();
    const r = await runSkill('test', { blockId: 'b1', testId: 't1' });
    assert.equal(r.meta.crashed, true);
    assert.match(r.title, /^Case 1 crashed/);
    assert.deepEqual(getTutorState().overlay.target, { kind: 'code-line', blockId: 'b1', line: 2 });
  });

  test('nothing to explain: ok false message with suggestions, no overlay', async () => {
    setup();
    openTutor();
    const r = await runSkill('error');
    assert.equal(r.ok, false);
    const [msg] = tutorMessages();
    assert.deepEqual(msg.suggestions, ['quiz']);
    assert.equal(getTutorState().overlay, null);
    assert.equal(await runSkill('bogus'), null);
  });

  test('pickSignal: the given block when it qualifies, else the most recent that does', () => {
    const fail = { testCases: [{ id: 'a' }], testResults: { a: { status: 'fail' } } };
    const signals = {
      old: { blockId: 'old', error: 'E', at: 1 },
      new: { blockId: 'new', error: 'E', at: 5 },
      clean: { blockId: 'clean', error: '', at: 9 },
      tests: { blockId: 'tests', ...fail, at: 2 },
    };
    assert.equal(pickSignal(signals, 'error', 'old').blockId, 'old');
    assert.equal(pickSignal(signals, 'error', 'clean').blockId, 'new');
    assert.equal(pickSignal(signals, 'error').blockId, 'new');
    assert.equal(pickSignal(signals, 'test', 'new').blockId, 'tests');
    assert.equal(pickSignal({ clean: signals.clean }, 'error'), null);
    assert.equal(pickSignal(null, 'test'), null);
    assert.equal(pickSignal(signals, 'quiz'), null);
  });

  test('pointAt: a throwing anchor still pins the overlay; no target pins nothing', () => {
    registerAnchor('b9', { resolve: () => null, reveal: () => { throw new Error('boom'); } });
    const orig = console.error;
    console.error = () => {};
    try {
      pointAt({ title: 'T', hints: ['h'], target: { kind: 'block', blockId: 'b9' } }, 'o1');
    } finally { console.error = orig; }
    assert.equal(getTutorState().overlay.id, 'o1');
    pointAt({ title: 'T', hints: ['h'], target: null }, 'o2');
    assert.equal(getTutorState().overlay.id, 'o1');
  });
});

describe('typed messages', () => {
  test('gibberish gets the fallback message with suggestions', async () => {
    setup();
    openTutor();
    const r = await handleUserText('qwzx plorb');
    assert.equal(r.skill, 'fallback');
    const msgs = getTutorState().messages;
    assert.deepEqual(msgs.map((m) => m.role), ['user', 'tutor']);
    assert.equal(msgs[1].text, FALLBACK_TEXT);
    assert.ok(msgs[1].suggestions.includes('quiz'));
  });

  test('a confident route runs the skill', async () => {
    setup();
    reportSignal('b1', sig());
    openTutor();
    const r = await handleUserText('/error');
    assert.equal(r.skill, 'error');
    assert.equal(tutorMessages().length, 1);
    assert.equal(await handleUserText('   '), null);
  });

  test('a note switch mid-await drops the answer', async () => {
    setup();
    reportSignal('b1', sig());
    openTutor();
    const pending = handleUserText('/error');
    registerTutorNote({ noteId: 'n2', getDoc: () => null });
    assert.equal(await pending, null);
    // the thread is kept, with a divider; no answer was added for the old note
    assert.deepEqual(getTutorState().messages.map((m) => m.kind ?? m.role), ['user', 'divider']);
    assert.equal(getTutorState().overlay, null);
  });

  test('runSkill drops its result after a seq bump or a close', async () => {
    setup();
    reportSignal('b1', sig());
    openTutor();
    const bumped = runSkill('error');
    bumpSeq();
    assert.equal(await bumped, null);
    const closed = runSkill('error');
    closeTutor();
    assert.equal(await closed, null);
    assert.equal(tutorMessages().length, 0);
  });
});

describe('quiz', () => {
  test('start to score', async () => {
    setup();
    openTutor();
    await runSkill('quiz');
    let quiz = getTutorState().quiz;
    assert.equal(quiz.questions.length, 2);
    assert.deepEqual([quiz.index, quiz.answers, quiz.done], [0, [], false]);

    const q0 = quiz.questions[0];
    assert.deepEqual(answerQuiz(q0.answer), { correct: true, close: false, expected: q0.answer });
    let { overlay } = getTutorState();
    assert.deepEqual(overlay.hints, ['Right.']);
    assert.deepEqual(overlay.target, { kind: 'text', quote: q0.source.quote, nth: 0 });
    assert.equal(reveals.at(-1)[0], 'note');
    nextQuestion();

    quiz = getTutorState().quiz;
    assert.equal(quiz.index, 1);
    const q1 = quiz.questions[1];
    assert.equal(answerQuiz('zzzzzzzz').correct, false);
    assert.deepEqual(getTutorState().overlay.hints, [`The answer is ${q1.answer}.`]);
    nextQuestion();

    quiz = getTutorState().quiz;
    assert.equal(quiz.done, true);
    assert.deepEqual(quiz.answers.map((a) => [a.questionId, a.correct]), [[q0.id, true], [q1.id, false]]);
    assert.equal(getTutorState().overlay, null);
    assert.equal(answerQuiz('x'), null);
    nextQuestion(); // done: no-op
    assert.equal(getTutorState().quiz.done, true);
    endQuiz();
    assert.equal(getTutorState().quiz, null);
  });

  test('close answers and re-answers', () => {
    setup();
    openTutor();
    startQuiz();
    const q = getTutorState().quiz.questions[0];
    answerQuiz('zzz');
    const typo = q.answer.slice(0, -1) + (q.answer.endsWith('e') ? 'x' : 'e');
    const r = answerQuiz(typo);
    assert.equal(r.close, true);
    assert.deepEqual(getTutorState().overlay.hints, [`Close: it's spelled ${q.answer}.`]);
    assert.equal(getTutorState().quiz.answers.length, 1, 'a re-answer replaces the earlier one');
  });

  test('nothing to quiz on, or no note: ok false message, no quiz', () => {
    setup({ doc: { type: 'doc', content: [] } });
    openTutor();
    assert.equal(startQuiz().ok, false);
    assert.equal(getTutorState().quiz, null);
    assert.match(tutorMessages()[0].result.hints[0], /key terms bold/);
    __resetTutorForTests();
    assert.equal(startQuiz().ok, false);
  });
});

describe('phase 3: dispatch with the app', () => {
  let actions; let asked; let snap;
  afterEach(() => { __setControllerDeps(null); });
  async function withApp(over = {}) {
    snap = {
      view: 'home', activeNoteId: 'n1', features: { study: true }, subjects: [],
      notebooks: [{ id: 'nb1', title: 'DSA' }, { id: 'nb2', title: 'Systems' }],
      notes: [{ id: 'n1', title: 'Stacks', notebookId: 'nb1' }, { id: 'n4', title: 'Paging', notebookId: 'nb2', review_at: '2020-01-01T00:00:00Z' }],
    };
    actions = [];
    const rec = (n) => (...a) => { actions.push([n, ...a]); };
    registerTutorApp({ getSnapshot: () => snap, actions: { openNote: rec('openNote'), trash: rec('trash'), navigate: rec('navigate'), goHome: rec('goHome') } });
    asked = { agent: 0, tutor: 0, status: 0 };
    __setControllerDeps({
      api: {}, now: () => Date.parse('2026-11-15T00:00:00Z'),
      getStatus: async () => { asked.status += 1; return { connected: true }; },
      askAgent: async () => { asked.agent += 1; return { ok: true, type: 'message', text: 'agent says hi' }; },
      askTutor: async () => { asked.tutor += 1; return { ok: true, text: 'tutor says hi', level: 0 }; },
      routeAI: async () => ({ ok: false, code: 'offline' }),
      ...over,
    });
    openTutor();
  }

  test('a local intent runs without any fetch', async () => {
    await withApp({ getStatus: async () => { throw new Error('no fetch allowed'); }, askAgent: async () => { throw new Error('no fetch allowed'); } });
    const r = await handleUserText('open paging');
    assert.deepEqual([r.ok, r.tool], [true, 'open_note']);
    assert.deepEqual(actions, [['openNote', 'n4', 'nb2']]);
    assert.equal(getTutorState().messages.at(-1).kind, 'actions');
    assert.deepEqual(getTutorState().messages.at(-1).chips[0].action, { type: 'open_note', noteId: 'n4', notebookId: 'nb2' });
  });

  test('anything else goes to the agent; with a problem in hand it takes the phase-2 path', async () => {
    await withApp();
    let r = await handleUserText('help me plan my week');
    assert.equal(r.skill, 'agent');
    assert.deepEqual([asked.agent, asked.tutor], [1, 0]);
    setSession({ problemId: 'p1', mode: 'tutor' });
    await handleUserText('qwzx plorb');
    assert.deepEqual([asked.agent, asked.tutor], [1, 1]);
    r = await handleUserText('   ');
    assert.equal(r, null);
  });

  test('an error on the note with an error question still runs the local error skill', async () => {
    await withApp();
    reportSignal('b1', sig());
    const r = await handleUserText('explain the error');
    assert.equal(r.skill, 'error');
    assert.equal(asked.agent, 0);
  });

  test('/due, /open and /new; choices are run with runChoice', async () => {
    const made = [];
    await withApp({ api: { createNote: async (nb, title) => { made.push([nb, title]); return { id: 'n9' }; } } });
    let r = await handleUserText('/due');
    assert.equal(r.tool, 'list_due');
    assert.match(getTutorState().messages.find((m) => m.kind === 'agent').text, /Paging/);
    r = await handleUserText('/open nothing like this');
    assert.equal(r.code, 'no_match');
    r = await handleUserText('/new heaps');
    assert.equal(r.choices, true);
    const msg = getTutorState().messages.at(-1);
    assert.deepEqual(msg.choices.map((c) => c.args.notebookId), ['nb1', 'nb2']);
    assert.equal(await runChoice('nope', 0), null);
    assert.equal(await runChoice(msg.id, 5), null);
    r = await runChoice(msg.id, 1);
    assert.deepEqual([r.ok, made], [true, [['nb2', 'heaps']]]);
    assert.equal(getTutorState().messages.find((m) => m.id === msg.id).status, 'chosen');
    assert.equal(await runChoice(msg.id, 0), null, 'a choice is made once');
  });

  test('a new message declines a pending confirm before anything else', async () => {
    await withApp();
    const pending = handleUserText('trash stacks');
    for (let i = 0; i < 50 && !getTutorState().agent.pendingConfirm; i += 1) await new Promise((res) => setTimeout(res, 0));
    assert.ok(getTutorState().agent.pendingConfirm);
    await handleUserText('actually, never mind');
    const r = await pending;
    assert.equal(r.declined, true);
    assert.deepEqual(actions, []);
    assert.equal(getTutorState().messages.find((m) => m.kind === 'confirm').status, 'declined');
  });

  test('a queued prompt request is handled as if typed; without the app, /open says so', async () => {
    await withApp();
    await runRequest({ id: 'x', prompt: 'open stacks' });
    assert.deepEqual(actions, [['openNote', 'n1', 'nb1']]);
    __resetTutorForTests();
    openTutor();
    const r = await handleUserText('/open stacks');
    assert.equal(r.code, 'no_app');
  });
});

describe('a selection in the note', () => {
  afterEach(() => { __setControllerDeps(null); });
  const SEL = { kind: 'code', blockId: 'b1', language: 'cpp', text: 'arr[2] = 99;', label: 'C++ · line 7', startLine: 7, endLine: 7 };

  function withSelection(over = {}) {
    __resetTutorForTests();
    registerTutorNote({ noteId: 'n1', getDoc: () => DOC, scrollEl: () => null });
    reportSignal('b1', sig({ error: '', exitCode: 0, language: 'cpp', getCode: () => 'int main() {}' }));
    registerTutorApp({ getSnapshot: () => ({ view: 'editor', activeNoteId: 'n1', notes: [{ id: 'n1', title: 'Arrays' }], notebooks: [], subjects: [] }), actions: {} });
    const calls = { tutor: [], agent: 0, route: 0 };
    __setControllerDeps({
      api: {},
      getStatus: async () => ({ connected: true }),
      askAgent: async () => { calls.agent += 1; return { ok: true, type: 'message', text: 'agent' }; },
      askTutor: async (b) => { calls.tutor.push(b); return { ok: true, text: 'It sets the third element to 99.', level: 0 }; },
      routeAI: async () => { calls.route += 1; return { ok: false, code: 'offline' }; },
      ...over,
    });
    openTutor();
    setTutorSelection(SEL);
    return calls;
  }

  test('a question goes to the note tutor as an explanation of it, not the agent or the AI router', async () => {
    const calls = withSelection();
    const r = await handleUserText('explain my selected code');
    assert.equal(r.skill, 'explain');
    assert.equal(calls.agent, 0);
    assert.equal(calls.route, 0);
    assert.equal(calls.tutor.length, 1);
    const b = calls.tutor[0];
    assert.equal(b.kind, 'explain');
    assert.equal(b.context.selection, 'arr[2] = 99;');
    assert.equal(b.context.selectionLabel, 'C++ · line 7');
    assert.equal(b.context.code, 'int main() {}'); // the block it came from
    const user = getTutorState().messages.find((m) => m.role === 'user');
    assert.equal(user.about, 'C++ · line 7');
    // it moves off the composer and onto the conversation, so a follow-up still sees it
    assert.equal(getTutorState().selection, null);
    await handleUserText('and why index 2?');
    assert.equal(calls.agent, 0);
    assert.equal(calls.tutor[1].context.selection, 'arr[2] = 99;');
  });

  test('any request goes to the AI with the selection, in the current mode, even one a local rule would take', async () => {
    const calls = withSelection();
    reportSignal('b1', sig({ language: 'cpp', getCode: () => 'int main() {}' })); // a block error: "fix the error" would go to the local error skill
    switchMode('reviewer');
    await handleUserText('fix the error here');
    const b = calls.tutor.at(-1);
    assert.deepEqual([b.kind, b.mode, b.message, b.context.selection], ['explain', 'reviewer', 'fix the error here', 'arr[2] = 99;']);
    assert.equal(calls.agent, 0);
    assert.equal(getTutorState().messages.filter((m) => m.kind === 'mode').length, 0);
  });

  test('an app command still runs as one with a selection attached', async () => {
    const calls = withSelection();
    await handleUserText('/due');
    assert.equal(calls.tutor.length, 0);
    assert.ok(getTutorState().selection, 'still attached');
  });

  test('the selection is set, deduped, cleared per source, and dropped with the note', () => {
    withSelection();
    const at = getTutorState().selection.at;
    setTutorSelection({ ...SEL });
    assert.equal(getTutorState().selection.at, at);
    clearTutorSelection('b2');
    assert.ok(getTutorState().selection);
    clearTutorSelection('text');
    assert.ok(getTutorState().selection);
    clearTutorSelection('b1');
    assert.equal(getTutorState().selection, null);
    setTutorSelection({ kind: 'text', text: '  ' });
    assert.equal(getTutorState().selection, null);
    setTutorSelection({ kind: 'text', text: 'x'.repeat(7000) });
    assert.equal(getTutorState().selection.text.length, 6000);
    assert.equal(getTutorState().selection.truncated, true);
    registerTutorNote({ noteId: 'n2', getDoc: () => DOC, scrollEl: () => null });
    assert.equal(getTutorState().selection, null);
  });
});

describe('mode commands', () => {
  afterEach(() => { __setControllerDeps(null); });
  test('/reviewer switches silently; text after it is sent in that mode; /tutor switches back', async () => {
    __resetTutorForTests();
    registerTutorNote({ noteId: 'n1', getDoc: () => DOC, scrollEl: () => null });
    const asked = [];
    __setControllerDeps({
      getStatus: async () => ({ connected: true }),
      askTutor: async (b) => { asked.push(b); return { ok: true, text: 'ok', level: 0 }; },
      routeAI: async () => ({ ok: false, code: 'offline' }),
    });
    openTutor();
    const r = await handleUserText('/reviewer');
    assert.deepEqual([r.skill, r.mode], ['mode', 'reviewer']);
    assert.equal(getTutorState().session.mode, 'reviewer');
    assert.equal(getTutorState().messages.length, 0, 'nothing posted');
    await handleUserText('/examiner how would you shard this table?');
    assert.equal(getTutorState().session.mode, 'examiner');
    assert.equal(asked.at(-1).mode, 'examiner');
    assert.equal(getTutorState().messages.find((m) => m.role === 'user').text, 'how would you shard this table?');
    await handleUserText('/TUTOR');
    assert.equal(getTutorState().session.mode, 'tutor');
  });
});
