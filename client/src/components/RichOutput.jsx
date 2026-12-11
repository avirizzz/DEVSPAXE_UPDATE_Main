import { Download } from 'lucide-react';

/**
 * What in-browser Python hands back besides text: matplotlib figures, pandas
 * tables (from display(df) or a DataFrame on the last line), and the value
 * of the last line, notebook style.
 */
function Table({ table }) {
  const { columns, index, rows, shape } = table;
  const fmt = (v) => (v === null || v === undefined ? <span className="text-ink-muted">NaN</span> : typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(6)) : String(v));
  return (
    <div className="min-w-0">
      <div className="max-h-72 w-fit max-w-full overflow-auto rounded border border-app-border">
        <table className="border-collapse font-mono text-[11px]">
          <thead className="sticky top-0 bg-surface-sunk">
            <tr>
              <th className="border-b border-app-border px-2 py-1 text-left font-semibold text-ink-muted" />
              {columns.map((c) => <th key={c} className="border-b border-app-border px-2 py-1 text-left font-semibold text-ink">{c}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={index[r] ?? r} className="odd:bg-surface/40">
                <td className="px-2 py-0.5 text-ink-muted">{index[r]}</td>
                {row.map((v, c) => <td key={c} className="whitespace-nowrap px-2 py-0.5 text-ink-soft">{fmt(v)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-[10px] text-ink-muted">
        {shape[0].toLocaleString()} rows × {shape[1]} columns{shape[0] > rows.length ? ` · showing the first ${rows.length}` : ''}
      </p>
    </div>
  );
}

export default function RichOutput({ result }) {
  const { images = [], tables = [], texts = [], repr } = result || {};
  if (!images.length && !tables.length && !texts.length && !repr) return null;
  return (
    <div className="flex flex-col gap-3 px-3 py-3">
      {images.map((b64, i) => (
        <figure key={i} className="group relative w-fit max-w-full">
          <img src={`data:image/png;base64,${b64}`} alt={`Plot ${i + 1}`} className="max-h-[420px] max-w-full rounded border border-app-border bg-white" />
          <a href={`data:image/png;base64,${b64}`} download={`plot-${i + 1}.png`} title="Download this plot"
            className="absolute right-1.5 top-1.5 rounded bg-black/60 p-1 text-white opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100">
            <Download size={12} />
          </a>
        </figure>
      ))}
      {tables.map((t, i) => <Table key={i} table={t} />)}
      {texts.map((t, i) => <pre key={i} className="whitespace-pre-wrap font-mono text-xs text-ink-soft">{t}</pre>)}
      {repr && (
        <pre className="whitespace-pre-wrap font-mono text-xs text-ink-soft"><span className="select-none text-ink-muted">Out: </span>{repr}</pre>
      )}
    </div>
  );
}
