// Local app commands (lib/tutor/intents.js): plain sentences the tutor can act
// on without the AI, and the near-misses that must go to the AI instead.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parse, matchTitle, commandText, editDistance, isCompoundCommand, splitTitles } from '../../src/lib/tutor/intents.js';

const SNAP = {
  activeNoteId: 'n1',
  subjects: [{ id: 's1', title: 'Computer Science' }],
  notebooks: [{ id: 'nb1', title: 'DSA', subjectId: 's1' }, { id: 'nb2', title: 'Operating Systems', subjectId: 's1' }],
  notes: [
    { id: 'n1', title: 'Stacks', notebookId: 'nb1' },
    { id: 'n2', title: 'Stacks and Queues', notebookId: 'nb1' },
    { id: 'n3', title: "Dijkstra's algorithm", notebookId: 'nb1' },
    { id: 'n4', title: 'Paging', notebookId: 'nb2' },
    { id: 'n5', title: 'Hash tables', notebookId: 'nb1' },
  ],
};
const ONE_NB = { ...SNAP, notebooks: [SNAP.notebooks[0]] };

describe('matching titles', () => {
  test('exact beats startsWith beats contains; short queries need an exact match', () => {
    assert.deepEqual(matchTitle(SNAP.notes, 'stacks').map((n) => n.id), ['n1']);
    assert.deepEqual(matchTitle(SNAP.notes, 'the stacks note').map((n) => n.id), ['n1']);
    assert.deepEqual(matchTitle(SNAP.notes, 'dijkstra').map((n) => n.id), ['n3']);
    assert.deepEqual(matchTitle(SNAP.notes, 'queues').map((n) => n.id), ['n2']);
    assert.deepEqual(matchTitle(SNAP.notes, 'st'), []);
  });
});

describe('parse', () => {
  test('open / go to: notes, notebooks, subjects and views', () => {
    assert.deepEqual(parse('open stacks', SNAP), { tool: 'open_note', args: { noteId: 'n1' } });
    assert.deepEqual(parse('Go to Paging', SNAP), { tool: 'open_note', args: { noteId: 'n4' } });
    assert.deepEqual(parse('open DSA', SNAP), { tool: 'open_notebook', args: { notebookId: 'nb1' } });
    assert.deepEqual(parse('open computer science', SNAP), { tool: 'open_subject', args: { subjectId: 's1' } });
    assert.deepEqual(parse('go to settings', SNAP), { tool: 'open_view', args: { view: 'settings' } });
    assert.deepEqual(parse('go home', SNAP), { tool: 'open_view', args: { view: 'home' } });
    assert.deepEqual(parse("open dijkstra's", SNAP), { tool: 'open_note', args: { noteId: 'n3' } });
  });

  test('false positives go to the AI', () => {
    assert.equal(parse('open addressing in hashing', SNAP), null);
    assert.equal(parse('explain the error', SNAP), null);
    assert.equal(parse('why do stacks overflow', SNAP), null);
    assert.equal(parse('pin the tail on the donkey', SNAP), null);
    assert.equal(parse('move fast and break things', SNAP), null);
    assert.equal(parse('open stacks', null), null);
    assert.equal(parse(42, SNAP), null);
  });

  test('new note: "in <notebook>" when it names one; otherwise the only notebook, or choices', () => {
    assert.deepEqual(parse('new note on heaps in DSA', SNAP), { tool: 'create_note', args: { title: 'heaps', notebookId: 'nb1' } });
    assert.deepEqual(parse('create note about scheduling in linux in operating systems', SNAP),
      { tool: 'create_note', args: { title: 'scheduling in linux', notebookId: 'nb2' } });
    assert.deepEqual(parse('new note about heaps', ONE_NB), { tool: 'create_note', args: { title: 'heaps', notebookId: 'nb1' } });
    const c = parse('new note on heaps', SNAP);
    assert.deepEqual(c.choices.map((x) => [x.tool, x.args.notebookId, x.args.title]), [['create_note', 'nb1', 'heaps'], ['create_note', 'nb2', 'heaps']]);
    assert.equal(parse('new note on heaps', { ...SNAP, notebooks: [] }), null);
  });

  test('new notebook / subject, what\'s due, quiz, pin, trash', () => {
    assert.deepEqual(parse('new notebook Graphs', SNAP), { tool: 'create_notebook', args: { title: 'Graphs' } });
    assert.deepEqual(parse('new notebook Graphs in computer science', SNAP), { tool: 'create_notebook', args: { title: 'Graphs', subjectId: 's1' } });
    assert.deepEqual(parse('create subject Maths', SNAP), { tool: 'create_subject', args: { title: 'Maths' } });
    for (const t of ["what's due?", 'What’s due today', 'review list', 'what should I review']) assert.deepEqual(parse(t, SNAP), { tool: 'list_due', args: {} }, t);
    assert.deepEqual(parse('quiz me on paging', SNAP), { tool: 'start_quiz', args: { noteId: 'n4' } });
    assert.deepEqual(parse('unpin stacks', SNAP), { tool: 'pin_note', args: { noteId: 'n1', pinned: false } });
    assert.deepEqual(parse('delete hash tables', SNAP), { tool: 'trash_note', args: { noteId: 'n5' } });
    assert.equal(parse('quiz me on cooking', SNAP), null);
  });

  test('rename and move split on "to" where the left side names something', () => {
    assert.deepEqual(parse('rename stacks to LIFO stacks', SNAP), { tool: 'rename', args: { kind: 'note', id: 'n1', title: 'LIFO stacks' } });
    assert.deepEqual(parse('rename DSA to Algorithms', SNAP), { tool: 'rename', args: { kind: 'notebook', id: 'nb1', title: 'Algorithms' } });
    assert.deepEqual(parse('move paging to dsa', SNAP), { tool: 'move_note', args: { noteId: 'n4', notebookId: 'nb1' } });
    assert.deepEqual(parse('move hash tables into operating systems', SNAP), { tool: 'move_note', args: { noteId: 'n5', notebookId: 'nb2' } });
    assert.equal(parse('rename cooking to baking', SNAP), null);
  });

  test('several equally good matches become choices', () => {
    const snap = { ...SNAP, notes: [...SNAP.notes, { id: 'n6', title: 'Stacks', notebookId: 'nb2' }] };
    const c = parse('open stacks', snap);
    assert.deepEqual(c.choices.map((x) => x.args.noteId), ['n1', 'n6']);
    assert.ok(c.choices.every((x) => x.tool === 'open_note' && typeof x.label === 'string'));
  });
});

