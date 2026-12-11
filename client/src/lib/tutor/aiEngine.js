// The AI as one more router engine (router.js `extra`): asked only after the
// local engines were unsure, and only when the server says the AI is
// connected. Its answer is the server's { mode, kind, confidence } mapped
// onto a router skill. It never asks for the solution: 'solution' (or any
// kind it doesn't know) is no answer.

const SKILL_FOR_KIND = Object.freeze({ design: 'design', review: 'review', debug: 'debug', hint: 'hint', followup: 'hint' });

/** createAiEngine({ routeAI, getStatus }) → { name: 'ai', answer(state, question) } */
export function createAiEngine({ routeAI, getStatus } = {}) {
  return Object.freeze({
    name: 'ai',
    async answer(state, question) {
      if (question?.id !== 'route' || typeof routeAI !== 'function' || typeof getStatus !== 'function') return null;
      try {
        const status = await getStatus();
        if (status?.connected !== true) return null;
        const res = await routeAI(String(state?.text ?? ''), { hasError: !!state?.hasError, hasFailing: !!state?.hasFailing });
        if (!res?.ok || !Object.hasOwn(SKILL_FOR_KIND, res.kind)) return null;
        const confidence = Number(res.confidence);
        return { value: SKILL_FOR_KIND[res.kind], confidence: Number.isFinite(confidence) ? confidence : 0, why: `the AI router (${res.kind})` };
      } catch {
        return null;
      }
    },
  });
}
