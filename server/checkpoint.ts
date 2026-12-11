// Checkpoint de tarefa: cada ferramenta usada fica registrada (resumida) na própria tarefa.
// Se a tarefa for interrompida (servidor reiniciou, cota acabou) e alguém tentar de novo,
// o agente recebe esse progresso e continua de onde parou em vez de refazer tudo.
// Puro: devolve um checkpoint novo, sem mexer no anterior.

export interface Passo {
  em: number;
  ferramenta: string;
  args: string;
  resultado: string;
}

export interface Checkpoint {
  passos: Passo[];
}

export const MAX_PASSOS = 30;
const MAX_ARGS = 300;
const MAX_RESULTADO = 600;

const cortar = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

export function adicionarPasso(atual: Checkpoint | undefined, ferramenta: string, args: unknown, resultado: unknown): Checkpoint {
  const passo: Passo = {
    em: Date.now(),
    ferramenta: String(ferramenta),
    args: cortar(JSON.stringify(args ?? {}), MAX_ARGS),
    resultado: cortar(String(resultado ?? ''), MAX_RESULTADO),
  };
  return { passos: [...(atual?.passos ?? []), passo].slice(-MAX_PASSOS) };
}

/** Texto para o agente quando a tarefa recomeça depois de uma interrupção. */
export function resumoDoProgresso(c: Checkpoint | undefined): string {
  if (!c?.passos?.length) return '';
  const linhas = c.passos.map((p, i) => `${i + 1}. ${p.ferramenta} ${p.args}\n   → ${p.resultado.replace(/\s+/g, ' ')}`);
  return [
    '## Progresso de uma tentativa anterior (interrompida)',
    'Você já tinha feito estes passos. Os arquivos escritos e as subtarefas delegadas continuam valendo: não repita o que já foi feito, confira se precisar e continue de onde parou.',
    '',
    ...linhas,
  ].join('\n');
}
