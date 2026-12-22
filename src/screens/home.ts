// Home "Since you left" (Figma W01): what changed since the last visit, what needs you,
// failures with "Try again", upcoming deadlines and the latest finished tasks. Opens beside the office.
import { emptyState } from '../ui/empty.ts';
import { stalledTasks, quietMinutes } from '../app/stall.ts';
import { $, api, toast, escape } from '../ui/util.ts';
import { ctx, agent, dept } from '../app/ctx.ts';
import { pendingDecisions, decisionsModal } from './decisions.ts';
import { pendingReviews, reviewModal } from './review.ts';
import { openTaskPanel } from './taskPanel.ts';
import { tasksFiltered } from './tasksPage.ts';
import { go } from '../app/router.ts';
import { ic, shortDate, avatar } from '../ui/kit.ts';
import { retryModal } from './retry.ts';

const VISIT_KEY = 'keita.home.lastVisit';
const DAY = 86400000;
const panel = () => $('#home');
let since = 0;
let quota: { nome: string; pct: number | null; janela: string } | null = null;

const lastVisit = () => { try { return Number(localStorage.getItem(VISIT_KEY)) || 0; } catch { return 0; } };
const saveVisit = () => { try { localStorage.setItem(VISIT_KEY, String(Date.now())); } catch { /* sem armazenamento */ } };
window.addEventListener('beforeunload', () => { if (isHomeOpen()) saveVisit(); });

