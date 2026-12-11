// The tutor's bus (lib/tutor/bus.js): the store the panel, the code blocks and
// the note share. Runs in Node, so localStorage is a stand-in set up below.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

const KEY = 'devspaxe_tutor';
const BUS = '../../src/lib/tutor/bus.js';

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  const s = {
    writes: [],
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { s.writes.push([k, String(v)]); data.set(k, String(v)); },
    clear: () => { data.clear(); s.writes.length = 0; },
  };
  return s;
}
const useStorage = (value) => Object.defineProperty(globalThis, 'localStorage', { value, configurable: true, writable: true });

// the bus reads storage once, when it is first imported: set storage up, then import
const storage = fakeStorage();
useStorage(storage);
const bus = await import(BUS);
// a second, separate copy of the bus, as a fresh page load would get
let copies = 0;
const loadFresh = () => import(`${BUS}?copy=${++copies}`);

const EMPTY_SESSION = {
  problemId: null, mode: 'tutor', kind: null, skill: null, level: 0, maxLevel: 0, fullAnswer: false, blockId: null, debug: null, about: null, ai: { connected: null },
};
const EMPTY = {
  open: false, available: false, noteId: null, messages: [], overlay: null, quiz: null, requests: [], signals: {}, session: EMPTY_SESSION, seq: 0,
  app: { ready: false, view: 'home', noteTitle: null }, agent: { running: false, runId: 0, step: 0, pendingConfirm: null }, selection: null,
};
const state = () => bus.getTutorState();
const anchor = () => ({ resolve: () => ({ rect: { left: 0, top: 0, width: 10, height: 10 }, visible: true }), reveal: () => {} });
const note = (noteId) => ({ noteId, getDoc: () => ({ type: 'doc', content: [] }), scrollEl: () => null });
const overlay = (hints = ['first', 'second', 'third'], extra = {}) => ({ target: { kind: 'block', blockId: 'b1' }, title: 'Hint', hints, ...extra });

// counts the notifications a subscriber gets
function watch() {
  const w = { count: 0 };
  w.stop = bus.subscribeTutor(() => { w.count += 1; });
  return w;
}

beforeEach(() => {
  useStorage(storage);
  bus.__resetTutorForTests();
  storage.clear();
});

