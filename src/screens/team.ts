import { $, COLORS, RANKS, api, toast, escape } from '../ui/util.ts';
import { confirmOrStop } from '../ui/confirm.ts';
import { modal } from '../ui/modal.ts';
import { ctx, dept, agent, room } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { loadModels, modelSelect } from '../app/data.ts';
import { render } from '../app/render.ts';
import { openAgent, closeSidebar } from './agent.ts';

// ---------- traceability: where each employee is ----------
export function whereIs(a) {
  const f = scene.floors?.find((x) => x.deptId === a.departmentId);
  if (!f) return dept(a.departmentId)?.name ?? '—';
  return `${f.bname} · ${f.level === 0 ? 'Ground floor' : `Floor ${f.level}`}`;
}
export function currentTask(a) {
  return ctx.state.tasks.filter((t) => t.agentId === a.id && ['em_andamento', 'aguardando', 'pendente'].includes(t.status)).sort((x, y) => y.updatedAt - x.updatedAt)[0];
}
export async function switchBrain(agentId, spec) {
  await api(`/agents/${agentId}`, { method: 'PATCH', body: { model: spec } });
  await loadModels();
  toast(`${agent(agentId)?.name}: now using ${ctx.models.brains[agentId] ?? 'automatic'}`);
}

/** Team (Ctrl+K): quick search by name, role, department or building; switch AI on the spot. */
export function teamModal() {
  const textLines = () => ctx.state.agents.map((a) => {
    const d = dept(a.departmentId), t = currentTask(a);
    const doneItems = ctx.state.tasks.filter((x) => x.agentId === a.id && x.status === 'concluida').length;
    const search = `${a.name} ${a.role} ${d?.name ?? ''} ${whereIs(a)} ${ctx.models.brains[a.id] ?? ''}`.toLowerCase();
    return `<tr data-search="${escape(search)}">
      <td><button type="button" class="link" data-abrir="${a.id}"><b>${escape(a.name)}</b></button><div class="sub">${RANKS[a.rank] ?? ''} · ${escape(a.role)}</div></td>
      <td><span class="sw" style="background:${d?.color}"></span> ${escape(d?.name ?? '—')}<div class="sub">${escape(whereIs(a))}</div></td>
      <td><span class="chip">${escape(a.status)}</span><div class="sub">${t ? `${escape(t.title)}` : `${doneItems} done`}</div></td>
      <td>${modelSelect(a.model ?? '', `cerebro:${a.id}`)}<div class="sub">now: ${escape(ctx.models.brains[a.id] ?? '…')}</div></td>
    </tr>`;
  }).join('');
  modal({
    title: 'Team',
    wide: true,
    body: `<input name="q" placeholder="Search by name, role, department, building or AI…" autocomplete="off">
      <div class="equipe"><table><thead><tr><th>Employee</th><th>Where</th><th>Now</th><th>AI</th></tr></thead><tbody>${textLines()}</tbody></table></div>`,
    foot: '<button type="button" data-new="department">New department</button><button type="button" data-new="agent" class="primary">Hire employee</button>',
    onOpen: (form, close) => {
      form.querySelectorAll<HTMLElement>('[data-new]').forEach((b) => b.addEventListener('click', () => { close(); if (b.dataset.new === 'department') deptModal(); else agentModal(); }));
      const q = $('input[name=q]', form);
      q.addEventListener('input', () => {
        const v = q.value.toLowerCase().trim();
        form.querySelectorAll<HTMLElement>('tbody tr').forEach((tr) => (tr.style.display = !v || tr.dataset.search.includes(v) ? '' : 'none'));
      });
      q.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const firstItem = [...form.querySelectorAll<HTMLElement>('tbody tr')].find((tr) => tr.style.display !== 'none');
        firstItem?.querySelector<HTMLElement>('[data-abrir]')?.click();
      });
      form.addEventListener('click', (e) => {
        const id = (e.target as any).closest('[data-abrir]')?.dataset.abrir;
        if (id) { close(); openAgent(id); }
      });
      form.addEventListener('change', async (e) => {
        const n = (e.target as any).name ?? '';
        if (!n.startsWith('cerebro:')) return;
        try { await switchBrain(n.slice(8), (e.target as any).value); (e.target as any).closest('td').querySelector('.sub').textContent = `now: ${ctx.models.brains[n.slice(8)] ?? '…'}`; } catch (err) { toast(err.message, 'erro'); }
      });
    },
  });
}

export const colorPicker = (current) => `<div class="colors">${COLORS.map((c) =>
  `<label><input type="radio" name="color" value="${c}" aria-label="Color ${c}" ${c === current ? 'checked' : ''}><span style="background:${c}"></span></label>`).join('')}</div>`;

// Group = campus building. The Central one has fixed floors: only the Board is in it.
export function groupOptions(d) {
  const currentOne = d?.grupo ?? '';
  const groupList = (ctx.state.grupos ?? []).filter((g) => g.id !== 'central' || d?.id === 'dep_diretoria');
  return `<option value="">No group (expansion building)</option>` + groupList
    .map((g) => `<option value="${escape(g.id)}" ${g.id === currentOne ? 'selected' : ''}>${escape(g.nome)}</option>`).join('');
}

