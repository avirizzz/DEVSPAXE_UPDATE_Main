import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowUp } from 'lucide-react';
import { answerQuiz, nextQuestion, startQuiz, endQuiz } from '../../lib/tutor/controller';
import { enter, fieldInput, fieldShell, mark, metaLine, prose, sendBtn, textLink, textLinkAccent } from './ui';

const Dot = () => <span aria-hidden="true">·</span>;

export default function QuizCard({ quiz, noteId, addToReview, canReview }) {
  const reduced = useReducedMotion();
  if (!quiz.done) return <Question key={quiz.index} quiz={quiz} reduced={reduced} />;
  const total = quiz.questions.length;
  const right = quiz.answers.filter((a) => a.correct || a.close).length;
  const closeCount = quiz.answers.filter((a) => !a.correct && a.close).length;
  return (
    <motion.section {...enter(reduced)} aria-label="Quiz score">
      <p className={metaLine}>
        <span aria-hidden="true" className={mark}>◆</span>
        <span className="font-medium text-ink-soft">Quiz</span>
        <Dot />
        <span>Done</span>
      </p>
      <p className={`mt-1 ${prose}`}>
        You got <span className="font-semibold tabular-nums">{right} of {total}</span>.
        {closeCount > 0 && <span className="text-ink-soft"> {closeCount === 1 ? '1 answer was' : `${closeCount} answers were`} accepted with a typo.</span>}
      </p>
      <p aria-hidden="true" className="mono mt-1 flex gap-1 text-[11px] leading-4">
        {quiz.answers.map((a, i) => (
          <span key={i} className={a.correct ? 'text-accent' : a.close ? 'text-accent/60' : 'text-danger'}>{a.correct || a.close ? '✓' : '✕'}</span>
        ))}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-muted">
        <span aria-hidden="true" className="text-ink-muted/70">↳</span>
        <button type="button" className={textLinkAccent} onClick={() => startQuiz()}>Quiz again</button>
        <Dot />
        <button
          type="button"
          className={textLink}
          disabled={!canReview}
          title={canReview ? 'Schedule this note for review' : 'You cannot add this note to review'}
          onClick={() => addToReview?.(noteId)}
        >
          Add note to review
        </button>
        <Dot />
        <button type="button" className={textLink} onClick={() => endQuiz()}>Close</button>
      </div>
    </motion.section>
  );
}

// keyed by question index, so each question starts with an empty box
function Question({ quiz, reduced }) {
  const [given, setGiven] = useState('');
  const [feedback, setFeedback] = useState(null); // { correct, close, expected }
  const inputRef = useRef(null);
  const index = quiz.index;
  const total = quiz.questions.length;
  useEffect(() => { inputRef.current?.focus(); }, []);

  const q = quiz.questions[index];
  if (!q) return null;
  const answered = feedback !== null;

  const submit = (e) => {
    e.preventDefault();
    if (answered || !given.trim()) return;
    setFeedback(answerQuiz(given));
  };

  return (
    <motion.section {...enter(reduced)} aria-label="Quiz">
      <p className={metaLine}>
        <span aria-hidden="true" className={mark}>◆</span>
        <span className="font-medium text-ink-soft">Quiz</span>
        <Dot />
        <span className="tabular-nums">Question {index + 1} of {total}</span>
        <button type="button" onClick={() => endQuiz()} className={`${textLink} ml-auto text-[11px]`}>End quiz</button>
      </p>
      <p className={`mt-1 whitespace-pre-wrap ${prose}`}>{q.prompt}</p>
      <form onSubmit={submit} className={`${fieldShell} mt-2 py-1 pl-3 pr-1 ${answered ? 'opacity-70' : ''}`}>
        <input
          ref={inputRef}
          value={given}
          onChange={(e) => setGiven(e.target.value)}
          disabled={answered}
          aria-label="Your answer"
          placeholder="Your answer"
          className={`${fieldInput} py-1`}
        />
        {!answered && (
          <button type="submit" disabled={!given.trim()} aria-label="Check answer" title="Check" className={`${sendBtn} h-6 w-6`}>
            <ArrowUp size={12} aria-hidden="true" />
          </button>
        )}
      </form>
      {answered && (
        <div role="status" aria-live="polite" className="mt-2">
          <p className={`whitespace-pre-wrap break-words text-[13px] leading-relaxed ${feedback.correct ? 'text-accent' : feedback.close ? 'text-ink-soft' : 'text-danger'}`}>
            {feedback.correct
              ? 'Correct.'
              : feedback.close
                ? `Close enough. Watch the spelling: ${feedback.expected}`
                : `Not quite. The answer is: ${feedback.expected}`}
          </p>
          <div className="mt-1 flex items-center gap-x-1.5 text-xs text-ink-muted">
            <span aria-hidden="true" className="text-ink-muted/70">↳</span>
            <button type="button" autoFocus className={`${textLinkAccent} font-medium`} onClick={() => nextQuestion()}>
              {index + 1 >= total ? 'See score' : 'Next question'}
            </button>
          </div>
        </div>
      )}
    </motion.section>
  );
}
