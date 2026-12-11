import { Highlighter } from 'lucide-react';
import { useNotePrefs, alwaysHighlight, neverHighlight, resetHighlight } from '../../lib/notePrefs';
import { codeWordsKey } from './CodeWordsExtension';

const MAX = 40;
const has = (list, w) => list.some((x) => x.toLowerCase() === w.toLowerCase());

/**
 * In the selection menu: make the selected word or phrase one of "your"
 * code words (highlighted in every note), or stop one being highlighted.
 * Only for a short selection inside one paragraph.
 */
export default function CodeWordButton({ editor }) {
  const prefs = useNotePrefs();
  const { from, to, $from, $to } = editor.state.selection;
  if (from === to || $from.parent !== $to.parent || $from.parent.type.spec.code) return null;
  const word = editor.state.doc.textBetween(from, to, ' ').trim();
  if (!word || word.length > MAX || /\n/.test(word)) return null;

  const shown = `“${word.length > 18 ? `${word.slice(0, 17)}…` : word}”`;
  const highlighted = prefs.codeWords && (codeWordsKey.getState(editor.state)?.set.find(from, to).length ?? 0) > 0;
  let label, title, run, pressed = false;
  if (has(prefs.codeWordsAlways, word)) {
    label = 'My code word'; pressed = true;
    title = `${shown} is one of your code words — click to stop highlighting it`;
    run = () => resetHighlight(word);
  } else if (has(prefs.codeWordsNever, word)) {
    label = 'Highlight again';
    title = `Highlight ${shown} as code again where it's detected`;
    run = () => resetHighlight(word);
  } else if (highlighted) {
    label = "Don't highlight";
    title = `Never highlight ${shown} as code (Settings → Typing & writing undoes this)`;
    run = () => neverHighlight(word);
  } else {
    label = 'Highlight as code';
    title = `Always highlight ${shown} as code, in every note`;
    run = () => alwaysHighlight(word);
  }

  return (
    <button
      type="button"
      onMouseDown={(e) => { e.preventDefault(); run(); }}
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      className={`flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium transition-colors ${pressed ? 'text-primary bg-divider' : 'text-ink-soft hover:text-ink hover:bg-surface-sunk'}`}
    >
      <Highlighter size={13} aria-hidden="true" />
      {label}
    </button>
  );
}
