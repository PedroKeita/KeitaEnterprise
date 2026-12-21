// Checks whether an AI answer is real work or a disguised failure
// (empty, cut by the step limit, quota notice, apology). Pure: no state, easy to test.

export interface Evaluation {
  ok: boolean;
  motivo?: string;
}

const MIN_CHARS = 25;

// Only the start of the answer matters: a long deliverable may mention an error in the middle without having failed.
const FAILURE_START: ReadonlyArray<[RegExp, string]> = [
  [/^(I stopped here because I hit the step limit|parei aqui porque atingi o limite de passos)/i, 'stopped at the step limit'],
  [/^(erro|error|falhou|failed)\b\s*:/i, 'the answer is an error message'],
  [/usage limit|rate limit|quota (exceeded|exhausted)|resets? in \d|limite de uso|sem cota/i, 'the AI answered with a quota notice'],
  [/^(desculpe|lamento|sinto muito)[,.!]?\s.{0,60}(não (consegui|posso|foi possível))/i, 'the AI said it could not do it'],
  [/^(i'?m sorry|sorry|unfortunately)[,.!]?\s.{0,60}(can'?t|cannot|unable|not able)/i, 'the AI said it could not do it'],
];
const START_SIZE = 200;

export function evaluateResponse(textValue: unknown): Evaluation {
  const t = String(textValue ?? '').trim();
  if (!t) return { ok: false, motivo: 'empty answer' };
  const startAt = t.slice(0, START_SIZE);
  for (const [fallback, reason] of FAILURE_START) if (fallback.test(startAt)) return { ok: false, motivo: reason };
  if (t.length < MIN_CHARS) return { ok: false, motivo: `answer too short (${t.length} characters)` };
  return { ok: true };
}
