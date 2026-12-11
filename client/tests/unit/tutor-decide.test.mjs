// The tutor's decision layer (lib/tutor/decide.js): engines asked cheapest first,
// a confidence threshold, typed answers, and a time limit for the async ones.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { decide, rulesEngine, keywordEngine } from '../../src/lib/tutor/decide.js';

const CHOICE = { id: 'q', type: 'choice', options: ['a', 'b', 'c'] };
const STATE = { text: 'hello' };

// an engine that counts how often it is asked; `answer` is a value or a function
function engine(name, answer) {
  const e = {
    name,
    calls: [],
    answer(...args) { e.calls.push(args); return typeof answer === 'function' ? answer(...args) : answer; },
  };
  return e;
}
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const never = () => new Promise(() => {});
const NOTHING = { value: null, confidence: 0, why: '', engine: null, confident: false };

describe('threshold', () => {
  test('the first answer at or above the threshold wins, and nobody after it is asked', async () => {
    const low = engine('low', { value: 'a', confidence: 0.3 });
    const sure = engine('sure', { value: 'b', confidence: 0.8, why: 'because' });
    const later = engine('later', { value: 'c', confidence: 1 });
    assert.deepEqual(await decide(STATE, CHOICE, [low, sure, later]), { value: 'b', confidence: 0.8, why: 'because', engine: 'sure', confident: true });
    assert.equal(low.calls.length, 1);
    assert.equal(sure.calls.length, 1);
    assert.equal(later.calls.length, 0);
  });

  test('engines are asked in order, each with the state and the question', async () => {
    const order = [];
    const engines = ['one', 'two', 'three'].map((name) => engine(name, () => { order.push(name); return null; }));
    await decide(STATE, CHOICE, engines);
    assert.deepEqual(order, ['one', 'two', 'three']);
    for (const e of engines) assert.deepEqual(e.calls, [[STATE, CHOICE]]);
  });

  test('exactly at the threshold counts as confident; just under does not', async () => {
    assert.equal((await decide(STATE, CHOICE, [engine('e', { value: 'a', confidence: 0.6 })])).confident, true);
    assert.equal((await decide(STATE, CHOICE, [engine('e', { value: 'a', confidence: 0.59 })])).confident, false);
  });

  test('the threshold can be set per call', async () => {
    const e = engine('e', { value: 'a', confidence: 0.7 });
    assert.equal((await decide(STATE, CHOICE, [e], { threshold: 0.9 })).confident, false);
    assert.equal((await decide(STATE, CHOICE, [e], { threshold: 0.5 })).confident, true);
  });

  test('async engines are awaited', async () => {
    const e = engine('async', async () => ({ value: 'c', confidence: 0.9 }));
    assert.deepEqual(await decide(STATE, CHOICE, [e]), { value: 'c', confidence: 0.9, why: '', engine: 'async', confident: true });
  });
});

describe('nobody is confident', () => {
  test('the best answer comes back, marked not confident', async () => {
    const engines = [
      engine('first', { value: 'a', confidence: 0.2 }),
      engine('best', { value: 'b', confidence: 0.55, why: 'closest' }),
      engine('last', { value: 'c', confidence: 0.4 }),
    ];
    assert.deepEqual(await decide(STATE, CHOICE, engines), { value: 'b', confidence: 0.55, why: 'closest', engine: 'best', confident: false });
    assert.deepEqual(engines.map((e) => e.calls.length), [1, 1, 1]);
  });

  test('on a tie the earlier engine keeps it', async () => {
    const engines = [engine('early', { value: 'a', confidence: 0.4 }), engine('late', { value: 'b', confidence: 0.4 })];
    assert.equal((await decide(STATE, CHOICE, engines)).engine, 'early');
  });

  test('no answers, or no engines, is an empty answer', async () => {
    assert.deepEqual(await decide(STATE, CHOICE, [engine('quiet', null), engine('quiet too', undefined)]), NOTHING);
    assert.deepEqual(await decide(STATE, CHOICE, []), NOTHING);
  });
});