const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
const time = (at: number) => new Date(at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
const period = (ms: number) => (ms < 2 * 3600000 ? 'in the last hour' : ms < DAY * 2 ? `in the last ${Math.round(ms / 3600000)} hours` : `in the last ${Math.round(ms / DAY)} days`);
const who = (t) => { const a = agent(t.agentId); return `${escape(a?.name ?? 'Someone')}${dept(a?.departmentId) ? ` · ${escape(dept(a.departmentId).name)}` : ''}`; };

/** Home opens by itself only when something changed since the last visit (W01): a task moved, or something waits. */
export function changedSinceLastVisit() {
  const prev = lastVisit();
  if (!prev) return true;
  if (pendingDecisions().length || pendingReviews().length) return true;
  return ctx.state.tasks.some((t) => !t.parentId && (t.updatedAt ?? 0) > prev && ['concluida', 'erro'].includes(t.status));
}

export const isHomeOpen = () => !panel().classList.contains('hidden');

export async function openHome() {
  const prev = lastVisit();
  since = prev && Date.now() - prev < 30 * DAY ? prev : Date.now() - DAY;
  panel().classList.remove('hidden');
  document.body.classList.add('home-open');
  renderHome();
  (panel().querySelector('h2') as HTMLElement | null)?.focus();
  try {
    const { cotas } = await api('/cotas');
    const c = cotas.find((x) => x.id === 'claude' && x.instalado) ?? cotas.find((x) => x.instalado && x.janelas?.length);
    quota = c ? { nome: c.nome, pct: c.janelas[0]?.pct ?? null, janela: c.janelas[0]?.nome ?? '' } : null;
    renderHome();
  } catch { /* no quota: the board shows what it has */ }
}

export function closeHome() {
  if (!isHomeOpen()) return;
  saveVisit();
  panel().classList.add('hidden');
  document.body.classList.remove('home-open');
}

export function renderHome() {
  if (!isHomeOpen()) return;
  const main = ctx.state.tasks.filter((t) => !t.parentId);
  const recent = main.filter((t) => t.updatedAt >= since);
  const done = recent.filter((t) => t.status === 'concluida').sort((a, b) => b.updatedAt - a.updatedAt);
  const failed = recent.filter((t) => t.status === 'erro').sort((a, b) => b.updatedAt - a.updatedAt);
  const files = done.reduce((n, t) => n + (t.files?.length ?? 0), 0);
  const needs = [
    ...pendingDecisions().map((t) => ({ t, label: t.decisao.pergunta, act: 'decide', button: 'Decide', cls: 'decision-confirm' })),
    ...pendingReviews().map((t) => ({ t, label: 'Deliverable ready for review', act: 'review', button: 'Review', cls: 'review-button' })),
  ];
  const deadlines = main
    .filter((t) => t.prazo && !['concluida', 'erro'].includes(t.status) && t.prazo - Date.now() < 2 * DAY)
    .sort((a, b) => a.prazo - b.prazo);
  const stalled = stalledTasks(ctx.state.tasks, Date.now());
  const owner = String(ctx.state.settings?.ownerName || '').trim().split(/\s+/)[0];
  panel().innerHTML = `
    <div class="home-head">
      <div><h2 tabindex="-1">${greeting()}${owner ? `, ${escape(owner)}` : ''}.</h2>
      <p class="sub">Here is what changed ${period(Date.now() - since)}.</p></div>
      <button type="button" class="ghost" data-act="close" aria-label="Close Home">${ic('close')}</button>
    </div>
    <dl class="home-stats">
      <div><button type="button" data-act="stat-done"><dt>Done</dt><dd>${done.length}</dd></button></div>
      <div><button type="button" data-act="stat-deliverables"><dt>Deliverables</dt><dd>${files}</dd></button></div>
      <div class="${failed.length ? 'bad' : ''}"><button type="button" data-act="stat-failed"><dt>Failed</dt><dd>${failed.length}</dd></button></div>
      <div><button type="button" data-act="stat-quota"><dt>${quota ? `${escape(quota.nome.split(' ')[0])} quota` : 'Quota'}</dt><dd>${quota?.pct != null ? `${quota.pct}%` : '—'}</dd></button></div>
    </dl>
    <h3 class="home-title">Needs you ${needs.length ? `<span class="count-badge">${needs.length}</span>` : ''}</h3>
    ${needs.length ? `<ul class="home-needs">${needs.slice(0, 5).map(({ t, label, act, button, cls }) => `<li>
        ${avatar(agent(t.agentId)?.name)}
        <div><div class="sub">${who(t)}</div><div>${escape(label)}</div></div>
        <button type="button" class="${cls}" data-act="${act}" data-task="${escape(t.id)}">${button}</button></li>`).join('')}</ul>`
      : emptyState({ title: 'Nothing is waiting for you.', text: 'Decisions and deliverables to review show up here.' })}
    ${failed.slice(0, 2).map((t) => `<div class="home-alert" role="status">${ic('alert')}
      <div class="home-alert-text"><b>${who(t)} · ${escape(t.title)}</b><div>${escape(String(t.erroResumo ?? '').slice(0, 140)) || 'The task failed. Nothing was lost.'}</div></div>
      <button type="button" data-act="retry" data-task="${escape(t.id)}">Try again</button></div>`).join('')}
    ${stalled.slice(0, 2).map((t) => `<div class="home-alert stuck" role="status">
      <div class="home-alert-text"><b>${who(t)} · ${escape(t.title)}</b><div>No news for ${quietMinutes(t, Date.now())} min. The AI may be stuck.</div></div>
      <button type="button" data-act="open" data-task="${escape(t.id)}">Open</button>
      <button type="button" data-act="pause" data-task="${escape(t.id)}">Pause</button></div>`).join('')}
    ${deadlines.length ? `<div class="home-row"><h3 class="home-title">Upcoming deadlines</h3><button type="button" class="link" data-act="all">See all tasks</button></div>
      <ul class="home-list">${deadlines.slice(0, 3).map((t) => `<li>${ic('calendar')}<button type="button" class="link" data-act="open" data-task="${escape(t.id)}">${escape(t.title)}</button><span class="sub">${escape(agent(t.agentId)?.name ?? '')}</span><span class="text-mono sub end">${shortDate(t.prazo)}</span></li>`).join('')}</ul>` : ''}
    <div class="home-row"><h3 class="home-title">Done</h3>${done.length ? `<button type="button" class="link" data-act="board">See all ${done.length} tasks</button>` : ''}</div>
    ${done.length ? `<ul class="home-list">${done.slice(0, 3).map((t) => `<li>${ic('check')}<button type="button" class="link" data-act="open" data-task="${escape(t.id)}">${escape(t.title)}</button><span class="text-mono sub end">${time(t.updatedAt)}</span></li>`).join('')}</ul>` : '<p class="sub">No tasks finished in this period.</p>'}`;
}

panel().addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!b) return;
  const id = b.dataset.task;
  try {
    if (b.dataset.act === 'close') closeHome();
    if (b.dataset.act === 'decide') go(`/decisions/${encodeURIComponent(id)}`);
    if (b.dataset.act === 'review') go(`/deliverables/${encodeURIComponent(id)}`);
    if (b.dataset.act === 'open') go(`/tasks/${encodeURIComponent(id)}`);
    if (b.dataset.act === 'board') tasksFiltered('done');
    if (b.dataset.act === 'all') go('/tasks');
    if (b.dataset.act === 'stat-done') tasksFiltered('done');
    if (b.dataset.act === 'stat-failed') tasksFiltered('failed');
    if (b.dataset.act === 'stat-deliverables') go('/deliverables');
    if (b.dataset.act === 'stat-quota') go('/ais/quotas');
    if (b.dataset.act === 'pause') { await api(`/tasks/${id}/pausar`, { method: 'POST' }); toast('Pause requested'); }
    if (b.dataset.act === 'retry') { const t = ctx.state.tasks.find((x) => x.id === id); if (t) retryModal(t); }
  } catch (err) { toast(err.message, 'erro'); }
});

// stuck tasks depend on the clock, not only on new events
setInterval(() => renderHome(), 60000);
