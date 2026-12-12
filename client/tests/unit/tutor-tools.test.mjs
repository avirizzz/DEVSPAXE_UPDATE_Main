// The app agent's tools (lib/tutor/tools.js): validation against the
// snapshot, what each one calls, and parity with the server's tool list.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { __resetTutorForTests } from '../../src/lib/tutor/bus.js';
import { resultContent } from '../../src/lib/tutor/agent.js';
import { TOOLS, TOOL_NAMES, getTool, validateTool, previewTool, runTool, executeChipAction, outlineDoc, needsConfirm } from '../../src/lib/tutor/tools.js';

const NOW = Date.parse('2026-11-15T12:00:00Z');
const day = (d) => new Date(NOW + d * 86_400_000).toISOString();
const SNAP = () => ({
  view: 'home', activeNoteId: null, features: { study: true },
  subjects: [{ id: 's1', title: 'CS' }],
  notebooks: [{ id: 'nb1', title: 'DSA', subjectId: 's1' }, { id: 'nb2', title: 'Systems', subjectId: 's1' }],
  notes: [
    { id: 'n1', title: 'Stacks', notebookId: 'nb1', pinned: false, review_at: null, review_step: 0, updated_at: day(-1) },
    { id: 'n2', title: 'Heaps', notebookId: 'nb1', pinned: true, review_at: day(-3), review_step: 1, updated_at: day(-5) },
    { id: 'n3', title: 'Paging', notebookId: 'nb2', pinned: false, review_at: day(1), review_step: 0, updated_at: day(-2) },
    { id: 'n4', title: 'Tries', notebookId: 'nb1', pinned: false, review_at: day(-1), review_step: 0, updated_at: day(-9) },
  ],
});

function fakes({ api: apiOver = {} } = {}) {
  const calls = [];
  const rec = (name, ret) => (...a) => { calls.push([name, ...a]); return typeof ret === 'function' ? ret(...a) : ret; };
  const api = {
    getSearchIndex: rec('getSearchIndex', () => [
      { id: 'n1', title: 'Stacks', notebook_id: 'nb1', updated_at: day(-1), text: 'A stack is LIFO. push pop recursion' },
      { id: 'n2', title: 'Heaps', notebook_id: 'nb1', updated_at: day(-5), text: 'A heap is a tree. priority queue push pop' },
      { id: 'n3', title: 'Paging', notebook_id: 'nb2', updated_at: day(-2), text: 'Virtual memory pages' },
    ]),
    searchSnippet: (text, q) => { const i = text.toLowerCase().indexOf(q.toLowerCase()); return i < 0 ? null : { before: '', match: text.slice(i, i + q.length), after: '' }; },
    createSubject: rec('createSubject', (title) => ({ id: 's9', title })),
    createNotebook: rec('createNotebook', (title) => ({ id: 'nb9', title })),
    createNote: rec('createNote', (nb, title) => ({ id: 'n9', title, notebook_id: nb })),
    updateNoteDoc: rec('updateNoteDoc'),
    renameNote: rec('renameNote'), renameNotebook: rec('renameNotebook'), renameSubject: rec('renameSubject'),
    moveNote: rec('moveNote'),
    getRecentNotes: rec('getRecentNotes', () => [{ id: 'n1', title: 'Stacks', updated_at: day(-1), snippet: 's', notebooks: { title: 'DSA' } }, { id: 'n2', title: 'Heaps', updated_at: day(-30) }]),
    getStudyActivity: rec('getStudyActivity', () => [{ day: 'x', edits: 3 }, { day: 'y', edits: 2 }]),
    copyNote: rec('copyNote', (id, nb, title) => ({ id: `c-${id}`, notebook_id: nb, title })),
    moveNotes: rec('moveNotes', (ids) => ids.map((id) => ({ id }))),
    moveNotebook: rec('moveNotebook'),
    moveNotebooks: rec('moveNotebooks', (ids) => ids.map((id) => ({ id }))),
    getTrash: rec('getTrash', () => ({
      notebooks: [{ id: 'tb1', title: 'Graphs', deleted_at: day(-1), noteCount: 2 }],
      notes: [{ id: 't1', title: 'Heaps draft', notebook_id: 'nb1', deleted_at: day(-2), notebooks: { title: 'DSA' } }, { id: 't2', title: 'Graphs', notebook_id: 'nb2', deleted_at: day(-3) }],
    })),
    restoreNote: rec('restoreNote'), restoreNotebook: rec('restoreNotebook'),
    getNoteFill: rec('getNoteFill', () => new Map([['n1', { chars: 0, embeds: 0, hasBlocks: false }], ['n2', { chars: 40, embeds: 0, hasBlocks: false }], ['n3', { chars: 0, embeds: 1, hasBlocks: true }]])),
    ...apiOver,
  };
  const actions = Object.fromEntries(['openNote', 'openSubject', 'openNotebook', 'navigate', 'goHome', 'reloadTree', 'refreshNotes', 'patchNote', 'togglePin', 'trash', 'addToReview', 'markReviewed', 'removeFromReview'].map((n) => [n, rec(n)]));
  return { calls, api, actions };
}
const ctxFor = (f, extra = {}) => ({ api: f.api, actions: f.actions, snapshot: SNAP(), cache: {}, now: () => NOW, ...extra });
async function exec(name, args, f = fakes(), extra = {}) {
  const t = getTool(name);
  const snapshot = extra.snapshot ?? SNAP();
  const v = validateTool(t, args, snapshot);
  assert.equal(v.ok, true, `${name} should validate: ${v.error}`);
  return { r: await runTool(t, v.args, ctxFor(f, extra)), f };
}

