import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { findCodeWords } from './codeWordTokens';
import { getNotePrefs, subscribeNotePrefs } from '../../lib/notePrefs';

/**
 * Colours the code inside ordinary note text (see codeWordTokens.js for what
 * counts). Decorations only: the saved document never changes, and turning
 * it off in Settings or the rail takes the colour away everywhere at once.
 *
 * Skipped: code blocks, text already marked as `code`, and links.
 */
export const codeWordsKey = new PluginKey('codeWords');

const OBJECT = '￼'; // one character for each inline node (a [[link]]), so offsets stay positions

// Paragraphs that haven't changed are the same node object, so their words
// are found once — until the settings (mode, your word lists) change.
let cache = new WeakMap();
let options = null;
let optionsKey = '';
function currentOptions() {
  const p = getNotePrefs();
  const key = JSON.stringify([p.codeWordsMode, p.codeWordsAlways, p.codeWordsNever]);
  if (key !== optionsKey) {
    optionsKey = key;
    options = { mode: p.codeWordsMode, always: p.codeWordsAlways, never: p.codeWordsNever };
    cache = new WeakMap();
  }
  return options;
}

function wordsIn(block) {
  let found = cache.get(block);
  if (found) return found;
  let text = '';
  const skip = [];
  block.forEach((child) => {
    const start = text.length;
    text += child.isText ? child.text : OBJECT;
    if (!child.isText || child.marks.some((m) => m.type.name === 'code' || m.type.name === 'link')) skip.push([start, text.length]);
  });
  found = findCodeWords(text, currentOptions()).filter((w) => !skip.some(([a, b]) => w.from < b && w.to > a));
  cache.set(block, found);
  return found;
}

function build(doc) {
  const decorations = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.code) return false;
    if (!node.isTextblock) return true;
    for (const w of wordsIn(node)) {
      decorations.push(Decoration.inline(pos + 1 + w.from, pos + 1 + w.to, w.tip ? { class: `cw cw-${w.kind}`, title: w.tip } : { class: `cw cw-${w.kind}` }));
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

export const CodeWords = Extension.create({
  name: 'codeWords',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: codeWordsKey,
        state: {
          init: (_, state) => {
            const on = getNotePrefs().codeWords;
            return { on, set: on ? build(state.doc) : DecorationSet.empty };
          },
          apply(tr, prev, _old, state) {
            const meta = tr.getMeta(codeWordsKey);
            const on = meta ? meta.on : prev.on;
            if (!on) return prev.on ? { on, set: DecorationSet.empty } : prev;
            if (meta || tr.docChanged || !prev.on) return { on, set: build(state.doc) };
            return prev;
          },
        },
        props: {
          decorations: (state) => codeWordsKey.getState(state).set,
        },
        // Settings, the rail and the selection menu change the preferences; every open editor follows.
        view: (view) => {
          let seen = optionsKey;
          const unsubscribe = subscribeNotePrefs(() => {
            if (view.isDestroyed) return;
            const on = getNotePrefs().codeWords;
            currentOptions();
            if (codeWordsKey.getState(view.state)?.on !== on || seen !== optionsKey) {
              seen = optionsKey;
              view.dispatch(view.state.tr.setMeta(codeWordsKey, { on }));
            }
          });
          return { destroy: unsubscribe };
        },
      }),
    ];
  },
});
