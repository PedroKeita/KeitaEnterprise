// Employee (Figma W17 profile, W17b memory, W17c tasks): a page with the card on the left and three tabs.
// Talk opens the conversation panel (W28); Give a task opens New task with the owner chosen.
import { api, toast, escape, RANKS } from '../ui/util.ts';
import { ctx, dept, agent } from '../app/ctx.ts';
import { registerPage } from '../app/pages.ts';
import { go } from '../app/router.ts';
import { confirmDialog } from '../ui/confirm.ts';
import { statePill, avatar, aiChip, when, shortDate, ic } from '../ui/kit.ts';
import { currentTask, whereIs } from './team.ts';
import { loadModels } from '../app/data.ts';
import { tasksFiltered } from './tasksPage.ts';
import { setNewTaskOwner } from './tasks.ts';

import { parseFacts, factsText, type Fact } from '../app/memoryFacts.ts';
const MAX_LINES = 200;
const today = () => new Date().toISOString().slice(0, 10);

let facts: Fact[] = [];
let factsFor = '';
let editing = -1;
let dirty = false;

const tasksOf = (id: string) => ctx.state.tasks.filter((t) => t.agentId === id).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

function card(a) {
  const t = currentTask(a);
  const done = ctx.state.tasks.filter((x) => x.agentId === a.id && x.status === 'concluida').length;
  return `<aside class="emp-card">
    ${avatar(a.name, 'xl')}
    <div><h1 tabindex="-1">${escape(a.name)}</h1><p class="sub">${escape(a.role)}</p></div>
    ${t ? statePill(t) : '<span class="state-pill st-concluida">Free</span>'}
    <dl>
      <div><dt>Department</dt><dd>${escape(dept(a.departmentId)?.name ?? '—')}</dd></div>
      <div><dt>Room</dt><dd>${escape(ctx.state.rooms?.find((r) => r.id === a.roomId)?.name ?? whereIs(a))}</dd></div>
      ${a.createdAt ? `<div><dt>Hired</dt><dd>${escape(new Date(a.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }))}</dd></div>` : ''}
      <div><dt>Tasks done</dt><dd>${done}</dd></div>
      <div><dt>AI</dt><dd>${aiChip(ctx.models?.brains?.[a.id] || a.model || 'Automatic')}</dd></div>
    </dl>
    <button type="button" class="btn primary" data-talk>Talk to ${escape(a.name)}</button>
    <button type="button" class="btn" data-give>Give a task</button>
  </aside>`;
}

function profile(a) {
  const opts = (ctx.models?.options ?? []).filter((o) => o.id).slice(0, 8);
  const rooms = ctx.state.rooms?.filter((r) => r.departmentId === a.departmentId) ?? [];
  return `<form class="emp-form" data-profile>
    <div class="two"><label>Name<input name="name" value="${escape(a.name)}" required></label><label>Role<input name="role" value="${escape(a.role)}" required></label></div>
    <fieldset><legend>Hierarchy</legend><div class="seg-tabs">${Object.entries(RANKS).filter(([k]) => k !== 'diretora' || a.rank === 'diretora').map(([k, l]) => `<label><input type="radio" name="rank" value="${k}" ${a.rank === k ? 'checked' : ''}><span>${escape(l)}</span></label>`).join('')}</div>
      <p class="sub">A right hand can split work and review other agents in the department.</p></fieldset>
    <fieldset><legend>AI</legend><div class="ai-pick">${[{ id: '', label: 'Automatic' }, ...opts].map((o) => `<label><input type="radio" name="model" value="${escape(o.id)}" ${(a.model ?? '') === o.id ? 'checked' : ''}>${aiChip(o.label, true)}</label>`).join('')}</div>
      <p class="sub">Changes apply from the next step.</p></fieldset>
    <label>Room<select name="roomId"><option value="">The department's room</option>${rooms.map((r) => `<option value="${escape(r.id)}" ${r.id === a.roomId ? 'selected' : ''}>${escape(r.name)}</option>`).join('')}</select></label>
    <label>Personality<textarea name="personality" rows="3">${escape(a.personality ?? '')}</textarea></label>
    <p class="sub">Shapes how ${escape(a.name)} writes and decides. Capabilities come from the department; the skills are shared by everyone (Team, Skills).</p>
    <div class="emp-foot">${a.rank === 'diretora' ? '<span></span>' : '<button type="button" class="link-btn" data-remove>Remove from team</button>'}<button type="submit" class="btn primary" data-save ${dirty ? '' : 'disabled'}>Save changes</button></div>
  </form>`;
}

