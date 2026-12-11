// Which typed messages cost an AI call (controller.js handleUserText): small
// talk is answered here, the agent takes only app requests on a note and all
// but knowledge questions on the home page, and a sure error/test route runs
// whichever of the two is there. The AI is faked; nothing touches the network.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  __resetTutorForTests, getTutorState, openTutor, reportSignal, registerAnchor, registerTutorNote, registerTutorApp,
  setTutorSelection, setSession,
} from '../../src/lib/tutor/bus.js';
import { __setControllerDeps, handleUserText, runSkill, HELP_TEXT } from '../../src/lib/tutor/controller.js';

const CODE = 'x = 1\nprint(y)\n';
const TRACE = 'Traceback (most recent call last):\n  File "main.py", line 2, in <module>\n    print(y)\nNameError: name \'y\' is not defined';
const errSig = { language: 'python', error: TRACE, output: '', exitCode: 1, stdin: '', testCases: [], testResults: {}, getCode: () => CODE, codeAtRun: CODE };
const failSig = {
  language: 'python', error: '', output: '3', exitCode: 0, stdin: '', getCode: () => CODE, codeAtRun: CODE,
  testCases: [{ id: 't1', stdin: '1 2', expected: '4' }], testResults: { t1: { status: 'fail', actual: '3' } },
};
const okSig = { ...errSig, error: '', exitCode: 0, output: '3' };
const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A heap is a complete binary tree.' }] }] };
const SNAP = {
  view: 'home', activeNoteId: 'n1', features: { study: true }, subjects: [],
  notebooks: [{ id: 'nb1', title: 'DSA' }], notes: [{ id: 'n1', title: 'Heaps', notebookId: 'nb1' }, { id: 'n2', title: 'Paging', notebookId: 'nb1' }],
};

let calls;
// where: 'home' (app, no note) | 'note' (app and a note) | 'shared' (a note, no app)
function setup(where, { signal, connected = true } = {}) {
  __resetTutorForTests();
  calls = { tutor: [], agent: [], status: 0 };
  __setControllerDeps({
    api: {}, now: () => 1_000_000 + calls.tutor.length,
    getStatus: async () => { calls.status += 1; return { connected }; },
    askAgent: async (body) => { calls.agent.push(body); return { ok: true, type: 'message', text: 'agent reply' }; },
    askTutor: async (body) => { calls.tutor.push(body); return { ok: true, text: 'tutor reply', level: body.level }; },
  });
  if (where !== 'home') {
    registerTutorNote({ noteId: 'n1', getDoc: () => DOC, scrollEl: () => null });
    registerAnchor('b1', { resolve: () => null, reveal: () => {} });
    if (signal) reportSignal('b1', signal);
  }
  if (where !== 'shared') registerTutorApp({ getSnapshot: () => ({ ...SNAP, view: where === 'home' ? 'home' : 'editor' }), actions: new Proxy({}, { get: () => () => {} }) });
  openTutor();
}
const aiCalls = () => calls.tutor.length + calls.agent.length;
const lastTutor = () => getTutorState().messages.filter((m) => m.role === 'tutor').at(-1);

beforeEach(() => { __resetTutorForTests(); });
afterEach(() => { __setControllerDeps(null); });

describe('small talk', () => {
  test('greetings, thanks and the like are answered locally, anywhere, trailing punctuation and emoji too', async () => {
    for (const where of ['home', 'note', 'shared']) {
      for (const text of ['hi', 'Hello!', 'hey 👋', 'thanks', 'Thank you so much!!', 'thx', 'ok', 'okay got it.', 'cool', 'LOL', 'bye', 'good morning ☀️']) {
        setup(where);
        const r = await handleUserText(text);
        assert.equal(r.skill, 'smalltalk', `${where}: ${text}`);
        assert.equal(aiCalls(), 0, `${where}: ${text}`);
        assert.equal(lastTutor().source, 'local');
      }
    }
  });

  test('"who are you", "what can you do" and a bare "help" list what it can do, slash commands included', async () => {
    for (const text of ['who are you', 'What can you do?', 'help']) {
      setup('note', { signal: okSig });
      const r = await handleUserText(text);
      assert.equal(r.skill, 'help', text);
      assert.equal(aiCalls(), 0);
      assert.equal(lastTutor().text, HELP_TEXT);
    }
    for (const cmd of ['/tutor', '/examiner', '/reviewer', '/open', '/quiz']) assert.ok(HELP_TEXT.includes(cmd), cmd);
  });

  test('"help" with an error or a failing test is about it; with a selection it goes to the AI about the selection', async () => {
    setup('note', { signal: errSig });
    assert.equal((await handleUserText('help')).skill, 'error');
    setup('note', { signal: failSig });
    assert.equal((await handleUserText('help')).skill, 'test');
    setup('note', { signal: okSig });
    setTutorSelection({ kind: 'code', blockId: 'b1', language: 'python', text: 'print(y)', label: 'Python · line 2' });
    assert.equal((await handleUserText('help')).skill, 'explain');
    assert.equal(calls.tutor.length, 1);
  });

  test('longer messages that start like small talk are not small talk', async () => {
    setup('note', { signal: okSig });
    const r = await handleUserText('hi, what is a heap');
    assert.notEqual(r.skill, 'smalltalk');
    assert.equal(calls.tutor.length, 1);
  });
});

