// Tutor error explainer: location parsing for each trace format, table matching,
// the stdin special case and table hygiene.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseErrorLocation, matchError, explainError } from '../../src/lib/tutor/errors.js';
import { ERROR_TABLE, UNKNOWN_ENTRY } from '../../src/lib/tutor/errorTable.js';

describe('table', () => {
  test('entries are complete and clean', () => {
    assert.ok(ERROR_TABLE.length >= 45);
    const ids = new Set();
    const strings = [];
    for (const e of ERROR_TABLE) {
      assert.ok(!ids.has(e.id), `duplicate id ${e.id}`);
      ids.add(e.id);
      assert.ok(e.kind && e.cause && e.question, e.id);
      assert.ok(e.test instanceof RegExp && e.langs.length, e.id);
      strings.push(e.kind, e.cause, e.question);
      if (e.noInput) strings.push(e.noInput.cause, e.noInput.question);
    }
    strings.push(UNKNOWN_ENTRY.kind, UNKNOWN_ENTRY.cause, UNKNOWN_ENTRY.question);
    for (const s of strings) {
      assert.ok(!s.includes('\n'), s);
      assert.ok(!s.includes('```'), s);
      assert.ok(s.length <= 220, `${s.length}: ${s}`);
    }
  });
});

describe('locations', () => {
  const pyCode = 'a = 1\nb = 0\nprint(a / b)\n';
  test('python server trace', () => {
    const err = 'Traceback (most recent call last):\n  File "/tmp/devspaxe-abc/script.py", line 3, in <module>\nZeroDivisionError: division by zero';
    assert.deepEqual(parseErrorLocation(err, { language: 'python', code: pyCode }), { line: 3, col: null, symbol: null, via: 'trace' });
  });
  test('python pyodide trace takes the last user frame and skips library frames', () => {
    const err = 'Traceback (most recent call last):\n  File "<exec>", line 5, in <module>\n  File "/lib/python3.11/site-packages/x.py", line 99, in f\n  File "<exec>", line 2, in g\nValueError: bad';
    assert.equal(parseErrorLocation(err, { language: 'python', code: 'a\nb\nc\nd\ne\nf' }).line, 2);
  });
  test('c++ with column', () => {
    const err = '/tmp/d/main.cpp:7:5: error: expected \';\' before \'return\'';
    assert.deepEqual(parseErrorLocation(err, { language: 'c++', code: '1\n2\n3\n4\n5\n6\n7\n8' }), { line: 7, col: 5, symbol: null, via: 'trace' });
  });
  test('java compile and runtime', () => {
    const code = 'a\nb\nc\nd\ne';
    assert.equal(parseErrorLocation('Main.java:4: error: \';\' expected', { language: 'java', code }).line, 4);
    const rt = 'Exception in thread "main" java.lang.ArithmeticException: / by zero\n\tat java.base/jdk.internal.Foo.bar(Foo.java:9)\n\tat Main.main(Main.java:3)';
    assert.equal(parseErrorLocation(rt, { language: 'java', code }).line, 3);
  });
  test('javascript symbol lookup skips comment lines', () => {
    const code = '// foo is here\nconst a = 1;\nconsole.log(foo + a);';
    assert.deepEqual(
      parseErrorLocation('ReferenceError: foo is not defined', { language: 'js', code }),
      { line: 3, col: 13, symbol: 'foo', via: 'symbol' },
    );
  });
  test('clamps lines beyond the code', () => {
    const err = 'File "<exec>", line 40, in <module>\nZeroDivisionError: division by zero';
    assert.equal(parseErrorLocation(err, { language: 'python', code: 'a\nb' }).line, null);
  });
});

describe('explaining', () => {
  test('matches and fills names', () => {
    const r = explainError({ error: "NameError: name 'total' is not defined", language: 'python', code: 'print(total)' });
    assert.equal(r.entryId, 'py-name');
    assert.equal(r.hints.length, 3);
    assert.ok(r.hints[0].includes('"total"'));
    assert.equal(r.location.via, 'symbol');
    assert.equal(matchError('x', 'python'), null);
  });
  test('EOF with empty stdin points at the stdin box', () => {
    const base = { error: 'EOFError: EOF when reading a line', language: 'python', code: 'input()' };
    const empty = explainError({ ...base, stdin: '' });
    assert.equal(empty.hints[1], 'The program reads input but none was given.');
    assert.ok(empty.hints[2].includes('Input (stdin)'));
    assert.notEqual(explainError({ ...base, stdin: '1\n' }).hints[1], empty.hints[1]);
    const j = explainError({ error: 'java.util.NoSuchElementException', language: 'java', stdin: '' });
    assert.ok(j.hints[2].includes('Input (stdin)'));
  });
  test('timeout', () => {
    for (const msg of ['Execution timed out (5s limit)', 'Execution timed out (15s limit)']) {
      assert.equal(explainError({ error: msg, language: 'javascript' }).entryId, 'timeout');
    }
  });
  test('exit codes and silent failures', () => {
    assert.equal(explainError({ error: '', language: 'cpp', exitCode: 139 }).entryId, 'silent-exit');
    assert.equal(explainError({ error: 'Segmentation fault (core dumped)', language: 'cpp', exitCode: 139 }).entryId, 'cpp-segfault');
    assert.equal(explainError({ error: 'oops', language: 'cpp', exitCode: 139 }).entryId, 'cpp-segfault');
  });
  test('unknown errors get the generic entry with a location', () => {
    const r = explainError({ error: 'File "<exec>", line 2, in <module>\nWeirdError: ???', language: 'python', code: 'a\nb' });
    assert.equal(r.entryId, 'unknown');
    assert.equal(r.location.line, 2);
  });
  test('sample of each language family', () => {
    const cases = [
      ['python', 'IndexError: list index out of range', 'py-index'],
      ['python', 'IndentationError: unexpected indent', 'py-indentation'],
      ['cpp', "main.cpp:3:9: error: ‘x’ was not declared in this scope", 'cpp-undeclared'],
      ['cpp', "undefined reference to `main'", 'cpp-undefined-main'],
      ['java', 'Main.java:3: error: cannot find symbol\n  x = 1;\n  ^\n  symbol:   variable x', 'java-symbol'],
      ['java', 'java.lang.ArrayIndexOutOfBoundsException: Index 5 out of bounds for length 3', 'java-array-index'],
      ['javascript', "TypeError: Cannot read properties of undefined (reading 'length')", 'js-read-undefined'],
      ['javascript', 'RangeError: Maximum call stack size exceeded', 'js-stack'],
    ];
    for (const [language, error, id] of cases) assert.equal(explainError({ error, language }).entryId, id, error);
  });
});
