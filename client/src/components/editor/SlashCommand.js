import { Extension } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import { ReactRenderer } from '@tiptap/react';
import tippy from 'tippy.js';
import SlashCommandMenu from './SlashCommandMenu';

// @tiptap/suggestion defaults every instance to the SAME plugin key unless
// given its own — two Suggestion-based extensions in one editor (this one
// and the "[[" note-link extension) would otherwise collide with
// "Adding different instances of a keyed plugin (suggestion$)".
const SlashCommandPluginKey = new PluginKey('slashCommand');

/**
 * Tiptap's own documented pattern for a "/" menu — replaces the hand-rolled
 * caret-tracking this app's note-link [[ trigger uses, for this one
 * trigger specifically. Selecting an item runs its `command(editor, range)`,
 * which is responsible for deleting the "/query" range and inserting
 * whatever it wants (a plain node, or — for embeds — creating the backing
 * `blocks` row first, then inserting the embed node that references it).
 */
export function createSlashCommandExtension(commandList) {
  return Extension.create({
    name: 'slashCommand',

    addOptions() {
      return { suggestion: {} };
    },

    addProseMirrorPlugins() {
      return [
        Suggestion({
          pluginKey: SlashCommandPluginKey,
          editor: this.editor,
          char: '/',
          allowSpaces: false,
          items: ({ query }) => {
            const q = query.toLowerCase();
            // `hidden` commands only turn up once something is typed (e.g. /turing).
            return commandList.filter(
              (c) => (!c.hidden || q) && (c.keywords.includes(q) || c.label.toLowerCase().startsWith(q))
            );
          },
          command: ({ editor, range, props }) => {
            editor.chain().focus().deleteRange(range).run();
            props.run(editor);
          },
          render: () => {
            let component;
            let popup;

            return {
              onStart: (props) => {
                component = new ReactRenderer(SlashCommandMenu, {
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
