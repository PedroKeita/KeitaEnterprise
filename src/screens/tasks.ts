import { $, STATUS, api, ago, toast, md, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { decisionsModal } from './decisions.ts';
import { timelineHtml } from '../ui/timeline.ts';
import { ctx, agent } from '../app/ctx.ts';
import { modelSelect, modeLabel } from '../app/data.ts';
import { closeSidebar } from './agent.ts';
import { deliverablesModal } from './deliverables.ts';

export function taskList(agentId) {
  const ts = ctx.state.tasks.filter((t) => !agentId || t.agentId === agentId).sort((x, y) => y.createdAt - x.createdAt);
  if (!ts.length) return '<div class="sub">Nenhuma tarefa ainda.</div>';
  return ts.map(taskCard).join('');
}
export function taskCard(t) {
  const a = agent(t.agentId);
  const by = t.createdBy === 'dono' ? '' : ` · pedido por ${escape(agent(t.createdBy)?.name ?? '?')}`;
  return `<div class="task" data-task="${t.id}" role="button" tabindex="0" aria-label="Abrir tarefa ${escape(t.title ?? "")}">
    <div class="t">${escape(t.title)}</div>
    <div class="m"><span class="chip st-${t.status}">${STATUS[t.status]}</span> ${escape(a?.name ?? '—')}${by} · ${ago(t.updatedAt)}${t.files?.length ? ' · arquivos' : ''}</div>
  </div>`;
}

// ---------- quadro de tarefas ----------
export function toggleBoard() {
  const b = $('#board');
  b.classList.toggle('hidden');
  if (!b.classList.contains('hidden')) { closeSidebar(); renderBoard(); }
}
export const MAX_CARDS_PER_COLUMN = 40;
export function renderBoard() {
  const cols = [
    ['Precisa de você', ['precisa_dono']],
    ['Pendentes', ['pendente']],
    ['Em andamento', ['em_andamento']],
    ['Aguardando colega', ['aguardando']],
    ['Concluídas / outras', ['concluida', 'erro', 'interrompida']],
  ];
  const sorted = [...ctx.state.tasks].sort((x, y) => y.updatedAt - x.updatedAt);
  $('#board').innerHTML = `
    <div class="panel-head"><div class="row">
      <h2>Quadro de tarefas</h2>
      <button data-act="new-task" class="primary">＋ Nova tarefa</button>
      <button data-act="clear-done">Limpar concluídas</button>
      <button class="ghost" data-act="close">✕</button>
    </div></div>
    <div class="columns">${cols.map(([name, sts]) => {
      const ts = sorted.filter((t) => sts.includes(t.status));
      // o histórico cresce sem fim: desenha só as mais recentes de cada coluna
      const views = ts.slice(0, MAX_CARDS_PER_COLUMN);
      const rest = ts.length - views.length;
      return `<div class="col"><h3>${name}<span class="sub">${ts.length}</span></h3>${views.map(taskCard).join('')}${rest > 0 ? `<div class="mais">+${rest} mais antigas (use "Limpar concluídas")</div>` : ''}</div>`;
    }).join('')}</div>`;
}
$('#board').addEventListener('click', async (e) => {
  const act = (e.target as any).closest('[data-act]')?.dataset.act;
  if (act === 'close') $('#board').classList.add('hidden');
  if (act === 'clear-done') {
    const n = ctx.state.tasks.filter((t) => t.status === 'concluida').length;
    if (!n) return toast('Não há tarefas concluídas para limpar');
    if (!confirm(`Apagar ${n} tarefa(s) concluída(s)? As entregas em arquivo continuam.`)) return;
    try { const r = await api('/tasks/clear-done', { method: 'POST' }); toast(`${r.removidas ?? n} tarefa(s) removida(s)`); } catch (err) { toast(err.message, 'erro'); }
  }
  if (act === 'new-task') newTaskModal();
  const task = (e.target as any).closest('[data-task]')?.dataset.task;
  if (task) taskModal(task);
});

export function newTaskModal() {
  modal({
    title: 'Nova tarefa',
    body: `
      <label class="f">Para quem?</label>
      <select name="agentId">${ctx.state.departments.map((d) => `<optgroup label="${escape(d.name)}">${ctx.state.agents.filter((a) => a.departmentId === d.id)
        .map((a) => `<option value="${a.id}">${escape(a.name)} — ${escape(a.role)}</option>`).join('')}</optgroup>`).join('')}</select>
      <label class="f">Título</label><input name="title" required>
      <label class="f">Detalhes</label><textarea name="description"></textarea>
      <label class="f">Urgência</label>
      <select name="modo"><option value="urgente">Urgente: Claude, rápido (gasta cota)</option><option value="normal" selected>Normal: cérebro do cargo</option><option value="prazo">Tem prazo: IA local, sem custo (uma por vez)</option></select>
      <label class="f">Prazo (opcional)</label><input type="date" name="prazo">
      <label class="f">Qual IA faz</label>${modelSelect('', 'model', 'Automática (pela urgência e pelo cargo)')}
      <div class="sub" style="margin-top:8px">Dica: tarefas amplas vão para a Isadora (Diretoria). Ela aciona os chefes, que passam para os braços direitos e para as salas.</div>`,
    foot: '<button class="primary">Atribuir</button>',
    onSubmit: async (f) => {
      const t = await api('/tasks', { method: 'POST', body: Object.fromEntries(f) });
      toast(`Tarefa enviada para ${agent(t.agentId)?.name ?? '?'}${modeLabel(t)}`);
    },
  });
}

export let openTask = null; // { id, updatedAt } do detalhe aberto
export function updateOpenTask() {
  if (!openTask || !document.querySelector('#modal-root .modal[data-tarefa]')) return (openTask = null);
  const t = ctx.state.tasks.find((x) => x.id === openTask.id);
  const busy = document.activeElement?.closest?.('#modal-root') && ['SELECT', 'INPUT', 'TEXTAREA'].includes((document.activeElement as HTMLElement).tagName);
  if (t && t.updatedAt !== openTask.updatedAt && !busy) taskModal(t.id, true);
}
export const statusText = (t) => ({
  pendente: 'Na fila, ainda não começou.',
  em_andamento: `Trabalhando nisso… (última ação ${ago(t.log.at(-1)?.at ?? t.updatedAt)})`,
  aguardando: 'Esperando um colega terminar a parte dele.',
  erro: 'Falhou: veja o motivo na linha do tempo e use "Tentar de novo".',
  interrompida: 'Interrompida (o app foi fechado no meio). Use "Tentar de novo".',
  precisa_dono: 'Parada esperando a sua decisão.',
}[t.status] ?? 'Sem resultado.');
export async function taskModal(id, updating = false) {
  let t;
  try { t = await api(`/tasks/${id}`); } catch (err) { if (!updating) toast(`Não consegui abrir a tarefa: ${err.message}`, 'erro'); return; }
  openTask = { id, updatedAt: t.updatedAt };
  const a = agent(t.agentId);
  modal({
    title: escape(t.title),
    wide: true,
    body: `
      <div class="sub" style="margin:8px 0"><span class="chip st-${t.status}">${STATUS[t.status]}</span> · ${escape(a?.name ?? '—')} (${escape(a?.role ?? '')}) · criada ${ago(t.createdAt)}</div>
      ${t.description ? `<p style="white-space:pre-wrap">${escape(t.description)}</p>` : ''}
      ${t.parentId ? `<p class="sub">Parte de outra tarefa. <a href="#" data-goto="${t.parentId}">Ver tarefa principal</a></p>` : ''}
      ${t.subtasks.length ? `<h3 style="font-size:14px">Colaborações</h3>${t.subtasks.map(taskCard).join('')}` : ''}
      ${t.files?.length ? `<h3 style="font-size:14px">Entregas</h3>${t.files.map((f) => `<button type="button" data-file="${escape(f)}">${escape(f)}</button> `).join('')}` : ''}
      ${t.status === 'precisa_dono' && t.decisao ? `<div class="decision-callout"><div class="text-label">Precisa de você</div>
        <p><b>${escape(t.decisao.pergunta)}</b></p><button type="button" class="decision-confirm" data-answer="${escape(t.id)}">Responder</button></div>` : ''}
      ${t.decisoes?.length ? `<h3 style="font-size:14px">Suas decisões</h3>${t.decisoes.map((d) => `<p class="sub"><b>${escape(d.pergunta)}</b><br>${escape(d.resposta)}</p>`).join('')}` : ''}
      <h3 style="font-size:14px">Resultado</h3>
      <div class="md">${t.result ? md(t.result) : `<span class="sub">${statusText(t)}</span>`}</div>
      ${['erro', 'interrompida'].includes(t.status) ? `<h3 style="font-size:14px">Tentar de novo com</h3>
        <div style="display:flex;gap:6px"><select name="agentId" style="flex:1">${ctx.state.agents.map((x) => `<option value="${x.id}" ${x.id === t.agentId ? 'selected' : ''}>${escape(x.name)} — ${escape(x.role)}</option>`).join('')}</select>
        <div style="flex:1">${modelSelect(t.model ?? '', 'model', 'IA: automática')}</div></div>` : ''}
      <div class="sub">${t.model ? `IA escolhida: ${escape(t.model)}` : 'IA automática'}${t.modo && t.modo !== 'normal' ? ` · ${t.modo === 'urgente' ? 'urgente' : 'com prazo'}` : ''}${t.prazo ? ` · prazo ${new Date(t.prazo).toLocaleDateString('pt-BR')}` : ''}</div>
      <h3 style="font-size:14px">Linha do tempo</h3>
      <div class="log">${timelineHtml(t.log)}</div>`,
    foot: `<button type="submit" value="delete" class="danger" style="margin-right:auto">Excluir</button>
      ${['erro', 'interrompida'].includes(t.status) ? '<button type="submit" value="retry">Tentar de novo</button>' : ''}
      <button type="submit" value="ok" class="primary">Fechar</button>`,
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        if (!confirm(`Excluir a tarefa "${t.title}"${t.subtasks.length ? ` e as ${t.subtasks.length} colaborações dela` : ''}?`)) throw new Error('Exclusão cancelada');
        await api(`/tasks/${id}`, { method: 'DELETE' });
        toast('Tarefa excluída');
      }
      if (action === 'retry') await api(`/tasks/${id}/retry`, { method: 'POST', body: { agentId: f.get('agentId') || undefined, model: f.get('model') ?? undefined } });
    },
    onOpen: (form) => (form.dataset.tarefa = id) && form.addEventListener('click', (e) => {
      const sub = (e.target as any).closest('[data-task]')?.dataset.task || (e.target as any).closest('[data-goto]')?.dataset.goto;
      if (sub) { e.preventDefault(); taskModal(sub); }
      const answer = (e.target as any).closest('[data-answer]')?.dataset.answer;
      if (answer) { e.preventDefault(); decisionsModal(answer); return; }
      const file = (e.target as any).closest('[data-file]')?.dataset.file;
      if (file) deliverablesModal(file);
    }),
  });
}

// prazo de 2 dias ou mais com urgência "Normal": avisa que vai para a IA local
document.addEventListener('input', (e) => {
  const f = (e.target as any).form;
  if (!f || !['prazo', 'modo'].includes((e.target as any).name) || !f.querySelector('[name=prazo]')) return;
  const deadline = f.querySelector('[name=prazo]').value, modeName = f.querySelector('[name=modo]')?.value;
  const days = deadline ? (Date.parse(`${deadline}T23:59`) - Date.now()) / 86400000 : 0;
  let hintText = f.querySelector('.dica-prazo');
  if (!hintText) { hintText = document.createElement('div'); hintText.className = 'sub dica-prazo'; f.querySelector('[name=prazo]').insertAdjacentElement('afterend', hintText); }
  hintText.textContent = modeName === 'normal' && days >= 2 ? 'Com esse prazo, a tarefa vai para a IA local (sem custo, mais lenta). Marque "Urgente" se precisar logo.' : '';
});

// Teclado: Enter/Espaço abre o cartão de tarefa focado
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target as HTMLElement;
  if (!el?.matches?.('.task[data-task]')) return;
  e.preventDefault();
  taskModal(el.dataset.task);
});