describe('answers that do not count', () => {
  test('a choice outside the options is ignored, however confident', async () => {
    const wrong = engine('wrong', { value: 'z', confidence: 1 });
    assert.deepEqual(await decide(STATE, CHOICE, [wrong]), NOTHING);
    const right = engine('right', { value: 'a', confidence: 0.7 });
    assert.deepEqual(await decide(STATE, CHOICE, [wrong, right]), { value: 'a', confidence: 0.7, why: '', engine: 'right', confident: true });
  });

  test('an invalid choice never becomes the "best" answer either', async () => {
    const engines = [engine('wrong', { value: 'nope', confidence: 0.5 }), engine('weak', { value: 'c', confidence: 0.1 })];
    assert.deepEqual(await decide(STATE, CHOICE, engines), { value: 'c', confidence: 0.1, why: '', engine: 'weak', confident: false });
  });

  test('choices are compared exactly: wrong case and wrong type are out', async () => {
    for (const value of ['A', ' a', 0, true, ['a'], {}]) {
      assert.deepEqual(await decide(STATE, CHOICE, [engine('e', { value, confidence: 1 })]), NOTHING, `value ${JSON.stringify(value)}`);
    }
  });

  test('a choice question without options takes any value', async () => {
    const open = { id: 'open', type: 'choice' };
    assert.equal((await decide(STATE, open, [engine('e', { value: 'anything', confidence: 1 })])).value, 'anything');
  });

  test('a missing value is not an answer', async () => {
    for (const answer of [{ confidence: 1 }, { value: null, confidence: 1 }, { value: undefined, confidence: 1 }, 0, '', false]) {
      assert.deepEqual(await decide(STATE, CHOICE, [engine('e', answer)]), NOTHING);
    }
  });

  test('boolean and score questions check the type of the value', async () => {
    const yesNo = { id: 'yn', type: 'boolean' };
    assert.deepEqual(await decide(STATE, yesNo, [engine('e', { value: 'true', confidence: 1 })]), NOTHING);
    assert.equal((await decide(STATE, yesNo, [engine('e', { value: false, confidence: 1 })])).value, false);

    const score = { id: 's', type: 'score' };
    for (const value of ['3', NaN, Infinity]) assert.deepEqual(await decide(STATE, score, [engine('e', { value, confidence: 1 })]), NOTHING);
    assert.equal((await decide(STATE, score, [engine('e', { value: 0, confidence: 1 })])).value, 0);
  });

  test('confidence is kept between 0 and 1', async () => {
    const confidenceOf = async (confidence) => (await decide(STATE, CHOICE, [engine('e', { value: 'a', confidence })])).confidence;
    assert.equal(await confidenceOf(7), 1);
    assert.equal(await confidenceOf(-2), 0);
    assert.equal(await confidenceOf(NaN), 0);
    assert.equal(await confidenceOf('high'), 0);
    assert.equal(await confidenceOf(undefined), 0);
    assert.equal(await confidenceOf('0.9'), 0.9);
  });

  test('an engine that throws or rejects is skipped', async () => {
    const throws = engine('throws', () => { throw new Error('boom'); });
    const rejects = engine('rejects', () => Promise.reject(new Error('offline')));
    const broken = { name: 'broken' }; // no answer() at all
    const fine = engine('fine', { value: 'a', confidence: 0.9 });
    assert.equal((await decide(STATE, CHOICE, [throws, rejects, broken, null, fine])).engine, 'fine');
    assert.deepEqual(await decide(STATE, CHOICE, [throws, rejects, broken, null]), NOTHING);
  });
});

