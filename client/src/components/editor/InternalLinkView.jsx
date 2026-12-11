import { useContext } from 'react';
import { NodeViewWrapper } from '@tiptap/react';
import { EmbedContext } from './EmbedContext';

export default function InternalLinkView({ node }) {
  const { onNavigateToNote } = useContext(EmbedContext);
  const { noteId, notebookId, title } = node.attrs;

  return (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      className="internal-link inline cursor-pointer text-primary hover:underline"
      onClick={() => onNavigateToNote(noteId, notebookId)}
    >
      📎 {title}
    </NodeViewWrapper>
  );
}
