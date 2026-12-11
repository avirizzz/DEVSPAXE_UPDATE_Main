import { useMemo, useRef, useState } from 'react';
import { Database, Upload, Copy, Download, RefreshCw, Table2, BarChart3, ClipboardPaste, FileSpreadsheet, SquareTerminal } from 'lucide-react';
import { openBlockInTerminal } from '../lib/terminal/openBlock';
import { parseCSV, profileColumns, isMissing, SAMPLE_DATASETS } from '../lib/csv';
import { useContextMenu, inTextField } from './contextMenuUtils';
import { blockMenuItems } from './editor/blockActions';
import { useDialog } from './dialogContext';

/**
 * A CSV inside the note. Shows a preview and a per-column profile (type,
 * missing values, spread, histogram), and Python blocks in the same note
 * can read it by name — pd.read_csv("study_habits.csv") — because they run
 * in the browser with the file written next to them (see CodeBlock).
 */

const MAX_BYTES = 1_500_000; // kept in the note itself, so keep it modest
const PREVIEW_ROWS = 50;
const TYPE_STYLE = {
  integer: 'text-[var(--cw-type)]', decimal: 'text-[var(--cw-type)]', boolean: 'text-[var(--cw-lit)]',
  date: 'text-[var(--cw-fn)]', text: 'text-[var(--cw-member)]', empty: 'text-ink-muted',
};
const PANDAS_TYPE = { integer: 'int64', decimal: 'float64', boolean: 'bool', date: 'object (date)', text: 'object', empty: 'object' };

const safeName = (name) => {
  const base = String(name || '').trim().replace(/\s+/g, '_').replace(/[^\w.-]/g, '');
  if (!base) return 'data.csv';
  return /\.(csv|tsv|txt)$/i.test(base) ? base : `${base}.csv`;
};
const fmtNum = (n) => (Math.abs(n) >= 1000 ? Math.round(n).toLocaleString() : Number(n.toPrecision(4)).toString());
const fmtBytes = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

function Histogram({ counts }) {
  const max = Math.max(...counts, 1);
  return (
    <svg viewBox={`0 0 ${counts.length * 6} 24`} className="h-6 w-[72px] shrink-0" aria-hidden="true" preserveAspectRatio="none">
      {counts.map((c, i) => <rect key={i} x={i * 6 + 0.5} y={24 - (c / max) * 24} width={5} height={(c / max) * 24} className="fill-[var(--cw-type)]" opacity={0.75} />)}
    </svg>
  );
}

function TopValues({ top, total }) {
  return (
    <div className="flex w-[180px] shrink-0 flex-col gap-0.5">
      {top.slice(0, 3).map(([v, n]) => (
        <div key={v} className="flex items-center gap-1.5 text-[10px]">
          <span className="w-16 truncate text-ink-soft" title={v}>{v}</span>
          <span className="h-1.5 rounded-sm bg-[var(--cw-member)] opacity-70" style={{ width: `${Math.max(4, (n / total) * 90)}px` }} />
          <span className="text-ink-muted">{n}</span>
        </div>
      ))}
    </div>
  );
}

