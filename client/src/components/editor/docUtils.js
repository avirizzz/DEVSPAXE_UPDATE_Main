// Key-order-insensitive structural equality. Needed because Postgres jsonb
// normalises object key order, so a doc that round-trips through the
// database never compares equal to the editor's own JSON via
// JSON.stringify — every realtime echo of our own save would look like a
// remote change and clobber the cursor.
export function deepEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') {
    // Treat null/undefined attrs as equivalent: Tiptap emits explicit
    // nulls for unset attrs, jsonb keeps them, but some paths omit them.
    return (a ?? null) === (b ?? null);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (!deepEqual(a[k], b[k])) return false;
  return true;
}

// Every embed reference in a ProseMirror document, in document order.
export function collectEmbedRefs(pmDoc, embedTypes) {
  const refs = [];
  pmDoc.descendants((node, pos) => {
    if (embedTypes.has(node.type.name)) {
      refs.push({ id: node.attrs.blockId, type: node.type.name, pos });
      return false;
    }
    return true;
  });
  return refs;
}

// Appends a link to `target` as a new paragraph at the end of the doc
// (before a trailing empty paragraph, if there is one, so it doesn't sit
// after the caret's natural resting place).
export function addNoteLinkToDoc(doc, target) {
  const content = [...(doc?.content || [])];
  const linkParagraph = {
    type: 'paragraph',
    content: [{ type: 'internalLink', attrs: { noteId: target.id, notebookId: target.notebook_id || null, title: target.title || 'Untitled Note' } }],
  };
  const last = content[content.length - 1];
  const lastIsEmpty = last?.type === 'paragraph' && !(last.content?.length);
  if (lastIsEmpty) content.splice(content.length - 1, 0, linkParagraph);
  else content.push(linkParagraph);
  return { ...doc, type: 'doc', content };
}

// Removes every link to `targetId`, dropping paragraphs that only held it.
export function removeNoteLinksFromDoc(doc, targetId) {
  let removed = 0;
  const strip = (node) => {
    if (!node?.content) return node;
    const content = [];
    for (const child of node.content) {
      if (child.type === 'internalLink' && child.attrs?.noteId === targetId) { removed++; continue; }
      const next = strip(child);
      // A container emptied by the removal (a paragraph that only held the
      // link, then the list item / list wrapping it) goes too — an empty
      // listItem or list isn't valid in the schema.
      const emptiedByRemoval = child.content?.length && !next.content?.length;
      if (!emptiedByRemoval) content.push(next);
    }
    return { ...node, content };
  };
  const next = strip(doc);
  if (!next.content?.length) next.content = [{ type: 'paragraph' }];
  return { doc: next, removed };
}
