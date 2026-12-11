import { useEffect, useState } from 'react';
import { ReceiptText, X } from 'lucide-react';
import { getReceipts, printedToday, tauntFor } from '../../lib/receipts';
import { localDay } from '../../lib/api';
import { useTypingPrefs } from '../../lib/typingPrefs';

/**
 * A nudge in the corner when nothing's been rung up today: one teasing
 * line, a button that opens the till, and "Not now" (which keeps it away
 * for the rest of the day). Appears a few seconds after the app opens.
 */
const DISMISS_KEY = 'devspaxe_receipt_nudge_dismissed';
const readDismissed = () => { try { return localStorage.getItem(DISMISS_KEY); } catch { return null; } };

// `lifted`: the Spaxe AI launcher is in the same corner, so sit just above it.
export default function ReceiptNudge({ printed, onRingUp, streak = 0, lifted = false }) {
  const [due, setDue] = useState(false); // nothing printed today (checked once, then kept in sync by `printed`)
  const [shown, setShown] = useState(false);
  const [dismissed, setDismissed] = useState(() => readDismissed() === localDay());
  const typing = useTypingPrefs(); // sit above the pop-up keyboard when it's open

  useEffect(() => {
    let cancelled = false;
    let timer = null;
    getReceipts()
      .then((list) => {
        if (cancelled || printedToday(list, localDay())) return;
        setDue(true);
        timer = setTimeout(() => { if (!cancelled) setShown(true); }, 4000);
      })
      .catch(() => {});
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);

  if (!due || !shown || dismissed || printed) return null;
  const [line1, line2] = tauntFor(localDay(), streak);
  const later = () => {
    try { localStorage.setItem(DISMISS_KEY, localDay()); } catch { /* private mode */ }
    setDismissed(true);
  };

  return (
    <div role="status" aria-live="polite" style={typing.keyboard ? { bottom: 200 } : undefined} className={`nudge-in fixed z-[90] ${lifted ? 'bottom-[calc(max(1rem,env(safe-area-inset-bottom))+3.25rem)] right-[max(1rem,env(safe-area-inset-right))]' : 'bottom-5 right-5'} flex w-[22rem] max-w-[calc(100vw-2.5rem)] gap-3 rounded-xl border border-divider-strong bg-paper p-4 shadow-2xl`}>
      <div aria-hidden="true" className="receipt-paper flex h-14 w-11 shrink-0 -rotate-6 flex-col items-center justify-center gap-1 px-1.5 py-2">
        <span className="h-[3px] w-full rounded-sm bg-[#26241f]/25" />
        <span className="h-[3px] w-3/4 rounded-sm bg-[#26241f]/25" />
        <span className="h-[3px] w-full rounded-sm bg-[#26241f]/25" />
        <span className="mono text-[7px] font-bold text-[#c2412d]">0:00</span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold leading-snug text-ink">{line1}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-ink-soft">{line2}</p>
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={() => { later(); onRingUp?.(); }} className="flex items-center gap-1.5 bg-accent px-3 py-1.5 text-[12px] font-medium text-accent-ink hover:opacity-90">
            <ReceiptText size={13} aria-hidden="true" /> Ring it up
          </button>
          <button type="button" onClick={later} className="px-2 py-1.5 text-[12px] text-ink-muted hover:text-ink">Not now</button>
        </div>
      </div>
      <button type="button" onClick={later} aria-label="Dismiss for today" className="self-start p-0.5 text-ink-muted hover:text-ink"><X size={14} /></button>
    </div>
  );
}
