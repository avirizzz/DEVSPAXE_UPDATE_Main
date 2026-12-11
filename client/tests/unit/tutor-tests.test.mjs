import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOutput, compareOutput, stdinTraits, explainFailingTest } from '../../src/lib/tutor/tests.js';

describe('compareOutput kinds', () => {
  const kind = (e, a) => compareOutput(e, a).kind;
  test('match (after normalising)', () => {
    assert.equal(kind('5\n', '5  \r\n'), 'match');
    assert.equal(normalizeOutput(null), '');
  });
  test('empty', () => assert.equal(kind('5', ''), 'empty'));
  test('whitespace', () => {
    assert.equal(kind('1 2 3', '1  2 3'), 'whitespace');
    assert.equal(kind('1 2', '1\n2'), 'whitespace');
  });
  test('case', () => assert.equal(kind('Yes', 'yes'), 'case'));
  test('int-vs-float', () => {
    const c = compareOutput('5', '5.0');
    assert.equal(c.kind, 'int-vs-float');
    assert.equal(c.line, 1);
  });
  test('float-precision', () => assert.equal(kind('3.14', '3.1416'), 'float-precision'));
  test('off-by-one reports the line', () => {
    const c = compareOutput('1\n5\n9', '1\n4\n9');
    assert.deepEqual(c, { kind: 'off-by-one', line: 2, expectedLine: '5', actualLine: '4' });
  });
  test('extra-lines / missing-lines', () => {
    assert.equal(kind('a\nb', 'a\nb\nc'), 'extra-lines');
    assert.equal(compareOutput('a\nb', 'a\nb\nc').line, 3);
    assert.equal(kind('a\nb\nc', 'a\nb'), 'missing-lines');
  });
  test('prefix', () => assert.equal(kind('hello world', 'hello'), 'prefix'));
  test('different', () => {
    const c = compareOutput('cat\ndog', 'cat\nbird');
    assert.deepEqual(c, { kind: 'different', line: 2, expectedLine: 'dog', actualLine: 'bird' });
    assert.equal(kind('10', '25'), 'different');
  });
});

describe('stdinTraits', () => {
  test('each trait', () => {
    assert.deepEqual(stdinTraits(''), ['empty']);
    assert.deepEqual(stdinTraits('7'), ['single']);
    assert.ok(stdinTraits('-3 4').includes('negative'));
    assert.ok(stdinTraits('0 4').includes('zero'));
    assert.ok(stdinTraits('1000000').includes('large'));
    assert.ok(stdinTraits(Array(60).fill(0).map((_, i) => i + 1).join(' ')).includes('large'));
    assert.ok(stdinTraits('4 9 4').includes('duplicates'));
    assert.ok(!stdinTraits('2\n5 6').includes('duplicates'));
  });
});

describe('explainFailingTest', () => {
  const testCases = [
    { id: 'a', stdin: '3 4', expected: '7' },
    { id: 'b', stdin: '-3 4', expected: '1' },
    { id: 'c', stdin: '2 2', expected: '4' },
  ];
  const testResults = {
    a: { status: 'pass', actual: '7' },
    b: { status: 'fail', actual: '0' },
    c: { status: 'fail', actual: '5' },
  };

  test('null when nothing fails', () => {
    assert.equal(explainFailingTest({ testCases, testResults: { a: { status: 'pass' } } }), null);
  });

  test('picks first failing case with trait diff and ladder', () => {
    const r = explainFailingTest({ testCases, testResults });
    assert.equal(r.testId, 'b');
    assert.equal(r.crashed, false);
    assert.equal(r.comparison.kind, 'off-by-one');
    assert.deepEqual(r.traits.onlyFailing, ['negative']);
    assert.equal(r.hints.length, 3);
    assert.match(r.hints[0], /^Case 2:/);
    assert.match(r.hints[2], /only case with a negative number/);
    for (const h of r.hints) assert.ok(h.length <= 220 && !h.includes('\n'));
  });

  test('testId overrides the first failing case', () => {
    const r = explainFailingTest({ testCases, testResults, testId: 'c' });
    assert.equal(r.testId, 'c');
    assert.match(r.hints[0], /^Case 3:/);
    assert.deepEqual(r.traits.onlyFailing, ['duplicates']);
  });

  test('crashed case', () => {
    const r = explainFailingTest({
      testCases, testResults: { ...testResults, a: { status: 'error', error: 'NameError: x' } },
    });
    assert.equal(r.testId, 'a');
    assert.equal(r.crashed, true);
    assert.equal(r.error, 'NameError: x');
    assert.equal(r.comparison, null);
  });

  test('long values are truncated in hints', () => {
    const long = 'x'.repeat(200);
    const r = explainFailingTest({
      testCases: [{ id: 'z', stdin: '', expected: 'a' + long }],
      testResults: { z: { status: 'fail', actual: 'b' + long } },
    });
    assert.ok(r.hints[0].length <= 220);
  });
});
