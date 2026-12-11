// Copying a note, and how full each note is. Pure: the api is handed in
// (api.js wires Supabase), so this module imports in Node.
//
// A note's body is its doc; every embed in it (code, image, diagram, ...)
// points at its own row in `blocks` by attrs.blockId, and an image row's
// content.path names a file in the note-images bucket. A copy clones every
// row its doc embeds and gives each image its own file, so the two notes
// never share a row or a file: deleting one (or its clean-up of unused rows)
// can't take the other's with it. A legacy note (no doc yet) is all rows: each
// is cloned, in order, and the copy builds its doc from them when opened.

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const EMBED = /Embed$/; // codeEmbed, imageEmbed, ... (legacyDoc.js EMBED_NODE_NAME)
const isEmbed = (node) => isObj(node) && typeof node.type === 'string' && EMBED.test(node.type) && node.attrs?.blockId != null && node.attrs.blockId !== '';

// Same test as legacyDoc.isRealDoc (that module pulls in Tiptap).
const isRealDoc = (doc) => isObj(doc) && doc.type === 'doc' && Array.isArray(doc.content) && doc.content.length > 0;

function walk(node, visit) {
  if (!isObj(node)) return;
  if (isEmbed(node)) { visit(node); return; }
  if (Array.isArray(node.content)) node.content.forEach((child) => walk(child, visit));
}

/** The blockIds a doc embeds, in document order, each once. */
export function embedIds(doc) {
  const seen = new Set();
  const out = [];
  walk(doc, (node) => {
    const id = String(node.attrs.blockId);
    if (!seen.has(id)) { seen.add(id); out.push(node.attrs.blockId); }
  });
  return out;
}

/** A copy of `doc` with each embed's blockId swapped through `idMap` (String(old) → new); ids not in it stay. */
export function remapEmbeds(doc, idMap) {
  const copy = JSON.parse(JSON.stringify(doc));
  walk(copy, (node) => {
    const next = idMap.get(String(node.attrs.blockId));
    if (next != null) node.attrs = { ...node.attrs, blockId: next };
  });
  return copy;
}

/** A new file path for an image copied into note `noteId`, scoped under it like ImageBlock's uploads. */
export function imageCopyPath(noteId, fromPath, rand = Math.random) {
  const name = String(fromPath).split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).replace(/[^A-Za-z0-9]/g, '').slice(0, 10) : '';
  return `${noteId}/${rand().toString(36).slice(2, 12)}_${Date.now()}${ext ? `.${ext}` : ''}`;
}

/**
 * Copy note `sourceId` into notebook `notebookId`, titled `title`.
 * deps: { getNoteMeta, getBlocks, getBlock, createNote, createBlock,
 * updateNoteDoc, deleteNote, copyImage(from, to), removeImages(paths) }.
 * → the new note's row. The copy is a fresh note: never public, pinned, in
 * review or shared. On any failure the half-made copy is taken away (its new
 * image files first, while the note still owns them, then the note, whose
 * rows go with it; never a delete-forever of anything else) and the error is
 * thrown.
 */
export async function copyNote(deps, sourceId, notebookId, title) {
  const src = await deps.getNoteMeta(sourceId);
  if (!src?.id) throw new Error('the note to copy was not found');
  const loaded = await deps.getBlocks(sourceId);
  const rows = Array.isArray(loaded) ? loaded : [];
  const note = await deps.createNote(notebookId, title);
  if (!note?.id) throw new Error('the copy could not be created');
  const newPaths = [];

  const cloneRow = async (row) => {
    let content = isObj(row.content) ? JSON.parse(JSON.stringify(row.content)) : {};
    // An image with only a legacy public url (no path) keeps it: nothing deletes files by url.
    if (row.type === 'image' && typeof content.path === 'string' && content.path) {
      const to = imageCopyPath(note.id, content.path);
      await deps.copyImage(content.path, to);
      newPaths.push(to);
      content = { ...content, path: to };
      delete content.url;
    }
    const clone = await deps.createBlock(note.id, row.type, row.order_index ?? 0, content, row.language ?? null);
    if (!clone?.id) throw new Error('a block could not be copied');
    return clone;
  };

  try {
    if (isRealDoc(src.doc)) {
      const own = new Map(rows.map((r) => [String(r.id), r]));
      const idMap = new Map();
      for (const id of embedIds(src.doc)) {
        // a row from another note (pasted across, not yet reconciled) is fetched; one that is gone stays missing
        const row = own.get(String(id)) ?? (await deps.getBlock(id));
        if (row) idMap.set(String(id), (await cloneRow(row)).id);
      }
      await deps.updateNoteDoc(note.id, remapEmbeds(src.doc, idMap));
    } else {
      for (const row of [...rows].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))) await cloneRow(row);
    }
    return note;
  } catch (err) {
    if (newPaths.length) {
      try { await deps.removeImages(newPaths); } catch { /* best effort: the note goes next either way */ }
    }
    try { await deps.deleteNote(note.id); } catch { /* best effort */ }
    throw err;
  }
}

/**
 * How full each note is, worked out here from its doc and its rows (no text
 * leaves this function). docText turns a doc into plain text (api.docText).
 * → Map(noteId → { chars, embeds, hasBlocks }); chars leaves out a first line
 * that only repeats the title.
 */
export function noteFill(notes, blockRows, docText) {
  const withBlocks = new Set((Array.isArray(blockRows) ? blockRows : []).map((b) => String(b?.note_id)));
  const out = new Map();
  for (const n of Array.isArray(notes) ? notes : []) {
    if (!n?.id) continue;
    const lines = String(docText(n.doc) ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines[0] && lines[0].toLowerCase() === String(n.title ?? '').trim().toLowerCase()) lines.shift();
    out.set(String(n.id), { chars: lines.join(' ').length, embeds: embedIds(n.doc).length, hasBlocks: withBlocks.has(String(n.id)) });
  }
  return out;
}
