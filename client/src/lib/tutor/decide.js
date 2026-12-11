// Decision layer: state + one typed question in, a typed answer + confidence out, so engines can change without touching callers.
//
// question: { id, type: 'choice' | 'boolean' | 'score', options?: string[] }
// engine:   { name, answer(state, question) → null | { value, confidence, why? } } (may return a promise)
//
// Engines run cheapest first; the first answer at or above `threshold` wins, else the best is returned with `confident: false`.
// `timeoutMs` is how long each async engine gets; a slower one counts as no answer. Zero, negative or non-finite waits indefinitely. Sync engines are never timed.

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

// Race a pending answer against a timer that resolves to null. The engine promise stays in the race so a late rejection is still handled.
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

// A /g or /y RegExp keeps lastIndex between test() calls, so always search from the start and reset it afterwards.
function hits(phrase, text) {
  if (!(phrase instanceof RegExp)) return text.includes(phrase);
  if (!phrase.global && !phrase.sticky) return phrase.test(text);
  phrase.lastIndex = 0;
  const hit = phrase.test(text);
  phrase.lastIndex = 0;
  return hit;
}
