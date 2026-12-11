import { Type, Heading1, Heading2, Heading3, List, Bold, Italic, Underline as UnderlineIcon, Code, AlignLeft, AlignCenter, AlignRight, AlignJustify } from 'lucide-react';

/**
 * Shared between FormatToolbar (the on-selection BubbleMenu) and
 * EditorToolbar (the always-on right-side rail) so both stay in sync —
 * one definition of what "format this text" means, two different places
 * to trigger it from.
 */
export const FORMAT_ACTIONS = [
  { id: 'paragraph', label: 'Paragraph', icon: Type, run: (e) => e.chain().focus().setParagraph().run(), isActive: (e) => e.isActive('paragraph') },
  { id: 'h1', label: 'Heading 1', icon: Heading1, run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run(), isActive: (e) => e.isActive('heading', { level: 1 }) },
  { id: 'h2', label: 'Heading 2', icon: Heading2, run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(), isActive: (e) => e.isActive('heading', { level: 2 }) },
  { id: 'h3', label: 'Heading 3', icon: Heading3, run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run(), isActive: (e) => e.isActive('heading', { level: 3 }) },
  { id: 'bullet', label: 'Bullet List', icon: List, run: (e) => e.chain().focus().toggleBulletList().run(), isActive: (e) => e.isActive('bulletList') },
  { id: 'bold', label: 'Bold', icon: Bold, run: (e) => e.chain().focus().toggleBold().run(), isActive: (e) => e.isActive('bold') },
  { id: 'italic', label: 'Italic', icon: Italic, run: (e) => e.chain().focus().toggleItalic().run(), isActive: (e) => e.isActive('italic') },
  { id: 'underline', label: 'Underline', icon: UnderlineIcon, run: (e) => e.chain().focus().toggleUnderline().run(), isActive: (e) => e.isActive('underline') },
  { id: 'code', label: 'Inline Code', icon: Code, run: (e) => e.chain().focus().toggleCode().run(), isActive: (e) => e.isActive('code') },
];

// Text alignment of the paragraphs/headings in the selection. Left is the
// default, so it's "active" when nothing else is set.
const alignActive = (e, value) => (value === 'left'
  ? !['center', 'right', 'justify'].some((v) => e.isActive({ textAlign: v }))
  : e.isActive({ textAlign: value }));
export const ALIGN_ACTIONS = [
  { id: 'left', label: 'Align left', shortcut: 'Mod+Shift+L', icon: AlignLeft },
  { id: 'center', label: 'Align centre', shortcut: 'Mod+Shift+E', icon: AlignCenter },
  { id: 'right', label: 'Align right', shortcut: 'Mod+Shift+R', icon: AlignRight },
  { id: 'justify', label: 'Justify', shortcut: 'Mod+Shift+J', icon: AlignJustify },
].map((a) => ({
  ...a,
  run: (e) => (a.id === 'left' ? e.chain().focus().unsetTextAlign().run() : e.chain().focus().setTextAlign(a.id).run()),
  isActive: (e) => alignActive(e, a.id),
}));

// The rail's compact/default state — kept short on purpose (the point is
// quick access without the rail eating a third of the screen width).
export const QUICK_FORMAT_IDS = ['bold', 'italic', 'code'];
