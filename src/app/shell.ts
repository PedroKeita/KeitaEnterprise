import { $, api, toast, escape, ago } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { popover, closePopover } from '../ui/popover.ts';
import { ic, aiChip, initials as initialsOf } from '../ui/kit.ts';
import { quotasModal } from '../ui/quotas.ts';
import { connectionsModal } from '../ui/connections.ts';
import { ctx, dept, agent } from './ctx.ts';
import { teamModal, deptModal, agentModal } from '../screens/team.ts';
import { openMeeting } from '../screens/meeting.ts';
import { newTaskModal, taskModal } from '../screens/tasks.ts';
import { showPage, hidePage } from './pages.ts';
import '../screens/tasksPage.ts';
import '../screens/deliverablesPage.ts';
import '../screens/helpPage.ts';
import { teamView } from '../screens/teamPage.ts';
import '../screens/employeePage.ts';
import '../screens/routinesPage.ts';
import { paceOf } from '../screens/aisPage.ts';
import '../screens/connectorsPage.ts';
import '../screens/place.ts';
import { settingsAt } from '../screens/settingsPage.ts';
import { deliverablesModal } from '../screens/deliverables.ts';
import { helpModal, settingsModal } from '../screens/settings.ts';
import { shortcutsModal } from './keys.ts';
import { decisionsModal, closeDecisions, isDecisionsOpen } from '../screens/decisions.ts';
import { openHome, closeHome, isHomeOpen } from '../screens/home.ts';
import { closeTaskPanel, isTaskPanelOpen, openTaskId, openTaskPanel } from '../screens/taskPanel.ts';
import { reviewModal } from '../screens/review.ts';
import { openAgent, closeSidebar } from '../screens/agent.ts';
import { closeMeetingPanel } from '../screens/meeting.ts';
import { scene, setMode } from './scene.ts';
import { defineRoutes, go, closed, note, route, baseRoute } from './router.ts';
import { matchRoute } from './routes.ts';
import { connectorsModal } from '../screens/connectors.ts';
import { paletteModal } from '../screens/palette.ts';
import { maybeStartTour } from '../screens/simulation.ts';

/** "AIs" meter at the top (W01): one short bar per AI, green with quota left, amber or red near the end,
 * gray when it ran out. The full numbers and each brain's state are in the tooltip; clicking opens the AIs screen. */
let lastQuotas: any[] = [];
export async function updateMeters() {
  try {
    const { cotas: quotas } = await api('/cotas');
    lastQuotas = quotas;
    const level = (p) => (p >= 90 ? 'high' : p >= 70 ? 'warn' : 'ok');
    const lines = [];
    const bars = quotas.filter((c) => c.instalado).map((c) => {
      const j = c.janelas[0] ?? {};
      const pct = c.estado === 'sem_cota' ? 100 : j.pct;
      const age = j.atualizado ? Math.round((Date.now() - j.atualizado) / 60000) : null;
      lines.push(`${c.nome}: ${c.janelas.map((x) => `${x.nome} ${x.pct ?? '—'}%`).join(' · ')}${age != null ? ` · updated ${age} min ago` : ''}`);
      return `<span class="meter-bar ${c.estado === 'sem_cota' || (pct ?? 0) >= 100 ? 'out' : level(pct ?? 0)}" aria-hidden="true"></span>`;
    });
    const el = $('#meters');
    $('.meters-bars', el).innerHTML = bars.join('');
    const brains = $('#mode-badge')?.title ?? '';
    el.title = `${lines.join('\n')}${brains ? `\n\n${brains}` : ''}\n\nClick to see quotas and connections.`;
    el.setAttribute('aria-label', `AIs and quotas. ${lines.join('. ')}`);
  } catch { /* no connection: keep the last one */ }
}

