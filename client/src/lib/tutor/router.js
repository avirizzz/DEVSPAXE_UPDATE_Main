// Which skill is a message asking for? Local engines answer in order: slash commands, keyword scoring, then block signals.
// `extra` engines (the AI) are asked only when none is sure. A concept question skips all of them: 'none', unsure.
// Engines get the frozen state { text, hasError, hasFailing } and the question below; 'none' means no skill fits.

import { decide, keywordEngine } from './decide';
import { COMMANDS, parseCommand } from './modes';

export const SKILLS = Object.freeze(['error', 'test', 'quiz', 'hint', 'debug', 'design', 'review']);
export const ROUTE_QUESTION = Object.freeze({ id: 'route', type: 'choice', options: Object.freeze([...SKILLS, 'none']) });
export const ROUTE_THRESHOLD = 0.6;
// How long an async `extra` engine gets by default, so a hung request cannot leave a message unanswered. Local engines are never timed.
export const ROUTE_TIMEOUT_MS = 8000;

const SIGNAL_CONFIDENCE = 0.65; // sure enough to act on
const UNSURE = 0.3;             // an answer, but below the threshold

// /error, /test, /quiz, /hint, /debug, /design, /review (modes.js COMMANDS)
const commandEngine = Object.freeze({
  name: 'command',
  answer(state, question) {
    if (question?.id !== ROUTE_QUESTION.id) return null;
    const parsed = parseCommand(String(state?.text ?? ''));
    if (!parsed) return null;
    const spec = COMMANDS[parsed.command];
    const name = spec.skill ?? spec.kind;
    return SKILLS.includes(name) ? { value: name, confidence: 1, why: `the ${parsed.command} command` } : null;
  },
});