function memory(a) {
  const shown = facts.slice(0, MAX_LINES);
  return `<div class="emp-memory">
    <div class="page-head"><div><h2>What ${escape(a.name)} remembers</h2><p class="sub">One fact per line. ${escape(a.name)} reads up to ${MAX_LINES} lines before each task.</p></div><span class="sub text-mono">${facts.length} of ${MAX_LINES}</span></div>
    <form class="emp-add" data-add-fact><label class="sr-only" for="new-fact">New fact</label><input id="new-fact" name="fact" placeholder='Add a fact, e.g. "Deploys only happen on Tuesdays"' maxlength="300"><button type="submit" class="btn">Add</button></form>
    ${shown.length ? `<div class="ktable" style="--cols: minmax(0,1fr) 72px">${shown.map((f, i) => `<div class="ktable-row" style="cursor:default">${editing === i
      ? `<form class="emp-add" data-edit-fact="${i}"><input name="fact" value="${escape(f.text)}" aria-label="Edit fact"><button type="submit" class="btn">Save</button></form>`
      : `<span class="cell-main"><b style="white-space:normal">${escape(f.text)}</b><span class="sub">${escape(f.date ? shortDate(new Date(Number(f.date.slice(0, 4)), Number(f.date.slice(5, 7)) - 1, Number(f.date.slice(8, 10))).getTime()) : '')}${f.from ? ` · From: ${escape(f.from)}` : ' · Added by you'}</span></span>`}
      <span class="row-actions">${editing === i ? '' : `<button type="button" class="icon-btn" data-edit="${i}" aria-label="Edit fact">${ic('pencil')}</button><button type="button" class="icon-btn" data-del="${i}" aria-label="Delete fact">${ic('trash')}</button>`}</span></div>`).join('')}</div>`
      : '<div class="page-empty"><p>Nothing saved yet.</p></div>'}
  </div>`;
}

function tasks(a) {
  const ts = tasksOf(a.id).slice(0, 30);
  return ts.length ? `<div class="ktable" style="--cols: 180px minmax(0,1fr) 100px 24px">${ts.map((t) => `<div class="ktable-row" role="button" tabindex="0" data-task="${escape(t.id)}">
      <span>${statePill(t)}</span><span class="cell-main"><b>${escape(t.title)}</b><span class="sub">${escape(t.status === 'erro' ? t.erroResumo ?? '' : t.parentId ? `Part of: ${ctx.state.tasks.find((x) => x.id === t.parentId)?.title ?? ''}` : t.files?.length ? 'Saved to deliverables' : '')}</span></span>
      <span class="sub">${escape(when(t.updatedAt))}</span><span>${ic('chevron')}</span></div>`).join('')}</div>
    <button type="button" class="link-btn" data-all-tasks>See all in Tasks</button>`
    : `<div class="page-empty"><p>No tasks yet.</p><button type="button" class="btn primary" data-give>Give a task</button></div>`;
}

async function loadFacts(id: string) {
  if (factsFor === id) return;
  try { const r = await api(`/agents/${id}/memoria`); facts = parseFacts(r.texto ?? r.text ?? ''); factsFor = id; } catch (err) { facts = []; toast(err.message, 'erro'); }
}
const saveFacts = (id: string) => api(`/agents/${id}/memoria`, { method: 'PUT', body: { text: factsText(facts) } });

