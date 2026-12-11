// Shared look and labels for the tutor panel's pieces. No logic lives here.
// The panel reads as a conversation: no cards, no inner boxes. Hierarchy comes
// from spacing, type size and tone; actions are quiet inline text links.
import { LEVELS } from '../../lib/tutor/ladder';

export const focusRing = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent';

// buttons the hint overlay on the note still uses
export const btnOutline = `inline-flex items-center justify-center gap-1.5 rounded-md border border-divider-strong bg-paper px-2.5 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:border-accent/60 hover:bg-accent-wash hover:text-ink active:border-accent disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-divider-strong disabled:hover:bg-paper disabled:hover:text-ink-soft aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:border-divider-strong aria-disabled:hover:bg-paper aria-disabled:hover:text-ink-soft ${focusRing}`;
export const btnPrimary = `inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-2.5 py-1.5 text-xs font-medium text-accent-ink transition-opacity hover:opacity-90 active:opacity-80 disabled:cursor-not-allowed disabled:opacity-40 ${focusRing}`;

// a quiet inline text action ("Another hint · Show me · Save")
export const textLink = `inline-flex items-center gap-1 rounded-sm text-xs text-ink-muted underline-offset-[3px] transition-colors hover:text-ink hover:underline aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:text-ink-muted aria-disabled:hover:no-underline disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:no-underline ${focusRing}`;
// the same, carrying the accent (the step forward)
export const textLinkAccent = `${textLink} text-accent hover:text-accent`;
// small muted line above a reply: "◆ Tutor · L1 Where to look · On device"
export const metaLine = 'flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-4 text-ink-muted';
// the small accent mark that opens a tutor meta line (render as aria-hidden "◆")
export const mark = 'text-[8px] leading-none text-accent';
// the reply text itself
export const prose = 'text-sm leading-[1.65] text-ink [text-wrap:pretty]';
// the one rounded input shape (composer, quiz answer, follow-up)
export const fieldShell = 'flex items-end gap-2 rounded-2xl bg-surface-sunk ring-1 ring-inset ring-divider transition-shadow focus-within:ring-2 focus-within:ring-accent/50';
export const fieldInput = 'min-w-0 flex-1 resize-none bg-transparent text-sm leading-snug text-ink placeholder:text-ink-muted focus:outline-none disabled:cursor-not-allowed disabled:opacity-60';
// round send icon that sits inside fieldShell
export const sendBtn = `flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink transition-[opacity,transform] duration-150 ease-axis hover:opacity-90 active:scale-90 active:opacity-80 disabled:cursor-not-allowed disabled:opacity-30 disabled:active:scale-100 [&>svg]:transition-transform [&>svg]:duration-150 [&>svg]:ease-axis enabled:hover:[&>svg]:-translate-y-px ${focusRing}`;
// square icon-only button (close)
export const iconBtn = `inline-flex shrink-0 items-center justify-center rounded-md p-1.5 text-ink-muted transition-colors hover:bg-surface-sunk hover:text-ink active:bg-divider ${focusRing}`;
// things arrive with a short rise and settle; `delay` staggers a group. Nothing moves under prefers-reduced-motion
export const EASE = [0.2, 0, 0, 1];
export const enter = (reduced, delay = 0) => ({
  initial: reduced ? false : { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: reduced ? 0 : 0.28, ease: EASE, delay: reduced ? 0 : delay },
});
// a small chip or list arriving just above the composer, and leaving a touch faster
export const pop = {
  initial: { opacity: 0, y: 4, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.16, ease: EASE } },
  exit: { opacity: 0, scale: 0.97, transition: { duration: 0.1, ease: 'easeIn' } },
};
// the chip shape above the composer (what the next message is about, which mode it is in)
export const chip = 'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border py-0.5 pl-2 pr-1 text-[11px] leading-4';
export const chipX = `flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-divider hover:text-ink ${focusRing}`;

export const SKILL_LABELS = Object.freeze({
  error: 'Explain my error',
  test: 'Why is a test failing?',
  quiz: 'Quiz me',
  hint: 'Give me a hint',
  debug: 'Debug with me',
  design: 'Examine my design',
  review: 'Review my code',
});

// commands that work with no note open; everything else needs one
export const APP_COMMANDS = Object.freeze(['/open', '/new', '/due']);

export const COMMAND_HELP = Object.freeze({
  '/tutor': 'Tutor mode: hints and questions, one step at a time',
  '/examiner': 'Examiner mode: defend your design and trade-offs',
  '/reviewer': 'Reviewer mode: code-review feedback, no rewrites',
  '/hint': 'A hint on the problem in hand',
  '/debug': 'Work through a bug step by step',
  '/design': 'Have the examiner question your design',
  '/review': 'A review of your latest code block',
  '/quiz': 'Quiz yourself on this note',
  '/error': 'Explain the error in a code block',
  '/test': 'Find out why a test is failing',
  '/open': 'Open a note, subject or notebook',
  '/new': 'Create a note, notebook or subject',
  '/due': 'What’s due for review',
});

export const isLevel = (n) => Number.isInteger(n) && n >= 0 && n < LEVELS.length;
export const levelLabel = (n) => (isLevel(n) ? LEVELS[n].label : '');

/** "llama-3.3-70b-versatile" → "llama-3.3-70b"; "openai/gpt-oss-120b" → "gpt-oss-120b". */
export function shortModel(model) {
  if (typeof model !== 'string' || !model.trim()) return '';
  const name = model.trim().split('/').pop().replace(/-(versatile|instant|preview|latest|chat|instruct)$/i, '');
  return name.length > 18 ? `${name.slice(0, 17)}…` : name;
}
