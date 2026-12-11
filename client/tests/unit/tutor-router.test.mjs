// Which skill a message is asking for (lib/tutor/router.js): commands, keywords,
// what the blocks last reported, then whatever engine is plugged in as `extra`.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildEngines, isConceptQuestion, modeFor, routeMessage, ROUTE_QUESTION, ROUTE_THRESHOLD, ROUTE_TIMEOUT_MS, SKILLS } from '../../src/lib/tutor/router.js';

const NO_SIGNALS = { hasError: false, hasFailing: false };
const BOTH = { hasError: true, hasFailing: true };

// an `extra` engine that records what it was asked
function extraEngine(name, answer) {
  const e = {
    name,
    calls: [],
    answer(state, question) { e.calls.push({ state, question }); return typeof answer === 'function' ? answer(state, question) : answer; },
  };
  return e;
}

// suggestions must always be real skills, each at most once
function assertSuggestions(suggestions, label) {
  assert.ok(Array.isArray(suggestions), `${label}: suggestions is an array`);
  for (const s of suggestions) assert.ok(SKILLS.includes(s), `${label}: "${s}" is a skill`);
  assert.equal(new Set(suggestions).size, suggestions.length, `${label}: no duplicates`);
  assert.ok(!suggestions.includes('none'), `${label}: never "none"`);
}

describe('the question and the engines', () => {
  test('the question is a choice between the skills and none', () => {
    assert.deepEqual(ROUTE_QUESTION, { id: 'route', type: 'choice', options: ['error', 'test', 'quiz', 'hint', 'debug', 'design', 'review', 'none'] });
    assert.deepEqual(SKILLS, ['error', 'test', 'quiz', 'hint', 'debug', 'design', 'review']);
    assert.equal(ROUTE_THRESHOLD, 0.6);
  });

  test('the local engines come in order: command, keywords, signals', () => {
    assert.deepEqual(buildEngines().map((e) => e.name), ['command', 'keywords', 'signals']);
    assert.deepEqual(buildEngines({}).map((e) => e.name), ['command', 'keywords', 'signals']);
    for (const e of buildEngines()) assert.equal(typeof e.answer, 'function');
  });

  test('extra engines go last, in the order given', () => {
    const groq = extraEngine('groq', null);
    const other = extraEngine('other', null);
    const engines = buildEngines({ extra: [groq, other] });
    assert.deepEqual(engines.map((e) => e.name), ['command', 'keywords', 'signals', 'groq', 'other']);
    assert.equal(engines.at(-2), groq);
    assert.equal(engines.at(-1), other);
  });

  test('anything in `extra` that is not an engine is left out', () => {
    const groq = extraEngine('groq', null);
    assert.deepEqual(buildEngines({ extra: [null, 'x', {}, { name: 'no answer', answer: 'nope' }, groq, undefined] }).map((e) => e.name), ['command', 'keywords', 'signals', 'groq']);
    for (const extra of [null, undefined, 'groq', groq, 7]) assert.equal(buildEngines({ extra }).length, 3, `extra ${String(extra)}`);
    assert.equal(buildEngines(null).length, 3);
  });

  test('each call builds its own list, and the local engines cannot be altered', () => {
    const first = buildEngines();
    first.length = 0;
    assert.equal(buildEngines().length, 3);
    for (const e of buildEngines()) assert.ok(Object.isFrozen(e), `${e.name} is frozen`);
    assert.ok(Object.isFrozen(ROUTE_QUESTION) && Object.isFrozen(ROUTE_QUESTION.options) && Object.isFrozen(SKILLS));
  });
});

