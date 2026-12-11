// The page's one in-browser Python (see pyodide.worker.js). Runs go one at a
// time, in order; Stop throws the whole interpreter away (the only way to
// interrupt a runaway loop in a worker), and the next run starts a fresh one.

// Libraries the server's python3 doesn't have — code that imports one runs here instead.
export const BROWSER_PY_IMPORTS = /^\s*(?:import|from)\s+(numpy|pandas|sklearn|scipy|matplotlib|seaborn|statsmodels|sympy|networkx|PIL)\b/m;

let worker = null;
let nextId = 1;
const pending = new Map(); // id -> { resolve, onStatus }
let queue = Promise.resolve();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./pyodide.worker.js', import.meta.url));
  worker.onmessage = ({ data }) => {
    const job = pending.get(data.id);
    if (!job) return;
    if (data.type === 'status') { job.onStatus?.(data.text); return; }
    pending.delete(data.id);
    job.resolve(data);
  };
  worker.onerror = (e) => {
    for (const [id, job] of pending) {
      pending.delete(id);
      job.resolve({ output: '', error: `Python stopped unexpectedly: ${e.message || 'worker error'}`, images: [], tables: [], texts: [] });
    }
  };
  return worker;
}

/**
 * Run Python in the browser.
 * files: { "data.csv": "csv text" } written next to the code first.
 * → { output, error, images: [base64 png], tables: [{columns,index,rows,shape}], texts: [], repr }
 */
export function runPythonInBrowser(code, { files = {}, stdin = '', onStatus } = {}) {
  const run = () => new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, { resolve, onStatus });
    getWorker().postMessage({ id, code, files, stdin });
  });
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

/** Every stdin in turn (test cases), in the same interpreter. */
export async function runPythonBatchInBrowser(code, stdins, { files = {}, onStatus } = {}) {
  const results = [];
  for (const stdin of stdins) results.push(await runPythonInBrowser(code, { files, stdin, onStatus }));
  return results;
}

/** Stop whatever is running and forget all variables. */
export function restartBrowserPython() {
  if (worker) worker.terminate();
  worker = null;
  for (const [id, job] of pending) {
    pending.delete(id);
    job.resolve({ output: '', error: 'Stopped.', images: [], tables: [], texts: [], stopped: true });
  }
  queue = Promise.resolve();
}

export const browserPythonStarted = () => !!worker;
