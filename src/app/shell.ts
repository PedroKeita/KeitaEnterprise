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
import { openHome, closeHome, isHomeOpen } from '../screens/home.ts';
import { closeTaskPanel } from '../screens/taskPanel.ts';
import { connectorsModal } from '../screens/connectors.ts';
import { paletteModal } from '../screens/palette.ts';
import { maybeStartTour } from '../screens/simulation.ts';

/** "AIs" meter at the top: one short bar per AI (the first window of each: Claude 5 h, Antigravity week,
 * Copilot month). The full numbers and each brain's state are in the tooltip; clicking opens the AIs screen. */
export async function updateMeters() {
  try {
    const { cotas: quotas } = await api('/cotas');
    const level = (p) => (p >= 90 ? 'high' : p >= 70 ? 'warn' : 'ok');
    const lines = [];
    const bars = quotas.filter((c) => c.instalado).map((c) => {
      const j = c.janelas[0] ?? {};
      const pct = c.estado === 'sem_cota' ? 100 : j.pct;
      const age = j.atualizado ? Math.round((Date.now() - j.atualizado) / 60000) : null;
      lines.push(`${c.nome}: ${c.janelas.map((x) => `${x.nome} ${x.pct ?? '—'}%`).join(' · ')}${age != null ? ` · updated ${age} min ago` : ''}`);
      return `<span class="meter-bar ${level(pct ?? 0)}" aria-hidden="true"><span style="height:${Math.max(12, pct ?? 0)}%"></span></span>`;
    });
    const el = $('#meters');
    $('.meters-bars', el).innerHTML = bars.join('');
    const brains = $('#mode-badge')?.title ?? '';
    el.title = `${lines.join('\n')}${brains ? `\n\n${brains}` : ''}\n\nClick to see quotas and connections.`;
    el.setAttribute('aria-label', `AIs and quotas. ${lines.join('. ')}`);
  } catch { /* no connection: keep the last one */ }
}

/** Bottom bar: tasks running or queued now (click opens the task). */
export function renderQueue() {
  const activeTasks = ctx.state.tasks.filter((t) => ['em_andamento', 'aguardando', 'pendente'].includes(t.status) && !t.parentId)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, 8);
  $('#queue').innerHTML = `<span class="queue-label">Running now</span>${activeTasks.length
    ? activeTasks.map((t) => `<button type="button" class="queue-item st-${t.status}" data-abrir-tarefa="${escape(t.id)}"><span class="bolinha" aria-hidden="true"></span>${escape(t.title)} · ${escape(agent(t.agentId)?.name ?? '?')}</button>`).join('')
    : '<span class="sub">no tasks running</span>'}`;
}
$('#queue').addEventListener('click', (e) => {
  const id = (e.target as any).closest('[data-abrir-tarefa]')?.dataset.abrirTarefa;
  if (id) taskModal(id);
});

/** Company name (chosen in the installer or settings) at the top and in the window title. */
export function applyCompanyName() {
  const name = ctx.state.settings?.companyName || 'Keita Enterprise';
  if ($('#brand-name').textContent !== name) $('#brand-name').textContent = name;
  if (document.title.replace(/^\(\d+\) /, '') !== name) document.title = name; // the bell may add "(2) "
  // company logo in place of the Keita mark (D14); without it, the K
  const logo = ctx.state.settings?.companyLogo;
  const mark = $('.brand .logo');
  if (mark && mark.dataset.logo !== String(logo ?? '')) {
    mark.dataset.logo = String(logo ?? '');
    mark.innerHTML = logo ? `<img src="/api/logo?v=${logo}" alt="">` : 'K';
    mark.classList.toggle('has-logo', !!logo);
  }
  const owner = String(ctx.state.settings?.ownerName || '').trim();
  const initials = owner ? owner.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() : 'ME';
  if ($('#owner-initials').textContent !== initials) $('#owner-initials').textContent = initials;
  const color = ctx.state.settings?.companyColor;
  document.documentElement.style.setProperty('--accent', color || '');
  if (!color) document.documentElement.style.removeProperty('--accent');
}