/** Edit department (W18) and New department (W18b): the same form, empty for a new one. Connectors show only the
 *  connected ones; Delete is off while the department has people, and says why. */
export function deptModal(d?) {
  const color = d?.color ?? COLORS[ctx.state.departments.length % COLORS.length];
  const caps = new Set(d?.capabilities ?? []);
  const ticked = new Set(d?.connectors ?? []);
  const conns = (ctx.state.connectors ?? []).filter((c) => c.status === 'ok' || ticked.has(c.id));
  const viaCap = (c) => c.capability && caps.has(c.capability);
  const people = d ? ctx.state.agents.filter((a) => a.departmentId === d.id).length : 0;
  modal({
    title: d ? 'Edit department' : 'New department',
    wide: true,
    body: `<div class="form-cols"><div>
        <label class="f">Name</label><input name="name" value="${escape(d?.name)}" required maxlength="60" placeholder="E.g.: Engineering">
        <label class="f">Description</label><textarea name="description" rows="2" placeholder="What this department takes care of">${escape(d?.description)}</textarea>
        <label class="f">Color</label>${colorPicker(color)}
        <label class="f">Campus building</label><select name="grupo">${groupOptions(d).replace('No group (expansion building)', 'New building')}</select>
        <label class="f" for="dept-instructions">Department instructions</label>
        <textarea id="dept-instructions" name="instructions" rows="5" maxlength="4000" placeholder="How this department works: what to check, the format to deliver, what to avoid.">${escape(d?.instructions ?? '')}</textarea>
        <div class="sub">Every agent in the department reads this before each task.</div>
      </div><div>
        <span class="f">Capabilities</span>
        ${(ctx.state.capabilityList ?? []).map((c) => `<label class="check"><input type="checkbox" name="capability" value="${escape(c.id)}" ${caps.has(c.id) ? 'checked' : ''}> ${escape(c.label)} <span class="sub">${escape(c.hint ?? '')}</span></label>`).join('')}
        <span class="f">Connectors</span>
        ${conns.length ? `<div class="settings-card">${conns.map((c) => `<label class="toggle-row setting"><span><b>${escape(c.name)}</b> <span class="sub">${viaCap(c) ? 'on through a capability' : `${c.tools?.length ?? 0} tools`}</span></span><span class="switch"><input type="checkbox" name="connector" value="${escape(c.id)}" ${ticked.has(c.id) || viaCap(c) ? 'checked' : ''} ${viaCap(c) ? 'disabled' : ''}><span></span></span></label>`).join('')}</div>
          <div class="sub">Turn on only what this department needs.</div>` : '<div class="sub">No connector is connected yet. Connect them in Connectors.</div>'}
      </div></div>`,
    foot: `${d ? `<button type="submit" value="delete" class="link-btn" formnovalidate style="margin-right:auto" ${people ? `disabled title="Move or remove its ${people} employee${people === 1 ? '' : 's'} first"` : ''}>Delete department</button>` : ''}<button type="submit" value="cancel" formnovalidate>Cancel</button><button class="primary" value="save">${d ? 'Save changes' : 'Create department'}</button>`,
    onSubmit: async (f, action) => {
      if (action === 'cancel') return;
      if (action === 'delete') {
        await confirmOrStop({ title: 'Delete this department?', text: `"${d.name}" and its rooms will be deleted. This cannot be undone.`, confirm: 'Delete department', cancel: 'Keep department' });
        return api(`/departments/${d.id}`, { method: 'DELETE' });
      }
      const body = {
        name: f.get('name'), description: f.get('description'), color: f.get('color') || color, grupo: f.get('grupo') || null,
        capabilities: f.getAll('capability'), instructions: f.get('instructions') ?? '', connectors: f.getAll('connector'),
      };
      const saved = d ? await api(`/departments/${d.id}`, { method: 'PATCH', body }) : await api('/departments', { method: 'POST', body });
      if (!d) toast(`${saved.name} created`, 'ok', { label: 'Hire', run: () => agentModal(null, saved.id) });
      else toast('Changes saved', 'ok');
    },
  });
}

