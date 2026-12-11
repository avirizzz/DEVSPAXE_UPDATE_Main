import { totalMinutes, formatMinutes } from '../../lib/receipts';

// A barcode that's the same every time for the same seed.
export function Barcode({ seed, className = 'mx-auto block h-7 w-[85%]' }) {
  let h = 2166136261;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const bars = [];
  let x = 0;
  for (let i = 0; i < 46 && x < 196; i++) {
    h = Math.imul(h ^ (h >>> 13), 2246822507);
    const w = 1 + (Math.abs(h) % 3);
    if (i % 2 === 0) bars.push(<rect key={i} x={x} y="0" width={w} height="30" />);
    x += w + 1;
  }
  return (
    <svg viewBox={`0 0 ${x} 30`} className={className} fill="currentColor" aria-hidden="true" preserveAspectRatio="none">
      {bars}
    </svg>
  );
}

const pad = (n) => String(n).padStart(4, '0');

/**
 * One study receipt on thermal paper. `size`: 'full' (the home page, the
 * Vault's close-up) or 'mini' (pinned on the corkboard).
 */
export default function Receipt({ receipt, size = 'full', className = '' }) {
  const printed = new Date(receipt.printed_at);
  const date = new Date(`${receipt.day}T12:00:00`);
  const total = totalMinutes(receipt);
  const mini = size === 'mini';
  const row = 'flex items-baseline justify-between gap-3';
  return (
    <article
      aria-label={`Study receipt ${receipt.number}, ${date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}: ${formatMinutes(total)} studied`}
      className={`receipt-paper ${mini ? 'w-[188px] px-3.5 py-4 text-[10px] leading-[1.45]' : 'w-[260px] px-5 py-6 text-[12px] leading-[1.55]'} ${className}`}
    >
      <header className="text-center">
        <p className={`font-bold tracking-[0.2em] ${mini ? 'text-[12px]' : 'text-[15px]'}`}>DEVSPAXE</p>
        <p className="tracking-[0.18em]">STUDY RECEIPT</p>
        <p className="mt-1.5 uppercase">{date.toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}</p>
        <p>{printed.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} · NO. {pad(receipt.number)}</p>
      </header>

      <div className="receipt-rule my-2.5" />
      <ul className="space-y-1">
        {(receipt.items || []).map((it, i) => (
          <li key={i}>
            <div className={row}>
              <span className="min-w-0 break-words uppercase">{it.label}</span>
              <span className="shrink-0">{formatMinutes(Number(it.minutes) || 0)}</span>
            </div>
            {(it.notebook || it.detail) && (
              <p className={`pl-2 opacity-75 ${mini ? 'text-[9px]' : 'text-[11px]'}`}>
                {it.notebook && <span className="uppercase">{it.notebook}</span>}
                {it.notebook && it.detail && ' · '}
                {it.detail}
              </p>
            )}
          </li>
        ))}
      </ul>
      <div className="receipt-rule my-2.5" />

      <dl className="space-y-0.5">
        <div className={row}><dt>ITEMS</dt><dd>{(receipt.items || []).length}</dd></div>
        <div className={`${row} font-bold ${mini ? 'text-[11px]' : 'text-[14px]'}`}><dt>TOTAL TIME</dt><dd>{formatMinutes(total)}</dd></div>
        {receipt.stats?.notesTouched != null && <div className={row}><dt>NOTES TOUCHED</dt><dd>{receipt.stats.notesTouched}</dd></div>}
        {receipt.stats?.streak != null && <div className={row}><dt>STREAK</dt><dd>{receipt.stats.streak} {receipt.stats.streak === 1 ? 'DAY' : 'DAYS'}</dd></div>}
      </dl>

      {receipt.note && (
        <>
          <div className="receipt-rule my-2.5" />
          <p className="text-center italic">“{receipt.note}”</p>
        </>
      )}

      <div className="receipt-rule my-2.5" />
      <Barcode seed={`${receipt.number}-${receipt.day}`} />
      <p className="mt-1 text-center tracking-[0.3em]">{receipt.day.replace(/-/g, '')}{pad(receipt.number)}</p>
      <p className="mt-2 text-center">*** THANK YOU FOR STUDYING ***</p>
      {!mini && <p className="text-center">SEE YOU TOMORROW</p>}
    </article>
  );
}