beforeEach(() => __resetTutorForTests());

describe('registry', () => {
  test('which tools need a confirm (group_into_new: when it moves); every tool has a group and never-throw run', () => {
    assert.deepEqual(TOOL_NAMES.filter((n) => TOOLS[n].confirm === true).sort(), ['move_note', 'move_notebook', 'move_notes', 'rename', 'trash_note']);
    assert.deepEqual(TOOL_NAMES.filter((n) => typeof TOOLS[n].confirm === 'function'), ['group_into_new']);
    const g = getTool('group_into_new');
    assert.deepEqual([needsConfirm(g, { kind: 'notebook', mode: 'copy' }), needsConfirm(g, { kind: 'notebook', mode: 'move' }), needsConfirm(g, { kind: 'subject' })], [false, true, true]);
    assert.equal(needsConfirm({ confirm: () => { throw new Error('x'); } }, {}), true, 'a confirm that throws asks');
    for (const t of Object.values(TOOLS)) {
      assert.ok(['find', 'create', 'organise', 'study'].includes(t.group), t.name);
      assert.equal(typeof t.validate, 'function');
      if (t.confirm) assert.equal(typeof t.preview, 'function', `${t.name} needs a preview`);
    }
    assert.equal(getTool('drop_database'), null);
    assert.equal(getTool('hasOwnProperty'), null);
  });

  test('parity with server/tutor/agent-tools.json: names and required args', (t) => {
    const file = fileURLToPath(new URL('../../../server/tutor/agent-tools.json', import.meta.url));
    if (!fs.existsSync(file)) { t.skip('server/tutor/agent-tools.json is not there yet'); return; }
    const server = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(server.map((s) => s.name).sort(), [...TOOL_NAMES].sort());
    for (const s of server) {
      assert.deepEqual([...s.parameters.required].sort(), [...TOOLS[s.name].required].sort(), s.name);
      for (const r of TOOLS[s.name].required) assert.ok(Object.hasOwn(s.parameters.properties, r), `${s.name}.${r}`);
    }
  });
});

