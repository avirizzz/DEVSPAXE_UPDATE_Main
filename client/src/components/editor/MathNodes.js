import { Node, InputRule, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import MathView from './MathView';
import { plainToLatex } from '../../lib/mathText';

/**
 * Formulas, stored as LaTeX in the note itself (no blocks row):
 *   mathInline — inside a sentence:  typing  $x^2$
 *   mathBlock  — on its own line:    typing  $$ then space, or /formula
 * Clicking one opens the visual editor (MathView → MathEditor).
 */

// Events the formula editor keeps away from ProseMirror (it has its own inputs).
const stopEvent = ({ event }) => {
  const t = event.target;
  const el = t instanceof Element ? t : t?.parentElement;
  return !!el?.closest('.math-editor');
};

const latexAttr = {
  latex: {
    default: '',
    parseHTML: (el) => el.getAttribute('data-latex') || '',
    renderHTML: (attrs) => ({ 'data-latex': attrs.latex }),
  },
};

// Opens the editor of the formula at `pos` (see MathView).
export const openMathEditor = (pos) => window.dispatchEvent(new CustomEvent('devspaxe:edit-math', { detail: pos }));

const enterOpens = (name) => ({ editor }) => {
  const { selection } = editor.state;
  if (selection.node?.type.name !== name) return false;
  openMathEditor(selection.from);
  return true;
};

export const MathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes: () => latexAttr,
  parseHTML: () => [{ tag: 'span[data-math-inline]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { 'data-math-inline': '' })],
  renderText: ({ node }) => `$${node.attrs.latex}$`,

  addNodeView() {
    return ReactNodeViewRenderer(MathView, { as: 'span', stopEvent });
  },

  addCommands() {
    return {
      // Selected text becomes the formula ("x^2 + y^2"); with nothing selected, an empty one opens for typing.
      insertInlineMath: () => ({ state, commands }) => {
        const { from, to, empty } = state.selection;
        const latex = empty ? '' : plainToLatex(state.doc.textBetween(from, to, ' '));
        const done = commands.insertContentAt({ from, to }, { type: this.name, attrs: { latex } });
        if (done && !latex) setTimeout(() => openMathEditor(from), 0);
        return done;
      },
    };
  },

  addKeyboardShortcuts() {
    return { Enter: enterOpens(this.name), 'Mod-Shift-m': () => this.editor.commands.insertInlineMath() };
  },

  addInputRules() {
    // $x^2$ — not $5 and $10: the formula can't start or end with a space
    return [
      new InputRule({
        find: /(^|[^\\$\w])\$([^\s$](?:[^$\n]*[^\s$\\])?)\$$/,
        handler: ({ state, range, match }) => {
          const start = range.from + match[1].length;
          state.tr.replaceWith(start, range.to, this.type.create({ latex: match[2] }));
        },
      }),
    ];
  },
});

export const MathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes: () => latexAttr,
  parseHTML: () => [{ tag: 'div[data-math-block]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-math-block': '' })],
  renderText: ({ node }) => `$$${node.attrs.latex}$$`,

  addNodeView() {
    return ReactNodeViewRenderer(MathView, { stopEvent });
  },

  addCommands() {
    return {
      insertMathBlock: (latex = '') => ({ state, commands }) => {
        const at = state.selection.from;
        const done = commands.insertContent([{ type: this.name, attrs: { latex } }, { type: 'paragraph' }]);
        if (done && !latex) {
          // an empty paragraph is replaced, so the formula may sit just before `at`: find it
          setTimeout(() => {
            let found = null;
            this.editor.state.doc.nodesBetween(Math.max(0, at - 2), Math.min(this.editor.state.doc.content.size, at + 2), (node, pos) => {
              if (found == null && node.type.name === this.name && !node.attrs.latex) found = pos;
            });
            if (found != null) openMathEditor(found);
          }, 0);
        }
        return done;
      },
    };
  },

  addKeyboardShortcuts() {
    return { Enter: enterOpens(this.name) };
  },

  addInputRules() {
    // $$ then a space on an empty line → a display formula, editor open
    return [
      new InputRule({
        find: /^\$\$\s$/,
        handler: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.name !== 'paragraph' || $from.parent.textContent.trim() !== '$$') return null;
          const start = $from.before();
          state.tr.replaceWith(start, $from.after(), this.type.create({ latex: '' }));
          setTimeout(() => openMathEditor(start), 0);
          return undefined;
        },
      }),
    ];
  },
});
