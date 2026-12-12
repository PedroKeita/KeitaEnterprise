// Classificação de dificuldade: a IA local (grátis) lê a tarefa antes e as fáceis não vão para o Claude.
// Puro aqui; quem chama a IA é o agents.ts.

export type Difficulty = 'facil' | 'dificil';

const MAX_DESCRIPTION = 2000;

export function classificationPrompt(task: { title?: string; description?: string }): string {
  const desc = String(task.description ?? '').slice(0, MAX_DESCRIPTION);
  return `Classifique a dificuldade desta tarefa para uma IA.
FACIL: resumir, reescrever, traduzir, listar, responder algo direto, texto curto, sem pesquisa e sem raciocínio longo.
DIFICIL: planejar, analisar a fundo, decidir entre opções, escrever ou revisar código, várias etapas, exige conhecimento especializado.
Responda com UMA palavra: FACIL ou DIFICIL.

Tarefa: ${task.title ?? ''}
${desc}`;
}

export function readDifficulty(textValue: unknown): Difficulty | null {
  const t = String(textValue ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase();
  const easy = /\bFACIL\b/.test(t), hard = /\bDIFICIL\b/.test(t);
  if (easy === hard) return null; // nenhum ou os dois: não decide
  return easy ? 'facil' : 'dificil';
}
