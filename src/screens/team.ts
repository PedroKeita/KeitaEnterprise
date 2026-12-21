import { $, COLORS, RANKS, api, toast, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { ctx, dept, agent, room } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { loadModels, modelSelect } from '../app/data.ts';
import { render } from '../app/render.ts';
import { openAgent, closeSidebar } from './agent.ts';

// ---------- rastreabilidade: onde está cada funcionário ----------
export function whereIs(a) {
  const f = scene.floors?.find((x) => x.deptId === a.departmentId);
  if (!f) return dept(a.departmentId)?.name ?? '—';
  return `${f.bname} · ${f.level === 0 ? 'Térreo' : `${f.level}º andar`}`;
}
export function currentTask(a) {
  return ctx.state.tasks.filter((t) => t.agentId === a.id && ['em_andamento', 'aguardando', 'pendente'].includes(t.status)).sort((x, y) => y.updatedAt - x.updatedAt)[0];
}
export async function switchBrain(agentId, spec) {
  await api(`/agents/${agentId}`, { method: 'PATCH', body: { model: spec } });
  await loadModels();
  toast(`${agent(agentId)?.name}: agora com ${ctx.models.brains[agentId] ?? 'automático'}`);
}

/** Equipe (Ctrl+K): busca rápida por nome, cargo, departamento ou prédio; troca de IA na hora. */
export function teamModal() {
  const textLines = () => ctx.state.agents.map((a) => {
    const d = dept(a.departmentId), t = currentTask(a);
    const doneItems = ctx.state.tasks.filter((x) => x.agentId === a.id && x.status === 'concluida').length;
    const search = `${a.name} ${a.role} ${d?.name ?? ''} ${whereIs(a)} ${ctx.models.brains[a.id] ?? ''}`.toLowerCase();
    return `<tr data-search="${escape(search)}">
      <td><button type="button" class="link" data-abrir="${a.id}"><b>${escape(a.name)}</b></button><div class="sub">${RANKS[a.rank] ?? ''} · ${escape(a.role)}</div></td>
      <td><span class="sw" style="background:${d?.color}"></span> ${escape(d?.name ?? '—')}<div class="sub">${escape(whereIs(a))}</div></td>
      <td><span class="chip">${escape(a.status)}</span><div class="sub">${t ? `${escape(t.title)}` : `${doneItems} concluída(s)`}</div></td>
      <td>${modelSelect(a.model ?? '', `cerebro:${a.id}`)}<div class="sub">agora: ${escape(ctx.models.brains[a.id] ?? '…')}</div></td>
    </tr>`;
  }).join('');
  modal({
    title: 'Equipe',
    wide: true,
    body: `<input name="q" placeholder="Buscar por nome, cargo, departamento, prédio ou IA… (Ctrl+K abre esta tela)" autocomplete="off">
      <div class="equipe"><table><thead><tr><th>Funcionário</th><th>Onde</th><th>Agora</th><th>IA</th></tr></thead><tbody>${textLines()}</tbody></table></div>`,
    foot: '<button type="button" data-new="department">Novo departamento</button><button type="button" data-new="agent" class="primary">Contratar funcionário</button>',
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
        try { await switchBrain(n.slice(8), (e.target as any).value); (e.target as any).closest('td').querySelector('.sub').textContent = `agora: ${ctx.models.brains[n.slice(8)] ?? '…'}`; } catch (err) { toast(err.message, 'erro'); }
      });
    },
  });
}
addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); teamModal(); }
});

export const colorPicker = (current) => `<div class="colors">${COLORS.map((c) =>
  `<label><input type="radio" name="color" value="${c}" aria-label="Cor ${c}" ${c === current ? 'checked' : ''}><span style="background:${c}"></span></label>`).join('')}</div>`;

// Grupo = edifício do campus. O Central tem andares fixos: só a Diretoria fica nele.
export function groupOptions(d) {
  const currentOne = d?.grupo ?? '';
  const groupList = (ctx.state.grupos ?? []).filter((g) => g.id !== 'central' || d?.id === 'dep_diretoria');
  return `<option value="">Sem grupo (edifício de expansão)</option>` + groupList
    .map((g) => `<option value="${escape(g.id)}" ${g.id === currentOne ? 'selected' : ''}>${escape(g.nome)}</option>`).join('');
}

