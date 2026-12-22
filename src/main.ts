import { setSimulationActions, renderSimulationBand, maybeStartTour } from './screens/simulation.ts';
import './app/keys.ts';
import './screens/tasks.ts';
import './screens/team.ts';
import './screens/mic.ts';
import './screens/deliverables.ts';
// UI: connects the office to the agents' server. Each screen lives in src/screens; the frame (top, menu, bars) in src/app/shell.ts.
import { $, api, toast } from './ui/util.ts';
import { ctx } from './app/ctx.ts';
import { scene } from './app/scene.ts';
import { loadModels } from './app/data.ts';
import { scheduleRender, render } from './app/render.ts';
import { updateMeters, offline } from './app/shell.ts';
import { renderSidebar } from './screens/agent.ts';
import { meetingEvent } from './screens/meeting.ts';
import { startOnboarding } from './screens/settings.ts';
import { notifyDecision } from './app/notifications.ts';
import { runAction, startOffice } from './app/shell.ts';
import { startAt, lastRoute, initialHash } from './app/router.ts';
import { startRoute } from './app/routes.ts';
import { changedSinceLastVisit } from './screens/home.ts';

// ---------- live events ----------
export function connect() {
  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    offline(false);
    const ev = JSON.parse(m.data);
    if (ev.type === 'state') { ctx.state = ev.state; scheduleRender(); }
    if (ev.type === 'speech') scene.speech(ev.agentId, ev.text);
    if (ev.type === 'visit') scene.visit(ev.from, ev.to, ev.text);
    if (ev.type === 'toast') toast(ev.text, ev.kind);
    if (ev.type === 'reuniao') meetingEvent(ev);
    if (ev.type === 'decisao') notifyDecision(ev);
  };
  es.onerror = () => { offline(true); es.close(); setTimeout(connect, 2000); };
}

export async function init() {
  ctx.state = await api('/state');
  await loadModels();
  render();
  connect();
  // where the app opens (page 07): a notification's address, Home when something changed, else the last place
  const last = lastRoute();
  startOffice(last);
  startAt(startRoute({ onboarded: !!ctx.state.settings?.onboarded, hash: initialHash, changed: changedSinceLastVisit(), last }));
  setSimulationActions(runAction);
  renderSimulationBand();
  setTimeout(() => maybeStartTour(), 1200); // first visit after onboarding: 3-step tour
  updateMeters();
  if (!ctx.state.settings.onboarded) startOnboarding();
  setInterval(() => loadModels().then(() => ctx.selectedAgent && renderSidebar(true)), 30000);
  setInterval(updateMeters, 60000);
}


init().catch((e) => offline(true, `Could not reach the server (${e.message}).`, true));
