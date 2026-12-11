import { supabase } from './supabase';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001/api';

// opts: { compileOnly, filename, args } — the terminal compiles (g++, javac) before it runs, and passes ./a.out's arguments
export async function executeCode(language, code, stdin = '', { compileOnly = false, filename, args } = {}) {
  const lang = language.toLowerCase();

  // JavaScript runs in-browser via sandboxed iframe — no backend needed
  if (lang === 'javascript' || lang === 'js') {
    return executeJavaScript(code, stdin);
  }

  // HTML/CSS runs in iframe preview (handled separately by CodeBlock component)
  if (lang === 'html' || lang === 'css') {
    return { output: '', error: 'HTML/CSS uses preview mode.' };
  }

  try {
    // /api/execute requires a signed-in session — it runs arbitrary code
    // server-side and must never be reachable anonymously.
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) {
      return { output: '', error: 'You must be signed in to run code.' };
    }

    const response = await fetch(`${API_URL}/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ language: lang, code, stdin, compileOnly, filename, args }),
    });

    const result = await response.json();

    // Surface specific server-side error codes to the user
    if (response.status === 401) {
      return {
        output: '',
        error: result.error || 'Your session has expired — please sign in again.',
      };
    }
    if (response.status === 429) {
      return {
        output: '',
        error: result.error || 'Rate limit reached — please wait a moment before running again.',
      };
    }
    if (response.status === 503) {
      return {
        output: '',
        error: result.error || 'The server is busy — please try again in a few seconds.',
      };
    }
    if (!response.ok) {
      return {
        output: '',
        error: result.error || `Server returned an error (${response.status}).`,
      };
    }

    return {
      output: result.output || '',
      error: result.error || '',
      exitCode: result.exitCode,
    };
  } catch (err) {
    // Network-level failures (server down, CORS, DNS)
    return {
      output: '',
      error: `Could not reach the execution server. Is the backend running?\n(${err.message})`,
    };
  }
}

// Runs the same program once per stdin (test cases) in a single request.
// JavaScript runs in the browser, so it's just looped locally; each case's
// stdin reaches the program as the global string __STDIN__.
export async function executeBatch(language, code, stdins) {
  const lang = language.toLowerCase();
  if (lang === 'javascript' || lang === 'js') {
    const results = [];
    for (let i = 0; i < stdins.length; i++) results.push(await executeJavaScript(code, stdins[i]));
    return results;
  }
  if (lang === 'html' || lang === 'css') {
    return stdins.map(() => ({ output: '', error: 'HTML/CSS has no program output to test.' }));
  }

  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    return stdins.map(() => ({ output: '', error: 'You must be signed in to run tests.' }));
  }

  let response;
  try {
    response = await fetch(`${API_URL}/execute-batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ language: lang, code, stdins }),
    });
  } catch (err) {
    return stdins.map(() => ({ output: '', error: `Could not reach the execution server. Is the backend running?\n(${err.message})` }));
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result.error || `Server returned an error (${response.status}).`;
    return stdins.map(() => ({ output: '', error: message }));
  }
  return Array.isArray(result.results) ? result.results : stdins.map(() => ({ output: '', error: 'Malformed response from server.' }));
}

// Runs the user's Python through the server's tracing harness (sys.settrace)
// and returns a snapshots[] array — one entry per executed line, with that
// line's locals — so a trace viewer can scrub through the student's own
// code the same way DiagramBlock scrubs through an algorithm simulation.
export async function traceCode(language, code, stdin = '') {
  const lang = language.toLowerCase();
  if (lang !== 'python') {
    return { output: '', error: 'Execution tracing currently supports Python only.', trace: [] };
  }

  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) {
      return { output: '', error: 'You must be signed in to trace code.', trace: [] };
    }

    const response = await fetch(`${API_URL}/trace`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ language: lang, code, stdin }),
    });

    const result = await response.json();

    if (!response.ok) {
      return { output: '', error: result.error || `Server returned an error (${response.status}).`, trace: [] };
    }

    return {
      output: result.output || '',
      error: result.error || '',
      exitCode: result.exitCode,
      trace: Array.isArray(result.trace) ? result.trace : [],
      truncated: !!result.truncated,
    };
  } catch (err) {
    return { output: '', error: `Could not reach the execution server. Is the backend running?\n(${err.message})`, trace: [] };
  }
}

