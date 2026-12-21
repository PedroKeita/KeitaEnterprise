import { $ } from '../ui/util.ts';
import { ctx, agent } from './ctx.ts';
import { scene } from './scene.ts';
import { renderQueue, applyCompanyName } from './shell.ts';
import { closeSidebar, renderSidebar } from '../screens/agent.ts';
import { syncMeeting, meetingBar } from '../screens/meeting.ts';
import { renderBoard, updateOpenTask } from '../screens/tasks.ts';
import { renderDecisionCount } from '../screens/decisions.ts';
import { renderBell } from './notifications.ts';

// O servidor manda o estado inteiro a cada mudança (às vezes várias por segundo durante uma tarefa):
// redesenha no máximo uma vez por quadro.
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
  renderBell();
  if (ctx.selectedAgent) {
    if (!agent(ctx.selectedAgent)) closeSidebar();
    else renderSidebar(true);
  }
  if (!$('#board').classList.contains('hidden')) renderBoard();
  syncMeeting();
  meetingBar();
}