describe('commands', () => {
  for (const skill of ['error', 'test', 'quiz']) {
    test(`/${skill} asks for ${skill}, with full confidence`, async () => {
      assert.deepEqual(await routeMessage(`/${skill}`, NO_SIGNALS), { skill, confidence: 1, engine: 'command', confident: true, suggestions: [], mode: 'tutor' });
    });
  }

  test('case, leading space and what follows the command do not matter', async () => {
    for (const text of ['/QUIZ', '  /quiz', '/Quiz me on graphs', '/quiz\nplease', '\t/quiz   ']) {
      const r = await routeMessage(text, NO_SIGNALS);
      assert.deepEqual([r.skill, r.engine, r.confidence], ['quiz', 'command', 1], JSON.stringify(text));
    }
  });

  test('a command beats the keywords and the signals', async () => {
    const r = await routeMessage('/quiz why is my test failing with an error', BOTH);
    assert.deepEqual([r.skill, r.engine], ['quiz', 'command']);
    assert.equal((await routeMessage('/test quiz me', BOTH)).skill, 'test');
    assert.equal((await routeMessage('/error', { hasError: false, hasFailing: true })).skill, 'error');
  });

  test('the command engine answers only for its three commands', () => {
    const [command] = buildEngines();
    assert.deepEqual(command.answer({ text: '/quiz' }, ROUTE_QUESTION), { value: 'quiz', confidence: 1, why: 'the /quiz command' });
    for (const text of ['/constructor', '/toString', '/__proto__', '/hasOwnProperty', '/none', '/quizzes', 'quiz', '', null, undefined, 42]) {
      assert.equal(command.answer({ text }, ROUTE_QUESTION), null, `text ${String(text)}`);
    }
    assert.equal(command.answer(undefined, ROUTE_QUESTION), null);
    assert.equal(command.answer({ text: '/quiz' }, { id: 'something else', type: 'choice' }), null);
    assert.equal(command.answer({ text: '/quiz' }, undefined), null);
  });

  test('only a whole command at the start counts', async () => {
    for (const text of ['/quizzes', '/quiz!', 'please /quiz', 'a/test', '/ quiz', '/tests', '/errors', '/', '/unknown', '/none', '/constructor', '/toString']) {
      const r = await routeMessage(text, NO_SIGNALS);
      assert.notEqual(r.engine, 'command', JSON.stringify(text));
      assert.ok(r.skill === null || SKILLS.includes(r.skill), JSON.stringify(text));
    }
    assert.equal((await routeMessage('/unknown', NO_SIGNALS)).skill, null);
    assert.equal((await routeMessage('/none', BOTH)).skill, null);
  });
});

