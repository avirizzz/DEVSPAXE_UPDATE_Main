// The tutor's skills (lib/tutor/skills.js): a signal or a doc in, a SkillResult out.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { errorSkill, testSkill, quizSkill, hasError, hasFailing } from '../../src/lib/tutor/skills.js';

const CODE = 'x = 1\nprint(y)\n';
const TRACE = 'Traceback (most recent call last):\n  File "main.py", line 2, in <module>\n    print(y)\nNameError: name \'y\' is not defined';
const sig = (over = {}) => ({
  blockId: 'b1', language: 'python', error: TRACE, output: '', exitCode: 1, stdin: '',
  testCases: [], testResults: {}, getCode: () => CODE, codeAtRun: CODE, at: 1, ...over,
});

// No hint may be a code dump: one line each, no fences, no line of the student's code copied in.
function assertGuides(result, code) {
  const lines = code.split('\n').map((l) => l.trim()).filter((l) => l.length > 3);
  assert.ok(result.hints.length >= 1 && result.hints.length <= 3, 'one to three hints');
  for (const h of result.hints) {
    assert.equal(typeof h, 'string');
    assert.ok(!h.includes('\n'), `newline in: ${h}`);
    assert.ok(!h.includes('```'), `fence in: ${h}`);
    for (const l of lines) assert.ok(!h.includes(l), `hint copies code "${l}": ${h}`);
  }
}

describe('errorSkill', () => {
  test('points at the traced line, short title', () => {
    const r = errorSkill(sig());
    assert.equal(r.skill, 'error');
    assert.equal(r.ok, true);
    assert.deepEqual(r.target, { kind: 'code-line', blockId: 'b1', line: 2 });
    assert.match(r.title, /^Line 2: /);
    assert.ok(r.title.length <= 70);
    assert.ok(!r.hints[0].includes('from your last run'));
    assertGuides(r, CODE);
  });

  test('no line found: targets the block', () => {
    const r = errorSkill(sig({ error: 'something odd happened', codeAtRun: 'a', getCode: () => 'a' }));
    assert.equal(r.ok, true);
    assert.deepEqual(r.target, { kind: 'block', blockId: 'b1' });
  });

  test('code edited since the run: hint 1 says so; getCode throwing is not "edited"', () => {
    const edited = errorSkill(sig({ getCode: () => 'x = 2\nprint(y)\n' }));
    assert.match(edited.hints[0], /\(from your last run\)\.?$/);
    assert.equal(edited.meta.stale, true);
    const broken = errorSkill(sig({ getCode: () => { throw new Error('gone'); } }));
    assert.ok(!broken.hints[0].includes('from your last run'));
    const missing = errorSkill(sig({ getCode: undefined }));
    assert.equal(missing.ok, true);
    assert.ok(!missing.hints[0].includes('from your last run'));
  });

  test('no signal or no error: ok false with the one "run first" hint', () => {
    for (const s of [null, undefined, sig({ error: '' }), sig({ error: '   ' })]) {
      const r = errorSkill(s);
      assert.equal(r.ok, false);
      assert.deepEqual(r.hints, ["Run your code first; there's no error to explain yet."]);
      assert.equal(r.target, null);
    }
  });

  test('a multi-line, fenced error never leaks into hints', () => {
    const code = 'def total(items):\n    return sum(itemz)\n';
    const err = 'Traceback (most recent call last):\n  File "main.py", line 2, in total\n    return sum(itemz)\n```\nNameError: name \'itemz\' is not defined';
    assertGuides(errorSkill(sig({ error: err, codeAtRun: code, getCode: () => code })), code);
  });
});

describe('testSkill', () => {
  const cases = [{ id: 't1', stdin: '1', expected: '2' }, { id: 't2', stdin: '-3', expected: '-2' }];

  test('mismatch: test-row target on the first failing case', () => {
    const r = testSkill(sig({ error: '', testCases: cases, testResults: { t1: { status: 'pass', actual: '2' }, t2: { status: 'fail', actual: '-4' } } }));
    assert.equal(r.ok, true);
    assert.deepEqual(r.target, { kind: 'test-row', blockId: 'b1', testId: 't2' });
    assert.match(r.title, /^Case 2: /);
    assertGuides(r, CODE);
  });

  test('a given testId wins when failing; a passing one falls back to the failing case', () => {
    const results = { t1: { status: 'fail', actual: '0' }, t2: { status: 'fail', actual: '0' } };
    assert.equal(testSkill(sig({ testCases: cases, testResults: results }), 't2').target.testId, 't2');
    const mixed = { t1: { status: 'pass', actual: '2' }, t2: { status: 'fail', actual: '0' } };
    assert.equal(testSkill(sig({ testCases: cases, testResults: mixed }), 't1').target.testId, 't2');
  });

  test('crashed case goes through the error path, code-line target, case number in title', () => {
    const r = testSkill(sig({ error: '', testCases: cases, testResults: { t1: { status: 'pass', actual: '2' }, t2: { status: 'error', error: TRACE } } }));
    assert.equal(r.skill, 'test');
    assert.equal(r.ok, true);
    assert.equal(r.meta.crashed, true);
    assert.deepEqual(r.target, { kind: 'code-line', blockId: 'b1', line: 2 });
    assert.match(r.title, /^Case 2 crashed on line 2: /);
    assertGuides(r, CODE);
  });

  test('crashed with no error text: still ok, test-row target', () => {
    const r = testSkill(sig({ testCases: cases, testResults: { t1: { status: 'error', error: '' } } }));
    assert.equal(r.ok, true);
    assert.deepEqual(r.target, { kind: 'test-row', blockId: 'b1', testId: 't1' });
    assert.match(r.title, /^Case 1 crashed/);
  });

  test('nothing failing (or results for deleted cases only): ok false', () => {
    const msg = ['No failing tests right now. Run your tests first.'];
    assert.deepEqual(testSkill(null).hints, msg);
    assert.equal(testSkill(sig({ testCases: cases, testResults: { t1: { status: 'pass', actual: '2' } } })).ok, false);
    assert.equal(testSkill(sig({ testCases: cases, testResults: { gone: { status: 'fail' } } })).ok, false);
  });

  test('hasError / hasFailing', () => {
    assert.equal(hasError(sig()), true);
    assert.equal(hasError(sig({ error: null })), false);
    assert.equal(hasFailing(sig({ testCases: cases, testResults: { t2: { status: 'error' } } })), true);
    assert.equal(hasFailing(sig({ testCases: 'nope' })), false);
  });
});

describe('quizSkill', () => {
  const t = (text, bold) => ({ type: 'text', text, ...(bold ? { marks: [{ type: 'bold' }] } : {}) });
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [t('A '), t('stack', true), t(' is a LIFO structure.')] }] };

  test('builds questions from bold terms', () => {
    const { result, questions } = quizSkill(doc);
    assert.equal(result.ok, true);
    assert.ok(questions.length >= 1);
    assert.equal(result.target, null);
    assert.match(result.title, /1 question\b/);
  });

  test('empty or missing doc: ok false, suggests bold terms or "Term: definition"', () => {
    for (const d of [null, { type: 'doc', content: [] }, { nonsense: true }]) {
      const { result, questions } = quizSkill(d);
      assert.equal(result.ok, false);
      assert.deepEqual(questions, []);
      assert.match(result.hints[0], /key terms bold/);
      assert.match(result.hints[0], /Term: definition/);
    }
  });
});