/** AI meter popover (W31): each AI's windows, and Open AIs. Separate from the notifications. */
$('#meters').addEventListener('click', async (e) => {
  e.stopPropagation();
  if (!lastQuotas.length) await updateMeters();
  const level = (p) => (p >= 90 ? 'high' : p >= 70 ? 'warn' : 'ok');
  const rows = lastQuotas.filter((c) => c.instalado).map((c) => {
    const j = c.janelas?.[0] ?? {};
    const pct = c.estado === 'sem_cota' ? 100 : j.pct;
    return `<div class="pop-ai"><div>${aiChip(c.nome)}<span class="text-mono sub">${pct == null ? '—' : `${pct}% · ${escape(j.nome)}`}</span></div>
      <span class="pop-meter ${level(pct ?? 0)}" aria-hidden="true"><span style="width:${pct == null ? 0 : Math.max(2, pct)}%"></span></span><span class="sub">${escape(paceOf(c)[0])}</span></div>`;
  });
  popover($('#meters'), `<h3>AI quotas</h3>${rows.join('') || '<p class="sub">No AI connected yet.</p>'}<div class="pop-foot"><button type="button" data-pop="ais">Open AIs</button></div>`, {
    label: 'AIs and quotas',
    onClick: (t) => { if (t.closest('[data-pop=ais]')) { closePopover(); go('/ais/quotas'); } },
  });
});

/** Bottom bar: what runs now, the next one, and "N in queue" (W32). */
const runningOf = () => ctx.state.tasks.filter((t) => ['em_andamento', 'aguardando'].includes(t.status) && !t.parentId).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
const queuedOf = () => ctx.state.tasks.filter((t) => ['pendente', 'pausada'].includes(t.status) && !t.parentId).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
const queueItem = (t) => `<button type="button" class="queue-item st-${t.status}" data-abrir-tarefa="${escape(t.id)}"><span class="bolinha" aria-hidden="true"></span>${escape(agent(t.agentId)?.name ?? '?')} · ${escape(t.title)}</button>`;
export function renderQueue() {
  const running = runningOf().slice(0, 6), queued = queuedOf();
  $('#queue').innerHTML = `<span class="queue-label">${ic('play')}Running now</span>${running.length || queued.length
    ? running.map(queueItem).join('') + (queued[0] ? queueItem(queued[0]) : '')
    : '<span class="sub">no tasks running</span>'}${queued.length ? `<button type="button" class="queue-more" data-queue aria-haspopup="dialog" aria-expanded="false">${queued.length} in queue${ic('listChecks')}</button>` : ''}`;
}
$('#queue').addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const id = t.closest<HTMLElement>('[data-abrir-tarefa]')?.dataset.abrirTarefa;
  if (id) return go(`/tasks/${encodeURIComponent(id)}`);
  const more = t.closest<HTMLElement>('[data-queue]');
  if (!more) return;
  e.stopPropagation();
  const list = (ts) => ts.map((x) => `<button type="button" class="pop-row" data-task="${escape(x.id)}"><span class="bolinha st-${x.status}" aria-hidden="true"></span><span class="grow">${escape(x.title)}</span><span class="sub">${escape(agent(x.agentId)?.name ?? '?')}</span></button>`).join('');
  const running = runningOf(), queued = queuedOf();
  popover(more, `${running.length ? `<h3>Running</h3>${list(running)}` : ''}<h3>In queue</h3>${list(queued) || '<p class="sub">Nothing waiting</p>'}<div class="pop-foot"><button type="button" data-pop="tasks">See all tasks</button></div>`, {
    label: 'Queue', up: true,
    onClick: (x) => {
      const tid = x.closest<HTMLElement>('[data-task]')?.dataset.task;
      if (tid) { closePopover(); go(`/tasks/${encodeURIComponent(tid)}`); }
      if (x.closest('[data-pop=tasks]')) { closePopover(); go('/tasks'); }
    },
  });
});

/** Company name (chosen in the installer or settings) at the top and in the window title. */
export function applyCompanyName() {
  const name = ctx.state.settings?.companyName || 'Keita Enterprise';
  if ($('#brand-name').textContent !== name) $('#brand-name').textContent = name;
  if (document.title.replace(/^\(\d+\) /, '') !== name) document.title = name; // the bell may add "(2) "
  // company logo, or the first letter of its name (W01)
  const logo = ctx.state.settings?.companyLogo;
  const mark = $('.brand .logo');
  if (mark && mark.dataset.logo !== String(logo ?? '')) {
    mark.dataset.logo = String(logo ?? '');
    mark.innerHTML = logo ? `<img src="/api/logo?v=${logo}" alt="">` : '';
    mark.classList.toggle('has-logo', !!logo);
  }
  if (mark && !logo) mark.textContent = name.trim()[0]?.toUpperCase() ?? 'K';
  const owner = String(ctx.state.settings?.ownerName || '').trim();
  const initials = owner ? initialsOf(owner) : 'ME';
  if ($('#owner-initials').textContent !== initials) $('#owner-initials').textContent = initials;
  const color = ctx.state.settings?.companyColor;
  document.documentElement.style.setProperty('--accent', color || '');
  if (!color) document.documentElement.style.removeProperty('--accent');
}

