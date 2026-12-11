import { createElement, Fragment } from 'react';
import TextStyle from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import { FontSize } from '../../../src/components/editor/FontSize';
import FormatToolbar from '../../../src/components/editor/FormatToolbar';
import EditorToolbar from '../../../src/components/editor/EditorToolbar';
export const extensions = [TextStyle, FontSize, TextAlign.configure({ types: ['heading', 'paragraph'] })];
export const Toolbar = ({ editor }) => createElement(Fragment, null, createElement(FormatToolbar, { editor }), createElement(EditorToolbar, { editor, commands: [] }));