function draw(el: HTMLElement, id: string, tab: string) {
  const a = agent(id);
  if (!a) { el.innerHTML = '<div class="page-empty"><p>This employee is no longer on the team.</p><button type="button" class="btn" data-back>Back to Team</button></div>'; return; }
  el.innerHTML = `<nav class="crumbs"><button type="button" class="link-btn" data-back>${ic('back')} Team</button><span class="sub">/ ${escape(dept(a.departmentId)?.name ?? '')}</span></nav>
    <div class="emp">${card(a)}<div class="emp-main">
      <div class="tabs" role="tablist">${[['profile', 'Profile'], ['memory', 'Memory'], ['tasks', 'Tasks']].map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`).join('')}</div>
      <div role="tabpanel">${tab === 'memory' ? memory(a) : tab === 'tasks' ? tasks(a) : profile(a)}</div></div></div>`;
}

const pathOf = (id: string, tab: string) => `/team/${encodeURIComponent(id)}${tab === 'profile' ? '' : `/${tab}`}`;

let wired: HTMLElement | null = null;
const here = (el: HTMLElement) => (el.dataset.page?.startsWith('employee') ? { id: el.dataset.agent!, tab: el.dataset.tab! } : null);

async function leaveProfile(): Promise<boolean> {
  if (!dirty) return true;
  const ok = await confirmDialog({ title: 'Discard your changes?', text: 'The changes to this profile are not saved yet.', confirm: 'Discard', cancel: 'Keep editing' });
  if (ok) dirty = false;
  return ok;
}

function wire(el: HTMLElement) {
  if (wired === el) return;
  wired = el;
  el.addEventListener('input', (e) => {
    const h = here(el);
    if (h?.tab === 'profile' && (e.target as HTMLElement).closest('[data-profile]')) { dirty = true; el.querySelector<HTMLButtonElement>('[data-save]')!.disabled = false; }
  });
  el.addEventListener('change', (e) => { const h = here(el); if (h?.tab === 'profile' && (e.target as HTMLElement).closest('[data-profile]')) { dirty = true; el.querySelector<HTMLButtonElement>('[data-save]')!.disabled = false; } });
  el.addEventListener('submit', async (e) => {
    const h = here(el);
    if (!h) return;
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    try {
      if (f.matches('[data-profile]')) {
        const d = new FormData(f);
        await api(`/agents/${h.id}`, { method: 'PATCH', body: { name: d.get('name'), role: d.get('role'), rank: d.get('rank') ?? undefined, model: d.get('model') ?? '', roomId: d.get('roomId') || null, personality: d.get('personality') } });
        dirty = false;
        await loadModels();
        toast('Changes saved', 'ok');
        draw(el, h.id, 'profile');
      }
      if (f.matches('[data-add-fact]')) {
        const text = String(new FormData(f).get('fact') ?? '').replace(/\s+/g, ' ').trim();
        if (!text) return;
        if (facts.length >= MAX_LINES) throw new Error(`Memory holds up to ${MAX_LINES} lines. Delete old ones first.`);
        facts = [{ date: today(), text, from: '' }, ...facts.filter((x) => x.text.toLowerCase() !== text.toLowerCase())];
        await saveFacts(h.id);
        draw(el, h.id, 'memory');
        el.querySelector<HTMLInputElement>('#new-fact')?.focus();
      }
      if (f.matches('[data-edit-fact]')) {
        const i = Number(f.dataset.editFact), text = String(new FormData(f).get('fact') ?? '').trim();
        if (text) facts[i] = { ...facts[i], text };
        editing = -1;
        await saveFacts(h.id);
        draw(el, h.id, 'memory');
      }
    } catch (err) { toast(err.message, 'erro'); }
  });
  el.addEventListener('click', async (e) => {
    const h = here(el);
    if (!h) return;
    const t = e.target as HTMLElement;
    if (t.closest('[data-back]')) { if (await leaveProfile()) go('/team'); return; }
    const tab = t.closest<HTMLElement>('[data-tab]')?.dataset.tab;
    if (tab) { if (tab !== h.tab && (h.tab !== 'profile' || await leaveProfile())) go(pathOf(h.id, tab)); return; }
    if (t.closest('[data-talk]')) return go(`/chat/${encodeURIComponent(h.id)}`);
    if (t.closest('[data-give]')) { setNewTaskOwner(h.id); return go('/tasks/new'); }
    if (t.closest('[data-all-tasks]')) return tasksFiltered('all', h.id);
    const task = t.closest<HTMLElement>('[data-task]')?.dataset.task;
    if (task) return go(`/tasks/${encodeURIComponent(task)}`);
    const ed = t.closest<HTMLElement>('[data-edit]')?.dataset.edit;
    if (ed !== undefined) { editing = Number(ed); draw(el, h.id, 'memory'); el.querySelector<HTMLInputElement>('[data-edit-fact] input')?.focus(); return; }
    const del = t.closest<HTMLElement>('[data-del]')?.dataset.del;
    if (del !== undefined) {
      const i = Number(del), removed = facts[i];
      facts = facts.filter((_, j) => j !== i);
      try { await saveFacts(h.id); } catch (err) { return toast(err.message, 'erro'); }
      draw(el, h.id, 'memory');
      toast('Fact deleted', '', { label: 'Undo', run: async () => { facts.splice(Math.min(i, facts.length), 0, removed); await saveFacts(h.id); if (here(el)?.tab === 'memory') draw(el, h.id, 'memory'); } });
      return;
    }
    if (t.closest('[data-remove]')) {
      const a = agent(h.id);
      if (!(await confirmDialog({ title: `Remove ${a.name} from the team?`, text: 'Their tasks in progress stop, and the chat and memory are deleted. Deliverables stay. This cannot be undone.', confirm: 'Remove from team', cancel: `Keep ${a.name}` }))) return;
      try { await api(`/agents/${h.id}`, { method: 'DELETE' }); dirty = false; toast(`${a.name} left the team`); go('/team'); } catch (err) { toast(err.message, 'erro'); }
    }
  });
}

for (const [name, tab] of [['employee', 'profile'], ['employee-memory', 'memory'], ['employee-tasks', 'tasks']] as const) {
  registerPage(name, {
    async render(el, params) {
      wire(el);
      if (el.dataset.agent !== params.id) { dirty = false; editing = -1; }
      el.dataset.agent = params.id;
      el.dataset.tab = tab;
      if (tab === 'memory') { if (factsFor !== params.id) facts = []; draw(el, params.id, tab); await loadFacts(params.id); }
      if (here(el)?.id === params.id) draw(el, params.id, tab);
    },
    // the profile form keeps what is typed; the other tabs follow the state
    refresh(el) {
      const h = here(el);
      const typing = el.contains(document.activeElement) && (document.activeElement as HTMLElement).matches('input, textarea, select');
      if (h && !(h.tab === 'profile' && dirty) && editing < 0 && !typing) draw(el, h.id, h.tab);
    },
  });
}