describe('validation', () => {
  test('ids the model made up are turned away', () => {
    const bad = [
      ['open_note', { noteId: 'n-made-up' }], ['open_subject', { subjectId: 'nope' }], ['open_notebook', { notebookId: 'nope' }],
      ['move_note', { noteId: 'n1', notebookId: 'ghost' }], ['move_note', { noteId: 'ghost', notebookId: 'nb2' }],
      ['rename', { kind: 'subject', id: 'ghost', title: 'X' }],
      ['create_note', { title: 'X', notebookId: 'ghost' }], ['create_notebook', { title: 'X', subjectId: 'ghost' }],
      ['trash_note', { noteId: 'ghost' }], ['start_quiz', { noteId: 'ghost' }], ['pin_note', { noteId: 'ghost', pinned: true }],
      ['open_view', { view: 'admin' }], ['rename', { kind: 'user', id: 'n1', title: 'X' }],
    ];
    for (const [name, args] of bad) assert.equal(validateTool(getTool(name), args, SNAP()).ok, false, `${name} ${JSON.stringify(args)}`);
    assert.equal(validateTool(getTool('open_note'), null, SNAP()).ok, false, 'no args at all');
    assert.equal(validateTool(getTool('open_note'), { noteId: 'n1' }, null).ok, false, 'no snapshot');
  });

  test('limits: list caps, title lengths (80 for subjects/notebooks, 120 for notes), duplicates, no-op renames and moves', () => {
    assert.equal(validateTool(getTool('search_notes'), { query: 'x', limit: 99 }, SNAP()).args.limit, 8);
    assert.equal(validateTool(getTool('list_due'), {}, SNAP()).args.limit, 5);
    const long = 'x'.repeat(100);
    assert.equal(validateTool(getTool('rename'), { kind: 'subject', id: 's1', title: long }, SNAP()).ok, false);
    assert.equal(validateTool(getTool('rename'), { kind: 'note', id: 'n1', title: long }, SNAP()).ok, true);
    assert.equal(validateTool(getTool('rename'), { kind: 'note', id: 'n1', title: 'Stacks' }, SNAP()).ok, false, 'already called that');
    assert.equal(validateTool(getTool('move_note'), { noteId: 'n1', notebookId: 'nb1' }, SNAP()).ok, false, 'already there');
    assert.equal(validateTool(getTool('create_subject'), { title: ' cs ' }, SNAP()).ok, false, 'duplicate subject');
    assert.equal(validateTool(getTool('create_note'), { title: 'X', notebookId: 'nb1', outline: Array(20).fill('h') }, SNAP()).args.outline.length, 12);
    assert.equal(validateTool(getTool('mark_reviewed'), { noteId: 'n1' }, SNAP()).ok, false, 'not in review');
    assert.equal(validateTool(getTool('summarise_recent'), { days: 30 }, SNAP()).ok, false);
    assert.equal(validateTool(getTool('pin_note'), { noteId: 'n1', pinned: true }, { ...SNAP(), features: { study: false } }).ok, false);
  });

  test('previews show what will change', () => {
    const snap = SNAP();
    assert.deepEqual(previewTool(getTool('rename'), { kind: 'note', id: 'n1', title: 'LIFO' }, snap), { title: 'Rename note', lines: [['From', 'Stacks'], ['To', 'LIFO']] });
    assert.deepEqual(previewTool(getTool('move_note'), { noteId: 'n1', notebookId: 'nb2' }, snap).lines, [['Note', 'Stacks'], ['From', 'DSA'], ['To', 'Systems']]);
    const trash = previewTool(getTool('trash_note'), { noteId: 'n1' }, snap);
    assert.deepEqual(trash.lines.slice(0, 2), [['Note', 'Stacks'], ['Notebook', 'DSA']]);
    assert.match(JSON.stringify(trash.lines), /restored from Trash/);
  });
});

