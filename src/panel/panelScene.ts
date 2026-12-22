// Panel mode: the company as HTML cards (no WebGL and no draw loop). Changes only when a new state or plan arrives.
import { visibleState, type Visible } from '../app/director.ts';
import type { Layout } from '../app/layout.ts';
import type { AgentPlan, SceneView } from '../app/views.ts';
import { escape } from '../scene/office.ts';
import { deskState, DESK_STATE_TEXT } from '../app/deskState.ts';
import { avatar, ic } from '../ui/kit.ts';

const STATE_LABEL: Record<Visible, string> = {
  livre: 'Free',
  trabalhando: 'Working',
  pensando: 'Thinking',
  falando: 'Talking',
  aguardando: 'Waiting for colleague',
  reuniao: 'In a meeting',
};
const OPEN_TASK = new Set(['em_andamento', 'aguardando', 'pendente']);
const TASK_ORDER = { em_andamento: 0, aguardando: 1, pendente: 2 };

interface Flags { thinking?: boolean; speaking?: boolean; meeting?: boolean; said?: string; visible?: Visible }

export class PanelScene implements SceneView {
  root: HTMLElement;
  live: HTMLElement;
  layout: Layout | null = null;
  state: any = null;
  plans: AgentPlan[] = [];
  flags = new Map<string, Flags>();
  selected: string | null = null;
  currentFloor = null;
  currentBuilding = null;
  floors = [];
  buildings = [];
  onSelectAgent?: (id: string) => void;
  onSelectDept?: (id: string) => void;
  onLayout?: (floors: any[]) => void;

  constructor(container: HTMLElement) {
    this.root = document.createElement('section');
    this.root.className = 'painel';
    this.root.setAttribute('aria-label', 'Company panel');
    this.live = document.createElement('div');
    this.live.className = 'sr-only';
    this.live.setAttribute('aria-live', 'polite');
    container.append(this.root, this.live);
    this.root.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-agent], [data-dept]');
      if (el?.dataset.agent) this.onSelectAgent?.(el.dataset.agent);
      else if (el?.dataset.dept) this.onSelectDept?.(el.dataset.dept);
    });
  }

  load(layout: Layout, state: any) {
    this.layout = layout;
    this.state = state;
    this.onLayout?.([]);
  }

  direct(plans: AgentPlan[]) {
    this.plans = plans;
    this.render();
  }

  update(state: any) {
    this.state = state;
    if (!this.root.childElementCount) return this.render();
    for (const p of this.plans) this.refreshAgent(p.agent.id);
  }

  /** Draws every card (on build or when who is in each room changes). */
  render() {
    if (!this.state) return;
    const byDept = new Map<string, AgentPlan[]>();
    for (const p of this.plans) {
      const d = p.agent.departmentId;
      byDept.set(d, [...(byDept.get(d) ?? []), p]);
    }
    this.root.innerHTML = this.state.departments.filter((d) => byDept.has(d.id)).map((d) => `
      <article class="painel-dep">
        <h2><button type="button" data-dept="${escape(d.id)}">${escape(d.name)}</button><span class="sub">${byDept.get(d.id).length} agent${byDept.get(d.id).length === 1 ? '' : 's'}</span></h2>
        <ul>${byDept.get(d.id).map((p) => `<li><button type="button" class="painel-ag" data-agent="${escape(p.agent.id)}" aria-describedby="pa-${escape(p.agent.id)}"></button></li>`).join('')}</ul>
      </article>`).join('') + `<button type="button" class="painel-new" data-empty-act="new-dept">${ic('plus')}New department</button>`;
    for (const p of this.plans) this.refreshAgent(p.agent.id, true);
  }

  /** Updates only one agent's card (keeps keyboard focus). */
  refreshAgent(id: string, quiet = false) {
    const btn = this.root.querySelector<HTMLElement>(`[data-agent="${CSS.escape(id)}"]`);
    const agent = this.state?.agents.find((a) => a.id === id);
    if (!btn || !agent) return;
    const f = this.flags.get(id) ?? {};
    const vis = visibleState({ status: agent.status, meeting: f.meeting, thinking: f.thinking, speaking: f.speaking });
    const label = STATE_LABEL[vis];
    const desk = deskState(agent, this.state.tasks ?? [], Date.now());
    const needs = desk === 'needs-decision', review = desk === 'ready-for-review';
    const wanted = needs ? 'precisa_dono' : review ? 'concluida' : desk === 'error' ? 'erro' : null;
    const task = (this.state.tasks ?? []).filter((t) => t.agentId === id && (wanted ? t.status === wanted : OPEN_TASK.has(t.status)))
      .sort((a, b) => (TASK_ORDER[a.status] ?? 0) - (TASK_ORDER[b.status] ?? 0) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
    const now = f.said ? `“${f.said}”` : needs ? (task?.decisao?.pergunta ?? 'Waiting for your answer') : review ? 'Finished, needs your review' : desk === 'error' ? 'Stopped: open to see why' : task ? (task.status === 'em_andamento' ? 'Working on the task' : task.status === 'aguardando' ? 'Waiting for a colleague' : 'Task queued') : 'Ready for work';
    btn.classList.toggle('on', this.selected === id);
    btn.dataset.estado = vis;
    btn.dataset.state = desk ?? 'free';
    btn.innerHTML = `${avatar(agent.name)}<span class="pa-text"><b>${escape(agent.name)} · ${task ? escape(task.title) : 'No task'}</b>
      <span class="pa-now" id="pa-${escape(id)}">${escape(now)}</span><span class="pa-state">${vis !== 'livre' || !desk ? label : DESK_STATE_TEXT[desk]}</span></span>`;
    if (!quiet && f.visible && f.visible !== vis) this.live.textContent = `${agent.name}: ${label}`;
    this.flags.set(id, { ...f, visible: vis });
  }

  private flag(id: string, patch: Flags) {
    this.flags.set(id, { ...(this.flags.get(id) ?? {}), ...patch });
    this.refreshAgent(id);
  }

  select(id: string | null) {
    this.selected = id;
    this.root.querySelectorAll<HTMLElement>('[data-agent]').forEach((b) => b.classList.toggle('on', b.dataset.agent === id));
  }
  focus(id: string) {
    const el = this.root.querySelector<HTMLElement>(`[data-agent="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  setThinking(id: string, on: boolean) {
    for (const p of this.plans) if (this.flags.get(p.agent.id)?.thinking && p.agent.id !== id) this.flag(p.agent.id, { thinking: false });
    this.flag(id, { thinking: on });
  }
  setSpeaking(id: string, on: boolean) { this.flag(id, { speaking: on }); }
  pulseMouth() {}
  speech(id: string, text: string, secs = 5) {
    this.flag(id, { said: text });
    setTimeout(() => { if (this.flags.get(id)?.said === text) this.flag(id, { said: undefined }); }, secs * 1000);
  }
  visit(fromId: string, toId: string, text: string) {
    this.speech(fromId, text, 4);
    setTimeout(() => this.speech(toId, 'On it!', 3), 2500);
  }
  startMeeting(ids: string[]) { for (const id of ids) this.flag(id, { meeting: true }); }
  endMeeting() { for (const [id, f] of this.flags) if (f.meeting) this.flag(id, { meeting: false, thinking: false }); }
  focusFloor(key) { this.currentFloor = key; }
  focusBuilding(id) { this.currentBuilding = id; }
  setLowPower() {}
  setReduceMotion() {}
  resize() {}
  dispose() { this.root.remove(); this.live.remove(); }
}
