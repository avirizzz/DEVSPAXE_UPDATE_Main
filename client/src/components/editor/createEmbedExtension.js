import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import EmbedView from './EmbedNodeView';

/**
 * DOM events ProseMirror should handle inside an embed. Embeds are interactive apps, so by default ProseMirror would
 * turn canvas clicks into node selections and swallow image pastes. Everything is kept away from it except the drag
 * handle and drag/drop events (unless the target sets `data-own-drop`).
 */
function stopEvent({ event }) {
  const target = event.target;
  const el = target instanceof Element ? target : target?.parentElement;
  if (el?.closest('[data-drag-handle]')) return false;
  if (event.type.startsWith('drag') || event.type === 'drop') {
    return !!el?.closest('[data-own-drop]');
  }
  return true;
}

// `resizable`: 'both' (width + height handles), 'width', or 'none'.
export function createEmbedExtension({ name, Component, label, needsAllBlocks = false, resizable = 'both' }) {
  return Node.create({
    name,
    group: 'block',
    atom: true,
    draggable: true,
    selectable: true,

    addAttributes() {
      // Explicit data-attribute round trip so copy/paste (which goes through
      // HTML on the clipboard) carries the block reference reliably.
      return {
        blockId: {
          default: null,
          parseHTML: (el) => el.getAttribute('data-block-id'),
          renderHTML: (attrs) => ({ 'data-block-id': attrs.blockId }),
        },
        // Size and placement in the note, set by dragging the block's edges:
        // width as % of the text column (null = full), height of the block's
        // main area in px (null = automatic), and where a narrower block sits.
        width: {
          default: null,
          parseHTML: (el) => (el.getAttribute('data-width') ? Number(el.getAttribute('data-width')) : null),
          renderHTML: (attrs) => (attrs.width ? { 'data-width': attrs.width } : {}),
        },
        height: {
          default: null,
          parseHTML: (el) => (el.getAttribute('data-height') ? Number(el.getAttribute('data-height')) : null),
          renderHTML: (attrs) => (attrs.height ? { 'data-height': attrs.height } : {}),
        },
        align: {
          default: 'left',
          parseHTML: (el) => el.getAttribute('data-align') || 'left',
          renderHTML: (attrs) => (attrs.align && attrs.align !== 'left' ? { 'data-align': attrs.align } : {}),
        },
      };
    },

    addOptions() {
      return { Component, dataType: name, label, needsAllBlocks, resizable };
    },

    parseHTML() {
      return [{ tag: `div[data-type="${name}"]` }];
    },

    renderHTML({ HTMLAttributes }) {
      return ['div', mergeAttributes(HTMLAttributes, { 'data-type': name })];
    },

    addNodeView() {
      return ReactNodeViewRenderer(EmbedView, { stopEvent });
    },
  });
}
