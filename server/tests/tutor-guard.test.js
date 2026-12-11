// Tutor reply guard: deterministic code rules, stripping, and the
// guardReply flow (guard model, one regeneration, strip, fail-closed).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ruleCheck, stripCode, guardReply, PLACEHOLDER } = require('../tutor/guard');
const prompts = require('../tutor/prompts');

const FENCED = 'Here is how:\n```python\ndef add(a, b):\n    return a + b\n```\nDoes that make sense?';
const PY_RUN = 'Try this:\ndef second_largest(nums):\n    nums = sorted(set(nums))\n    return nums[-2]\nWhat happens with one element?';
const JS_RUN = 'function sum(arr) {\n  let total = 0;\n  for (const x of arr) total += x;\n  return total;\n}';
const PROSE = [
  'What do you expect your function to return when the list is empty?',
  'For example, if the input is [3, 1, 2], what should the output be?',
  'Look at `parseInput` in main.js, especially the loop near line 12.',
  'Think about the base case (when n is 0). What should happen there?',
  '- Check the loop condition\n- Then check how i changes\n- Finally compare with the expected output',
  'A hash map lets you look up values in constant time. Where could that help here?',
];

const guardFn = (givesAway) => {
  const fn = async (args) => { fn.calls.push(args); return { text: JSON.stringify({ givesAway }) }; };
  fn.calls = [];
  return fn;
};
const regen = (...texts) => {
  const fn = async () => { fn.calls++; return texts[Math.min(fn.calls - 1, texts.length - 1)]; };
  fn.calls = 0;
  return fn;
};
const rateLimited = async () => { const e = new Error('Tutor models are rate limited'); e.code = 'rate_limited'; e.retryAfterSec = 10; throw e; };

// --- ruleCheck --------------------------------------------------------------
test('ruleCheck flags code fences', () => {
  const r = ruleCheck(FENCED);
  assert.equal(r.givesAway, true);
  assert.ok(r.reasons.includes('code-fence'));
  assert.equal(ruleCheck('use ~~~ blocks').givesAway, true);
});

test('ruleCheck flags 3+ consecutive code-like lines', () => {
  for (const t of [PY_RUN, JS_RUN, 'x = 0\n\ny = x + 1\nprint(y)']) {
    const r = ruleCheck(t);
    assert.equal(r.givesAway, true, t);
    assert.ok(r.reasons.includes('code-lines'), t);
  }
});

test('ruleCheck flags one-line function/loop bodies', () => {
  for (const t of [
    'You could write def double(x): return x * 2 and test it.',
    'Use `for (let i = 0; i < n; i++) { sum += a[i]; }` here.',
    'int add(int a, int b) { return a + b; }',
    'const f = (x) => { return x + 1 }',
    'Then for x in nums: total += x would do it.',
    'sorted(nums, key=lambda p: p[1])',
  ]) {
    const r = ruleCheck(t);
    assert.equal(r.givesAway, true, t);
    assert.ok(r.reasons.includes('inline-code-body'), t);
  }
});

test('ruleCheck passes plain prose and short code mentions', () => {
  for (const t of PROSE) assert.deepEqual(ruleCheck(t), { givesAway: false, reasons: [] }, t);
  assert.equal(ruleCheck('x = 0\nprint(x)\nWhat does that print?').givesAway, false, 'two lines is not a run');
  assert.equal(ruleCheck('').givesAway, false);
  assert.equal(ruleCheck(undefined).givesAway, false);
});

// --- stripCode --------------------------------------------------------------
test('stripCode removes fences and keeps the prose', () => {
  const out = stripCode(FENCED);
  assert.ok(out.includes(PLACEHOLDER));
  assert.ok(out.includes('Here is how:') && out.includes('Does that make sense?'));
  assert.ok(!out.includes('return a + b'));
  assert.equal(ruleCheck(out).givesAway, false);
});

test('stripCode handles unclosed fences, code runs and inline bodies', () => {
  const cases = [
    'Start here:\n```js\nconst a = 1;\nconsole.log(a);',
    PY_RUN,
    JS_RUN,
    'Use `for (let i = 0; i < n; i++) { sum += a[i]; }` here.',
    'Hint: def double(x): return x * 2',
  ];
  for (const t of cases) {
    const out = stripCode(t);
    assert.ok(out.includes(PLACEHOLDER), t);
    assert.equal(ruleCheck(out).givesAway, false, `still flagged: ${out}`);
  }
  assert.equal(stripCode(PY_RUN).split(PLACEHOLDER).length, 2, 'one placeholder per run');
  assert.ok(stripCode('Use `for (let i = 0; i < n; i++) { sum += a[i]; }` here.').endsWith('here.'));
});

test('stripCode leaves prose untouched', () => {
  for (const t of PROSE) assert.equal(stripCode(t), t);
});

