import { PARAM_SPECS } from './freestyleParams';

const INPUT = 'w-full rounded-md border border-divider bg-surface px-2.5 py-1.5 font-mono text-xs text-ink outline-none placeholder:text-ink-muted focus:border-primary/50';

// Items typed so far, for the live "N values" hint on comma-separated fields.
const countItems = (raw) => String(raw ?? '').split(',').map((s) => s.trim()).filter(Boolean).length;

/**
 * The inputs for one template: a field per thing you can change, prefilled
 * with the sample. Used both to stamp a new drawing and to edit one already
 * on the canvas.
 */
export default function FreestyleTemplateForm({ type, title, params, error, submitLabel, onChange, onSubmit, onCancel }) {
  const spec = PARAM_SPECS[type];
  if (!spec) return null;
  const set = (key, value) => onChange({ ...params, [key]: value });

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); onSubmit(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}
      className="flex flex-col gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3"
      aria-label={`${title} inputs`}
    >
      <p className="text-xs font-semibold text-ink">{title}</p>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
        {spec.fields.map((f, i) => {
          const wide = f.wide || f.type === 'list';
          const id = `tpl-${type}-${f.key}`;
          return (
            <div key={f.key} className={wide ? 'col-span-2' : 'col-span-1'}>
              {f.type === 'bool' ? (
                <label htmlFor={id} className="flex cursor-pointer items-start gap-2 text-[11px] text-ink-soft">
                  <input id={id} type="checkbox" checked={!!params[f.key]} onChange={(e) => set(f.key, e.target.checked)} className="mt-0.5 accent-[var(--accent)]" />
                  <span><span className="font-medium text-ink">{f.label}</span>{f.hint && <span className="block text-ink-muted">{f.hint}</span>}</span>
                </label>
              ) : (
                <>
                  <label htmlFor={id} className="mb-1 flex items-baseline justify-between gap-2 text-[11px] font-medium text-ink-soft">
                    <span>{f.label}</span>
                    {f.type === 'list' && <span className="font-normal text-ink-muted">{countItems(params[f.key])} so far</span>}
                  </label>
                  {f.type === 'select' ? (
                    <select id={id} value={params[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} className={`${INPUT} font-sans`}>
                      {f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  ) : f.multiline ? (
                    <textarea id={id} rows={2} value={params[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} placeholder={f.hint} className={`${INPUT} resize-y`} autoFocus={i === 0} />
                  ) : (
                    <div className="flex items-stretch gap-2">
                      <input id={id} value={params[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} inputMode={f.type === 'number' ? 'numeric' : undefined} placeholder={f.count ? 'values (optional)' : f.hint} autoFocus={i === 0} className={INPUT} />
                      {f.count && (
                        <label className="flex shrink-0 items-center gap-1.5 text-[10px] text-ink-muted">
                          or
                          <input
                            value={params[`${f.key}__n`] ?? ''}
                            onChange={(e) => set(`${f.key}__n`, e.target.value)}
                            inputMode="numeric"
                            placeholder="N"
                            aria-label={`Number of ${f.countNoun}`}
                            className={`${INPUT} w-14 text-center`}
                          />
                          {f.countNoun}
                        </label>
                      )}
                    </div>
                  )}
                  {f.hint && f.type !== 'select' && !f.multiline && <p className="mt-0.5 text-[10px] text-ink-muted">{f.hint}{f.count ? ' · Set N with no values for N empty ones to fill in on the drawing.' : ''}</p>}
                </>
              )}
            </div>
          );
        })}
      </div>
      {error && <p role="alert" className="text-[11px] text-danger">{error}</p>}
      <div className="flex items-center gap-2">
        <button type="submit" className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-primary/85">{submitLabel}</button>
        <button type="button" onClick={onCancel} className="rounded-md px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface hover:text-ink">Cancel</button>
      </div>
    </form>
  );
}
