import { useRef, useContext } from 'react';
import Editor from '@monaco-editor/react';
import { Copy, FileCode, FileDown, TextCursorInput } from 'lucide-react';
import { ThemeContext } from '../lib/themeContext';
import CopyButton from './CopyButton';
import { useContextMenu, inTextField } from './contextMenuUtils';
import { blockMenuItems } from './editor/blockActions';
import { makeEditorActions, editorMenuItems } from './editor/codeEditorMenu';

const SYMBOLS = [
  { label: '←', title: 'Assignment' },
  { label: '≠', title: 'Not Equal' },
  { label: '≤', title: 'Less or Equal' },
  { label: '≥', title: 'Greater or Equal' },
  { label: '∑', title: 'Sum' },
  { label: '∏', title: 'Product' },
  { label: '√', title: 'Square Root' },
  { label: '∞', title: 'Infinity' },
  { label: '∈', title: 'Element Of' },
  { label: '∉', title: 'Not Element Of' },
  { label: '∩', title: 'Intersection' },
  { label: '∪', title: 'Union' },
  { label: '∴', title: 'Therefore' },
  { label: 'AND', title: 'Logical AND' },
  { label: 'OR', title: 'Logical OR' },
  { label: 'NOT', title: 'Logical NOT' },
  { label: '→', title: 'Right Arrow' },
];

export default function PseudocodeBlock({ block, onUpdate, readOnly = false, blockActions = null, height: fixedHeight = null }) {
  const code = block.content?.text || '';
  const editorRef = useRef(null);
  const titleRef = useRef(null);
  const { theme } = useContext(ThemeContext) || {};
  const menu = useContextMenu();
  // Grows with the content (like code blocks) unless the block was resized.
  const height = fixedHeight || Math.max(140, Math.min(560, code.split('\n').length * 22 + 36));

  const downloadFile = () => {
    const base = (block.content?.title || 'pseudocode').trim().replace(/[^\w.-]+/g, '_') || 'pseudocode';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([code], { type: 'text/plain' }));
    a.download = /\.[a-z0-9]+$/i.test(base) ? base : `${base}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const onContextMenu = (e) => {
    if (inTextField(e)) return;
    menu.open(e, [
      ...editorMenuItems(makeEditorActions(() => editorRef.current), { readOnly, comments: false }),
      '-',
      { label: 'Copy all', icon: Copy, onSelect: () => navigator.clipboard.writeText(code).catch(() => {}) },
      { label: 'Copy as Markdown', icon: FileCode, onSelect: () => navigator.clipboard.writeText(`\`\`\`\n${code}${code.endsWith('\n') ? '' : '\n'}\`\`\`\n`).catch(() => {}) },
      { label: 'Download as .txt', icon: FileDown, onSelect: downloadFile },
      '-',
      !readOnly && { label: 'Rename block', icon: TextCursorInput, onSelect: () => titleRef.current?.focus() },
      ...blockMenuItems(blockActions),
    ]);
  };

  const handleEditorWillMount = (monaco) => {
    monaco.editor.defineTheme('pseudocode-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: { 'editor.background': '#161617', 'editor.lineHighlightBackground': '#1e1e20' },
    });
    monaco.editor.defineTheme('pseudocode-light', {
      base: 'vs',
      inherit: true,
      rules: [],
      colors: { 'editor.background': '#f0f0ee', 'editor.lineHighlightBackground': '#e8e8e5' },
    });
  };

  const handleEditorMount = (editor) => {
    editorRef.current = editor;
  };

  const handleEditorChange = (value) => {
    onUpdate({ content: { ...block.content, text: value } });
  };

  const insertSymbol = (symbol) => {
    if (editorRef.current) {
      const editor = editorRef.current;
      const selection = editor.getSelection();
      
      const textToInsert = symbol === 'AND' || symbol === 'OR' || symbol === 'NOT' ? ` ${symbol} ` : symbol;

      editor.executeEdits('pseudocode-toolbar', [
        {
          range: selection,
          text: textToInsert,
          forceMoveMarkers: true
        }
      ]);
      editor.focus();
    }
  };

  return (
    <div onContextMenu={onContextMenu} className="flex flex-col group rounded-xl overflow-hidden border border-divider shadow-lg bg-surface-sunk">
      <div className="flex items-center gap-1 p-2 bg-surface-sunk border-b border-divider overflow-x-auto custom-scrollbar">
        <span className="text-[10px] font-bold text-ink-muted uppercase tracking-wider mr-2 shrink-0">Pseudocode</span>
        {readOnly ? (
          block.content?.title ? <span className="text-xs text-ink-soft mr-2 shrink-0">{block.content.title}</span> : null
        ) : (
          <input
            ref={titleRef}
            type="text"
            placeholder="Name this block..."
            value={block.content?.title || ''}
            onChange={(e) => onUpdate({ content: { ...block.content, title: e.target.value } })}
            className="bg-transparent border-none outline-none text-xs text-ink-soft placeholder:text-ink-muted mr-2 w-32 focus:text-ink transition-colors shrink-0"
          />
        )}
        <div className="w-px h-4 bg-divider mr-1 shrink-0" />
        {!readOnly && SYMBOLS.map((sym, i) => (
          <button
            key={i}
            onClick={() => insertSymbol(sym.label)}
            title={sym.title}
            className="px-2 py-1 bg-surface-sunk hover:bg-primary/20 hover:text-primary text-ink-soft text-xs rounded transition-colors font-mono shrink-0"
          >
            {sym.label}
          </button>
        ))}
        <span className="ml-auto pl-2">
          <CopyButton text={code} title="Copy all the pseudocode in this block" />
        </span>
      </div>

      <div data-resize-area className="relative p-2" style={{ height }}>
        <Editor
          height="100%"
          defaultLanguage="python"
          theme={theme === 'light' ? 'pseudocode-light' : 'pseudocode-dark'}
          value={code}
          beforeMount={handleEditorWillMount}
          onMount={handleEditorMount}
          onChange={handleEditorChange}
          options={{
            minimap: { enabled: false },
            fontSize: 14,
            fontFamily: "'JetBrains Mono', 'Fira Code', Consolas, monospace",
            lineHeight: 1.6,
            padding: { top: 16, bottom: 16 },
            scrollBeyondLastLine: false,
            smoothScrolling: true,
            cursorBlinking: 'smooth',
            cursorSmoothCaretAnimation: true,
            formatOnPaste: true,
            wordWrap: 'on',
            contextmenu: false,
            renderLineHighlight: 'all',
            readOnly: readOnly,
            scrollbar: {
              vertical: 'visible',
              horizontal: 'visible',
              useShadows: false,
              verticalScrollbarSize: 10,
              horizontalScrollbarSize: 10,
            }
          }}
        />
      </div>
      {menu.element}
    </div>
  );
}