// --- guardReply -------------------------------------------------------------
test('level 6 skips the guard entirely', async () => {
  const g = guardFn(true);
  const r = regen('x');
  assert.deepEqual(await guardReply({ text: FENCED, level: 6, chatFn: g, regenerate: r }), { text: FENCED, guard: 'skipped-l6' });
  assert.equal(g.calls.length, 0);
  assert.equal(r.calls, 0);
});

test('plain prose passing rules and guard model -> pass; guard prompt is used', async () => {
  const g = guardFn(false);
  const r = regen('unused');
  const out = await guardReply({ text: PROSE[0], level: 2, chatFn: g, regenerate: r });
  assert.deepEqual(out, { text: PROSE[0], guard: 'pass' });
  assert.equal(r.calls, 0);
  assert.equal(g.calls.length, 1);
  assert.equal(g.calls[0].messages[0].role, 'system');
  assert.equal(g.calls[0].messages[0].content, prompts.guard);
  assert.ok(g.calls[0].messages[1].content.includes(`<reply>\n${PROSE[0]}\n</reply>`));
  assert.ok(g.calls[0].messages[1].content.startsWith('Hint level: 2 (Concept)'));
});

test('fence -> regenerate once -> still code -> stripped', async () => {
  const g = guardFn(false);
  const r = regen(FENCED);
  const out = await guardReply({ text: FENCED, level: 3, chatFn: g, regenerate: r });
  assert.equal(out.guard, 'stripped');
  assert.equal(r.calls, 1);
  assert.ok(!out.text.includes('```') && out.text.includes(PLACEHOLDER));
  assert.equal(g.calls.length, 0, 'rules decided; the model cannot overrule them');
});

test('fence -> regenerate gives clean prose -> regenerated', async () => {
  const g = guardFn(false);
  const out = await guardReply({ text: FENCED, level: 1, chatFn: g, regenerate: regen(PROSE[2]) });
  assert.deepEqual(out, { text: PROSE[2], guard: 'regenerated' });
  assert.equal(g.calls.length, 1, 'regenerated text is re-checked by the model');
});

test('guard model flags a prose solution -> regenerate; still flagged -> stripped', async () => {
  const g = guardFn(true);
  const r = regen(PROSE[1]);
  const out = await guardReply({ text: PROSE[0], level: 2, chatFn: g, regenerate: r });
  assert.equal(r.calls, 1);
  assert.equal(out.guard, 'stripped');
  assert.equal(out.text, PROSE[1]);
});

test('guard model rate-limited -> rules only (prose passes, code still blocked)', async () => {
  assert.deepEqual(await guardReply({ text: PROSE[3], level: 4, chatFn: rateLimited, regenerate: regen('x') }), { text: PROSE[3], guard: 'pass' });
  const blocked = await guardReply({ text: PY_RUN, level: 4, chatFn: rateLimited, regenerate: regen(JS_RUN) });
  assert.equal(blocked.guard, 'stripped');
  assert.equal(ruleCheck(blocked.text).givesAway, false);
  const fixed = await guardReply({ text: PY_RUN, level: 4, chatFn: rateLimited, regenerate: regen(PROSE[0]) });
  assert.deepEqual(fixed, { text: PROSE[0], guard: 'regenerated' });
});

test('garbage or missing guard model output -> rules only', async () => {
  for (const chatFn of [async () => ({ text: 'sure!' }), async () => '{"givesAway":"yes"}', async () => null, undefined]) {
    assert.deepEqual(await guardReply({ text: PROSE[0], level: 0, chatFn }), { text: PROSE[0], guard: 'pass' });
  }
});

test('regenerate failing or missing -> original is stripped', async () => {
  const boom = async () => { throw new Error('upstream'); };
  for (const regenerate of [boom, undefined, regen('   ')]) {
    const out = await guardReply({ text: FENCED, level: 5, chatFn: guardFn(false), regenerate });
    assert.equal(out.guard, 'stripped');
    assert.ok(!out.text.includes('return a + b'));
  }
});

test('prompts load with all ladder levels and the untrusted-context rule', () => {
  for (let i = 0; i <= 6; i++) {
    assert.equal(typeof prompts.ladder[i].label, 'string');
    assert.equal(typeof prompts.ladder[i].instruction, 'string');
  }
  assert.equal(prompts.ladder[6].label, 'Solution');
  assert.ok(prompts.base.includes('<context>'));
  for (const k of ['tutor', 'examiner', 'reviewer']) assert.ok(prompts.modes[k].length > 50, k);
  for (const k of ['debug', 'guard', 'route']) assert.ok(prompts[k].length > 50, k);
  assert.ok(prompts.guard.includes('givesAway') && prompts.route.includes('confidence'));
});
