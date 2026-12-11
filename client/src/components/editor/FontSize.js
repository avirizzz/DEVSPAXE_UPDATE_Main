import { Extension } from '@tiptap/core';

/**
 * Word-style font sizes, in points. Stored as a `fontSize` attribute on the
 * textStyle mark ("14pt"), so it travels with the text through copy/paste
 * and round-trips through HTML (pasting from Word keeps its sizes too).
 */

// Word's own dropdown list.
export const FONT_SIZE_PRESETS = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];
export const MIN_FONT_SIZE = 1;
export const MAX_FONT_SIZE = 400;

export function clampFontSize(pt) {
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(pt * 2) / 2));
}

// "14pt" / "18.5px" / "1.2em" → points (em is relative to the 16px body).
export function parseFontSize(value) {
  if (value == null || value === '') return null;
  const m = String(value).trim().match(/^(\d*\.?\d+)\s*(pt|px|em|rem)?$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unit = (m[2] || 'pt').toLowerCase();
  if (unit === 'px') return n * 0.75;
  if (unit === 'em' || unit === 'rem') return n * 12;
  return n;
}

export function formatFontSize(pt) {
  if (pt == null) return '';
  return String(Math.round(pt * 2) / 2);
}

// Next size up/down the way Word's Grow/Shrink Font buttons step: along
// the preset list, then by 10 past 72.
export function stepFontSize(pt, dir) {
  if (dir > 0) {
    const next = FONT_SIZE_PRESETS.find((p) => p > pt + 0.01);
    return clampFontSize(next ?? Math.floor(pt / 10) * 10 + 10);
  }
  if (pt > 80) return clampFontSize(Math.ceil(pt / 10) * 10 - 10);
  const prev = [...FONT_SIZE_PRESETS].reverse().find((p) => p < pt - 0.01);
  return clampFontSize(prev ?? pt - 1);
}

/**
 * The size(s) of the text under the selection, in points: the mark's size
 * where one is set, otherwise whatever the block renders at (a heading's
 * size, the body size…) read from the DOM. One value → that size; several
 * → null, which the toolbar shows as blank like Word does.
 */
export function selectionFontSize(editor) {
  const { state, view } = editor;
  const { from, to, empty } = state.selection;

  const markSize = (marks) => {
    const style = marks?.find((m) => m.type.name === 'textStyle');
    return parseFontSize(style?.attrs.fontSize);
  };
  const domSize = (pos) => runDomSize(view, pos);

  if (empty) {
    const stored = markSize(state.storedMarks || state.selection.$from.marks());
    return stored ?? domSize(from);
  }

  const sizes = new Set();
  let seen = 0;
  forEachTextRun(state, from, to, (node, start) => {
    if (seen++ > 200 || sizes.size > 1) return;
    const size = markSize(node.marks) ?? domSize(start + 1);
    if (size != null) sizes.add(Math.round(size * 2) / 2);
  });
  if (sizes.size === 1) return [...sizes][0];
  if (sizes.size === 0) return domSize(from);
  return null;
}

function forEachTextRun(state, from, to, fn) {
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return true;
    const start = Math.max(pos, from);
    const end = Math.min(pos + node.nodeSize, to);
    if (end > start) fn(node, start, end);
    return false;
  });
}

// Size of a single run without a size mark of its own, from the DOM.
function runDomSize(view, pos) {
  try {
    const { node } = view.domAtPos(pos);
    const el = node.nodeType === 3 ? node.parentElement : node;
    return el ? parseFloat(getComputedStyle(el).fontSize) * 0.75 : null;
  } catch {
    return null;
  }
}

export const FontSize = Extension.create({
  name: 'fontSize',

  addGlobalAttributes() {
    return [{
      types: ['textStyle'],
      attributes: {
        fontSize: {
          default: null,
          parseHTML: (el) => {
            const pt = parseFontSize(el.style.fontSize);
            return pt ? `${clampFontSize(pt)}pt` : null;
          },
          renderHTML: (attrs) => (attrs.fontSize ? { style: `font-size: ${attrs.fontSize}` } : {}),
        },
      },
    }];
  },

  addCommands() {
    return {
      setFontSize: (pt) => ({ chain }) =>
        chain().setMark('textStyle', { fontSize: `${clampFontSize(pt)}pt` }).run(),
      unsetFontSize: () => ({ chain }) =>
        chain().setMark('textStyle', { fontSize: null }).removeEmptyTextStyle().run(),
      // Like Word, a selection mixing sizes grows/shrinks each run from its
      // own size rather than flattening everything to one.
      stepFontSize: (dir) => ({ editor, state, tr, dispatch, commands }) => {
        const type = state.schema.marks.textStyle;
        const { from, to, empty } = state.selection;
        if (empty) return commands.setFontSize(stepFontSize(selectionFontSize(editor) ?? 12, dir));
        if (dispatch) {
          forEachTextRun(state, from, to, (node, start, end) => {
            const own = node.marks.find((m) => m.type === type);
            const current = parseFontSize(own?.attrs.fontSize) ?? runDomSize(editor.view, start + 1) ?? 12;
            tr.addMark(start, end, type.create({ ...(own?.attrs || {}), fontSize: `${stepFontSize(current, dir)}pt` }));
          });
        }
        return true;
      },
    };
  },

  addKeyboardShortcuts() {
    // Word: Ctrl+Shift+> / Ctrl+Shift+< grow and shrink.
    return {
      'Mod-Shift-.': () => this.editor.commands.stepFontSize(1),
      'Mod-Shift-,': () => this.editor.commands.stepFontSize(-1),
    };
  },
});
