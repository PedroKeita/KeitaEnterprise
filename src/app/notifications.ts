// Notificações: o sino do topo lista o que pede a sua atenção (decisões, tarefas concluídas e com erro)
// e o Windows avisa quando um agente para esperando uma decisão sua, mesmo com o app minimizado.
import { $, ago, escape, STATUS } from '../ui/util.ts';
import { ctx, agent } from './ctx.ts';
import { pendingDecisions, decisionsModal } from '../screens/decisions.ts';
import { taskModal } from '../screens/tasks.ts';

const SEEN_KEY = 'keita.notifications.seenAt';
const seenAt = () => { try { return Number(localStorage.getItem(SEEN_KEY)) || 0; } catch { return 0; } };
const markSeen = () => { try { localStorage.setItem(SEEN_KEY, String(Date.now())); } catch { /* sem armazenamento */ } };

/** O que aparece no sino: decisões pendentes primeiro, depois as últimas tarefas principais que terminaram. */
export function notificationItems() {
  const decisions = pendingDecisions().map((t) => ({ kind: 'decision', task: t, at: t.decisao.pedidaEm ?? t.updatedAt }));
  const finished = ctx.state.tasks
    .filter((t) => !t.parentId && ['concluida', 'erro'].includes(t.status))
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6)
    .map((t) => ({ kind: t.status, task: t, at: t.updatedAt }));
  return [...decisions, ...finished];
}

export function renderBell() {
  const items = notificationItems();
  const unread = items.some((i) => i.kind === 'decision' || i.at > seenAt());
  const bell = $('#bell');
  bell.classList.toggle('unread', unread);
  bell.setAttribute('aria-label', unread ? 'Notificações (há novidades)' : 'Notificações');
  if (!$('#bell-list').hidden) fillList();
}

function fillList() {
  const items = notificationItems();
  $('#bell-list').innerHTML = items.length ? items.map(({ kind, task, at }) => {
    const name = escape(agent(task.agentId)?.name ?? 'Alguém');
    const text = kind === 'decision' ? `${name} precisa de você: ${escape(task.decisao.pergunta)}` : `${name}: ${escape(task.title)}`;
    return `<button type="button" class="bell-item ${kind}" data-kind="${kind}" data-task="${escape(task.id)}">
      <span class="bell-state">${kind === 'decision' ? 'Decidir' : escape(STATUS[kind] ?? kind)}</span>
      <span class="bell-text">${text}</span><span class="sub">${escape(ago(at))}</span></button>`;
  }).join('') : '<p class="sub bell-empty">Nada novo por aqui.</p>';
}

function toggleList(open = $('#bell-list').hidden) {
  const list = $('#bell-list');
  list.hidden = !open;
  $('#bell').setAttribute('aria-expanded', String(open));
  if (open) { fillList(); markSeen(); renderBell(); }
}

$('#bell').addEventListener('click', (e) => { e.stopPropagation(); toggleList(); });
$('#bell-list').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-task]');
  if (!b) return;
  toggleList(false);
  if (b.dataset.kind === 'decision') decisionsModal(b.dataset.task); else taskModal(b.dataset.task);
});
document.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('#bell-list')) toggleList(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#bell-list').hidden) toggleList(false); });

/** Aviso do sistema (bandeja do Windows) quando chega uma decisão. O clique traz o app e abre a pergunta. */
export function notifyDecision(ev: { taskId: string; agentId: string; pergunta: string }) {
  renderBell();
  if (typeof Notification === 'undefined') return;
  const show = () => {
    const n = new Notification(`${agent(ev.agentId)?.name ?? 'Um agente'} precisa de uma decisão sua`, { body: ev.pergunta, tag: `decisao-${ev.taskId}` });
    n.onclick = () => { window.focus(); decisionsModal(ev.taskId); };
  };
  if (Notification.permission === 'granted') show();
  else if (Notification.permission !== 'denied') Notification.requestPermission().then((p) => p === 'granted' && show());
}
