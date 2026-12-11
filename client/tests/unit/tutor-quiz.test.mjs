import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildQuiz, checkAnswer } from '../../src/lib/tutor/quiz.js';

const t = (text, bold) => ({ type: 'text', text, ...(bold ? { marks: [{ type: 'bold' }] } : {}) });
const p = (...c) => ({ type: 'paragraph', content: c });
const doc = (...c) => ({ type: 'doc', content: c });
const seeded = (seed = 1) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const plain = (blk) => (blk.content || []).map((n) => n.text || '').join('');
const byAnswer = (qs, a) => qs.find((q) => q.answer === a);

describe('cloze', () => {
  const d = doc(
    p(t('A '), t('stack', true), t(' is LIFO. Push adds an item. '), t('Queues', true), t(' are FIFO!')),
    { type: 'heading', attrs: { level: 2 }, content: [t('Big '), t('Heading', true), t(' here')] },
  );
  const qs = buildQuiz(d, { rng: seeded() });

  test('blanks the bold term in its sentence, exact quote', () => {
    const q = byAnswer(qs, 'stack');
    assert.equal(q.type, 'cloze');
    assert.equal(q.prompt, 'A _____ is LIFO.');
    assert.equal(q.source.quote, 'A stack is LIFO.');
    assert.ok(plain(d.content[0]).includes(q.source.quote));
    assert.equal(byAnswer(qs, 'Queues').source.quote, 'Queues are FIFO!');
  });
  test('headings excluded', () => assert.equal(byAnswer(qs, 'Heading'), undefined));
  test('skips too short, too long and whole-sentence bold', () => {
    const r = buildQuiz(doc(
      p(t('Use '), t('x', true), t(' here today.')),
      p(t('Use '), t('y'.repeat(61), true), t(' here today.')),
      p(t('Entire sentence only.', true)),
    ));
    assert.deepEqual(r, []);
  });
  test('bold length boundaries 2 and 60 accepted', () => {
    const r = buildQuiz(doc(p(t('See '), t('ab', true), t(' now.')), p(t('See '), t('z'.repeat(60), true), t(' now.'))));
    assert.equal(r.length, 2);
  });
  test('quote never spans an inline atom', () => {
    const r = buildQuiz(doc(p(t('Let '), { type: 'mathInline', attrs: { latex: 'x' } }, t(' be a '), t('set', true), t(' of items.'))));
    assert.equal(r[0].source.quote, ' be a set of items.'.trim());
  });
});

describe('term questions', () => {
  const forms = [
    ['Mutex: a lock that allows one thread at a time.', 'Mutex'],
    ['Heap — a tree-based structure with the heap property.', 'Heap'],
    ['Trie – a prefix tree used for string lookup.', 'Trie'],
    ['A semaphore is a counter used to control access.', 'A semaphore'],
  ];
  for (const [text, term] of forms) {
    test(`form: ${text.slice(0, 12)}`, () => {
      const q = buildQuiz(doc(p(t(text))))[0];
      assert.equal(q.type, 'term');
      assert.equal(q.answer, term);
      assert.match(q.prompt, /^Which term: .+\?$/);
      assert.equal(q.source.quote, text);
    });
  }
  test('truncates long definitions', () => {
    const q = buildQuiz(doc(p(t(`Foo: ${'word '.repeat(80)}end.`))))[0];
    assert.ok(q.prompt.length < 170);
    assert.ok(q.prompt.includes('…'));
  });
  test('rejects long terms, pronouns, trivial defs', () => {
    assert.deepEqual(buildQuiz(doc(p(t('One two three four five six: some long definition here.')))), []);
    assert.deepEqual(buildQuiz(doc(p(t('This is a thing that happens often.')))), []);
    assert.deepEqual(buildQuiz(doc(p(t('Foo: bar.')))), []);
  });
  test('only at start of textblock', () => {
    assert.deepEqual(buildQuiz(doc(p(t('Intro text. Mutex: a lock for one thread.')))), []);
  });
});

describe('skipping', () => {
  test('embeds, code blocks, nested lists', () => {
    const d = doc(
      { type: 'codeEmbed', attrs: { id: 'a' }, content: [p(t('Fake: a bold '), t('thing', true), t(' here.'))] },
      { type: 'diagramEmbed', attrs: {} },
      { type: 'codeBlock', content: [t('Mutex: a lock for threads.')] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('Real '), t('item', true), t(' text.'))] }] },
      { type: 'blockquote', content: [p(t('Quoted '), t('word', true), t(' here.'))] },
    );
    const qs = buildQuiz(d, { rng: seeded() });
    assert.deepEqual(qs.map((q) => q.answer).sort(), ['item', 'word']);
  });
  test('bad input', () => { assert.deepEqual(buildQuiz(null), []); assert.deepEqual(buildQuiz({}), []); });
});

