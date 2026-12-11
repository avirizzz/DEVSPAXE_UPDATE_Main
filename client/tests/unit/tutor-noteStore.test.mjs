// The tutor's persisted note format (lib/tutor/noteStore.js + editor/TutorCallout.js):
// callout JSON, the doc-level ledger, the schema they must fit, and the exports.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { EditorState } from '@tiptap/pm/state';
import {
  buildCalloutJSON, readLedger, mergeLedger, normalizeLedger, calloutLabel, LEDGER_CAP,
} from '../../src/lib/tutor/noteStore.js';
import { TUTOR_EXTENSIONS, TutorCallout, restoreDocAttrsTr } from '../../src/components/editor/TutorCallout.js';
import { blockToMarkdown, blockToHtml } from '../../src/lib/exportNote.js';

const NOW = '2026-11-15T10:00:00.000Z';
const schema = getSchema([StarterKit, ...TUTOR_EXTENSIONS]);
const docWith = (...content) => ({ type: 'doc', content });
// Must be a valid node in the real schema, or the editor would reject it.
const valid = (json) => { const n = schema.nodeFromJSON(json); n.check(); return n; };

describe('buildCalloutJSON', () => {
  test('paragraphs on blank lines, hard breaks on single newlines, attrs filled', () => {
    const j = buildCalloutJSON({ text: 'one\ntwo\n\nthree', mode: 'examiner', level: 3, problemId: 'p1', source: 'ai', model: 'm', now: NOW });
    assert.deepEqual(j.attrs, { mode: 'examiner', level: 3, problemId: 'p1', source: 'ai', fullAnswer: false, model: 'm', createdAt: NOW });
    assert.deepEqual(j.content, [
      { type: 'paragraph', content: [{ type: 'text', text: 'one' }, { type: 'hardBreak' }, { type: 'text', text: 'two' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'three' }] },
    ]);
    valid(j);
  });

  test('code is kept as a codeBlock only at level 6', () => {
    const text = 'Try this:\n```js\nconst x = 1;\n```\nDone.';
    const six = buildCalloutJSON({ text, level: 6, fullAnswer: true, now: NOW });
    assert.deepEqual(six.content[1], { type: 'codeBlock', attrs: { language: 'js' }, content: [{ type: 'text', text: 'const x = 1;' }] });
    valid(six);
    for (const level of [0, 3, 5]) {
      const j = buildCalloutJSON({ text, level, now: NOW });
      assert.ok(!JSON.stringify(j).includes('const x'), `level ${level} leaked code`);
      assert.deepEqual(j.content.map((b) => b.content?.[0]?.text), ['Try this:', '[code removed]', 'Done.']);
      valid(j);
    }
  });

  test('an unclosed fence still never leaks below level 6', () => {
    const j = buildCalloutJSON({ text: 'hint\n```\nsecret()', level: 2, now: NOW });
    assert.ok(!JSON.stringify(j).includes('secret'));
    valid(j);
  });

  test('empty / missing / whitespace text gives one empty paragraph; garbage attrs are coerced', () => {
    for (const text of ['', null, undefined, '\n\n  \n']) {
      const j = buildCalloutJSON({ text, mode: 'boss', level: 99, source: 'x', problemId: 7, now: NOW });
      assert.deepEqual(j.content, [{ type: 'paragraph' }]);
      assert.equal(j.attrs.mode, 'tutor');
      assert.equal(j.attrs.level, 6);
      assert.equal(j.attrs.source, 'local');
      assert.equal(j.attrs.problemId, null);
      valid(j);
    }
    assert.equal(buildCalloutJSON({ level: -4 }).attrs.level, 0);
    assert.ok(!Number.isNaN(Date.parse(buildCalloutJSON({}).attrs.createdAt)));
  });

  test('CRLF text and empty code fences produce valid nodes', () => {
    const j = buildCalloutJSON({ text: 'a\r\nb\r\n\r\n```\n```', level: 6, now: NOW });
    assert.equal(j.content[0].content.length, 3);
    assert.deepEqual(j.content[1], { type: 'codeBlock', attrs: { language: null } });
    valid(j);
  });
});

describe('calloutLabel', () => {
  test('mode and level, or the solution label', () => {
    assert.equal(calloutLabel({ mode: 'examiner', level: 3 }), 'Spaxe AI · Examiner · Hint L3');
    assert.equal(calloutLabel({ mode: 'reviewer', level: 1 }), 'Spaxe AI · Reviewer · Hint L1');
    assert.equal(calloutLabel({ mode: 'tutor', level: 2 }), 'Spaxe AI · Hint L2');
    assert.equal(calloutLabel({ mode: 'tutor', level: 6, fullAnswer: true }), 'Spaxe AI · Solution (needed the full answer)');
    assert.equal(calloutLabel(null), 'Spaxe AI · Hint L0');
  });
});

