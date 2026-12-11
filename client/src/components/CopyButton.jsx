import { useEffect, useState } from 'react';
import { Copy, Check } from 'lucide-react';

/** "Copy" in a block's header: copies everything in the block at once, then says so. */
export default function CopyButton({ text, label = 'Copy', title = 'Copy everything in this block' }) {
  const [state, setState] = useState('idle'); // idle | done | failed
  useEffect(() => {
    if (state === 'idle') return undefined;
    const t = setTimeout(() => setState('idle'), 1500);
    return () => clearTimeout(t);
  }, [state]);
  const copy = () => {
    navigator.clipboard.writeText(text ?? '').then(() => setState('done'), () => setState('failed'));
  };
  return (
    <button
      type="button"
      onClick={copy}
      title={title}
      aria-label={state === 'done' ? 'Copied' : title}
      className={`flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
        state === 'done' ? 'text-green-600 dark:text-green-400' : state === 'failed' ? 'text-danger' : 'text-ink-muted hover:bg-surface-hover hover:text-ink'
      }`}
    >
      {state === 'done' ? <Check size={12} /> : <Copy size={12} />}
      {state === 'done' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : label}
    </button>
  );
}
