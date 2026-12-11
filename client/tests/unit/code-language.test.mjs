// Switching a code block's language (lib/codeLanguage.js): per-language drafts,
// challenge starters, boilerplates and titles.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { BOILERPLATES, DEFAULT_TITLES, RUNNER_MARKS, switchLanguage, isUntouched, starterFor, runnableCode, studentCode, needsHarness } from '../../src/lib/codeLanguage.js';

const starters = { python: '# py starter\n', javascript: '// js starter\n', cpp: '// cpp starter\n', java: '// java starter\n' };
const tests = [{ id: 't1', stdin: '{"n":1}', expected: '1' }];
const challenge = (over = {}) => ({ text: starters.python, title: 'solution.py', stdin: '', testCases: tests, runtime: 'auto', starters, linkedBlockId: 'x', ...over });

describe('switchLanguage: challenge blocks', () => {
  test('an untouched starter is swapped for the new language\'s starter', () => {
    const next = switchLanguage(challenge(), 'python', 'cpp');
    assert.equal(next.text, starters.cpp);
    assert.equal(next.title, 'solution.cpp');
    assert.equal(next.drafts, undefined);
    assert.equal(next.linkedBlockId, null);
    assert.equal(next.testCases, tests, 'test cases are shared');
    assert.equal(next.starters, starters);
  });
  test('each language keeps its own draft', () => {
    let c = challenge({ text: 'my python' });
    c = switchLanguage(c, 'python', 'java');
    assert.equal(c.text, starters.java);
    assert.equal(c.title, 'Main.java');
    assert.deepEqual(c.drafts, { python: 'my python' });
    c = switchLanguage({ ...c, text: 'my java' }, 'java', 'javascript');
    assert.equal(c.text, starters.javascript);
    assert.equal(c.title, 'solution.js');
    c = switchLanguage(c, 'javascript', 'python');
    assert.equal(c.text, 'my python');
    assert.equal(c.title, 'solution.py');
    assert.deepEqual(c.drafts, { python: 'my python', java: 'my java' });
    c = switchLanguage(c, 'python', 'java');
    assert.equal(c.text, 'my java');
  });
  test('resetting a language to its starter drops the stale draft', () => {
    let c = switchLanguage(challenge({ text: 'my python' }), 'python', 'cpp');
    c = switchLanguage(c, 'cpp', 'python');
    c = switchLanguage({ ...c, text: starters.python }, 'python', 'cpp');
    assert.equal(c.drafts, undefined);
  });
  test('a title the user chose is left alone', () => {
    assert.equal(switchLanguage(challenge({ title: 'two-sum.py' }), 'python', 'cpp').title, 'two-sum.py');
  });
  test('a language without a starter falls back to its boilerplate, and back again', () => {
    let c = switchLanguage(challenge(), 'python', 'html');
    assert.equal(c.text, BOILERPLATES.html);
    assert.equal(c.title, 'solution.py');
    c = switchLanguage(c, 'html', 'java');
    assert.equal(c.text, starters.java);
    assert.equal(c.title, 'Main.java');
  });
});

describe('switchLanguage: ordinary blocks', () => {
  test('written code carries over unchanged, as before', () => {
    const c = switchLanguage({ text: 'x = 1', title: '', linkedBlockId: 'q' }, 'javascript', 'python');
    assert.equal(c.text, 'x = 1');
    assert.equal(c.title, '');
    assert.equal(c.linkedBlockId, null);
    assert.deepEqual(c.drafts, { javascript: 'x = 1' });
  });
  test('an untouched boilerplate becomes the new language\'s boilerplate', () => {
    const c = switchLanguage({ text: BOILERPLATES.javascript }, 'javascript', 'java');
    assert.equal(c.text, BOILERPLATES.java);
    assert.equal(c.drafts, undefined);
    assert.equal(c.title, undefined);
  });
  test('empty text gets the boilerplate; a saved draft wins over carrying text across', () => {
    assert.equal(switchLanguage({ text: '' }, 'python', 'cpp').text, BOILERPLATES.cpp);
    const c = switchLanguage({ text: 'py code', drafts: { cpp: 'cpp code' } }, 'python', 'cpp');
    assert.equal(c.text, 'cpp code');
    assert.deepEqual(c.drafts, { cpp: 'cpp code', python: 'py code' });
  });
  test('same language and missing content are harmless', () => {
    assert.deepEqual(switchLanguage({ text: 'a', linkedBlockId: 'z' }, 'python', 'python'), { text: 'a', linkedBlockId: null });
    assert.equal(switchLanguage(undefined, 'javascript', 'python').text, BOILERPLATES.python);
  });
});

