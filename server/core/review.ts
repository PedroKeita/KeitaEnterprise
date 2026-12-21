// Deliverable review, adjustments, pause and estimate (V2 phase 3).
// Pure: no state and no AI. The data lives on the task (`revisao`, `ajustes`, `pausar`).

/** Adjustment requested by the owner during review (task field `ajustes`). */
export interface Adjustment {
  texto: string;
  /** Result the owner reviewed and asked to adjust (the agent starts from it). */
  anterior: string;
  em: number;
}

const MAX_PREVIOUS = 4000;
const clip = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);

/** Builds the adjustment from the owner text. Error if empty. */
export function adjustmentFrom(textValue: unknown, previousResult: unknown, now = Date.now()): { adjustment?: Adjustment; error?: string } {
  const texto = clip(textValue, 2000);
  if (texto.length < 3) return { error: 'Write what needs to change' };
  return { adjustment: { texto, anterior: clip(previousResult, MAX_PREVIOUS), em: now } };
}

/** Text for the agent when the task comes back with an adjustment: the previous result and what to change. */
export function adjustmentsSummary(list: Adjustment[] | undefined): string {
  if (!list?.length) return '';
  const last = list.at(-1);
  const older = list.slice(0, -1).map((a, i) => `${i + 1}. ${a.texto}`);
  return [
    '## Adjustment requested by the owner',
    'You already delivered this task and the owner reviewed it. Redo the deliverable applying the adjustment below. Keep everything the owner did not ask to change.',
    '',
    `Adjustment: ${last.texto}`,
    ...(older.length ? ['', 'Previous adjustments (already applied):', ...older] : []),
    '',
    'Your previous deliverable:',
    last.anterior || '(no text)',
  ].join('\n');
}

/** Cost kind of an AI, shown without inventing prices: subscription uses quota, local is free, API charges per use. */
export type CostKind = 'local' | 'assinatura' | 'api' | 'simulado';
const SUBSCRIPTIONS = new Set(['claude', 'copilot', 'agy']);
const FREE = new Set(['ollama', 'lmstudio']);
export function costKind(provider: string | null | undefined): CostKind {
  if (!provider || provider === 'mock') return 'simulado';
  if (FREE.has(provider)) return 'local';
  if (SUBSCRIPTIONS.has(provider)) return 'assinatura';
  return 'api';
}

/** Typical duration (median, in minutes) of finished top-level tasks. Prefers those of the same employee. */
export function typicalMinutes(tasks: any[], agentId?: string): number | null {
  const done = tasks.filter((t) => t.status === 'concluida' && !t.parentId && t.updatedAt > t.createdAt);
  const mine = done.filter((t) => t.agentId === agentId);
  const pool = (mine.length >= 3 ? mine : done).slice(-20);
  if (!pool.length) return null;
  const mins = pool.map((t) => (t.updatedAt - t.createdAt) / 60000).sort((a, b) => a - b);
  const mid = mins[Math.floor(mins.length / 2)];
  return Math.max(1, Math.round(mid));
}
