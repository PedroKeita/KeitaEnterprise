// Tasks (Figma W25): every task by state, with filters, the person and the AI. A row opens the version of the task
// its state calls for (15.3): running → panel, needs you → decision, ready → review, error → panel with the reason.
import { api, toast, escape } from '../ui/util.ts';
import { ctx, agent } from '../app/ctx.ts';
import { registerPage } from '../app/pages.ts';
import { go } from '../app/router.ts';
import { confirmDialog } from '../ui/confirm.ts';
import { statePill, stateOf, avatar, aiChip, when, shortDate, clock, ic } from '../ui/kit.ts';

export const FILTERS: [string, string, (t: any) => boolean][] = [
  ['all', 'All', () => true],
  ['running', 'In progress', (t) => ['em_andamento', 'aguardando'].includes(t.status)],
  ['queued', 'Queued', (t) => ['pendente', 'pausada'].includes(t.status)],
  ['you', 'Waiting for you', (t) => ['precisa_dono', 'pronto'].includes(stateOf(t).key)],
  ['done', 'Done', (t) => stateOf(t).key === 'concluida'],
  ['failed', 'Failed', (t) => ['erro', 'interrompida'].includes(t.status)],
];
const MAX_ROWS = 200;
let filter = 'all';
let byAgent: string | null = null;
let retryOpen: string | null = null;
let retryChoice: { agentId: string; model: string } | null = null;

/** Opens Tasks filtered (Home "Done", "Failed"; an employee's "See all in Tasks"). */
export function tasksFiltered(f: string, agentId: string | null = null) { filter = f; byAgent = agentId; go('/tasks'); }

const brainOf = (t) => t.model || ctx.models?.brains?.[t.agentId] || '';
function whenOf(t) {
  if (['em_andamento', 'aguardando', 'precisa_dono'].includes(t.status)) return 'Now';
  if (t.status === 'pendente' && t.prazo) return `${ic('calendar')} Due ${escape(shortDate(t.prazo))}`;
  const ms = t.updatedAt ?? t.createdAt;
  return ms && Date.now() - ms < 86400000 && t.status === 'concluida' ? escape(clock(ms)) : escape(when(ms));
}
function subline(t) {
  if (t.status === 'erro') return escape(String(t.erroResumo ?? '').slice(0, 90));
  const parent = t.parentId && ctx.state.tasks.find((x) => x.id === t.parentId);
  return parent ? `Part of: ${escape(parent.title)}` : '';
}

function row(t) {
  const a = agent(t.agentId);
  const sub = subline(t);
  const failed = t.status === 'erro' || t.status === 'interrompida';
  return `<div class="ktable-row" role="button" tabindex="0" data-task="${escape(t.id)}" aria-label="${escape(`${t.title}, ${stateOf(t).label}`)}">
      <span>${statePill(t)}</span>
      <span class="cell-main"><b>${escape(t.title)}</b>${sub ? `<span class="sub">${sub}</span>` : ''}</span>
      <span class="who">${avatar(a?.name)}${escape(a?.name ?? '—')}</span>
      <span>${aiChip(brainOf(t))}</span>
      <span class="sub">${whenOf(t)}</span>
      <span class="row-actions">${failed ? `<button type="button" class="icon-btn" data-retry="${escape(t.id)}" aria-label="Try again" aria-expanded="${retryOpen === t.id}">${ic('retry')}</button>` : ''}<button type="button" class="icon-btn" data-delete="${escape(t.id)}" aria-label="Delete task">${ic('trash')}</button></span>
    </div>${retryOpen === t.id ? retryPanel(t) : ''}`;
}

/** Try again (W25 #8, #10–12): the same or another person and AI; Try again continues, Start over asks first. */
function retryPanel(t) {
  retryChoice ??= { agentId: t.agentId, model: t.model || '' };
  const a = agent(retryChoice.agentId);
  const options = (ctx.models?.options ?? []).filter((o) => o.id).slice(0, 6);
  return `<div class="row-retry" data-retry-panel="${escape(t.id)}">
    <b>Try again with</b>
    <div class="who">${avatar(a?.name)}${escape(a?.name ?? '—')}
      <label class="sr-only" for="retry-agent">Change person</label>
      <select id="retry-agent" data-retry-agent>${ctx.state.agents.map((x) => `<option value="${escape(x.id)}" ${x.id === retryChoice!.agentId ? 'selected' : ''}>${escape(x.name)}</option>`).join('')}</select></div>
    <div class="ai-pick" role="group" aria-label="AI">${[{ id: '', label: 'Automatic' }, ...options].map((o) => `<button type="button" data-retry-model="${escape(o.id)}" aria-pressed="${o.id === retryChoice!.model}">${aiChip(o.label)}</button>`).join('')}</div>
    <div class="page-actions" style="justify-content:flex-start"><button type="button" class="primary" data-retry-go="continue">Try again</button><button type="button" data-retry-go="fresh">Start over</button></div>
  </div>`;
}

function list() {
  const all = ctx.state.tasks.filter((t) => !byAgent || t.agentId === byAgent).sort((x, y) => (y.updatedAt ?? 0) - (x.updatedAt ?? 0));
  return { all, shown: all.filter(FILTERS.find(([k]) => k === filter)![2]) };
}

