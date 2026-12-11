// Daily Challenges (lib/challenges.js): picking, starter code, note docs and
// the orchestration, with a fake api.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { pickToday, dsaStarter, dsaStarters, dsaHarness, dsaHarnesses, dsaSignature, dsaParams, inferType, dsaTestCases, dsaDoc, sysDoc, ensureNotebook, ensureStarters, startDsa, answerSys, markDone, pyIdent, STARTER_VERSION } from '../../src/lib/challenges.js';
import { legacyPythonStarter } from '../../src/lib/challengeStarters.js';

const items = [0, 1, 2, 3].map((i) => ({ id: `dsa-${i}`, order: i }));
const row = (day, id, status, kind = 'dsa') => ({ day, kind, challenge_id: id, status });

describe('pickToday', () => {
  test('returns the item already on today\'s row', () => {
    assert.equal(pickToday([row('2026-01-05', 'dsa-2', 'served')], '2026-01-05', items, 'dsa').id, 'dsa-2');
  });
  test('carries a served-but-never-started challenge over', () => {
    const log = [row('2026-01-01', 'dsa-0', 'done'), row('2026-01-02', 'dsa-1', 'served')];
    assert.equal(pickToday(log, '2026-01-04', items, 'dsa').id, 'dsa-1');
  });
  test('skips started and done, in roadmap order', () => {
    const log = [row('2026-01-01', 'dsa-0', 'done'), row('2026-01-02', 'dsa-1', 'started')];
    assert.equal(pickToday(log, '2026-01-03', items, 'dsa').id, 'dsa-2');
  });
  test('ignores other kinds', () => {
    assert.equal(pickToday([row('2026-01-01', 'dsa-0', 'done', 'sys')], '2026-01-02', items, 'dsa').id, 'dsa-0');
  });
  test('null when everything is done', () => {
    const log = items.map((i) => row('2026-01-01', i.id, 'done'));
    assert.equal(pickToday(log, '2026-02-01', items, 'dsa'), null);
  });
});

const item = {
  id: 'dsa-7', title: 'Two Sum', difficulty: 'Easy', pattern: 'Arrays & Hashing', order: 6,
  description: 'Given `nums` and `target`, return indices.\nExactly one answer.',
  examples: [{ in: { nums: [2, 7], target: 9 }, out: [0, 1] }],
  constraints: ['2 <= `nums.length`'],
  params: ['nums', 'target'],
  tests: [{ in: { nums: [2, 7], target: 9 }, out: [0, 1] }, { in: { nums: [], target: null }, out: true }],
};

const typed = {
  id: 'dsa-8', title: 'Two Sum', params: ['nums', 'target'],
  tests: [{ in: { nums: [2, 7], target: 9 }, out: 1 }, { in: { nums: [], target: 3 }, out: 0 }],
};
const leaf = (val) => ({ val, left: null, right: null });
const treeItem = {
  id: 'dsa-9', title: 'Tree Sum', params: ['root', 'graph', 'levels', 'queries'],
  tests: [
    { in: { root: { val: 1, left: leaf(2), right: null }, graph: { 0: [1], 1: [] }, levels: [1, null, 2], queries: [{ l: 0, r: 1 }] }, out: 3 },
    { in: { root: null, graph: { 0: [] }, levels: [], queries: [] }, out: 0 },
  ],
};

