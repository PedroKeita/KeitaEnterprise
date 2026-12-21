import { $, api, toast, escape, ago } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { quotasModal } from '../ui/quotas.ts';
import { connectionsModal } from '../ui/connections.ts';
import { ctx, dept, agent } from './ctx.ts';
import { teamModal, deptModal, agentModal } from '../screens/team.ts';
import { openMeeting } from '../screens/meeting.ts';
import { toggleBoard, newTaskModal, taskModal } from '../screens/tasks.ts';
import { deliverablesModal } from '../screens/deliverables.ts';
import { helpModal, settingsModal } from '../screens/settings.ts';
import { shortcutsModal } from './keys.ts';
import { decisionsModal } from '../screens/decisions.ts';

/** Medidor "IAs" no topo: uma barra curta por IA (a primeira janela de cada uma: Claude 5 h, Antigravity semana,
 * Copilot mês). Os números completos e o estado de cada cérebro ficam na dica do mouse; o clique abre a tela IAs. */
export async function updateMeters() {
  try {
    const { cotas: quotas } = await api('/cotas');
    const level = (p) => (p >= 90 ? 'high' : p >= 70 ? 'warn' : 'ok');
    const lines = [];
    const bars = quotas.filter((c) => c.instalado).map((c) => {
      const j = c.janelas[0] ?? {};
      const pct = c.estado === 'sem_cota' ? 100 : j.pct;
      const age = j.atualizado ? Math.round((Date.now() - j.atualizado) / 60000) : null;
      lines.push(`${c.nome}: ${c.janelas.map((x) => `${x.nome} ${x.pct ?? '—'}%`).join(' · ')}${age != null ? ` · atualizado há ${age} min` : ''}`);
      return `<span class="meter-bar ${level(pct ?? 0)}" aria-hidden="true"><span style="height:${Math.max(12, pct ?? 0)}%"></span></span>`;
    });
    const el = $('#meters');
    $('.meters-bars', el).innerHTML = bars.join('');
    const brains = $('#mode-badge')?.title ?? '';
    el.title = `${lines.join('\n')}${brains ? `\n\n${brains}` : ''}\n\nClique para ver as cotas e as conexões.`;
    el.setAttribute('aria-label', `IAs e cotas. ${lines.join('. ')}`);
  } catch { /* sem conexão: mantém o último */ }
}

/** Barra de baixo: tarefas rodando ou na fila agora (clique abre a tarefa). */
export function renderQueue() {
  const activeTasks = ctx.state.tasks.filter((t) => ['em_andamento', 'aguardando', 'pendente'].includes(t.status) && !t.parentId)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, 8);
  $('#queue').innerHTML = `<span class="queue-label">Rodando agora</span>${activeTasks.length
    ? activeTasks.map((t) => `<button type="button" class="queue-item st-${t.status}" data-abrir-tarefa="${escape(t.id)}"><span class="bolinha" aria-hidden="true"></span>${escape(t.title)} · ${escape(agent(t.agentId)?.name ?? '?')}</button>`).join('')
    : '<span class="sub">nenhuma tarefa rodando</span>'}`;
}
$('#queue').addEventListener('click', (e) => {
  const id = (e.target as any).closest('[data-abrir-tarefa]')?.dataset.abrirTarefa;
  if (id) taskModal(id);
});

/** Nome da empresa (escolhido no instalador ou nas configurações) no topo e no título da janela. */
export function applyCompanyName() {
  const name = ctx.state.settings?.companyName || 'Keita Enterprise';
  if ($('#brand-name').textContent !== name) $('#brand-name').textContent = name;
  if (document.title !== name) document.title = name;
  const owner = String(ctx.state.settings?.ownerName || '').trim();
  const initials = owner ? owner.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() : 'EU';
  if ($('#owner-initials').textContent !== initials) $('#owner-initials').textContent = initials;
  const color = ctx.state.settings?.companyColor;
  document.documentElement.style.setProperty('--accent', color || '');
  if (!color) document.documentElement.style.removeProperty('--accent');
}