describe('running', () => {
  test('create_note creates, writes the outline as h2 + paragraph, refreshes, and its chip opens the note', async () => {
    const { r, f } = await exec('create_note', { title: 'Heaps 2', notebookId: 'nb1', outline: ['Intro', 'Sift down'] });
    assert.equal(r.ok, true);
    assert.deepEqual(f.calls.map((c) => c[0]), ['createNote', 'updateNoteDoc', 'refreshNotes']);
    assert.deepEqual(f.calls[0].slice(1), ['nb1', 'Heaps 2']);
    assert.deepEqual(f.calls[1][2], outlineDoc(['Intro', 'Sift down']));
    assert.deepEqual(f.calls[1][2].content.map((n) => n.type), ['heading', 'paragraph', 'heading', 'paragraph']);
    assert.equal(f.calls[1][2].content[0].attrs.level, 2);
    assert.deepEqual(r.chip.action, { type: 'open_note', noteId: 'n9', notebookId: 'nb1' });
    assert.deepEqual(r.data.created, { kind: 'note', id: 'n9', title: 'Heaps 2', notebookId: 'nb1' });
    assert.ok(r.summary.length <= 300);
  });

  test('a failing outline save still reports the note; a throwing api is a failed result, not a throw', async () => {
    let { r } = await exec('create_note', { title: 'X', notebookId: 'nb1', outline: ['A'] }, fakes({ api: { updateNoteDoc: () => { throw new Error('rls'); } } }));
    assert.deepEqual([r.ok, r.data.outlineSaved], [true, false]);
    ({ r } = await exec('create_subject', { title: 'Maths' }, fakes({ api: { createSubject: async () => { throw new Error('network down'); } } })));
    assert.equal(r.ok, false);
    assert.equal(r.chip.status, 'failed');
    assert.match(r.summary, /network down/);
  });

  test('rename uses the right api per kind; a note is also patched in place', async () => {
    let { f } = await exec('rename', { kind: 'note', id: 'n1', title: 'LIFO' });
    assert.deepEqual(f.calls.map((c) => c[0]), ['renameNote', 'patchNote']);
    assert.deepEqual(f.calls[1].slice(1), ['n1', { title: 'LIFO' }]);
    ({ f } = await exec('rename', { kind: 'notebook', id: 'nb1', title: 'Algo' }));
    assert.deepEqual(f.calls.map((c) => c[0]), ['renameNotebook', 'reloadTree']);
  });

  test('move_note, trash_note and the review tools call the app the way Dashboard does', async () => {
    let { f } = await exec('move_note', { noteId: 'n1', notebookId: 'nb2' });
    assert.deepEqual(f.calls.map((c) => c[0]), ['moveNote', 'refreshNotes', 'reloadTree']);
    ({ f } = await exec('trash_note', { noteId: 'n1' }));
    assert.deepEqual(f.calls, [['trash', 'n1']]);
    ({ f } = await exec('mark_reviewed', { noteId: 'n2', hard: true }));
    assert.equal(f.calls[0][0], 'markReviewed');
    assert.equal(f.calls[0][1].id, 'n2', 'the note itself, with its review_step');
    assert.deepEqual(f.calls[0][2], { hard: true });
    ({ f } = await exec('add_to_review', { noteId: 'n2' }));
    assert.deepEqual(f.calls, [], 'already in review: nothing to do');
  });

  test('pin_note only toggles when it would change something', async () => {
    let { f, r } = await exec('pin_note', { noteId: 'n2', pinned: true });
    assert.deepEqual([f.calls, r.ok], [[], true]);
    ({ f } = await exec('pin_note', { noteId: 'n1', pinned: true }));
    assert.deepEqual(f.calls, [['togglePin', 'n1', true]]);
  });

  test('list_due: overdue first, oldest first, and what is due soon', async () => {
    const { r } = await exec('list_due', {});
    assert.deepEqual(r.data.due.map((n) => n.id), ['n2', 'n4']);
    assert.deepEqual(r.data.soon.map((n) => n.id), ['n3']);
    const s = await exec('suggest_next', {});
    assert.deepEqual(s.r.data.suggestions.map((n) => [n.id, n.reason]), [['n2', 'overdue'], ['n4', 'overdue'], ['n3', 'due soon'], ['n1', 'recent, not in review']]);
  });

  test('search_notes fetches the index once per run (ctx.cache) and caps results', async () => {
    const f = fakes();
    const ctx = ctxFor(f);
    const t = getTool('search_notes');
    const a = await runTool(t, { query: 'push', limit: 1 }, ctx);
    const b = await runTool(t, { query: 'memory', limit: 5 }, ctx);
    assert.deepEqual([a.data.results.length, b.data.results[0].id], [1, 'n3']);
    assert.equal(f.calls.filter((c) => c[0] === 'getSearchIndex').length, 1);
    const rel = await runTool(getTool('related_notes'), { noteId: 'n1' }, ctx);
    assert.equal(rel.data.results[0].id, 'n2');
  });

  test('summarise_recent keeps only the window and stays within what can be sent back', async () => {
    const { r } = await exec('summarise_recent', { days: 7 });
    assert.deepEqual(r.data.notes.map((n) => n.id), ['n1']);
    assert.deepEqual(r.data.activity, { days: 2, edits: 5 });
    assert.ok(JSON.stringify(r.data).length < 2000);
  });

  test('read_content: validates kind and id, reads a note, and a big notebook still fits what is sent back', async () => {
    assert.equal(validateTool(getTool('read_content'), { kind: 'subject', id: 's1' }, SNAP()).ok, false);
    assert.equal(validateTool(getTool('read_content'), { kind: 'note', id: 'zzz' }, SNAP()).ok, false);
    assert.equal(validateTool(getTool('read_content'), { kind: 'notebook', id: 'n1' }, SNAP()).ok, false);
    const long = 'word '.repeat(600);
    const f = fakes({ api: { getSearchIndex: () => [{ id: 'n1', title: 'Stacks', notebook_id: 'nb1', updated_at: day(-1), text: long }] } });
    const { r } = await exec('read_content', { kind: 'note', id: 'n1' }, f);
    assert.equal(r.data.notebookId, 'nb1');
    assert.ok(r.data.text.length > 0 && r.data.text.length <= 1200);
    assert.ok(!r.summary.includes('word'));
    const snapshot = SNAP();
    snapshot.notes = Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, title: 'T'.repeat(100), notebookId: 'nb1', updated_at: day(-i) }));
    const f2 = fakes({ api: { getSearchIndex: () => snapshot.notes.map((n) => ({ id: n.id, notebook_id: 'nb1', text: long })) } });
    const big = await exec('read_content', { kind: 'notebook', id: 'nb1' }, f2, { snapshot });
    assert.equal(big.r.data.noteCount, 30);
    assert.ok(big.r.data.notes.length >= 1 && big.r.data.notes.length <= 12);
    const content = resultContent(big.r);
    assert.ok(content.length <= 2000);
    assert.ok(JSON.parse(content).data, 'data survives');
  });

  test('start_quiz: opens the note, waits for it, starts the quiz; a note that never registers is a failure', async () => {
    const quiz = { n: 0 };
    const controller = { startQuiz: () => { quiz.n += 1; return { ok: true }; } };
    let { r, f } = await exec('start_quiz', { noteId: 'n1' }, fakes(), { controller, waitForNote: async (id) => id === 'n1' });
    assert.deepEqual([r.ok, quiz.n, f.calls[0]], [true, 1, ['openNote', 'n1', 'nb1']]);
    ({ r } = await exec('start_quiz', { noteId: 'n1' }, fakes(), { controller, waitForNote: async () => false }));
    assert.deepEqual([r.ok, r.chip.status, quiz.n], [false, 'failed', 1]);
  });
});

