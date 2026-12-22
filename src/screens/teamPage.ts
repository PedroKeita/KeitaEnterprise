// Team (Figma W16 list, W13 org chart) and the skills every agent can use. List and org chart have the same three
// buttons (15.4): New room, New department, Hire. Team opens on the view used last.
import { api, toast, escape, md } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { ctx, dept } from '../app/ctx.ts';
import { registerPage } from '../app/pages.ts';
import { go } from '../app/router.ts';
import { deptModal, roomModal, agentModal, whereIs, currentTask } from './team.ts';
import { avatar, aiChip, ic } from '../ui/kit.ts';

const VIEW_KEY = 'keita.team.view';
export const teamView = () => { try { return localStorage.getItem(VIEW_KEY) === 'chart' ? 'chart' : 'list'; } catch { return 'list'; } };
const saveView = (v: string) => { try { localStorage.setItem(VIEW_KEY, v); } catch { /* no storage */ } };
let deptFilter = '';
let query = '';
let skills: { name: string; file: string; description: string }[] | null = null;

const roomOf = (a) => ctx.state.rooms?.find((r) => r.id === a.roomId)?.name ?? whereIs(a);
const nowOf = (a) => { const t = currentTask(a); return t ? t.title : 'Free'; };
const director = () => ctx.state.agents.find((a) => a.rank === 'diretora');

function head(view: string) {
  const deps = ctx.state.departments.length, people = ctx.state.agents.length;
  return `<div class="page-head"><div><h1 tabindex="-1">Team</h1><p class="sub">${deps} department${deps === 1 ? '' : 's'} · ${people} employee${people === 1 ? '' : 's'}${view === 'chart' ? ` · ${ctx.state.rooms?.length ?? 0} rooms` : ''}</p></div>
    <div class="page-actions"><div class="seg-tabs" role="group" aria-label="View">${[['list', 'List'], ['chart', 'Org chart'], ['skills', 'Skills']].map(([k, l]) => `<button type="button" data-view="${k}" aria-pressed="${view === k}">${l}</button>`).join('')}</div>
      <button type="button" data-new-room>New room</button><button type="button" data-new-dept>New department</button><button type="button" class="primary" data-hire>Hire</button></div></div>`;
}

function listView() {
  const q = query.trim().toLowerCase();
  const people = ctx.state.agents.filter((a) => (!deptFilter || a.departmentId === deptFilter) && (!q || `${a.name} ${a.role} ${roomOf(a)} ${dept(a.departmentId)?.name ?? ''}`.toLowerCase().includes(q)));
  const count = (id) => ctx.state.agents.filter((a) => a.departmentId === id).length;
  return `<div class="team-layout">
    <nav aria-label="Departments"><h2 class="section-label">Departments</h2>
      <button type="button" class="dept-item${!deptFilter ? ' on' : ''}" data-dept="">${ic('users')}<span>All</span><span class="n">${ctx.state.agents.length}</span></button>
      ${ctx.state.departments.map((d) => `<div class="dept-item${deptFilter === d.id ? ' on' : ''}"><button type="button" class="dept-pick" data-dept="${escape(d.id)}"><span class="dot" style="background:${escape(d.color ?? 'currentColor')}"></span><span>${escape(d.name)}</span></button><span class="n">${count(d.id)}</span><button type="button" class="icon-btn" data-edit-dept="${escape(d.id)}" aria-label="Edit ${escape(d.name)}">${ic('pencil')}</button></div>`).join('')}
    </nav>
    <div class="team-main">
      <label class="page-search">${ic('search')}<span class="sr-only">Search people</span><input data-search placeholder="Search by name, role or room" value="${escape(query)}"></label>
      ${people.length ? `<div class="ktable" style="--cols: minmax(0,1.4fr) minmax(0,1fr) minmax(0,1fr) 130px minmax(0,1fr) 24px">
        <div class="ktable-head" aria-hidden="true"><span>Employee</span><span>Department</span><span>Room</span><span>AI</span><span>Now</span><span></span></div>
        ${people.map((a) => `<div class="ktable-row" role="button" tabindex="0" data-agent="${escape(a.id)}" aria-label="${escape(`${a.name}, ${a.role}`)}">
          <span class="who">${avatar(a.name, 'lg')}<span class="cell-main"><b>${escape(a.name)}</b><span class="sub">${escape(a.role)}</span></span></span>
          <span>${escape(dept(a.departmentId)?.name ?? '—')}</span><span class="sub">${escape(roomOf(a))}</span>
          <span>${aiChip(ctx.models?.brains?.[a.id] || a.model || 'Automatic')}</span>
          <span class="sub">${escape(nowOf(a))}</span><span>${ic('chevron')}</span></div>`).join('')}</div>`
      : `<div class="page-empty"><p>${q ? 'No one with that name.' : 'No one here yet.'}</p>${deptFilter ? `<button type="button" class="btn primary" data-hire="${escape(deptFilter)}">Hire</button>` : ''}</div>`}
    </div></div>`;
}

