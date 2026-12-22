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

/** Department capabilities, instructions and connectors (V2 / H7 and H9). */
function capabilitiesFields(d?) {
  const caps = new Set(d?.capabilities ?? []);
  const ticked = new Set(d?.connectors ?? []);
  const list = ctx.state.capabilityList ?? [];
  const conns = ctx.state.connectors ?? [];
  const viaCap = (c) => c.capability && caps.has(c.capability);
  return `
    <fieldset class="caps"><legend class="f">What this department can do</legend>
      ${list.map((c) => `<label class="cap"><input type="checkbox" name="capability" value="${escape(c.id)}" ${caps.has(c.id) ? 'checked' : ''}>
        <span><b>${escape(c.label)}</b><span class="sub">${escape(c.hint)}</span></span></label>`).join('')}
    </fieldset>
    <label class="f" for="dept-instructions">Department instructions</label>
    <textarea id="dept-instructions" name="instructions" rows="5" maxlength="4000" placeholder="How this department works: what to check, the format to deliver, what to avoid.">${escape(d?.instructions ?? '')}</textarea>
    <div class="sub">Every agent in the department follows these, on top of their own role.</div>
    <fieldset class="caps"><legend class="f">Connectors</legend>
      ${conns.length ? conns.map((c) => `<label class="cap"><input type="checkbox" name="connector" value="${escape(c.id)}" ${ticked.has(c.id) || viaCap(c) ? 'checked' : ''} ${viaCap(c) ? 'disabled' : ''}>
        <span><b>${escape(c.name)}</b><span class="sub">${viaCap(c) ? 'On through a capability above' : c.status === 'ok' ? `${c.tools?.length ?? 0} tools` : c.status === 'erro' ? 'Not connected' : 'Off'}</span></span></label>`).join('')
        : '<div class="sub">No connectors yet. Add them in Connectors (menu).</div>'}
    </fieldset>`;
}

export function deptModal(d?) {
  const color = d?.color ?? COLORS[ctx.state.departments.length % COLORS.length];
  modal({
    title: d ? `Department: ${escape(d.name)}` : 'New department',
    body: `
      <label class="f">Name</label><input name="name" value="${escape(d?.name)}" required maxlength="60" placeholder="E.g.: Personal finance">
      <label class="f">What does this department take care of?</label>
      <textarea name="description" placeholder="The agents use this to understand the department's mission">${escape(d?.description)}</textarea>
      <label class="f">Color</label>${colorPicker(color)}
      <label class="f">Building (group)</label><select name="grupo">${groupOptions(d)}</select>
      <div class="sub">Each building has up to 3 floors; if the group's building is full, a new one opens.</div>
      ${capabilitiesFields(d)}
      ${d ? `<label class="f">Rooms</label>
        ${ctx.state.rooms.filter((r) => r.departmentId === d.id).map((r) => `<div class="deptrow"><b>${escape(r.name)}</b>
          <span class="sub">${ctx.state.agents.filter((a) => a.roomId === r.id).map((a) => escape(a.name)).join(', ') || 'empty'}</span>
          <button type="button" data-room="${r.id}">Edit</button></div>`).join('') || '<div class="sub">No rooms yet.</div>'}
        <label class="f">Team</label><div class="sub">${ctx.state.agents.filter((a) => a.departmentId === d.id).map((a) => `${RANKS[a.rank]?.split(' ')[0] ?? ''} ${escape(a.name)}`).join(', ') || 'Nobody yet'}</div>` : ''}`,
    foot: `${d ? '<button type="submit" value="delete" class="danger" formnovalidate style="margin-right:auto">Delete</button><button type="submit" value="room" formnovalidate>＋ Room</button><button type="submit" value="hire">＋ Hire here</button>' : ''}<button class="primary" value="save">Save</button>`,
    onOpen: (form) => form.addEventListener('click', (e) => {
      const r = (e.target as any).closest('[data-room]')?.dataset.room;
      if (r) roomModal(room(r));
    }),
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        await confirmOrStop({ title: 'Delete this department?', text: `"${d.name}" and all its employees will be deleted. Their deliverables stay. This cannot be undone.`, confirm: 'Delete department', cancel: 'Keep department' });
        return api(`/departments/${d.id}`, { method: 'DELETE' });
      }
      if (action === 'room') return setTimeout(() => roomModal(null, d.id), 50);
      const body = {
        name: f.get('name'), description: f.get('description'), color: f.get('color') || color, grupo: f.get('grupo') || null,
        capabilities: f.getAll('capability'), instructions: f.get('instructions') ?? '', connectors: f.getAll('connector'),
      };
      const saved = d ? await api(`/departments/${d.id}`, { method: 'PATCH', body }) : await api('/departments', { method: 'POST', body });
      if (action === 'hire' || !d) setTimeout(() => agentModal(null, saved.id), 50);
    },
  });
}