describe('selection', () => {
  const many = doc(...Array.from({ length: 12 }, (_, i) => p(t('Note '), t(`term${i}x`, true), t(' ok.'))));
  test('max, dedupe, determinism', () => {
    const a = buildQuiz(many, { max: 5, rng: seeded(7) });
    const b = buildQuiz(many, { max: 5, rng: seeded(7) });
    assert.equal(a.length, 5);
    assert.deepEqual(a, b);
    assert.equal(buildQuiz(many).length, 8);
    const dup = doc(p(t('A '), t('Stack', true), t(' ok.')), p(t('The '), t('stack', true), t(' ok.')));
    assert.equal(buildQuiz(dup).length, 1);
  });
  test('different seed reorders; ids unique', () => {
    const a = buildQuiz(many, { max: 12, rng: seeded(1) }).map((q) => q.id);
    const b = buildQuiz(many, { max: 12, rng: seeded(2) }).map((q) => q.id);
    assert.notDeepEqual(a, b);
    assert.equal(new Set(a).size, 12);
  });
});

describe('checkAnswer', () => {
  const q = (answer, accept) => ({ answer, accept });
  test('exact after normalising', () => {
    assert.deepEqual(checkAnswer(q('The Stack'), '  stack! '), { correct: true, close: false, expected: 'The Stack' });
    assert.equal(checkAnswer(q('x', ['alias']), 'An Alias').correct, true);
  });
  test('empty', () => {
    assert.deepEqual(checkAnswer(q('stack'), '  '), { correct: false, close: false, expected: 'stack' });
  });
  test('tolerance 1 for <=5 chars', () => {
    assert.equal(checkAnswer(q('stack'), 'stak').close, true);
    assert.equal(checkAnswer(q('stack'), 'stok').close, false);
    assert.equal(checkAnswer(q('stack'), 'stack').close, false);
  });
  test('tolerance 2 for 6-12 chars', () => {
    assert.equal(checkAnswer(q('semaphore'), 'semafore').close, true);
    assert.equal(checkAnswer(q('semaphore'), 'semaphr').close, true);
    assert.equal(checkAnswer(q('semaphore'), 'smafore').close, false);
    assert.equal(checkAnswer(q('abcdef'), 'abcd').close, true);
  });
  test('tolerance 3 for >12 chars', () => {
    const a = 'polymorphisms and';
    assert.equal(checkAnswer(q(a), 'polymorphism and'.replace('and', 'xyz')).close, false);
    assert.equal(checkAnswer(q('encapsulation!!'), 'encapsulatxxx').close, true);
    assert.equal(checkAnswer(q('encapsulation'), 'encapsulxxxx').close, false);
  });
  test('correct stays false when close', () => {
    const r = checkAnswer(q('queue'), 'quue');
    assert.equal(r.correct, false);
    assert.equal(r.close, true);
  });
});

describe('more note styles', () => {
  const h = (text) => ({ type: 'heading', attrs: { level: 2 }, content: [t(text)] });
  test('spaced hyphen, arrow and equals separators', () => {
    for (const line of ['Stack - a last in, first out list', 'Stack → a last in, first out list', 'Stack = a last in, first out list']) {
      const [q] = buildQuiz(doc(p(t(line))));
      assert.equal(q?.answer, 'Stack', line);
      assert.equal(q.type, 'term');
    }
    assert.equal(buildQuiz(doc(p(t('Well-known results follow from this lemma easily.')))).length, 0);
  });
  test('lone bold term explained by the next line', () => {
    const d = doc(p(t('Queue:', true)), p(t('Items leave in the same order they arrived. More text.')));
    const [q] = buildQuiz(d);
    assert.equal(q.answer, 'Queue');
    assert.equal(q.prompt, 'Which term: Items leave in the same order they arrived?');
    assert.ok(plain(d.content[1]).includes(q.source.quote));
  });
  test('lone bold term named in the next line becomes a cloze', () => {
    const [q] = buildQuiz(doc(p(t('Binary search', true)), p(t('Binary search halves the range on every step.'))));
    assert.equal(q.type, 'cloze');
    assert.equal(q.prompt, '_____ halves the range on every step.');
  });
  test('headings fill in only when the note has few other questions', () => {
    const d = doc(h('Merge sort'), p(t('Split the list, sort each half, then merge them.')));
    const [q] = buildQuiz(d);
    assert.equal(q.prompt, 'Which topic: Split the list, sort each half, then merge them?');
    assert.equal(q.answer, 'Merge sort');
    const rich = doc(h('Merge sort'), p(t('Split the list, sort each half, then merge them.')),
      ...['Alpha', 'Bravo', 'Charlie', 'Delta'].map((w) => p(t(`${w}: a word used to spell the letter`))));
    assert.equal(buildQuiz(rich, { max: 20 }).some((x) => x.answer === 'Merge sort'), false);
  });
});
