import { Node, Extension, mergeAttributes } from '@tiptap/core';
import { calloutLabel, normalizeCalloutAttrs, normalizeLedger } from '../../lib/tutor/noteStore';

/**
 * A tutor reply saved into the note: `<aside class="tutor-callout">` holding
 * ordinary blocks. The label ("Spaxe AI · Examiner · Hint L3") comes from
 * `data-label` via CSS ::before, so it's never part of the editable text and
 * renders identically in the editor, the public view and getHTML().
 */
export const TutorCallout = Node.create({
  name: 'tutorCallout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    const d = normalizeCalloutAttrs({});
    // Parsing is done once, as a whole, in parseHTML's getAttrs below; the
    // per-attribute hooks only render.
    const attr = (key, render) => ({ default: d[key], parseHTML: () => undefined, renderHTML: render });
    return {
      mode: attr('mode', (a) => ({ 'data-mode': a.mode })),
      level: attr('level', (a) => ({ 'data-level': String(a.level) })),
      problemId: attr('problemId', (a) => (a.problemId ? { 'data-problem-id': a.problemId } : {})),
      source: attr('source', (a) => ({ 'data-source': a.source })),
      fullAnswer: attr('fullAnswer', (a) => ({ 'data-full-answer': a.fullAnswer ? 'true' : 'false' })),
      model: attr('model', (a) => (a.model ? { 'data-model': a.model } : {})),
      createdAt: attr('createdAt', (a) => ({ 'data-created-at': a.createdAt })),
    };
  },

  parseHTML() {
    return [{
      tag: 'aside.tutor-callout',
      getAttrs: (el) => normalizeCalloutAttrs({
        mode: el.getAttribute('data-mode'),
        level: el.getAttribute('data-level'),
        problemId: el.getAttribute('data-problem-id'),
        source: el.getAttribute('data-source'),
        fullAnswer: el.getAttribute('data-full-answer'),
        model: el.getAttribute('data-model'),
        createdAt: el.getAttribute('data-created-at'),
      }),
    }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['aside', mergeAttributes(HTMLAttributes, { class: 'tutor-callout', 'data-label': calloutLabel(node.attrs) }), 0];
  },
});

/** The per-problem ledger, stored as the doc-level attr `tutor`. */
export const TutorLedger = Extension.create({
  name: 'tutorLedger',
  addGlobalAttributes() {
    return [{ types: ['doc'], attributes: { tutor: { default: null, rendered: false } } }];
  },
});

export const TUTOR_EXTENSIONS = [TutorCallout, TutorLedger];

/**
 * Tiptap's setContent replaces the doc's content but keeps the old doc's
 * attrs, so after loading `json` the ledger must be copied over explicitly.
 * Returns the transaction to dispatch, or null when nothing differs. It
 * doesn't emit an update (no autosave) and isn't undoable.
 */
export function restoreDocAttrsTr(state, json) {
  if (!state?.doc || !('tutor' in state.doc.attrs)) return null; // extension not registered
  const raw = json && typeof json === 'object' && json.attrs && typeof json.attrs === 'object' ? json.attrs.tutor : null;
  const want = raw == null ? null : normalizeLedger(raw);
  const have = state.doc.attrs.tutor ?? null;
  if (JSON.stringify(have) === JSON.stringify(want)) return null;
  return state.tr.setDocAttribute('tutor', want).setMeta('preventUpdate', true).setMeta('addToHistory', false);
}