describe('type inference', () => {
  const cases = [
    ['int', [1, -5, 0]],
    ['long', [1, 10 ** 18]],
    ['double', [1, 0.5]],
    ['bool', [true, false]],
    ['string', ['a', '']],
    ['int[]', [[1, 2], []]],
    ['int[]', [[]]],
    ['int[][]', [[], [[1, 2]], [[]]]],
    ['int[][][]', [[], [[[1]]]]],
    ['string[]', [[], ['a']]],
    ['string[][]', [[['a', 'b']]]],
    ['double[]', [[], [0.5, 1]]],
    ['double[][]', [[[0, 1, 0.5]]]],
    ['int?[]', [[1, null, 2], [3]]],
    ['tree', [null, leaf(1)]],
    ['tree', [{ val: 1 }, { val: 1, left: leaf(2), right: null }]],
    ['graph', [{ 0: [1, 2], 1: [] }, { 0: [] }]],
    ['graph', [{}, { 3: [4] }]],
    ['json', [{ keys: [1], children: [] }]],
    ['json', [{ val: 1, color: 'red', left: null, right: null }]],
    ['json', [{ root: leaf(1) }]],
    ['json', [[{ u: 0, v: 1 }], []]],
    ['json', [{ 0: [[1, 5]] }]],
    ['json', [[1, [2, 3]]]],
    ['json', [null, 4]],
    ['json', [null]],
    ['json', [{ A: ['B'] }, {}]],
    ['json', [[1], 2]],
  ];
  cases.forEach(([want, values]) => {
    test(`${want} from ${JSON.stringify(values).slice(0, 60)}`, () => assert.equal(inferType(values), want));
  });
  test('signature: one type per param, int unless an answer needs long', () => {
    assert.deepEqual(dsaSignature(typed).params.map((p) => [p.name, p.type]), [['nums', 'int[]'], ['target', 'int']]);
    assert.equal(dsaSignature(typed).returns, 'int');
    assert.equal(dsaSignature({ params: ['n'], tests: [{ in: { n: 1 }, out: 5 * 10 ** 9 }] }).returns, 'long');
    assert.deepEqual(dsaSignature(treeItem).params.map((p) => p.type), ['tree', 'graph', 'int?[]', 'json']);
  });
  test('a key only some tests pass becomes a parameter too', () => {
    const it = { params: ['root'], tests: [{ in: { root: leaf(1) }, out: 1 }, { in: { root: leaf(1), other: leaf(2) }, out: 0 }] };
    assert.deepEqual(dsaParams(it), ['root', 'other']);
    assert.match(dsaStarter(it, 'cpp'), /int solve\(TreeNode\* root, TreeNode\* other\)/);
  });
});

