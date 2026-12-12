// Checkpoint de tarefa: cada ferramenta usada fica registrada (resumida) na própria tarefa.
// Se a tarefa for interrompida (servidor reiniciou, cota acabou) e alguém tentar de novo,
// o agente recebe esse progresso e continua de onde parou em vez de refazer tudo.
// Puro: devolve um checkpoint novo, sem mexer no anterior.

export interface Step {
  em: number;
  ferramenta: string;
  args: string;
  resultado: string;
}

export interface Checkpoint {
  passos: Step[];
}

export const MAX_STEPS = 30;
const MAX_ARGS = 300;
const MAX_RESULT = 600;

const trim = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

export function addStep(current: Checkpoint | undefined, toolName: string, args: unknown, outcome: unknown): Checkpoint {
  const stepItem: Step = {
    em: Date.now(),
    ferramenta: String(toolName),
    args: trim(JSON.stringify(args ?? {}), MAX_ARGS),
    resultado: trim(String(outcome ?? ''), MAX_RESULT),
  };
  return { passos: [...(current?.passos ?? []), stepItem].slice(-MAX_STEPS) };
}

/** Texto para o agente quando a tarefa recomeça depois de uma interrupção. */
export function progressSummary(c: Checkpoint | undefined): string {
  if (!c?.passos?.length) return '';
  const textLines = c.passos.map((p, i) => `${i + 1}. ${p.ferramenta} ${p.args}\n   → ${p.resultado.replace(/\s+/g, ' ')}`);
  return [
    '## Progresso de uma tentativa anterior (interrompida)',
    'Você já tinha feito estes passos. Os arquivos escritos e as subtarefas delegadas continuam valendo: não repita o que já foi feito, confira se precisar e continue de onde parou.',
    '',
    ...textLines,
  ].join('\n');
}
