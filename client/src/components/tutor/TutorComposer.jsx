import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUp, Code2, GraduationCap, TextSelect, X } from 'lucide-react';
import { COMMANDS, MODE_BLURBS, MODE_LABELS } from '../../lib/tutor/modes';
import { handleUserText, switchMode } from '../../lib/tutor/controller';
import * as bus from '../../lib/tutor/bus';
import { APP_COMMANDS, COMMAND_HELP, EASE, chip, chipX, fieldInput, fieldShell, pop, sendBtn, textLink } from './ui';

const MAX_HEIGHT = 160;
const PLACEHOLDER = 'Ask, or type / for commands';
const ALL_COMMANDS = [...new Set([...Object.keys(COMMANDS), ...Object.keys(COMMAND_HELP)])];

/**
 * Autosizing message box with a "/" command helper. `inputId` lets the panel
 * focus it; `prefill` ({ text, key }) replaces the text whenever its key
 * changes; `available` is false with no note open, which leaves only the app
 * commands; `agent` is state.agent, for the Stop link.
 */
export default function TutorComposer({ debugActive, inputId, prefill, available = true, agent }) {
  const inputRef = useRef(null);
  const tutorState = bus.useTutorState();
  const selection = tutorState.selection;
  const mode = tutorState.session?.mode ?? 'tutor';
  const showMode = available && mode !== 'tutor' && !!MODE_LABELS[mode];
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(null); // the text the helper was closed on
  const [prefilled, setPrefilled] = useState(prefill?.key);
  const listId = useId();

  // a new prefill replaces the text (adjusted during render, not in an effect)
  if (prefill?.key !== prefilled) {
    setPrefilled(prefill?.key);
    if (prefill?.text != null) { setText(prefill.text); setActive(0); }
  }
  useEffect(() => {
    if (prefill?.key == null) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [prefill?.key]);

  const commands = available ? ALL_COMMANDS : ALL_COMMANDS.filter((c) => APP_COMMANDS.includes(c));
  const typing = /^\/[a-z]*$/i.test(text) ? text.toLowerCase() : null;
  const matches = typing ? commands.filter((c) => c.startsWith(typing)) : [];
  const open = matches.length > 0 && dismissed !== text && !(matches.length === 1 && matches[0] === typing);
  const index = Math.min(active, Math.max(0, matches.length - 1));

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden';
  }, [text]);

  const change = (value) => {
    setText(value);
    setActive(0);
  };
  const send = () => {
    const t = text.trim();
    if (!t) return;
    change('');
    handleUserText(t);
  };
  const complete = (cmd) => {
    change(`${cmd} `);
    inputRef.current?.focus();
  };

  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        setActive((index + step + matches.length) % matches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        complete(matches[index]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault(); // keeps the hint overlay's Esc from firing too
        setDismissed(text);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const running = !!agent?.running;
  const stepText = Number.isFinite(agent?.step) && agent.step > 0 ? `step ${agent.step} of 4` : '';

  return (
    <div className="relative shrink-0 bg-paper px-3 pb-3 pt-2">
      <AnimatePresence>
      {open && (
        <motion.ul
          key="commands"
          id={listId}
          role="listbox"
          aria-label="Commands"
          {...pop}
          style={{ transformOrigin: '50% 100%' }}
          className="absolute inset-x-3 bottom-full mb-1 overflow-hidden rounded-xl border border-divider-strong bg-paper py-1"
        >
          {matches.map((cmd, i) => (
            <li
              key={cmd}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === index}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => complete(cmd)}
              className={`relative isolate flex cursor-pointer items-baseline gap-2.5 px-3 py-1.5 text-xs transition-colors ${i === index ? 'text-ink' : 'text-ink-soft'}`}
            >
              {i === index && (
                <motion.span layoutId={`${listId}-active`} transition={{ type: 'tween', duration: 0.14, ease: EASE }} aria-hidden="true" className="absolute inset-0 -z-10 bg-accent-wash" />
              )}
              <span className={`mono w-14 shrink-0 font-medium transition-colors ${i === index ? 'text-accent' : 'text-ink'}`}>{cmd}</span>
              <span className="truncate text-ink-muted">{COMMAND_HELP[cmd]}</span>
            </li>
          ))}
        </motion.ul>
      )}
      </AnimatePresence>
      {running && (
        <p className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] leading-4 text-ink-muted">
          <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
          <span className="min-w-0 truncate">{stepText || 'Working…'}</span>
          <button type="button" onClick={() => bus.stopAgent?.()} className={`${textLink} ml-auto text-[11px]`}>Stop</button>
        </p>
      )}
      {/* what the next message is in, and about: two small chips that arrive and leave quietly */}
      <AnimatePresence initial={false}>
        {showMode && (
          <motion.p key="mode" {...pop} style={{ transformOrigin: '0% 100%' }} className="mb-1.5 flex px-0.5">
            <span className={`${chip} border-accent/25 bg-accent-wash text-ink-soft`}>
              <GraduationCap size={12} aria-hidden="true" className="shrink-0 text-accent" />
              <span className="min-w-0 truncate" title={MODE_BLURBS[mode]}>{MODE_LABELS[mode]} mode</span>
              <button
                type="button"
                onClick={() => switchMode('tutor')}
                aria-label="Back to tutor mode"
                title="Back to tutor mode"
                className={chipX}
              >
                <X size={11} aria-hidden="true" />
              </button>
            </span>
          </motion.p>
        )}
        {selection && (
          <motion.p key="selection" {...pop} style={{ transformOrigin: '0% 100%' }} className="mb-1.5 flex items-center gap-2 px-0.5 text-[11px] leading-4 text-ink-muted">
            <span className={`${chip} border-divider bg-surface text-ink-soft`}>
              {selection.kind === 'code' ? <Code2 size={12} aria-hidden="true" className="shrink-0 text-ink-muted" /> : <TextSelect size={12} aria-hidden="true" className="shrink-0 text-ink-muted" />}
              <span className="min-w-0 truncate" title={selection.label}>{selection.label}</span>
              <button
                type="button"
                onClick={() => bus.clearTutorSelection()}
                aria-label="Remove selection"
                className={chipX}
              >
                <X size={11} aria-hidden="true" />
              </button>
            </span>
            {!text.trim() && (
              <span className="ml-auto flex shrink-0 items-center gap-2">
                <button type="button" onClick={() => handleUserText('Explain this')} className={`${textLink} text-[11px]`}>Explain</button>
                <button type="button" onClick={() => handleUserText('Review this')} className={`${textLink} text-[11px]`}>Review</button>
              </span>
            )}
          </motion.p>
        )}
      </AnimatePresence>
      <div className={`${fieldShell} py-1.5 pl-3.5 pr-1.5 ${debugActive ? 'ring-accent/40' : ''}`}>
        <textarea
          ref={inputRef}
          id={inputId}
          value={text}
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          aria-label="Message Spaxe AI"
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open ? `${listId}-${index}` : undefined}
          aria-autocomplete="list"
          placeholder={debugActive ? 'Answer the question above…' : selection ? 'Ask about the selection…' : PLACEHOLDER}
          className={`${fieldInput} max-h-40 py-1`}
        />
        <button
          type="button"
          onClick={send}
          disabled={!text.trim()}
          aria-label="Send message"
          title="Send (Enter) · Shift+Enter for a new line"
          className={sendBtn}
        >
          <ArrowUp size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
