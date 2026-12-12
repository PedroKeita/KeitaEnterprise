// Linha do tempo da tarefa: qual IA rodou cada passo, quanto tempo levou e por que trocou de cérebro.
import { escape } from '../scene/office.ts';

export interface Registro {
  at: number;
  text: string;
  tipo?: string; // ia | troca | espera | ferramenta | qa (sem tipo: registro antigo)
  ia?: string;
  ms?: number;
}

export interface UsoDaIa {
  ia: string;
  respostas: number;
  ms: number;
}

/** Quanto cada IA trabalhou na tarefa (só os registros "respondeu em", que trazem a duração). */
export function resumoPorIa(log: Registro[]): UsoDaIa[] {
  const porIa = new Map<string, UsoDaIa>();
  for (const r of log) {
    if (r.tipo !== 'ia' || !r.ia || r.ms == null) continue;
    const atual = porIa.get(r.ia) ?? { ia: r.ia, respostas: 0, ms: 0 };
    porIa.set(r.ia, { ...atual, respostas: atual.respostas + 1, ms: atual.ms + r.ms });
  }
  return [...porIa.values()].sort((a, b) => b.ms - a.ms);
}

const ROTULO: Record<string, string> = { ia: 'IA', troca: 'Troca de IA', espera: 'Fila', ferramenta: 'Ferramenta', qa: 'QA' };
const duracao = (ms: number) => (ms >= 60000 ? `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s` : `${Math.round(ms / 1000)} s`);

export function linhaDoTempoHtml(log: Registro[]): string {
  const uso = resumoPorIa(log);
  const resumo = uso.length
    ? `<div class="tl-resumo">${uso.map((u) => `<span class="chip">${escape(u.ia)}: ${u.respostas} resposta(s), ${duracao(u.ms)}</span>`).join(' ')}</div>`
    : '';
  const itens = log.map((r) => {
    const tipo = r.tipo && ROTULO[r.tipo] ? r.tipo : 'nota';
    return `<li class="tl-item tl-${tipo}"><span class="tl-hora">${new Date(r.at).toLocaleTimeString('pt-BR')}</span>`
      + `${ROTULO[tipo] ? `<span class="tl-tipo">${ROTULO[tipo]}</span>` : ''}<span>${escape(r.text)}</span></li>`;
  }).join('');
  return `${resumo}<ol class="tl">${itens}</ol>`;
}