describe('commandText', () => {
  test('/open, /new and /due become sentences parse understands', () => {
    assert.equal(commandText('open', 'stacks'), 'open stacks');
    assert.equal(commandText('new', 'heaps in DSA'), 'new note on heaps in DSA');
    assert.equal(commandText('new', 'note heaps'), 'new note on heaps');
    assert.equal(commandText('new', 'notebook Graphs'), 'new notebook Graphs');
    assert.equal(commandText('due', ''), "what's due");
    assert.equal(commandText('open', ''), '');
    assert.deepEqual(parse(commandText('new', 'heaps in DSA'), SNAP), { tool: 'create_note', args: { title: 'heaps', notebookId: 'nb1' } });
  });
});

describe('wider phrasing', () => {
  const open = (id) => ({ tool: 'open_note', args: { noteId: id } });
  test('polite openers and closers are dropped', () => {
    for (const t of ['can you open paging', 'Could you please open paging?', 'please open the paging note', 'open paging please', 'open paging for me', 'i want to open paging', 'I would like you to open paging'])
      assert.deepEqual(parse(t, SNAP), open('n4'), t);
  });

  test('more ways to open, go home, create, trash and ask what is due', () => {
    assert.deepEqual(parse('take me to paging', SNAP), open('n4'));
    assert.deepEqual(parse('navigate to dsa', SNAP), { tool: 'open_notebook', args: { notebookId: 'nb1' } });
    assert.deepEqual(parse('view paging', SNAP), open('n4'));
    assert.deepEqual(parse('go back home', SNAP), { tool: 'open_view', args: { view: 'home' } });
    const note = { tool: 'create_note', args: { title: 'tries', notebookId: 'nb1' } };
    for (const t of ['make a new note on tries in DSA', 'new note tries in dsa', 'make me a note on tries in DSA', 'create a new note about tries in DSA', 'i want a new note on tries in dsa'])
      assert.deepEqual(parse(t, SNAP), note, t);
    assert.deepEqual(parse('create a new notebook called Databases', SNAP), { tool: 'create_notebook', args: { title: 'Databases' } });
    assert.deepEqual(parse('make a new subject Maths', SNAP), { tool: 'create_subject', args: { title: 'Maths' } });
    assert.deepEqual(parse('remove paging', SNAP), { tool: 'trash_note', args: { noteId: 'n4' } });
    for (const t of ['anything due?', 'is anything due today', 'show my due notes', 'due notes', 'what do i need to review', 'what should I study today', 'what do I need to revise'])
      assert.deepEqual(parse(t, SNAP), { tool: 'list_due', args: {} }, t);
  });

  test('still null: a verb that names nothing, and non-commands', () => {
    for (const t of ['remove this line', 'note that x is 1', 'can you explain recursion', 'please help', 'view'])
      assert.equal(parse(t, SNAP), null, t);
  });

  test('a compound request is the agent\'s: null, and isCompoundCommand says why', () => {
    for (const t of ['open paging and quiz me', 'make a note on tries and explain tries', 'open stacks then summarise it', 'new note on tries in DSA and add an example']) {
      assert.equal(parse(t, SNAP), null, t);
      assert.equal(isCompoundCommand(t), true, t);
    }
    for (const t of ['fix it and explain why', 'rename stacks to Stacks and Queues', 'open paging', 'what is a heap and then explain it'])
      assert.equal(isCompoundCommand(t), false, t);
    assert.deepEqual(parse('rename stacks to Stacks and Queues 2', SNAP), { tool: 'rename', args: { kind: 'note', id: 'n1', title: 'Stacks and Queues 2' } });
  });
});

