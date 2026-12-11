// The scripted debugging conversation (lib/tutor/debugScript.js).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DEBUG_STEPS, startDebug, advanceDebug } from '../../src/lib/tutor/debugScript.js';

const WITH_ERROR = { blockId: 'b1', error: 'NameError: name x is not defined' };
const NO_ERROR = { blockId: 'b1', error: '' };

// answer every step with a real answer, returning every view on the way
function walk(signal, opts) {
  const views = [startDebug(signal, opts)];
  while (!views.at(-1).done && views.length < 20) views.push(advanceDebug(views.at(-1).session, 'my answer here', signal, opts));
  return views;
}

describe('DEBUG_STEPS', () => {
  test('six steps, in order, each with a question and a target kind', () => {
    assert.deepEqual(DEBUG_STEPS.map((s) => s.id), ['expected', 'actual', 'log', 'reproduce', 'narrow', 'root']);
    assert.deepEqual(DEBUG_STEPS.map((s) => s.target), ['output', 'output', 'error', 'output', 'line', 'line']);
    assert.equal(DEBUG_STEPS[0].question, 'What did you expect the program to do?');
    assert.equal(DEBUG_STEPS[2].question, 'What does the error or log say? Read its last line.');
    assert.ok(Object.isFrozen(DEBUG_STEPS) && DEBUG_STEPS.every(Object.isFrozen));
  });
});

describe('startDebug', () => {
  test('starts at the first step', () => {
    assert.deepEqual(startDebug(WITH_ERROR), {
      session: { step: 0, answers: [], blockId: 'b1' },
      question: DEBUG_STEPS[0].question,
      target: { kind: 'output', blockId: 'b1' },
      done: false,
      canEscalate: false,
    });
  });
  test('takes the error line as given, or from an injected locate', () => {
    assert.equal(startDebug(WITH_ERROR, { line: 7 }).session.line, 7);
    assert.equal(startDebug(WITH_ERROR, { locate: (s) => (s.blockId === 'b1' ? 4 : null) }).session.line, 4);
    assert.equal(startDebug(WITH_ERROR, { line: 2, locate: () => 9 }).session.line, 2);
    for (const opts of [{ line: 0 }, { line: -3 }, { line: 1.5 }, { line: '3' }, { locate: () => { throw new Error('boom'); } }, { locate: 'nope' }]) {
      assert.ok(!('line' in startDebug(WITH_ERROR, opts).session), JSON.stringify(opts));
    }
  });
  test('survives a missing signal', () => {
    for (const s of [null, undefined, 'x']) {
      const v = startDebug(s);
      assert.deepEqual([v.session.blockId, v.target, v.done], [null, { kind: 'output', blockId: null }, false]);
    }
  });
});

describe('advanceDebug', () => {
  test('with an error: all six steps, then done with a closing message', () => {
    const views = walk(WITH_ERROR, { line: 5 });
    assert.equal(views.length, 7);
    assert.deepEqual(views.slice(0, 6).map((v) => v.question), DEBUG_STEPS.map((s) => s.question));
    assert.deepEqual(views.map((v) => v.target?.kind ?? null), ['output', 'output', 'error', 'output', 'line', 'line', null]);
    assert.deepEqual(views[4].target, { kind: 'line', blockId: 'b1', line: 5 });
    const last = views.at(-1);
    assert.equal(last.done, true);
    assert.ok(last.question.length > 0 && !DEBUG_STEPS.some((s) => s.question === last.question));
    assert.deepEqual(last.session.answers.map((a) => a.step), DEBUG_STEPS.map((s) => s.id));
  });

  test('canEscalate only from step 3 on, and once done', () => {
    assert.deepEqual(walk(WITH_ERROR).map((v) => v.canEscalate), [false, false, false, true, true, true, true]);
  });

  test('no error: the log step is skipped, and the student is told', () => {
    const views = walk(NO_ERROR);
    assert.equal(views.length, 6);
    assert.ok(!views.some((v) => v.target?.kind === 'error'));
    assert.match(views[2].question, /no error message/i);
    assert.ok(views[2].question.endsWith(DEBUG_STEPS[3].question));
    assert.ok(!views.at(-1).session.answers.some((a) => a.step === 'log'));
  });

  test('a line step without a known line points at the block', () => {
    assert.deepEqual(walk(WITH_ERROR)[4].target, { kind: 'block', blockId: 'b1' });
  });

  test('blank, very short or "idk" answers ask the same step again', () => {
    const start = startDebug(WITH_ERROR);
    for (const answer of ['', '   ', 'ok', 'a b', 'idk', 'IDK.', 'dunno', 'no idea!', "I don't know", undefined, null, 42]) {
      const v = advanceDebug(start.session, answer, WITH_ERROR);
      assert.equal(v.reask, true, JSON.stringify(answer));
      assert.equal(v.session.step, 0);
      assert.deepEqual(v.session.answers, []);
      assert.ok(v.question.endsWith(DEBUG_STEPS[0].question) && v.question !== DEBUG_STEPS[0].question, 'nudged');
    }
    const real = advanceDebug(start.session, 'idk why, but it printed 5', WITH_ERROR);
    assert.equal(real.session.step, 1);
    assert.ok(!('reask' in real));
  });

  test('never mutates the session it is given', () => {
    const start = startDebug(WITH_ERROR);
    const frozen = structuredClone(start.session);
    advanceDebug(start.session, 'it should print 3', WITH_ERROR);
    assert.deepEqual(start.session, frozen);
  });

  test('a finished session stays finished; a broken one starts over', () => {
    const done = walk(WITH_ERROR).at(-1);
    const again = advanceDebug(done.session, 'more words here', WITH_ERROR);
    assert.deepEqual([again.done, again.session.answers.length], [true, 6]);
    for (const s of [null, {}, { step: -1, answers: [] }, { step: 99, answers: [] }, { step: 1 }, { step: '1', answers: [] }]) {
      const v = advanceDebug(s, 'some answer', WITH_ERROR);
      assert.deepEqual([v.session.step, v.done, v.question], [0, false, DEBUG_STEPS[0].question], JSON.stringify(s));
    }
  });

  test('stored answers are trimmed and capped', () => {
    const v = advanceDebug(startDebug(WITH_ERROR).session, `  ${'x'.repeat(5000)}  `, WITH_ERROR);
    assert.equal(v.session.answers[0].answer.length, 2000);
  });
});
