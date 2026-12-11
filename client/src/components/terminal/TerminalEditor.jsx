import { useEffect, useRef, useState } from 'react';
import Editor from '@monaco-editor/react';
import { Save, X, Link2 } from 'lucide-react';
import { fileLink, saveLinkedFile } from '../../lib/terminal/bus';
import { HOME } from '../../lib/terminal/termFs';

// The terminal's editor: what `nano file`, `vim file` and `code file` open,
// and what a click in the Files list opens. Ctrl+S saves (and, for a file that
// came from a note's block, saves it back into the note too); Esc closes.

const LANG = { py: 'python', js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', json: 'json', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', java: 'java', sh: 'shell', bash: 'shell', yml: 'yaml', yaml: 'yaml', md: 'markdown', html: 'html', css: 'css', sql: 'sql', go: 'go', rs: 'rust', rb: 'ruby', txt: 'plaintext', csv: 'plaintext', xml: 'xml' };
const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp)$/i;
const langOf = (path) => { const name = path.split('/').pop(); if (name === 'Dockerfile' || /\.dockerfile$/i.test(name)) return 'dockerfile'; return LANG[name.split('.').pop().toLowerCase()] || 'plaintext'; };
const pretty = (p) => (p.startsWith(`${HOME}/`) ? `~${p.slice(HOME.length)}` : p);

export default function TerminalEditor({ path, tfs, onClose, confirmAsync }) {
  const [text, setText] = useState(null);
  const [saved, setSaved] = useState('');
  const [image, setImage] = useState(null);
  const [status, setStatus] = useState('');
  const textRef = useRef('');
  const savedRef = useRef('');
  const isImage = IMAGE.test(path);
  const linked = fileLink(path);

  useEffect(() => {
    let url = null;
    let cancelled = false;
    (async () => {
      if (isImage) {
        try {
          const bytes = await tfs.fs.readBytes(tfs.host(path));
          url = URL.createObjectURL(new Blob([bytes], { type: /\.svg$/i.test(path) ? 'image/svg+xml' : `image/${path.split('.').pop().toLowerCase().replace('jpg', 'jpeg')}` }));
          if (!cancelled) setImage(url);
        } catch { if (!cancelled) setImage(''); }
        return;
      }
      let t = '';
      try { t = await tfs.fs.readFile(tfs.host(path)); } catch { /* a new file */ }
      if (cancelled) return;
      textRef.current = t;
      savedRef.current = t;
      setText(t);
      setSaved(t);
    })();
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [path, tfs, isImage]);

  const save = async () => {
    const t = textRef.current;
    await tfs.fs.writeFile(tfs.host(path), t);
    tfs.save();
    savedRef.current = t;
    setSaved(t);
    setStatus(saveLinkedFile(path, t) ? 'Saved — and into the note' : 'Saved');
  };
  const close = async () => {
    if (textRef.current !== savedRef.current && !(await confirmAsync('Close without saving?', `${pretty(path)} has changes that aren’t saved.`))) return;
    onClose();
  };
  const closeRef = useRef(close);
  const saveRef = useRef(save);
  useEffect(() => { closeRef.current = close; saveRef.current = save; });

  const dirty = text != null && text !== saved;
  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-paper" role="dialog" aria-label={`Editing ${pretty(path)}`} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); closeRef.current(); } }}>
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-divider px-3">
        <span className="mono truncate text-[12px] text-ink">{pretty(path)}</span>
        {dirty && <span className="label !text-[10px] !text-[#e6c47e]">modified</span>}
        {!dirty && status && <span className="label !text-[10px] !text-[#8fd6a4]">{status}</span>}
        {linked && <span className="label flex items-center gap-1 !text-[10px] !text-ink-muted" title="This file is a block in your note — saving updates the block"><Link2 size={11} aria-hidden="true" /> note block</span>}
        <span className="ml-auto" />
        {!isImage && (
          <button type="button" onClick={save} disabled={!dirty} className="mono flex items-center gap-1.5 px-2 py-1 text-[11px] text-ink hover:bg-surface-sunk disabled:text-ink-muted disabled:hover:bg-transparent">
            <Save size={12} aria-hidden="true" /> Save <kbd className="text-ink-muted">⌘S</kbd>
          </button>
        )}
        <button type="button" onClick={close} aria-label="Close the editor (Esc)" title="Close (Esc)" className="flex h-6 w-6 items-center justify-center text-ink-muted hover:bg-surface-sunk hover:text-ink">
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1">
        {isImage ? (
          <div className="flex h-full items-center justify-center overflow-auto p-4">
            {image ? <img src={image} alt={pretty(path)} className="max-h-full max-w-full bg-white" /> : <p className="mono text-[12px] text-ink-muted">{image === '' ? 'Couldn’t read this image.' : 'Loading…'}</p>}
          </div>
        ) : text == null ? (
          <p className="mono p-4 text-[12px] text-ink-muted">Opening…</p>
        ) : (
          <Editor
            height="100%"
            path={`term://${path}`}
            language={langOf(path)}
            theme="vs-dark"
            defaultValue={text}
            onChange={(v) => { textRef.current = v ?? ''; setText(v ?? ''); }}
            onMount={(ed, monaco) => {
              ed.focus();
              ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current());
              ed.addCommand(monaco.KeyCode.Escape, () => closeRef.current(), '!suggestWidgetVisible && !findWidgetVisible');
            }}
            options={{ minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, automaticLayout: true, padding: { top: 8 }, renderLineHighlight: 'line' }}
          />
        )}
      </div>
    </div>
  );
}
