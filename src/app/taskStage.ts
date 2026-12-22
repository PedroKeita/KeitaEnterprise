// Stages of a task, for the "Task in progress" screen (Figma W05).
// The agents don't know how much is left, so instead of a percentage we show which stage the task is in,
// read from the timeline. Pure: easy to test. Logs written before the English switch are in Portuguese,

export type StageKey = 'fila' | 'executando' | 'revisando' | 'verificando' | 'pronta';
export interface Stage { key: StageKey; label: string; state: 'done' | 'now' | 'todo' }

const ORDER: [StageKey, string][] = [
  ['fila', 'Planning'],
  ['executando', 'Running'],
  ['revisando', 'Reviewing'],
  ['verificando', 'Checks'],
];

/** Current stage from the timeline and the status. */
export function currentStage(task: { status: string; log?: { text: string }[] }): StageKey {
  if (task.status === 'concluida') return 'pronta';
  const texts = (task.log ?? []).map((l) => l.text);
  const lastStart = texts.map((t, i) => (/(começou a tarefa|started the task)$/.test(t) ? i : -1)).filter((i) => i >= 0).at(-1) ?? -1;
  if (lastStart < 0 || ['pendente', 'pausada'].includes(task.status) && !texts.slice(lastStart).some((t) => /^(Pensando|Usou|Delegou|Thinking|Used|Delegated)/.test(t))) return 'fila';
  const since = texts.slice(lastStart);
  if (since.some((t) => /^QA:/.test(t))) return 'verificando';
  if (since.some((t) => /^(Reflexão|Reflection) \d|^(Pensando mais|Thinking more)/.test(t))) return 'revisando';
  return 'executando';
}

/** The four stages (W05) with each one's state (done, now, to do); a finished task has them all done. */
export function stages(task: { status: string; log?: { text: string }[] }): Stage[] {
  const now = currentStage(task);
  const at = ORDER.findIndex(([k]) => k === now);
  return ORDER.map(([key, label], i) => ({ key, label, state: i < at || now === 'pronta' ? 'done' : i === at ? 'now' : 'todo' }));
}

// Timeline lines that tell the task's story to the owner (technical ones are left out).
const STORY = /^(.+ (começou a tarefa|started the task)|(Delegou|Delegated) |.+ (devolveu|returned) |(Salvou|Saved) |(Criou|Created) |(Alterou|Changed) |(Reflexão|Reflection) \d|QA: |(Você|You) |.+ (parou para perguntar|stopped to ask)|Pausada|Paused|Tarefa concluída|Task done|(Erro|Error): |(Passada de|Handed over from) |(Tarefa fácil|Easy task)|(Retomando|Resuming))/;

/** Up to `max` key moments of the task, from oldest to newest. */
export function storyLine<T extends { text: string; at: number }>(log: T[] = [], max = 6): T[] {
  return log.filter((l) => STORY.test(l.text)).slice(-max);
}