describe('keywords', () => {
  const cases = {
    error: [
      'I got an error',
      'there is a Traceback in my output',
      'NullPointerException when I run it',
      'uncaught exception',
      'my program crashes',
      'it crashed again',
      "it won't compile",
      'compilation stops halfway',
      "name 'x' is not defined",
      "x isn't defined",
      'undefined reference to main',
      'segfault on line 3',
      'Segmentation fault (core dumped)',
      'seg fault',
      'SyntaxError: invalid syntax',
      'unexpected token }',
      "error: expected ';' before '}' token",
      'IndentationError: expected an indented block',
      'TypeError: expected str, got int',
      'OSError: no such file',
      'build failed',
      'compilation failed',
      'it failed to compile',
      'the stack trace is huge',
      'it timed out',
      'stuck in an infinite loop',
    ],
    test: [
      'my test is failing',
      'tests fail',
      'the tests are failing',
      'one of them failed',
      'test case 2',
      'my testcases',
      'expected 5 but got 3',
      "expected '5' but got '3'",
      'wrong answer',
      'I get the wrong output',
      'the output is wrong',
      'my output differs from the sample',
      "it doesn't match",
      'the result does not match',
      'my test does not pass',
      "it doesn't pass",
      'why is the output wrong',
      'it prints 3 instead of 5',
    ],
    quiz: [
      'quiz',
      'quiz me',
      'Quiz me on this note',
      'can I have some quizzes',
      'test me',
      'Test me on recursion',
      'test my knowledge',
      'test my understanding of graphs',
      'make flashcards',
      'flash cards please',
      'I want to revise',
      'revision time',
      'practice questions please',
      'give me some practise problems',
      'let me practice',
      'ask me something',
      'help me memorize this',
    ],
  };

  for (const [skill, texts] of Object.entries(cases)) {
    for (const text of texts) {
      test(`${skill}: ${text}`, async () => {
        const r = await routeMessage(text, NO_SIGNALS);
        assert.deepEqual([r.skill, r.engine, r.confident], [skill, 'keywords', true]);
        assert.ok(r.confidence >= ROUTE_THRESHOLD && r.confidence <= 0.95, `confidence ${r.confidence}`);
        assert.deepEqual(r.suggestions, []);
      });
    }
  }

  test('keywords decide without looking at the signals', async () => {
    assert.equal((await routeMessage('quiz me', BOTH)).skill, 'quiz');
    assert.equal((await routeMessage('why is my test failing', { hasError: true, hasFailing: false })).skill, 'test');
    assert.equal((await routeMessage('help, I got an error', { hasError: false, hasFailing: true })).skill, 'error');
  });

  describe('the word "test"', () => {
    test('"test me" is a quiz', async () => {
      assert.equal((await routeMessage('test me', NO_SIGNALS)).skill, 'quiz');
      assert.equal((await routeMessage('can you test me on exceptions', NO_SIGNALS)).skill, 'quiz');
      assert.equal((await routeMessage('quiz me on error handling', NO_SIGNALS)).skill, 'quiz');
    });

    test('"test case" and "tests fail" are about failing tests', async () => {
      assert.equal((await routeMessage('test case 3', NO_SIGNALS)).skill, 'test');
      assert.equal((await routeMessage('my tests fail', NO_SIGNALS)).skill, 'test');
      assert.equal((await routeMessage('the test fails with an error', NO_SIGNALS)).skill, 'test');
    });

    test('the bare word only leans towards tests', async () => {
      for (const text of ['test', 'my tests', 'testing']) {
        const r = await routeMessage(text, NO_SIGNALS);
        assert.deepEqual([r.skill, r.engine, r.confident], [null, 'keywords', false], text);
        assert.ok(r.confidence > 0 && r.confidence < ROUTE_THRESHOLD, text);
        assert.deepEqual(r.suggestions, ['test', 'quiz'], text);
      }
    });
  });

  test('"unexpected token" is an error, not an "expected" output', async () => {
    assert.equal((await routeMessage('unexpected token', NO_SIGNALS)).skill, 'error');
    assert.equal((await routeMessage('I expected 12', NO_SIGNALS)).skill, 'test');
  });

  test('words that only look like keywords are left alone', async () => {
    for (const text of ['terror', 'I was unexpectedly late', 'the latest version', 'a quick question', 'use while instead of for']) {
      assert.deepEqual(await routeMessage(text, NO_SIGNALS), { skill: null, confidence: 0, engine: null, confident: false, suggestions: ['quiz'], mode: 'tutor' }, text);
    }
  });

  test('a weak hit is not acted on', async () => {
    const practice = await routeMessage('what is best practice here', NO_SIGNALS);
    assert.deepEqual([practice.skill, practice.confident], [null, false]);
    assert.deepEqual(practice.suggestions, ['quiz']);

    const syntax = await routeMessage('what is the syntax of a for loop', NO_SIGNALS);
    assert.deepEqual([syntax.skill, syntax.confident], [null, false]);
    assert.deepEqual(syntax.suggestions, ['error', 'quiz']);
  });

  test('a tie between two skills is not acted on; both are offered', async () => {
    const r = await routeMessage('exception expected', NO_SIGNALS);
    assert.deepEqual([r.skill, r.engine, r.confident], [null, 'keywords', false]);
    assert.ok(r.confidence < ROUTE_THRESHOLD);
    assert.deepEqual(r.suggestions, ['error', 'test', 'quiz']);
  });

  test('routing the same message again gives the same answer', async () => {
    const first = await routeMessage('expected 5 but got 3', NO_SIGNALS);
    for (let i = 0; i < 3; i += 1) assert.deepEqual(await routeMessage('expected 5 but got 3', NO_SIGNALS), first);
  });
});

