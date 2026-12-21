// LousIA board embedded in a task (V2 / M8): shows when the task drew on a diagram connector.
import { escape } from '../ui/util.ts';
import { ctx } from '../app/ctx.ts';

/** The board connector the task used (from its timeline), if any. */
export function boardOf(task: any) {
  const used = new Set((task?.log ?? []).map((l) => l.conector).filter(Boolean));
  return (ctx.state.connectors ?? []).find((c) => c.preset === 'lousia' && used.has(c.id) && c.url) ?? null;
}

/** iframe with the board page (the connector address without /mcp). `live` = task running. */
export function boardEmbed(task: any, live: boolean) {
  const c = boardOf(task);
  if (!c) return '';
  let page = '';
  try { const u = new URL(c.url); page = u.origin + '/'; } catch { return ''; }
  return `<div class="task-board"><div class="board-head"><span class="text-label">${escape(c.name)} board${live ? ' · live' : ''}</span>
    <a href="${escape(page)}" target="_blank" rel="noopener">Open in a window</a></div>
    <iframe src="${escape(page)}" title="${escape(c.name)} board" loading="lazy"></iframe></div>`;
}
