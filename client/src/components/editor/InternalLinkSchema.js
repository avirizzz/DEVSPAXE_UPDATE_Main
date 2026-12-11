import { Node, mergeAttributes } from '@tiptap/core';

/**
 * Schema only — no NodeView, no React import. Used both by the live
 * editor (InternalLinkNode.js extends this with a NodeView) and by the
 * one-time migration script (scripts/migrate-notes-to-doc.mjs), which
 * runs in plain Node and must stay free of JSX/React so it doesn't need
 * a build step to execute.
 */
export const InternalLinkSchema = Node.create({
  name: 'internalLink',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      noteId: { default: null },
      notebookId: { default: null },
      title: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span.internal-link',
        getAttrs: (el) => ({
          noteId: el.getAttribute('data-note-id'),
          notebookId: el.getAttribute('data-notebook-id'),
          title: (el.textContent || '').replace(/^📎\s*/, ''),
        }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        class: 'internal-link',
        'data-note-id': node.attrs.noteId,
        'data-notebook-id': node.attrs.notebookId,
        contenteditable: 'false',
      }),
      `📎 ${node.attrs.title}`,
    ];
  },
});
