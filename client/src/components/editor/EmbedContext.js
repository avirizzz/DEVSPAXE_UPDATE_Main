import { createContext } from 'react';
import { createBlockStore } from './blockStore';

// Shared by every embed NodeView (and the inline note-link view) — provided
// once by TiptapNoteBody. Kept out of Node.configure(...) because these are
// live, per-note values, and a Context is a pattern the hooks lint rules
// can reason about where a third-party configure() call can't be.
export const EmbedContext = createContext({
  store: createBlockStore(),
  readOnly: true,
  missingIds: new Set(),
  onUpdateBlock: () => {},
  onNavigateToNote: () => {},
});
