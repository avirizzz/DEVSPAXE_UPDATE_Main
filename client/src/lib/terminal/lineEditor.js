import { shellSyntaxError } from '../minish';

// The line editor behind every prompt in the terminal — the shell's, Python's
// ">>> ", `read`, input(): cursor keys, history, Ctrl+A/E/U/K/W/L, word jumps,
// Tab completion, and lines that wrap past the edge of the screen.
//
// term: { write(s), flushed() → Promise, cursorX() → column, cols() }
// readLine(prompt, opts) → Promise<string | null (Ctrl+D) | false (Ctrl+C)>
//   opts: { history: [] (shared, mutated), complete: async (buf, pos) → { start, items: [{ text, display }] },
//           continuation: true (keep reading while the shell says the command isn't finished) }

const KEYS = {
  '\x1b[A': 'up', '\x1bOA': 'up', '\x1b[B': 'down', '\x1bOB': 'down',
  '\x1b[C': 'right', '\x1bOC': 'right', '\x1b[D': 'left', '\x1bOD': 'left',
  '\x1b[H': 'home', '\x1bOH': 'home', '\x1b[1~': 'home', '\x1b[7~': 'home',
  '\x1b[F': 'end', '\x1bOF': 'end', '\x1b[4~': 'end', '\x1b[8~': 'end',
  '\x1b[3~': 'delete',
  '\x1b[1;5C': 'wordRight', '\x1b[1;3C': 'wordRight', '\x1bf': 'wordRight',
  '\x1b[1;5D': 'wordLeft', '\x1b[1;3D': 'wordLeft', '\x1bb': 'wordLeft',
  '\x1b\x7f': 'killWordLeft', '\x1bd': 'killWordRight',
};

