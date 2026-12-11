import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import EmbedView from './EmbedNodeView';

/**
 * Which DOM events inside an embed ProseMirror should handle.
 *
 * Embeds are full interactive apps (Monaco, a drawing canvas, dozens of
 * diagram inputs). Tiptap's default lets ProseMirror take mousedown and
 * paste inside a node view — which turns a click on the drawing canvas
 * into a node selection, and swallows an image paste meant for the image
 * block. So everything is kept away from ProseMirror, except:
 *  - the drag handle (mousedown + drag events) so blocks can be reordered;
 *  - drag/drop events generally, so dropping a dragged block anywhere still
 *    lands — unless the target opts in to its own drop handling
 *    (`data-own-drop`, e.g. the image block's file drop zone).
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
