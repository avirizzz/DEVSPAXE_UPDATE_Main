import { motion } from 'framer-motion';
import { runChoice } from '../../lib/tutor/controller';
import { enter, mark, metaLine, prose, textLinkAccent } from './ui';

/** The agent offers a few ways forward: its text, then each choice as a quiet "→ label" link. */
export default function ChoicesPrompt({ msg, reduced }) {
  const choices = Array.isArray(msg.choices) ? msg.choices : [];
  const chosen = msg.status === 'chosen';
  return (
    <motion.li {...enter(reduced)}>
      <p className={metaLine}>
        <span aria-hidden="true" className={mark}>◆</span>
        <span className="font-medium text-ink-soft">Spaxe AI</span>
      </p>
      {msg.text && <p className={`mt-1 ${prose}`}>{msg.text}</p>}
      {choices.length > 0 && (
        <ul className="mt-1.5 space-y-1 text-[13px] leading-snug">
          {choices.map((c, i) => (
            <li key={i}>
              <button
                type="button"
                disabled={chosen}
                onClick={() => runChoice(msg.id, i)}
                className={`${textLinkAccent} text-left disabled:cursor-default disabled:text-ink-muted disabled:no-underline`}
              >
                <span aria-hidden="true">→ </span>{c.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </motion.li>
  );
}
