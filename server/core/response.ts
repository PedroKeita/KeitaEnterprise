// Confere se a resposta de uma IA é trabalho de verdade ou uma falha disfarçada
// (vazia, cortada pelo limite de passos, aviso de cota, desculpa). Puro: sem estado, fácil de testar.

export interface Evaluation {
  ok: boolean;
  motivo?: string;
}

const MIN_CHARS = 25;

// Só o começo da resposta importa: uma entrega longa pode citar um erro no meio sem ter falhado.
const FAILURE_START: ReadonlyArray<[RegExp, string]> = [
  [/^parei aqui porque atingi o limite de passos/i, 'parou no limite de passos'],
  [/^(erro|error|falhou|failed)\b\s*:/i, 'a resposta é uma mensagem de erro'],
  [/usage limit|rate limit|quota (exceeded|exhausted)|resets? in \d|limite de uso|sem cota/i, 'a IA respondeu com aviso de cota'],
  [/^(desculpe|lamento|sinto muito)[,.!]?\s.{0,60}(não (consegui|posso|foi possível))/i, 'a IA disse que não conseguiu'],
  [/^(i'?m sorry|sorry|unfortunately)[,.!]?\s.{0,60}(can'?t|cannot|unable|not able)/i, 'a IA disse que não conseguiu'],
];
const START_SIZE = 200;

export function evaluateResponse(textValue: unknown): Evaluation {
  const t = String(textValue ?? '').trim();
  if (!t) return { ok: false, motivo: 'resposta vazia' };
  const startAt = t.slice(0, START_SIZE);
  for (const [fallback, reason] of FAILURE_START) if (fallback.test(startAt)) return { ok: false, motivo: reason };
  if (t.length < MIN_CHARS) return { ok: false, motivo: `resposta curta demais (${t.length} caracteres)` };
  return { ok: true };
}
