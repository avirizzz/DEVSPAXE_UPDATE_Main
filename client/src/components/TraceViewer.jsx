import { useState, useEffect, useMemo } from 'react';
import { Play, Pause, SkipBack, SkipForward, X } from 'lucide-react';

/**
 * Plays back a trace[] (one entry per executed line: {line, func, depth,
 * locals}) against the student's own source — watch your own variables
 * move, not a canned algorithm. Mirrors DiagramBlock's playback pattern
 * (setTimeout-chained autoplay, a scrubber) but needs no persisted state:
 * a trace belongs to one run, not to the block.
 */
export default function TraceViewer({ code, trace, output, error, truncated, onClose }) {
  const [idx, setIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const lines = useMemo(() => code.split('\n'), [code]);
  const step = trace[idx] || null;
  const atEnd = idx >= trace.length - 1;

  useEffect(() => {
    if (!isPlaying) return;
    if (atEnd) {
      const timer = setTimeout(() => setIsPlaying(false), 0);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(() => setIdx((i) => Math.min(i + 1, trace.length - 1)), 450);
    return () => clearTimeout(timer);
  }, [isPlaying, idx, atEnd, trace.length]);

  if (trace.length === 0) {
    return (
      <div className="border-t border-app-border px-3 py-4 text-xs text-ink-muted">
        No lines were traced — the program may have exited immediately, or hit an error before the first line of your code ran.
        {error && <pre className="mt-2 text-danger whitespace-pre-wrap">{error}</pre>}
      </div>
    );
  }

  const localsEntries = step ? Object.entries(step.locals || {}) : [];

  return (
    <div className="border-t border-app-border rounded-b-xl overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 bg-sidebar-bg">
        <span className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">
          Trace — step {idx + 1} / {trace.length}{step?.func ? ` · ${step.func}()` : ''}
        </span>
        <button onClick={onClose} className="text-ink-muted hover:text-ink transition-colors" title="Close trace">
          <X size={13} />
        </button>
      </div>

      <div className="flex items-center gap-2 px-3 py-2 border-b border-app-border bg-surface-sunk">
        <button
          onClick={() => { setIsPlaying(false); setIdx((i) => Math.max(0, i - 1)); }}
          disabled={idx === 0}
          className="p-1 text-ink-soft hover:text-ink disabled:opacity-30 transition-colors"
          title="Step back"
        >
          <SkipBack size={13} />
        </button>
        <button
          onClick={() => setIsPlaying((p) => !p)}
          className="p-1.5 rounded bg-primary/20 text-primary hover:bg-primary/30 transition-colors"
          title={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <button
          onClick={() => { setIsPlaying(false); setIdx((i) => Math.min(trace.length - 1, i + 1)); }}
          disabled={atEnd}
          className="p-1 text-ink-soft hover:text-ink disabled:opacity-30 transition-colors"
          title="Step forward"
        >
          <SkipForward size={13} />
        </button>
        <input
          type="range"
          min={0}
          max={trace.length - 1}
          value={idx}
          onChange={(e) => { setIsPlaying(false); setIdx(Number(e.target.value)); }}
          className="axis-track flex-1"
          aria-label="Trace step"
        />
      </div>

      <div className="flex max-h-72">
        <pre className="flex-1 min-w-0 overflow-auto text-[11px] font-mono leading-[1.5] px-0 py-2 bg-surface">
          {lines.map((line, i) => {
            const lineNo = i + 1;
            const active = step && step.line === lineNo;
            return (
              <div
                key={i}
                className={`px-3 flex gap-3 ${active ? 'bg-primary/15 text-primary-text' : 'text-ink-muted'}`}
              >
                <span className="select-none w-6 text-right shrink-0 text-ink-muted">{lineNo}</span>
                <span className="whitespace-pre">{line || ' '}</span>
              </div>
            );
          })}
        </pre>

        <div className="w-56 shrink-0 border-l border-app-border overflow-y-auto bg-surface-sunk">
          <div className="px-3 py-1.5 text-[9px] font-bold text-ink-muted uppercase tracking-wider border-b border-app-border">
            Variables{step ? ` (depth ${step.depth})` : ''}
          </div>
          {localsEntries.length === 0 ? (
            <p className="px-3 py-3 text-[11px] text-ink-muted">No local variables yet.</p>
          ) : (
            <div className="divide-y divide-divider">
              {localsEntries.map(([key, value]) => (
                <div key={key} className="px-3 py-1.5">
                  <div className="text-[10px] text-primary font-mono">{key}</div>
                  <div className="text-[11px] text-ink-soft font-mono break-all">
                    {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {truncated && (
        <p className="px-3 py-1.5 text-[10px] text-amber-400 border-t border-app-border">
          Trace stopped at 2,000 steps — the program kept running past this point.
        </p>
      )}
      {(output || error) && (
        <div className="border-t border-app-border">
          <div className="px-3 py-1.5 text-[9px] font-bold text-ink-muted uppercase tracking-wider">Program output</div>
          <pre className={`px-3 py-2 text-xs font-mono max-h-24 overflow-auto ${error ? 'text-danger' : 'text-green-600 dark:text-green-400'}`}>
            {error || output}
          </pre>
        </div>
      )}
    </div>
  );
}
