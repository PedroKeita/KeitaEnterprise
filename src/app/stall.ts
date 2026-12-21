// Stuck task (V2 / O9, idea from Orca's hang watchdog): running, but nothing new in its timeline for a while.
// An AI that is thinking long still writes steps; ten quiet minutes usually means a frozen call or a lost process.
export const STALL_MINUTES = 10;

export function stalledTasks(tasks: any[], now: number, minutes = STALL_MINUTES) {
  return tasks
    .filter((t) => t.status === 'em_andamento' && !t.pausar && now - (t.lastLogAt ?? t.updatedAt ?? now) >= minutes * 60000)
    .sort((a, b) => (a.lastLogAt ?? a.updatedAt) - (b.lastLogAt ?? b.updatedAt));
}

export const quietMinutes = (t: any, now: number) => Math.floor((now - (t.lastLogAt ?? t.updatedAt ?? now)) / 60000);
