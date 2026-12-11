/**
 * What a code block starts with in each language, and what happens to its text
 * when the language changes. Pure, so it can be tested without the editor.
 */

export const BOILERPLATES = {
  javascript: `console.log("Hello, World!");\n`,
  python: `print("Hello, World!")\n`,
  cpp: `#include <iostream>\n\nint main() {\n    std::cout << "Hello, World!" << std::endl;\n    return 0;\n}\n`,
  java: `public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, World!");\n    }\n}\n`,
  html: `<!DOCTYPE html>\n<html lang="en">\n<head>\n    <meta charset="UTF-8">\n    <title>Document</title>\n</head>\n<body>\n    <h1>Hello, World!</h1>\n</body>\n</html>`,
  css: `body {\n    background-color: #f0f0f0;\n    font-family: sans-serif;\n}\n`,
};

/** The title a challenge's block has in each language (Java's class must be Main). */
export const DEFAULT_TITLES = { python: 'solution.py', javascript: 'solution.js', cpp: 'solution.cpp', java: 'Main.java' };

/** A runner the text carries itself: v1 challenge starters, and the Python-only ones before them. */
export const RUNNER_MARKS = ['---- runner: do not edit ----', '# --- runner: reads the test input from stdin'];
const hasRunner = (text) => RUNNER_MARKS.some((m) => text.includes(m));
const langKey = (lang) => (lang === 'c++' ? 'cpp' : lang);

/**
 * The program to run for a block: a challenge block's hidden harness wrapped
 * around the student's text (`before` adds no line, so error line numbers stay
 * the student's). Text that already has a runner, and ordinary blocks, run as they are.
 */
export function runnableCode(content, lang, text = content?.text ?? '') {
  const h = content?.harness?.[langKey(lang)];
  const code = String(text ?? '');
  if (!h || hasRunner(code)) return code;
  return `${h.before || ''}${code}${h.after || ''}`;
}

/** The reverse, for a runnable file edited elsewhere (the terminal): the student's part of it. */
export function studentCode(content, lang, code) {
  const h = content?.harness?.[langKey(lang)];
  const s = String(code ?? '');
  if (!h) return s;
  const before = h.before || '';
  const after = h.after || '';
  if (s.length >= before.length + after.length && s.startsWith(before) && s.endsWith(after)) return s.slice(before.length, s.length - after.length);
  return s;
}

/** True for a challenge block whose starters predate the hidden harness. */
export function needsHarness(content) {
  return !!content?.starters && !content.harness;
}

const same = (a, b) => typeof b === 'string' && String(a ?? '').trimEnd() === b.trimEnd();

/** True when the text is empty, or still the language's starter or boilerplate. */
export function isUntouched(content, lang) {
  const text = content?.text ?? '';
  return !text.trim() || same(text, content?.starters?.[lang]) || same(text, BOILERPLATES[lang]);
}

/** The code a language starts from in this block: its challenge starter, else the boilerplate. */
export function starterFor(content, lang) {
  return content?.starters?.[lang] ?? BOILERPLATES[lang];
}

/**
 * Resets a block's code to its starter: just this language (its draft is
 * dropped too), or every language (all drafts dropped). Tests and stdin stay.
 */
export function resetCode(content, lang, { all = false } = {}) {
  const current = content || {};
  const next = { ...current, text: starterFor(current, lang) ?? '' };
  const drafts = all ? {} : { ...(current.drafts || {}) };
  delete drafts[lang];
  if (Object.keys(drafts).length) next.drafts = drafts;
  else delete next.drafts;
  return next;
}

/**
 * The block's content after switching language. Each language keeps its own
 * draft: the current text is saved under the old language, and the new one
 * gets its saved draft, else its challenge starter, else (when the old text was
 * never edited) its boilerplate, else the text carries over unchanged. A
 * default title follows the language; test cases and stdin are shared.
 */
export function switchLanguage(content, oldLang, newLang) {
  const current = content || {};
  if (oldLang === newLang) return { ...current, linkedBlockId: null };
  const text = current.text ?? '';
  const untouched = isUntouched(current, oldLang);
  const drafts = { ...(current.drafts || {}) };
  if (untouched) delete drafts[oldLang];
  else drafts[oldLang] = text;

  const nextText = drafts[newLang] ?? current.starters?.[newLang] ?? (untouched ? BOILERPLATES[newLang] ?? text : text);
  const next = { ...current, text: nextText, linkedBlockId: null };
  if (Object.keys(drafts).length) next.drafts = drafts;
  else delete next.drafts;
  if (Object.values(DEFAULT_TITLES).includes(current.title) && DEFAULT_TITLES[newLang]) next.title = DEFAULT_TITLES[newLang];
  return next;
}