export function deptModal(d?) {
  const color = d?.color ?? COLORS[ctx.state.departments.length % COLORS.length];
  modal({
    title: d ? `Departamento: ${escape(d.name)}` : 'Novo departamento',
    body: `
      <label class="f">Nome</label><input name="name" value="${escape(d?.name)}" required maxlength="60" placeholder="Ex.: Finanças pessoais">
      <label class="f">Do que esse departamento cuida?</label>
      <textarea name="description" placeholder="Os agentes usam isso para entender a missão do departamento">${escape(d?.description)}</textarea>
      <label class="f">Cor</label>${colorPicker(color)}
      <label class="f">Edifício (grupo)</label><select name="grupo">${groupOptions(d)}</select>
      <div class="sub">Cada edifício tem até 3 andares; se o do grupo estiver cheio, abre um edifício novo.</div>
      ${d ? `<label class="f">Salas</label>
        ${ctx.state.rooms.filter((r) => r.departmentId === d.id).map((r) => `<div class="deptrow"><b>${escape(r.name)}</b>
          <span class="sub">${ctx.state.agents.filter((a) => a.roomId === r.id).map((a) => escape(a.name)).join(', ') || 'vazia'}</span>
          <button type="button" data-room="${r.id}">Editar</button></div>`).join('') || '<div class="sub">Nenhuma sala ainda.</div>'}
        <label class="f">Equipe</label><div class="sub">${ctx.state.agents.filter((a) => a.departmentId === d.id).map((a) => `${RANKS[a.rank]?.split(' ')[0] ?? ''} ${escape(a.name)}`).join(', ') || 'Ninguém ainda'}</div>` : ''}`,
    foot: `${d ? '<button type="submit" value="delete" class="danger" formnovalidate style="margin-right:auto">Excluir</button><button type="submit" value="room" formnovalidate>＋ Sala</button><button type="submit" value="hire">＋ Contratar aqui</button>' : ''}<button class="primary" value="save">Salvar</button>`,
    onOpen: (form) => form.addEventListener('click', (e) => {
      const r = (e.target as any).closest('[data-room]')?.dataset.room;
      if (r) roomModal(room(r));
    }),
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        if (!confirm(`Excluir "${d.name}" e todos os funcionários dele?`)) throw new Error('Cancelado');
        return api(`/departments/${d.id}`, { method: 'DELETE' });
      }
      if (action === 'room') return setTimeout(() => roomModal(null, d.id), 50);
      const body = { name: f.get('name'), description: f.get('description'), color: f.get('color') || color, grupo: f.get('grupo') || null };
      const saved = d ? await api(`/departments/${d.id}`, { method: 'PATCH', body }) : await api('/departments', { method: 'POST', body });
      if (action === 'hire' || !d) setTimeout(() => agentModal(null, saved.id), 50);
    },
  });
}

export function roomModal(r, presetDept?) {
  const dep = r?.departmentId ?? presetDept ?? ctx.state.departments[0]?.id;
  modal({
    title: r ? `Sala: ${escape(r.name)}` : `Nova sala em ${escape(dept(dep)?.name)}`,
    body: `
      <label class="f">Nome</label><input name="name" value="${escape(r?.name)}" required placeholder="Ex.: Cálculo II, Projeto X">
      <label class="f">Foco da sala</label>
      <textarea name="description" placeholder="O que essa sala faz? Os agentes usam isso para entender o trabalho.">${escape(r?.description)}</textarea>
      ${r ? `<label class="f">Quem trabalha aqui</label><div class="sub">${ctx.state.agents.filter((a) => a.roomId === r.id).map((a) => escape(a.name)).join(', ') || 'Ninguém ainda'}</div>` : ''}`,
    foot: `${r ? '<button type="submit" value="delete" class="danger" formnovalidate style="margin-right:auto">Excluir sala</button>' : ''}<button type="submit" value="hire">＋ Contratar para a sala</button><button class="primary" value="save">Salvar</button>`,
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        if (!confirm(`Excluir a sala "${r.name}"? Quem trabalha nela volta para a Chefia.`)) throw new Error('Cancelado');
        return api(`/rooms/${r.id}`, { method: 'DELETE' });
      }
      const body = { name: f.get('name'), description: f.get('description'), departmentId: dep };
      const saved = r ? await api(`/rooms/${r.id}`, { method: 'PATCH', body }) : await api('/rooms', { method: 'POST', body });
      if (action === 'hire') setTimeout(() => agentModal(null, dep, saved.id), 50);
    },
  });
}