describe('ledger', () => {
  test('readLedger defaults and tolerates garbage', () => {
    for (const doc of [null, undefined, 5, 'x', {}, { attrs: null }, { attrs: { tutor: null } }, { attrs: { tutor: [] } },
      { attrs: { tutor: { v: 2, problems: { a: { maxLevel: 1 } } } } }, { attrs: { tutor: { v: 1, problems: 'nope' } } }]) {
      assert.deepEqual(readLedger(doc), { v: 1, problems: {} });
    }
    const l = readLedger({ attrs: { tutor: { v: 1, problems: {
      ok: { maxLevel: '4', mode: 'weird', fullAnswer: 'true', updatedAt: 'nope' },
      bad: 'string', ['__proto__']: { maxLevel: 3 }, constructor: { maxLevel: 3 },
    } } } });
    assert.deepEqual(l, { v: 1, problems: { ok: { maxLevel: 4, mode: 'tutor', fullAnswer: false, updatedAt: new Date(0).toISOString() } } });
    assert.equal(Object.getPrototypeOf(l.problems), Object.prototype);
  });

  test('mergeLedger: maxLevel monotonic, fullAnswer sticky, mode follows, pure', () => {
    const a = mergeLedger(null, 'p', { level: 4, mode: 'examiner' }, NOW);
    assert.deepEqual(a, { v: 1, problems: { p: { maxLevel: 4, mode: 'examiner', fullAnswer: false, updatedAt: NOW } } });
    const frozen = JSON.stringify(a);
    const b = mergeLedger(a, 'p', { level: 2, mode: 'reviewer', fullAnswer: true }, '2026-11-15T11:00:00.000Z');
    assert.equal(JSON.stringify(a), frozen, 'input mutated');
    assert.deepEqual(b.problems.p, { maxLevel: 4, mode: 'reviewer', fullAnswer: true, updatedAt: '2026-11-15T11:00:00.000Z' });
    const c = mergeLedger(b, 'p', { level: 6, fullAnswer: false }, NOW);
    assert.equal(c.problems.p.maxLevel, 6);
    assert.equal(c.problems.p.fullAnswer, true);
    assert.equal(c.problems.p.mode, 'reviewer');
  });

  test('mergeLedger ignores bad problem ids', () => {
    const base = mergeLedger(null, 'p', { level: 1 }, NOW);
    for (const id of ['', null, 3, '__proto__', 'constructor']) assert.deepEqual(mergeLedger(base, id, { level: 5 }, NOW), base);
    assert.equal({}.maxLevel, undefined);
  });

  test(`caps at ${LEDGER_CAP}, dropping the oldest and never the one just updated`, () => {
    let l = null;
    for (let i = 0; i < LEDGER_CAP; i++) l = mergeLedger(l, `p${i}`, { level: 1 }, new Date(Date.UTC(2026, 0, 1, 0, i)));
    // p0 is the oldest: touching it again keeps it and evicts p1 instead.
    l = mergeLedger(l, 'p0', { level: 2 }, new Date(Date.UTC(2026, 0, 2)));
    l = mergeLedger(l, 'new', { level: 1 }, new Date(Date.UTC(2026, 0, 3)));
    const ids = Object.keys(l.problems);
    assert.equal(ids.length, LEDGER_CAP);
    assert.ok(ids.includes('p0') && ids.includes('new') && !ids.includes('p1'));
    // An injected 'now' older than everything still isn't evicted on its own write.
    l = mergeLedger(l, 'ancient', { level: 1 }, new Date(0));
    assert.ok('ancient' in l.problems && !('p2' in l.problems));
    // Oversized stored ledgers are trimmed on read too.
    const big = { v: 1, problems: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`q${i}`, { maxLevel: 1, updatedAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() }])) };
    const read = normalizeLedger(big);
    assert.equal(Object.keys(read.problems).length, LEDGER_CAP);
    assert.ok(!('q9' in read.problems) && 'q10' in read.problems);
  });
});

