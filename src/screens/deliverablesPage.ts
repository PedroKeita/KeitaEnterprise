// Deliverables (Figma W37): everything the agents handed over, with its state, who made it and the task.
// A document opens the review (W06), a code change opens the diff (W29) — the same address, the kind decides.
import { api, toast, escape } from '../ui/util.ts';
import { ctx, agent } from '../app/ctx.ts';
import { registerPage } from '../app/pages.ts';
import { go } from '../app/router.ts';
import { avatar, when, ic } from '../ui/kit.ts';

type Kind = 'doc' | 'code' | 'board';
interface Row { id: string; taskId: string | null; kind: Kind; name: string; detail: string; state: 'review' | 'done' | 'running'; agentId: string | null; from: string; task: string; at: number; path?: string }

const STATES = { review: ['eye', 'Ready for review', 'pronto'], done: ['check', 'Done', 'concluida'], running: ['half', 'In progress', 'em_andamento'] } as const;
const FILTERS: [string, string][] = [['all', 'All'], ['review', 'Ready for review'], ['done', 'Done'], ['running', 'In progress']];
let filter = 'all';
let query = '';
let files: { path: string; name: string; department: string; mtime: number }[] = [];

const kindOf = (p: string): Kind => (/\.excalidraw$/i.test(p) ? 'board' : 'doc');
const stateOfTask = (t): Row['state'] => (['em_andamento', 'aguardando', 'pendente', 'precisa_dono', 'pausada'].includes(t.status) ? 'running' : t.revisao === 'pendente' ? 'review' : 'done');

/** One row per task that delivered something (its files, or its code branch), plus files no task claims. */
export function deliverableRows(tasks: any[], disk: typeof files, agentName: (id: string) => string | undefined): Row[] {
  const rows: Row[] = [];
  const claimed = new Set<string>();
  for (const t of tasks.filter((x) => !x.parentId)) {
    const ws = Object.values(t.workspaces ?? {}) as any[];
    const own = (t.files ?? []) as string[];
    own.forEach((p) => claimed.add(p));
    const subFiles = tasks.filter((x) => x.parentId === t.id).flatMap((x) => x.files ?? []);
    subFiles.forEach((p) => claimed.add(p));
    const all = [...own, ...subFiles];
    if (!ws.length && !all.length) continue;
    const base = { taskId: t.id, state: stateOfTask(t), agentId: t.agentId, from: agentName(t.agentId) ?? '—', task: t.title, at: t.updatedAt ?? t.createdAt };
    if (ws.length) rows.push({ ...base, id: `${t.id}:code`, kind: 'code', name: t.title, detail: ws.map((w) => w.branch).join(' · ') || 'Code changes' });
    const docs = all.filter((p) => kindOf(p) === 'doc'), boards = all.filter((p) => kindOf(p) === 'board');
    if (docs.length) rows.push({ ...base, id: `${t.id}:doc`, kind: 'doc', name: t.title, detail: docs.length === 1 ? docs[0] : `${docs.length} files · ${docs[0]}`, path: docs[0] });
    for (const b of boards) rows.push({ ...base, id: `${t.id}:${b}`, kind: 'board', name: t.title, detail: 'LousIA board', path: b });
  }
  for (const f of disk) {
    if (claimed.has(f.path)) continue;
    rows.push({ id: f.path, taskId: null, kind: kindOf(f.path), name: f.name.replace(/\.(md|txt|excalidraw)$/i, ''), detail: f.path, state: 'done', agentId: null, from: f.department, task: '—', at: f.mtime, path: f.path });
  }
  return rows.sort((a, b) => b.at - a.at);
}

const pill = (s: Row['state']) => { const [i, label, key] = STATES[s]; return `<span class="state-pill st-${key}">${ic(i)}${label}</span>`; };
function row(r: Row) {
  return `<div class="ktable-row" role="button" tabindex="0" data-row="${escape(r.id)}" aria-label="${escape(`${r.name}, ${STATES[r.state][1]}`)}">
    <span class="who">${ic(r.kind === 'code' ? 'code' : r.kind === 'board' ? 'board' : 'file')}<span class="cell-main"><b>${escape(r.name)}</b><span class="sub">${escape(r.detail)}</span></span></span>
    <span>${pill(r.state)}</span>
    <span class="who">${avatar(r.from)}${escape(r.from)}</span>
    <span class="sub">${escape(r.task)}</span>
    <span class="sub">${escape(when(r.at))}</span>
    <span class="row-actions">${ic('chevron')}</span>
  </div>`;
}

