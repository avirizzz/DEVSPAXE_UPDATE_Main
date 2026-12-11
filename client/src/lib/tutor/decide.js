// The tutor's decision layer, shaped like a decision model (state + one typed
// question in, a typed answer + confidence out) so the engines behind it can
// change without touching the code that asks. Today the engines are local:
// hand-written rules and keyword scoring. A Groq call (or a real decision
// model) slots in later as one more engine at the end of the list.
//
// question: { id, type: 'choice' | 'boolean' | 'score', options?: string[] }
// engine:   { name, answer(state, question) → null | { value, confidence, why? } }
//           (may return a promise)
//
// Engines run cheapest first. The first answer at or above `threshold` wins;
// if none is confident, the best one is returned with `confident: false`, so
// the caller can decide whether to act on it or escalate.
//
// `timeoutMs` (optional, per call) is how long each async engine gets. One
// that takes longer counts as "no answer" and the next engine has its turn.
// Left out, zero, negative or not a finite number means wait as long as it
// takes. Engines that answer synchronously are never timed.

export async function decide(state, question, engines, { threshold = 0.6, timeoutMs } = {}) {
  let best = null;
  for (const engine of engines) {
    let res;
    try { res = await withTimeout(engine.answer(state, question), timeoutMs); } catch { res = null; }
    if (!res || res.value == null || !valid(question, res.value)) continue;
    const answer = { value: res.value, confidence: clamp(res.confidence ?? 0), why: res.why || '', engine: engine.name };
    if (answer.confidence >= threshold) return { ...answer, confident: true };
    if (!best || answer.confidence > best.confidence) best = answer;
  }
  return best ? { ...best, confident: false } : { value: null, confidence: 0, why: '', engine: null, confident: false };
}

function valid(question, value) {
  if (question.type === 'choice') return !question.options || question.options.includes(value);
  if (question.type === 'boolean') return typeof value === 'boolean';
  if (question.type === 'score') return typeof value === 'number' && Number.isFinite(value);
  return true;
}

const clamp = (n) => Math.max(0, Math.min(1, Number(n) || 0));

const MAX_TIMER_MS = 2 ** 31 - 1; // setTimeout fires at once for anything longer

// Race a pending answer against a timer that resolves to null (= no answer).
// The engine's promise stays in the race after the timer wins, so a rejection
// that arrives late is still handled; its result is simply ignored.
function withTimeout(result, ms) {
  if (!Number.isFinite(ms) || ms <= 0 || typeof result?.then !== 'function') return result;
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, Math.min(ms, MAX_TIMER_MS), null); });
  return Promise.race([result, timeout]).finally(() => clearTimeout(timer));
}

// Rules: certain answers to concrete situations. The first rule for this
// question whose `when` holds decides.
// rule: { question, when(state) → bool, value, confidence = 1, why }
export function rulesEngine(rules) {
  return {
    name: 'rules',
    answer(state, question) {
      for (const r of rules) {
        if (r.question !== question.id) continue;
        if (r.when(state)) return { value: typeof r.value === 'function' ? r.value(state) : r.value, confidence: r.confidence ?? 1, why: r.why || '' };
      }
      return null;
    },
  };
}

// Keyword scoring for choice questions: each option lists phrases; the option
// with the most (weighted) hits wins. Confidence grows with the hit weight and
// shrinks when a runner-up is close behind.
// keywords: { [option]: Array<string | RegExp | [string | RegExp, weight]> }
// The text is lower-cased before matching, so phrases should be lower case.
export function keywordEngine(keywords, { field = 'text' } = {}) {
  return {
    name: 'keywords',
    answer(state, question) {
      if (question.type !== 'choice') return null;
      const text = String(state?.[field] || '').toLowerCase();
      if (!text.trim()) return null;
      const scores = Object.entries(keywords).map(([option, phrases]) => {
        let score = 0;
        for (const p of phrases) {
          const [phrase, weight] = Array.isArray(p) ? p : [p, 1];
          if (hits(phrase, text)) score += weight;
        }
        return [option, score];
      }).sort((a, b) => b[1] - a[1]);
      const [top, second] = scores;
      if (!top || top[1] <= 0) return null;
      const margin = top[1] - (second?.[1] || 0);
      const confidence = Math.min(0.95, 0.45 + 0.2 * top[1]) * (margin > 0 ? 1 : 0.5);
      return { value: top[0], confidence, why: `matched ${top[1]} phrase${top[1] === 1 ? '' : 's'} for "${top[0]}"` };
    },
  };
}

// A /g or /y RegExp remembers where its last match ended (lastIndex) and
// starts the next test() from there, so the same phrase would hit on one call
// and miss on the next. Always search from the start, and leave it at the
// start for whoever else holds the same RegExp.
function hits(phrase, text) {
  if (!(phrase instanceof RegExp)) return text.includes(phrase);
  if (!phrase.global && !phrase.sticky) return phrase.test(text);
  phrase.lastIndex = 0;
  const hit = phrase.test(text);
  phrase.lastIndex = 0;
  return hit;
}
