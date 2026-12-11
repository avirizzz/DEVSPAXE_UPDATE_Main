import { useRef, useState } from 'react';
import { ChevronDown, AArrowDown, AArrowUp } from 'lucide-react';
import {
  FONT_SIZE_PRESETS, MIN_FONT_SIZE, MAX_FONT_SIZE,
  clampFontSize, formatFontSize, selectionFontSize, stepFontSize,
} from './FontSize';

/**
 * Word's font size box: type any size (1–400pt) and press Enter, pick one
 * from the list, or grow/shrink a step. Shows the size under the cursor,
 * and goes blank when the selection mixes sizes.
 *
 * Every button uses onMouseDown+preventDefault so clicking it doesn't take
 * focus (and the selection) away from the editor.
 */
export default function FontSizeControl({ editor, inputRef: externalRef, className = '' }) {
  const [draft, setDraft] = useState(null); // string while typing, null otherwise
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const localRef = useRef(null);
  const inputRef = externalRef || localRef;
  const wrapRef = useRef(null);

  if (!editor) return null;

  const current = selectionFontSize(editor);
  const shown = draft ?? formatFontSize(current);
  const hasCustom = editor.isActive('textStyle') && !!editor.getAttributes('textStyle').fontSize;

  const apply = (pt) => {
    // Tiptap's focus() waits a frame; focus now so the very next keystroke
    // lands in the text, not in this box.
    editor.view.focus();
    editor.chain().focus().setFontSize(pt).run();
    setDraft(null);
    setOpen(false);
    setError(false);
  };

  const commitDraft = () => {
    if (draft == null) return;
    const n = parseFloat(draft);
    if (draft.trim() === '' || !Number.isFinite(n)) {
      setDraft(null);
      return;
    }
    if (n < MIN_FONT_SIZE || n > MAX_FONT_SIZE) {
      setError(true);
      return;
    }
    apply(clampFontSize(n));
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitDraft();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setDraft(null);
      setError(false);
      setOpen(false);
      editor.commands.focus();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const base = parseFloat(draft ?? '') || current || 12;
      setDraft(String(stepFontSize(base, e.key === 'ArrowUp' ? 1 : -1)));
      setError(false);
    }
  };

  const onBlur = (e) => {
    if (wrapRef.current?.contains(e.relatedTarget)) return;
    setOpen(false);
    // Leaving the box with a valid size typed applies it, as in Word.
    if (draft != null) {
      const n = parseFloat(draft);
      if (Number.isFinite(n) && n >= MIN_FONT_SIZE && n <= MAX_FONT_SIZE) {
        editor.chain().setFontSize(clampFontSize(n)).run();
      }
      setDraft(null);
      setError(false);
    }
  };

  const keep = (fn) => (e) => { e.preventDefault(); fn(); };

  const btn = 'flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-soft transition-colors hover:bg-surface-sunk hover:text-ink';

  return (
    <div ref={wrapRef} className={`relative flex items-center gap-0.5 ${className}`} onBlur={onBlur}>
      <button type="button" className={btn} title="Shrink font (Ctrl/Cmd+Shift+<)" aria-label="Decrease font size"
        onMouseDown={keep(() => editor.chain().focus().stepFontSize(-1).run())}>
        <AArrowDown size={15} />
      </button>

      <div className={`flex h-7 items-center rounded border bg-surface ${error ? 'border-danger' : 'border-divider-strong'} focus-within:border-primary`}>
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          value={shown}
          placeholder="–"
          onChange={(e) => { setDraft(e.target.value.replace(/[^\d.]/g, '')); setError(false); }}
          onFocus={(e) => e.target.select()}
          onKeyDown={onKeyDown}
          aria-label="Font size in points"
          aria-invalid={error || undefined}
          title={error ? `Enter a size from ${MIN_FONT_SIZE} to ${MAX_FONT_SIZE}` : 'Font size (pt) — type any size and press Enter'}
          className="w-10 bg-transparent px-1.5 text-center text-xs tabular-nums text-ink outline-none"
        />
        <button type="button" className="flex h-full w-5 items-center justify-center text-ink-muted hover:text-ink"
          aria-label="Font size list" aria-haspopup="listbox" aria-expanded={open}
          onMouseDown={keep(() => setOpen((v) => !v))}>
          <ChevronDown size={12} />
        </button>
      </div>

      <button type="button" className={btn} title="Grow font (Ctrl/Cmd+Shift+>)" aria-label="Increase font size"
        onMouseDown={keep(() => editor.chain().focus().stepFontSize(1).run())}>
        <AArrowUp size={15} />
      </button>

      {open && (
        <div role="listbox" aria-label="Font sizes"
          className="absolute left-7 top-full z-50 mt-1 max-h-64 w-24 overflow-y-auto rounded-md border border-app-border-strong bg-surface-hover py-1 shadow-lg">
          {FONT_SIZE_PRESETS.map((pt) => {
            const selected = current != null && Math.abs(current - pt) < 0.01;
            return (
              <button key={pt} type="button" role="option" aria-selected={selected}
                onMouseDown={keep(() => apply(pt))}
                className={`block w-full px-3 py-1 text-left text-xs tabular-nums ${selected ? 'bg-primary/10 text-primary' : 'text-ink-soft hover:bg-surface-sunk hover:text-ink'}`}>
                {pt}
              </button>
            );
          })}
          {hasCustom && (
            <button type="button"
              onMouseDown={keep(() => { editor.chain().focus().unsetFontSize().run(); setOpen(false); setDraft(null); })}
              className="mt-1 block w-full border-t border-divider px-3 pb-1 pt-1.5 text-left text-xs text-ink-muted hover:text-ink">
              Default size
            </button>
          )}
        </div>
      )}
    </div>
  );
}