// ---------- menu, addresses and layers (V2 handoff 15.1 / page 07) ----------
/** Place highlighted in the menu. */
export function setScreen(screen) {
  document.querySelectorAll<HTMLElement>('.rail [data-screen]').forEach((b) => {
    const on = b.dataset.screen === screen;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}
const showRoute = () => {
  const r = route();
  const under = matchRoute(baseRoute());
  setScreen(($('#modal-root').children.length || r?.def.layer !== 'modal' ? r?.def.screen : under?.def.screen) ?? under?.def.screen ?? 'office');
};
addEventListener('hashchange', () => setTimeout(showRoute));

/** Actions that are places: the menu, the shortcuts and the search go to an address. */
const PATH_OF: Record<string, string | (() => string)> = {
  home: '/home', decisions: '/decisions', office: () => lastOffice, tasks: '/tasks', deliverables: '/deliverables', team: () => (teamView() === 'chart' ? '/team/chart' : '/team'),
  routines: '/routines', quotas: '/ais/quotas', connections: '/ais/connections', connectors: '/connectors', settings: '/settings', help: '/help',
  'new-task': '/tasks/new', 'new-task-ctrl': '/tasks/new', meeting: '/office/meeting',
};
/** The last place seen in the office (Office opens there, W41). */
let lastOffice = '/office';

/** Runs an action from the menu, the top bar, search or a shortcut. */
export function runAction(a: string) {
  const path = PATH_OF[a];
  if (path) return go(typeof path === 'function' ? path() : path);
  if (a === 'settings-you') settingsAt('you');
  if (a === 'search') paletteModal();
  if (a === 'tour') maybeStartTour(true);
  if (a === 'shortcuts') shortcutsModal();
  if (a === 'radar') runRoutine('radar');
  if (a === 'new-dept') deptModal();
  if (a === 'new-agent') agentModal();
}

const visible = (sel: string) => !$(sel).classList.contains('hidden');
const toOffice = (mode: '3d' | 'painel') => { if (scene.mode !== mode && !(mode === '3d' && scene.mode === '2d')) setMode(mode); };
const officePath = () => {
  if (scene.mode === 'painel') return '/office/board';
  const b = scene.currentBuilding, f = scene.currentFloor;
  return b ? (f ? `/office/${encodeURIComponent(b)}/${encodeURIComponent(f)}` : `/office/${encodeURIComponent(b)}`) : '/office';
};

defineRoutes({
  office: () => { toOffice('3d'); try { if (scene.currentBuilding || scene.currentFloor) scene.focusFloor(null); } catch { /* scene not ready */ } },
  'office-board': () => toOffice('painel'),
  'office-building': (m) => { toOffice('3d'); try { scene.focusBuilding(m.params.building); } catch { /* unknown building */ } },
  'office-floor': (m) => { toOffice('3d'); try { scene.focusFloor(m.params.floor); } catch { /* unknown floor */ } },
  meeting: () => openMeeting(),
  walk: () => { toOffice('3d'); scene.enterFirstPerson(scene.currentFloor ?? undefined); },
  home: () => openHome(),
  decisions: () => decisionsModal(),
  decision: (m) => decisionsModal(m.params.id),
  tasks: () => showPage('tasks'),
  'new-task': () => newTaskModal(),
  task: (m) => openTaskPanel(m.params.id),
  deliverables: () => showPage('deliverables'),
  deliverable: (m) => showPage('deliverable', m.params),
  team: () => showPage('team'),
  'team-chart': () => showPage('team-chart'),
  'team-skills': () => showPage('team-skills'),
  employee: (m) => showPage('employee', m.params),
  'employee-memory': (m) => showPage('employee-memory', m.params),
  'employee-tasks': (m) => showPage('employee-tasks', m.params),
  chat: (m) => openAgent(m.params.id),
  routines: () => showPage('routines'),
  quotas: () => showPage('quotas'),
  connections: () => showPage('connections'),
  connectors: () => showPage('connectors'),
  connector: (m) => showPage('connector', m.params),
  settings: () => showPage('settings'),
  help: () => showPage('help'),
}, ({ detail = true }) => {
  // a new destination clears the screen: panels, the page, and the detail unless asked to keep it
  closeHome();
  if (isDecisionsOpen()) closeDecisions();
  $('#board').classList.add('hidden');
  hidePage();
  if (visible('#meeting')) closeMeetingPanel();
  if (detail) { closeTaskPanel(); if (visible('#sidebar')) closeSidebar(); }
  if ($('#modal-root').children.length) $('#modal-root').innerHTML = '';
}, () => {
  // Esc, top layer first: the detail on the right, then a panel
  if (visible('#sidebar')) { closeSidebar(); return true; }
  if (isTaskPanelOpen()) { closeTaskPanel(); return true; }
  if (visible('#meeting')) { closeMeetingPanel(); return true; }
  if (isDecisionsOpen()) { closeDecisions(); return true; }
  if (isHomeOpen()) { closeHome(); return true; }
  return false;
});

// The address follows what opens and closes inside the screens (a click in 3D, the queue, a ✕)
const LAYER_OF: [string, 'page' | 'panel' | 'detail', string, () => string | null][] = [
  ['#home', 'panel', 'home', () => '/home'],
  ['#decisions', 'panel', '', () => null],
  ['#meeting', 'panel', 'meeting', () => '/office/meeting'],
  ['#page', 'page', '', () => null],
  ['#task-panel', 'detail', 'task', () => (openTaskId() ? `/tasks/${encodeURIComponent(openTaskId())}` : null)],
  ['#sidebar', 'detail', '', () => (ctx.selectedAgent ? `/chat/${encodeURIComponent(ctx.selectedAgent)}` : null)],
];
for (const [sel, layer, name, path] of LAYER_OF) {
  let was = visible(sel);
  new MutationObserver(() => {
    const now = visible(sel);
    if (now === was) return;
    was = now;
    if (now) { const p = path(); if (p) note(p); } else closed(layer, name || undefined);
    showRoute();
  }).observe($(sel), { attributes: true, attributeFilter: ['class'] });
}
new MutationObserver(() => {
  if ($('#modal-root').children.length) return showRoute();
  const r = route();
  if (r?.def.layer === 'modal') closed('modal');
  else if (r?.def.name === 'task' && !isTaskPanelOpen()) closed('detail', 'task'); // a done task opened the review window
  showRoute();
}).observe($('#modal-root'), { childList: true });
// the office camera moves: the address says where (W41, W42, W34), and Office opens there next time
const officeMoved = () => {
  lastOffice = officePath();
  const r = route();
  if (!r || r.def.layer === 'office') note(lastOffice);
};
document.addEventListener('keita:floor', officeMoved);
document.addEventListener('keita:mode', officeMoved);
export const startOffice = (path: string | null) => { if (path && matchRoute(path)?.def.layer === 'office') lastOffice = matchRoute(path)!.path; };
export function menuAction(e) {
  const a = (e.target as any).closest('[data-action]')?.dataset.action;
  if (a) runAction(a);
}
document.querySelectorAll('.topbar, .rail, .scene-tools').forEach((el) => el.addEventListener('click', menuAction));
document.querySelector('.scene-actions').addEventListener('click', (e) => { e.stopPropagation(); menuAction(e); }); // it can sit inside the toolbar

/** Asks the routine's department head to run it. */
export function runRoutine(key: string) {
  return api(`/rotinas/${key}`, { method: 'POST', body: {} })
    .then((r) => toast(r.ok ? 'Started: follow it in Tasks' : r.motivo, r.ok ? 'ok' : 'erro'))
    .catch((err) => toast(err.message, 'erro'));
}

/** Sticky notice when the server goes away (or didn't start). */
export function offline(on, msg = 'No connection to the server, trying to reconnect…', withButton = false) {
  let el = $('#sem-conexao');
  if (!on) return el?.remove();
  if (!el) { el = document.createElement('div'); el.id = 'sem-conexao'; el.setAttribute('role', 'alert'); document.body.append(el); }
  el.innerHTML = `${escape(msg)}${withButton ? ' <button type="button" onclick="location.reload()">Try again</button>' : ''}`;
}

// actions of empty states (src/ui/empty.ts): close the open window and run the action
document.addEventListener('click', (e) => {
  const act = (e.target as HTMLElement).closest<HTMLElement>('[data-empty-act]')?.dataset.emptyAct;
  if (!act) return;
  e.preventDefault();
  $('#modal-root').innerHTML = '';
  setTimeout(() => runAction(act), 20);
});
document.addEventListener('keita:tour', () => maybeStartTour(true));