describe('signals', () => {
  const vague = ['help', 'Help!!', 'I am stuck', "I'm stuck here", 'why?', 'why', "what's wrong", 'whats wrong', 'what’s wrong with it', 'what is wrong', "it's not working", 'not working', "it doesn't work", 'it doesnt work', "it won't run", 'can you fix it', 'give me a hint', "I don't understand"];

  for (const text of vague) {
    test(`vague: ${text}`, async () => {
      assert.deepEqual(await routeMessage(text, { hasError: true, hasFailing: false }), { skill: 'error', confidence: 0.65, engine: 'signals', confident: true, suggestions: [], mode: 'tutor' });
      assert.deepEqual(await routeMessage(text, { hasError: false, hasFailing: true }), { skill: 'test', confidence: 0.65, engine: 'signals', confident: true, suggestions: [], mode: 'tutor' });
    });
  }

  test('an error is preferred over failing tests', async () => {
    assert.equal((await routeMessage('help', BOTH)).skill, 'error');
    assert.equal((await routeMessage('why is it not working', BOTH)).skill, 'error');
  });

  test('vague with nothing reported: an answer below the threshold, so no skill', async () => {
    const r = await routeMessage('help', NO_SIGNALS);
    assert.deepEqual([r.skill, r.engine, r.confident], [null, 'signals', false]);
    assert.ok(r.confidence > 0 && r.confidence < ROUTE_THRESHOLD, `confidence ${r.confidence}`);
    assert.deepEqual(r.suggestions, ['quiz']);
  });

  test('the signals do not answer for text that is not vague', async () => {
    for (const text of ['asdf', 'hello there', 'tell me about recursion', '', '   ']) {
      assert.deepEqual(await routeMessage(text, BOTH), { skill: null, confidence: 0, engine: null, confident: false, suggestions: ['error', 'test', 'quiz'], mode: 'tutor' }, JSON.stringify(text));
    }
  });

  test('truthy and falsy signal flags are read as booleans', async () => {
    assert.equal((await routeMessage('help', { hasError: 1 })).skill, 'error');
    assert.equal((await routeMessage('help', { hasError: 0, hasFailing: 'yes' })).skill, 'test');
    assert.equal((await routeMessage('help', { hasError: null, hasFailing: undefined })).skill, null);
  });
});

describe('fallback suggestions', () => {
  test('with nothing to go on, a quiz is offered', async () => {
    assert.deepEqual((await routeMessage('hello', NO_SIGNALS)).suggestions, ['quiz']);
  });

  test('skills with a live signal come before the quiz, error first', async () => {
    assert.deepEqual((await routeMessage('hello', { hasError: true })).suggestions, ['error', 'quiz']);
    assert.deepEqual((await routeMessage('hello', { hasFailing: true })).suggestions, ['test', 'quiz']);
    assert.deepEqual((await routeMessage('hello', BOTH)).suggestions, ['error', 'test', 'quiz']);
  });

  test('what the wording leans towards comes first', async () => {
    assert.deepEqual((await routeMessage('my tests', { hasError: true })).suggestions, ['test', 'error', 'quiz']);
    assert.deepEqual((await routeMessage('best practice', BOTH)).suggestions, ['quiz', 'error', 'test']);
    assert.deepEqual((await routeMessage('syntax', { hasFailing: true })).suggestions, ['error', 'test', 'quiz']);
  });

  test('always skills, never "none", never twice, and empty once a skill is chosen', async () => {
    const texts = ['', 'hello', 'help', 'test', 'best practice', 'exception expected', 'syntax', '/none', 'none', 'none of the tests', '/unknown'];
    const signalSets = [NO_SIGNALS, { hasError: true }, { hasFailing: true }, BOTH];
    for (const text of texts) {
      for (const signals of signalSets) {
        const r = await routeMessage(text, signals);
        const label = `${JSON.stringify(text)} ${JSON.stringify(signals)}`;
        assertSuggestions(r.suggestions, label);
        if (r.skill) {
          assert.deepEqual(r.suggestions, [], label);
          assert.equal(r.confident, true, label);
        } else {
          assert.equal(r.confident, false, label);
          assert.equal(r.suggestions.at(-1) === 'quiz' || r.suggestions.includes('quiz'), true, label);
        }
      }
    }
  });
});