describe('the agent gate', () => {
  test('on a note, only app requests reach the agent; the rest go to the note tutor with the code', async () => {
    setup('note', { signal: okSig });
    let r = await handleUserText('find my notes about recursion');
    assert.equal(r.skill, 'agent');
    assert.equal(calls.agent.length, 1);
    for (const text of ['what is a heap', 'how does binary search work', 'time complexity of binary search', 'find the bug in my loop', 'qwzx plorb']) {
      setup('note', { signal: okSig });
      r = await handleUserText(text);
      assert.equal(calls.agent.length, 0, text);
      assert.equal(calls.tutor.length, 1, text);
      assert.equal(calls.tutor[0].context.code, CODE, `${text}: the note tutor sends the code`);
    }
  });

  test('on a note, a sure design or review route runs that skill, not the agent', async () => {
    setup('note', { signal: okSig });
    const r = await handleUserText('review my code');
    assert.equal(r.skill, 'review');
    assert.deepEqual([calls.agent.length, calls.tutor[0].kind], [0, 'review']);
  });

  test('on the home page, a knowledge question gets one plain reply (no stale code); anything else the agent', async () => {
    setup('note', { signal: errSig });
    registerTutorNote({ noteId: 'n1', getDoc: () => DOC, scrollEl: () => null })(); // leave the note: its signals linger
    assert.equal(getTutorState().available, false);
    const r = await handleUserText('what is a heap?');
    assert.equal(r.skill, 'hint');
    assert.deepEqual([calls.agent.length, calls.tutor.length], [0, 1]);
    assert.equal(calls.tutor[0].context.code, undefined, 'the last note\'s code is not sent');
    assert.equal(calls.tutor[0].context.error, undefined);
    // the conversation that started does not keep app requests from the agent
    await handleUserText('help me plan my week');
    assert.equal(calls.agent.length, 1);
    await handleUserText('time complexity of binary search');
    assert.equal(calls.agent.length, 2, 'not a #4 concept question: the home page keeps the agent');
  });

  test('a problem in hand keeps app-ish words with the note tutor; a compound app command still goes to the agent', async () => {
    setup('note', { signal: errSig });
    setSession({ problemId: 'b1:error:py-name', mode: 'tutor', skill: 'error', blockId: 'b1' });
    await handleUserText('i need to find where y is set, can you plan it');
    assert.deepEqual([calls.agent.length, calls.tutor.length], [0, 1]);
    const r = await handleUserText('open heaps and quiz me');
    assert.equal(r.skill, 'agent');
    assert.equal(calls.agent.length, 1);
    assert.equal(getTutorState().quiz, null, 'no quiz on the open note');
  });

  test('the agent is told when a problem is in hand', async () => {
    setup('note', { signal: okSig });
    await handleUserText('find my notes about recursion');
    assert.equal(calls.agent[0].tutorContext.problem, undefined);
    setSession({ problemId: 'chat:abc', mode: 'tutor', kind: 'followup', level: 2 });
    await handleUserText('find my notes about recursion');
    assert.deepEqual(calls.agent[1].tutorContext, { mode: 'tutor', level: 2, problem: true });
  });
});

describe('error and test routes', () => {
  test('an error question with only a failing test runs the test skill, and the other way round', async () => {
    setup('note', { signal: failSig });
    let r = await handleUserText('explain this error');
    assert.deepEqual([r.skill, r.ok], ['test', true]);
    setup('note', { signal: errSig });
    r = await handleUserText('my test is failing');
    assert.deepEqual([r.skill, r.ok], ['error', true]);
    assert.equal(aiCalls(), 0);
  });

  test('runSkill swaps only when no block is named', async () => {
    setup('note', { signal: failSig });
    assert.deepEqual([(await runSkill('error')).skill, (await runSkill('error')).ok], ['test', true]);
    const r = await runSkill('error', { blockId: 'b1' });
    assert.deepEqual([r.skill, r.ok], ['error', false]);
  });

  test('sure it is an error or a failing test but there is neither: the AI when connected, the local answer when not', async () => {
    setup('note', { signal: okSig });
    const r = await handleUserText('why is my code failing');
    assert.equal(r.skill, 'hint');
    assert.equal(calls.tutor.length, 1);
    setup('note', { signal: okSig, connected: false });
    const off = await handleUserText('why is my code failing');
    assert.deepEqual([off.skill, off.ok], ['test', false]);
  });
});
