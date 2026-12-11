import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { shortcutLabel } from './contextMenuUtils';

/**
 * Every keyboard shortcut in the app, on one searchable sheet. Opens with
 * "?" (anywhere you're not typing), from the command palette, or from the
 * navigator. Each entry here is a shortcut that really exists in the code.
 */
const GROUPS = [
  {
    name: 'Anywhere',
    items: [
      ['Mod+K', 'Jump to a note, notebook or action'],
      ['Mod+J', 'Open or close Spaxe AI'],
      ['?', 'Show this list of shortcuts'],
      ['Esc', 'Close a menu, dialog or panel'],
      ['Shift+F10', 'Right-click menu of what has focus (Windows, Linux)'],
    ],
  },
  {
    name: 'Writing',
    items: [
      ['/', 'Insert a block (code, diagram, image…)'],
      ['[[', 'Link to another note'],
      ['Mod+B', 'Bold'],
      ['Mod+I', 'Italic'],
      ['Mod+U', 'Underline'],
      ['Mod+E', 'Inline code'],
      ['Mod+Alt+1', 'Heading 1 (2, 3 for smaller)'],
      ['Mod+Alt+0', 'Normal text'],
      ['Mod+Shift+8', 'Bullet list'],
      ['Mod+Shift+7', 'Numbered list'],
      ['Mod+Shift+B', 'Quote'],
      ['Mod+Shift+.', 'Bigger text'],
      ['Mod+Shift+,', 'Smaller text'],
      ['Mod+Shift+L', 'Align left'],
      ['Mod+Shift+E', 'Align centre'],
      ['Mod+Shift+R', 'Align right'],
      ['Mod+Shift+J', 'Justify'],
      ['Shift+Enter', 'Line break without a new paragraph'],
      ['Mod+Z', 'Undo'],
      ['Mod+Shift+Z', 'Redo'],
    ],
  },
  {
    name: 'Code blocks',
    items: [
      ['Mod+Enter', 'Run the code (or show the preview)'],
      ['Mod+/', 'Comment or uncomment lines'],
      ['Mod+F', 'Find'],
      ['Shift+Alt+F', 'Format (JavaScript, HTML, CSS)'],
      ['Mod+F2', 'Change every occurrence'],
    ],
  },
  {
    name: 'Diagrams',
    items: [
      ['→', 'Next step'],
      ['←', 'Previous step'],
      ['Home', 'First step'],
      ['End', 'Last step'],
      ['Space', 'Play or pause the steps'],
    ],
  },
  {
    name: 'Freestyle drawing',
    items: [
      ['Mod+A', 'Select everything'],
      ['Shift+Click', 'Add to or take out of the selection'],
      ['Mod+C', 'Copy'],
      ['Mod+X', 'Cut'],
      ['Mod+V', 'Paste'],
      ['Mod+D', 'Duplicate'],
      ['Mod+G', 'Group'],
      ['Mod+Shift+G', 'Ungroup'],
      ['Enter', 'Edit the selected text'],
      ['Tab', 'While editing a cell: the next cell'],
      ['Delete', 'Delete the selection'],
      ['Arrows', 'Nudge (Shift = further)'],
      ['+', 'Make the selection bigger'],
      ['-', 'Make the selection smaller'],
      ['Mod+Z', 'Undo'],
      ['Mod+Shift+Z', 'Redo'],
    ],
  },
  {
    name: 'Graph',
    items: [
      ['Click', 'Open a note'],
      ['Shift+Drag', 'Draw a link from one note to another'],
      ['Scroll', 'Zoom'],
      ['+', 'Zoom in'],
      ['-', 'Zoom out'],
      ['Arrows', 'Pan (Shift = faster)'],
      ['0', 'Fit everything on screen'],
    ],
  },
];

function Keys({ combo }) {
  // "Shift+Click" / "Arrows" are words, not keys to symbolise
  const label = /Click|Drag|Scroll|Arrows/.test(combo) ? combo.replace('+', ' + ') : shortcutLabel(combo);
  return (
    <kbd className="whitespace-nowrap rounded border border-divider-strong bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink">
      {label}
    </kbd>
  );
}

export default function ShortcutsSheet({ open, onClose }) {
  const [query, setQuery] = useState('');
  const [wasOpen, setWasOpen] = useState(open);
  const dialogRef = useRef(null);
  const inputRef = useRef(null);

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setQuery('');
  }

  useEffect(() => {
    if (!open) return undefined;
    const prev = document.activeElement;
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    return () => { clearTimeout(t); if (prev instanceof HTMLElement) prev.focus({ preventScroll: true }); };
  }, [open]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return GROUPS;
    return GROUPS
      .map((g) => ({ ...g, items: g.items.filter(([k, d]) => d.toLowerCase().includes(q) || k.toLowerCase().includes(q) || g.name.toLowerCase().includes(q)) }))
      .filter((g) => g.items.length);
  }, [query]);

  if (!open) return null;

  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.key !== 'Tab') return;
    // keep focus inside the dialog
    const focusables = dialogRef.current?.querySelectorAll('input, button');
    if (!focusables?.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  return (
    <div
      className="fixed inset-0 z-[150] flex items-start justify-center bg-ink/40 px-4 pt-[8vh]"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        onKeyDown={onKeyDown}
        className="flex max-h-[84vh] w-full max-w-3xl flex-col border border-divider-strong bg-paper shadow-2xl"
      >
        <div className="flex shrink-0 items-center gap-3 border-b border-divider px-5 py-3.5">
          <h2 id="shortcuts-title" className="text-[15px] font-semibold text-ink">Keyboard shortcuts</h2>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search shortcuts…"
            aria-label="Search shortcuts"
            className="ml-auto w-48 border border-divider bg-surface px-2.5 py-1.5 text-[13px] text-ink outline-none placeholder:text-ink-muted focus:border-accent"
          />
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-ink-muted hover:text-ink">
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {groups.length === 0 && <p className="py-8 text-center text-[13px] text-ink-muted">No shortcut matches “{query}”.</p>}
          <div className="columns-1 gap-8 md:columns-2">
            {groups.map((g) => (
              <section key={g.name} className="mb-6 break-inside-avoid">
                <h3 className="label mb-2">{g.name}</h3>
                <dl className="divide-y divide-divider">
                  {g.items.map(([combo, desc]) => (
                    <div key={combo + desc} className="flex items-center justify-between gap-4 py-1.5">
                      <dt className="text-[13px] text-ink-soft">{desc}</dt>
                      <dd className="shrink-0"><Keys combo={combo} /></dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
        <p className="shrink-0 border-t border-divider px-5 py-2.5 text-[11px] text-ink-muted">
          Press <Keys combo="?" /> any time you’re not typing to open this list.
        </p>
      </div>
    </div>
  );
}
