import { treeUsage, usageText } from '../app/usage.ts';
import { ic } from '../ui/kit.ts';
// Task in progress (Figma W05): panel on the right, with the office beside it showing the agent.
// Shows the stage (instead of a percentage), the key moments, the delegated parts and a preview of the result.
import { boardEmbed } from './board.ts';
import { $, STATUS, api, ago, toast, md, escape } from '../ui/util.ts';
import { ctx, agent, dept } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { stages, storyLine } from '../app/taskStage.ts';
import { openAgent, closeSidebar } from './agent.ts';
import { go } from '../app/router.ts';
import { confirmDialog } from '../ui/confirm.ts';
import { statePill, stateOf, avatar, aiChip } from '../ui/kit.ts';
import { copyDiagnostics } from './helpPage.ts';
import { retryModal, retryWithUndo } from './retry.ts';

const panel = () => $('#task-panel');
let open: { id: string; updatedAt: number } | null = null;
let preview: { path: string; text: string } | null = null;

const time = (at: number) => new Date(at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
const initials = (name = '') => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
const minutes = (ms: number) => (ms < 60000 ? 'under 1 min' : ms < 3600000 ? `${Math.round(ms / 60000)} min` : `${Math.floor(ms / 3600000)} h ${Math.round((ms % 3600000) / 60000)} min`);

export const openTaskId = () => open?.id ?? null;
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

/** The best AI to continue with now (W10 "Continue with …"): a connected one other than the one that failed. */
export function bestAi(failed: string) {
  const fromModel = (m: string) => String(m || '').split(':')[0];
  const options = (ctx.models?.options ?? []).filter((o) => o.id && !/simula/.test(o.id));
  const ok = (ctx.models?.cerebros ?? []).filter((c) => c.estado === 'ok').map((c) => c.id);
  const ollama = ctx.models?.providers?.ollama?.online ? 'ollama' : null;
  const gemini = ctx.models?.providers?.gemini?.configured ? 'gemini' : null;
  const order = [...ok, gemini, ollama].filter(Boolean).filter((p) => p !== fromModel(failed));
  for (const p of order) { const o = options.find((x) => x.id.startsWith(`${p}:`)); if (o) return { id: o.id, name: o.label.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').split(' · ')[0].replace(/ (Pro|Max)$/, '') }; }
  return null;
}
/** When the AI that stopped comes back (its quota), if known. */
const backAt = (brain: string) => (ctx.models?.cerebros ?? []).find((c) => c.estado === 'sem_cota' && brain.toLowerCase().includes(String(c.nome).toLowerCase().split(' ')[0]))?.volta ?? null;

function notice(t, a, running: boolean) {
  const name = escape(a?.name ?? 'the agent');
  const brain = t.model || ctx.models?.brains?.[t.agentId] || '';
  if (t.status === 'pausada') {
    return `<div class="task-notice"><b>Paused by you${t.pausadaEm ? ` at ${time(t.pausadaEm)}` : ''}</b><span>The steps done so far were saved. Nothing runs and no quota is used until you resume.</span></div>`;
  }
  if (t.status === 'interrompida') {
    return t.cancelada ? '<div class="task-notice"><b>Canceled</b><span>This task ended here. What it saved stays in Deliverables.</span></div>'
      : '<div class="task-notice"><b>Stopped when Keita closed</b><span>Nothing was lost. It continues from the last saved step.</span></div>';
  }
  if (t.status === 'precisa_dono') return `<div class="task-notice amber"><b>${name} needs your decision</b><span>${escape(t.decisao?.pergunta ?? '')}</span><div class="notice-actions"><button type="button" class="decision-confirm" data-act="answer">Answer</button></div></div>`;
  if (t.status === 'erro') {
    const best = bestAi(t.model || '');
    const back = backAt(brain);
    const done = (t.subtasks ?? []).filter((p) => p.status === 'concluida').length, all = (t.subtasks ?? []).length;
    return `<div class="task-notice error"><b>${escape(t.erroResumo || 'The task stopped with an error.')}${back ? ` It comes back at ${time(back)}.` : ''}</b>
      <span>Nothing was lost.${all ? ` ${done} of the ${all} parts are saved.` : ''}${Object.keys(t.workspaces ?? {}).length ? ' <button type="button" class="link-btn" data-act="changes">View changes</button>' : ''}</span>
      <div class="notice-actions">${best ? `<button type="button" class="primary" data-act="continue-with" data-model="${escape(best.id)}">Continue with ${escape(best.name)}</button>` : '<button type="button" class="primary" data-act="retry-modal">Try again</button>'}
        ${back ? `<button type="button" data-act="wait" data-at="${back}">Wait until ${time(back)}</button>` : ''}
        ${Object.keys(t.workspaces ?? {}).length ? '<button type="button" data-act="editor">Open in editor</button>' : ''}
        ${best ? '<button type="button" data-act="retry-modal">Other options</button>' : ''}</div></div>`;
  }
  const quiet = running && t.status === 'em_andamento' && !t.pausar ? Math.floor((Date.now() - (t.lastLogAt ?? t.updatedAt ?? Date.now())) / 60000) : 0;
  if (quiet >= 6) return `<div class="task-notice amber"><b>No news from ${name} for ${quiet} minutes</b><span>It may be stuck on a slow step. You can wait, pause, or try again with another AI.</span><div class="notice-actions"><button type="button" data-act="retry-modal">Try again</button></div></div>`;
  if (t.pausar) return `<div class="task-notice"><b>${t.cancelar ? 'Canceling' : 'Pausing'}</b><span>It stops after the current step.</span></div>`;
  if (t.status === 'pendente' && t.esperarAte) return `<div class="task-notice"><b>Waiting until ${time(t.esperarAte)}</b><span>It starts by itself then.</span></div>`;
  return '';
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
  const s = stateOf(t);
  const stopped = t.status === 'erro' ? `<span class="text-mono text-error">Stopped at ${time(t.updatedAt)}</span>` : '';
  const usage = usageText(treeUsage(t, ctx.state.tasks));
  const foot = t.status === 'pausada' || (t.status === 'interrompida' && !t.cancelada)
    ? `<button type="button" data-act="cancel">Cancel task</button><span class="sub foot-hint">Continues from the last saved step</span><button type="button" class="primary" data-act="continue">Resume</button>`
    : t.status === 'erro' ? '<span class="spacer"></span><button type="button" data-act="diag">Copy diagnostics</button>'
    : t.status === 'concluida' ? `<span class="spacer"></span><button type="button" class="primary" data-act="review">${t.revisao === 'pendente' ? 'Review deliverable' : 'Open deliverable'}</button>`
    : t.pausar ? '<span class="spacer"></span><button type="button" disabled>Pausing…</button>'
    : ['pendente', 'em_andamento', 'aguardando'].includes(t.status) ? '<span class="spacer"></span><button type="button" data-act="pause">Pause</button>' : '';
  return `
    <div class="task-panel-head">
      ${statePill(t)}${stopped}
      <button type="button" class="ghost" data-act="close" aria-label="Close">${ic('x')}</button>
    </div>
    <div class="task-panel-body">
      <h2 tabindex="-1">${escape(t.title)}</h2>
      <div class="task-panel-who">
        ${avatar(a?.name)}
        <span class="text-body-strong">${escape(a?.name ?? '—')}${d ? ` · ${escape(d.name)}` : ''}</span>
        <span class="task-panel-meta">${aiChip(brain)}<span class="text-mono sub">${usage ? `${escape(usage)} · ` : ''}${minutes((running ? Date.now() : t.updatedAt) - started)}</span></span>
      </div>
      <ol class="stepper" aria-label="Stages">${stages(t).map((st) => `<li class="${st.state}" ${st.state === 'now' ? 'aria-current="step"' : ''}>${ic(st.state === 'done' ? 'circleCheck' : st.state === 'now' ? 'circleDot' : 'circleDashed')}${escape(st.label)}</li>`).join('')}</ol>
      ${notice(t, a, running)}
      ${parts.length ? `<div class="text-label sub">Who does what</div><ul class="parts">${parts.map((p) => `<li><button type="button" class="link-btn" data-part="${escape(p.id)}">${avatar(agent(p.agentId)?.name)}<span>${escape(p.title)}</span></button><span class="sub st-text-${p.status}">${escape(p.status === 'aguardando' ? `Waiting for ${agent(t.agentId)?.name ?? 'a colleague'}` : stateOf(p).label)}</span>${aiChip(p.model || ctx.models.brains?.[p.agentId] || '')}</li>`).join('')}</ul>` : ''}
      <div class="text-label sub">Timeline</div>
      <ol class="story">${story.map((l) => `<li><span class="text-mono">${time(l.at)}</span><span>${escape(l.text)}</span></li>`).join('')}
        ${running && last && !story.includes(last) ? `<li class="now"><span class="text-mono">now</span><span>${escape(last.text)}…</span></li>` : ''}</ol>
      ${previewText && s.key !== 'erro' ? `<div class="text-label sub">Result preview</div><div class="preview md">${preview ? `<div class="text-mono sub">${escape(preview.path)}</div>` : ''}${md(previewText.slice(0, 1200))}</div>` : ''}
      ${boardEmbed(t, running)}
    </div>
    <div class="task-panel-foot">
      <button type="button" data-act="chat">Talk to ${escape(a?.name ?? 'the agent')}</button>
      ${foot}
    </div>`;
}

panel().addEventListener('click', async (e) => {
  const part = (e.target as HTMLElement).closest<HTMLElement>('[data-part]')?.dataset.part;
  if (part) return go(`/tasks/${encodeURIComponent(part)}`);
  const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
  if (!act || !open) return;
  const id = open.id;
  const t = ctx.state.tasks.find((x) => x.id === id);
  try {
    if (act === 'close') closeTaskPanel();
    if (act === 'chat' && t) go(`/chat/${encodeURIComponent(t.agentId)}`);
    if (act === 'pause') { await api(`/tasks/${id}/pausar`, { method: 'POST' }); toast('Pause requested'); }
    if (act === 'continue') { await api(`/tasks/${id}/continuar`, { method: 'POST' }); toast('Continuing the task'); }
    if (act === 'answer') go(`/decisions/${encodeURIComponent(id)}`);
    if (act === 'review' || act === 'changes') go(`/deliverables/${encodeURIComponent(id)}`);
    if (act === 'cancel') {
      if (!(await confirmDialog({ title: 'Cancel this task?', text: 'It stops for good. What it already saved stays in Deliverables.', confirm: 'Cancel task', cancel: 'Keep task' }))) return;
      await api(`/tasks/${id}/cancelar`, { method: 'POST' });
      toast('Task canceled');
    }
    if (act === 'wait') { const at = Number((e.target as HTMLElement).closest<HTMLElement>('[data-at]')!.dataset.at); await api(`/tasks/${id}/esperar`, { method: 'POST', body: { ate: at } }); toast(`It starts by itself at ${time(at)}`); go('/tasks'); }
    if (act === 'editor') await api(`/tasks/${id}/editor`, { method: 'POST' });
    if (act === 'diag') await copyDiagnostics();
    if (act === 'retry-modal' && t) retryModal(t);
    if (act === 'continue-with' && t) await retryWithUndo(t, { agentId: t.agentId, model: (e.target as HTMLElement).closest<HTMLElement>('[data-model]')!.dataset.model!, fresh: false });
  } catch (err) { toast(err.message, 'erro'); }
});
