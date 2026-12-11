import { useEffect, useRef, useState } from 'react';

/**
 * The live clock + month calendar, carried over from the old sidebar.
 *
 * First version of this rotated the time 90° into the narrow rail at 10px in
 * the same dim color as inactive icons — unreadable by design. Mono digits
 * at normal size actually fit the 56px rail horizontally (five characters,
 * ~34px wide); no rotation needed. Full ink contrast, not icon-dim, because
 * this is content someone is meant to read, not a muted control.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export default function RailClock() {
  const [time, setTime] = useState(new Date());
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000 * 15);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const year = time.getFullYear();
  const month = time.getMonth();
  const today = time.getDate();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const grid = [];
  for (let i = 0; i < firstDay; i++) grid.push(null);
  for (let i = 1; i <= daysInMonth; i++) grid.push(i);

  // hour12:false forces a compact 24h "14:34" regardless of locale default —
  // guaranteed to fit the rail's 56px width without crowding the edges.
  const timeLabel = time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

  return (
    <div ref={rootRef} className="relative flex justify-center">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Date and time, currently ${time.toLocaleDateString()} ${timeLabel}`}
        className="mono flex h-11 w-14 flex-col items-center justify-center gap-0.5 leading-none text-rail-ink hover:text-accent"
      >
        <span className="text-[12px] font-semibold tracking-tight">{timeLabel}</span>
        <span className="text-[9px] text-rail-ink-dim">{MONTHS[month]} {today}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Calendar"
          className="absolute bottom-0 left-full z-50 ml-1 w-56 border border-divider-strong bg-paper p-3 shadow-[0_4px_24px_rgba(0,0,0,0.12)]"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[13px] text-ink" style={{ fontWeight: 600 }}>
              {MONTHS[month]} {year}
            </span>
            <span className="mono text-[12px] text-accent">{timeLabel}</span>
          </div>
          <div className="grid grid-cols-7 gap-y-1 text-center">
            {DAYS.map((d, i) => (
              <div key={`h-${i}`} className="label !text-[9px]">{d}</div>
            ))}
            {grid.map((d, i) => (
              <div
                key={`d-${i}`}
                className={`mono text-[11px] py-1 ${
                  d === today ? 'bg-accent text-accent-ink' : d ? 'text-ink-soft' : ''
                }`}
              >
                {d || ''}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
