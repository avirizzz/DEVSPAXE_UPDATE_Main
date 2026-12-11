import { useEffect, useState } from 'react';
import { aiRetrySeconds } from '../../lib/tutor/controller';

const LOW_REQUESTS = 20;
const LOW_TOKENS = 5000;

/** One muted meta row about the AI right now; nothing when all is well. */
export default function TutorStatusBar({ ai }) {
  const retryAt = Number(ai?.retryAt) || 0;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!retryAt) return undefined;
    const timer = setInterval(() => {
      tick((n) => n + 1);
      if (aiRetrySeconds() <= 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAt]);

  const wait = retryAt ? aiRetrySeconds() : 0;
  const quota = ai?.quota;
  const low = !!quota && (
    (Number.isFinite(quota.remainingRequests) && quota.remainingRequests < LOW_REQUESTS)
    || (Number.isFinite(quota.remainingTokens) && quota.remainingTokens < LOW_TOKENS)
  );

  const items = [];
  if (ai?.connected === false) {
    items.push(
      <span key="off" title="Add GROQ_API_KEY to server/.env to turn the AI on.">AI not connected, on-device help only</span>,
    );
  } else {
    if (wait > 0) {
      items.push(
        <span key="rate" className="text-danger">AI busy, back in <span className="mono tabular-nums">{wait}s</span></span>,
      );
    }
    if (ai?.fallback) items.push(<span key="fallback">Backup model</span>);
    if (low) items.push(<span key="quota" title="Replies may slow down or stop for a while.">AI quota running low</span>);
  }
  if (!items.length) return null;
  return (
    <p role="status" className="flex flex-wrap items-center gap-x-1.5 text-[11px] leading-4 text-ink-muted">
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${wait > 0 ? 'bg-danger' : 'bg-ink-muted/60'}`} />
      {items.flatMap((el, i) => (i ? [<span key={`s${i}`} aria-hidden="true">·</span>, el] : [el]))}
    </p>
  );
}