describe('the extra engine', () => {
  test('is not asked when a local engine is sure', async () => {
    const groq = extraEngine('groq', { value: 'quiz', confidence: 1 });
    assert.equal((await routeMessage('/error', NO_SIGNALS, { extra: [groq] })).engine, 'command');
    assert.equal((await routeMessage('I got an error', NO_SIGNALS, { extra: [groq] })).engine, 'keywords');
    assert.equal((await routeMessage('help', { hasError: true }, { extra: [groq] })).engine, 'signals');
    assert.equal(groq.calls.length, 0);
  });

  test('is asked last, once, with the state and the question, when the local engines are unsure', async () => {
    const groq = extraEngine('groq', null);
    await routeMessage('Tell me a joke', { hasError: 1, hasFailing: 0 }, { extra: [groq] });
    assert.equal(groq.calls.length, 1);
    assert.deepEqual(groq.calls[0].state, { text: 'Tell me a joke', hasError: true, hasFailing: false });
    assert.equal(groq.calls[0].question, ROUTE_QUESTION);
  });

  test('always gets the text as a string and the signals as booleans', async () => {
    const seen = [];
    const groq = extraEngine('groq', (state) => { seen.push(state); return null; });
    await routeMessage(null, null, { extra: [groq] });
    await routeMessage(undefined, undefined, { extra: [groq] });
    await routeMessage(42, { hasError: 'yes', hasFailing: 0 }, { extra: [groq] });
    assert.deepEqual(seen, [
      { text: '', hasError: false, hasFailing: false },
      { text: '', hasError: false, hasFailing: false },
      { text: '42', hasError: true, hasFailing: false },
    ]);
  });

  test('is asked after a local engine that answered below the threshold', async () => {
    const groq = extraEngine('groq', { value: 'quiz', confidence: 0.9 });
    // "test" only leans (keywords), "help" with no signals is unsure (signals)
    for (const text of ['test', 'help']) {
      const r = await routeMessage(text, NO_SIGNALS, { extra: [groq] });
      assert.deepEqual(r, { skill: 'quiz', confidence: 0.9, engine: 'groq', confident: true, suggestions: [], mode: 'tutor' }, text);
    }
    assert.equal(groq.calls.length, 2);
  });

  test('several extras are asked in order until one is sure', async () => {
    const order = [];
    const a = extraEngine('a', () => { order.push('a'); return { value: 'test', confidence: 0.2 }; });
    const b = extraEngine('b', async () => { order.push('b'); return { value: 'error', confidence: 0.8 }; });
    const c = extraEngine('c', () => { order.push('c'); return { value: 'quiz', confidence: 1 }; });
    const r = await routeMessage('hmm', NO_SIGNALS, { extra: [a, b, c] });
    assert.deepEqual([r.skill, r.engine, r.confidence], ['error', 'b', 0.8]);
    assert.deepEqual(order, ['a', 'b']);
  });

  test('"none" from an engine means no skill, however sure it is', async () => {
    const groq = extraEngine('groq', { value: 'none', confidence: 0.95 });
    assert.deepEqual(await routeMessage('hello', { hasError: true }, { extra: [groq] }), { skill: null, confidence: 0.95, engine: 'groq', confident: false, suggestions: ['error', 'quiz'], mode: 'tutor' });
  });

  test('an answer below the threshold is reported but not acted on', async () => {
    const groq = extraEngine('groq', { value: 'test', confidence: 0.4 });
    assert.deepEqual(await routeMessage('hello', NO_SIGNALS, { extra: [groq] }), { skill: null, confidence: 0.4, engine: 'groq', confident: false, suggestions: ['quiz'], mode: 'tutor' });
  });

  test('a value that is not one of the options is ignored', async () => {
    for (const value of ['summarise', 'Error', 'QUIZ', '', 42, null, ['quiz']]) {
      const groq = extraEngine('groq', { value, confidence: 1 });
      assert.deepEqual(await routeMessage('hello', NO_SIGNALS, { extra: [groq] }), { skill: null, confidence: 0, engine: null, confident: false, suggestions: ['quiz'], mode: 'tutor' }, `value ${JSON.stringify(value)}`);
    }
  });

  test('an engine that throws or rejects is ignored', async () => {
    const throws = extraEngine('throws', () => { throw new Error('boom'); });
    const rejects = extraEngine('rejects', () => Promise.reject(new Error('offline')));
    const fine = extraEngine('fine', { value: 'quiz', confidence: 0.9 });
    assert.deepEqual(await routeMessage('hello', NO_SIGNALS, { extra: [throws, rejects] }), { skill: null, confidence: 0, engine: null, confident: false, suggestions: ['quiz'], mode: 'tutor' });
    assert.equal((await routeMessage('hello', NO_SIGNALS, { extra: [throws, rejects, fine] })).engine, 'fine');
  });

  test('an engine cannot change the state it is given', async () => {
    let frozen = null;
    const meddler = extraEngine('meddler', (state) => { frozen = Object.isFrozen(state); state.text = 'quiz me'; return { value: 'quiz', confidence: 1 }; });
    const r = await routeMessage('hello', NO_SIGNALS, { extra: [meddler] });
    assert.equal(frozen, true);
    assert.deepEqual(r, { skill: null, confidence: 0, engine: null, confident: false, suggestions: ['quiz'], mode: 'tutor' });
  });

  test('timeoutMs: an engine that takes too long is given up on', async () => {
    const slow = extraEngine('slow', () => new Promise(() => {}));
    const r = await routeMessage('hello', { hasFailing: true }, { extra: [slow], timeoutMs: 20 });
    assert.equal(slow.calls.length, 1);
    assert.deepEqual(r, { skill: null, confidence: 0, engine: null, confident: false, suggestions: ['test', 'quiz'], mode: 'tutor' });
  });

  const soon = (answer) => () => new Promise((resolve) => { setImmediate(resolve, answer); });

  test('timeoutMs: an engine that answers in time is used', async () => {
    const quick = extraEngine('quick', soon({ value: 'quiz', confidence: 0.9 }));
    assert.equal((await routeMessage('hello', NO_SIGNALS, { extra: [quick], timeoutMs: 5000 })).skill, 'quiz');
  });

  test('timeoutMs: left out, an async engine still gets a time limit', async (t) => {
    assert.ok(Number.isFinite(ROUTE_TIMEOUT_MS) && ROUTE_TIMEOUT_MS > 0);
    const set = t.mock.method(globalThis, 'setTimeout');
    const clear = t.mock.method(globalThis, 'clearTimeout');
    const quick = extraEngine('quick', soon({ value: 'quiz', confidence: 0.9 }));
    for (const options of [{ extra: [quick] }, { extra: [quick], timeoutMs: undefined }, { extra: [quick], timeoutMs: null }]) {
      assert.equal((await routeMessage('hello', NO_SIGNALS, options)).skill, 'quiz');
    }
    assert.deepEqual(set.mock.calls.map((c) => c.arguments[1]), [ROUTE_TIMEOUT_MS, ROUTE_TIMEOUT_MS, ROUTE_TIMEOUT_MS]);
    for (const call of set.mock.calls) assert.ok(clear.mock.calls.some((c) => c.arguments[0] === call.result), 'no timer is left running');
  });

  test('timeoutMs: the limit given is the one used, and 0 means no limit', async (t) => {
    const set = t.mock.method(globalThis, 'setTimeout');
    const quick = extraEngine('quick', soon({ value: 'quiz', confidence: 0.9 }));
    assert.equal((await routeMessage('hello', NO_SIGNALS, { extra: [quick], timeoutMs: 1234 })).skill, 'quiz');
    assert.deepEqual(set.mock.calls.map((c) => c.arguments[1]), [1234]);
    assert.equal((await routeMessage('hello', NO_SIGNALS, { extra: [quick], timeoutMs: 0 })).skill, 'quiz');
    assert.equal(set.mock.calls.length, 1, 'no timer for timeoutMs 0');
  });

  test('the local engines, and extras that answer at once, are never timed', async (t) => {
    const set = t.mock.method(globalThis, 'setTimeout');
    const instant = extraEngine('instant', { value: 'quiz', confidence: 0.9 });
    await routeMessage('/quiz', BOTH);
    await routeMessage('I got an error', BOTH);
    await routeMessage('help', BOTH);
    await routeMessage('hello', NO_SIGNALS);
    assert.equal((await routeMessage('hello', NO_SIGNALS, { extra: [instant], timeoutMs: 1 })).skill, 'quiz');
    assert.equal(set.mock.calls.length, 0);
  });
});

