// The terminal's Python, page side (see python.worker.js). One worker for all
// terminal tabs, one job at a time. input() works when the page is
// cross-origin isolated (SharedArrayBuffer); Ctrl+C raises KeyboardInterrupt,
// and a second Ctrl+C throws the interpreter away if it won't stop.

let worker = null;
let ctl = null; // Int32Array [state, length] on the shared stdin buffer
let data = null;
let interruptFlag = null;
let nextId = 1;
let current = null; // { id, handlers, resolve }
let queue = Promise.resolve();
const enc = new TextEncoder();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./python.worker.js', import.meta.url));
  let stdinSab = null;
  let intSab = null;
  if (typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated) {
    stdinSab = new SharedArrayBuffer(8 + (1 << 20));
    intSab = new SharedArrayBuffer(4);
    ctl = new Int32Array(stdinSab, 0, 2);
    data = new Uint8Array(stdinSab, 8);
    interruptFlag = new Int32Array(intSab);
  }
  worker.postMessage({ type: 'init', stdin: stdinSab, interrupt: intSab });
  worker.onmessage = ({ data: m }) => {
    const job = current;
    if (!job || m.id !== job.id) return;
    const h = job.handlers;
    if (m.type === 'out') h.onOut?.(m.text);
    else if (m.type === 'err') h.onErr?.(m.text);
    else if (m.type === 'status') h.onStatus?.(m.text);
    else if (m.type === 'stdin') Promise.resolve(h.readLine ? h.readLine() : null).then(give);
    else if (m.type === 'done') { current = null; job.resolve(m); }
  };
  worker.onerror = (e) => {
    const job = current;
    current = null;
    job?.handlers.onErr?.(`Python stopped unexpectedly: ${e.message || 'worker error'}\n`);
    job?.resolve({ code: 1, files: [] });
  };
  return worker;
}

// hand the waiting program a line (or null: end of input)
function give(line) {
  if (!ctl) return;
  if (line == null) ctl[1] = -1;
  else {
    const bytes = enc.encode(line).slice(0, data.length);
    data.set(bytes);
    ctl[1] = bytes.length;
  }
  Atomics.store(ctl, 0, 1);
  Atomics.notify(ctl, 0);
}

function call(message, handlers = {}) {
  const run = () => new Promise((resolve) => {
    const id = nextId++;
    current = { id, handlers, resolve };
    getWorker().postMessage({ ...message, id });
  });
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

export const canTypeIntoPython = () => typeof SharedArrayBuffer !== 'undefined' && !!globalThis.crossOriginIsolated;

/** Ctrl+C: KeyboardInterrupt. Called twice while still running, restarts Python. */
let lastInterrupt = 0;
export function interruptPython() {
  if (!current) return;
  const now = Date.now();
  if (now - lastInterrupt < 1500 || !interruptFlag) {
    const job = current;
    current = null;
    worker?.terminate();
    worker = null;
    queue = Promise.resolve();
    job.handlers.onErr?.('\n(Python restarted — it didn’t stop on Ctrl+C)\n');
    job.resolve({ code: 130, files: [] });
    return;
  }
  lastInterrupt = now;
  interruptFlag[0] = 2; // SIGINT
  if (ctl && Atomics.load(ctl, 0) === 0) give(null); // waiting in input(): let it see the interrupt
}

/**
 * Run a script, `-c` code or `-m` module.
 * files: [[absPath, bytes]] to put in Python's disk first; returns the files it changed.
 * → { code, files }
 */
export const runPython = ({ mode, target, argv, cwd, files, stdinText }, handlers) => call({ type: 'run', mode, target, argv, cwd, files, stdinText }, handlers);
export const startRepl = ({ cwd, files }, handlers) => call({ type: 'repl-start', cwd, files }, handlers);
export const replLine = (line, cwd, handlers, { reset = false } = {}) => call({ type: 'repl', line, cwd, reset }, handlers);
export const pip = (args, handlers) => call({ type: 'pip', args }, handlers);
