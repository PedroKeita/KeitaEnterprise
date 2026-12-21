// LousIA board embedded in a task (V2 / M8): shows when the task drew on a diagram connector.
import { escape } from '../ui/util.ts';
import { ctx } from '../app/ctx.ts';

/** The board connector the task used (from its timeline), if any. */
export function boardOf(task: any) {
  const used = new Set((task?.log ?? []).map((l) => l.conector).filter(Boolean));
  return (ctx.state.connectors ?? []).find((c) => c.preset === 'lousia' && used.has(c.id) && c.url) ?? null;
}

/** iframe with the task's board page. `live` = task running. */
export function boardEmbed(task: any, live: boolean) {
  const c = boardOf(task);
  if (!c) return '';
  // the board of this task tree (LousIA keeps one board per task: /board/<top task id>)
  let root = task;
  for (let i = 0; root?.parentId && i < 10; i++) root = ctx.state.tasks.find((t) => t.id === root.parentId) ?? { ...root, parentId: null };
  let page = '';
  try { page = `${new URL(c.url).origin}/board/${encodeURIComponent(String(root.id).toLowerCase())}`; } catch { return ''; }
  return `<div class="task-board"><div class="board-head"><span class="text-label">${escape(c.name)} board${live ? ' · live' : ''}</span>
    <a href="${escape(page)}" target="_blank" rel="noopener">Open in a window</a></div>
    <iframe src="${escape(page)}" title="${escape(c.name)} board" loading="lazy"></iframe></div>`;
}
