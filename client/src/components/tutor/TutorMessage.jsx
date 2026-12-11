import { useId, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowUp, Code2, TextSelect, TriangleAlert } from 'lucide-react';
import { MODE_LABELS } from '../../lib/tutor/modes';
import { MAX_HINT_LEVEL, MAX_LEVEL } from '../../lib/tutor/ladder';
import { followUp, nextHintLevel, pointAt, runSkill, saveToNote, showSolution } from '../../lib/tutor/controller';
import useTypewriter from './useTypewriter';
import ActionChips from './ActionChips';
import ConfirmPrompt from './ConfirmPrompt';
import ChoicesPrompt from './ChoicesPrompt';
import { EASE, SKILL_LABELS, fieldInput, fieldShell, enter, isLevel, levelLabel, mark, metaLine, prose, sendBtn, shortModel, textLink, textLinkAccent } from './ui';

const TYPE_SPEED = 10;

// The typed copy is for the eye; a screen reader gets the whole text at once.
function TypedText({ text }) {
  const { shown, done, skip } = useTypewriter(text, { speed: TYPE_SPEED });
  return (
    <p onClick={done ? undefined : skip} className={`whitespace-pre-wrap break-words ${done ? '' : 'cursor-pointer'}`}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {shown}
        {!done && <span className="tutor-caret ml-px inline-block h-[1em] w-[2px] translate-y-[2px] rounded-full bg-accent" />}
        {/* the rest is laid out but unseen, so the reply is its final height from the first letter */}
        {!done && <span className="opacity-0">{text.slice(shown.length)}</span>}
      </span>
    </p>
  );
}

function Thinking({ reduced }) {
  return (
    <p className="flex items-center gap-2 text-xs text-ink-muted">
      <span aria-hidden="true" className="flex items-center gap-[3px] py-1">
        {[0, 1, 2].map((i) => (
          <motion.span
            key={i}
            className="block h-1 w-1 rounded-full bg-accent"
            initial={false}
            animate={reduced ? { opacity: 0.6 } : { opacity: [0.25, 1, 0.25], y: [0, -2, 0] }}
            transition={reduced ? { duration: 0 } : { duration: 1.2, repeat: Infinity, delay: i * 0.16, ease: 'easeInOut' }}
          />
        ))}
      </span>
      Thinking…
    </p>
  );
}

function sourceText(msg, fallback) {
  if (msg.source === 'local') return 'on device';
  if (msg.source !== 'ai' || msg.pending) return '';
  const name = shortModel(msg.model);
  return `AI${name ? ` · ${name}` : ''}${fallback ? ' · backup model' : ''}`;
}

function FollowUpForm({ msgId, onDone }) {
  const [text, setText] = useState('');
  const id = useId();
  const submit = (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    followUp(msgId, t);
    onDone();
  };
  return (
    <form onSubmit={submit} className={`${fieldShell} mt-2 py-1 pl-3 pr-1`}>
      <label htmlFor={id} className="sr-only">Follow-up question</label>
      <input
        id={id}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onDone(); } }}
        placeholder="Ask about this answer…"
        className={`${fieldInput} py-1 text-[13px]`}
      />
      <button type="submit" disabled={!text.trim()} aria-label="Ask" className={`${sendBtn} h-6 w-6`}>
        <ArrowUp size={12} aria-hidden="true" />
      </button>
    </form>
  );
}

const Dot = () => <span aria-hidden="true">·</span>;

/**
 * One message in the conversation. `typed` animates the text (the newest AI
 * reply only); `ladderTip` marks the latest ladder message of the problem in
 * hand, the one that offers the next rung; `solutionReady` is canShowSolution();
 * `latest` keeps the actions visible (older replies show them on hover/focus);
 * `available` is false when no note is open, which hides note-only actions.
 */
