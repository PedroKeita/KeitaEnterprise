import { $ } from '../ui/util.ts';
import { ctx, agent } from './ctx.ts';
import { scene } from './scene.ts';
import { renderQueue, applyCompanyName } from './shell.ts';
import { closeSidebar, renderSidebar } from '../screens/agent.ts';
import { syncMeeting, meetingBar } from '../screens/meeting.ts';
import { updateOpenTask } from '../screens/tasks.ts';
import { refreshPage } from './pages.ts';
import { renderDecisionCount, drawDecisions } from '../screens/decisions.ts';
import { renderBell } from './notifications.ts';
import { renderHome } from '../screens/home.ts';
import { refreshTaskPanel } from '../screens/taskPanel.ts';
import { renderFloorQueue } from '../screens/floorQueue.ts';

// The server sends the whole state on every change (sometimes several per second during a task):
// redraw at most once per frame.
export let renderScheduled = false;
export function scheduleRender() {
  if (renderScheduled) return;
  renderScheduled = true;
  requestAnimationFrame(() => { renderScheduled = false; render(); updateOpenTask(); });
}

export function render() {
  applyCompanyName();
  scene.setState(ctx.state);
  renderQueue();
  const active = ctx.state.tasks.filter((t) => ['pendente', 'em_andamento', 'aguardando'].includes(t.status)).length;
  $('#task-count').textContent = active || '';
  renderDecisionCount();
  if (!document.activeElement?.matches('#decisions textarea, #decisions input')) drawDecisions(); // not while the answer is being typed
  renderBell();
  renderHome();
  refreshTaskPanel();
  renderFloorQueue();
  if (ctx.selectedAgent) {
    if (!agent(ctx.selectedAgent)) closeSidebar();
    else renderSidebar(true);
  }
  refreshPage();
  syncMeeting();
  meetingBar();
}
