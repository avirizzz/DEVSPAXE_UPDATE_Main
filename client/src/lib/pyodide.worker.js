/* global loadPyodide, importScripts */
// Python in the browser (Pyodide), for the ML side of notes: NumPy, pandas,
// scikit-learn, SciPy and matplotlib, none of which the server's python3 has.
// Runs in a worker so a long training loop never freezes the note; one
// worker is shared by every Python block on the page, so variables carry
// over between blocks the way a notebook's do. See pythonBrowser.js.
//
// Messages in:  { id, code, files: { "data.csv": "…" }, stdin }
// Messages out: { id, type: 'status', text } … then { id, type: 'done', output, error, images[], tables[], repr }

const INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.29.5/full/';
const MAX_OUTPUT = 200_000;

// Runs once after Pyodide loads: quiet matplotlib, and the helpers that turn
// figures and DataFrames into something the note can show.
const SETUP = `
import os, sys, io, json, base64, warnings
os.environ["MPLBACKEND"] = "AGG"
warnings.filterwarnings("ignore", message=".*non-interactive.*")
warnings.filterwarnings("ignore", message=".*Matplotlib is currently using agg.*")

_devspaxe_shown = []

def _devspaxe_table(value):
    if "pandas" not in sys.modules:
        return None
    import pandas as pd
    if isinstance(value, pd.Series):
        value = value.to_frame()
    if not isinstance(value, pd.DataFrame):
        return None
    df = value.head(100)
    return {
        "columns": [str(c) for c in df.columns],
        "index": [str(i) for i in df.index],
        "rows": json.loads(df.to_json(orient="values", default_handler=str)),
        "shape": list(value.shape),
    }

def display(*values):
    """Show a DataFrame as a table (or anything else as text) under the block."""
    for v in values:
        t = _devspaxe_table(v)
        _devspaxe_shown.append({"table": t} if t else {"text": repr(v)[:20000]})

def _devspaxe_after(value=None):
    out = {"images": [], "tables": [], "texts": [], "repr": None}
    for item in _devspaxe_shown:
        if "table" in item: out["tables"].append(item["table"])
        else: out["texts"].append(item["text"])
    _devspaxe_shown.clear()
    if "matplotlib.pyplot" in sys.modules:
        import matplotlib.pyplot as plt
        for num in plt.get_fignums():
            buf = io.BytesIO()
            plt.figure(num).savefig(buf, format="png", dpi=110, bbox_inches="tight")
            out["images"].append(base64.b64encode(buf.getvalue()).decode())
        plt.close("all")
    if value is not None:
        t = _devspaxe_table(value)
        if t: out["tables"].append(t)
        else: out["repr"] = repr(value)[:20000]
    return json.dumps(out)
`;

let pyodide = null;
let booting = null;

const post = (message) => self.postMessage(message);

async function boot(id) {
  if (pyodide) return pyodide;
  if (!booting) {
    booting = (async () => {
      post({ id, type: 'status', text: 'Starting Python… (the first run downloads it, then it’s cached)' });
      importScripts(`${INDEX_URL}pyodide.js`);
      const py = await loadPyodide({ indexURL: INDEX_URL });
      py.runPython(SETUP);
      return py;
    })();
  }
  pyodide = await booting;
  return pyodide;
}

// Tracebacks from runPythonAsync start with Pyodide's own frames — keep the user's part.
function cleanError(message) {
  const text = String(message || '');
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.includes('File "<exec>"'));
  return start > 0 ? ['Traceback (most recent call last):', ...lines.slice(start)].join('\n') : text;
}

self.onmessage = async ({ data }) => {
  const { id, code = '', files = {}, stdin = '' } = data || {};
  let output = '';
  let error = '';
  const append = (which) => (s) => {
    if (which === 'out') { if (output.length < MAX_OUTPUT) output += `${s}\n`; }
    else if (error.length < MAX_OUTPUT) error += `${s}\n`;
  };
  try {
    const py = await boot(id);
    // datasets from the note, readable by name: pd.read_csv("data.csv")
    for (const [name, text] of Object.entries(files)) {
      try { py.FS.writeFile(name, text); } catch { /* bad name — skip it */ }
    }
    await py.loadPackagesFromImports(code, {
      messageCallback: (m) => { if (/^Loading /.test(m)) post({ id, type: 'status', text: m.replace(/^Loading /, 'Installing ').replace(/,\s*/g, ', ') }); },
      errorCallback: () => {},
    });
    post({ id, type: 'status', text: 'Running…' });
    py.setStdout({ batched: append('out') });
    py.setStderr({ batched: append('err') });
    const lines = String(stdin).split('\n');
    let next = 0;
    py.setStdin({ stdin: () => (next < lines.length ? lines[next++] : undefined) }); // undefined = end of input

    let value;
    try {
      value = await py.runPythonAsync(code, { filename: '<exec>' });
    } catch (e) {
      error += cleanError(e.message);
    }
    const after = py.globals.get('_devspaxe_after');
    // nothing on the last line: call with no argument (a JS null would arrive as a `jsnull` object, not None)
    const extras = JSON.parse(value === undefined || value === null ? after() : after(value));
    after.destroy();
    if (value && typeof value.destroy === 'function') value.destroy();
    post({ id, type: 'done', output, error: error.trim(), ...extras });
  } catch (e) {
    post({ id, type: 'done', output, error: `Python couldn't start: ${e.message || e}`, images: [], tables: [], texts: [], repr: null });
  }
};
