// Confere se a resposta de uma IA é trabalho de verdade ou uma falha disfarçada
// (vazia, cortada pelo limite de passos, aviso de cota, desculpa). Puro: sem estado, fácil de testar.

export interface Avaliacao {
  ok: boolean;
  motivo?: string;
}

const MIN_CARACTERES = 25;

// Só o começo da resposta importa: uma entrega longa pode citar um erro no meio sem ter falhado.
const INICIO_DE_FALHA: ReadonlyArray<[RegExp, string]> = [
  [/^parei aqui porque atingi o limite de passos/i, 'parou no limite de passos'],
  [/^(erro|error|falhou|failed)\b\s*:/i, 'a resposta é uma mensagem de erro'],
  [/usage limit|rate limit|quota (exceeded|exhausted)|resets? in \d|limite de uso|sem cota/i, 'a IA respondeu com aviso de cota'],
  [/^(desculpe|lamento|sinto muito)[,.!]?\s.{0,60}(não (consegui|posso|foi possível))/i, 'a IA disse que não conseguiu'],
  [/^(i'?m sorry|sorry|unfortunately)[,.!]?\s.{0,60}(can'?t|cannot|unable|not able)/i, 'a IA disse que não conseguiu'],
];
const TAMANHO_DO_INICIO = 200;

export function avaliarResposta(texto: unknown): Avaliacao {
  const t = String(texto ?? '').trim();
  if (!t) return { ok: false, motivo: 'resposta vazia' };
  const inicio = t.slice(0, TAMANHO_DO_INICIO);
  for (const [padrao, motivo] of INICIO_DE_FALHA) if (padrao.test(inicio)) return { ok: false, motivo };
  if (t.length < MIN_CARACTERES) return { ok: false, motivo: `resposta curta demais (${t.length} caracteres)` };
  return { ok: true };
}