describe('typos in titles', () => {
  test('editDistance', () => {
    assert.equal(editDistance('paging', 'paging'), 0);
    assert.equal(editDistance('pagng', 'paging'), 1);
    assert.equal(editDistance('serach', 'search'), 2);
    assert.equal(editDistance('abc', 'xyz', 1), Infinity);
    assert.equal(editDistance('a', 'abcdef', 2), Infinity);
  });

  test('one edit for short titles, two for 8+ characters; the closest wins; ties are choices', () => {
    assert.deepEqual(matchTitle(SNAP.notes, 'pagign').map((n) => n.id), [], 'two edits on a 6-character title');
    assert.deepEqual(matchTitle(SNAP.notes, 'pagng').map((n) => n.id), ['n4']);
    assert.deepEqual(matchTitle(SNAP.notes, 'hash tabels').map((n) => n.id), ['n5']);
    assert.deepEqual(parse('open hash tabels', SNAP), { tool: 'open_note', args: { noteId: 'n5' } });
    assert.deepEqual(parse('open operating sytems', SNAP), { tool: 'open_notebook', args: { notebookId: 'nb2' } });
    const notes = [{ id: 'a', title: 'Graphs' }, { id: 'b', title: 'Graphz' }, { id: 'c', title: 'Grapes' }];
    assert.deepEqual(matchTitle(notes, 'graphx').map((n) => n.id), ['a', 'b']);
    assert.ok(parse('open graphx', { ...SNAP, notes }).choices);
    assert.deepEqual(matchTitle(SNAP.notes, 'cooking'), []);
    assert.deepEqual(matchTitle(SNAP.notes, 'pg'), [], 'short queries stay exact');
  });
});

describe('new note with subject / notebook / title clauses', () => {
  const snap = {
    subjects: [{ id: 's1', title: 'DSA' }, { id: 's2', title: 'Networks' }],
    notebooks: [{ id: 'b1', title: 'Arrays', subjectId: 's1' }, { id: 'b2', title: 'New Notebook', subjectId: 's1' }, { id: 'b3', title: 'New Notebook', subjectId: 's2' }],
    notes: [],
  };
  test('clauses in any order, with typos, and through /new', () => {
    const want = { tool: 'create_note', args: { title: 'leetcode 02', notebookId: 'b1' } };
    assert.deepEqual(parse('make a new note in subject dsa, notbook array, titled leetcode 02', snap), want);
    assert.deepEqual(parse(commandText('new', 'make a new note in subject dsa, notbook array, titled leetcode 02'), snap), want);
    assert.deepEqual(parse('new note titled leetcode 02 in notebook arrays', snap), want);
  });
  test('the subject narrows same-named notebooks; twins are labelled with their subject', () => {
    assert.deepEqual(parse('new note in subject networks, notebook new notebook, titled x', snap), { tool: 'create_note', args: { title: 'x', notebookId: 'b3' } });
    const r = parse('new note in notebook new notebook titled x', snap);
    assert.deepEqual(r.choices.map((c) => c.label), ['In New Notebook · DSA', 'In New Notebook · Networks']);
  });
  test('an unknown notebook or a sentence-like title goes to the AI instead of a junk note', () => {
    assert.equal(parse('new note on tries in notebook nonexistent', snap), null);
    assert.equal(parse('new note heaps, stacks and other stuff i want to learn', snap), null);
  });
});