/** Is this shell text unfinished — an open quote, `do` without `done`, a trailing `|`? */
export function isIncomplete(text) {
  if (/\\$/.test(text)) return true;
  let q = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '\\' && q === '"') i++; else if (c === q) q = null; }
    else if (c === '\\') i++;
    else if (c === '#' && (i === 0 || /\s/.test(text[i - 1]))) { while (i < text.length && text[i] !== '\n') i++; }
    else if (c === '"' || c === "'") q = c;
  }
  if (q) return true;
  const here = text.match(/<<-?\s*['"]?(\w+)['"]?/);
  if (here && !new RegExp(`\\n\\s*${here[1]}\\s*(\\n|$)`).test(text)) return true;
  const err = shellSyntaxError(text);
  return !!err && /before the end|unexpected end|^expected "\}"/.test(err);
}

// A multi-line command as one history line, the way bash keeps it
export function historyLine(text) {
  return text.split('\n').reduce((acc, line) => {
    const l = line.trim();
    if (!acc) return l;
    if (!l) return acc;
    return /(\bdo|\bthen|\belse|\{|\||&&|\|\||;)$/.test(acc) ? `${acc} ${l}` : `${acc}; ${l}`;
  }, '');
}

const visible = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''); // eslint-disable-line no-control-regex

export function createLineEditor(term) {
  let reader = null;
  let typeahead = '';

  const isReading = () => !!reader;

  function render(r) {
    const cols = Math.max(1, term.cols());
    let s = '';
    const up = Math.floor(r.lastAbs / cols);
    if (up) s += `\x1b[${up}A`;
    s += '\r';
    if (r.startCol) s += `\x1b[${r.startCol}C`;
    s += '\x1b[J';
    s += r.buf;
    const endAbs = r.startCol + r.buf.length;
    if (r.buf.length && endAbs % cols === 0) s += '\r\n'; // past the last column: be on the next row, not "about to wrap"
    const tAbs = r.startCol + r.pos;
    const back = Math.floor(endAbs / cols) - Math.floor(tAbs / cols);
    if (back > 0) s += `\x1b[${back}A`;
    s += '\r';
    if (tAbs % cols) s += `\x1b[${tAbs % cols}C`;
    r.lastAbs = tAbs;
    term.write(s);
  }

  // typing at the end of the line: just print it
  function insert(r, text) {
    const atEnd = r.pos === r.buf.length;
    r.buf = r.buf.slice(0, r.pos) + text + r.buf.slice(r.pos);
    r.pos += text.length;
    r.tabs = 0;
    if (!atEnd) { render(r); return; }
    const cols = Math.max(1, term.cols());
    let s = text;
    const abs = r.startCol + r.pos;
    if (abs % cols === 0) s += '\r\n';
    r.lastAbs = abs;
    term.write(s);
  }

  async function start(r) {
    r.ready = false;
    reader = r;
    if (r.prompt) term.write(r.prompt);
    await term.flushed();
    if (reader !== r) return;
    r.startCol = Math.min(term.cursorX(), Math.max(0, term.cols() - 1));
    r.lastAbs = r.startCol;
    r.ready = true;
    if (r.buf) render(r);
    if (typeahead) { const t = typeahead; typeahead = ''; feed(t); }
  }

  // after something async (Tab completion, Ctrl+L): take keys typed meanwhile
  function resume(r) {
    r.ready = true;
    if (reader === r && typeahead) { const t = typeahead; typeahead = ''; feed(t); }
  }

  function finish(r, value) {
    if (reader === r) reader = null;
    r.resolve(value);
  }

  function readLine(prompt = '', opts = {}) {
    return new Promise((resolve) => {
      start({ ...opts, prompt, basePrompt: prompt, resolve, buf: opts.initial || '', pos: (opts.initial || '').length, lines: [], hIndex: opts.history ? opts.history.length : 0, saved: '', tabs: 0, startCol: 0, lastAbs: 0 });
    });
  }

  function enter(r) {
    if (r.pos !== r.buf.length) { r.pos = r.buf.length; render(r); }
    term.write('\r\n');
    const all = [...r.lines, r.buf].join('\n');
    if (r.continuation && all.trim() && isIncomplete(all)) {
      r.lines.push(r.buf);
      r.buf = '';
      r.pos = 0;
      r.prompt = '> ';
      start(r);
      return;
    }
    finish(r, all);
  }

  const wordLeft = (r) => { let p = r.pos; while (p > 0 && /\s/.test(r.buf[p - 1])) p--; while (p > 0 && !/[\s/]/.test(r.buf[p - 1])) p--; if (p === r.pos && p > 0) p--; return p; };
  const wordRight = (r) => { let p = r.pos; while (p < r.buf.length && /\s/.test(r.buf[p])) p++; while (p < r.buf.length && !/[\s/]/.test(r.buf[p])) p++; if (p === r.pos && p < r.buf.length) p++; return p; };

  async function clearScreen(r) {
    r.ready = false;
    term.write('\x1b[H\x1b[2J');
    if (r.prompt) term.write(r.prompt);
    await term.flushed();
    r.startCol = term.cursorX();
    r.lastAbs = r.startCol;
    render(r);
    resume(r);
  }

  async function complete(r) {
    if (!r.complete) return;
    r.ready = false;
    let result = null;
    try { result = await r.complete(r.buf, r.pos); } catch { /* nothing to offer */ }
    if (reader !== r) return;
    try { await applyCompletion(r, result); } finally { resume(r); }
  }

  async function applyCompletion(r, result) {
    const items = result?.items || [];
    if (!items.length) { term.write('\x07'); return; }
    const word = r.buf.slice(result.start, r.pos);
    if (items.length === 1) {
      const t = items[0].text;
      const tail = t.slice(word.length) + (t.endsWith('/') ? '' : ' ');
      if (t.startsWith(word)) insert(r, tail);
      else { r.buf = r.buf.slice(0, result.start) + t + (t.endsWith('/') ? '' : ' ') + r.buf.slice(r.pos); r.pos = result.start + t.length + (t.endsWith('/') ? 0 : 1); render(r); }
      return;
    }
    let common = items[0].text;
    for (const it of items) { let k = 0; while (k < common.length && k < it.text.length && common[k] === it.text[k]) k++; common = common.slice(0, k); }
    if (common.length > word.length && common.startsWith(word)) { insert(r, common.slice(word.length)); return; }
    r.tabs += 1;
    if (r.tabs < 2) { term.write('\x07'); return; }
    // second Tab: list them
    r.tabs = 0;
    const pos = r.pos;
    r.pos = r.buf.length;
    render(r);
    term.write('\r\n');
    const names = items.map((it) => it.display || it.text);
    const width = Math.min(Math.max(...names.map((n) => visible(n).length)) + 2, term.cols());
    const per = Math.max(1, Math.floor(term.cols() / width));
    let s = '';
    names.slice(0, 300).forEach((n, k) => { s += n + ' '.repeat(Math.max(0, width - visible(n).length)); if ((k + 1) % per === 0) s += '\r\n'; });
    if (names.length % per) s += '\r\n';
    if (names.length > 300) s += `… and ${names.length - 300} more\r\n`;
    term.write(s);
    r.pos = pos;
    await start(r);
  }

  function key(r, k) {
    switch (k) {
      case '\r': enter(r); return;
      case '\x7f': case '\b':
        if (r.pos > 0) { r.buf = r.buf.slice(0, r.pos - 1) + r.buf.slice(r.pos); r.pos -= 1; render(r); }
        return;
      case '\x03': // Ctrl+C
        term.write('^C\r\n');
        finish(r, false);
        return;
      case '\x04': // Ctrl+D
        if (!r.buf && !r.lines.length) { finish(r, null); return; }
        if (r.pos < r.buf.length) { r.buf = r.buf.slice(0, r.pos) + r.buf.slice(r.pos + 1); render(r); }
        return;
      case '\x01': r.pos = 0; render(r); return;
      case '\x05': r.pos = r.buf.length; render(r); return;
      case '\x02': if (r.pos > 0) { r.pos -= 1; render(r); } return;
      case '\x06': if (r.pos < r.buf.length) { r.pos += 1; render(r); } return;
      case '\x0b': r.buf = r.buf.slice(0, r.pos); render(r); return;
      case '\x15': r.buf = r.buf.slice(r.pos); r.pos = 0; render(r); return;
      case '\x17': { const p = wordLeft(r); r.buf = r.buf.slice(0, p) + r.buf.slice(r.pos); r.pos = p; render(r); return; }
      case '\x0c': clearScreen(r); return;
      case '\t': complete(r); return;
      default: break;
    }
    const name = KEYS[k];
    if (!name) return;
    if (name === 'left' && r.pos > 0) r.pos -= 1;
    else if (name === 'right' && r.pos < r.buf.length) r.pos += 1;
    else if (name === 'home') r.pos = 0;
    else if (name === 'end') r.pos = r.buf.length;
    else if (name === 'delete' && r.pos < r.buf.length) r.buf = r.buf.slice(0, r.pos) + r.buf.slice(r.pos + 1);
    else if (name === 'wordLeft') r.pos = wordLeft(r);
    else if (name === 'wordRight') r.pos = wordRight(r);
    else if (name === 'killWordLeft') { const p = wordLeft(r); r.buf = r.buf.slice(0, p) + r.buf.slice(r.pos); r.pos = p; }
    else if (name === 'killWordRight') { const p = wordRight(r); r.buf = r.buf.slice(0, r.pos) + r.buf.slice(p); }
    else if (name === 'up' && r.history && r.hIndex > 0) {
      if (r.hIndex === r.history.length) r.saved = r.buf;
      r.hIndex -= 1;
      r.buf = r.history[r.hIndex];
      r.pos = r.buf.length;
    } else if (name === 'down' && r.history && r.hIndex < r.history.length) {
      r.hIndex += 1;
      r.buf = r.hIndex === r.history.length ? r.saved : r.history[r.hIndex];
      r.pos = r.buf.length;
    } else return;
    render(r);
  }

  /** Keys typed while a prompt is open. Anything after Enter waits for the next prompt. */
  function feed(data) {
    let i = 0;
    while (i < data.length) {
      const r = reader;
      if (!r || !r.ready) { typeahead += data.slice(i); return; }
      const c = data[i];
      if (c === '\x1b') {
        const m = data.slice(i).match(/^\x1b(\[[0-9;?]*[A-Za-z~]|O[A-Za-z]|[\s\S])?/); // eslint-disable-line no-control-regex
        i += m[0].length;
        key(r, m[0]);
        continue;
      }
      const text = data.slice(i).match(/^[^\x00-\x1f\x7f]+/); // eslint-disable-line no-control-regex
      if (text) { insert(r, text[0].replace(/\n/g, '')); i += text[0].length; continue; }
      i += 1;
      key(r, c === '\n' ? '\r' : c);
    }
  }

  return {
    readLine,
    feed,
    isReading,
    /** keys that arrived while no prompt was open */
    queue(data) { typeahead += data; },
    takeTypeahead() { const t = typeahead; typeahead = ''; return t; },
    /** the open prompt, after the screen changed size */
    redraw() { if (reader?.ready) render(reader); },
    /** output arrived while an empty prompt waits (a program printing "Name: "): start the input after it */
    async refresh() {
      const r = reader;
      if (!r || !r.ready || r.buf) return;
      r.ready = false;
      await term.flushed();
      if (reader !== r) return;
      r.startCol = Math.min(term.cursorX(), Math.max(0, term.cols() - 1));
      r.lastAbs = r.startCol;
      resume(r);
    },
    cancel() { if (reader) finish(reader, null); },
  };
}
