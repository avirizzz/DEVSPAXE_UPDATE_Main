import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

/**
 * If the document's last top-level node can't hold a text cursor (every
 * embed type is a leaf node — no content model at all), there's nowhere
 * for the selection to go past it: clicking at the end lands a
 * NodeSelection on the embed instead of a text cursor, and the next
 * keystroke replaces the embed instead of adding text after it. This
 * keeps the doc always ending in a real text block, self-healing on
 * every load (including notes the migration script produced before this
 * existed, whose doc could legitimately end in an embed) — no need to
 * re-run the migration for notes already affected.
 */
export const TrailingParagraph = Extension.create({
  name: 'trailingParagraph',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('trailingParagraph'),
        appendTransaction: (transactions, oldState, newState) => {
          const { doc, schema } = newState;
          const lastNode = doc.lastChild;
          const paragraphType = schema.nodes.paragraph;
          if (!lastNode || !paragraphType || !lastNode.isLeaf) return null;
          return newState.tr.insert(doc.content.size, paragraphType.create());
        },
      }),
    ];
  },
});
