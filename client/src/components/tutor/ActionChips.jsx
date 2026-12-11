import { motion } from 'framer-motion';
import * as bus from '../../lib/tutor/bus';
import { enter, textLinkAccent } from './ui';

import { executeChipAction } from '../../lib/tutor/tools';

function run(action) {
  try { executeChipAction(action, bus.getTutorApp()?.actions); } catch (err) { console.error('tutor: action failed', err); }
}

const TONE = {
  done: { sign: '✓', text: 'text-ink-soft', signTone: 'text-accent' },
  failed: { sign: '✕', text: 'text-danger', signTone: 'text-danger' },
  declined: { sign: '–', text: 'text-ink-muted', signTone: 'text-ink-muted' },
};

/** What the agent did, as quiet lines: "✓ Created note ‘Heaps’ · Open". */
export default function ActionChips({ msg, reduced }) {
  const chips = Array.isArray(msg.chips) ? msg.chips : [];
  if (!chips.length) return null;
  return (
    <motion.li {...enter(reduced)}>
      <ul aria-label="What Spaxe AI did" className="space-y-1 text-[13px] leading-snug">
        {chips.map((c, i) => {
          const t = TONE[c.status] ?? TONE.done;
          return (
            <li key={i} className={`flex flex-wrap items-baseline gap-x-1.5 ${t.text}`}>
              <span aria-hidden="true" className={`w-3 shrink-0 text-center text-xs ${t.signTone}`}>{t.sign}</span>
              <span className="sr-only">{c.status === 'failed' ? 'Failed: ' : c.status === 'declined' ? 'Declined: ' : 'Done: '}</span>
              <span className="min-w-0 break-words">{c.label}</span>
              {c.action && c.status !== 'failed' && c.status !== 'declined' && (
                <>
                  <span aria-hidden="true" className="text-ink-muted">·</span>
                  <button type="button" onClick={() => run(c.action)} className={textLinkAccent}>
                    {c.action.label || 'Open'}
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </motion.li>
  );
}