describe('executeChipAction', () => {
  test('runs known actions and refuses anything else, without throwing', () => {
    const f = fakes();
    assert.equal(executeChipAction({ type: 'open_note', noteId: 'n1', notebookId: 'nb1' }, f.actions), true);
    assert.equal(executeChipAction({ type: 'open_view', view: 'home' }, f.actions), true);
    assert.equal(executeChipAction({ type: 'open_view', view: 'graph' }, f.actions), true);
    assert.deepEqual(f.calls, [['openNote', 'n1', 'nb1'], ['goHome'], ['navigate', 'graph']]);
    assert.equal(executeChipAction({ type: 'trash_note', noteId: 'n1' }, f.actions), false);
    assert.equal(executeChipAction({ type: 'open_view', view: 'admin' }, f.actions), false);
    assert.equal(executeChipAction(null, f.actions), false);
    const orig = console.error; console.error = () => {};
    try { assert.equal(executeChipAction({ type: 'open_subject', id: 's1' }, { openSubject: () => { throw new Error('x'); } }), false); } finally { console.error = orig; }
  });
});

// a snapshot with `n` notes (uuid-sized ids, long titles) in nb1, for caps and sizes
const many = (n) => {
  const s = SNAP();
  const uuid = (i) => `${String(i).padStart(8, '0')}-1111-2222-3333-444455556666`;
  s.notes = Array.from({ length: n }, (_, i) => ({ id: uuid(i), title: `Lecture topic number ${i} ${'x'.repeat(50)}`, notebookId: 'nb1', pinned: true, updated_at: day(-i / 100) }));
  return s;
};
const noText = (data) => assert.equal(/"(?:text|doc|snippet|excerpt|content)"/.test(JSON.stringify(data)), false, 'no note text in data');

