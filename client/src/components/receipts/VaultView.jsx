import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Lock, Loader2, X, Trash2 } from 'lucide-react';
import Receipt from './Receipt';
import { getReceipts, deleteReceipt, receiptsSynced, totalMinutes, formatMinutes, monthKey } from '../../lib/receipts';
import { useDialog } from '../dialogContext';

/**
 * The Vault: every study receipt, kept month by month in a wall of
 * safe-deposit boxes. Open a box and that month's receipts are pinned up
 * on a corkboard; click one to read it full size.
 */

const PIN_COLORS = ['#d63a3a', '#2f6fd6', '#e0a21f', '#2e9a5a', '#8a4fd6'];
const monthName = (key, opts = { month: 'long', year: 'numeric' }) => new Date(`${key}-15T12:00:00`).toLocaleDateString(undefined, opts);
// the same tilt and pin colour every time for the same receipt
const seeded = (id) => { let h = 7; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export default function VaultView({ onClose }) {
  const { confirmAsync } = useDialog();
  const [receipts, setReceipts] = useState(null);
  const [synced, setSynced] = useState(true);
  const [opening, setOpening] = useState(null); // month key whose door is swinging open
  const [month, setMonth] = useState(null); // month key on the corkboard
  const [zoom, setZoom] = useState(null); // receipt read close up
  const closeRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getReceipts(), receiptsSynced()])
      .then(([list, ok]) => { if (!cancelled) { setReceipts(list); setSynced(ok); } })
      .catch((err) => { console.error('Vault failed to open:', err); if (!cancelled) setReceipts([]); });
    return () => { cancelled = true; };
  }, []);

  const months = useMemo(() => {
    const byMonth = new Map();
    (receipts || []).forEach((r) => { const k = monthKey(r); if (!byMonth.has(k)) byMonth.set(k, []); byMonth.get(k).push(r); });
    return [...byMonth].sort((a, b) => b[0].localeCompare(a[0])).map(([key, list]) => ({
      key,
      list: [...list].sort((a, b) => a.printed_at.localeCompare(b.printed_at)),
      minutes: list.reduce((a, r) => a + totalMinutes(r), 0),
    }));
  }, [receipts]);
  const current = months.find((m) => m.key === month);
  const allMinutes = months.reduce((a, m) => a + m.minutes, 0);

  const openBox = (key) => {
    setOpening(key);
    setTimeout(() => { setMonth(key); setOpening(null); }, reducedMotion() ? 0 : 520);
  };

  useEffect(() => {
    if (!zoom) return undefined;
    const t = setTimeout(() => closeRef.current?.focus(), 0);
    const onKey = (e) => { if (e.key === 'Escape') setZoom(null); };
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); };
  }, [zoom]);

  const remove = async (r) => {
    if (!(await confirmAsync('Shred this receipt?', `Receipt no. ${r.number} goes for good.`))) return;
    await deleteReceipt(r.id);
    setZoom(null);
    setReceipts((list) => list.filter((x) => x.id !== r.id));
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-paper">
      <div className="mx-auto w-full max-w-[1180px] px-6 py-10 sm:px-8 lg:px-12">
        <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            {(month || onClose) && (
              <button type="button" onClick={() => (month ? setMonth(null) : onClose?.())}
                className="mb-3 flex items-center gap-1 text-[13px] text-ink-soft hover:text-ink">
                <ChevronLeft size={14} aria-hidden="true" /> {month ? 'Back to the vault' : 'Back'}
              </button>
            )}
            <h1 className="display text-[clamp(1.8rem,3.4vw,2.6rem)] text-ink" style={{ fontWeight: 650 }}>
              {current ? monthName(current.key) : 'The Vault'}
            </h1>
            <p className="mt-1 text-[14px] text-ink-soft">
              {current
                ? `${current.list.length} receipt${current.list.length === 1 ? '' : 's'} · ${formatMinutes(current.minutes)} studied`
                : 'Every study receipt, kept month by month.'}
            </p>
          </div>
          {!current && receipts && receipts.length > 0 && (
            <dl className="flex gap-8">
              <div><dt className="label">Receipts</dt><dd className="display mt-1 text-[1.6rem] text-ink" style={{ fontWeight: 600 }}>{receipts.length}</dd></div>
              <div><dt className="label">Time studied</dt><dd className="display mt-1 text-[1.6rem] text-ink" style={{ fontWeight: 600 }}>{formatMinutes(allMinutes)}</dd></div>
            </dl>
          )}
        </header>

        {!receipts ? (
          <p className="flex items-center gap-2 text-[13px] text-ink-muted"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Unlocking…</p>
        ) : current ? (
          /* ── the corkboard ── */
          <section aria-label={`Receipts from ${monthName(current.key)}`} className="corkboard rounded-md px-6 pb-12 pt-10 sm:px-10">
            <ul className="flex flex-wrap items-start justify-center gap-x-8 gap-y-12">
              {current.list.map((r) => {
                const h = seeded(r.id);
                const tilt = ((h % 500) / 100 - 2.5).toFixed(2);
                return (
                  <li key={r.id} className="relative" style={{ transform: `rotate(${tilt}deg)` }}>
                    <span aria-hidden="true" className="pushpin absolute -top-2 left-1/2 z-10 h-4 w-4 -translate-x-1/2 rounded-full" style={{ '--pin': PIN_COLORS[h % PIN_COLORS.length] }} />
                    <button type="button" onClick={() => setZoom(r)}
                      className="block transition-transform duration-200 hover:z-20 hover:-translate-y-1 hover:scale-[1.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
                      aria-label={`Open receipt ${r.number}`}>
                      <Receipt receipt={r} size="mini" className="receipt-shadow" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : months.length === 0 ? (
          <div className="vault-wall flex flex-col items-center gap-4 rounded-xl px-6 py-16 text-center">
            <div className="vault-box flex h-24 w-32 items-center justify-center rounded-md"><Lock size={22} className="text-[#d8d6cf]" aria-hidden="true" /></div>
            <p className="text-[15px] font-medium text-[#ecebe6]">The vault is empty</p>
            <p className="max-w-sm text-[13px] text-[#a9aab0]">Print a receipt from the terminal on your home page after a study session — it’s kept here, month by month.</p>
          </div>
        ) : (
          /* ── the wall of safe-deposit boxes ── */
          <section aria-label="Months" className="vault-wall rounded-xl p-5 sm:p-8">
            <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {months.map((m) => (
                <li key={m.key} className="rounded-md bg-[#0d0e10] shadow-[inset_0_3px_10px_rgba(0,0,0,0.8)]">
                  <button
                    type="button"
                    onClick={() => openBox(m.key)}
                    aria-label={`Open ${monthName(m.key)}: ${m.list.length} receipts`}
                    className={`vault-box group relative flex h-36 w-full flex-col justify-between rounded-md p-4 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e3c27a] ${opening === m.key ? 'is-open' : 'hover:-translate-y-0.5'}`}
                  >
                    <span className="flex items-start justify-between">
                      <span className="mono text-[11px] tracking-[0.3em] text-[#c9cad0]">BOX {m.key.replace('-', '·')}</span>
                      <span className="vault-plate mono rounded-sm px-2 py-0.5 text-[11px] font-bold">{String(m.list.length).padStart(2, '0')}</span>
                    </span>
                    <span>
                      <span className="display block text-[1.5rem] leading-tight text-[#f1f0ea]" style={{ fontWeight: 650 }}>{monthName(m.key, { month: 'long' })}</span>
                      <span className="mono text-[11px] text-[#a9aab0]">{m.key.slice(0, 4)} · {formatMinutes(m.minutes)}</span>
                    </span>
                    <span aria-hidden="true" className="absolute bottom-4 right-4 flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-b from-[#2a2b30] to-[#121316] shadow-[inset_0_1px_2px_rgba(0,0,0,0.8),0_1px_0_rgba(255,255,255,0.15)]">
                      <span className="h-2.5 w-1 rounded-full bg-[#06070a]" />
                    </span>
                  </button>
                </li>
              ))}
              {/* the rest of the wall: locked, empty boxes waiting for future months */}
              {Array.from({ length: Math.max(6, Math.ceil(months.length / 3) * 3) - months.length }, (_, i) => (
                <li key={`empty-${i}`} aria-hidden="true" className="rounded-md bg-[#0d0e10]">
                  <span className="vault-box relative flex h-36 w-full items-end rounded-md p-4 opacity-45">
                    <span className="mono text-[11px] tracking-[0.3em] text-[#9b9da3]">EMPTY</span>
                    <span className="absolute bottom-4 right-4 flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-b from-[#2a2b30] to-[#121316]">
                      <span className="h-2.5 w-1 rounded-full bg-[#06070a]" />
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!synced && receipts && (
          <p className="mt-6 text-center text-[12px] text-ink-muted">These receipts live in this browser. Run section 14 of RUN_THIS_IN_SUPABASE.sql to keep them in your account.</p>
        )}
      </div>

      {zoom && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto bg-black/60 p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) setZoom(null); }}>
          <div role="dialog" aria-modal="true" aria-label={`Receipt ${zoom.number}`} className="relative flex flex-col items-center gap-3">
            <Receipt receipt={zoom} className="receipt-shadow" />
            <div className="flex gap-2">
              <button ref={closeRef} type="button" onClick={() => setZoom(null)} className="flex items-center gap-1.5 rounded-md bg-paper px-3 py-1.5 text-[12px] text-ink hover:bg-surface">
                <X size={13} aria-hidden="true" /> Close
              </button>
              <button type="button" onClick={() => remove(zoom)} className="flex items-center gap-1.5 rounded-md bg-paper px-3 py-1.5 text-[12px] text-danger hover:bg-danger-wash">
                <Trash2 size={13} aria-hidden="true" /> Shred
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
