import { Lock, LockOpen } from 'lucide-react';
import { LEVELS, MAX_LEVEL } from '../../lib/tutor/ladder';
import { canShowSolution } from '../../lib/tutor/controller';
import { isLevel } from './ui';

/** The hint ladder for the problem in hand, inline: "L2 · Concept" and a dotted line, 0–5 as dots, 6 as a lock. */
export default function LadderMeter({ session }) {
  const level = isLevel(session?.level) ? session.level : null;
  const max = isLevel(session?.maxLevel) ? Math.max(session.maxLevel, level ?? -1) : level ?? -1;
  const unlocked = canShowSolution();
  const solved = max >= MAX_LEVEL;
  const hints = LEVELS.filter((l) => l.level < MAX_LEVEL);
  const now = level === null ? null : LEVELS[level];

  return (
    <div className="flex items-center gap-2.5 text-[11px] leading-4 text-ink-muted" title={now ? now.description : 'Hints start with a question and give more each time you ask.'}>
      <span className="mono shrink-0 tabular-nums">{now ? `L${now.level} · ${now.label}` : 'Hint ladder'}</span>
      <ol aria-label="Hint ladder" className="flex items-center gap-1">
        {hints.map((l) => {
          const reached = l.level <= max;
          const current = l.level === level;
          return (
            <li key={l.level} title={`L${l.level} · ${l.label}`} className="flex h-3 items-center">
              <span className="sr-only">Level {l.level}, {l.label}{current ? ' (current)' : reached ? ' (reached)' : ''}</span>
              <span
                aria-hidden="true"
                className={`block rounded-full transition-colors duration-300 ${current ? 'h-2 w-2 bg-accent ring-2 ring-accent/20' : reached ? 'h-1.5 w-1.5 bg-accent/55' : 'h-1.5 w-1.5 bg-divider-strong'}`}
              />
            </li>
          );
        })}
        <li
          title={unlocked || solved ? 'L6 · Solution: available on purpose' : 'L6 · Solution: unlocks after the level 5 hint'}
          className={`ml-0.5 flex h-3 items-center transition-colors duration-300 ${solved || unlocked ? 'text-accent' : 'text-ink-muted/70'}`}
        >
          <span className="sr-only">Level 6, Solution{solved ? ' (shown)' : unlocked ? ' (unlocked)' : ' (locked)'}</span>
          {unlocked || solved ? <LockOpen size={10} aria-hidden="true" /> : <Lock size={10} aria-hidden="true" />}
        </li>
      </ol>
      {max > (level ?? -1) && <span className="mono shrink-0">reached L{max}</span>}
    </div>
  );
}