export default function DatasetBlock({ block, onUpdate, readOnly = false, blockActions = null }) {
  const { promptAsync, alertAsync } = useDialog();
  const menu = useContextMenu();
  const fileRef = useRef(null);
  const [view, setView] = useState('preview');
  const [dragging, setDragging] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [draft, setDraft] = useState('');
  const { name = '', csv = '' } = block.content || {};

  const parsed = useMemo(() => (csv ? parseCSV(csv) : null), [csv]);
  const columns = useMemo(() => (parsed ? profileColumns(parsed.header, parsed.rows) : []), [parsed]);
  const bytes = csv.length;

  const load = async (text, fileName) => {
    if (text.length > MAX_BYTES) {
      await alertAsync('That file is too big', `Datasets live inside the note, so they're capped at ${fmtBytes(MAX_BYTES)}. Try a sample of the rows (e.g. the first few thousand).`);
      return;
    }
    const p = parseCSV(text, { maxRows: 2 });
    if (!p.header.length) { await alertAsync("That doesn't look like a CSV", 'The first line should be the column names, separated by commas.'); return; }
    onUpdate({ content: { ...block.content, csv: text, name: safeName(fileName || name || 'data.csv') } });
    setPasting(false);
    setDraft('');
  };
  const readFile = async (file) => { if (file) load(await file.text(), file.name); };

  const pandasLine = `df = pd.read_csv("${name}")`;
  const copyPandas = () => navigator.clipboard.writeText(`import pandas as pd\n\n${pandasLine}\ndf.head()\n`).catch(() => {});
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = name || 'data.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const rename = async () => {
    const next = await promptAsync('Rename dataset', 'Python reads it by this file name.', name);
    if (next && next.trim()) onUpdate({ content: { ...block.content, name: safeName(next) } });
  };

  const onContextMenu = (e) => {
    if (inTextField(e)) return;
    menu.open(e, [
      { label: 'Open in terminal', icon: SquareTerminal, onSelect: () => openBlockInTerminal(block) },
      csv && { label: 'Copy pandas code', icon: Copy, onSelect: copyPandas },
      csv && { label: 'Download CSV', icon: Download, onSelect: download },
      csv && !readOnly && { label: 'Rename…', icon: FileSpreadsheet, onSelect: rename },
      !readOnly && { label: csv ? 'Replace with a file…' : 'Choose a CSV file…', icon: Upload, onSelect: () => fileRef.current?.click() },
      !readOnly && { label: 'Use a sample dataset', icon: Database, submenu: SAMPLE_DATASETS.map((s) => ({ label: `${s.label} (${s.hint})`, onSelect: () => load(s.make(), s.name) })) },
      ...(blockActions ? ['-', ...blockMenuItems(blockActions)] : []),
    ]);
  };

  const dropProps = readOnly ? {} : {
    'data-own-drop': true,
    onDragOver: (e) => { if (Array.from(e.dataTransfer?.types || []).includes('Files')) { e.preventDefault(); setDragging(true); } },
    onDragLeave: () => setDragging(false),
    onDrop: (e) => { const f = e.dataTransfer?.files?.[0]; if (f) { e.preventDefault(); setDragging(false); readFile(f); } },
  };

  return (
    <div onContextMenu={onContextMenu} {...dropProps}
      className={`flex flex-col overflow-hidden rounded-xl border bg-surface transition-colors ${dragging ? 'border-primary' : 'border-app-border hover:border-app-border-strong'}`}>
      <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={(e) => { readFile(e.target.files?.[0]); e.target.value = ''; }} />

      {/* header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-app-border bg-surface-bg px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Database size={14} className="shrink-0 text-[var(--cw-type)]" aria-hidden="true" />
          {csv ? (
            <button type="button" onClick={readOnly ? undefined : rename} title={readOnly ? name : 'Rename — Python reads it by this name'}
              className="truncate font-mono text-xs font-semibold text-ink hover:text-primary">{name}</button>
          ) : <span className="text-xs font-semibold text-ink">Dataset</span>}
          {parsed && (
            <span className="whitespace-nowrap text-[10px] text-ink-muted">
              {parsed.rows.length.toLocaleString()} rows × {parsed.header.length} columns · {fmtBytes(bytes)}
            </span>
          )}
        </div>
        {csv && (
          <div className="flex items-center gap-1">
            <div role="tablist" aria-label="Dataset view" className="flex rounded-md border border-app-border p-0.5">
              {[['preview', 'Rows', Table2], ['columns', 'Columns', BarChart3]].map(([id, label, Icon]) => (
                <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}
                  className={`flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${view === id ? 'bg-primary/10 text-primary' : 'text-ink-muted hover:text-ink'}`}>
                  <Icon size={11} aria-hidden="true" /> {label}
                </button>
              ))}
            </div>
            <button type="button" onClick={copyPandas} title={`Copy: ${pandasLine}`}
              className="flex items-center gap-1 rounded px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted hover:bg-surface-hover hover:text-ink">
              <Copy size={11} aria-hidden="true" /> pandas
            </button>
            {!readOnly && (
              <button type="button" onClick={() => fileRef.current?.click()} title="Replace with another file" aria-label="Replace with another file"
                className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"><RefreshCw size={12} /></button>
            )}
          </div>
        )}
      </div>

      {/* empty: drop / choose / paste / sample */}
      {!csv && (
        readOnly ? <p className="px-4 py-6 text-xs text-ink-muted">No data yet.</p> : (
          <div className="flex flex-col items-center gap-3 px-4 py-6 text-center">
            <Upload size={20} className="text-ink-muted" aria-hidden="true" />
            <p className="text-sm text-ink">Drop a CSV here, or</p>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={() => fileRef.current?.click()} className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-accent-ink hover:bg-primary/85">Choose a file</button>
              <button type="button" onClick={() => setPasting((v) => !v)} className="flex items-center gap-1 rounded-md border border-app-border px-3 py-1.5 text-xs text-ink-soft hover:bg-surface-hover"><ClipboardPaste size={12} aria-hidden="true" /> Paste CSV</button>
            </div>
            {pasting && (
              <div className="flex w-full flex-col gap-2">
                <textarea value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="CSV text" placeholder={'name,age,score\nAda,21,92\n…'}
                  className="min-h-[110px] w-full rounded-md border border-app-border bg-surface-sunk p-2 font-mono text-[11px] text-ink outline-none focus:border-primary/50" />
                <button type="button" disabled={!draft.trim()} onClick={() => load(draft, 'data.csv')} className="self-end rounded-md bg-primary px-3 py-1 text-xs font-medium text-accent-ink disabled:opacity-40">Use this</button>
              </div>
            )}
            <div className="mt-1 w-full border-t border-app-border pt-3">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">Or practise on a made-up sample</p>
              <div className="flex flex-wrap justify-center gap-2">
                {SAMPLE_DATASETS.map((s) => (
                  <button key={s.id} type="button" onClick={() => load(s.make(), s.name)} title={s.hint}
                    className="rounded-md border border-app-border px-2.5 py-1 text-left text-xs hover:border-primary/50 hover:bg-surface-hover">
                    <span className="block text-ink">{s.label}</span>
                    <span className="block text-[10px] text-ink-muted">{s.hint}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )
      )}

      {/* rows */}
      {parsed && view === 'preview' && (
        <div className="max-h-80 overflow-auto">
          <table className="w-max min-w-full border-collapse font-mono text-[11px]">
            <thead className="sticky top-0 z-[1] bg-surface-sunk">
              <tr>
                <th className="border-b border-app-border px-2 py-1 text-right font-normal text-ink-muted">#</th>
                {parsed.header.map((h, i) => (
                  <th key={i} className="border-b border-app-border px-2 py-1 text-left">
                    <span className="block font-semibold text-ink">{h}</span>
                    <span className={`block text-[9px] font-normal ${TYPE_STYLE[columns[i]?.type]}`}>{columns[i]?.type}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {parsed.rows.slice(0, PREVIEW_ROWS).map((row, r) => (
                <tr key={r} className="odd:bg-surface-bg/60">
                  <td className="px-2 py-0.5 text-right text-ink-muted">{r}</td>
                  {row.map((v, c) => (
                    <td key={c} className={`whitespace-nowrap px-2 py-0.5 ${isMissing(v) ? 'bg-danger-wash text-danger' : 'text-ink-soft'}`}>{isMissing(v) ? 'NaN' : v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {parsed.rows.length > PREVIEW_ROWS && <p className="px-3 py-1.5 text-[10px] text-ink-muted">Showing the first {PREVIEW_ROWS} of {parsed.rows.length.toLocaleString()} rows.</p>}
        </div>
      )}

      {/* column profile */}
      {parsed && view === 'columns' && (
        <div role="list" className="max-h-80 divide-y divide-divider overflow-auto">
          {columns.map((col) => (
            <div role="listitem" key={col.name} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
              <div className="w-40 min-w-0">
                <p className="truncate font-mono text-xs font-semibold text-ink" title={col.name}>{col.name}</p>
                <p className={`text-[10px] ${TYPE_STYLE[col.type]}`}>{col.type} · <span className="text-ink-muted">pandas: {PANDAS_TYPE[col.type]}</span></p>
              </div>
              <div className="w-24 text-[10px]">
                <p className={col.missing ? 'font-semibold text-danger' : 'text-ink-muted'}>{col.missing ? `${col.missing} missing` : 'none missing'}</p>
                <p className="text-ink-muted">{col.unique.toLocaleString()} unique</p>
              </div>
              {col.numeric ? (
                <>
                  <Histogram counts={col.numeric.hist} />
                  <p className="font-mono text-[10px] text-ink-muted">
                    min {fmtNum(col.numeric.min)} · mean {fmtNum(col.numeric.mean)} · max {fmtNum(col.numeric.max)} · std {fmtNum(col.numeric.std)}
                  </p>
                </>
              ) : col.top?.length ? <TopValues top={col.top} total={col.count} /> : null}
            </div>
          ))}
        </div>
      )}

      {csv && (
        <p className="border-t border-app-border px-3 py-1.5 text-[10px] text-ink-muted">
          In a Python block on this note: <code className="font-mono text-ink-soft">{pandasLine}</code>
        </p>
      )}
      {menu.element}
    </div>
  );
}
