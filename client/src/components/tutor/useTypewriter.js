import { useCallback, useEffect, useMemo, useState } from 'react';

/**
 * Types `text` out one character at a time.
 *   const { shown, done, skip } = useTypewriter(text, { speed: 25, enabled: true });
 * `shown` is what has been typed so far, `done` is true once it is all there,
 * and `skip()` finishes it at once. A new `text` starts over. With
 * `enabled: false` the whole text shows straight away.
 */
export default function useTypewriter(text, { speed = 25, enabled = true } = {}) {
  const full = String(text ?? '');
  // by character, not UTF-16 unit, so an emoji is never shown as half of one
  const chars = useMemo(() => Array.from(full), [full]);
  const [typed, setTyped] = useState({ text: full, count: 0 });
  if (typed.text !== full) setTyped({ text: full, count: 0 }); // a new text starts over

  const count = typed.text === full ? typed.count : 0;
  const done = !enabled || count >= chars.length;

  useEffect(() => {
    if (done) return undefined;
    const length = chars.length;
    const timer = setInterval(() => {
      setTyped((t) => (t.text !== full || t.count >= length ? t : { text: full, count: t.count + 1 }));
    }, Math.max(1, speed));
    return () => clearInterval(timer);
  }, [done, full, chars, speed]);

  const skip = useCallback(() => setTyped({ text: full, count: Infinity }), [full]);

  return { shown: done ? full : chars.slice(0, count).join(''), done, skip };
}