describe('state', () => {
  test('starts closed and empty', () => {
    assert.deepEqual(state(), EMPTY);
    assert.deepEqual(Object.keys(state()).sort(), ['agent', 'app', 'available', 'messages', 'noteId', 'open', 'overlay', 'quiz', 'requests', 'selection', 'seq', 'session', 'signals']);
  });

  test('every change makes a new state object and tells subscribers, once', () => {
    let unregister = null;
    const changes = {
      'openTutor()': () => bus.openTutor(),
      'openTutor(request)': () => bus.openTutor({ skill: 'quiz' }),
      'openTutor(request) again, already open': () => bus.openTutor({ skill: 'error', blockId: 'b1' }),
      'takeRequests()': () => bus.takeRequests(),
      'pushMessage()': () => bus.pushMessage({ role: 'user', text: 'hi' }),
      'setOverlay(o)': () => bus.setOverlay(overlay()),
      'nextHint()': () => bus.nextHint(),
      'setOverlay(null)': () => bus.setOverlay(null),
      'setQuiz(q)': () => bus.setQuiz({ questions: [], index: 0, answers: [], done: false }),
      'setQuiz(null)': () => bus.setQuiz(null),
      'bumpSeq()': () => bus.bumpSeq(),
      'reportSignal()': () => bus.reportSignal('b1', { error: 'boom' }),
      'clearSignal()': () => bus.clearSignal('b1'),
      'registerTutorNote()': () => { unregister = bus.registerTutorNote(note('n1')); },
      'unregister the note': () => unregister(),
      'toggleTutor() to closed': () => bus.toggleTutor(),
      'toggleTutor() to open': () => bus.toggleTutor(),
      'closeTutor()': () => bus.closeTutor(),
    };
    const w = watch();
    for (const [name, change] of Object.entries(changes)) {
      const before = state();
      const snapshot = JSON.stringify(before);
      const told = w.count;
      change();
      assert.notEqual(state(), before, `${name}: a new state object`);
      assert.equal(w.count, told + 1, `${name}: one notification`);
      assert.equal(JSON.stringify(before), snapshot, `${name}: the old state object was not edited`);
    }
  });

  test('a call that changes nothing keeps the state object and stays quiet', () => {
    const noOps = {
      'closeTutor() when closed': () => bus.closeTutor(),
      'takeRequests() when empty': () => bus.takeRequests(),
      'nextHint() without a hint': () => bus.nextHint(),
      'setOverlay(null) without a hint': () => bus.setOverlay(null),
      'setQuiz(null) without a quiz': () => bus.setQuiz(null),
      'clearSignal() of an unknown block': () => bus.clearSignal('nope'),
      'reportSignal() without a block id': () => bus.reportSignal(null, { error: 'x' }),
      'pushMessage() of nothing': () => bus.pushMessage(null),
      'registerTutorNote() of nothing': () => bus.registerTutorNote(null),
      'registerAnchor()': () => bus.registerAnchor('b1', anchor()),
      'getAnchor()': () => bus.getAnchor('b1'),
      'currentTutorNote()': () => bus.currentTutorNote(),
    };
    const before = state();
    const w = watch();
    for (const [name, call] of Object.entries(noOps)) {
      call();
      assert.equal(state(), before, name);
      assert.equal(w.count, 0, name);
    }
    bus.openTutor();
    const open = state();
    bus.openTutor();
    bus.openTutor({ type: 'click' });
    assert.equal(state(), open, 'openTutor() when already open');
    assert.equal(w.count, 1);
  });

  test('unsubscribing stops the notifications', () => {
    const w = watch();
    bus.bumpSeq();
    w.stop();
    bus.bumpSeq();
    assert.equal(w.count, 1);
  });

  test('a subscriber that throws does not stop the others, the change, or the caller', (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const heard = [];
    bus.subscribeTutor(() => { heard.push('first'); });
    bus.subscribeTutor(() => { throw new Error('subscriber bug'); });
    bus.subscribeTutor(() => { heard.push('last'); });
    assert.doesNotThrow(() => bus.openTutor({ skill: 'quiz' }));
    assert.deepEqual(heard, ['first', 'last']);
    assert.deepEqual([state().open, state().requests.length], [true, 1]);
    assert.equal(logged.mock.calls.length, 1, 'the failure is logged, not hidden');
    assert.equal(bus.takeRequests().length, 1);
    assert.deepEqual(heard, ['first', 'last', 'first', 'last']);
  });

  test('useTutorState gives a component the current state', () => {
    bus.openTutor({ skill: 'quiz' });
    let seen = null;
    const Probe = () => { seen = bus.useTutorState(); return createElement('i', null, `${seen.open}/${seen.requests.length}`); };
    assert.equal(renderToString(createElement(Probe)), '<i>true/1</i>');
    assert.equal(seen, state());
  });

  test('the bus imports nothing but react', () => {
    const src = readFileSync(new URL(BUS, import.meta.url), 'utf8');
    const imported = [...src.matchAll(/\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gm)].map((m) => m[1] || m[2] || m[3]);
    assert.deepEqual(imported, ['react']);
    assert.doesNotMatch(src, /\brequire\s*\(/);
  });
});

describe('open and close', () => {
  test('openTutor opens, closeTutor closes, toggleTutor flips', () => {
    bus.openTutor();
    assert.equal(state().open, true);
    bus.closeTutor();
    assert.equal(state().open, false);
    bus.toggleTutor();
    assert.equal(state().open, true);
    bus.toggleTutor();
    assert.equal(state().open, false);
  });

  test('closing takes the hint off the note, and keeps the conversation', () => {
    bus.openTutor();
    bus.pushMessage({ role: 'tutor', text: 'look at line 3' });
    bus.setOverlay(overlay());
    bus.setQuiz({ questions: [], index: 0, answers: [], done: false });
    bus.closeTutor();
    assert.equal(state().open, false);
    assert.equal(state().overlay, null);
    assert.equal(state().messages.length, 1);
    assert.notEqual(state().quiz, null);
  });

  test('toggling closed clears the hint as well', () => {
    bus.openTutor();
    bus.setOverlay(overlay());
    bus.toggleTutor();
    assert.deepEqual([state().open, state().overlay], [false, null]);
  });

  test('a hint left showing while closed is cleared by closeTutor', () => {
    bus.setOverlay(overlay());
    assert.equal(state().open, false);
    bus.closeTutor();
    assert.equal(state().overlay, null);
  });
});

describe('requests', () => {
  test('openTutor(request) opens the tutor and queues the request with an id', () => {
    bus.openTutor({ skill: 'error', blockId: 'b1' });
    assert.equal(state().open, true);
    assert.equal(state().requests.length, 1);
    const [request] = state().requests;
    assert.deepEqual(Object.keys(request).sort(), ['blockId', 'id', 'skill']);
    assert.deepEqual([request.skill, request.blockId], ['error', 'b1']);
    assert.ok(typeof request.id === 'string' && request.id.length > 0);
  });

  test('a request is made of skill, blockId and testId only', () => {
    bus.openTutor({ skill: 'test', blockId: 'b2', testId: 't1', extra: 'dropped', id: 'mine' });
    bus.openTutor({ skill: 'quiz', blockId: undefined, testId: null });
    const [first, second] = state().requests;
    assert.deepEqual({ ...first, id: null }, { id: null, skill: 'test', blockId: 'b2', testId: 't1' });
    assert.notEqual(first.id, 'mine', 'the id is always generated');
    assert.deepEqual(Object.keys(second).sort(), ['id', 'skill']);
  });

  test('every skill the router knows can be requested, and nothing else', async () => {
    // The bus keeps its own copy of the router's skills (it imports nothing
    // but React): every one of them must be accepted, and 'none' never is.
    const { SKILLS, ROUTE_QUESTION } = await import('../../src/lib/tutor/router.js');
    for (const skill of SKILLS) bus.openTutor({ skill });
    assert.deepEqual(state().requests.map((r) => r.skill), [...SKILLS]);
    for (const option of ROUTE_QUESTION.options.filter((o) => !SKILLS.includes(o))) bus.openTutor({ skill: option });
    for (const other of ['solution', 'fallback', 'constructor', '']) bus.openTutor({ skill: other });
    assert.equal(state().requests.length, SKILLS.length);
  });

  test('ids are unique', () => {
    for (let i = 0; i < 300; i += 1) bus.openTutor({ skill: 'quiz' });
    assert.equal(new Set(state().requests.map((r) => r.id)).size, 300);
  });

  test('something that is not a request opens the tutor and queues nothing', () => {
    for (const notARequest of [{ type: 'click', target: {} }, { skill: 'none' }, { skill: 'summarise' }, { blockId: 'b1' }, 'quiz', 42, null, undefined]) {
      bus.closeTutor();
      bus.openTutor(notARequest);
      assert.equal(state().open, true, JSON.stringify(notARequest));
      assert.deepEqual(state().requests, [], JSON.stringify(notARequest));
    }
  });

  test('takeRequests hands over the queue, oldest first, and leaves it empty', () => {
    bus.openTutor({ skill: 'error', blockId: 'b1' });
    bus.openTutor({ skill: 'test', blockId: 'b1', testId: 't2' });
    bus.openTutor({ skill: 'quiz' });
    const queued = state().requests;
    const taken = bus.takeRequests();
    assert.deepEqual(taken.map((r) => r.skill), ['error', 'test', 'quiz']);
    assert.deepEqual(taken, queued);
    assert.deepEqual(state().requests, []);
    assert.equal(state().open, true, 'draining does not close the tutor');
  });

  test('a second take gets nothing, and what it returns is not the queue itself', () => {
    bus.openTutor({ skill: 'quiz' });
    bus.takeRequests();
    const again = bus.takeRequests();
    assert.deepEqual(again, []);
    again.push('junk');
    assert.deepEqual(state().requests, []);
    assert.deepEqual(bus.takeRequests(), []);
  });

  test('a request queued after a take waits for the next take; none is lost or repeated', () => {
    bus.openTutor({ skill: 'error', blockId: 'b1' });
    const first = bus.takeRequests();
    bus.openTutor({ skill: 'quiz' });
    bus.openTutor({ skill: 'test', blockId: 'b2' });
    const second = bus.takeRequests();
    assert.deepEqual(first.map((r) => r.skill), ['error']);
    assert.deepEqual(second.map((r) => r.skill), ['quiz', 'test']);
    assert.deepEqual(bus.takeRequests(), []);
  });

  test('a request queued while a subscriber is draining is not lost', () => {
    const seen = [];
    let once = true;
    bus.subscribeTutor(() => {
      if (!state().requests.length) return;
      seen.push(...bus.takeRequests().map((r) => r.skill));
      if (once) { once = false; bus.openTutor({ skill: 'quiz' }); }
    });
    bus.openTutor({ skill: 'error', blockId: 'b1' });
    assert.deepEqual(seen, ['error', 'quiz']);
    assert.deepEqual(state().requests, []);
  });

  test('requests wait while the tutor is closed', () => {
    bus.openTutor({ skill: 'quiz' });
    bus.closeTutor();
    assert.equal(state().requests.length, 1);
  });
});

describe('messages', () => {
  test('id and time are filled in, and the stored message is returned', () => {
    const before = Date.now();
    const stored = bus.pushMessage({ role: 'user', text: 'why?' });
    assert.equal(state().messages.length, 1);
    assert.equal(state().messages[0], stored);
    assert.deepEqual([stored.role, stored.text], ['user', 'why?']);
    assert.ok(typeof stored.id === 'string' && stored.id.length > 0);
    assert.ok(stored.at >= before && stored.at <= Date.now());
  });

  test('a given id, time, result and suggestions are kept', () => {
    const result = { skill: 'error', ok: true, title: 'NameError', hints: ['a', 'b'], target: { kind: 'code-line', blockId: 'b1', line: 3 } };
    const stored = bus.pushMessage({ id: 'm1', role: 'tutor', text: 'look here', at: 1234, result, suggestions: ['test', 'quiz'] });
    assert.deepEqual(stored, { id: 'm1', role: 'tutor', text: 'look here', at: 1234, result, suggestions: ['test', 'quiz'] });
    assert.equal(stored.result, result);
  });

  test('messages keep their order and get different ids', () => {
    for (const text of ['one', 'two', 'three']) bus.pushMessage({ role: 'user', text });
    assert.deepEqual(state().messages.map((m) => m.text), ['one', 'two', 'three']);
    assert.equal(new Set(state().messages.map((m) => m.id)).size, 3);
  });

  test('only the newest 100 are kept', () => {
    for (let i = 0; i < 105; i += 1) bus.pushMessage({ role: i % 2 ? 'tutor' : 'user', text: `#${i}` });
    assert.equal(state().messages.length, 100);
    assert.equal(state().messages[0].text, '#5');
    assert.equal(state().messages.at(-1).text, '#104');
  });

  test('pushing adds to a new array; the old one is left as it was', () => {
    bus.pushMessage({ role: 'user', text: 'one' });
    const before = state().messages;
    bus.pushMessage({ role: 'tutor', text: 'two' });
    assert.notEqual(state().messages, before);
    assert.equal(before.length, 1);
  });

  test('a message with an id already in the conversation replaces that one, in place', () => {
    bus.pushMessage({ id: 'a', role: 'user', text: 'question', at: 10 });
    bus.pushMessage({ id: 'b', role: 'tutor', text: 'thinking', at: 20 });
    bus.pushMessage({ id: 'c', role: 'user', text: 'another', at: 30 });
    const replaced = bus.pushMessage({ id: 'b', role: 'tutor', text: 'answer' });
    assert.deepEqual(state().messages.map((m) => [m.id, m.text]), [['a', 'question'], ['b', 'answer'], ['c', 'another']]);
    assert.equal(replaced.at, 20, 'it keeps its place in time unless a new time is given');
    assert.equal(bus.pushMessage({ id: 'b', role: 'tutor', text: 'final', at: 99 }).at, 99);
    assert.equal(state().messages.length, 3);
  });

  test('the text is always a string', () => {
    assert.equal(bus.pushMessage({ role: 'tutor' }).text, '');
    assert.equal(bus.pushMessage({ role: 'tutor', text: null }).text, '');
    assert.equal(bus.pushMessage({ role: 'user', text: 42 }).text, '42');
  });

  test('something that is not a message is dropped', () => {
    for (const notAMessage of [null, undefined, 'hi', 42, {}, { text: 'no role' }, { role: 'system', text: 'x' }, { role: 'Tutor', text: 'x' }]) {
      assert.equal(bus.pushMessage(notAMessage), null, JSON.stringify(notAMessage));
    }
    assert.deepEqual(state().messages, []);
  });
});

describe('the hint on the note', () => {
  test('setOverlay shows the first hint and gives the overlay an id', () => {
    const target = { kind: 'code-line', blockId: 'b1', line: 3 };
    bus.setOverlay({ target, title: 'NameError', hints: ['a', 'b'] });
    const o = state().overlay;
    assert.deepEqual({ ...o, id: null }, { id: null, target, title: 'NameError', hints: ['a', 'b'], level: 0 });
    assert.ok(typeof o.id === 'string' && o.id.length > 0);
    assert.equal(o.target, target);
  });

  test('a given id and level are kept', () => {
    bus.setOverlay(overlay(['a', 'b', 'c'], { id: 'o1', level: 1 }));
    assert.deepEqual([state().overlay.id, state().overlay.level], ['o1', 1]);
  });

  test('the level is kept within the hints there are', () => {
    const levelFor = (level, hints) => { bus.setOverlay(overlay(hints, { level })); return state().overlay.level; };
    assert.equal(levelFor(9, ['a', 'b', 'c']), 2);
    assert.equal(levelFor(-3, ['a', 'b', 'c']), 0);
    assert.equal(levelFor(1.7, ['a', 'b', 'c']), 1);
    assert.equal(levelFor('x', ['a', 'b', 'c']), 0);
    assert.equal(levelFor(NaN, ['a', 'b', 'c']), 0);
    assert.equal(levelFor(Infinity, ['a', 'b', 'c']), 2);
    assert.equal(levelFor(2, []), 0);
    assert.equal(levelFor(1, 'not a list'), 0);
    assert.deepEqual(state().overlay.hints, []);
  });

  test('the hints are copied: later edits to the list handed over do not show', () => {
    const hints = ['a', 'b'];
    bus.setOverlay(overlay(hints));
    hints.push('c');
    assert.deepEqual(state().overlay.hints, ['a', 'b']);
  });

  test('nextHint reveals one more hint each time and stops at the last', () => {
    bus.setOverlay(overlay(['a', 'b', 'c']));
    assert.equal(bus.nextHint(), true);
    assert.equal(state().overlay.level, 1);
    assert.equal(bus.nextHint(), true);
    assert.equal(state().overlay.level, 2);
    const atLast = state();
    for (let i = 0; i < 5; i += 1) assert.equal(bus.nextHint(), false);
    assert.equal(state().overlay.level, 2);
    assert.equal(state(), atLast, 'past the last hint nothing changes');
  });

  test('nextHint with a single hint, no hints, or no overlay does nothing', () => {
    bus.setOverlay(overlay(['only']));
    assert.equal(bus.nextHint(), false);
    assert.equal(state().overlay.level, 0);
    bus.setOverlay(overlay([]));
    assert.equal(bus.nextHint(), false);
    assert.equal(state().overlay.level, 0);
    bus.setOverlay(null);
    assert.equal(bus.nextHint(), false);
    assert.equal(state().overlay, null);
  });

  test('nextHint makes a new overlay; the one before is left as it was', () => {
    bus.setOverlay(overlay(['a', 'b']));
    const before = state().overlay;
    bus.nextHint();
    assert.notEqual(state().overlay, before);
    assert.equal(before.level, 0);
    assert.deepEqual([state().overlay.id, state().overlay.hints], [before.id, before.hints]);
  });

  test('a new overlay starts from its own level, not the old one', () => {
    bus.setOverlay(overlay(['a', 'b', 'c']));
    bus.nextHint();
    bus.nextHint();
    bus.setOverlay(overlay(['x', 'y']));
    assert.equal(state().overlay.level, 0);
  });

  test('setOverlay(null) takes it off, as does anything that is not an overlay', () => {
    for (const nothing of [null, undefined, false, 'hint', 0]) {
      bus.setOverlay(overlay());
      bus.setOverlay(nothing);
      assert.equal(state().overlay, null, String(nothing));
    }
  });
});

describe('quiz and seq', () => {
  test('setQuiz stores the session and null ends it', () => {
    const session = { questions: [{ id: 'q1', type: 'term', prompt: '?', answer: 'x', source: { quote: 'x' } }], index: 0, answers: [], done: false };
    bus.setQuiz(session);
    assert.equal(state().quiz, session);
    const next = { ...session, index: 1 };
    bus.setQuiz(next);
    assert.equal(state().quiz, next);
    bus.setQuiz(undefined);
    assert.equal(state().quiz, null);
  });

  test('bumpSeq counts up and returns the new number', () => {
    assert.equal(bus.bumpSeq(), 1);
    assert.equal(bus.bumpSeq(), 2);
    assert.equal(bus.bumpSeq(), 3);
    assert.equal(state().seq, 3);
  });
});

describe('signals', () => {
  test('reportSignal stores what a block did, with its id and the time', () => {
    const before = Date.now();
    const getCode = () => 'print(x)';
    bus.reportSignal('b1', { language: 'python', error: 'NameError', exitCode: 1, getCode });
    const s = state().signals.b1;
    assert.deepEqual({ ...s, at: 0 }, { blockId: 'b1', language: 'python', error: 'NameError', exitCode: 1, getCode, at: 0 });
    assert.ok(s.at >= before && s.at <= Date.now());
    assert.equal(s.getCode(), 'print(x)');
  });

  test('a later report is merged into the earlier one', () => {
    bus.reportSignal('b1', { language: 'python', error: 'NameError', exitCode: 1, at: 100 });
    bus.reportSignal('b1', { testResults: { t1: { status: 'fail', actual: '3', error: '' } }, at: 200 });
    bus.reportSignal('b1', { error: '' , exitCode: 0, at: 300 });
    assert.deepEqual(state().signals.b1, { blockId: 'b1', language: 'python', error: '', exitCode: 0, testResults: { t1: { status: 'fail', actual: '3', error: '' } }, at: 300 });
  });

  test('`at` is now unless the report gives one, every time', () => {
    bus.reportSignal('b1', { error: 'x', at: 5 });
    assert.equal(state().signals.b1.at, 5);
    const before = Date.now();
    bus.reportSignal('b1', { output: 'y' });
    assert.ok(state().signals.b1.at >= before, 'an old `at` is not carried over');
  });

  test('the block id is the one reported for, whatever the patch says', () => {
    bus.reportSignal('b1', { blockId: 'other', error: 'x' });
    assert.equal(state().signals.b1.blockId, 'b1');
    assert.equal(state().signals.other, undefined);
  });

  test('a report without a patch still marks the block as seen', () => {
    bus.reportSignal('b1');
    bus.reportSignal('b2', 'junk');
    assert.deepEqual(Object.keys(state().signals), ['b1', 'b2']);
    assert.deepEqual(Object.keys(state().signals.b2).sort(), ['at', 'blockId']);
  });

  test('blocks are kept apart, and a report makes new objects only for its block', () => {
    bus.reportSignal('b1', { error: 'one' });
    bus.reportSignal('b2', { error: 'two' });
    const before = state().signals;
    bus.reportSignal('b1', { output: 'more' });
    assert.notEqual(state().signals, before);
    assert.notEqual(state().signals.b1, before.b1);
    assert.equal(state().signals.b2, before.b2);
    assert.equal(before.b1.output, undefined, 'the old signal was not edited');
  });

  test('clearSignal forgets one block', () => {
    bus.reportSignal('b1', { error: 'one' });
    bus.reportSignal('b2', { error: 'two' });
    const before = state().signals;
    bus.clearSignal('b1');
    assert.deepEqual(Object.keys(state().signals), ['b2']);
    assert.deepEqual(Object.keys(before), ['b1', 'b2'], 'the old map was not edited');
    bus.clearSignal('b1');
    bus.clearSignal(undefined);
    assert.deepEqual(Object.keys(state().signals), ['b2']);
  });

  test('a report without a block id is ignored', () => {
    for (const id of [null, undefined, '']) bus.reportSignal(id, { error: 'x' });
    assert.deepEqual(state().signals, {});
  });

  test('block ids that are also names on every object behave like any other', () => {
    const before = state();
    bus.clearSignal('constructor');
    bus.clearSignal('__proto__');
    assert.equal(state(), before);
    bus.reportSignal('constructor', { error: 'x' });
    bus.reportSignal('__proto__', { error: 'y' });
    assert.equal(state().signals.constructor.error, 'x');
    assert.deepEqual(Object.keys(state().signals).sort(), ['__proto__', 'constructor']);
    assert.equal(Object.getPrototypeOf(state().signals), Object.prototype);
    bus.clearSignal('constructor');
    bus.clearSignal('__proto__');
    assert.deepEqual(Object.keys(state().signals), []);
  });
});

describe('anchors', () => {
  test('a registered anchor is found under its key; an unknown key gives null', () => {
    const a = anchor();
    bus.registerAnchor('b1', a);
    assert.equal(bus.getAnchor('b1'), a);
    assert.equal(bus.getAnchor('b2'), null);
    assert.equal(bus.getAnchor(undefined), null);
  });

  test("blocks register under their id, the note's text under 'note'", () => {
    const block = anchor();
    const text = anchor();
    bus.registerAnchor('b1', block);
    bus.registerAnchor('note', text);
    assert.equal(bus.getAnchor('b1'), block);
    assert.equal(bus.getAnchor('note'), text);
  });

  test('unregister removes it', () => {
    const unregister = bus.registerAnchor('b1', anchor());
    unregister();
    assert.equal(bus.getAnchor('b1'), null);
  });

  test('a late unregister does not remove the anchor that replaced it', () => {
    const first = anchor();
    const second = anchor();
    const unregisterFirst = bus.registerAnchor('b1', first);
    const unregisterSecond = bus.registerAnchor('b1', second);
    assert.equal(bus.getAnchor('b1'), second);
    unregisterFirst();
    assert.equal(bus.getAnchor('b1'), second);
    unregisterSecond();
    assert.equal(bus.getAnchor('b1'), null);
  });

  test('unregistering twice, or after the same anchor registered again, removes nothing new', () => {
    const a = anchor();
    const unregisterFirst = bus.registerAnchor('b1', a);
    unregisterFirst();
    const unregisterSecond = bus.registerAnchor('b1', a);
    unregisterFirst();
    assert.equal(bus.getAnchor('b1'), a, 'the old unregister does not undo the new registration');
    unregisterSecond();
    unregisterSecond();
    assert.equal(bus.getAnchor('b1'), null);
  });

  test('unregistering one key leaves the others', () => {
    const a = anchor();
    const unregister = bus.registerAnchor('b1', anchor());
    bus.registerAnchor('b2', a);
    unregister();
    assert.equal(bus.getAnchor('b2'), a);
  });

  test('something that is not an anchor, or has no key, is not registered', () => {
    const cases = [['b1', null], ['b1', undefined], ['b1', {}], ['b1', { resolve: () => null }], ['b1', { reveal: () => {} }], ['b1', { resolve: 'x', reveal: 'y' }], [null, anchor()], [undefined, anchor()], ['', anchor()]];
    for (const [key, value] of cases) {
      const unregister = bus.registerAnchor(key, value);
      assert.equal(typeof unregister, 'function');
      unregister();
      assert.equal(bus.getAnchor(key), null);
    }
  });

  test('a bad registration does not disturb the anchor already there', () => {
    const a = anchor();
    bus.registerAnchor('b1', a);
    bus.registerAnchor('b1', null)();
    assert.equal(bus.getAnchor('b1'), a);
  });
});

describe('the note', () => {
  test('registering makes the tutor available for that note', () => {
    const ctx = note('n1');
    bus.registerTutorNote(ctx);
    assert.deepEqual([state().available, state().noteId], [true, 'n1']);
    assert.equal(bus.currentTutorNote(), ctx);
    assert.deepEqual(bus.currentTutorNote().getDoc(), { type: 'doc', content: [] });
  });

  test('nothing registered: not available, no current note', () => {
    assert.equal(state().available, false);
    assert.equal(bus.currentTutorNote(), null);
  });

  test('unregister makes it unavailable and keeps the conversation for a return', () => {
    const unregister = bus.registerTutorNote(note('n1'));
    bus.pushMessage({ role: 'user', text: 'hi' });
    const seq = state().seq;
    unregister();
    assert.deepEqual([state().available, state().noteId, state().messages.length, state().seq], [false, 'n1', 1, seq]);
    assert.equal(bus.currentTutorNote(), null);
  });

  test('switching to another note starts over: hint, quiz and signals go, the thread stays with a divider, seq goes up', () => {
    const unregister = bus.registerTutorNote(note('n1'));
    bus.openTutor({ skill: 'quiz' });
    bus.pushMessage({ role: 'user', text: 'hi' });
    bus.setOverlay(overlay());
    bus.setQuiz({ questions: [], index: 0, answers: [], done: false });
    bus.reportSignal('b1', { error: 'boom' });
    const seq = state().seq;
    const blockAnchor = anchor();
    bus.registerAnchor('b9', blockAnchor);

    unregister();
    bus.registerTutorNote(note('n2'));

    assert.deepEqual(state().messages.map((m) => [m.role, m.kind, m.text]), [['user', undefined, 'hi'], ['tutor', 'divider', 'Now in this note']]);
    assert.equal(state().overlay, null);
    assert.equal(state().quiz, null);
    assert.deepEqual(state().signals, {});
    assert.equal(state().seq, seq + 1);
    assert.deepEqual([state().available, state().noteId], [true, 'n2']);
    assert.equal(state().open, true, 'the tutor stays open');
    assert.equal(state().requests.length, 1, 'queued work stays queued');
    assert.equal(bus.getAnchor('b9'), blockAnchor, 'anchors belong to the components that registered them');
  });

  test('the switch also resets when the new note registers before the old one unregisters', () => {
    const unregisterOld = bus.registerTutorNote(note('n1'));
    bus.pushMessage({ role: 'user', text: 'hi' });
    bus.reportSignal('b1', { error: 'boom' });
    const next = note('n2');
    bus.registerTutorNote(next);
    assert.deepEqual([state().messages.length, Object.keys(state().signals).length, state().noteId], [2, 0, 'n2']);
    unregisterOld();
    assert.equal(state().available, true, 'the late unregister of the old note changes nothing');
    assert.equal(bus.currentTutorNote(), next);
  });

  test('the same note registering again keeps everything', () => {
    const unregister = bus.registerTutorNote(note('n1'));
    bus.pushMessage({ role: 'user', text: 'hi' });
    bus.setOverlay(overlay());
    bus.setQuiz({ questions: [], index: 0, answers: [], done: false });
    bus.reportSignal('b1', { error: 'boom' });
    const seq = state().seq;

    unregister();
    const again = note('n1');
    bus.registerTutorNote(again);

    assert.equal(state().messages.length, 1);
    assert.notEqual(state().overlay, null);
    assert.notEqual(state().quiz, null);
    assert.deepEqual(Object.keys(state().signals), ['b1']);
    assert.equal(state().seq, seq);
    assert.equal(state().available, true);
    assert.equal(bus.currentTutorNote(), again);
  });

  test('the same note registered twice over changes no state the second time', () => {
    bus.registerTutorNote(note('n1'));
    const before = state();
    const w = watch();
    const second = note('n1');
    bus.registerTutorNote(second);
    assert.equal(state(), before);
    assert.equal(w.count, 0);
    assert.equal(bus.currentTutorNote(), second, 'the newest registration is the current one');
  });

  test('going back to an earlier note starts over again', () => {
    bus.registerTutorNote(note('n1'));
    bus.registerTutorNote(note('n2'));
    bus.pushMessage({ role: 'user', text: 'in n2' });
    const seq = state().seq;
    bus.registerTutorNote(note('n1'));
    assert.deepEqual([state().noteId, state().messages.length, state().seq], ['n1', 2, seq + 1]);
    assert.equal(state().messages.at(-1).kind, 'divider');
  });

  test('an unregister only counts for its own registration, and only once', () => {
    const unregisterFirst = bus.registerTutorNote(note('n1'));
    unregisterFirst();
    const ctx = note('n1');
    const unregisterSecond = bus.registerTutorNote(ctx);
    unregisterFirst();
    assert.equal(state().available, true);
    assert.equal(bus.currentTutorNote(), ctx);
    unregisterSecond();
    assert.equal(state().available, false);
    const before = state();
    unregisterSecond();
    assert.equal(state(), before);
  });

  test('the same context object registered twice: the first unregister does not undo the second', () => {
    const ctx = note('n1');
    const unregisterFirst = bus.registerTutorNote(ctx);
    bus.registerTutorNote(ctx);
    unregisterFirst();
    assert.equal(state().available, true);
    assert.equal(bus.currentTutorNote(), ctx);
  });

  test('work started for one note can tell the note has changed', async () => {
    bus.registerTutorNote(note('n1'));
    const seq = state().seq;
    const work = Promise.resolve().then(() => state().seq === seq);
    bus.registerTutorNote(note('n2'));
    assert.equal(await work, false, 'seq moved on, so the late answer is dropped');

    const mine = bus.bumpSeq();
    const newer = bus.bumpSeq();
    assert.ok(newer > mine && state().seq === newer, 'a newer ask outdates the one before');
  });

  test('something that is not a note is not registered', () => {
    for (const notANote of [null, undefined, {}, { noteId: null }, { noteId: '' }, 'n1']) {
      const unregister = bus.registerTutorNote(notANote);
      assert.equal(typeof unregister, 'function');
      unregister();
      assert.deepEqual(state(), EMPTY, JSON.stringify(notANote));
      assert.equal(bus.currentTutorNote(), null);
    }
  });

  test('a bad registration does not push out the note already there', () => {
    const ctx = note('n1');
    bus.registerTutorNote(ctx);
    bus.registerTutorNote(null)();
    assert.equal(bus.currentTutorNote(), ctx);
    assert.equal(state().available, true);
  });
});

describe('remembering that the tutor is open', () => {
  test('only `open` is written, under devspaxe_tutor, and only when it changes', () => {
    bus.openTutor();
    assert.deepEqual(storage.writes, [[KEY, '{"open":true}']]);

    bus.openTutor({ skill: 'quiz' });
    bus.takeRequests();
    bus.pushMessage({ role: 'user', text: 'hi' });
    bus.setOverlay(overlay());
    bus.nextHint();
    bus.setQuiz({ questions: [], index: 0, answers: [], done: false });
    bus.bumpSeq();
    bus.reportSignal('b1', { error: 'boom' });
    bus.clearSignal('b1');
    bus.registerTutorNote(note('n1'))();
    assert.deepEqual(storage.writes, [[KEY, '{"open":true}']], 'nothing else is written');

    bus.closeTutor();
    assert.deepEqual(storage.writes, [[KEY, '{"open":true}'], [KEY, '{"open":false}']]);
    bus.closeTutor();
    assert.equal(storage.writes.length, 2);
  });

  test('a fresh load opens the tutor if it was open, with everything else empty', async () => {
    useStorage(fakeStorage({ [KEY]: '{"open":true}' }));
    const fresh = await loadFresh();
    assert.deepEqual(fresh.getTutorState(), { ...EMPTY, open: true });
  });

  test('a fresh load is closed if it was closed, or was never opened', async () => {
    useStorage(fakeStorage({ [KEY]: '{"open":false}' }));
    assert.equal((await loadFresh()).getTutorState().open, false);
    useStorage(fakeStorage());
    assert.deepEqual((await loadFresh()).getTutorState(), EMPTY);
  });

  test('anything else found in storage is ignored', async () => {
    useStorage(fakeStorage({ [KEY]: '{"open":true,"available":true,"noteId":"n9","messages":"junk","requests":[{"skill":"quiz"}],"signals":null,"seq":99}' }));
    assert.deepEqual((await loadFresh()).getTutorState(), { ...EMPTY, open: true });
  });

  test('`open` must be exactly true to count', async () => {
    for (const stored of ['{"open":"true"}', '{"open":1}', '{"open":null}', '{}', 'null', 'true', '[true]', '"open"', '0']) {
      useStorage(fakeStorage({ [KEY]: stored }));
      assert.deepEqual((await loadFresh()).getTutorState(), EMPTY, stored);
    }
  });

  test('unreadable storage loads closed', async () => {
    for (const stored of ['{open:true}', '{"open":tr', 'undefined', '<html>']) {
      useStorage(fakeStorage({ [KEY]: stored }));
      assert.deepEqual((await loadFresh()).getTutorState(), EMPTY, stored);
    }
  });

  test('storage that throws does not stop the tutor', async () => {
    useStorage({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('quota'); } });
    const fresh = await loadFresh();
    assert.deepEqual(fresh.getTutorState(), EMPTY);
    fresh.openTutor({ skill: 'quiz' });
    assert.equal(fresh.getTutorState().open, true);
    assert.equal(fresh.takeRequests().length, 1);
    fresh.closeTutor();
    assert.equal(fresh.getTutorState().open, false);
  });

  test('no storage at all (Node) does not stop the tutor', async () => {
    useStorage(undefined);
    const fresh = await loadFresh();
    assert.deepEqual(fresh.getTutorState(), EMPTY);
    fresh.toggleTutor();
    assert.equal(fresh.getTutorState().open, true);
    fresh.toggleTutor();
    assert.equal(fresh.getTutorState().open, false);
  });

  test('what one load writes, the next one reads', async () => {
    const shared = fakeStorage();
    useStorage(shared);
    const first = await loadFresh();
    first.openTutor();
    assert.equal((await loadFresh()).getTutorState().open, true);
    first.closeTutor();
    assert.equal((await loadFresh()).getTutorState().open, false);
  });

  test('the test reset forgets anchors, the note and subscribers', () => {
    const w = watch();
    bus.registerAnchor('b1', anchor());
    bus.registerAnchor('note', anchor());
    bus.registerTutorNote(note('n1'));
    bus.openTutor({ skill: 'quiz' });
    const told = w.count;
    bus.__resetTutorForTests();
    assert.deepEqual(state(), EMPTY);
    assert.equal(bus.getAnchor('b1'), null);
    assert.equal(bus.getAnchor('note'), null);
    assert.equal(bus.currentTutorNote(), null);
    bus.bumpSeq();
    assert.equal(w.count, told, 'subscribers from before the reset are gone');
  });

  test('the test reset closes the tutor without touching storage', () => {
    bus.openTutor();
    const writes = storage.writes.length;
    bus.__resetTutorForTests();
    assert.deepEqual(state(), EMPTY);
    assert.equal(storage.writes.length, writes);
  });
});

