// Classificação de dificuldade: a IA local (grátis) lê a tarefa antes e as fáceis não vão para o Claude.
// Puro aqui; quem chama a IA é o agents.ts.

export type Dificuldade = 'facil' | 'dificil';

const MAX_DESCRICAO = 2000;

export function pedidoDeClassificacao(task: { title?: string; description?: string }): string {
  const desc = String(task.description ?? '').slice(0, MAX_DESCRICAO);
  return `Classifique a dificuldade desta tarefa para uma IA.
FACIL: resumir, reescrever, traduzir, listar, responder algo direto, texto curto, sem pesquisa e sem raciocínio longo.
DIFICIL: planejar, analisar a fundo, decidir entre opções, escrever ou revisar código, várias etapas, exige conhecimento especializado.
Responda com UMA palavra: FACIL ou DIFICIL.

Tarefa: ${task.title ?? ''}
${desc}`;
}

export function lerDificuldade(texto: unknown): Dificuldade | null {
  const t = String(texto ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase();
  const facil = /\bFACIL\b/.test(t), dificil = /\bDIFICIL\b/.test(t);
  if (facil === dificil) return null; // nenhum ou os dois: não decide
  return facil ? 'facil' : 'dificil';
}