describe('odd input', () => {
  test('text that is missing or not a string', async () => {
    for (const text of [undefined, null, '', 42, {}, []]) {
      const r = await routeMessage(text, { hasError: true });
      assert.deepEqual([r.skill, r.confident], [null, false], `text ${String(text)}`);
      assertSuggestions(r.suggestions, `text ${String(text)}`);
    }
  });

  test('signals and options can be left out or null', async () => {
    assert.equal((await routeMessage('/quiz')).skill, 'quiz');
    assert.deepEqual((await routeMessage('help')).suggestions, ['quiz']);
    assert.equal((await routeMessage('help', null, null)).skill, null);
    assert.equal((await routeMessage('I got an error', undefined, { extra: null })).skill, 'error');
  });

  test('a long pasted traceback is routed without trouble', async () => {
    const paste = `why?\n${'  File "main.py", line 3, in <module>\n'.repeat(5000)}NameError: name 'x' is not defined`;
    const started = Date.now();
    assert.equal((await routeMessage(paste, NO_SIGNALS)).skill, 'error');
    assert.ok(Date.now() - started < 2000);
  });
});

describe('phase 2: hint, debug, design, review and the mode', () => {
  const MODES = { hint: 'tutor', debug: 'tutor', design: 'examiner', review: 'reviewer' };
  for (const [skill, mode] of Object.entries(MODES)) {
    test(`/${skill} asks for ${skill}, in ${mode} mode`, async () => {
      assert.deepEqual(await routeMessage(`/${skill}`, NO_SIGNALS), { skill, confidence: 1, engine: 'command', confident: true, suggestions: [], mode });
      const r = await routeMessage(`  /${skill.toUpperCase()} my graph code`, BOTH);
      assert.deepEqual([r.skill, r.engine, r.mode], [skill, 'command', mode]);
    });
  }

  test('the command engine names the new commands, and only whole ones', async () => {
    const [command] = buildEngines();
    assert.deepEqual(command.answer({ text: '/review' }, ROUTE_QUESTION), { value: 'review', confidence: 1, why: 'the /review command' });
    for (const text of ['/hints', '/design!', 'please /review', '/debugging', '/examiner', '/tutor', '/reviewer']) {
      assert.equal(command.answer({ text }, ROUTE_QUESTION), null, text);
      assert.notEqual((await routeMessage(text, NO_SIGNALS)).engine, 'command', text);
    }
  });

  test('design words ask for design, in examiner mode', async () => {
    for (const text of ['how should I structure this app', 'what database schema should I use', 'help me plan my project', 'what are the requirements here', 'is this a good architecture', 'I am designing a URL shortener']) {
      const r = await routeMessage(text, NO_SIGNALS);
      assert.deepEqual([r.skill, r.engine, r.confident, r.mode], ['design', 'keywords', true, 'examiner'], text);
    }
  });

  test('review words ask for review, in reviewer mode', async () => {
    for (const text of ['can you review my function', 'what about code quality', 'is this good?', 'how can I improve my code', 'critique this please']) {
      const r = await routeMessage(text, NO_SIGNALS);
      assert.deepEqual([r.skill, r.engine, r.confident, r.mode], ['review', 'keywords', true, 'reviewer'], text);
    }
  });

  test('design and review words win over the signals', async () => {
    assert.equal((await routeMessage('review my code', BOTH)).skill, 'review');
    assert.equal((await routeMessage('how should I structure the schema', BOTH)).skill, 'design');
  });

  test('debug words only lean: the signals still decide when a block has something to show', async () => {
    for (const text of ['help me debug this', 'there is a bug', "it's not working"]) {
      assert.equal((await routeMessage(text, { hasError: true, hasFailing: false })).skill, 'error', text);
      assert.equal((await routeMessage(text, { hasError: false, hasFailing: true })).skill, 'test', text);
      const r = await routeMessage(text, NO_SIGNALS);
      assert.deepEqual([r.skill, r.confident, r.mode], [null, false, 'tutor'], text);
      assert.ok(r.suggestions.includes('debug'), `${text}: debug is suggested`);
      assertSuggestions(r.suggestions, text);
    }
    assert.deepEqual((await routeMessage('not working', NO_SIGNALS)).suggestions, ['debug', 'quiz']);
  });

  test('a message with both design and review words is not acted on, and offers both', async () => {
    const r = await routeMessage('review the architecture', NO_SIGNALS);
    assert.deepEqual([r.skill, r.confident, r.mode], [null, false, 'tutor']);
    assert.deepEqual(r.suggestions.slice(0, 2).sort(), ['design', 'review']);
  });

  test('look-alike words do not start a design or a review', async () => {
    for (const text of ['revise my notes', 'quiz me on graphs']) assert.equal((await routeMessage(text, NO_SIGNALS)).skill, 'quiz', text);
    for (const text of ['a preview of the page', 'the designer said hi', 'a debugger tutorial']) {
      const r = await routeMessage(text, NO_SIGNALS);
      assert.ok(!['design', 'review', 'debug'].includes(r.skill), text);
    }
  });

  test('modeFor maps skills to modes and anything else to tutor', () => {
    assert.equal(modeFor('design'), 'examiner');
    assert.equal(modeFor('review'), 'reviewer');
    for (const s of ['error', 'test', 'quiz', 'hint', 'debug', null, undefined, 'constructor', '__proto__', 'toString']) assert.equal(modeFor(s), 'tutor', String(s));
  });

  test('an extra engine can name a new skill, and the mode follows it', async () => {
    const groq = extraEngine('groq', { value: 'design', confidence: 0.9 });
    const r = await routeMessage('hello', NO_SIGNALS, { extra: [groq] });
    assert.deepEqual([r.skill, r.engine, r.mode], ['design', 'groq', 'examiner']);
  });
});