function draw(el: HTMLElement) {
  const rows = deliverableRows(ctx.state.tasks, files, (id) => agent(id)?.name);
  const q = query.trim().toLowerCase();
  const shown = rows.filter((r) => (filter === 'all' || r.state === filter) && (!q || `${r.name} ${r.detail} ${r.from} ${r.task}`.toLowerCase().includes(q)));
  const folder = ctx.state.settings?.destinoEntregas || 'Documents/Keita/Deliverables';
  const searchHad = el.querySelector<HTMLInputElement>('[data-search]') === document.activeElement;
  el.innerHTML = `
    <div class="page-head"><div><h1 tabindex="-1">Deliverables</h1><p class="sub">Everything your agents handed over. Approved files are saved in ${escape(folder)}.</p></div>
      <div class="page-actions"><button type="button" data-open-folder>Open folder</button></div></div>
    <div class="filter-row"><div class="filter-row" role="group" aria-label="Filter by state">${FILTERS.map(([k, label]) => `<button type="button" class="filter-chip" data-filter="${k}" aria-pressed="${filter === k}">${label} <span class="n">${rows.filter((r) => k === 'all' || r.state === k).length}</span></button>`).join('')}</div>
      <label class="page-search" style="margin-left:auto;min-width:300px">${ic('search')}<span class="sr-only">Search deliverables</span><input data-search placeholder="Search deliverables" value="${escape(query)}"></label></div>
    ${!rows.length ? `<div class="page-empty"><p>Nothing delivered yet.</p><button type="button" class="btn primary" data-new-task>New task</button></div>`
      : !shown.length ? '<div class="page-empty"><p>Nothing found.</p></div>'
      : `<div class="ktable" style="--cols: minmax(0,1.6fr) 170px 140px minmax(0,1fr) 100px 32px">
        <div class="ktable-head" aria-hidden="true"><span>Deliverable</span><span>Status</span><span>From</span><span>Task</span><span>When</span><span></span></div>
        ${shown.slice(0, 300).map(row).join('')}</div>`}`;
  if (searchHad) { const s = el.querySelector<HTMLInputElement>('[data-search]')!; s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
}

function openRow(id: string) {
  const r = deliverableRows(ctx.state.tasks, files, (x) => agent(x)?.name).find((x) => x.id === id);
  if (!r) return;
  if (r.kind === 'board' && r.taskId) {
    // a LousIA board opens in LousIA's own window (decision 3 of 22/12)
    const c = (ctx.state.connectors ?? []).find((x) => x.preset === 'lousia');
    let origin = 'http://localhost:5175';
    try { if (c?.url) origin = new URL(c.url).origin; } catch { /* default address */ }
    return window.open(`${origin}/board/${encodeURIComponent(r.taskId.toLowerCase())}`, '_blank', 'noopener');
  }
  if (r.taskId) return go(`/deliverables/${encodeURIComponent(r.taskId)}`);
  if (r.path) api('/entregas/abrir', { method: 'POST', body: { path: r.path } }).catch((e) => toast(e.message, 'erro'));
}

let wired: HTMLElement | null = null;
registerPage('deliverables', {
  async render(el) {
    draw(el);
    try { files = await api('/entregas'); } catch (err) { toast(`Could not list the deliverables: ${err.message}`, 'erro'); }
    if (el.dataset.page === 'deliverables') draw(el);
    if (wired === el) return;
    wired = el;
    el.addEventListener('click', (e) => {
      if (el.dataset.page !== 'deliverables') return;
      const t = e.target as HTMLElement;
      const f = t.closest<HTMLElement>('[data-filter]')?.dataset.filter;
      if (f) { filter = f; return draw(el); }
      if (t.closest('[data-new-task]')) return go('/tasks/new');
      if (t.closest('[data-open-folder]')) return void api('/entregas/abrir', { method: 'POST', body: {} }).catch((err) => toast(err.message, 'erro'));
      const id = t.closest<HTMLElement>('[data-row]')?.dataset.row;
      if (id) openRow(id);
    });
    el.addEventListener('input', (e) => {
      const s = (e.target as HTMLElement).closest<HTMLInputElement>('[data-search]');
      if (s && el.dataset.page === 'deliverables') { query = s.value; draw(el); }
    });
    el.addEventListener('keydown', (e) => {
      const r = (e.target as HTMLElement).closest<HTMLElement>('.ktable-row[data-row]');
      if (el.dataset.page === 'deliverables' && r && e.target === r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openRow(r.dataset.row!); }
    });
  },
  refresh(el) { draw(el); },
});