// ---------- menu e telas ----------
/** Tela marcada no menu. As telas ainda abrem como janelas ou painéis; ao fechar, o menu volta para Escritório. */
export function setScreen(screen) {
  document.querySelectorAll<HTMLElement>('.rail [data-screen]').forEach((b) => {
    const on = b.dataset.screen === screen;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}
const SCREEN_OF = { decisions: 'decisions', office: 'office', tasks: 'tasks', deliverables: 'deliverables', team: 'team', routines: 'routines', quotas: 'ai', connections: 'ai', settings: 'settings', help: 'help', shortcuts: 'help' };
/** Tela de fundo quando nenhuma janela está aberta: Tarefas se o quadro estiver aberto, senão Escritório. */
export const baseScreen = () => ($('#board').classList.contains('hidden') ? 'office' : 'tasks');
new MutationObserver(() => { if (!$('#modal-root').children.length) setScreen(baseScreen()); }).observe($('#modal-root'), { childList: true });

/** Executa uma ação do menu, do topo, da busca ou de um atalho. */
export function runAction(a: string) {
  if (SCREEN_OF[a]) setScreen(SCREEN_OF[a]);
  if (a === 'office') { $('#board').classList.add('hidden'); setScreen('office'); }
  if (a === 'decisions') decisionsModal();
  if (a === 'new-task') newTaskModal();
  if (a === 'meeting') openMeeting();
  if (a === 'team') teamModal();
  if (a === 'quotas') quotasModal();
  if (a === 'routines') routinesModal();
  if (a === 'shortcuts') shortcutsModal();
  if (a === 'help') helpModal().catch((e) => toast(e.message, 'erro'));
  if (a === 'connections') connectionsModal().catch((e) => toast(e.message, 'erro'));
  if (a === 'radar') runRoutine('radar');
  if (a === 'new-dept') deptModal();
  if (a === 'new-agent') agentModal();
  if (a === 'tasks') { toggleBoard(); setScreen(baseScreen()); }
  if (a === 'deliverables') deliverablesModal();
  if (a === 'settings') settingsModal();
}
export function menuAction(e) {
  const a = (e.target as any).closest('[data-action]')?.dataset.action;
  if (a) runAction(a);
}
document.querySelectorAll('.topbar, .rail, .scene-tools').forEach((el) => el.addEventListener('click', menuAction));
setScreen('office');

/** Pede uma rotina ao chefe do departamento dela. */
export function runRoutine(key: string) {
  return api(`/rotinas/${key}`, { method: 'POST', body: {} })
    .then((r) => toast(r.ok ? 'Começou: acompanhe em Tarefas' : r.motivo, r.ok ? 'ok' : 'erro'))
    .catch((err) => toast(err.message, 'erro'));
}

/** Rotinas: o que roda sozinho de tempos em tempos, com a última vez e um botão para rodar agora.
 * As revisões de UX e QA do próprio Keita não aparecem aqui: servem só a quem desenvolve o app. */
export async function routinesModal() {
  let list;
  try { list = await api('/rotinas'); } catch (err) { return toast(`Não consegui listar as rotinas: ${err.message}`, 'erro'); }
  const visible = list.filter((r) => !['ux', 'qa', 'arquiteto'].includes(r.chave));
  const every = (h) => (!h ? 'só quando você pedir' : h % 24 === 0 ? (h === 24 ? 'todo dia' : `a cada ${h / 24} dias`) : `a cada ${h} h`);
  modal({
    title: 'Rotinas',
    body: `<p class="sub">Tarefas que a equipe faz sozinha de tempos em tempos. O resultado aparece em Entregas.</p>
      <div class="routines">${visible.map((r) => `<div class="routine">
        <div><b>${escape(r.titulo)}</b><div class="sub">${every(r.a_cada_horas)} · ${r.rodando ? 'rodando agora' : r.ultima ? `última vez: ${ago(r.ultima)}` : 'ainda não rodou'}</div></div>
        <button type="button" data-run="${escape(r.chave)}" ${r.rodando ? 'disabled' : ''}>Rodar agora</button>
      </div>`).join('') || '<p class="sub">Nenhuma rotina.</p>'}</div>`,
    foot: '<button class="primary">Fechar</button>',
    onOpen: (form, close) => form.addEventListener('click', (e) => {
      const k = (e.target as any).closest('[data-run]')?.dataset.run;
      if (k) { close(); runRoutine(k); }
    }),
  });
}

/** Aviso fixo quando o servidor some (ou não abriu). */
export function offline(on, msg = 'Sem conexão com o servidor, tentando reconectar…', withButton = false) {
  let el = $('#sem-conexao');
  if (!on) return el?.remove();
  if (!el) { el = document.createElement('div'); el.id = 'sem-conexao'; el.setAttribute('role', 'alert'); document.body.append(el); }
  el.innerHTML = `${escape(msg)}${withButton ? ' <button type="button" onclick="location.reload()">Tentar de novo</button>' : ''}`;
}