describe('organising commands', () => {
  const ORG = {
    features: { study: true },
    subjects: [{ id: 's1', title: 'Computer Science' }],
    notebooks: [{ id: 'nb1', title: 'DSA', subjectId: 's1' }, { id: 'nb2', title: 'Arrays', subjectId: null }],
    notes: [
      { id: 'n1', title: 'Heaps and Stacks', notebookId: 'nb1' }, { id: 'n2', title: 'Heaps', notebookId: 'nb1' },
      { id: 'n3', title: 'Stacks', notebookId: 'nb1' }, { id: 'n4', title: 'Tries', notebookId: 'nb1' }, { id: 'n5', title: 'Paging', notebookId: 'nb2' },
    ],
  };

  test('splitTitles keeps a title with "and" whole, splits lists, and gives up on anything unresolved', () => {
    assert.deepEqual(splitTitles('Heaps and Stacks', ORG.notes).map((n) => n.id), ['n1']);
    assert.deepEqual(splitTitles('tries, paging and heaps', ORG.notes).map((n) => n.id), ['n4', 'n5', 'n2']);
    assert.equal(splitTitles('tries and cooking', ORG.notes), null);
  });

  test('copy, group into a new notebook, move several, move a notebook', () => {
    assert.deepEqual(parse('copy Heaps and Stacks into Arrays', ORG), { tool: 'copy_notes', args: { noteIds: ['n1'], notebookId: 'nb2' } });
    assert.deepEqual(parse('copy tries, paging and heaps into new notebook Trees in subject computer science', ORG),
      { tool: 'group_into_new', args: { kind: 'notebook', mode: 'copy', noteIds: ['n4', 'n5', 'n2'], subjectId: 's1', title: 'Trees' } });
    assert.deepEqual(parse('copy tries and paging into a new notbook Trees in new subject Algo', ORG).args, { kind: 'notebook', mode: 'copy', noteIds: ['n4', 'n5'], newSubjectTitle: 'Algo', title: 'Trees' });
    assert.deepEqual(parse('move tries, paging and heaps to arrays', ORG), { tool: 'move_notes', args: { noteIds: ['n4', 'n5', 'n2'], notebookId: 'nb2' } });
    assert.deepEqual(parse('move tries to arrays', ORG), { tool: 'move_note', args: { noteId: 'n4', notebookId: 'nb2' } }, 'one note: the move rule');
    assert.deepEqual(parse('move notebook arrays to computer science', ORG), { tool: 'move_notebook', args: { notebookId: 'nb2', subjectId: 's1' } });
    assert.deepEqual(parse('duplicate tries', ORG), { tool: 'duplicate_note', args: { noteId: 'n4' } });
  });

  test('lists, the trash and restoring', () => {
    for (const [t, tool] of [['show me pinned', 'list_pinned'], ['list my pinned notes', 'list_pinned'], ['find duplicates', 'find_duplicates'], ['find empty notebooks', 'find_empty'], ["what's in the trash", 'list_trash'], ['show trash list', 'list_trash']])
      assert.equal(parse(t, ORG)?.tool, tool, t);
    assert.deepEqual(parse('what did I edit yesterday?', ORG), { tool: 'recent_notes', args: { day: 'yesterday' } });
    assert.deepEqual(parse('restore notebook old graphs from the trash', ORG), { tool: 'restore_from_trash', args: { query: 'old graphs', kind: 'notebook' } });
    assert.equal(parse('restore heaps', { ...ORG, features: { study: false } }), null);
  });

  test('compound or unresolved requests still go to the AI', () => {
    for (const t of ['move heaps to DSA and quiz me', 'copy tries to DSA and open it', 'copy tries and cooking into DSA', 'move tries, paging to nowhere'])
      assert.equal(parse(t, ORG), null, t);
    assert.equal(isCompoundCommand('copy tries to DSA and open it'), true);
  });
});
