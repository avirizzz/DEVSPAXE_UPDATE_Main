import { createContext } from 'react';
import { createBlockStore } from './blockStore';

// Shared by every embed NodeView and the inline note-link view; provided once by TiptapNoteBody. A Context rather than Node.configure, since the values are live and per-note.
export const EmbedContext = createContext({
  store: createBlockStore(),
  readOnly: true,
  missingIds: new Set(),
  onUpdateBlock: () => {},
  onNavigateToNote: () => {},
});