export default function TutorMessage({ msg, overlay, typed, ladderTip, solutionReady, aiOn, fallback, reduced, latest, available = true, delay = 0 }) {
  const [following, setFollowing] = useState(false);
  const [bornPending] = useState(!!msg.pending); // it was "Thinking…" first: the answer fades in over it
  const [confirming, setConfirming] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  if (msg.kind === 'divider') {
    return (
      <li className="flex items-center gap-3 py-1 text-[11px] leading-4 text-ink-muted">
        <span aria-hidden="true" className="h-px flex-1 bg-divider" />
        <span className="max-w-[75%] truncate">{msg.text}</span>
        <span aria-hidden="true" className="h-px flex-1 bg-divider" />
      </li>
    );
  }
  if (msg.kind === 'actions') return <ActionChips msg={msg} reduced={reduced} />;
  if (msg.kind === 'confirm') return <ConfirmPrompt msg={msg} reduced={reduced} />;
  if (msg.kind === 'choices') return <ChoicesPrompt msg={msg} reduced={reduced} />;

  if (msg.role === 'user') {
    return (
      <motion.li
        initial={reduced ? false : { opacity: 0, y: 8, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: reduced ? 0 : 0.26, ease: EASE, delay: reduced ? 0 : delay }}
        style={{ transformOrigin: '100% 100%' }}
        className="flex flex-col items-end"
      >
        {msg.about && (
          <p className="mb-0.5 flex max-w-[85%] items-center gap-1 text-[11px] leading-4 text-ink-muted">
            {/^[^·]*line/.test(msg.about) ? <Code2 size={11} aria-hidden="true" className="shrink-0" /> : <TextSelect size={11} aria-hidden="true" className="shrink-0" />}
            <span className="min-w-0 truncate">{msg.about}</span>
          </p>
        )}
        <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-accent-wash px-3.5 py-2 text-sm leading-relaxed text-ink">{msg.text}</p>
      </motion.li>
    );
  }

  const result = msg.result;
  const mode = MODE_LABELS[msg.mode] ? msg.mode : 'tutor';
  const solution = msg.level === MAX_LEVEL || msg.fullAnswer === true;
  const hasLevel = isLevel(msg.level);
  const target = result?.target ?? msg.target;
  const showing = overlay?.id === msg.id;
  const hints = !result?.hints?.length ? []
    : showing && Number.isInteger(overlay.level) ? result.hints.slice(0, overlay.level + 1) : result.hints.slice(0, 1);
  const title = result?.title;
  const body = msg.text && msg.text !== title ? msg.text : '';
  const suggestions = available ? (msg.suggestions || result?.suggestions || []).filter((id) => SKILL_LABELS[id]) : [];
  const settled = !msg.pending;
  const canMore = available && ladderTip && hasLevel && msg.level < MAX_HINT_LEVEL;
  const canSolve = available && ladderTip && hasLevel && msg.level >= MAX_HINT_LEVEL && !solution && solutionReady;
  const canShow = available && !!target;
  const canSave = available && settled && !msg.error;
  const canFollow = !msg.error;
  const moreLabel = mode === 'tutor' ? 'Another hint' : 'More help';
  const source = sourceText(msg, fallback || msg.fallback === true);

  const show = () => pointAt(result?.target ? result : { title: title ?? '', hints: [msg.text], target }, msg.id);
  const save = () => {
    if (msg.saved) return;
    setSaveFailed(!saveToNote(msg.id));
  };

  const actions = [];
  if (settled) {
    if (canMore) actions.push(<button key="more" type="button" onClick={() => nextHintLevel()} className={textLinkAccent}>{moreLabel}</button>);
    if (canShow) actions.push(<button key="show" type="button" onClick={show} aria-pressed={showing} className={showing ? textLinkAccent : textLink}>Show me</button>);
    if (canFollow) {
      actions.push(
        <button
          key="follow"
          type="button"
          aria-disabled={!aiOn}
          aria-expanded={following}
          title={aiOn ? 'Ask a question about this answer' : 'Follow-ups need the AI, which is not connected'}
          onClick={() => { if (aiOn) setFollowing((f) => !f); }}
          className={textLink}
        >
          Follow up
        </button>,
      );
    }
    if (canSave) {
      actions.push(
        <button
          key="save"
          type="button"
          onClick={save}
          aria-disabled={!!msg.saved}
          title={msg.saved ? 'Saved into the note' : saveFailed ? 'Could not save this one. Try again?' : 'Save into the note as a callout'}
          className={msg.saved ? `${textLinkAccent} aria-disabled:cursor-default aria-disabled:opacity-100 aria-disabled:hover:text-accent` : textLink}
        >
          {msg.saved ? 'Saved' : saveFailed ? 'Retry save' : 'Save'}
        </button>,
      );
    }
    if (canSolve && !confirming) {
      actions.push(<button key="solve" type="button" onClick={() => setConfirming(true)} className={textLinkAccent}>Show me the solution</button>);
    }
  }
  // the newest reply keeps its actions in view; older ones show them on hover or focus (always on touch)
  const reveal = latest || following || confirming
    ? ''
    : 'opacity-0 transition-opacity duration-200 ease-axis group-hover/msg:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100';

  return (
    <motion.li {...enter(reduced, delay)} className="group/msg">
      <article aria-label={mode === 'tutor' ? 'Spaxe AI reply' : `Spaxe AI ${MODE_LABELS[mode]} reply`}>
        <p className={`${metaLine} ${msg.error ? 'text-danger' : ''}`}>
          {msg.error ? <TriangleAlert size={11} aria-hidden="true" /> : <span aria-hidden="true" className={mark}>◆</span>}
          <span className={`font-medium ${msg.error ? '' : 'text-ink-soft'}`}>Spaxe AI</span>
          {mode !== 'tutor' && <><Dot /><span>{MODE_LABELS[mode]}</span></>}
          {solution ? (
            <><Dot /><span className="font-medium text-accent">Solution</span></>
          ) : hasLevel && (
            <><Dot /><span className="mono" title={`Hint level ${msg.level}`}>L{msg.level} {levelLabel(msg.level)}</span></>
          )}
          {source && <><Dot /><span title={msg.model || undefined}>{source}</span></>}
        </p>

        <div className={`mt-1 ${prose} ${msg.error ? 'text-ink-soft' : ''}`}>
          {msg.pending ? <Thinking reduced={reduced} /> : (
            <motion.div initial={bornPending && !reduced ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ duration: 0.3, ease: EASE }}>
              {title && <p className="mb-0.5 break-words font-semibold leading-snug text-ink">{title}</p>}
              {body && (typed ? <TypedText text={body} /> : <p className="whitespace-pre-wrap break-words">{body}</p>)}
              {hints.length > 0 && (
                <ol className="mt-2 space-y-1 text-[13px] leading-relaxed text-ink-soft">
                  {hints.map((h, i) => (
                    <li key={i} className="flex gap-2">
                      <span aria-hidden="true" className="mono shrink-0 text-[11px] leading-[1.6rem] text-accent">{i + 1}</span>
                      <span className="whitespace-pre-wrap break-words">{h}</span>
                    </li>
                  ))}
                </ol>
              )}
            </motion.div>
          )}
        </div>

        {actions.length > 0 && (
          <div className={`mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-muted ${reveal}`}>
            <span aria-hidden="true" className="text-ink-muted/70">↳</span>
            {actions.flatMap((a, i) => (i ? [<Dot key={`d${i}`} />, a] : [a]))}
          </div>
        )}

        {following && aiOn && <FollowUpForm msgId={msg.id} onDone={() => setFollowing(false)} />}

        {canSolve && confirming && (
          <div role="alertdialog" aria-label="Show the solution?" className="mt-2 text-[13px] leading-relaxed text-ink-soft">
            <p>This hands over the code and is recorded as needing the full answer. Show it?</p>
            <div className="mt-1 flex items-center gap-x-1.5 text-xs text-ink-muted">
              <button type="button" autoFocus className={`${textLinkAccent} font-medium`} onClick={() => { setConfirming(false); showSolution(); }}>Show the solution</button>
              <Dot />
              <button type="button" className={textLink} onClick={() => setConfirming(false)}>Not yet</button>
            </div>
          </div>
        )}
      </article>

      {settled && suggestions.length > 0 && (
        <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-muted">
          <span>Try</span>
          {suggestions.flatMap((id, i) => {
            const b = <button key={id} type="button" className={textLinkAccent} onClick={() => runSkill(id)}>{SKILL_LABELS[id]}</button>;
            return i ? [<Dot key={`d${id}`} />, b] : [b];
          })}
        </p>
      )}
    </motion.li>
  );
}
