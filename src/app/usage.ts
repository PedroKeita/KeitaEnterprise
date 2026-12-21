// What a task cost (V2 / O7): AI calls and tokens of the task and of every part it delegated. Pure.
export function treeUsage(task: any, tasks: any[]): { chamadas: number; tokens: number } {
  const seen = new Set<string>();
  const walk = (t: any): { chamadas: number; tokens: number } => {
    if (!t || seen.has(t.id)) return { chamadas: 0, tokens: 0 };
    seen.add(t.id);
    const own = { chamadas: t.uso?.chamadas ?? 0, tokens: t.uso?.tokens ?? 0 };
    for (const child of tasks.filter((x) => x.parentId === t.id)) {
      const c = walk(child);
      own.chamadas += c.chamadas;
      own.tokens += c.tokens;
    }
    return own;
  };
  return walk(task);
}

/** "12 AI calls · 23.4k tokens", or '' with no recorded use. */
export function usageText(u: { chamadas: number; tokens: number }): string {
  if (!u.chamadas) return '';
  const tokens = u.tokens >= 1000 ? `${(u.tokens / 1000).toFixed(u.tokens >= 100000 ? 0 : 1)}k` : String(u.tokens);
  return `${u.chamadas} AI ${u.chamadas === 1 ? 'call' : 'calls'}${u.tokens ? ` · ${tokens} tokens` : ''}`;
}