function chartView() {
  const dir = director();
  const deps = ctx.state.departments.filter((d) => !dir || d.id !== dir.departmentId || ctx.state.agents.some((a) => a.departmentId === d.id && a.id !== dir.id));
  return `<div class="org">
    ${dir ? `<button type="button" class="org-top" data-agent="${escape(dir.id)}">${ic('org')}<span><span class="section-label">${escape(dept(dir.departmentId)?.name ?? 'Executive')}</span><b>${escape(dir.name)} splits the work</b></span></button>` : ''}
    <div class="org-cols">${deps.map((d) => {
      const people = ctx.state.agents.filter((a) => a.departmentId === d.id && a.id !== dir?.id);
      return `<section class="org-col${people.length ? '' : ' empty'}" aria-label="${escape(d.name)}">
        <button type="button" class="org-col-head" data-edit-dept="${escape(d.id)}"><span class="dot" style="background:${escape(d.color ?? 'currentColor')}"></span><b>${escape(d.name)}</b><span class="n">${people.length}</span></button>
        ${people.map((a) => `<button type="button" class="org-card" data-agent="${escape(a.id)}">${avatar(a.name, 'lg')}<span class="cell-main"><b>${escape(a.name)}</b><span class="sub">${escape(a.role)}</span></span>${ic('chevron')}</button>`).join('')
          || `<div class="org-empty">${ic('userplus')}<span class="sub">No one here yet.</span></div>`}
        <button type="button" class="btn${people.length ? '' : ' primary'} org-hire" data-hire="${escape(d.id)}">+ Hire</button>
      </section>`;
    }).join('')}</div>
    ${deps.some((d) => !ctx.state.agents.some((a) => a.departmentId === d.id)) ? `<p class="page-note">${ic('info')}Some departments have no one yet. Hire someone or ask the Executive for a suggestion.</p>` : ''}
  </div>`;
}

function skillsView() {
  if (!skills) return '<p class="sub">Loading the skills…</p>';
  return `<p class="sub">Ready-made procedures every agent can read before doing similar work. The Documentation department keeps them up to date.</p>
    ${skills.length ? `<div class="ktable" style="--cols: minmax(0,1fr) 24px">${skills.map((s) => `<button type="button" class="ktable-row" data-skill="${escape(s.file)}"><span class="cell-main"><b>${escape(s.name)}</b><span class="sub">${escape(s.description)}</span></span>${ic('chevron')}</button>`).join('')}</div>` : '<div class="page-empty"><p>No skills yet.</p></div>'}`;
}

function draw(el: HTMLElement, view: string) {
  const searchHad = el.querySelector('[data-search]') === document.activeElement;
  el.innerHTML = head(view) + (view === 'chart' ? chartView() : view === 'skills' ? skillsView() : listView());
  if (searchHad) { const s = el.querySelector<HTMLInputElement>('[data-search]'); s?.focus(); s?.setSelectionRange(s.value.length, s.value.length); }
}

const viewOfPage = (el: HTMLElement) => el.dataset.page === 'team-chart' ? 'chart' : el.dataset.page === 'team-skills' ? 'skills' : 'list';

function onClick(e: MouseEvent, el: HTMLElement) {
  const t = e.target as HTMLElement;
  const v = t.closest<HTMLElement>('[data-view]')?.dataset.view;
  if (v) { if (v !== 'skills') saveView(v); return go(v === 'chart' ? '/team/chart' : v === 'skills' ? '/team/skills' : '/team'); }
  if (t.closest('[data-new-room]')) return roomModal(null, deptFilter || undefined);
  if (t.closest('[data-new-dept]')) return deptModal();
  const hire = t.closest<HTMLElement>('[data-hire]');
  if (hire) return agentModal(undefined, hire.dataset.hire || deptFilter || undefined);
  const ed = t.closest<HTMLElement>('[data-edit-dept]')?.dataset.editDept;
  if (ed) return deptModal(dept(ed));
  const d = t.closest<HTMLElement>('[data-dept]');
  if (d) { deptFilter = d.dataset.dept ?? ''; return draw(el, 'list'); }
  const a = t.closest<HTMLElement>('[data-agent]')?.dataset.agent;
  if (a) return go(`/team/${encodeURIComponent(a)}`);
  const sk = t.closest<HTMLElement>('[data-skill]')?.dataset.skill;
  if (sk) api(`/skills/${encodeURIComponent(sk)}`).then((r) => modal({ title: escape(skills?.find((s) => s.file === sk)?.name ?? sk), wide: true, body: `<article class="md">${md(r.texto ?? '')}</article>`, foot: '<button class="primary">Close</button>' })).catch((err) => toast(err.message, 'erro'));
}

let wired: HTMLElement | null = null;
function wire(el: HTMLElement) {
  if (wired === el) return;
  wired = el;
  const mine = () => ['team', 'team-chart', 'team-skills'].includes(el.dataset.page ?? '');
  el.addEventListener('click', (e) => { if (mine()) onClick(e, el); });
  el.addEventListener('input', (e) => { const s = (e.target as HTMLElement).closest<HTMLInputElement>('[data-search]'); if (s && mine()) { query = s.value; draw(el, 'list'); } });
  el.addEventListener('keydown', (e) => {
    const r = (e.target as HTMLElement).closest<HTMLElement>('.ktable-row[data-agent]');
    if (mine() && r && e.target === r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(`/team/${encodeURIComponent(r.dataset.agent!)}`); }
  });
}
for (const name of ['team', 'team-chart', 'team-skills']) {
  registerPage(name, {
    async render(el) {
      wire(el);
      draw(el, viewOfPage(el));
      if (name === 'team-skills' && !skills) {
        try { skills = await api('/skills'); } catch { skills = []; }
        if (el.dataset.page === name) draw(el, 'skills');
      }
    },
    refresh(el) { draw(el, viewOfPage(el)); },
  });
}
