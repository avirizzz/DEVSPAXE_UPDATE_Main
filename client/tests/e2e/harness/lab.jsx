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
import * as Lab from './labExtra.js';

const store = createBlockStore();
const ml = `import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
from sklearn.linear_model import LinearRegression

x = np.arange(10).reshape(-1, 1)
y = 3 * x.ravel() + 2
m = LinearRegression().fit(x, y)
print("coef", round(m.coef_[0], 3))
plt.plot(x, y)
df = pd.DataFrame({"x": x.ravel(), "y": y})
df.head(3)
`;
store.set({ id: 'py1', type: 'code', language: 'python', content: { text: ml, title: 'ml' } });
store.set({ id: 'py2', type: 'code', language: 'python', content: { text: 'name = input()\nprint("hi", name)\nprint(len(df))\n', stdin: 'Ada', title: 'state' } });
(Lab.seed || (() => {}))(store);
window.__store = store;

const EXT = [
  createEmbedExtension({ name: 'codeEmbed', Component: CodeBlock, label: 'code block', needsAllBlocks: true }),
  ...(Lab.extensions || []),
];

function App() {
  const editor = useEditor({
    extensions: [StarterKit, ...(Lab.nodeExtensions || []), ...EXT],
    content: { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Lab' }] },
      ...(Lab.docBefore || []),
      { type: 'codeEmbed', attrs: { blockId: 'py1' } },
      { type: 'codeEmbed', attrs: { blockId: 'py2' } },
      ...(Lab.docAfter || []),
      { type: 'paragraph', content: [{ type: 'text', text: 'End' }] },
    ] },
  });
  window.__editor = editor;
  const ctx = useMemo(() => ({ store, readOnly: false, missingIds: new Set(), onUpdateBlock: (id, u) => store.patch(id, u), onNavigateToNote: () => {} }), []);
  return (
    <DialogProvider>
      <EmbedContext.Provider value={ctx}>
        <div className="mx-auto max-w-3xl p-10"><EditorContent editor={editor} className="note-prose" /></div>
      </EmbedContext.Provider>
    </DialogProvider>
  );
}
createRoot(document.getElementById('root')).render(<App />);