function draw(el: HTMLElement) {
  const { all, shown } = list();
  const who = byAgent ? agent(byAgent) : null;
  el.innerHTML = `
    <div class="page-head"><div><h1 tabindex="-1">Tasks</h1>${who ? `<p class="sub">Tasks of ${escape(who.name)} · <button type="button" class="link-btn" data-clear-agent>Show everyone</button></p>` : ''}</div>
      <div class="page-actions"><button type="button" data-clear-done>Clear completed</button><button type="button" class="primary" data-new-task>New task</button></div></div>
    <div class="filter-row" role="group" aria-label="Filter by state">${FILTERS.map(([k, label, fn]) => `<button type="button" class="filter-chip" data-filter="${k}" aria-pressed="${filter === k}">${label} <span class="n">${all.filter(fn).length}</span></button>`).join('')}</div>
    ${!all.length ? `<div class="page-empty"><p>No tasks yet.</p><button type="button" class="btn primary" data-new-task>New task</button></div>`
      : !shown.length ? `<div class="page-empty"><p>Nothing here.</p><button type="button" class="btn" data-filter="all">Clear filter</button></div>`
      : `<div class="ktable" style="--cols: 170px minmax(0,1fr) 140px 120px 110px 76px">
        <div class="ktable-head" aria-hidden="true"><span>Status</span><span>Task</span><span>Owner</span><span>AI</span><span>When</span><span></span></div>
        ${shown.slice(0, MAX_ROWS).map(row).join('')}</div>${shown.length > MAX_ROWS ? `<p class="sub">Showing the latest ${MAX_ROWS} of ${shown.length}. Clear completed tasks to see older ones.</p>` : ''}`}`;
}

function openTask(id: string) {
  const t = ctx.state.tasks.find((x) => x.id === id);
  if (!t) return;
  const s = stateOf(t).key;
  go(s === 'precisa_dono' ? `/decisions/${encodeURIComponent(id)}` : s === 'pronto' ? `/deliverables/${encodeURIComponent(id)}` : `/tasks/${encodeURIComponent(id)}`);
}

async function onClick(e: MouseEvent, el: HTMLElement) {
  const t = e.target as HTMLElement;
  const f = t.closest<HTMLElement>('[data-filter]')?.dataset.filter;
  if (f) { filter = f; return draw(el); }
  if (t.closest('[data-clear-agent]')) { byAgent = null; return draw(el); }
  if (t.closest('[data-new-task]')) return go('/tasks/new');
  if (t.closest('[data-clear-done]')) {
    const n = ctx.state.tasks.filter((x) => x.status === 'concluida').length;
    if (!n) return toast('There are no finished tasks to clear');
    if (!(await confirmDialog({ title: 'Clear completed tasks?', text: `${n} finished task${n === 1 ? '' : 's'} and their history will be deleted. Approved files stay in your folder. This cannot be undone.`, confirm: 'Clear completed', cancel: 'Keep tasks' }))) return;
    try { const r = await api('/tasks/clear-done', { method: 'POST' }); toast(`${r.removidas ?? n} task${(r.removidas ?? n) === 1 ? '' : 's'} cleared`); } catch (err) { toast(err.message, 'erro'); }
    return;
  }
  const del = t.closest<HTMLElement>('[data-delete]')?.dataset.delete;
  if (del) {
    const task = ctx.state.tasks.find((x) => x.id === del);
    if (!task) return;
    const parts = ctx.state.tasks.filter((x) => x.parentId === del).length;
    if (!(await confirmDialog({ title: 'Delete this task?', text: `"${task.title}"${parts ? ` and its ${parts} parts` : ''} and its history will be deleted. Files already approved stay in your folder. This cannot be undone.`, confirm: 'Delete task', cancel: 'Keep task' }))) return;
    try { await api(`/tasks/${del}`, { method: 'DELETE' }); toast('Task deleted'); } catch (err) { toast(err.message, 'erro'); }
    return;
  }
  const retry = t.closest<HTMLElement>('[data-retry]')?.dataset.retry;
  if (retry) { retryOpen = retryOpen === retry ? null : retry; retryChoice = null; return draw(el); }
  const model = t.closest<HTMLElement>('[data-retry-model]');
  if (model && retryChoice) { retryChoice.model = model.dataset.retryModel ?? ''; return draw(el); }
  const goBtn = t.closest<HTMLElement>('[data-retry-go]')?.dataset.retryGo;
  if (goBtn && retryOpen && retryChoice) {
    const fresh = goBtn === 'fresh';
    if (fresh && !(await confirmDialog({ title: 'Start over?', text: 'What this task already did is thrown away and it starts from zero.', confirm: 'Start over', cancel: 'Keep progress' }))) return;
    const id = retryOpen;
    try {
      await api(`/tasks/${id}/retry`, { method: 'POST', body: { agentId: retryChoice.agentId, model: retryChoice.model, fresh } });
      retryOpen = null; retryChoice = null;
      go(`/tasks/${encodeURIComponent(id)}`);
    } catch (err) { toast(err.message, 'erro'); }
    return;
  }
  if (t.closest('.row-retry, select')) return;
  const id = t.closest<HTMLElement>('[data-task]')?.dataset.task;
  if (id) openTask(id);
}

let wired: HTMLElement | null = null;
registerPage('tasks', {
  render(el) {
    draw(el);
    if (wired === el) return;
    wired = el;
    el.addEventListener('click', (e) => { if (el.dataset.page === 'tasks') onClick(e, el); });
    el.addEventListener('keydown', (e) => {
      if (el.dataset.page !== 'tasks') return;
      const r = (e.target as HTMLElement).closest<HTMLElement>('.ktable-row[data-task]');
      if (r && (e.key === 'Enter' || e.key === ' ') && e.target === r) { e.preventDefault(); openTask(r.dataset.task!); }
    });
    el.addEventListener('change', (e) => {
      const s = (e.target as HTMLElement).closest<HTMLSelectElement>('[data-retry-agent]');
      if (s && retryChoice && el.dataset.page === 'tasks') { retryChoice.agentId = s.value; draw(el); }
    });
  },
  refresh(el) { if (!el.contains(document.activeElement) || !(document.activeElement as HTMLElement)?.matches('select')) draw(el); },
});
