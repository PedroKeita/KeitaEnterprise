// Contract for every scene (3D, 2D, Panel): what the app asks for and what the scene reports.
import type { Layout } from './layout.ts';
import type { Seat } from './director.ts';

export type SceneMode = '3d' | '2d' | 'painel';

/** What the scene needs to know about each agent: its data and the chair the director picked. */
export interface AgentPlan { agent: any; seat: Seat }

export interface SceneEvents {
  onSelectAgent?: (id: string) => void;
  onSelectDept?: (id: string) => void;
  onSelectRoom?: (id: string) => void;
  onSelectMeeting?: () => void;
  onLayout?: (floors: any[]) => void;
  onFloorChange?: (floor: any, firstPerson: boolean, locked: boolean, building: any) => void;
  onQuality?: (tier: number, fps: number) => void;
}

export interface SceneView extends SceneEvents {
  /** Builds the set (always followed by direct). */
  load(layout: Layout, state: any): void;
  /** Chairs and agents from the director. */
  direct(plans: AgentPlan[]): void;
  /** Each agent's state (working, thinking...). */
  update(state: any): void;
  dispose(): void;
  resize(): void;
  select(agentId: string | null): void;
  focus(agentId: string): void;
  setThinking(agentId: string, on: boolean): void;
  setSpeaking(agentId: string, on: boolean): void;
  pulseMouth(agentId: string): void;
  speech(agentId: string, text: string, secs?: number): void;
  visit(fromId: string, toId: string, text: string): void;
  startMeeting(ids: string[]): void;
  endMeeting(): void;
  focusFloor(key: string | null): void;
  focusBuilding(id: string): void;
  /** Zoom buttons; 1 = 100%. Views without a camera zoom leave it out. */
  zoomBy?(factor: number): number;
  setLowPower(on: boolean): void;
  setReduceMotion(on: boolean): void;
  /** Agents seated on a floor (3D only). */
  agentsOnFloor?(key: string): string[];
  readonly floors?: any[];
  readonly buildings?: any[];
  readonly currentFloor?: any;
  readonly currentBuilding?: any;
  // 3D only
  fp?: { on: boolean; controls?: { isLocked: boolean } };
  enterFirstPerson?(key?: string): void;
  exitFirstPerson?(): void;
  goToMeeting?(firstPerson?: boolean): void;
  toPatio?(): void;
  changeFloor?(dir: number): void;
}
