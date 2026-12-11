import { useDiagram } from './context';
import { DOT } from './tones';

export function EditableCell({ value, onChange, label, className = '', minWidth = 28, numeric = false, fill = false }) {
  const { readOnly } = useDiagram();
  const text = value === '' || value == null ? '' : String(value);
  // `fill`: size to the parent (fixed-size tree nodes) instead of growing with the text.
  const width = fill ? '100%' : Math.max(minWidth, text.length * 8 + 14);
  if (readOnly) {
    return (
      <span className={`inline-block truncate text-center font-mono text-xs text-ink ${className}`} style={fill ? { width } : { minWidth: width }}>
        {text || '·'}
      </span>
    );
  }
  return (
    <input
      aria-label={label}
      inputMode={numeric ? 'decimal' : undefined}
      className={`bg-transparent text-center font-mono text-xs text-ink outline-none placeholder:text-ink-muted focus:rounded focus:bg-paper/60 focus:ring-1 focus:ring-primary/40 ${className}`}
      style={{ width }}
      value={text}
      onChange={(e) => onChange(e.target.value)}
      placeholder="·"
    />
  );
}

export function ToolButton({ onClick, children, title, tone = 'default', disabled, active }) {
  const { readOnly } = useDiagram();
  if (readOnly) return null;
  const tones = {
    default: 'text-ink-soft hover:text-ink',
    accent: 'text-primary',
    danger: 'text-ink-soft hover:text-danger',
  };
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      disabled={disabled}
      aria-pressed={active ?? undefined}
      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        active ? 'border-primary/50 bg-primary/15 text-primary' : `border-divider bg-surface hover:border-divider-strong ${tones[tone]}`
      }`}
    >
      {children}
    </button>
  );
}

export function Toolbar({ children }) {
  const { readOnly } = useDiagram();
  if (readOnly) return null;
  return <div className="flex flex-wrap items-center justify-center gap-1.5">{children}</div>;
}

export function Legend({ items }) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-ink-muted">
      {items.map(([tone, label]) => (
        <span key={label} className="flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-sm ${DOT[tone]}`} aria-hidden="true" />
          {label}
        </span>
      ))}
    </div>
  );
}

export function Footnote({ children }) {
  return <div className="text-center font-mono text-[11px] text-ink-muted">{children}</div>;
}

// Horizontally scrollable stage for anything that can outgrow the note width.
export function Stage({ children, className = '' }) {
  return (
    <div className="w-full overflow-x-auto">
      <div className={`mx-auto w-max px-2 py-3 ${className}`}>{children}</div>
    </div>
  );
}
