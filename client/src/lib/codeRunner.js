import { supabase } from './supabase';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001/api';

export async function executeCode(language, code, stdin = '') {
  const lang = language.toLowerCase();

  // JavaScript runs in-browser via sandboxed iframe — no backend needed
  if (lang === 'javascript' || lang === 'js') {
    return executeJavaScript(code);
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
      body: JSON.stringify({ language: lang, code, stdin }),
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

function executeJavaScript(code) {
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
    <\/script></body></html>`;

    iframe.srcdoc = html;
  });
}
