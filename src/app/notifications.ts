// Notifications: the bell at the top lists what needs your attention (decisions, finished and failed tasks)
// and Windows notifies you when an agent stops waiting for your decision, even with the app minimized.
import { go } from './router.ts';
import { shouldNotify, attentionTitle } from './notifyGate.ts';
import { $, ago, escape, STATUS } from '../ui/util.ts';
import { ctx, agent } from './ctx.ts';
import { pendingDecisions, decisionsModal } from '../screens/decisions.ts';
import { taskModal } from '../screens/tasks.ts';
import { pendingReviews, reviewModal } from '../screens/review.ts';

const SEEN_KEY = 'keita.notifications.seenAt';
const seenAt = () => { try { return Number(localStorage.getItem(SEEN_KEY)) || 0; } catch { return 0; } };
const markSeen = () => { try { localStorage.setItem(SEEN_KEY, String(Date.now())); } catch { /* sem armazenamento */ } };

/** What shows in the bell: pending decisions first, then the latest main tasks that ended. */
export function notificationItems() {
  const decisions = pendingDecisions().map((t) => ({ kind: 'decision', task: t, at: t.decisao.pedidaEm ?? t.updatedAt }));
  const reviews = pendingReviews().map((t) => ({ kind: 'review', task: t, at: t.updatedAt }));
  const finished = ctx.state.tasks
    .filter((t) => !t.parentId && ['concluida', 'erro'].includes(t.status) && t.revisao !== 'pendente')
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6)
    .map((t) => ({ kind: t.status, task: t, at: t.updatedAt }));
  return [...decisions, ...reviews, ...finished];
}

export function renderBell() {
  const items = notificationItems();
  const unread = items.some((i) => i.kind === 'decision' || i.kind === 'review' || i.at > seenAt());
  const bell = $('#bell');
  bell.classList.toggle('unread', unread);
  bell.setAttribute('aria-label', unread ? 'Notifications (there is something new)' : 'Notifications');
  if (!$('#bell-list').hidden) fillList();
  // taskbar: "(2) Keita Enterprise" while decisions or reviews wait
  const waiting = items.filter((i) => i.kind === 'decision' || i.kind === 'review').length;
  const next = attentionTitle(document.title.replace(/^\(\d+\) /, ''), waiting);
  if (document.title !== next) document.title = next;
}

function fillList() {
  const items = notificationItems();
  $('#bell-list').innerHTML = items.length ? items.map(({ kind, task, at }) => {
    const name = escape(agent(task.agentId)?.name ?? 'Someone');
    const text = kind === 'decision' ? `${name} needs you: ${escape(task.decisao.pergunta)}` : kind === 'review' ? `${name} delivered: ${escape(task.title)}` : `${name}: ${escape(task.title)}`;
    return `<button type="button" class="bell-item ${kind}" data-kind="${kind}" data-task="${escape(task.id)}">
      <span class="bell-state">${kind === 'decision' ? 'Decide' : kind === 'review' ? 'Review' : escape(STATUS[kind] ?? kind)}</span>
      <span class="bell-text">${text}</span><span class="sub">${escape(ago(at))}</span></button>`;
  }).join('') : '<p class="sub bell-empty">Nothing new here.</p>';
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
  const id = encodeURIComponent(b.dataset.task);
  go(b.dataset.kind === 'decision' ? `/decisions/${id}` : b.dataset.kind === 'review' ? `/deliverables/${id}` : `/tasks/${id}`);
});
document.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('#bell-list')) toggleList(false); });
$('#bell-list').addEventListener('popover-close', () => { toggleList(false); $('#bell').focus(); });

/** System notification (Windows tray) when a decision arrives. Clicking brings the app up and opens the question. */
const recent = new Map<string, number>();
const looking = () => document.visibilityState === 'visible' && document.hasFocus();
export function notifyDecision(ev: { taskId: string; agentId: string; pergunta: string }) {
  renderBell();
  if (typeof Notification === 'undefined') return;
  if (!shouldNotify(recent, `decisao-${ev.taskId}`, Date.now(), looking())) return;
  const show = () => {
    const n = new Notification(`${agent(ev.agentId)?.name ?? 'An agent'} needs a decision from you`, { body: ev.pergunta, tag: `decisao-${ev.taskId}` });
    n.onclick = () => { window.focus(); go(`/decisions/${encodeURIComponent(ev.taskId)}`); };
  };
  if (Notification.permission === 'granted') show();
  else if (Notification.permission !== 'denied') Notification.requestPermission().then((p) => p === 'granted' && show());
}