describe('starters per language', () => {
  const all = dsaStarters(typed);
  const lineCount = (t) => t.trimEnd().split('\n').length;
  test('only what the student edits: a comment and the solve stub', () => {
    assert.deepEqual(Object.keys(all), ['python', 'javascript', 'cpp', 'java']);
    assert.equal(all.cpp, '// Two Sum: write solve(), then press Run tests to check it.\nint solve(vector<int>& nums, int target) {\n    // Write your solution here\n    return 0;\n}\n');
    assert.equal(all.java, '// Two Sum: write solve(), then press Run tests to check it.\nstatic int solve(int[] nums, int target) {\n    // Write your solution here\n    return 0;\n}\n');
    assert.equal(all.python, '# Two Sum: write solve(), then press Run tests to check it.\n# nums: List[int], target: int -> int\ndef solve(nums, target):\n    # Write your solution here\n    pass\n');
    assert.equal(all.javascript, '// Two Sum: write solve(), then press Run tests to check it.\n// nums: number[], target: number -> number\nfunction solve(nums, target) {\n  // Write your solution here\n}\n');
    assert.throws(() => dsaStarter(typed, 'html'));
    assert.equal(dsaStarter(typed, 'c++'), all.cpp);
  });
  test('no starter shows includes, a parser, a main or a runner', () => {
    [...Object.values(all), ...Object.values(dsaStarters(treeItem))].forEach((t) => {
      assert.doesNotMatch(t, /#include|using namespace|import |public class|main\(|runner|struct Json \{|json\.loads|__STDIN__/);
    });
  });
  test('length cap: 5 to 12 lines in every language, even with trees and raw JSON', () => {
    const wide = { title: 'Wide', params: ['a', 'b', 'c', 'd', 'e', 'f'], tests: [{ in: { a: { val: 1 }, b: { 0: [1] }, c: [{ u: 1 }], d: { k: 'v' }, e: [1, null], f: 'x' }, out: 1 }] };
    [typed, treeItem, wide].forEach((it) => Object.entries(dsaStarters(it)).forEach(([lang, t]) => {
      const n = lineCount(t);
      assert.ok(n >= 4 && n <= 12, `${it.title} ${lang}: ${n} lines`);
    }));
    assert.equal(lineCount(all.cpp), 5);
    assert.equal(lineCount(all.java), 5);
  });
  test('trees, graphs, nullable ints and raw JSON: types as short comments', () => {
    const s = dsaStarters(treeItem);
    assert.match(s.cpp, /\n\/\/ struct TreeNode \{ int val; TreeNode \*left, \*right; \};\n\/\/ Json: j\[i\], j\["key"\][^\n]*\n\/\/ queries is the parsed JSON, e\.g\. \[\{"l":0,"r":1\}\]\nint solve\(TreeNode\* root, map<int, vector<int>>& graph, vector<optional<int>>& levels, const Json& queries\) \{/);
    assert.match(s.java, /\n\/\/ class TreeNode \{ int val; TreeNode left, right; \}\n\/\/ Json: get\(i\), get\("key"\)[^\n]*\n\/\/ queries is the parsed JSON[^\n]*\nstatic int solve\(TreeNode root, Map<Integer, List<Integer>> graph, Integer\[\] levels, Json queries\) \{/);
    assert.match(s.python, /\n# class TreeNode: val, left, right\n# queries is the parsed JSON \(dicts and lists\), e\.g\. \[\{"l":0,"r":1\}\]\n# root: Optional\[TreeNode\], graph: Dict\[int, List\[int\]\], levels: List\[Optional\[int\]\], queries: JSON -> int\ndef solve\(root, graph, levels, queries\):/);
    assert.match(s.javascript, /\n\/\/ class TreeNode \{ val, left, right \}\n\/\/ queries is the parsed JSON[^\n]*\n\/\/ root: TreeNode\|null, graph: Map<number, number\[\]>, levels: \(number\|null\)\[\], queries: JSON -> number\nfunction solve\(root, graph, levels, queries\) \{/);
  });
  test('a long answer changes the return type', () => {
    const big = { title: 'Big', params: ['n'], tests: [{ in: { n: 10 ** 12 }, out: 10 ** 12 }] };
    assert.match(dsaStarter(big, 'cpp'), /\nlong long solve\(long long n\) \{/);
    assert.match(dsaStarter(big, 'java'), /\nstatic long solve\(long n\) \{/);
  });
});

describe('the hidden harness', () => {
  const h = dsaHarnesses(typed);
  const th = dsaHarnesses(treeItem);
  test('one { before, after } per language', () => {
    assert.deepEqual(Object.keys(h), ['python', 'javascript', 'cpp', 'java']);
    Object.values(h).forEach((x) => assert.deepEqual(Object.keys(x), ['before', 'after']));
    assert.deepEqual(dsaHarness(typed, 'c++'), h.cpp);
  });
  test('before never adds a line: the student\'s text keeps its line numbers', () => {
    [h, th].forEach((set) => {
      assert.equal(set.python.before, '');
      assert.ok(!set.javascript.before.includes('\n'));
      assert.ok(!set.java.before.includes('\n'));
      assert.ok(!set.java.before.includes('//'), 'a comment would swallow the student\'s first line');
      assert.match(set.cpp.before, /\n#line 1 "solution\.cpp"\n$/);
    });
    assert.equal(h.javascript.before, '');
    assert.match(th.javascript.before, /^class TreeNode \{.*\} $/);
    assert.match(h.java.before, /^import java\.util\.\*; .*public class Main \{ static class TreeNode \{.*\} $/);
  });
  test('after starts on a new line and carries the runner', () => {
    Object.values(h).forEach((x) => { assert.ok(x.after.startsWith('\n')); assert.ok(x.after.includes('---- runner: do not edit ----')); });
    assert.match(h.cpp.before, /#include <vector>[\s\S]*using namespace std;[\s\S]*struct TreeNode \{[\s\S]*struct Json \{[\s\S]*namespace runner/);
    assert.match(h.cpp.after, /int main\(\) \{[\s\S]*vector<int> arg0\{\}; runner::conv\(args\["nums"\], arg0\);[\s\S]*cout << solve\(arg0, arg1\) << endl;/);
    assert.match(h.java.after, /public static void main\(String\[\] cmd\)[\s\S]*solve\(\(int\[\]\) runnerConv\(args\.get\("nums"\), int\[\]\.class\), \(int\) runnerConv\(args\.get\("target"\), int\.class\)\)[\s\S]*\n\}\n$/);
    assert.match(h.python.after, /_result = solve\(_args\.get\("nums"\), _args\.get\("target"\)\)/);
    assert.match(h.javascript.after, /typeof __STDIN__ === 'string' \? __STDIN__[\s\S]*solve\(args\.nums, args\.target\)/);
  });
  test('typed arguments: trees, graphs and raw JSON are converted in the runner', () => {
    assert.match(th.python.after, /class TreeNode:[\s\S]*solve\(_tree\(_args\.get\("root"\)\), _graph\(_args\.get\("graph"\)\), _args\.get\("levels"\), _args\.get\("queries"\)\)/);
    assert.match(th.javascript.after, /solve\(toTree\(args\.root\), toGraph\(args\.graph\), args\.levels, args\.queries\)/);
    assert.match(th.cpp.after, /cout << solve\(arg0, arg1, arg2, args\["queries"\]\) << endl;/);
    assert.match(th.java.after, /solve\(\(TreeNode\) runnerConv\(args\.get\("root"\), TreeNode\.class\), runnerGraph\(args\.get\("graph"\)\), \(Integer\[\]\) runnerConv\(args\.get\("levels"\), Integer\[\]\.class\), args\.get\("queries"\)\)/);
  });
});

describe('starter and test cases', () => {
  test('python is the default language', () => {
    assert.equal(dsaStarter(typed), dsaStarter(typed, 'python'));
  });
  test('param names are sanitised per language, input keys stay as given', () => {
    assert.equal(pyIdent('class'), 'class_');
    assert.equal(pyIdent('1st-arg'), '_1st_arg');
    const odd = { title: 'Odd', params: ['class', 'n-1', 'char', 'set'], tests: [{ in: { class: 1, 'n-1': 2, char: 'a', set: [1] }, out: 0 }] };
    assert.match(dsaStarter(odd, 'python'), /def solve\(class_, n_1, char, set\):/);
    assert.match(dsaHarness(odd, 'python').after, /solve\(_args\.get\("class"\), _args\.get\("n-1"\), /);
    assert.match(dsaStarter(odd, 'cpp'), /int solve\(int class_, int n_1, string char_, vector<int>& set_\) \{/);
    assert.match(dsaStarter(odd, 'java'), /static int solve\(int class_, int n_1, String char_, int\[\] set\) \{/);
    assert.match(dsaStarter(odd, 'javascript'), /function solve\(class_, n_1, char, set\) \{/);
    assert.match(dsaHarness(odd, 'javascript').after, /solve\(args\.class, args\["n-1"\], args\.char, args\.set\)/);
  });
  test('test cases use compact JSON', () => {
    const t = dsaTestCases(item);
    assert.equal(t.length, 2);
    assert.deepEqual(t[0], { id: 't1', stdin: '{"nums":[2,7],"target":9}', expected: '[0,1]' });
    assert.equal(t[1].expected, 'true');
    assert.equal(t[1].stdin, '{"nums":[],"target":null}');
  });
});

describe('dsaDoc', () => {
  const doc = dsaDoc(item, 'b1');
  const flat = JSON.stringify(doc);
  test('structure', () => {
    assert.equal(doc.type, 'doc');
    assert.match(doc.content[0].content[0].text, /Arrays & Hashing · Easy · Daily challenge/);
    assert.deepEqual(doc.content.at(-2), { type: 'codeEmbed', attrs: { blockId: 'b1' } });
    assert.deepEqual(doc.content.at(-1), { type: 'paragraph' });
    assert.ok(doc.content.some((n) => n.type === 'heading' && n.content[0].text === 'Examples'));
    assert.ok(doc.content.some((n) => n.type === 'bulletList'));
  });
  test('backticks become code marks', () => {
    assert.ok(doc.content[1].content.some((n) => n.text === 'nums' && n.marks?.[0].type === 'code'));
    assert.ok(flat.includes('"text":"Input: "'));
    assert.ok(flat.includes('nums = [2,7], target = 9'));
  });
  test('tree note only for tree inputs', () => {
    assert.ok(!flat.includes('Trees are given'));
    const t = { ...item, examples: [{ in: { root: { val: 1, left: null, right: null } }, out: 1 }] };
    assert.ok(JSON.stringify(dsaDoc(t, 'b')).includes('Trees are given'));
    const typedTree = { ...item, params: ['root'], tests: [{ in: { root: { val: 1, left: null, right: null } }, out: 1 }] };
    const said = JSON.stringify(dsaDoc(typedTree, 'b'));
    assert.ok(said.includes('TreeNode') && !said.includes('Trees are given'));
  });
});

function fakeApi() {
  const calls = [];
  let n = 0;
  const rec = (name, fn) => async (...a) => { calls.push([name, ...a]); return fn(...a); };
  return {
    calls,
    createSubject: rec('createSubject', (title) => ({ id: `s${++n}`, title })),
    createNotebook: rec('createNotebook', (title, subject_id) => ({ id: `nb${++n}`, title, subject_id })),
    createNote: rec('createNote', (notebook_id, title) => ({ id: `n${++n}`, notebook_id, title })),
    createBlock: rec('createBlock', () => ({ id: `blk${++n}` })),
    updateNoteDoc: rec('updateNoteDoc', () => {}),
    saveChallenge: rec('saveChallenge', (r) => r),
  };
}
const names = (api) => api.calls.map((c) => c[0]);

describe('ensureNotebook', () => {
  test('reuses subject and notebook, case-insensitively', async () => {
    const api = fakeApi();
    const r = await ensureNotebook(api, { subjects: [{ id: 's', title: 'daily CHALLENGES' }], notebooks: [{ id: 'nb', subject_id: 's', title: 'two pointers' }] }, 'Two Pointers');
    assert.deepEqual(r, { subjectId: 's', notebookId: 'nb', created: false });
    assert.equal(api.calls.length, 0);
  });
  test('creates what is missing', async () => {
    const api = fakeApi();
    const r = await ensureNotebook(api, { subjects: [], notebooks: [{ id: 'x', subject_id: 'other', title: 'Two Pointers' }] }, 'Two Pointers');
    assert.deepEqual(names(api), ['createSubject', 'createNotebook']);
    assert.equal(r.created, true);
    assert.equal(api.calls[1][2], r.subjectId);
  });
});

describe('startDsa / answerSys / markDone', () => {
  test('startDsa creates the note, code block, doc and row', async () => {
    const api = fakeApi();
    const note = await startDsa(api, { subjects: [], notebooks: [] }, item, '2026-01-01');
    assert.deepEqual(names(api), ['createSubject', 'createNotebook', 'createNote', 'createBlock', 'updateNoteDoc', 'saveChallenge']);
    const block = api.calls[3];
    assert.equal(block[2], 'code');
    assert.equal(block[3], 0);
    assert.equal(block[1], note.id);
    assert.equal(block[4].title, 'solution.py');
    assert.deepEqual(Object.keys(block[4].starters), ['python', 'javascript', 'cpp', 'java']);
    assert.equal(block[4].text, block[4].starters.python);
    assert.equal(block[4].starterVersion, STARTER_VERSION);
    assert.equal(STARTER_VERSION, 2);
    assert.deepEqual(block[4].harness, dsaHarnesses(item));
    assert.equal(block[4].testCases.length, 2);
    assert.equal(block[4].runtime, 'auto');
    assert.equal(block[5], 'python');
    const save = api.calls[5][1];
    assert.deepEqual(save, { day: '2026-01-01', kind: 'dsa', challenge_id: 'dsa-7', status: 'started', note_id: note.id });
    assert.ok(note.notebook_id);
  });
  test('startDsa reopens an existing note', async () => {
    const api = fakeApi();
    const note = await startDsa(api, { subjects: [], notebooks: [{ id: 'nb9', title: 'Arrays & Hashing' }], row: { note_id: 'n42' } }, item, '2026-01-01');
    assert.equal(note.id, 'n42');
    assert.equal(note.notebook_id, 'nb9');
    assert.equal(api.calls.length, 0);
  });
  test('reopening back-fills starters on a note from before they existed', async () => {
    const api = fakeApi();
    const old = { id: 'blk1', type: 'code', language: 'python', content: { text: legacyPythonStarter(typed), title: 'solution.py', testCases: dsaTestCases(typed) } };
    api.getBlocks = async (noteId) => { api.calls.push(['getBlocks', noteId]); return [{ id: 'x', type: 'dataset', content: {} }, old]; };
    api.updateBlock = async (id, updates) => { api.calls.push(['updateBlock', id, updates]); return { ...old, ...updates }; };
    const note = await startDsa(api, { subjects: [], notebooks: [], row: { note_id: 'n42' } }, typed, '2026-01-01');
    assert.equal(note.reopened, true);
    assert.deepEqual(names(api), ['getBlocks', 'updateBlock']);
    const [, id, { content }] = api.calls[1];
    assert.equal(id, 'blk1');
    assert.deepEqual(content.starters, dsaStarters(typed));
    assert.equal(content.text, content.starters.python, 'an untouched old starter moves to the new one');
    assert.equal(content.testCases.length, 2);
  });
  test('ensureStarters keeps what the user wrote, and is a no-op once current', async () => {
    const calls = [];
    const api = { updateBlock: async (id, updates) => { calls.push([id, updates]); return null; } };
    const mine = { id: 'b', type: 'code', language: 'python', content: { text: 'def solve(nums, target):\n    return 1\n', title: 'solution.py' } };
    const out = await ensureStarters(api, mine, typed);
    assert.equal(out.content.text, mine.content.text);
    assert.equal(out.content.starters.cpp, dsaStarter(typed, 'cpp'));
    assert.equal(calls.length, 1);
    await ensureStarters(api, out, typed);
    assert.equal(calls.length, 1);
    // an older version is replaced, and untouched code follows it
    const stale = { id: 'c', language: 'cpp', content: { text: 'old cpp', starters: { cpp: 'old cpp' }, starterVersion: 0 } };
    assert.equal((await ensureStarters(api, stale, typed)).content.text, dsaStarter(typed, 'cpp'));
  });
  test('a failing back-fill never blocks reopening', async () => {
    const api = fakeApi();
    api.getBlocks = async () => { throw new Error('offline'); };
    const note = await startDsa(api, { subjects: [], notebooks: [], row: { note_id: 'n42' } }, typed, '2026-01-01');
    assert.equal(note.id, 'n42');
  });
  test('answerSys records the answer', async () => {
    const api = fakeApi();
    const sys = { id: 'sys-3', question: 'Q'.repeat(200), category: 'Caching', difficulty: 'Easy', options: ['a', 'b', 'c', 'd'], answer: 2, explanation: 'Because `x`.' };
    const { correct, note } = await answerSys(api, { subjects: [], notebooks: [] }, sys, 1, '2026-01-01');
    assert.equal(correct, false);
    const create = api.calls.find((c) => c[0] === 'createNote');
    assert.equal(create[2].length, 120);
    assert.equal(api.calls.find((c) => c[0] === 'createNotebook')[1], 'System Design');
    assert.deepEqual(api.calls.at(-1)[1], { day: '2026-01-01', kind: 'sys', challenge_id: 'sys-3', status: 'done', answer: 1, correct: false, note_id: note.id });
    const flat = JSON.stringify(sysDoc(sys, 1));
    assert.ok(flat.includes('c ✓') && flat.includes('b (your answer)') && flat.includes('Explanation'));
  });
  test('markDone sets status', async () => {
    const api = fakeApi();
    await markDone(api, { day: 'd', kind: 'dsa', status: 'started' });
    assert.equal(api.calls[0][1].status, 'done');
  });
});

describe('healChallengeContent (blocks made before per-language starters)', async () => {
  const { healChallengeContent, needsHeal } = await import('../../src/lib/challenges.js');
  const { legacyPythonStarter: legacy, dsaStarters: all } = await import('../../src/lib/challengeStarters.js');
  const item = { id: 'dsa-1', title: 'Recursive Sum', params: ['nums'], tests: [{ in: { nums: [1, 2] }, out: 3 }, { in: { nums: [] }, out: 0 }] };
  const items = [{ ...item, id: 'dsa-0', title: 'Other' }, item];
  test('an untouched legacy starter, switched to C++, becomes the C++ starter and gains all starters', async () => {
    const old = legacy(item);
    const content = { text: old, title: 'solution.cpp', drafts: { python: old }, testCases: [] };
    assert.equal(needsHeal(content), true);
    const next = await healChallengeContent(content, 'cpp', items);
    assert.equal(next.text, all(item).cpp);
    assert.deepEqual(Object.keys(next.starters).sort(), ['cpp', 'java', 'javascript', 'python']);
    assert.equal(next.drafts, undefined, 'the untouched legacy draft is dropped');
    assert.equal(needsHeal(next), false);
  });
  test('code the user wrote is kept; only starters are added', async () => {
    const mine = legacy(item).replace('    pass', '    return sum(nums)');
    const next = await healChallengeContent({ text: mine }, 'python', items);
    assert.equal(next.text, mine);
    assert.ok(next.harness.java.before.includes('public class Main'));
  });
  test('ordinary blocks and already-healed blocks are left alone', async () => {
    assert.equal(await healChallengeContent({ text: 'print(1)' }, 'python', items), null);
    const healed = await healChallengeContent({ text: legacy(item) }, 'python', items);
    assert.equal(await healChallengeContent(healed, 'python', items), null);
  });
});

describe('healing a block that already has starters but still shows the legacy Python', async () => {
  const { healChallengeContent } = await import('../../src/lib/challenges.js');
  const { legacyPythonStarter: legacy, dsaStarters: all } = await import('../../src/lib/challengeStarters.js');
  const { resetCode } = await import('../../src/lib/codeLanguage.js');
  const item = { id: 'dsa-1', title: 'Recursive Sum', params: ['nums'], tests: [{ in: { nums: [1, 2] }, out: 3 }] };
  test('the screenshot case: C++ block, starters present, legacy text carried over -> C++ starter', async () => {
    const old = legacy(item);
    const content = { text: old, title: 'solution.cpp', drafts: { python: old }, starters: all(item), starterVersion: 1 };
    const next = await healChallengeContent(content, 'cpp', [item]);
    assert.equal(next.text, all(item).cpp);
    assert.equal(next.drafts, undefined);
  });
  test('edited Python left in a Java block moves to the Python draft', async () => {
    const mine = legacy(item).replace('    pass', '    return sum(nums)');
    const next = await healChallengeContent({ text: mine }, 'java', [item]);
    assert.equal(next.text, all(item).java);
    assert.equal(next.drafts.python, mine);
  });
  test('resetCode: one language drops only its draft; all drops every draft', () => {
    const content = { text: 'mine', starters: { python: 'P', cpp: 'C' }, drafts: { python: 'py mine', cpp: 'cpp mine' }, testCases: [1] };
    const one = resetCode(content, 'cpp');
    assert.equal(one.text, 'C');
    assert.deepEqual(one.drafts, { python: 'py mine' });
    assert.deepEqual(one.testCases, [1]);
    const every = resetCode(content, 'python', { all: true });
    assert.equal(every.text, 'P');
    assert.equal(every.drafts, undefined);
  });
});

describe('v1 blocks (long starters with the runner in view) move to the short ones', async () => {
  const { healChallengeContent, needsHeal, upgradeChallengeContent } = await import('../../src/lib/challenges.js');
  const { runnableCode, resetCode, needsHarness } = await import('../../src/lib/codeLanguage.js');
  const item = { id: 'dsa-1', title: 'Recursive Sum', params: ['nums'], tests: [{ in: { nums: [1, 2] }, out: 3 }] };
  // What v1 stored: the whole program per language, runner included.
  const v1 = {
    python: '# Recursive Sum: write solve(), then press Run tests to check it.\nfrom typing import List\n\ndef solve(nums: List[int]) -> int:\n    pass\n\n\n# ---- runner: do not edit ----\nimport json, sys\n',
    javascript: '// Recursive Sum: write solve(), then press Run tests to check it.\n\nfunction solve(nums) {\n}\n\n// ---- runner: do not edit ----\n(function () {})();\n',
    cpp: '// Recursive Sum: write solve(), then press Run tests to check it.\n#include <vector>\nint solve(vector<int>& nums) {\n    return 0;\n}\n\n// ---- runner: do not edit ----\nint main() {}\n',
    java: 'import java.util.*;\n\n// Recursive Sum: write solve(), then press Run tests to check it.\npublic class Main {\n    static int solve(int[] nums) { return 0; }\n    // ---- runner: do not edit ----\n}\n',
  };
  const block = (over = {}) => ({ text: v1.cpp, title: 'solution.cpp', starters: v1, starterVersion: 1, testCases: [{ id: 't1', stdin: '{"nums":[1,2]}', expected: '3' }], ...over });

  test('an untouched v1 starter becomes the short one, and the block gains its harness', async () => {
    const content = block({ drafts: { python: v1.python, java: 'my java // ---- runner: do not edit ----' } });
    assert.equal(needsHeal(content), true);
    assert.equal(needsHarness(content), true);
    const next = await healChallengeContent(content, 'cpp', [item]);
    assert.equal(next.text, dsaStarter(item, 'cpp'));
    assert.deepEqual(next.starters, dsaStarters(item));
    assert.deepEqual(next.harness, dsaHarnesses(item));
    assert.equal(next.starterVersion, 2);
    assert.deepEqual(next.drafts, { java: 'my java // ---- runner: do not edit ----' }, 'untouched drafts go, written ones stay');
    assert.equal(next.testCases, content.testCases);
    assert.equal(needsHeal(next), false);
    assert.equal(needsHarness(next), false);
    assert.equal(await healChallengeContent(next, 'cpp', [item]), null);
  });
  test('v1 code the student edited stays, and runs without the harness (it has its own main)', async () => {
    const mine = v1.cpp.replace('return 0;', 'return 3;');
    const next = await healChallengeContent(block({ text: mine }), 'cpp', [item]);
    assert.equal(next.text, mine);
    assert.equal(runnableCode(next, 'cpp'), mine);
    // ...while its other languages now start from the short starter, inside the harness
    const java = runnableCode(next, 'java', next.starters.java);
    assert.ok(java.startsWith(next.harness.java.before + '// Recursive Sum') && java.endsWith(next.harness.java.after));
  });
  test('ensureStarters does the same when the note is reopened', async () => {
    const calls = [];
    const api = { updateBlock: async (id, updates) => { calls.push(updates); return null; } };
    const out = await ensureStarters(api, { id: 'b', language: 'java', content: block({ text: v1.java, title: 'Main.java' }) }, item);
    assert.equal(out.content.text, dsaStarter(item, 'java'));
    assert.deepEqual(out.content.harness, dsaHarnesses(item));
    await ensureStarters(api, out, item);
    assert.equal(calls.length, 1);
  });
  test('resetCode after the upgrade gives the short starters', () => {
    const mine = v1.cpp.replace('return 0;', 'return 3;');
    const next = upgradeChallengeContent(block({ text: mine, drafts: { python: 'py mine' } }), 'cpp', item);
    const one = resetCode(next, 'cpp');
    assert.equal(one.text, dsaStarter(item, 'cpp'));
    assert.deepEqual(one.drafts, { python: 'py mine' });
    assert.ok(one.harness && one.starters);
    const every = resetCode(next, 'python', { all: true });
    assert.equal(every.text, dsaStarter(item, 'python'));
    assert.equal(every.drafts, undefined);
  });
  test('the problem is found from the starter\'s title line in any language', async () => {
    const other = { ...item, id: 'dsa-0', title: 'Other' };
    const next = await healChallengeContent(block({ starters: { java: v1.java } }), 'java', [other, item]);
    assert.equal(next.starters.cpp, dsaStarter(item, 'cpp'));
    assert.equal(await healChallengeContent(block({ starters: { java: 'no title here' } }), 'java', [other, item]), null);
  });
});
