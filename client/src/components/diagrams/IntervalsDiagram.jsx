import { Trash2 } from 'lucide-react';
import { useDiagram } from './context';
import { ToolButton, Toolbar, Footnote } from './common';
import { INTERVAL_COLORS } from './templates';

export function IntervalsDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const intervals = data.intervals || [];
  const minVal = Number(data.minVal ?? 0);
  const maxVal = Math.max(minVal + 1, Number(data.maxVal ?? 10));
  const range = maxVal - minVal;
  const pct = (v) => `${Math.max(0, Math.min(100, ((v - minVal) / range) * 100))}%`;
  const ticks = Math.min(range, 12);

  const patchInterval = (i, patch) => updateData({ intervals: intervals.map((iv, j) => (j === i ? { ...iv, ...patch } : iv)) });
  const add = () => updateData({
    intervals: [...intervals, {
      start: minVal, end: Math.min(maxVal, minVal + 2),
      label: String.fromCharCode(65 + (intervals.length % 26)),
      color: INTERVAL_COLORS[intervals.length % INTERVAL_COLORS.length],
    }],
  });

  return (
    <div className="flex w-full max-w-xl flex-col gap-3">
      <Toolbar>
        <ToolButton onClick={add}>+ Interval</ToolButton>
        <ToolButton onClick={() => updateData({ intervals: [...intervals].sort((a, b) => a.start - b.start) })} disabled={intervals.length < 2}>Sort by start</ToolButton>
        <label className="flex items-center gap-1 text-[11px] text-ink-muted">
          axis
          <input type="number" aria-label="Axis start" value={minVal} onChange={(e) => updateData({ minVal: Number(e.target.value) })} className="w-12 rounded border border-divider bg-surface px-1 text-center font-mono text-ink outline-none" />
          to
          <input type="number" aria-label="Axis end" value={maxVal} onChange={(e) => updateData({ maxVal: Number(e.target.value) })} className="w-12 rounded border border-divider bg-surface px-1 text-center font-mono text-ink outline-none" />
        </label>
      </Toolbar>

      <div className="relative px-2">
        <div className="relative h-5">
          {Array.from({ length: ticks + 1 }, (_, i) => {
            const v = minVal + (range * i) / ticks;
            return (
              <span key={i} className="absolute -translate-x-1/2 font-mono text-[10px] text-ink-muted" style={{ left: pct(v) }}>
                {Number.isInteger(v) ? v : v.toFixed(1)}
              </span>
            );
          })}
        </div>
        <div className="h-px bg-divider-strong" />
        <div className="mt-2 flex min-h-[56px] flex-col gap-1.5 rounded-lg border border-divider bg-surface-sunk/50 px-0 py-2">
          {intervals.length === 0 && <p className="py-3 text-center text-[11px] text-ink-muted">No intervals yet</p>}
          {intervals.map((iv, i) => {
            const start = Number(iv.start), end = Number(iv.end);
            const left = pct(Math.min(start, end));
            const width = `max(18px, calc(${pct(Math.max(start, end))} - ${left}))`;
            return (
              <div key={i} className={`group relative h-7 ${iv.dim ? 'opacity-35' : ''}`}>
                <div
                  className="absolute flex h-full items-center justify-between gap-1 overflow-hidden rounded-md px-2 text-white shadow-sm"
                  style={{ left, width, backgroundColor: iv.color || INTERVAL_COLORS[0] }}
                  title={`${iv.label}: [${start}, ${end}]`}
                >
                  <span className="truncate text-[11px] font-bold drop-shadow">{iv.label}</span>
                  <span className="shrink-0 font-mono text-[10px] opacity-85">{start}–{end}</span>
                </div>
                {!readOnly && (
                  <div className="absolute right-1 top-0 z-10 flex items-center gap-1 rounded-md border border-divider-strong bg-paper px-1.5 py-0.5 opacity-0 shadow transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                    <input aria-label={`${iv.label} label`} value={iv.label} onChange={(e) => patchInterval(i, { label: e.target.value })} className="w-8 bg-transparent text-center text-[11px] text-ink outline-none" />
                    <input aria-label={`${iv.label} start`} type="number" value={iv.start} onChange={(e) => patchInterval(i, { start: Number(e.target.value) })} className="w-10 bg-transparent text-center font-mono text-[11px] text-ink outline-none" />
                    <span className="text-[10px] text-ink-muted">→</span>
                    <input aria-label={`${iv.label} end`} type="number" value={iv.end} onChange={(e) => patchInterval(i, { end: Number(e.target.value) })} className="w-10 bg-transparent text-center font-mono text-[11px] text-ink outline-none" />
                    <input aria-label={`${iv.label} colour`} type="color" value={iv.color || INTERVAL_COLORS[0]} onChange={(e) => patchInterval(i, { color: e.target.value })} className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0" />
                    <button type="button" aria-label={`Remove ${iv.label}`} onClick={() => updateData({ intervals: intervals.filter((_, j) => j !== i) })} className="text-ink-muted hover:text-danger"><Trash2 size={11} /></button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <Footnote>{intervals.length} interval{intervals.length === 1 ? '' : 's'}{!readOnly ? ' · hover one to edit' : ''}</Footnote>
    </div>
  );
}
