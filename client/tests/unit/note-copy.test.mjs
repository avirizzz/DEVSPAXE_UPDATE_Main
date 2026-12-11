// Copying a note (lib/noteCopy.js): embeds cloned and remapped, images given
// their own files, legacy notes copied row by row, and a failed copy rolled
// back without ever deleting anything for good. The api is faked.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { copyNote, remapEmbeds, embedIds, imageCopyPath, noteFill } from '../../src/lib/noteCopy.js';

const DOC = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Heaps' }] },
    { type: 'codeEmbed', attrs: { blockId: 'b1' } },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'imageEmbed', attrs: { blockId: 'b2' } }] }] },
    { type: 'diagramEmbed', attrs: { blockId: 'other' } }, // pasted from another note
    { type: 'codeEmbed', attrs: { blockId: 'gone' } },
    { type: 'paragraph' },
  ],
};

function fakeApi({ doc = DOC, rows, fail } = {}) {
  const calls = [];
  let n = 0;
  const rec = (name, fn) => async (...a) => {
    calls.push([name, ...a]);
    if (fail === name || (typeof fail === 'function' && fail(name, a))) throw new Error(`${name} failed`);
    return fn?.(...a);
  };
  const own = rows ?? [
    { id: 'b1', note_id: 'src', type: 'code', order_index: 0, content: { code: 'x' }, language: 'python' },
    { id: 'b2', note_id: 'src', type: 'image', order_index: 1, content: { path: 'src/cat.png', caption: 'c' } },
    { id: 'b-unused', note_id: 'src', type: 'code', order_index: 2, content: {} },
  ];
  const deps = {
    getNoteMeta: rec('getNoteMeta', (id) => ({ id, title: 'Heaps', doc, is_public: true, pinned: true, review_at: 'x' })),
    getBlocks: rec('getBlocks', () => own),
    getBlock: rec('getBlock', (id) => (id === 'other' ? { id: 'other', note_id: 'elsewhere', type: 'diagram', content: { d: 1 } } : null)),
    createNote: rec('createNote', (nb, title) => ({ id: 'copy1', notebook_id: nb, title })),
    createBlock: rec('createBlock', () => ({ id: `nb${(n += 1)}` })),
    updateNoteDoc: rec('updateNoteDoc'),
    deleteNote: rec('deleteNote'),
    deleteNoteForever: rec('deleteNoteForever'),
    copyImage: rec('copyImage'),
    removeImages: rec('removeImages'),
  };
  return { deps, calls, names: () => calls.map((c) => c[0]) };
}

describe('doc helpers', () => {
  test('embedIds walks nested content; remapEmbeds swaps ids without touching the original', () => {
    assert.deepEqual(embedIds(DOC), ['b1', 'b2', 'other', 'gone']);
    const out = remapEmbeds(DOC, new Map([['b1', 'x1'], ['b2', 'x2']]));
    assert.deepEqual(embedIds(out), ['x1', 'x2', 'other', 'gone']);
    assert.equal(DOC.content[1].attrs.blockId, 'b1', 'source doc unchanged');
    assert.equal(out.content[0].content[0].text, 'Heaps');
  });

  test('imageCopyPath is scoped under the new note and keeps the extension', () => {
    assert.match(imageCopyPath('copy1', 'src/abc_1.PNG', () => 0.5), /^copy1\/[a-z0-9]+_\d+\.PNG$/);
    assert.match(imageCopyPath('copy1', 'weird', () => 0.5), /^copy1\/[a-z0-9]+_\d+$/);
  });
});

