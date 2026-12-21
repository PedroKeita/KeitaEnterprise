// Desk state in the 3D office (Figma 13.4 / "States guide"): each desk shows one of the 8 task states
// with a colored rug and a "Name · State" label. Pure: derived from the agent and its tasks.

export type DeskState =
  | 'pending' | 'in-progress' | 'waiting' | 'needs-decision'
  | 'ready-for-review' | 'done' | 'error' | 'interrupted';

export const DESK_STATES: DeskState[] = ['pending', 'in-progress', 'waiting', 'needs-decision', 'ready-for-review', 'done', 'error', 'interrupted'];

export const DESK_STATE_TEXT: Record<DeskState, string> = {
  pending: 'Pending',
  'in-progress': 'In progress',
  waiting: 'Waiting',
  'needs-decision': 'Needs you',
  'ready-for-review': 'Ready for review',
  done: 'Done',
  error: 'Error',
  interrupted: 'Interrupted',
};

/** How long a finished task keeps the desk green. */
export const DONE_FOR_MS = 15 * 60 * 1000;

// task statuses are stored data and stay in Portuguese
const PRIORITY: [DeskState, (t: any, now: number) => boolean][] = [
  ['needs-decision', (t) => t.status === 'precisa_dono'],
  ['error', (t) => t.status === 'erro'],
  ['in-progress', (t) => t.status === 'em_andamento'],
  ['ready-for-review', (t) => t.status === 'concluida' && t.revisao === 'pendente'],
  ['interrupted', (t) => t.status === 'interrompida' || t.status === 'pausada'],
  ['pending', (t) => t.status === 'pendente' || t.status === 'aguardando'],
  ['done', (t, now) => t.status === 'concluida' && now - (t.updatedAt ?? 0) < DONE_FOR_MS],
];

/**
 * The state the agent's desk shows, or null when the agent is free.
 * Only the agent's latest task of each kind counts, so an old failure doesn't stay red forever:
 * a newer finished or running task takes over.
 */
export function deskState(agent: any, tasks: any[] = [], now = Date.now()): DeskState | null {
  if (!agent) return null;
  const mine = tasks.filter((t) => t.agentId === agent.id).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const latest = mine[0];
  // an error only counts while it is still the most recent thing that happened at this desk
  const relevant = mine.filter((t) => t.status !== 'erro' || t === latest);
  if (agent.status === 'aguardando' && !relevant.some((t) => t.status === 'precisa_dono')) return 'waiting';
  for (const [state, test] of PRIORITY) if (relevant.some((t) => test(t, now))) return state;
  if (agent.status === 'trabalhando' || agent.status === 'pensando') return 'in-progress';
  return null;
}

/** Reads the state colors from the design tokens (src/tokens.css), with fallbacks for tests. */
const FALLBACK: Record<DeskState, [string, string]> = {
  pending: ['#e9ece7', '#7a8b86'],
  'in-progress': ['#cfe0f7', '#3d73c9'],
  waiting: ['#d9dde3', '#7a8b86'],
  'needs-decision': ['#fbe3a6', '#e0a321'],
  'ready-for-review': ['#c7ece6', '#1f9e8f'],
  done: ['#d3ebc4', '#5a9b3c'],
  error: ['#f8c9c3', '#b83228'],
  interrupted: ['#d9dde3', '#5c6d68'],
};

export function deskStateColors(state: DeskState): { rug: string; edge: string } {
  const [rug, edge] = FALLBACK[state];
  if (typeof document === 'undefined') return { rug, edge };
  const css = getComputedStyle(document.documentElement);
  const read = (name: string, fb: string) => css.getPropertyValue(name).trim() || fb;
  return { rug: read(`--color-state-${state}-rug`, rug), edge: read(`--color-state-${state}-border`, edge) };
}
