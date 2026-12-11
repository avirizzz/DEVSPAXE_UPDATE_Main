// "Don't give the answer away" guard for tutor replies below level 6.
//
// Layering: deterministic rules run first and are authoritative — if they
// flag a reply it is regenerated or stripped no matter what any model says.
// The cheap guard model can only add a flag (catching prose solutions or
// one-line code the rules miss); if it errors, rate-limits or answers
// garbage we fall back to the rules alone. We never fail open to code.
const prompts = require('./prompts');

const PLACEHOLDER = '[code removed: try writing this part yourself]';
const PLACEHOLDER_RE = /\[code removed: try writing this part yourself\]/;
const FENCE_RE = /```|~~~/;

// Code keywords are lowercase, so matching case-sensitively keeps
// sentence-initial prose ("For example…", "If the list…") out.
const KEYWORD_START = /^(?:def|class|function|for|while|if|elif|else|return|import|from|const|let|var|public|private|protected|static|int|void|char|bool|boolean|double|float|long|auto|struct|try|except|catch|finally|switch|case|break|continue|print|printf|console\.log|System\.out|#include|using|namespace|async|await|yield|lambda|fn|func|package|throw|raise|do|new|delete|template|typedef|enum)\b/;
const CODE_PUNCT = /[(){}[\];=<>]|=>|->|::/;
const LIST_ITEM = /^(?:[-*+•]|\d+[.)])\s/;

// A plain sentence: mostly ordinary words and ending like prose.
function looksLikeProse(t) {
  if (!/[.?!]$/.test(t)) return false;
  const tokens = t.split(/\s+/);
  const words = tokens.filter((w) => /^[A-Za-z][A-Za-z']*[,.?!:]?$/.test(w));
  return words.length >= 6 && words.length / tokens.length >= 0.7;
}

function isCodeLike(line) {
  const t = line.trim();
  if (!t || PLACEHOLDER_RE.test(t)) return false;
  if (LIST_ITEM.test(t)) return false;
  // Structural endings: statements, block openers, closing brackets.
  if (/[;{]$/.test(t) || /^[}\])]+[;,)]*$/.test(t)) return true;
  if (/^\/\/\s?\S/.test(t)) return true;
  if (looksLikeProse(t)) return false;
  if (KEYWORD_START.test(t) && (CODE_PUNCT.test(t) || /:$/.test(t))) return true;
  if (/^[A-Za-z_$][\w$.[\]'"]*\s*(?:[-+*/%&|^]?=|:=)\s*[^=\s]/.test(t)) return true; // assignment
  if (/^[A-Za-z_$][\w$.]*\s*\(.*\)\s*;?$/.test(t)) return true; // bare call
  if (/^(?:\t| {2,})/.test(line) && (KEYWORD_START.test(t) || CODE_PUNCT.test(t))) return true;
  return false;
}

// Runs of 3+ code-like lines. Blank lines inside a run neither break nor count.
function findRuns(lines) {
  const runs = [];
  let start = -1;
  let last = -1;
  let count = 0;
  const close = () => {
    if (count >= 3) runs.push([start, last]);
    start = -1; last = -1; count = 0;
  };
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    if (isCodeLike(line)) {
      if (start < 0) start = i;
      last = i;
      count++;
    } else {
      close();
    }
  });
  close();
  return runs;
}

// One-line bodies: a definition or loop whose body is on the same line.
const INLINE_PATTERNS = [
  /\bdef\s+\w+\s*\([^)\n]*\)\s*(?:->\s*[^:\n]+)?:\s*\S/,
  /\b(?:for|while|if)\s*\([^\n]*\)\s*\{[^}\n]*[^\s}][^}\n]*\}/,
  /\bfunction\b\s*[\w$]*\s*\([^)\n]*\)\s*\{[^}\n]*[^\s}][^}\n]*\}/,
  /=>\s*\{[^}\n]*[^\s}][^}\n]*\}/,
  /[\w$.]*\s*\([^)\n]*\)\s*\{[^}\n]*;[^}\n]*\}/,
  /\bfor\s+[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s+in\s+[\w.[\]()]+\s*:\s*[^\n]*(?:=|\(|\breturn\b)/,
  /\blambda\s+[\w\s,]*:\s*\S/,
];
const inlineMatch = (s) => {
  for (const re of INLINE_PATTERNS) {
    const m = re.exec(s);
    if (m) return m;
  }
  return null;
};

function ruleCheck(text) {
  const s = typeof text === 'string' ? text : '';
  const reasons = [];
  if (FENCE_RE.test(s)) reasons.push('code-fence');
  if (findRuns(s.split('\n')).length) reasons.push('code-lines');
  if (inlineMatch(s)) reasons.push('inline-code-body');
  return { givesAway: reasons.length > 0, reasons };
}

function stripCode(text) {
  let s = typeof text === 'string' ? text : '';
  // 1. Fenced blocks, including an unclosed fence running to the end.
  s = s.replace(/(```|~~~)[\s\S]*?(?:\1|$)/g, `\n${PLACEHOLDER}\n`);
  // 2. Runs of code-like lines.
  const lines = s.split('\n');
  const runs = findRuns(lines);
  for (let r = runs.length - 1; r >= 0; r--) {
    const [a, b] = runs[r];
    lines.splice(a, b - a + 1, PLACEHOLDER);
  }
  // 3. One-line bodies: an inline `code` span if that's where it is,
  //    otherwise from the match to the end of the line.
  s = lines
    .map((line) => {
      let out = line.replace(/`[^`\n]+`/g, (span) => (inlineMatch(span) ? PLACEHOLDER : span));
      for (let guard = 0; guard < 20; guard++) {
        const m = inlineMatch(out);
        if (!m) break;
        out = `${out.slice(0, m.index).trimEnd()} ${PLACEHOLDER}`.trim();
      }
      return out;
    })
    .join('\n');
  // 4. Collapse neighbouring placeholders and stray blank lines.
  const esc = PLACEHOLDER.replace(/[[\]]/g, '\\$&');
  s = s.replace(new RegExp(`${esc}(?:\\s*${esc})+`, 'g'), PLACEHOLDER);
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

async function modelSaysGivesAway({ text, level, chatFn }) {
  if (typeof chatFn !== 'function') return null;
  try {
    const label = prompts.ladder[String(level)]?.label;
    const res = await chatFn({
      messages: [
        { role: 'system', content: prompts.guard },
        { role: 'user', content: `Hint level: ${level}${label ? ` (${label})` : ''}\n<reply>\n${text}\n</reply>` },
      ],
      maxTokens: 20,
      temperature: 0,
      responseFormat: { type: 'json_object' },
    });
    const raw = typeof res === 'string' ? res : res?.text;
    const json = typeof raw === 'string' ? raw.match(/\{[\s\S]*\}/) : null;
    if (!json) return null;
    const parsed = JSON.parse(json[0]);
    return typeof parsed.givesAway === 'boolean' ? parsed.givesAway : null;
  } catch {
    return null; // errors / rate limits / garbage → rules only
  }
}

// Lines the student wrote themselves (their selection, `ownCode`) give nothing
// away when quoted back, so they come out before checking; so do code fences
// left empty by that. Anything new in the reply is still checked.
function withoutOwnLines(text, ownCode) {
  if (typeof ownCode !== 'string' || !ownCode.trim()) return text;
  const mine = new Set(ownCode.split('\n').map((l) => l.trim()).filter(Boolean));
  return text
    .split('\n')
    .filter((l) => !mine.has(l.trim()))
    .join('\n')
    .replace(/```[^\n`]*\n\s*```/g, '');
}

async function givesAway({ text, level, chatFn, ownCode }) {
  const checked = withoutOwnLines(text, ownCode);
  if (ruleCheck(checked).givesAway) return true;
  return (await modelSaysGivesAway({ text: checked, level, chatFn })) === true;
}

async function guardReply({ text, level, chatFn, regenerate, ownCode } = {}) {
  const original = typeof text === 'string' ? text : '';
  if (Number(level) === 6) return { text: original, guard: 'skipped-l6' };

  if (!(await givesAway({ text: original, level, chatFn, ownCode }))) return { text: original, guard: 'pass' };

  let retry = null;
  if (typeof regenerate === 'function') {
    try {
      const r = await regenerate();
      const t = typeof r === 'string' ? r : r?.text;
      if (typeof t === 'string' && t.trim()) retry = t;
    } catch {
      retry = null;
    }
  }
  if (retry !== null && !(await givesAway({ text: retry, level, chatFn, ownCode }))) {
    return { text: retry, guard: 'regenerated' };
  }
  return { text: stripCode(retry ?? original), guard: 'stripped' };
}

module.exports = { ruleCheck, stripCode, guardReply, isCodeLike, withoutOwnLines, PLACEHOLDER };