/** New room and Edit room (W19). */
export function roomModal(r, presetDept?) {
  const dep = r?.departmentId ?? presetDept ?? ctx.state.departments[0]?.id;
  modal({
    title: r ? 'Edit room' : 'New room',
    body: `
      <label class="f">Name</label><input name="name" value="${escape(r?.name)}" required placeholder="E.g.: Mobile squad">
      <label class="f">Department</label><select name="departmentId">${ctx.state.departments.map((d) => `<option value="${escape(d.id)}" ${d.id === dep ? 'selected' : ''}>${escape(d.name)}</option>`).join('')}</select>
      <label class="f">Room focus</label>
      <textarea name="description" rows="2" placeholder="What this room does. The agents use it to understand the work.">${escape(r?.description)}</textarea>
      <p class="sub">The room goes on the department's floor; a full building opens a new one.</p>
      ${r ? `<label class="f">Who works here</label><div class="sub">${ctx.state.agents.filter((a) => a.roomId === r.id).map((a) => escape(a.name)).join(', ') || 'No one here yet'}</div>` : ''}`,
    foot: `${r ? '<button type="submit" value="delete" class="link-btn" formnovalidate style="margin-right:auto">Delete room</button>' : ''}<button type="submit" value="cancel" formnovalidate>Cancel</button><button class="primary" value="save">${r ? 'Save changes' : 'Create room'}</button>`,
    onSubmit: async (f, action) => {
      if (action === 'cancel') return;
      if (action === 'delete') {
        await confirmOrStop({ title: 'Delete this room?', text: `Whoever works in "${r.name}" goes back to the department's room.`, confirm: 'Delete room', cancel: 'Keep room' });
        return api(`/rooms/${r.id}`, { method: 'DELETE' });
      }
      const body = { name: f.get('name'), description: f.get('description'), departmentId: f.get('departmentId') || dep };
      const saved = r ? await api(`/rooms/${r.id}`, { method: 'PATCH', body }) : await api('/rooms', { method: 'POST', body });
      toast(r ? 'Room saved' : `${saved.name} created`, 'ok', r ? undefined : { label: 'Hire', run: () => agentModal(null, saved.departmentId ?? dep, saved.id) });
    },
  });
}

export function roomOptions(depId, current) {
  return `<option value="">Management (no room)</option>` + ctx.state.rooms.filter((r) => r.departmentId === depId)
    .map((r) => `<option value="${r.id}" ${r.id === current ? 'selected' : ''}>${escape(r.name)}</option>`).join('');
}

/** Hire (W14): role (with suggestions), name, AI and what the person does. Name, role and department are required;
 *  Hire stays off until they are filled. Hired (W15): a toast with Undo for 10 s, and the new profile opens. */
export function agentModal(a?, presetDept?, presetRoom?) {
  if (a) return void import('../app/router.ts').then((m) => m.go(`/team/${encodeURIComponent(a.id)}`));
  if (!ctx.state.departments.length) return deptModal();
  const d = presetDept ? dept(presetDept) : null;
  const roles = [...new Set(ctx.state.agents.filter((x) => !d || x.departmentId === d.id).map((x) => x.role))].slice(0, 3);
  modal({
    title: d ? `Hire for ${escape(d.name)}` : 'Hire',
    body: `<p class="sub">Set the role, the AI and how this person works.</p>
      <label class="f" for="hire-role">Role</label><input id="hire-role" name="role" required placeholder="E.g.: Interface designer">
      ${roles.length ? `<div class="sub suggestions">Suggestions ${roles.map((r) => `<button type="button" class="link-btn" data-role="${escape(r)}">${escape(r)}</button>`).join('')}</div>` : ''}
      <div class="two"><div><label class="f">Name</label><input name="name" required placeholder="E.g.: Eva"></div>
        <div><label class="f">AI</label>${modelSelect('', 'model', 'Automatic (best AI available)')}</div></div>
      ${d ? `<input type="hidden" name="departmentId" value="${escape(d.id)}">` : `<label class="f">Department</label><select name="departmentId" required><option value="">Choose a department</option>${ctx.state.departments.map((x) => `<option value="${escape(x.id)}">${escape(x.name)}</option>`).join('')}</select>`}
      ${presetRoom ? `<input type="hidden" name="roomId" value="${escape(presetRoom)}">` : ''}
      <label class="f">What does this person do?</label>
      <textarea name="personality" rows="3" placeholder="E.g.: Designs screens following the design system and explains the decisions."></textarea>`,
    foot: '<button type="submit" value="cancel" formnovalidate>Cancel</button><button class="primary" value="save" data-hire disabled>Hire</button>',
    onOpen: (form) => {
      const field = (n: string) => form.querySelector<HTMLInputElement>(`[name=${n}]`)!;
      const check = () => { (form.querySelector('[data-hire]') as HTMLButtonElement).disabled = !(field('role').value.trim() && field('name').value.trim() && field('departmentId').value); };
      form.addEventListener('input', check);
      form.addEventListener('change', check);
      form.addEventListener('click', (e) => { const r = (e.target as HTMLElement).closest<HTMLElement>('[data-role]')?.dataset.role; if (r) { field('role').value = r; check(); } });
    },
    onSubmit: async (f, action) => {
      if (action === 'cancel') return;
      const body = { ...Object.fromEntries(f), rank: 'agente' };
      const hired = await api('/agents', { method: 'POST', body });
      const { go } = await import('../app/router.ts');
      go(`/team/${encodeURIComponent(hired.id)}`);
      toast(`${hired.name} joined ${dept(hired.departmentId)?.name ?? 'the team'}`, 'ok', {
        label: 'Undo',
        run: async () => { await api(`/agents/${hired.id}`, { method: 'DELETE' }); go('/team'); toast(`${hired.name} was not hired`); },
      });
    },
  });
}
