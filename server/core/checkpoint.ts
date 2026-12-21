// Task checkpoint: each tool used is recorded (summarized) on the task itself.
// If the task is interrupted (server restarted, quota ran out) and someone retries it,
// the agent gets this progress and picks up where it left off instead of redoing everything.
// Pure: returns a new checkpoint without touching the previous one.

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

/** Text for the agent when the task restarts after an interruption. */
export function progressSummary(c: Checkpoint | undefined): string {
  if (!c?.passos?.length) return '';
  const textLines = c.passos.map((p, i) => `${i + 1}. ${p.ferramenta} ${p.args}\n   → ${p.resultado.replace(/\s+/g, ' ')}`);
  return [
    '## Progress from a previous (interrupted) attempt',
    'You had already done these steps. The files written and the delegated subtasks still stand: do not repeat what was already done, check if you need to, and continue where you left off.',
    '',
    ...textLines,
  ].join('\n');
}