// ---------- menu and screens ----------
/** Screen highlighted in the menu. Screens still open as windows or panels; on close, the menu goes back to Office. */
export function setScreen(screen) {
  document.querySelectorAll<HTMLElement>('.rail [data-screen]').forEach((b) => {
    const on = b.dataset.screen === screen;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}
const SCREEN_OF = { home: 'home', 'new-task-ctrl': undefined, decisions: 'decisions', office: 'office', tasks: 'tasks', deliverables: 'deliverables', team: 'team', search: undefined, tour: undefined, routines: 'routines', quotas: 'ai', connections: 'ai', connectors: 'connectors', settings: 'settings', help: 'help', shortcuts: 'help' };
/** Background screen when no window is open: Tasks if the board is open, otherwise Office. */
export const baseScreen = () => (!$('#board').classList.contains('hidden') ? 'tasks' : isHomeOpen() ? 'home' : 'office');
new MutationObserver(() => { if (!$('#modal-root').children.length) setScreen(baseScreen()); }).observe($('#modal-root'), { childList: true });

/** Runs an action from the menu, the top bar, search or a shortcut. */
export function runAction(a: string) {
  if (SCREEN_OF[a]) setScreen(SCREEN_OF[a]);
  if (a === 'office') { $('#board').classList.add('hidden'); closeHome(); closeTaskPanel(); setScreen('office'); }
  if (a === 'home') { $('#board').classList.add('hidden'); closeTaskPanel(); openHome(); setScreen('home'); }
  if (a === 'new-task-ctrl') newTaskModal();
  if (a === 'decisions') decisionsModal();
  if (a === 'new-task') newTaskModal();
  if (a === 'meeting') openMeeting();
  if (a === 'team') teamModal();
  if (a === 'search') paletteModal();
  if (a === 'tour') maybeStartTour(true);
  if (a === 'quotas') quotasModal();
  if (a === 'routines') routinesModal();
  if (a === 'shortcuts') shortcutsModal();
  if (a === 'help') helpModal().catch((e) => toast(e.message, 'erro'));
  if (a === 'connections') connectionsModal().catch((e) => toast(e.message, 'erro'));
  if (a === 'connectors') connectorsModal();
  if (a === 'radar') runRoutine('radar');
  if (a === 'new-dept') deptModal();
  if (a === 'new-agent') agentModal();
  if (a === 'tasks') { closeHome(); toggleBoard(); setScreen(baseScreen()); }
  if (a === 'deliverables') deliverablesModal();
  if (a === 'settings') settingsModal();
}
export function menuAction(e) {
  const a = (e.target as any).closest('[data-action]')?.dataset.action;
  if (a) runAction(a);
}
document.querySelectorAll('.topbar, .rail, .scene-tools').forEach((el) => el.addEventListener('click', menuAction));
setScreen('office');

/** Asks the routine's department head to run it. */
export function runRoutine(key: string) {
  return api(`/rotinas/${key}`, { method: 'POST', body: {} })
    .then((r) => toast(r.ok ? 'Started: follow it in Tasks' : r.motivo, r.ok ? 'ok' : 'erro'))
    .catch((err) => toast(err.message, 'erro'));
}

/** Routines: what runs on its own from time to time, with the last run and a button to run it now.
 * Keita's own UX and QA reviews don't show here: they only serve whoever develops the app. */
export async function routinesModal() {
  let list;
  try { list = await api('/rotinas'); } catch (err) { return toast(`Could not list the routines: ${err.message}`, 'erro'); }
  const visible = list;
  const triggers = { '': 'Never', code_merged: 'When code is merged', deliverable_approved: 'When a deliverable is approved' };
  const every = (h) => (!h ? 'only when you ask' : h % 24 === 0 ? (h === 24 ? 'every day' : `every ${h / 24} days`) : `every ${h} h`);
  modal({
    title: 'Routines',
    body: `<p class="sub">Tasks the team does on its own, on a schedule or after an event. The result shows up in Deliverables.</p>
      <div class="routines">${visible.map((r) => `<div class="routine">
        <div><b>${escape(r.titulo)}</b><div class="sub">${every(r.a_cada_horas)} · ${r.rodando ? 'running now' : r.ultima ? `last run: ${ago(r.ultima)}` : 'has not run yet'}</div></div>
        <label class="routine-trigger"><span class="sub">Also runs</span>
          <select data-trigger="${escape(r.chave)}" aria-label="When ${escape(r.titulo)} also runs">${Object.entries(triggers).map(([v, l]) => `<option value="${v}" ${(r.gatilho ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <button type="button" data-run="${escape(r.chave)}" ${r.rodando ? 'disabled' : ''}>Run now</button>
      </div>`).join('') || '<p class="sub">No routines.</p>'}</div>`,
    foot: '<button class="primary">Close</button>',
    onOpen: (form, close) => {
      form.addEventListener('click', (e) => {
        const k = (e.target as any).closest('[data-run]')?.dataset.run;
        if (k) { close(); runRoutine(k); }
      });
      // event triggers (O11): also run after an event, at most once every 30 minutes
      form.addEventListener('change', async (e) => {
        const sel = (e.target as HTMLElement).closest<HTMLSelectElement>('[data-trigger]');
        if (!sel) return;
        try { await api(`/rotinas/${sel.dataset.trigger}/gatilho`, { method: 'PUT', body: { gatilho: sel.value } }); toast('Saved', 'ok'); } catch (err) { toast(err.message, 'erro'); }
      });
    },
  });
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