describe('schema: callout node and doc ledger attr', () => {
  test('the ledger lives on doc.attrs.tutor and round-trips through JSON', () => {
    const ledger = mergeLedger(null, 'p', { level: 3, mode: 'tutor' }, NOW);
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON(docWith({ type: 'paragraph' })) });
    assert.equal(state.doc.attrs.tutor, null);
    const tr = state.tr.setDocAttribute('tutor', ledger);
    assert.ok(tr.docChanged, 'must be a doc change so autosave fires');
    const json = state.apply(tr).doc.toJSON();
    assert.deepEqual(json.attrs.tutor, ledger);
    assert.deepEqual(readLedger(schema.nodeFromJSON(json).toJSON()), ledger);
  });

  test('restoreDocAttrsTr copies the saved ledger after setContent, silently, and only when different', () => {
    const ledger = mergeLedger(null, 'p', { level: 2 }, NOW);
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON(docWith({ type: 'paragraph' })) });
    const tr = restoreDocAttrsTr(state, { type: 'doc', attrs: { tutor: ledger }, content: [] });
    assert.equal(tr.getMeta('preventUpdate'), true);
    assert.equal(tr.getMeta('addToHistory'), false);
    const next = state.apply(tr);
    assert.deepEqual(next.doc.attrs.tutor, ledger);
    assert.equal(restoreDocAttrsTr(next, { attrs: { tutor: ledger } }), null);
    assert.equal(restoreDocAttrsTr(state, { type: 'doc', content: [] }), null); // old notes: nothing to do
    assert.equal(next.apply(restoreDocAttrsTr(next, { type: 'doc' })).doc.attrs.tutor, null); // remote cleared it
    assert.deepEqual(state.apply(restoreDocAttrsTr(state, { attrs: { tutor: { v: 1, problems: { x: 'junk' } } } })).doc.attrs.tutor, { v: 1, problems: {} });
    assert.equal(restoreDocAttrsTr(null, {}), null);
  });

  test('renderHTML: aside.tutor-callout with data attrs and the label', () => {
    const node = valid(buildCalloutJSON({ text: 'hi', mode: 'examiner', level: 3, problemId: 'p', source: 'ai', now: NOW }));
    const [tag, attrs, hole] = node.type.spec.toDOM(node);
    assert.equal(tag, 'aside');
    assert.equal(hole, 0);
    assert.equal(attrs.class, 'tutor-callout');
    assert.equal(attrs['data-mode'], 'examiner');
    assert.equal(attrs['data-level'], '3');
    assert.equal(attrs['data-source'], 'ai');
    assert.equal(attrs['data-full-answer'], 'false');
    assert.equal(attrs['data-label'], 'Spaxe AI · Examiner · Hint L3');
  });

  test('parseHTML reads data-* attrs and coerces garbage', () => {
    const rule = schema.nodes.tutorCallout.spec.parseDOM[0];
    assert.equal(rule.tag, 'aside.tutor-callout');
    const el = (a) => ({ getAttribute: (k) => (k in a ? a[k] : null) });
    assert.deepEqual(rule.getAttrs(el({ 'data-mode': 'reviewer', 'data-level': '6', 'data-full-answer': 'true', 'data-source': 'ai', 'data-problem-id': 'p', 'data-model': 'm', 'data-created-at': NOW })),
      { mode: 'reviewer', level: 6, problemId: 'p', source: 'ai', fullAnswer: true, model: 'm', createdAt: NOW });
    const junk = rule.getAttrs(el({ 'data-mode': '<x>', 'data-level': 'abc', 'data-full-answer': 'yes' }));
    assert.equal(junk.mode, 'tutor');
    assert.equal(junk.level, 0);
    assert.equal(junk.fullAnswer, false);
    assert.equal(TutorCallout.name, 'tutorCallout');
  });

  test('the schema rejects an empty callout and never stores unknown attrs', () => {
    assert.throws(() => valid({ type: 'tutorCallout', attrs: {}, content: [] }));
    assert.throws(() => valid({ type: 'tutorCallout', attrs: {}, content: [{ type: 'text', text: 'inline' }] }));
    assert.ok(!('evil' in valid({ type: 'tutorCallout', attrs: { evil: 1 }, content: [{ type: 'paragraph' }] }).attrs));
  });
});

describe('exports', () => {
  const callout = buildCalloutJSON({ text: 'First\n\n<b>Second</b>', mode: 'examiner', level: 3, now: NOW });

  test('markdown: bold label line then the content quoted', () => {
    assert.equal(blockToMarkdown(callout, () => null), '> **Spaxe AI · Examiner · Hint L3**\n>\n> First\n>\n> <b>Second</b>');
    assert.equal(blockToMarkdown(buildCalloutJSON({ text: '' }), () => null), '> **Spaxe AI · Hint L0**');
  });

  test('html: aside with an escaped label and escaped content', () => {
    const html = blockToHtml(callout, () => null);
    assert.ok(html.startsWith('<aside class="tutor-callout"><div class="tutor-callout-label">Spaxe AI · Examiner · Hint L3</div><p>First</p>'));
    assert.ok(html.includes('&lt;b&gt;Second&lt;/b&gt;') && !html.includes('<b>'));
    assert.ok(html.endsWith('</aside>'));
  });
});
