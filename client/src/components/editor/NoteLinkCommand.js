import { Extension } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import { ReactRenderer } from '@tiptap/react';
import tippy from 'tippy.js';
import NoteLinkMenu from './NoteLinkMenu';

// Same reasoning as SlashCommandPluginKey in SlashCommand.js — without a
// distinct key, two @tiptap/suggestion instances in one editor collide.
const NoteLinkPluginKey = new PluginKey('noteLinkCommand');

/**
 * The "[[" note-link trigger, ported from TextBlock.jsx's hand-rolled
 * caret-tracking to the same @tiptap/suggestion mechanism the "/" slash
 * command uses — same pattern, different trigger string and node type.
 * `allNotes` lives in the extension's own `storage` (Tiptap's documented
 * place for an extension's mutable runtime state) rather than a ref
 * captured at extension-creation time, so TiptapNoteBody can update it
 * whenever the notes list changes without rebuilding the extension —
 * via the `setNoteLinkNotes` command below (a method call, not a direct
 * `editor.storage.x = y` assignment, so it stays clean against the
 * immutability lint rule on the calling side; the mutation itself still
 * happens, just inside the extension's own command like Tiptap intends).
 */
export function createNoteLinkExtension() {
  return Extension.create({
    name: 'noteLinkCommand',

    addStorage() {
      return { notes: [] };
    },

    addCommands() {
      return {
        setNoteLinkNotes:
          (notes) =>
          ({ editor }) => {
            editor.storage.noteLinkCommand.notes = notes;
            return true;
          },
      };
    },

    addProseMirrorPlugins() {
      return [
        Suggestion({
          pluginKey: NoteLinkPluginKey,
          editor: this.editor,
          char: '[[',
          allowSpaces: false,
          items: ({ query, editor }) => {
            const q = query.toLowerCase();
            const notes = editor.storage.noteLinkCommand?.notes || [];
            return notes
              .filter((n) => n.title?.toLowerCase().includes(q))
              .slice(0, 6);
          },
          command: ({ editor, range, props }) => {
            editor
              .chain()
              .focus()
              .deleteRange(range)
              .insertContent({
                type: 'internalLink',
                attrs: { noteId: props.id, notebookId: props.notebook_id || null, title: props.title || 'Untitled Note' },
              })
              .insertContent(' ')
              .run();
          },
          render: () => {
            let component;
            let popup;

            return {
              onStart: (props) => {
                component = new ReactRenderer(NoteLinkMenu, {
                  props: { items: props.items, command: (item) => props.command(item) },
                  editor: props.editor,
                });
                popup = tippy(document.body, {
                  getReferenceClientRect: props.clientRect,
                  appendTo: () => document.body,
                  content: component.element,
                  showOnCreate: true,
                  interactive: true,
                  trigger: 'manual',
                  placement: 'bottom-start',
                });
              },
              onUpdate: (props) => {
                component.updateProps({ items: props.items, command: (item) => props.command(item) });
                popup?.setProps({ getReferenceClientRect: props.clientRect });
              },
              onKeyDown: (props) => {
                if (props.event.key === 'Escape') {
                  popup?.hide();
                  return true;
                }
                return component.ref?.onKeyDown(props) ?? false;
              },
              onExit: () => {
                popup?.destroy();
                component.destroy();
              },
            };
          },
        }),
      ];
    },
  });
}
