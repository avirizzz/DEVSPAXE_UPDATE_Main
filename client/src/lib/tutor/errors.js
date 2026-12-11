// Turns a raw error message into three guiding hints plus a source location.
// Pure module: no DOM, no React. Never produces solution code.
import { ERROR_TABLE, UNKNOWN_ENTRY } from './errorTable';

const CAP = 8192;
const EXIT_TEXT = { 139: 'Segmentation fault', 136: 'Floating point exception', 137: 'Killed' };

function normalizeLang(language) {
  const l = String(language || '').toLowerCase().trim();
  if (l === 'c++' || l === 'cpp') return 'cpp';
  if (l === 'js' || l === 'javascript') return 'javascript';
  return l;
}

// Keep the start and end of very long output so regexes stay fast.
function capText(text) {
  const s = String(text ?? '');
  return s.length > CAP * 2 ? `${s.slice(0, CAP)}\n${s.slice(-CAP)}` : s;
}

export function matchError(text, language) {
  const lang = normalizeLang(language);
  const t = capText(text);
  for (const entry of ERROR_TABLE) {
    if (lang && !entry.langs.includes('*') && !entry.langs.includes(lang)) continue;
    const m = entry.test.exec(t);
    if (m) return { entry, captures: m };
  }
  return null;
}

const NO_LOC = { line: null, col: null, symbol: null, via: null };

function traceLocation(t, lang) {
  if (lang === 'python') {
    const re = /File "([^"]*)", line (\d+)/g;
    let found = null;
    let m;
    while ((m = re.exec(t))) {
      const f = m[1];
      if (/site-packages|lib\/python/.test(f)) continue;
      if (f === '<exec>' || f.endsWith('script.py')) found = { line: Number(m[2]), col: null };
    }
    return found;
  }
  if (lang === 'cpp' || lang === 'c') {
    const m = /\b[\w./-]+\.(?:c|cc|cpp|cxx|h|hpp):(\d+):(\d+)?:?\s*(?:fatal )?error:/.exec(t);
    return m ? { line: Number(m[1]), col: m[2] ? Number(m[2]) : null } : null;
  }
  if (lang === 'java') {
    const c = /(\w+\.java):(\d+): error:/.exec(t);
    if (c) return { line: Number(c[2]), col: null };
    const re = /\bat\s+([\w.$<>]+)\((\w+\.java):(\d+)\)/g;
    let m;
    while ((m = re.exec(t))) {
      if (/^(?:java|jdk|sun)\./.test(m[1])) continue;
      return { line: Number(m[3]), col: null };
    }
  }
  return null;
}

function findSymbol(code, symbol) {
  const re = new RegExp(`(?<![\\w$])${symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`);
  const lines = String(code).split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trimStart().startsWith('//')) continue;
    const m = re.exec(lines[i]);
    if (m) return { line: i + 1, col: m.index + 1 };
  }
  return null;
}

function symbolOf(hit) {
  if (!hit || !hit.entry.symbol) return null;
  return hit.entry.symbol(hit.captures) || null;
}

export function parseErrorLocation(text, { language, code } = {}) {
  const lang = normalizeLang(language);
  const t = capText(text);
  const hit = matchError(t, lang);
  const symbol = symbolOf(hit);
  const total = typeof code === 'string' ? code.split('\n').length : null;

  const tr = traceLocation(t, lang);
  if (tr && !(total !== null && tr.line > total) && tr.line >= 1) {
    return { line: tr.line, col: tr.col, symbol, via: 'trace' };
  }
  if (symbol && typeof code === 'string') {
    const f = findSymbol(code, symbol);
    if (f) return { line: f.line, col: f.col, symbol, via: 'symbol' };
  }
  return symbol ? { ...NO_LOC, symbol } : { ...NO_LOC };
}

function fill(template, name) {
  return template.replaceAll('{name}', name || 'that name');
}

export function explainError({ error, language, code, stdin, exitCode } = {}) {
  const text = capText(error);
  const blank = !text.trim();
  let hit = null;
  if (blank) {
    if (exitCode) hit = matchError('', language);
  } else {
    hit = matchError(text, language);
  }
  if (!hit && exitCode && EXIT_TEXT[exitCode]) hit = matchError(EXIT_TEXT[exitCode], language);

  const location = parseErrorLocation(text, { language, code });
  if (!hit) {
    const u = UNKNOWN_ENTRY;
    return { entryId: u.id, kind: u.kind, hints: [u.kind, u.cause, u.question], location };
  }

  const { entry } = hit;
  const name = symbolOf(hit);
  const noStdin = !String(stdin ?? '').trim();
  const cause = noStdin && entry.noInput ? entry.noInput.cause : entry.cause;
  const question = noStdin && entry.noInput ? entry.noInput.question : entry.question;
  const kind = fill(entry.kind, name);
  return {
    entryId: entry.id,
    kind,
    hints: [kind, fill(cause, name), fill(question, name)],
    location,
  };
}