describe('copyNote', () => {
  test('clones each embedded row (own or fetched), gives the image its own file, remaps the doc', async () => {
    const f = fakeApi();
    const note = await copyNote(f.deps, 'src', 'nbX', 'Heaps');
    assert.equal(note.id, 'copy1');
    assert.deepEqual(f.calls.find((c) => c[0] === 'createNote').slice(1), ['nbX', 'Heaps'], 'only notebook and title: no public/pin/review copied');
    const blocks = f.calls.filter((c) => c[0] === 'createBlock');
    assert.deepEqual(blocks.map((c) => [c[1], c[2]]), [['copy1', 'code'], ['copy1', 'image'], ['copy1', 'diagram']], 'the unused row is not copied');
    assert.equal(blocks[0][5], 'python');
    const [, from, to] = f.calls.find((c) => c[0] === 'copyImage');
    assert.equal(from, 'src/cat.png');
    assert.ok(to.startsWith('copy1/'));
    assert.deepEqual(blocks[1][4], { path: to, caption: 'c' });
    const [, id, doc] = f.calls.find((c) => c[0] === 'updateNoteDoc');
    assert.equal(id, 'copy1');
    assert.deepEqual(embedIds(doc), ['nb1', 'nb2', 'nb3', 'gone'], 'a row that is gone stays missing, as in the original');
    assert.equal(f.names().includes('deleteNote'), false);
  });

  test('a legacy note (no doc) clones every row in order_index order and saves no doc', async () => {
    const rows = [
      { id: 't2', type: 'text', order_index: 2, content: { html: 'b' } },
      { id: 't1', type: 'text', order_index: 1, content: { html: 'a' } },
      { id: 'i1', type: 'image', order_index: 3, content: { url: 'https://x/object/public/note-images/old.png' } },
    ];
    const f = fakeApi({ doc: null, rows });
    await copyNote(f.deps, 'src', 'nbX', 'Old');
    assert.deepEqual(f.calls.filter((c) => c[0] === 'createBlock').map((c) => c[4]), [{ html: 'a' }, { html: 'b' }, { url: 'https://x/object/public/note-images/old.png' }]);
    assert.equal(f.names().includes('copyImage'), false, 'a url-only legacy image keeps its url');
    assert.equal(f.names().includes('updateNoteDoc'), false);
  });

  test('a failure part-way removes the new image files, then the note; never deleteNoteForever', async () => {
    const f = fakeApi({ fail: (name, a) => name === 'createBlock' && a[1] === 'diagram' });
    await assert.rejects(copyNote(f.deps, 'src', 'nbX', 'Heaps'), /createBlock failed/);
    const names = f.names();
    const copied = f.calls.find((c) => c[0] === 'copyImage')[2];
    assert.deepEqual(f.calls.find((c) => c[0] === 'removeImages'), ['removeImages', [copied]]);
    assert.ok(names.indexOf('removeImages') < names.indexOf('deleteNote'), 'files go while the note still owns them');
    assert.deepEqual(f.calls.find((c) => c[0] === 'deleteNote'), ['deleteNote', 'copy1']);
    assert.equal(names.includes('deleteNoteForever'), false);
    assert.equal(names.includes('updateNoteDoc'), false);
  });

  test('a failure before the copy exists deletes nothing; a failed image copy still rolls back', async () => {
    let f = fakeApi({ fail: 'createNote' });
    await assert.rejects(copyNote(f.deps, 'src', 'nbX', 'Heaps'));
    assert.equal(f.names().some((n) => n.startsWith('delete') || n === 'removeImages'), false);
    f = fakeApi({ fail: 'copyImage' });
    await assert.rejects(copyNote(f.deps, 'src', 'nbX', 'Heaps'));
    assert.equal(f.names().includes('removeImages'), false, 'no new file was made');
    assert.deepEqual(f.calls.at(-1), ['deleteNote', 'copy1']);
  });
});

describe('noteFill', () => {
  test('text beyond a title line, embeds and rows; no text in the result', () => {
    const docText = (d) => (d?.text ?? '');
    const fill = noteFill([
      { id: 'a', title: 'Heaps', doc: { text: 'Heaps\n' } },
      { id: 'b', title: 'Tries', doc: { text: 'Tries\nprefix trees' } },
      { id: 'c', title: 'Code', doc: { type: 'doc', content: [{ type: 'codeEmbed', attrs: { blockId: 'x' } }] } },
    ], [{ note_id: 'c' }], docText);
    assert.deepEqual(fill.get('a'), { chars: 0, embeds: 0, hasBlocks: false });
    assert.deepEqual(fill.get('b'), { chars: 12, embeds: 0, hasBlocks: false });
    assert.deepEqual(fill.get('c'), { chars: 0, embeds: 1, hasBlocks: true });
  });
});