describe('organising tools', () => {
  test('ids are checked, deduped and capped (20; 50 for move_notes asked for directly)', () => {
    const v = (name, args, snap = SNAP(), opts) => validateTool(getTool(name), args, snap, opts);
    assert.deepEqual(v('copy_notes', { noteIds: ['n1', 'n1', 'n3'], notebookId: 'nb2' }).args.noteIds, ['n1', 'n3']);
    for (const [name, args] of [
      ['copy_notes', { noteIds: ['n1', 'ghost'], notebookId: 'nb2' }], ['copy_notes', { noteIds: [], notebookId: 'nb2' }], ['copy_notes', { noteIds: ['n1'], notebookId: 'ghost' }],
      ['move_notes', { noteIds: ['n1', 'n3'], notebookId: 'nb1' }], // n1 is already there
      ['move_notebook', { notebookId: 'nb1', subjectId: 's1' }], ['move_notebook', { notebookId: 'nb1', subjectId: 'ghost' }],
      ['group_into_new', { kind: 'notebook', title: 'DSA', subjectId: 's1', noteIds: ['n1'] }], // name taken there
      ['group_into_new', { kind: 'subject', title: 'cs', notebookIds: ['nb1'] }], ['group_into_new', { kind: 'subject', title: 'New', mode: 'copy', notebookIds: ['nb1'] }],
      ['group_into_new', { kind: 'notebook', title: 'T', noteIds: ['n1'], subjectId: 's1', newSubjectTitle: 'X' }],
      ['restore_from_trash', {}], ['restore_from_trash', { id: '../x' }], ['duplicate_note', { noteId: 'ghost' }],
    ]) assert.equal(v(name, args).ok, false, `${name} ${JSON.stringify(args)}`);
    const ids = (n) => many(n).notes.map((x) => x.id);
    const to = (n) => ({ noteIds: ids(n), notebookId: 'nb2' });
    assert.equal(v('move_notes', to(20), many(60)).ok, true);
    assert.match(v('move_notes', to(21), many(60)).error, /at most 20/);
    assert.equal(v('move_notes', to(50), many(60), { local: true }).ok, true);
    assert.equal(v('move_notes', to(51), many(60), { local: true }).ok, false);
    assert.equal(v('copy_notes', to(21), many(60), { local: true }).ok, false, 'only move_notes gets the local cap');
  });

  test('previews list every item: the first 12, then "+N more"', () => {
    const snap = many(14);
    const p = previewTool(getTool('move_notes'), { noteIds: snap.notes.map((n) => n.id), notebookId: 'nb2' }, snap);
    assert.equal(p.title, 'Move 14 notes');
    assert.deepEqual(p.lines[0], ['To', 'Systems']);
    assert.equal(p.lines.length, 1 + 12 + 1);
    assert.match(p.lines[1][1], /^Lecture topic number 0 .*\(from DSA\)$/);
    assert.deepEqual(p.lines.at(-1), ['', '+2 more']);
    const g = previewTool(getTool('group_into_new'), { kind: 'notebook', title: 'Trees', mode: 'move', noteIds: ['n1', 'n3'], newSubjectTitle: 'Algo' }, SNAP());
    assert.deepEqual(g.lines.slice(0, 3).map((l) => l[0]), ['Subject', 'Does', 'Notes']);
    assert.match(JSON.stringify(g), /New subject \\"Algo\\".*Moves the notes.*Stacks \(from DSA\).*Paging \(from Systems\)/);
  });

  test('copy_notes copies one at a time and reports a partial failure; what it made goes in created, not data', async () => {
    const f = fakes({ api: { copyNote: async (id, nb, t) => { if (id === 'n3') throw new Error('storage copy failed'); return { id: `c-${id}`, title: t }; } } });
    const { r } = await exec('copy_notes', { noteIds: ['n1', 'n3'], notebookId: 'nb1' }, f);
    assert.equal(r.ok, true);
    assert.match(r.summary, /^Copied 1 of 2 to "DSA"; failed: "Paging" \(storage copy failed\)/);
    assert.deepEqual(r.chips.map((c) => c.status), ['done', 'failed']);
    assert.deepEqual(r.created, [{ kind: 'note', id: 'c-n1', title: 'Stacks (copy)', notebookId: 'nb1' }], 'a copy next to its original says (copy)');
    assert.equal('created' in r.data, false);
    assert.deepEqual(f.calls.map((c) => c[0]), ['reloadTree']);
    const all = await exec('copy_notes', { noteIds: ['n3'], notebookId: 'nb1' }, fakes({ api: { copyNote: async () => { throw new Error('rls'); } } }));
    assert.deepEqual([all.r.ok, all.f.calls], [false, []]);
  });

  test('duplicate_note: "<title> (copy)" within 120 characters, in the same notebook', async () => {
    const snap = SNAP();
    snap.notes[0].title = 'y'.repeat(120);
    const { r, f } = await exec('duplicate_note', { noteId: 'n1' }, fakes(), { snapshot: snap });
    const [, src, nb, t] = f.calls[0];
    assert.deepEqual([src, nb, t.length, t.endsWith(' (copy)')], ['n1', 'nb1', 120, true]);
    assert.deepEqual(r.chip.action, { type: 'open_note', noteId: 'c-n1', notebookId: 'nb1' });
  });

  test('move_notes is one bulk call; group_into_new makes the containers, then copies or moves', async () => {
    let { r, f } = await exec('move_notes', { noteIds: ['n1', 'n2'], notebookId: 'nb2' });
    assert.deepEqual(f.calls.map((c) => c[0]), ['moveNotes', 'refreshNotes', 'reloadTree']);
    assert.match(r.summary, /Moved 2 notes to "Systems"/);
    ({ r, f } = await exec('group_into_new', { kind: 'notebook', title: 'Trees', noteIds: ['n1', 'n2'], newSubjectTitle: 'Algo' }));
    assert.deepEqual(f.calls.map((c) => c[0]), ['createSubject', 'createNotebook', 'copyNote', 'copyNote', 'reloadTree']);
    assert.deepEqual(f.calls[1].slice(1), ['Trees', 's9']);
    assert.deepEqual(r.created.map((c) => c.kind), ['subject', 'notebook', 'note', 'note']);
    ({ r, f } = await exec('group_into_new', { kind: 'subject', title: 'Systems stuff', notebookIds: ['nb2'] }));
    assert.deepEqual(f.calls.map((c) => c[0]), ['createSubject', 'moveNotebooks', 'reloadTree']);
    // the notebook is made but the move fails: said plainly, and what was made is still reported
    ({ r } = await exec('group_into_new', { kind: 'notebook', title: 'Trees', mode: 'move', noteIds: ['n1'] }, fakes({ api: { moveNotes: async () => { throw new Error('offline'); } } })));
    assert.deepEqual([r.ok, r.created.map((c) => c.kind)], [false, ['notebook']]);
    assert.match(r.summary, /Created notebook "Trees". Could not move the notes into it: offline/);
  });

  test('read-only lists: ids and titles only, within what can be sent back', async () => {
    const snap = many(60);
    for (const [name, args] of [['list_pinned', {}], ['recent_notes', { days: 30, limit: 20 }], ['find_duplicates', {}], ['find_empty', {}], ['list_trash', {}]]) {
      const { r } = await exec(name, args, fakes(), { snapshot: snap });
      assert.equal(r.ok, true, name);
      noText(r.data);
      assert.ok(JSON.stringify(r.data).length <= 1500, `${name} data fits`);
      assert.ok(r.summary.length <= 300, name);
    }
    const { r } = await exec('list_pinned', {}, fakes(), { snapshot: snap });
    assert.equal(r.data.total, 60);
    assert.ok(r.data.pinned.length > 0 && r.data.pinned.length <= 15);
  });

  test('recent_notes by local calendar day; find_duplicates and find_empty', async () => {
    const noon = new Date(2026, 10, 15, 12).getTime();
    const at = (d, h) => new Date(2026, 10, d, h).toISOString();
    const snap = SNAP();
    snap.notes = [
      { id: 'a', title: 'Heaps', notebookId: 'nb1', updated_at: at(15, 1) }, { id: 'b', title: 'heaps!', notebookId: 'nb2', updated_at: at(14, 23) },
      { id: 'c', title: 'Week 1', notebookId: 'nb1', updated_at: at(13, 9) }, { id: 'd', title: 'Week 2', notebookId: 'nb1', updated_at: at(14, 0) },
      { id: 'e', title: 'Binary trees', notebookId: 'nb1' }, { id: 'f', title: 'Binary tree', notebookId: 'nb2' },
    ];
    const ids = async (day) => (await exec('recent_notes', { day }, fakes(), { snapshot: snap, now: () => noon })).r.data.notes.map((n) => n.id);
    assert.deepEqual(await ids('today'), ['a']);
    assert.deepEqual(await ids('yesterday'), ['b', 'd']);
    const dup = (await exec('find_duplicates', {}, fakes(), { snapshot: snap })).r.data.groups;
    assert.deepEqual(dup.map((g) => g.items.map((x) => x.id).sort()), [['a', 'b'], ['e', 'f']], '"Week 1" and "Week 2" are not duplicates');
    const empty = (await exec('find_empty', {})).r.data;
    assert.deepEqual([empty.notes.map((n) => n.id), empty.notebooks, empty.subjects], [['n1'], [], []]);
    const failing = (await exec('find_empty', {}, fakes({ api: { getNoteFill: async () => { throw new Error('x'); } } }))).r;
    assert.deepEqual([failing.ok, failing.data.notes, failing.data.notesChecked], [true, [], false]);
  });

  test('restore_from_trash: by title (several matches are listed, never guessed), then the app reloads', async () => {
    let { r, f } = await exec('restore_from_trash', { query: 'graphs' });
    assert.deepEqual([r.ok, r.error], [false, 'ambiguous']);
    assert.deepEqual(r.data.matches.map((m) => [m.kind, m.id]).sort(), [['note', 't2'], ['notebook', 'tb1']]);
    assert.deepEqual(f.calls.map((c) => c[0]), ['getTrash'], 'nothing restored');
    ({ r, f } = await exec('restore_from_trash', { query: 'graphs', kind: 'notebook' }));
    assert.deepEqual(f.calls.map((c) => c[0]), ['getTrash', 'restoreNotebook', 'reloadTree', 'refreshNotes']);
    assert.deepEqual(f.calls[1].slice(1), ['tb1', day(-1)]);
    ({ r, f } = await exec('restore_from_trash', { id: 't1' }));
    assert.deepEqual([r.ok, f.calls[1]], [true, ['restoreNote', 't1']]);
    assert.deepEqual(r.chip.action, { type: 'open_note', noteId: 't1', notebookId: 'nb1' });
    ({ r } = await exec('restore_from_trash', { id: 'nope' }));
    assert.equal(r.ok, false);
    assert.equal(validateTool(getTool('restore_from_trash'), { query: 'x' }, { ...SNAP(), features: { study: false } }).ok, false, 'needs the trash feature');
  });
});
