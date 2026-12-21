// Task timeline: which AI ran each step, how long it took and why it switched brains.
import { escape } from '../scene/office.ts';

export interface LogEntry {
  at: number;
  text: string;
  tipo?: string; // ia | troca | espera | ferramenta | qa (sem tipo: registro antigo)
  ia?: string;
  ms?: number;
}

export interface AiUsage {
  ia: string;
  answers: number;
  ms: number;
}

/** How much each AI worked on the task (only the "answered in" entries, which carry the duration). */
export function summaryByAi(log: LogEntry[]): AiUsage[] {
  const byAi = new Map<string, AiUsage>();
  for (const r of log) {
    if (r.tipo !== 'ia' || !r.ia || r.ms == null) continue;
    const current = byAi.get(r.ia) ?? { ia: r.ia, answers: 0, ms: 0 };
    byAi.set(r.ia, { ...current, answers: current.answers + 1, ms: current.ms + r.ms });
  }
  return [...byAi.values()].sort((a, b) => b.ms - a.ms);
}

const LABELS: Record<string, string> = { ia: 'AI', troca: 'AI switch', espera: 'Queue', ferramenta: 'Tool', qa: 'QA' };
const duration = (ms: number) => (ms >= 60000 ? `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s` : `${Math.round(ms / 1000)} s`);

export function timelineHtml(log: LogEntry[]): string {
  const usage = summaryByAi(log);
  const summary = usage.length
    ? `<div class="tl-resumo">${usage.map((u) => `<span class="chip">${escape(u.ia)}: ${u.answers} answer(s), ${duration(u.ms)}</span>`).join(' ')}</div>`
    : '';
  const items = log.map((r) => {
    const typeName = r.tipo && LABELS[r.tipo] ? r.tipo : 'nota';
    return `<li class="tl-item tl-${typeName}"><span class="tl-hora">${new Date(r.at).toLocaleTimeString('en-US')}</span>`
      + `${LABELS[typeName] ? `<span class="tl-tipo">${LABELS[typeName]}</span>` : ''}<span>${escape(r.text)}</span></li>`;
  }).join('');
  return `${summary}<ol class="tl">${items}</ol>`;
}
