// The hint ladder: how much help a hint gives, from a question back to the
// student (0) up to the code itself (6, only on purpose). Pure: no DOM, no
// React, safe to import in Node.

export const LEVELS = Object.freeze([
  { level: 0, label: 'Think first', description: 'Questions that help you form a hypothesis of your own.' },
  { level: 1, label: 'Where to look', description: 'Points to the concept, file, function or line that matters.' },
  { level: 2, label: 'Concept', description: 'Explains the concept behind the problem.' },
  { level: 3, label: 'Approach', description: 'Suggests an approach to take, not a full strategy.' },
  { level: 4, label: 'Strategy', description: 'Lays out the high-level steps.' },
  { level: 5, label: 'Detailed plan', description: 'The most detailed plan short of writing the code.' },
  { level: 6, label: 'Solution', description: 'The code itself, only when you ask for it on purpose.' },
].map((l) => Object.freeze(l)));

export const MAX_LEVEL = LEVELS.length - 1; // 6, the solution
export const MAX_HINT_LEVEL = MAX_LEVEL - 1; // 5, the last level short of code
const LOCAL_SKILLS = new Set(['error', 'test']);
const LOCAL_MAX_LEVEL = 2;
const PROBLEM_ID_MAX = 80;

const toInt = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.trunc(n) : null);

/**
 * nextLevel(level, { allowSolution }) → the level after `level`.
 * Capped at 5, or at 6 when allowSolution is true. Anything that is not a
 * finite number counts as "no level yet", so the next one is 0; negative
 * levels clamp to that too.
 */
export function nextLevel(level, { allowSolution = false } = {}) {
  const n = toInt(level);
  const cap = allowSolution === true ? MAX_LEVEL : MAX_HINT_LEVEL;
  const from = n === null ? -1 : Math.max(-1, Math.min(MAX_LEVEL, n));
  return Math.min(cap, from + 1);
}

/** The local skills can serve levels 0-2 of the error and test skills; the rest needs the model. */
export function localCanServe(skill, level) {
  const n = toInt(level);
  return LOCAL_SKILLS.has(skill) && n !== null && n === level && n >= 0 && n <= LOCAL_MAX_LEVEL;
}

// Which of a local SkillResult's hints answers each level. The skills give
// [kind of problem + where, its cause, a guiding question]; the ladder opens
// with the question, then points, then explains.
const HINT_FOR_LEVEL = Object.freeze({ 0: 2, 1: 0, 2: 1 });

/**
 * localHintFor(result, level) → string | null
 * The hint for that level from a local SkillResult, or null when the result
 * did not find anything (ok !== true: its hint is a status line, not a step),
 * the level is not 0-2, or that hint is missing or blank.
 */
export function localHintFor(result, level) {
  if (!result || typeof result !== 'object' || result.ok !== true || !Array.isArray(result.hints)) return null;
  if (toInt(level) !== level || !Object.hasOwn(HINT_FOR_LEVEL, level)) return null;
  const hint = result.hints[HINT_FOR_LEVEL[level]];
  return typeof hint === 'string' && hint.trim() ? hint : null;
}

const part = (v) => (v == null ? '' : String(v));

/**
 * problemIdFor({ skill, blockId, entryId, testId, mode, n }) → string (≤ 80 chars)
 * A stable id for "the same problem", so the ladder can remember how far up a
 * student has climbed on it.
 *   error/test     → `${blockId}:${skill}:${entryId || testId}`
 *   design/review  → `${blockId || 'note'}:${mode}`
 *   anything else  → `chat:${n}`
 */
export function problemIdFor({ skill, blockId, entryId, testId, mode, n } = {}) {
  let id;
  if (skill === 'error' || skill === 'test') id = `${part(blockId)}:${skill}:${part(entryId || testId)}`;
  else if (skill === 'design' || skill === 'review') id = `${part(blockId) || 'note'}:${part(mode)}`;
  else id = `chat:${part(n)}`;
  return id.slice(0, PROBLEM_ID_MAX);
}