export function roomOptions(depId, current) {
  return `<option value="">Chefia (sem sala)</option>` + ctx.state.rooms.filter((r) => r.departmentId === depId)
    .map((r) => `<option value="${r.id}" ${r.id === current ? 'selected' : ''}>${escape(r.name)}</option>`).join('');
}

export function agentModal(a?, presetDept?, presetRoom?) {
  if (!ctx.state.departments.length) return deptModal();
  const dep = a?.departmentId ?? presetDept ?? ctx.state.departments[0].id;
  modal({
    title: a ? `Editar ${escape(a.name)}` : 'Contratar funcionário (agente de IA)',
    body: `
      <label class="f">Nome</label><input name="name" value="${escape(a?.name)}" required placeholder="Ex.: Nina">
      <label class="f">Cargo</label><input name="role" value="${escape(a?.role)}" required placeholder="Ex.: Planejadora financeira">
      <label class="f">Departamento</label>
      <select name="departmentId">${ctx.state.departments.map((d) => `<option value="${d.id}" ${d.id === dep ? 'selected' : ''}>${escape(d.name)}</option>`).join('')}</select>
      <div class="two">
        <div><label class="f">Nível</label>
          <select name="rank">${Object.entries(RANKS).map(([k, v]) => `<option value="${k}" ${k === (a?.rank ?? (presetRoom ? 'agente' : 'agente')) ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div><label class="f">Sala</label><select name="roomId">${roomOptions(dep, a?.roomId ?? presetRoom)}</select></div>
      </div>
      <label class="f">Personalidade e jeito de trabalhar</label>
      <textarea name="personality" placeholder="Ex.: Calma, detalhista, sempre propõe 3 opções e recomenda uma.">${escape(a?.personality)}</textarea>
      <label class="f">Cérebro (qual IA esse funcionário usa)</label>${modelSelect(a?.model ?? '')}
      <label class="f">Tempo mínimo para pensar nas tarefas (segundos)</label>
      <input type="number" name="pensarMin" min="0" max="600" step="10" value="${Number(a?.pensarMin) || 0}">
      <div class="sub" style="margin-top:4px;font-size:12px">0 = responde assim que terminar. Com tempo, o funcionário revisa o próprio rascunho (até 2 vezes) e só entrega depois do mínimo. Gasta mais da cota do cérebro dele.</div>
      <div class="sub" style="margin-top:4px;font-size:12px">Automático: Diretora e chefes usam o Claude Pro, braços direitos usam o Gemini e agentes usam a IA local (com plano B se algum estiver fora).</div>`,
    onOpen: (form) => form.departmentId.addEventListener('change', () => { form.roomId.innerHTML = roomOptions(form.departmentId.value, null); }),
    foot: `${a ? '<button type="submit" value="delete" class="danger" formnovalidate style="margin-right:auto">Demitir</button>' : ''}<button class="primary" value="save">${a ? 'Salvar' : 'Contratar'}</button>`,
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        if (!confirm(`Demitir ${a.name}?`)) throw new Error('Cancelado');
        await api(`/agents/${a.id}`, { method: 'DELETE' });
        return closeSidebar();
      }
      const body = Object.fromEntries(f);
      if (a) { await api(`/agents/${a.id}`, { method: 'PATCH', body }); await loadModels(); render(); }
      else {
        const newValue = await api('/agents', { method: 'POST', body });
        toast(`${newValue.name} foi contratado(a)!`);
        setTimeout(() => openAgent(newValue.id), 600);
      }
    },
  });
}
