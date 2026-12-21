import { treeUsage, usageText } from '../app/usage.ts';
// Task in progress (Figma W05): panel on the right, with the office beside it showing the agent.
// Shows the stage (instead of a percentage), the key moments, the delegated parts and a preview of the result.
import { boardEmbed } from './board.ts';
import { $, STATUS, api, ago, toast, md, escape } from '../ui/util.ts';
import { ctx, agent, dept } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { stages, storyLine } from '../app/taskStage.ts';
import { openAgent, closeSidebar } from './agent.ts';
import { decisionsModal } from './decisions.ts';
import { reviewModal } from './review.ts';

const panel = () => $('#task-panel');
let open: { id: string; updatedAt: number } | null = null;
let preview: { path: string; text: string } | null = null;

const time = (at: number) => new Date(at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
const initials = (name = '') => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
const minutes = (ms: number) => (ms < 60000 ? 'under 1 min' : ms < 3600000 ? `${Math.round(ms / 60000)} min` : `${Math.floor(ms / 3600000)} h ${Math.round((ms % 3600000) / 60000)} min`);

export const isTaskPanelOpen = () => !!open && !panel().classList.contains('hidden');

export function closeTaskPanel() {
  open = null;
  preview = null;
  panel().classList.add('hidden');
  panel().innerHTML = '';
}

/** Opens the task panel and focuses the agent in the office. */
export async function openTaskPanel(id: string) {
  closeSidebar();
  $('#board').classList.add('hidden');
  open = { id, updatedAt: 0 };
  preview = null;
  panel().classList.remove('hidden');
  await refreshTaskPanel(true);
  const t = ctx.state.tasks.find((x) => x.id === id);
  if (t) scene.focus?.(t.agentId);
  (panel().querySelector('h2') as HTMLElement | null)?.focus();
}

/** Redraws if the task changed (called on every state update). */
export async function refreshTaskPanel(force = false) {
  if (!open) return;
  const summary = ctx.state.tasks.find((x) => x.id === open.id);
  if (!summary) return closeTaskPanel();
  if (!force && summary.updatedAt === open.updatedAt && summary.logCount === (open as any).logCount) return;
  let t;
  try { t = await api(`/tasks/${open.id}`); } catch (err) { return toast(`Could not open the task: ${err.message}`, 'erro'); }
  if (!open || open.id !== t.id) return;
  open = Object.assign({ id: t.id, updatedAt: t.updatedAt }, { logCount: t.log.length });
  const file = t.files?.at(-1);
  if (file && preview?.path !== file) {
    try { preview = { path: file, text: await api(`/entregas/arquivo?path=${encodeURIComponent(file)}`) }; } catch { preview = null; }
  }
  panel().innerHTML = html(t);
}

function html(t) {
  const a = agent(t.agentId), d = dept(a?.departmentId);
  const started = [...t.log].reverse().find((l) => /(começou a tarefa|started the task)$/.test(l.text))?.at ?? t.createdAt;
  const running = ['em_andamento', 'aguardando'].includes(t.status);
  const brain = t.model || ctx.models.brains?.[t.agentId] || '';
  const story = storyLine(t.log);
  const last = t.log.at(-1);
  const parts = t.subtasks ?? [];
  const previewText = preview?.text ?? (t.result || '');
  const action = t.status === 'pausada' || t.status === 'interrompida'
    ? '<button type="button" data-act="continue">Continue</button>'
    : t.status === 'precisa_dono' ? '<button type="button" class="decision-confirm" data-act="answer">Answer</button>'
    : t.status === 'concluida' ? '<button type="button" data-act="review">Review deliverable</button>'
    : t.pausar ? '<button type="button" disabled>Pausing…</button>'
    : ['pendente', 'em_andamento', 'aguardando'].includes(t.status) ? '<button type="button" data-act="pause">Pause</button>' : '';
  return `
    <div class="task-panel-head">
      <span class="state-pill st-${t.status}">${escape(STATUS[t.status] ?? t.status)}</span>
      <button type="button" class="ghost" data-act="close" aria-label="Close">✕</button>
    </div>
    <div class="task-panel-body">
      <h2 tabindex="-1">${escape(t.title)}</h2>
      <div class="task-panel-who">
        <span class="initials" aria-hidden="true">${escape(initials(a?.name))}</span>
        <span class="text-body-strong">${escape(a?.name ?? '—')}${d ? ` · ${escape(d.name)}` : ''}</span>
        <span class="text-mono sub task-panel-meta">${escape(brain.split(' · ')[0] || 'Automatic AI')} / ${minutes((running ? Date.now() : t.updatedAt) - started)}${usageText(treeUsage(t, ctx.state.tasks)) ? ` / ${escape(usageText(treeUsage(t, ctx.state.tasks)))}` : ''}</span>
      </div>
      <ol class="stepper" aria-label="Stages">${stages(t).map((s) => `<li class="${s.state}" ${s.state === 'now' ? 'aria-current="step"' : ''}>${escape(s.label)}</li>`).join('')}</ol>
      ${t.pausar ? '<p class="sub">Pause requested: it stops after the current step.</p>' : ''}
      <div class="text-label sub">Timeline</div>
      <ol class="story">${story.map((l) => `<li><span class="text-mono">${time(l.at)}</span><span>${escape(l.text)}</span></li>`).join('')}
        ${running && last && !story.includes(last) ? `<li class="now"><span class="text-mono">now</span><span>${escape(last.text)}…</span></li>` : ''}</ol>
      ${parts.length ? `<div class="text-label sub">Task parts</div><ul class="parts">${parts.map((p) => `<li><span>${escape(agent(p.agentId)?.name ?? '?')}: ${escape(p.title)}</span><span class="chip st-${p.status}">${escape(STATUS[p.status] ?? p.status)}</span></li>`).join('')}</ul>` : ''}
      <div class="text-label sub">Result preview</div>
      <div class="preview md">${previewText ? `${preview ? `<div class="text-mono sub">${escape(preview.path)}</div>` : ''}${md(previewText.slice(0, 1200))}` : '<span class="sub">The preview shows up once there is a saved draft.</span>'}</div>
      ${boardEmbed(t, running)}
      <p class="sub">You get a notification when the deliverable is ready for review.</p>
    </div>
    <div class="task-panel-foot">
      <button type="button" class="primary" data-act="chat">Chat with ${escape(a?.name ?? 'the agent')}</button>
      ${action}
    </div>`;
}

panel().addEventListener('click', async (e) => {
  const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
  if (!act || !open) return;
  const id = open.id;
  const t = ctx.state.tasks.find((x) => x.id === id);
  try {
    if (act === 'close') closeTaskPanel();
    if (act === 'chat' && t) { closeTaskPanel(); openAgent(t.agentId); }
    if (act === 'pause') { await api(`/tasks/${id}/pausar`, { method: 'POST' }); toast('Pause requested'); }
    if (act === 'continue') { await api(`/tasks/${id}/continuar`, { method: 'POST' }); toast('Continuing the task'); }
    if (act === 'answer') decisionsModal(id);
    if (act === 'review') { closeTaskPanel(); reviewModal(id); }
  } catch (err) { toast(err.message, 'erro'); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isTaskPanelOpen() && !document.querySelector('#modal-root .modal')) closeTaskPanel(); });
