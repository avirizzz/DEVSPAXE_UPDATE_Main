import { forwardRef, useEffect, useImperativeHandle, useState } from 'react';

const NoteLinkMenu = forwardRef(function NoteLinkMenu({ items, command }, ref) {
  const [selected, setSelected] = useState(0);

  useEffect(() => setSelected(0), [items]);

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (event.key === 'ArrowDown') {
        setSelected((i) => (i + 1) % items.length);
        return true;
      }
      if (event.key === 'ArrowUp') {
        setSelected((i) => (i - 1 + items.length) % items.length);
        return true;
      }
      if (event.key === 'Enter') {
        if (items[selected]) command(items[selected]);
        return true;
      }
      return false;
    },
  }));

  if (items.length === 0) {
    return (
      <div className="bg-surface border border-divider-strong rounded-xl shadow-2xl p-3 min-w-[220px]">
        <p className="text-xs text-ink-muted">No matching notes</p>
      </div>
    );
  }

  return (
    <div className="bg-surface border border-divider-strong rounded-xl shadow-2xl py-1 min-w-[220px] max-h-[200px] overflow-y-auto">
      <div className="px-3 py-1.5 text-[9px] text-ink-muted uppercase tracking-wider font-bold">Link to note</div>
      {items.map((note, i) => (
        <button
          key={note.id}
          onMouseDown={(e) => { e.preventDefault(); command(note); }}
          className={`w-full text-left px-3 py-2 text-xs flex items-center gap-2 transition-colors ${
            i === selected ? 'bg-primary/10 text-primary' : 'text-ink-soft hover:bg-surface-sunk'
          }`}
        >
          <span className="text-ink-muted">📎</span>
          <span className="truncate">{note.title || 'Untitled Note'}</span>
        </button>
      ))}
    </div>
  );
});

export default NoteLinkMenu;