describe('timeoutMs', () => {
  test('an async engine that takes too long is skipped and the next one answers', async () => {
    const slow = engine('slow', never);
    const next = engine('next', { value: 'b', confidence: 0.9 });
    const started = Date.now();
    const answer = await decide(STATE, CHOICE, [slow, next], { timeoutMs: 25 });
    assert.deepEqual(answer, { value: 'b', confidence: 0.9, why: '', engine: 'next', confident: true });
    assert.equal(slow.calls.length, 1);
    assert.ok(Date.now() - started >= 20, 'waited for the time limit before moving on');
  });

  test('every async engine gets its own time limit', async () => {
    const answer = await decide(STATE, CHOICE, [engine('slow', never), engine('slower', never)], { timeoutMs: 15 });
    assert.deepEqual(answer, NOTHING);
  });

  test('a slow confident answer does not beat the engines that answered in time', async () => {
    const weak = engine('weak', { value: 'a', confidence: 0.3 });
    const slow = engine('slow', async () => { await sleep(60); return { value: 'b', confidence: 1 }; });
    assert.deepEqual(await decide(STATE, CHOICE, [weak, slow], { timeoutMs: 10 }), { value: 'a', confidence: 0.3, why: '', engine: 'weak', confident: false });
  });

  test('an async engine that answers in time wins, and its timer is cleared', async (t) => {
    const set = t.mock.method(globalThis, 'setTimeout');
    const clear = t.mock.method(globalThis, 'clearTimeout');
    const quick = engine('quick', async () => ({ value: 'c', confidence: 0.9 }));
    assert.equal((await decide(STATE, CHOICE, [quick], { timeoutMs: 54321 })).engine, 'quick');
    const timers = set.mock.calls.filter((c) => c.arguments[1] === 54321);
    assert.equal(timers.length, 1);
    assert.ok(clear.mock.calls.some((c) => c.arguments[0] === timers[0].result), 'the pending timer was cleared');
  });

  test('the timer is cleared when the engine rejects, too', async (t) => {
    const set = t.mock.method(globalThis, 'setTimeout');
    const clear = t.mock.method(globalThis, 'clearTimeout');
    assert.deepEqual(await decide(STATE, CHOICE, [engine('rejects', () => Promise.reject(new Error('offline')))], { timeoutMs: 54322 }), NOTHING);
    const timers = set.mock.calls.filter((c) => c.arguments[1] === 54322);
    assert.equal(timers.length, 1);
    assert.ok(clear.mock.calls.some((c) => c.arguments[0] === timers[0].result));
  });

  test('engines that answer synchronously are never timed', async (t) => {
    const set = t.mock.method(globalThis, 'setTimeout');
    const sync = engine('sync', { value: 'a', confidence: 0.9 });
    assert.equal((await decide(STATE, CHOICE, [engine('quiet', null), sync], { timeoutMs: 1 })).engine, 'sync');
    assert.equal(set.mock.calls.length, 0);
  });

  test('without a time limit a slow engine is waited for', async () => {
    const slow = engine('slow', async () => { await sleep(30); return { value: 'a', confidence: 0.9 }; });
    assert.equal((await decide(STATE, CHOICE, [slow])).engine, 'slow');
  });

  test('zero, negative and non-numbers mean no time limit', async (t) => {
    const set = t.mock.method(globalThis, 'setTimeout');
    const later = () => new Promise((resolve) => { setImmediate(resolve, { value: 'a', confidence: 0.9 }); });
    for (const timeoutMs of [0, -5, NaN, Infinity, '50', null, undefined, {}]) {
      const answer = await decide(STATE, CHOICE, [engine('later', later)], { timeoutMs });
      assert.equal(answer.engine, 'later', `timeoutMs ${String(timeoutMs)}`);
    }
    assert.equal(set.mock.calls.length, 0);
  });

  test('a time limit longer than a timer can hold is shortened, not fired at once', async (t) => {
    const set = t.mock.method(globalThis, 'setTimeout');
    const later = () => new Promise((resolve) => { setImmediate(resolve, { value: 'a', confidence: 0.9 }); });
    assert.equal((await decide(STATE, CHOICE, [engine('later', later)], { timeoutMs: 1e12 })).engine, 'later');
    assert.deepEqual(set.mock.calls.map((c) => c.arguments[1]), [2 ** 31 - 1]);
  });

  test('a rejection that arrives after the time limit is swallowed', async () => {
    const unhandled = [];
    const onUnhandled = (err) => unhandled.push(err);
    process.on('unhandledRejection', onUnhandled);
    try {
      const late = engine('late', () => new Promise((_, reject) => { setTimeout(reject, 20, new Error('too late')); }));
      assert.deepEqual(await decide(STATE, CHOICE, [late], { timeoutMs: 5 }), NOTHING);
      await sleep(50);
      assert.deepEqual(unhandled, []);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  test('a thenable that is not a real promise is timed as well', async () => {
    const thenable = { then() { /* never settles */ } };
    const answer = await decide(STATE, CHOICE, [engine('thenable', () => thenable), engine('next', { value: 'a', confidence: 0.9 })], { timeoutMs: 10 });
    assert.equal(answer.engine, 'next');
  });
});

describe('keywordEngine', () => {
  const ask = (keywords, text, question = CHOICE, opts) => keywordEngine(keywords, opts).answer({ text }, question);

  test('the option with the most hits wins, and says why', () => {
    const answer = ask({ a: ['apple', 'apricot'], b: ['banana'] }, 'an apple and an apricot, no banana');
    assert.equal(answer.value, 'a');
    assert.equal(answer.why, 'matched 2 phrases for "a"');
    assert.ok(Math.abs(answer.confidence - 0.85) < 1e-9);
  });

  test('one clear hit is confident, a weak one is not', () => {
    assert.ok(ask({ a: ['apple'], b: ['banana'] }, 'apple').confidence >= 0.6);
    assert.ok(ask({ a: [['apple', 0.5]], b: ['banana'] }, 'apple').confidence < 0.6);
  });

  test('weights decide between options', () => {
    assert.equal(ask({ a: ['apple'], b: [['banana', 3]] }, 'apple banana').value, 'b');
    assert.equal(ask({ a: [['apple', 2]], b: ['banana'] }, 'apple banana').value, 'a');
  });

  test('a tie halves the confidence', () => {
    const answer = ask({ a: ['apple'], b: ['banana'] }, 'apple banana');
    assert.ok(Math.abs(answer.confidence - 0.325) < 1e-9);
  });

  test('confidence stops at 0.95', () => {
    assert.equal(ask({ a: [['apple', 50]] }, 'apple').confidence, 0.95);
  });

  test('the text is lower-cased first, and RegExps work on it', () => {
    assert.equal(ask({ a: ['apple'] }, 'APPLE Pie').value, 'a');
    assert.equal(ask({ a: [/\bpie\b/] }, 'APPLE Pie').value, 'a');
    assert.equal(ask({ a: [/\bpie\b/] }, 'magpies'), null);
  });

  test('no hits, no text, or a question that is not a choice: no answer', () => {
    assert.equal(ask({ a: ['apple'] }, 'pear'), null);
    assert.equal(ask({ a: ['apple'] }, ''), null);
    assert.equal(ask({ a: ['apple'] }, '   '), null);
    assert.equal(ask({ a: ['apple'] }, undefined), null);
    assert.equal(keywordEngine({ a: ['apple'] }).answer(undefined, CHOICE), null);
    assert.equal(ask({ a: ['apple'] }, 'apple', { id: 'yn', type: 'boolean' }), null);
  });

  test('`field` picks which part of the state is read', () => {
    const e = keywordEngine({ a: ['apple'] }, { field: 'title' });
    assert.equal(e.answer({ text: 'apple' }, CHOICE), null);
    assert.equal(e.answer({ title: 'Apple' }, CHOICE).value, 'a');
  });

  test('a /g RegExp matches on every call, not every other one', () => {
    const e = keywordEngine({ a: [/apple/g], b: ['banana'] });
    for (let i = 0; i < 6; i += 1) assert.equal(e.answer({ text: 'an apple' }, CHOICE)?.value, 'a', `call ${i + 1}`);
  });

  test('a /y RegExp is tried from the start on every call', () => {
    const e = keywordEngine({ a: [/apple/y] });
    for (let i = 0; i < 4; i += 1) assert.equal(e.answer({ text: 'apple pie' }, CHOICE)?.value, 'a', `call ${i + 1}`);
    assert.equal(e.answer({ text: 'an apple' }, CHOICE), null, 'sticky still means "at the start"');
  });

  test('a RegExp handed over mid-search still matches, and is left at the start', () => {
    const global = /apple/g;
    global.lastIndex = 99;
    const sticky = /an/y;
    sticky.lastIndex = 5;
    const e = keywordEngine({ a: [global, [sticky, 2]] });
    assert.equal(e.answer({ text: 'an apple' }, CHOICE).why, 'matched 3 phrases for "a"');
    assert.equal(global.lastIndex, 0);
    assert.equal(sticky.lastIndex, 0);
  });

  test('one /g RegExp shared by two options counts for both', () => {
    const shared = /fruit/g;
    const e = keywordEngine({ a: [shared], b: [shared] });
    for (let i = 0; i < 3; i += 1) {
      // both options score 1, which is a tie: half of 0.65. If the second use of
      // the RegExp missed, `a` would win outright with 0.65.
      const answer = e.answer({ text: 'apple is a fruit' }, CHOICE);
      assert.ok(Math.abs(answer.confidence - 0.325) < 1e-9, `call ${i + 1}: confidence ${answer.confidence}`);
    }
  });

  test('a frozen RegExp without g or y is not written to', () => {
    const frozen = Object.freeze(/apple/);
    assert.equal(keywordEngine({ a: [frozen] }).answer({ text: 'apple' }, CHOICE).value, 'a');
  });

  test('through decide, a /g phrase answers the same way every time', async () => {
    const engines = [keywordEngine({ a: [/apple/g], b: ['banana'] })];
    for (let i = 0; i < 4; i += 1) {
      const answer = await decide({ text: 'apple' }, CHOICE, engines);
      assert.deepEqual([answer.value, answer.engine, answer.confident], ['a', 'keywords', true]);
    }
  });

  test('an option the question does not offer is dropped by decide', async () => {
    const answer = await decide({ text: 'zebra' }, CHOICE, [keywordEngine({ z: ['zebra'] })]);
    assert.deepEqual(answer, NOTHING);
  });
});

describe('rulesEngine', () => {
  const rules = rulesEngine([
    { question: 'other', when: () => true, value: 'c' },
    { question: 'q', when: (s) => s.n > 10, value: 'b', confidence: 0.7, why: 'big' },
    { question: 'q', when: (s) => s.n > 5, value: (s) => (s.n % 2 ? 'a' : 'c') },
  ]);

  test('the first rule for this question whose `when` holds decides', () => {
    assert.deepEqual(rules.answer({ n: 11 }, CHOICE), { value: 'b', confidence: 0.7, why: 'big' });
  });

  test('a value can be worked out from the state; confidence defaults to 1', () => {
    assert.deepEqual(rules.answer({ n: 7 }, CHOICE), { value: 'a', confidence: 1, why: '' });
    assert.deepEqual(rules.answer({ n: 8 }, CHOICE), { value: 'c', confidence: 1, why: '' });
  });

  test('no rule holds: no answer', () => {
    assert.equal(rules.answer({ n: 1 }, CHOICE), null);
    assert.equal(rules.answer({ n: 99 }, { id: 'unknown', type: 'choice' }), null);
  });

  test('a rule decides through decide', async () => {
    assert.deepEqual(await decide({ n: 11 }, CHOICE, [rules]), { value: 'b', confidence: 0.7, why: 'big', engine: 'rules', confident: true });
  });
});
