import { supabase } from '../supabase';

// A C, C++ or Java program running on the DEVSPAXE server, talked to while it
// runs (server: POST /api/run and friends): its output arrives as it's
// printed, and each line you type is sent to it — so scanf / cin / Scanner
// ask and wait the way they do in a real terminal.

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001/api';

/**
 * → { started, done: Promise<exit code>, send(text), eof(), kill() }
 *   | { unsupported: true } (an older server without /api/run) | { error }
 */
export async function runInteractive({ language, code, filename, args = [], onOut, onErr }) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) return { error: 'You must be signed in to run code.' };
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` };
  let res;
  try {
    res = await fetch(`${API_URL}/run`, { method: 'POST', headers, body: JSON.stringify({ language, code, filename, args }) });
  } catch (e) {
    return { error: `Could not reach the execution server. Is the backend running?\n(${e.message})` };
  }
  if (res.status === 404) return { unsupported: true };
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    return { error: j.error || `Server returned an error (${res.status}).` };
  }

  let id = null;
  let markStarted;
  const started = new Promise((r) => { markStarted = r; });
  const done = (async () => {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let code = 1;
    try {
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          let ev;
          try { ev = JSON.parse(buf.slice(0, i)); } catch { ev = null; }
          buf = buf.slice(i + 1);
          if (!ev) continue;
          if (ev.type === 'started') { id = ev.id; markStarted(); }
          else if (ev.type === 'out') onOut?.(ev.data);
          else if (ev.type === 'err') onErr?.(ev.data);
          else if (ev.type === 'exit') code = ev.code;
        }
      }
    } catch { onErr?.('\n(lost the connection to the server)\n'); }
    markStarted();
    return code;
  })();

  // input goes in order, one request after another
  let chain = Promise.resolve();
  const post = (path, body) => {
    chain = chain.then(() => (id ? fetch(`${API_URL}/run/${id}/${path}`, { method: 'POST', headers, body: JSON.stringify(body) }).catch(() => {}) : null));
    return chain;
  };
  return {
    started,
    done,
    send: (text) => post('input', { data: text }),
    eof: () => post('input', { eof: true }),
    kill: () => post('kill', {}),
  };
}