export function roomModal(r, presetDept?) {
  const dep = r?.departmentId ?? presetDept ?? ctx.state.departments[0]?.id;
  modal({
    title: r ? `Room: ${escape(r.name)}` : `New room in ${escape(dept(dep)?.name)}`,
    body: `
      <label class="f">Name</label><input name="name" value="${escape(r?.name)}" required placeholder="E.g.: Calculus II, Project X">
      <label class="f">Room focus</label>
      <textarea name="description" placeholder="What does this room do? The agents use this to understand the work.">${escape(r?.description)}</textarea>
      ${r ? `<label class="f">Who works here</label><div class="sub">${ctx.state.agents.filter((a) => a.roomId === r.id).map((a) => escape(a.name)).join(', ') || 'Nobody yet'}</div>` : ''}`,
    foot: `${r ? '<button type="submit" value="delete" class="danger" formnovalidate style="margin-right:auto">Delete room</button>' : ''}<button type="submit" value="hire">＋ Hire for this room</button><button class="primary" value="save">Save</button>`,
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        await confirmOrStop({ title: 'Delete this room?', text: `Whoever works in "${r.name}" goes back to Management.`, confirm: 'Delete room', cancel: 'Keep room' });
        return api(`/rooms/${r.id}`, { method: 'DELETE' });
      }
      const body = { name: f.get('name'), description: f.get('description'), departmentId: dep };
      const saved = r ? await api(`/rooms/${r.id}`, { method: 'PATCH', body }) : await api('/rooms', { method: 'POST', body });
      if (action === 'hire') setTimeout(() => agentModal(null, dep, saved.id), 50);
    },
  });
}

export function roomOptions(depId, current) {
  return `<option value="">Management (no room)</option>` + ctx.state.rooms.filter((r) => r.departmentId === depId)
    .map((r) => `<option value="${r.id}" ${r.id === current ? 'selected' : ''}>${escape(r.name)}</option>`).join('');
}

export function agentModal(a?, presetDept?, presetRoom?) {
  if (!ctx.state.departments.length) return deptModal();
  const dep = a?.departmentId ?? presetDept ?? ctx.state.departments[0].id;
  modal({
    title: a ? `Edit ${escape(a.name)}` : 'Hire employee (AI agent)',
    body: `
      <label class="f">Name</label><input name="name" value="${escape(a?.name)}" required placeholder="E.g.: Nina">
      <label class="f">Role</label><input name="role" value="${escape(a?.role)}" required placeholder="E.g.: Financial planner">
      <label class="f">Department</label>
      <select name="departmentId">${ctx.state.departments.map((d) => `<option value="${d.id}" ${d.id === dep ? 'selected' : ''}>${escape(d.name)}</option>`).join('')}</select>
      <div class="two">
        <div><label class="f">Level</label>
          <select name="rank">${Object.entries(RANKS).map(([k, v]) => `<option value="${k}" ${k === (a?.rank ?? (presetRoom ? 'agente' : 'agente')) ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div><label class="f">Room</label><select name="roomId">${roomOptions(dep, a?.roomId ?? presetRoom)}</select></div>
      </div>
      <label class="f">Personality and way of working</label>
      <textarea name="personality" placeholder="E.g.: Calm, detail-oriented, always proposes 3 options and recommends one.">${escape(a?.personality)}</textarea>
      <label class="f">Brain (which AI this employee uses)</label>${modelSelect(a?.model ?? '')}
      <label class="f">Minimum time to think about tasks (seconds)</label>
      <input type="number" name="pensarMin" min="0" max="600" step="10" value="${Number(a?.pensarMin) || 0}">
      <div class="sub" style="margin-top:4px;font-size:12px">0 = answers as soon as it finishes. With time, the employee reviews its own draft (up to 2 times) and only delivers after the minimum. Uses more of its brain's quota.</div>
      <div class="sub" style="margin-top:4px;font-size:12px">Automatic: the Director and heads use Claude Pro, right hands use Gemini and agents use the local AI (with a plan B if one is down).</div>`,
    onOpen: (form) => form.departmentId.addEventListener('change', () => { form.roomId.innerHTML = roomOptions(form.departmentId.value, null); }),
    foot: `${a ? '<button type="submit" value="delete" class="danger" formnovalidate style="margin-right:auto">Fire</button>' : ''}<button class="primary" value="save">${a ? 'Save' : 'Hire'}</button>`,
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        await confirmOrStop({ title: `Remove ${a.name} from the team?`, text: 'Their tasks in progress stop, and the chat and memory are deleted. Deliverables stay. This cannot be undone.', confirm: 'Remove from team', cancel: `Keep ${a.name}` });
        await api(`/agents/${a.id}`, { method: 'DELETE' });
        return closeSidebar();
      }
      const body = Object.fromEntries(f);
      if (a) { await api(`/agents/${a.id}`, { method: 'PATCH', body }); await loadModels(); render(); }
      else {
        const newValue = await api('/agents', { method: 'POST', body });
        toast(`${newValue.name} was hired!`);
        setTimeout(() => openAgent(newValue.id), 600);
      }
    },
  });
}
