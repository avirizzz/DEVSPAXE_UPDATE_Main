import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

/**
 * Keeps the doc ending in a text block. Embeds are leaf nodes, so a doc ending in one has no place for a text cursor
 * (a click selects the embed and the next keystroke replaces it); this heals it on every load.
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
