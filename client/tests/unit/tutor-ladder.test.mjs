// The hint ladder (lib/tutor/ladder.js) and the modes/commands table (lib/tutor/modes.js).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, nextLevel, localCanServe, localHintFor, problemIdFor } from '../../src/lib/tutor/ladder.js';
import { MODES, MODE_LABELS, MODE_BLURBS, COMMANDS, parseCommand } from '../../src/lib/tutor/modes.js';

const RESULT = { skill: 'error', ok: true, title: 'Line 3: NameError', hints: ['A NameError, on line 3.', 'The name is used before it is defined.', 'Where is this name first given a value?'], target: null };

describe('LEVELS', () => {
  test('seven levels, 0 to 6, in order, with labels and descriptions', () => {
    assert.equal(LEVELS.length, 7);
    assert.deepEqual(LEVELS.map((l) => l.level), [0, 1, 2, 3, 4, 5, 6]);
    assert.deepEqual(LEVELS.map((l) => l.label), ['Think first', 'Where to look', 'Concept', 'Approach', 'Strategy', 'Detailed plan', 'Solution']);
    for (const l of LEVELS) assert.ok(typeof l.description === 'string' && l.description.length > 0, l.label);
    assert.ok(Object.isFrozen(LEVELS) && LEVELS.every(Object.isFrozen));
  });
});

describe('nextLevel', () => {
  test('climbs one level at a time and stops at 5', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((l) => nextLevel(l)), [1, 2, 3, 4, 5, 5, 5]);
  });
  test('reaches 6 only with allowSolution: true', () => {
    assert.equal(nextLevel(5, { allowSolution: true }), 6);
    assert.equal(nextLevel(6, { allowSolution: true }), 6);
    for (const allowSolution of [false, 'yes', 1, undefined]) assert.equal(nextLevel(5, { allowSolution }), 5, String(allowSolution));
  });
  test('odd input clamps: no level yet means the next one is 0', () => {
    for (const l of [undefined, null, NaN, Infinity, '3', -1, -50]) assert.equal(nextLevel(l), 0, String(l));
    assert.equal(nextLevel(99), 5);
    assert.equal(nextLevel(99, { allowSolution: true }), 6);
    assert.equal(nextLevel(2.7), 3);
  });
});

describe('localCanServe', () => {
  test('error and test, levels 0-2 only', () => {
    for (const skill of ['error', 'test']) for (const l of [0, 1, 2]) assert.equal(localCanServe(skill, l), true, `${skill} ${l}`);
    for (const skill of ['error', 'test']) for (const l of [3, 4, 5, 6, -1, 1.5, '1', null, NaN]) assert.equal(localCanServe(skill, l), false, `${skill} ${l}`);
    for (const skill of ['quiz', 'hint', 'debug', 'design', 'review', undefined, 'constructor']) assert.equal(localCanServe(skill, 0), false, String(skill));
  });
});

describe('localHintFor', () => {
  test('L0 is the guiding question, L1 points, L2 is the cause', () => {
    assert.equal(localHintFor(RESULT, 0), RESULT.hints[2]);
    assert.equal(localHintFor(RESULT, 1), RESULT.hints[0]);
    assert.equal(localHintFor(RESULT, 2), RESULT.hints[1]);
  });
  test('null when the hint is missing, blank, or the level is out of reach', () => {
    const one = { ...RESULT, hints: ['Only the kind.'] };
    assert.equal(localHintFor(one, 0), null);
    assert.equal(localHintFor(one, 1), 'Only the kind.');
    assert.equal(localHintFor(one, 2), null);
    assert.equal(localHintFor({ ...RESULT, hints: ['a', '  ', 'q'] }, 2), null);
    for (const l of [3, 6, -1, 0.5, '0', undefined]) assert.equal(localHintFor(RESULT, l), null, String(l));
  });
  test('null for a result that found nothing (its hint is a status line) or is not a result', () => {
    assert.equal(localHintFor({ skill: 'error', ok: false, hints: ['Run your code first.'] }, 1), null);
    for (const r of [null, undefined, 'x', {}, { ok: true }, { ok: true, hints: 'abc' }]) assert.equal(localHintFor(r, 1), null);
  });
});

describe('problemIdFor', () => {
  test('error and test ids name the block, the skill and the entry or test', () => {
    assert.equal(problemIdFor({ skill: 'error', blockId: 'b1', entryId: 'py-name' }), 'b1:error:py-name');
    assert.equal(problemIdFor({ skill: 'test', blockId: 'b1', testId: 't2' }), 'b1:test:t2');
    assert.equal(problemIdFor({ skill: 'test', blockId: 'b1', entryId: 'e', testId: 't2' }), 'b1:test:e');
    assert.equal(problemIdFor({ skill: 'error', blockId: 'b1' }), 'b1:error:');
  });
  test('design and review ids name the block (or the note) and the mode', () => {
    assert.equal(problemIdFor({ skill: 'design', blockId: 'b9', mode: 'examiner' }), 'b9:examiner');
    assert.equal(problemIdFor({ skill: 'review', mode: 'reviewer' }), 'note:reviewer');
  });
  test('anything else is a chat turn; ids never exceed 80 chars', () => {
    assert.equal(problemIdFor({ skill: 'quiz', n: 4 }), 'chat:4');
    assert.equal(problemIdFor({ n: 0 }), 'chat:0');
    assert.equal(problemIdFor(), 'chat:');
    const long = problemIdFor({ skill: 'error', blockId: 'b'.repeat(200), entryId: 'x' });
    assert.equal(long.length, 80);
  });
});

describe('modes and commands', () => {
  test('three modes with labels and blurbs', () => {
    assert.deepEqual(MODES, ['tutor', 'examiner', 'reviewer']);
    assert.deepEqual(MODE_LABELS, { tutor: 'Tutor', examiner: 'Examiner', reviewer: 'Reviewer' });
    for (const m of MODES) assert.ok(typeof MODE_BLURBS[m] === 'string' && MODE_BLURBS[m].length > 0 && !MODE_BLURBS[m].includes('\n'), m);
    assert.deepEqual(Object.keys(COMMANDS).sort(), ['/debug', '/design', '/due', '/error', '/examiner', '/hint', '/new', '/open', '/quiz', '/review', '/reviewer', '/test', '/tutor']);
    assert.deepEqual(COMMANDS['/design'], { mode: 'examiner', kind: 'design' });
    assert.deepEqual(COMMANDS['/reviewer'], { setMode: 'reviewer' });
    assert.deepEqual(COMMANDS['/quiz'], { skill: 'quiz' });
    assert.deepEqual(COMMANDS['/open'], { intent: 'open' });
    assert.ok(Object.isFrozen(COMMANDS) && Object.values(COMMANDS).every(Object.isFrozen));
  });
  test('parseCommand: first token, any case, rest trimmed', () => {
    assert.deepEqual(parseCommand('/hint'), { command: '/hint', rest: '' });
    assert.deepEqual(parseCommand('  /DeBuG   why is x 3?  '), { command: '/debug', rest: 'why is x 3?' });
    assert.deepEqual(parseCommand('/review\nthe loop'), { command: '/review', rest: 'the loop' });
  });
  test('parseCommand: null for unknown, partial, or not-first commands', () => {
    for (const t of ['/hints', '/hint!', 'please /hint', '/', '/ hint', '/constructor', '/__proto__', '/toString', 'hint', '', null, undefined, 42]) {
      assert.equal(parseCommand(t), null, String(t));
    }
  });
});