describe('phase 3: the app and the agent', () => {
  const app = (snapshot = { notes: [{ id: 'n2', title: 'Heaps' }] }) => ({ getSnapshot: () => snapshot, actions: {} });

  test('registerTutorApp sets app.ready; only its own unregister clears it; bad registrations are ignored', () => {
    for (const bad of [null, {}, { getSnapshot: 1, actions: {} }, { getSnapshot: () => ({}) }]) assert.equal(typeof bus.registerTutorApp(bad), 'function');
    assert.deepEqual([state().app.ready, bus.getTutorApp()], [false, null]);
    const first = app();
    const unregisterFirst = bus.registerTutorApp(first);
    assert.equal(bus.getTutorApp().getSnapshot, first.getSnapshot);
    const second = app();
    const unregisterSecond = bus.registerTutorApp(second);
    unregisterFirst();
    assert.deepEqual([state().app.ready, bus.getTutorApp().getSnapshot], [true, second.getSnapshot]);
    unregisterSecond();
    assert.deepEqual([state().app.ready, bus.getTutorApp()], [false, null]);
  });

  test('setAppView keeps only known views; selectPanelVisible needs open and the app or a note', () => {
    bus.setAppView({ view: 'graph', noteTitle: 'Heaps' });
    bus.setAppView({ view: 'admin' });
    assert.deepEqual(state().app, { ready: false, view: 'graph', noteTitle: 'Heaps' });
    const before = state();
    bus.setAppView({ view: 'graph' });
    assert.equal(state(), before, 'no change, no new state');
    assert.equal(bus.selectPanelVisible(state()), false);
    bus.openTutor();
    assert.equal(bus.selectPanelVisible(state()), false);
    bus.registerTutorApp(app());
    assert.equal(bus.selectPanelVisible(state()), true);
  });

  test('openTutor({ prompt }) queues it as work; a skill wins; an empty prompt is not queued', () => {
    bus.openTutor({ prompt: '  what is due  ' });
    bus.openTutor({ prompt: '   ' });
    bus.openTutor({ skill: 'quiz', prompt: 'ignored' });
    assert.deepEqual(bus.takeRequests().map(({ id, ...r }) => r), [{ prompt: 'what is due' }, { skill: 'quiz' }]);
  });

  test('waitForNote: true when the note registers (or already is), false after the wait', async () => {
    const later = bus.waitForNote('n2', 1000);
    bus.registerTutorNote(note('n1'));
    bus.registerTutorNote(note('n2'));
    assert.equal(await later, true);
    assert.equal(await bus.waitForNote('n2'), true);
    assert.equal(await bus.waitForNote('n3', 5), false);
  });

  test('the divider uses the note title from the registration or the app, and does not pile up', () => {
    bus.registerTutorApp(app());
    bus.registerTutorNote(note('n1'));
    bus.pushMessage({ role: 'user', text: 'hi' });
    bus.registerTutorNote(note('n2'));
    bus.registerTutorNote({ ...note('n3'), title: 'Tries' });
    assert.deepEqual(state().messages.map((m) => m.text), ['hi', 'Now in "Tries"']);
  });

  test('one pending confirm at a time; confirmAgent needs its id; stopAgent and a new run decline it', async () => {
    let runId = bus.beginAgentRun();
    const a = bus.requestConfirm(runId, { tool: 'trash_note', args: {}, preview: { title: 'T', lines: [] } });
    const b = bus.requestConfirm(runId, { tool: 'rename', args: {}, preview: { title: 'R', lines: [] } });
    assert.deepEqual(await a.decision, { approved: false, reason: 'superseded' });
    assert.equal(state().agent.pendingConfirm.id, b.id);
    assert.equal(bus.confirmAgent(a.id, true), false);
    bus.stopAgent();
    assert.deepEqual(await b.decision, { approved: false, reason: 'stopped' });
    assert.deepEqual([state().agent.running, state().agent.pendingConfirm], [false, null]);
    assert.equal(bus.requestConfirm(runId, {}).id, null, 'a stopped run cannot ask');
    runId = bus.beginAgentRun();
    const c = bus.requestConfirm(runId, {});
    bus.beginAgentRun();
    assert.equal((await c.decision).reason, 'superseded');
    const d = bus.requestConfirm(state().agent.runId, {});
    assert.equal(bus.confirmAgent(d.id, 'yes'), true);
    assert.equal((await d.decision).approved, false, 'only `true` approves');
  });
});