// Escapes the one sequence that can break out of the <script> block we embed
// user code into below: if the user's source contains the literal text
// "</script" (inside a string, a regex, or a comment — the HTML parser
// doesn't know or care), the browser closes our <script> tag right there
// and everything after it renders as inert markup instead of running. The
// inserted backslash is semantically a no-op everywhere JS could legally
// contain this sequence (an escaped "/" in a string or regex literal, or
// just extra text in a comment) while being opaque to the HTML tokenizer.
function escapeScriptClose(code) {
  return code.replace(/<\/script/gi, '<\\/script');
}

// The browser has no stdin, so the program's input is handed over as a global
// string, __STDIN__ ('' when there is none). Challenge starters read it.
function executeJavaScript(code, stdin = '') {
  return new Promise((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.style.display = 'none';
    iframe.sandbox = 'allow-scripts';
    document.body.appendChild(iframe);

    let output = [];
    let error = '';
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('message', handler);
      if (iframe.parentNode) document.body.removeChild(iframe);
    };

    // Removing the iframe tears down everything running inside it —
    // including a Worker stuck in an infinite loop — immediately. Unlike
    // running user code directly on the iframe's own thread, a stuck
    // Worker here never blocks this timeout (or the rest of the page)
    // from firing, since Workers run on their own thread by design.
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ output: output.join('\n'), error: 'Execution timed out (5s limit)' });
    }, 5000);

    const handler = (event) => {
      if (event.source !== iframe.contentWindow) return;
      const msg = event.data;
      if (msg.type === 'console') {
        output.push(msg.args.map(a => typeof a === 'object' ? JSON.stringify(a, null, 2) : String(a)).join(' '));
      } else if (msg.type === 'error') {
        error = msg.message;
      } else if (msg.type === 'done') {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        cleanup();
        resolve({ output: output.join('\n'), error });
      }
    };

    window.addEventListener('message', handler);

    // The user's code runs inside a dedicated Worker, created from within
    // this sandboxed (opaque-origin) iframe. Two properties, both needed:
    //  - the Worker inherits the iframe's opaque origin, so it still has
    //    no access to this app's cookies/storage, same as before;
    //  - the Worker gets its own thread, so a `while(true){}` in user code
    //    can no longer block the host tab's main thread and prevent our
    //    own timeout from ever running (the iframe-is-same-thread approach
    //    this replaced could hang the whole tab on exactly that input).
    const safeCode = escapeScriptClose(code);
    const html = `<!DOCTYPE html><html><body><script>
      const workerSource = ${JSON.stringify(`
        function __fmt(a) {
          if (typeof a === 'object' && a !== null) {
            try { return JSON.stringify(a); } catch (e) { return String(a); }
          }
          return a;
        }
        console.log = (...args) => postMessage({ type: 'console', args: args.map(__fmt) });
        console.warn = (...args) => postMessage({ type: 'console', args: ['[warn]', ...args.map(__fmt)] });
        console.error = (...args) => postMessage({ type: 'console', args: ['[error]', ...args.map(__fmt)] });
        self.__STDIN__ = ${escapeScriptClose(JSON.stringify(String(stdin ?? '')))};
        try {
      `)}
        + ${JSON.stringify(safeCode)}
        + ${JSON.stringify(`
        } catch (e) {
          postMessage({ type: 'error', message: e && e.toString ? e.toString() : String(e) });
        }
        postMessage({ type: 'done' });
      `)};

      try {
        const blob = new Blob([workerSource], { type: 'application/javascript' });
        const worker = new Worker(URL.createObjectURL(blob));
        worker.onmessage = (e) => parent.postMessage(e.data, '*');
        worker.onerror = (e) => {
          parent.postMessage({ type: 'error', message: e.message || 'Worker error' }, '*');
          parent.postMessage({ type: 'done' }, '*');
        };
      } catch (e) {
        parent.postMessage({ type: 'error', message: e.toString() }, '*');
        parent.postMessage({ type: 'done' }, '*');
      }
    </${'script'}></body></html>`;

    iframe.srcdoc = html;
  });
}
