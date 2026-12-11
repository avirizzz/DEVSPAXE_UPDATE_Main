// The tutor's three modes and its slash commands. Pure data plus one parser:
// no DOM, no React, safe to import in Node.

export const MODES = Object.freeze(['tutor', 'examiner', 'reviewer']);

export const MODE_LABELS = Object.freeze({ tutor: 'Tutor', examiner: 'Examiner', reviewer: 'Reviewer' });

export const MODE_BLURBS = Object.freeze({
  tutor: 'Guides you to the answer with questions and hints, one step at a time.',
  examiner: 'Asks you to defend your design: requirements, trade-offs and edge cases.',
  reviewer: 'Reads your code like a reviewer and points at what to improve, without rewriting it.',
});

// `skill` commands run a local skill; `mode` + `kind` commands start a mode;
// `intent` commands are app commands (open, new, due) for the agent's intents.
export const COMMANDS = Object.freeze({
  // switch how the assistant answers; text after the command is sent in that mode
  '/tutor': Object.freeze({ setMode: 'tutor' }),
  '/examiner': Object.freeze({ setMode: 'examiner' }),
  '/reviewer': Object.freeze({ setMode: 'reviewer' }),
  '/hint': Object.freeze({ mode: 'tutor', kind: 'hint' }),
  '/debug': Object.freeze({ mode: 'tutor', kind: 'debug' }),
  '/design': Object.freeze({ mode: 'examiner', kind: 'design' }),
  '/review': Object.freeze({ mode: 'reviewer', kind: 'review' }),
  '/quiz': Object.freeze({ skill: 'quiz' }),
  '/error': Object.freeze({ skill: 'error' }),
  '/test': Object.freeze({ skill: 'test' }),
  '/open': Object.freeze({ intent: 'open' }),
  '/new': Object.freeze({ intent: 'new' }),
  '/due': Object.freeze({ intent: 'due' }),
});

/**
 * parseCommand(text) → { command, rest } | null
 * The command must be the first token (leading whitespace is fine) and is
 * matched case-insensitively; `command` comes back lower-cased with its slash.
 * `rest` is what follows, trimmed. Unknown commands ("/foo", "/quizzes",
 * "/quiz!", "/constructor") give null.
 */
export function parseCommand(text) {
  if (typeof text !== 'string') return null;
  const m = /^\s*(\/[a-z]+)(?=\s|$)/i.exec(text);
  if (!m) return null;
  const command = m[1].toLowerCase();
  if (!Object.hasOwn(COMMANDS, command)) return null;
  return { command, rest: text.slice(m.index + m[0].length).trim() };
}