describe('helpers', () => {
  test('isUntouched ignores trailing whitespace', () => {
    assert.ok(isUntouched({ text: `${BOILERPLATES.python}\n\n` }, 'python'));
    assert.ok(isUntouched(challenge(), 'python'));
    assert.ok(!isUntouched(challenge(), 'cpp'));
    assert.ok(!isUntouched({ text: 'print(1)' }, 'python'));
  });
  test('starterFor prefers the challenge starter', () => {
    assert.equal(starterFor(challenge(), 'java'), starters.java);
    assert.equal(starterFor({}, 'java'), BOILERPLATES.java);
    assert.equal(starterFor(challenge(), 'html'), BOILERPLATES.html);
    assert.equal(DEFAULT_TITLES.java, 'Main.java');
  });
});

describe('runnableCode: the hidden harness around a challenge block\'s text', () => {
  const harness = {
    python: { before: '', after: '\nprint(solve())\n' },
    java: { before: 'import java.util.*; public class Main { ', after: '\n    public static void main(String[] a) {}\n}\n' },
    cpp: { before: '#include <vector>\nusing namespace std;\n#line 1 "solution.cpp"\n', after: '\nint main() {}\n' },
  };
  const content = { text: 'static int solve() {\n    return 1;\n}\n', harness, starters: {} };
  test('before + text + after, for the block\'s language', () => {
    assert.equal(runnableCode(content, 'java'), `${harness.java.before}${content.text}${harness.java.after}`);
    assert.equal(runnableCode(content, 'python', 'def solve(): pass'), 'def solve(): pass\nprint(solve())\n');
    assert.equal(runnableCode(content, 'c++', 'int solve() { return 1; }'), `${harness.cpp.before}int solve() { return 1; }${harness.cpp.after}`);
  });
  test('the student\'s lines keep their numbers', () => {
    const text = 'line one\nline two\nline three';
    // same-line harness (Java, JS, Python): line N of the text is line N of the program
    ['java', 'python'].forEach((lang) => {
      const program = runnableCode(content, lang, text).split('\n');
      text.split('\n').forEach((line, i) => assert.ok(program[i].endsWith(line), `${lang} line ${i + 1}`));
    });
    // C++: the text starts right after a `#line 1` directive
    const cpp = runnableCode(content, 'cpp', text).split('\n');
    const at = cpp.indexOf('#line 1 "solution.cpp"');
    assert.deepEqual(cpp.slice(at + 1, at + 4), text.split('\n'));
  });
  test('skipped when the text carries its own runner, or there is no harness', () => {
    RUNNER_MARKS.forEach((mark) => {
      const old = `int solve() {}\n// ${mark}\nint main() {}\n`;
      assert.equal(runnableCode(content, 'cpp', old), old);
    });
    assert.equal(runnableCode(content, 'javascript', 'x'), 'x', 'no harness for that language');
    assert.equal(runnableCode({ text: 'print(1)' }, 'python'), 'print(1)', 'an ordinary block');
    assert.equal(runnableCode(undefined, 'python', 'print(1)'), 'print(1)');
    assert.equal(runnableCode({ harness }, 'python'), '\nprint(solve())\n');
  });
  test('studentCode undoes it (a file saved in the terminal), and leaves anything else whole', () => {
    ['java', 'python', 'cpp'].forEach((lang) => assert.equal(studentCode(content, lang, runnableCode(content, lang, 'my code')), 'my code'));
    assert.equal(studentCode(content, 'java', 'rewritten entirely'), 'rewritten entirely');
    assert.equal(studentCode({}, 'java', 'plain'), 'plain');
  });
  test('needsHarness: starters without a harness', () => {
    assert.equal(needsHarness({ starters: {} }), true);
    assert.equal(needsHarness({ starters: {}, harness: {} }), false);
    assert.equal(needsHarness({ text: 'x' }), false);
    assert.equal(needsHarness(undefined), false);
  });
});
