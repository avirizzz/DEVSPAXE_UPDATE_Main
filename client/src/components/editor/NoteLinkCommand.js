import { Extension } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import { ReactRenderer } from '@tiptap/react';
import tippy from 'tippy.js';
import NoteLinkMenu from './NoteLinkMenu';

// Same reasoning as SlashCommandPluginKey in SlashCommand.js — without a
// distinct key, two @tiptap/suggestion instances in one editor collide.
const NoteLinkPluginKey = new PluginKey('noteLinkCommand');

/** The "[[" note-link trigger, built on @tiptap/suggestion like the "/" menu. `allNotes` lives in extension storage and is updated via the `setNoteLinkNotes` command, so the extension is not rebuilt when the list changes. */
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
