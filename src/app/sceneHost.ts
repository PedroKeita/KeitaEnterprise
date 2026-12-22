// Owner of the current scene: recomputes the layout and the chairs through the director, hands them to the scene and switches scenes without losing anything.
import { Layout, layoutSignature, roomDepth } from './layout.ts';
import { assignSeats } from './director.ts';
import type { SceneMode, SceneView, SceneEvents, AgentPlan } from './views.ts';

export type SceneFactory = (mode: SceneMode) => SceneView;

export class SceneHost {
  mode: SceneMode;
  view: SceneView;
  layout: Layout | null = null;
  state: any = null;
  plans: AgentPlan[] = [];
  selected: string | null = null;
  private signature = '';
  private prefs = { lowPower: false, reduceMotion: false };

  private factory: SceneFactory;
  private events: SceneEvents;

  constructor(factory: SceneFactory, events: SceneEvents, mode: SceneMode = '3d') {
    this.factory = factory;
    this.events = events;
    this.mode = mode;
    this.view = this.attach(factory(mode));
  }

  private attach(v: SceneView) {
    Object.assign(v, this.events);
    return v;
  }

  /** New state from the server: rebuilds only if the layout changed; always updates the agents' state. */
  setState(state) {
    this.state = state;
    const sig = layoutSignature(state);
    if (sig !== this.signature) {
      this.signature = sig;
      this.layout = Layout.build(state, roomDepth(state).D);
      const byId = new Map(state.agents.map((a) => [a.id, a]));
      this.plans = assignSeats(state, this.layout).map((seat) => ({ agent: byId.get(seat.id), seat }));
      this.view.load(this.layout, state);
      this.view.direct(this.plans);
    }
    this.view.update(state);
  }

  /** Scene switch: the new one gets layout, chairs, state, preferences and selection; only then does the old one leave. */
  switchTo(mode: SceneMode) {
    if (mode === this.mode) return;
    const old = this.view;
    const floor = old.currentFloor ?? null;
    const next = this.attach(this.factory(mode));
    next.setLowPower(this.prefs.lowPower);
    next.setReduceMotion(this.prefs.reduceMotion);
    if (this.layout) {
      next.load(this.layout, this.state);
      next.direct(this.plans);
      next.update(this.state);
    }
    if (floor) next.focusFloor(floor);
    next.select(this.selected);
    old.dispose();
    this.view = next;
    this.mode = mode;
    next.resize();
  }

  // ---------- pass-throughs to the current scene ----------
  select(id: string | null) { this.selected = id; this.view.select(id); }
  focus(id: string) { this.view.focus(id); }
  agentsOnFloor(key: string): string[] { return this.view.agentsOnFloor?.(key) ?? []; }
  setThinking(id: string, on: boolean) { this.view.setThinking(id, on); }
  setSpeaking(id: string, on: boolean) { this.view.setSpeaking(id, on); }
  pulseMouth(id: string) { this.view.pulseMouth(id); }
  speech(id: string, text: string, secs?: number) { this.view.speech(id, text, secs); }
  visit(from: string, to: string, text: string) { this.view.visit(from, to, text); }
  startMeeting(ids: string[]) { this.view.startMeeting(ids); }
  endMeeting() { this.view.endMeeting(); }
  focusFloor(key: string | null) { this.view.focusFloor(key); }
  focusBuilding(id: string) { this.view.focusBuilding(id); }
  zoomBy(factor: number) { return this.view.zoomBy?.(factor) ?? 1; }
  setLowPower(on: boolean) { this.prefs.lowPower = on; this.view.setLowPower(on); }
  setReduceMotion(on: boolean) { this.prefs.reduceMotion = on; this.view.setReduceMotion(on); }
  get floors() { return this.view.floors ?? []; }
  get buildings() { return this.view.buildings ?? []; }
  get currentFloor() { return this.view.currentFloor ?? null; }
  get currentBuilding() { return this.view.currentBuilding ?? null; }
  /** First person (3D only): always off in the other scenes. */
  get fp() { return this.view.fp ?? { on: false, controls: { isLocked: false } }; }
  enterFirstPerson(key?: string) { this.view.enterFirstPerson?.(key); }
  exitFirstPerson() { this.view.exitFirstPerson?.(); }
  goToMeeting(firstPerson = false) { this.view.goToMeeting?.(firstPerson); }
  get onFloorChange() { return this.events.onFloorChange; }
}
