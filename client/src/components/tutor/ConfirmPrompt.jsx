import { useId } from 'react';
import { motion } from 'framer-motion';
import * as bus from '../../lib/tutor/bus';
import { enter, mark, metaLine, textLink, textLinkAccent } from './ui';

const RESOLVED = {
  done: 'Done',
  confirmed: 'Done',
  cancelled: 'Cancelled',
  declined: 'Cancelled',
  expired: 'Expired',
  failed: 'Failed',
  running: 'Working…',
};

/**
 * The agent asks before it changes something. Confirm and Cancel are plain
 * buttons in the tab order; nothing here autofocuses, so Enter in the composer
 * never confirms.
 */
export default function ConfirmPrompt({ msg, reduced }) {
  const titleId = useId();
  const preview = msg.preview ?? {};
  const lines = Array.isArray(preview.lines) ? preview.lines.filter((l) => Array.isArray(l) && l.length >= 2) : [];
  const pending = !msg.status || msg.status === 'pending';
  const answer = (ok) => bus.confirmAgent?.(msg.confirmId, ok);

  return (
    <motion.li {...enter(reduced)}>
      <section role="group" aria-labelledby={titleId}>
        <p className={metaLine}>
          <span aria-hidden="true" className={mark}>◆</span>
          <span className="font-medium text-ink-soft">Spaxe AI</span>
          <span aria-hidden="true">·</span>
          <span>{pending ? 'Needs your OK' : 'Asked first'}</span>
        </p>
        <p id={titleId} className="mt-1 break-words text-sm font-semibold leading-snug text-ink">{preview.title || 'Go ahead?'}</p>
        {lines.length > 0 && (
          <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[12.5px] leading-snug">
            {lines.map(([label, value], i) => (
              <div key={i} className="contents">
                <dt className="text-ink-muted">{label}</dt>
                <dd className="break-words text-ink">{String(value ?? '')}</dd>
              </div>
            ))}
          </dl>
        )}
        {pending ? (
          <div className="mt-2 flex items-center gap-x-1.5 text-xs text-ink-muted">
            <button type="button" onClick={() => answer(true)} disabled={!bus.confirmAgent} className={`${textLinkAccent} font-medium`}>Confirm</button>
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => answer(false)} disabled={!bus.confirmAgent} className={textLink}>Cancel</button>
          </div>
        ) : (
          <p role="status" className="mt-2 text-xs text-ink-muted">{RESOLVED[msg.status] ?? msg.status}</p>
        )}
      </section>
    </motion.li>
  );
}
