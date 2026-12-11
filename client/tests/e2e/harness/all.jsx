import { useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import '../../../src/index.css';
import { DialogProvider } from '../../../src/components/DialogProvider';
import { createEmbedExtension } from '../../../src/components/editor/createEmbedExtension';
import { EmbedContext } from '../../../src/components/editor/EmbedContext';
import { createBlockStore } from '../../../src/components/editor/blockStore';
import CodeBlock from '../../../src/components/CodeBlock';
import PseudocodeBlock from '../../../src/components/PseudocodeBlock';
import DiagramBlock from '../../../src/components/DiagramBlock';
import { newDiagramContent } from '../../../src/components/diagrams/templates';
import * as Extra from './extra.js';

const store = createBlockStore();
store.set({ id: 'b1', type: 'code', language: 'javascript', content: { text: 'const a = 1;\nconsole.log(a);\n', title: 'demo' } });
store.set({ id: 'b2', type: 'diagram', content: newDiagramContent('array') });
store.set({ id: 'b3', type: 'diagram', content: { diagramType: 'freestyle', title: '', snapshots: [{
  strokes: [],
  shapes: [
    { type: 'rect', x: 60, y: 60, w: 80, h: 60, color: '#e8e6d9', width: 2, t: 1 },
    { type: 'circle', x: 220, y: 60, w: 70, h: 70, color: '#3b82f6', width: 2, t: 2 },
    { type: 'rect', x: 400, y: 200, w: 90, h: 50, color: '#ef4444', width: 2, t: 3 },
  ],
  labels: [{ x: 70, y: 200, text: 'hello', color: '#e8e6d9', t: 4 }],
  groups: {},
}] } });
store.set({ id: 'b4', type: 'pseudocode', content: { text: 'FOR i ← 1 TO n\n  PRINT i', title: 'loop' } });
window.__store = store;

const EXT = [
  createEmbedExtension({ name: 'codeEmbed', Component: CodeBlock, label: 'code block', needsAllBlocks: true }),
  createEmbedExtension({ name: 'diagramEmbed', Component: DiagramBlock, label: 'diagram' }),
  createEmbedExtension({ name: 'pseudocodeEmbed', Component: PseudocodeBlock, label: 'pseudocode block' }),
];

function App() {
  const editor = useEditor({
    extensions: [StarterKit, ...(Extra.extensions || []), ...EXT],
    content: { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Intro paragraph text here' }] },
      { type: 'codeEmbed', attrs: { blockId: 'b1' } },
      { type: 'diagramEmbed', attrs: { blockId: 'b2' } },
      { type: 'diagramEmbed', attrs: { blockId: 'b3' } },
      { type: 'pseudocodeEmbed', attrs: { blockId: 'b4' } },
      { type: 'paragraph', content: [{ type: 'text', text: 'End' }] },
    ] },
  });
  window.__editor = editor;
  const ctx = useMemo(() => ({ store, readOnly: false, missingIds: new Set(), onUpdateBlock: (id, u) => store.patch(id, u), onNavigateToNote: () => {} }), []);
  return (
    <DialogProvider>
      <EmbedContext.Provider value={ctx}>
        <div className="mx-auto max-w-3xl p-10">{Extra.Toolbar && <Extra.Toolbar editor={editor} />}<EditorContent editor={editor} className="note-prose" /></div>
      </EmbedContext.Provider>
    </DialogProvider>
  );
}
createRoot(document.getElementById('root')).render(<App />);