// Matched against the lower-cased message. Weight 1 is enough to act on; 0.5 only leans (needs a second hit, or becomes a suggestion).
// "test" is awkward: "test me" is a quiz, "test case" and "tests fail" are failing tests, and the bare word only leans.
const KEYWORDS = {
  // the program stopped: it would not build, or it blew up while running
  error: [
    /\berrors?\b/,
    /\bexceptions?\b/,
    [/\b[a-z]{2,}(?:error|exception)s?\b/, 2], // a named one says more: TypeError, OSError, NullPointerException
    'traceback',
    /\bstack ?trace\b/,
    /\bcrash(?:es|ed|ing)?\b/,
    /\bcompil(?:e|es|ed|er|ing|ation)\b/,
    // "build failed", "failed to compile": the word is "fail", but no test case got as far as running
    [/\b(?:build|compil(?:e|er|ing|ation)|link(?:er|ing)?|run|import|install)s? (?:has |have |is |keeps )?fail|\bfail(?:s|ed|ing)? to (?:build|compile|link|run|import|start|load|execute)\b/, 1.5],
    /(?:\bnot|n['’]?t) defined\b|\bundefined\b|\bundeclared\b/,
    /\bseg(?:mentation)? ?fault/,
    /\bunexpected (?:token|indent|eof|end|character|identifier|symbol)/,
    // a compiler asking for a token: "expected ';' before '}'", "expected expression"
    /\bexpected ['"`‘][;:,.(){}[\]<>=]{1,2}['"`’]|\bexpected (?:primary-expression|unqualified-id|identifier|expression|declaration)\b/,
    /\bindent(?:ed|ation)?\b/,
    /\bnull ?pointer\b/,
    /\binfinite loop\b|\btim(?:e|ed|es) ?out\b/,
    [/\bsyntax\b/, 0.5],
    [/\b(?:thr(?:ows?|ew|own)|raises?|raised)\b/, 0.5],
    [/\b(?:de)?bug(?:s|gy|ging)?\b/, 0.5],
  ],
  // the program ran, but a test case did not get the output it wanted
  test: [
    /\bfail(?:s|ed|ing|ure|ures)?\b/,
    /\bexpected\b/, // the \b keeps "unexpected token" out
    /\bbut (?:i )?(?:got|get|getting)\b/,
    // "wrong output", "the output is wrong", "why is the output wrong"
    /\b(?:wrong|incorrect|different)\b.{0,20}\b(?:answer|output|result)s?\b|\b(?:answer|output|result)s?\b.{0,20}\b(?:wrong|incorrect|different|off)\b/,
    /\b(?:prints?|printed|outputs?|returns?|returned|gives?|gave|gets?|got|getting|shows?)\b.{0,30}\binstead of\b/,
    /\b(?:differs?|mismatch(?:es|ed)?)\b/,
    /(?:\bnot|n['’]?t) match/,
    /\btest ?cases?\b/,
    [/\btest(?:s|ing)?\b(?! (?:me|us|cases?)\b)/, 0.5],
    /(?:\bnot|n['’]?t|\bnever) pass(?:es|ed|ing)?\b/,
    [/\bpass(?:es|ed|ing)? (?:the |all |my |every |some )?tests?\b/, 0.5],
  ],
  // the student wants to be asked questions about the note
  quiz: [
    'quiz', // also quizzes
    [/\b(?:quiz|test|question|ask) (?:me|us)\b/, 1.5],
    [/\btest my (?:knowledge|understanding|memory)\b/, 1.5],
    /\bflash ?cards?\b/,
    /\brevis(?:e|es|ed|ing|ion)\b/,
    /\bpracti[cs]e (?:questions?|problems?|tests?|quiz)/,
    /\b(?:me|to|i|we|some|more) practi[cs]e\b/,
    /\bmemori[sz]e\b/,
    [/\bpracti[cs](?:e|ing)\b/, 0.5], // "best practice" should not start a quiz
  ],
  // help finding a bug: these words say little about what is wrong, so they only lean; a block's error or failing test still decides.
  debug: [
    [/\bdebug(?:s|ged|ging)?\b/, 0.5],
    [/\bbug(?:s|gy)?\b/, 0.5],
    [/(?:\bnot|n['’]?t) working\b/, 0.5],
  ],
  // the student wants to plan or defend a design (examiner mode)
  design: [
    /\bdesign(?:s|ed|ing)?\b/,
    /\barchitect(?:ure|ures|ural)?\b/,
    /\bplan my\b/,
    /\bhow should (?:i|we) structure\b/,
    /\brequirements?\b/,
    /\bschemas?\b/,
  ],
  // the student wants their code read and critiqued (reviewer mode)
  review: [
    /\breview(?:s|ed|ing)?\b/,
    /\bcode quality\b/,
    /\bis (?:this|it|my code) (?:any )?good\b/,
    /\bimprove (?:my|this|the) code\b/,
    /\bcritiqu(?:e|es|ed|ing)\b/,
  ],
};
const keywordsEngine = Object.freeze(keywordEngine(KEYWORDS));

// One engine per option, to rank every option that had a hit. Confidence rises with hit weight, so sorting by it sorts by score.
const perOption = Object.keys(KEYWORDS).map((option) => [option, keywordEngine({ [option]: KEYWORDS[option] })]);
function keywordRanking(state) {
  return perOption
    .map(([option, engine]) => [option, engine.answer(state, ROUTE_QUESTION)?.confidence ?? 0])
    .filter(([, confidence]) => confidence > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([option]) => option);
}

// "help", "why?", "it's not working" say nothing about what is wrong, so go by what the blocks last reported (an error before a failing test).
const VAGUE = [
  // a bare "why" is usually a knowledge question ("why does a heap have to be
  // complete"); it is vague only about the student's own code, or on its own
  /\b(?:help|stuck|hint|confused|wrong|broken|fix)\b/,
  /\bwhy\b.*\b(?:my|this|it|code|program|output)\b/,
  /^why\??$/,
  /\b(?:problem|issue)s?\b/,
  /\b(?:de)?bug/,
  /(?:not|n['’]?t) (?:work|run)/,
  /(?:\bnot|n['’]?t) (?:understand|get)\b/,
];
const isVague = (text) => { const t = String(text ?? '').toLowerCase().trim(); return VAGUE.some((re) => re.test(t)); };

const signalsEngine = Object.freeze({
  name: 'signals',
  answer(state, question) {
    if (question?.id !== ROUTE_QUESTION.id || !isVague(state?.text)) return null;
    if (state.hasError) return { value: 'error', confidence: SIGNAL_CONFIDENCE, why: 'a vague ask, and a block has an error' };
    if (state.hasFailing) return { value: 'test', confidence: SIGNAL_CONFIDENCE, why: 'a vague ask, and a test is failing' };
    return { value: 'none', confidence: UNSURE, why: 'a vague ask, and nothing has gone wrong yet' };
  },
});

// "what is a heap", "explain exception handling": a knowledge question, not about the student's own code, so no skill or mode fits
// and routeMessage asks no other engine (the AI answers it as a conversation).
const CONCEPT_START = /^(?:what(?:'?s| is| are| does)|explain|define|how (?:does|do|is|are)|difference between)\b/;
// Unless it points at the student's own work ("explain this", "what does my code do", "explain the error") or says something is wrong.
const OWN_WORK = [
  /\b(?:my|this|that|it|here)\b/,
  /\bthe (?:errors?|exceptions?|bugs?|tests?|output|code|program|traceback|crash|failures?)\b/,
  /\b(?:wrong|broken|stuck|fail(?:s|ed|ing)?|crash(?:es|ed|ing)?)\b/,
];
/** True for a knowledge question about a topic rather than about the student's own code (see above). */
export function isConceptQuestion(text) {
  const t = String(text ?? '').toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
  return CONCEPT_START.test(t) && !OWN_WORK.some((re) => re.test(t));
}
const conceptEngine = Object.freeze({
  name: 'concept',
  answer(state, question) {
    if (question?.id !== ROUTE_QUESTION.id || !isConceptQuestion(state?.text)) return null;
    return { value: 'none', confidence: UNSURE, why: 'a knowledge question, not about the code' };
  },
});

/** The engines, cheapest first. `extra` engines (the Groq slot) always go last. */
export function buildEngines(options) {
  const extra = options?.extra;
  const more = Array.isArray(extra) ? extra.filter((e) => typeof e?.answer === 'function') : [];
  return [commandEngine, keywordsEngine, signalsEngine, ...more];
}

// The mode a skill runs in: design is examined, review is reviewed, the rest is tutored.
const MODE_FOR = Object.freeze({ design: 'examiner', review: 'reviewer' });
/** modeFor(skill) → 'tutor' | 'examiner' | 'reviewer' */
export const modeFor = (skill) => (Object.hasOwn(MODE_FOR, skill) ? MODE_FOR[skill] : 'tutor');

// What to offer when no engine is sure: skills the wording leaned towards, then ones a block has something to show for, then a quiz.
function suggest(state) {
  const out = keywordRanking(state);
  if (state.hasError) out.push('error');
  if (state.hasFailing) out.push('test');
  out.push('quiz');
  return [...new Set(out)].filter((s) => SKILLS.includes(s));
}

/**
 * routeMessage(text, { hasError, hasFailing }, { extra, timeoutMs })
 *   → { skill, confidence, engine, confident, suggestions, mode }
 * `skill` is set only when an engine is confident about a real skill (suggestions is then empty); otherwise it is null,
 * `confident` is false and `suggestions` lists what to offer. `mode` is 'tutor' when skill is null.
 * `timeoutMs` is the per-engine limit for async `extra` engines (default ROUTE_TIMEOUT_MS, 0 = none).
 */
export async function routeMessage(text, signals, options) {
  const state = Object.freeze({ text: String(text ?? ''), hasError: !!signals?.hasError, hasFailing: !!signals?.hasFailing });
  const timeoutMs = options?.timeoutMs ?? ROUTE_TIMEOUT_MS;
  // a concept question is settled before the keywords (and the AI) can read a skill into it
  const concept = !parseCommand(state.text) && isConceptQuestion(state.text);
  const engines = concept ? [conceptEngine] : buildEngines(options);
  const answer = await decide(state, ROUTE_QUESTION, engines, { threshold: ROUTE_THRESHOLD, timeoutMs });
  const skill = answer.confident && SKILLS.includes(answer.value) ? answer.value : null;
  return {
    skill,
    confidence: answer.confidence,
    engine: answer.engine,
    confident: skill !== null,
    suggestions: skill ? [] : suggest(state),
    mode: modeFor(skill),
  };
}
