import { ReactNodeViewRenderer } from '@tiptap/react';
import { InternalLinkSchema } from './InternalLinkSchema';
import InternalLinkView from './InternalLinkView';

export const InternalLinkNode = InternalLinkSchema.extend({
  addNodeView() {
    return ReactNodeViewRenderer(InternalLinkView, { stopEvent: () => true });
  },
});