describe('concept questions', () => {
  const concepts = ['what is a heap?', "what's a syntax error", 'What are exceptions', 'what does expected value mean', 'explain exception handling in java',
    'define recursion', 'how does quicksort work', 'how do I design a hash table', 'difference between bfs and dfs', 'what is unit testing', 'how do I pass an argument to a function'];
  test('a knowledge question is "none", unsure, whatever keywords it holds and whatever the blocks report', async () => {
    for (const text of concepts) {
      assert.equal(isConceptQuestion(text), true, text);
      for (const signals of [NO_SIGNALS, BOTH]) {
        const r = await routeMessage(text, signals);
        assert.deepEqual([r.skill, r.engine, r.confident, r.confidence, r.mode], [null, 'concept', false, 0.3, 'tutor'], text);
        assertSuggestions(r.suggestions, text);
      }
    }
  });

  test('the AI (an extra engine) is not asked about one either', async () => {
    const groq = extraEngine('groq', { value: 'design', confidence: 0.9 });
    assert.equal((await routeMessage('what is a database schema', NO_SIGNALS, { extra: [groq] })).skill, null);
    assert.equal(groq.calls.length, 0);
  });

  test('about the student\'s own work, or something wrong, it is not a concept question', async () => {
    for (const text of ['explain this', 'what does my code do', 'explain the error', 'what is wrong', "what's wrong with it", 'what are the requirements here', 'how do I fix the failing test', 'what is that output']) {
      assert.equal(isConceptQuestion(text), false, text);
    }
    assert.equal((await routeMessage('explain the error', BOTH)).skill, 'error');
    assert.equal((await routeMessage('what is wrong', { hasFailing: true })).skill, 'test');
    assert.equal((await routeMessage('/error what is a heap', NO_SIGNALS)).engine, 'command');
  });
});

describe('"why"', () => {
  test('a bare why about a topic is not vague; about the code, or alone, it is', async () => {
    assert.equal((await routeMessage('why does a heap have to be a complete tree', BOTH)).skill, null);
    for (const text of ['why?', 'why', 'why is my code slow', 'why does it print 3', 'why is the output empty']) {
      assert.equal((await routeMessage(text, { hasError: true })).skill, 'error', text);
    }
  });
});
