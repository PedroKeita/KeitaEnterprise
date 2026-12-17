// Contrato de toda cena (3D, 2D, Painel): o que o app pede e o que a cena avisa.
import type { Layout } from './layout.ts';
import type { Seat } from './director.ts';

export type SceneMode = '3d' | '2d' | 'painel';

/** O que a cena precisa saber de cada agente: os dados dele e a cadeira que o diretor escolheu. */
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
  /** Monta o cenário (sempre seguido de direct). */
  load(layout: Layout, state: any): void;
  /** Cadeiras e agentes vindos do diretor. */
  direct(plans: AgentPlan[]): void;
  /** Estado de cada agente (trabalhando, pensando...). */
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
  setLowPower(on: boolean): void;
  setReduceMotion(on: boolean): void;
  readonly floors?: any[];
  readonly buildings?: any[];
  readonly currentFloor?: any;
  readonly currentBuilding?: any;
  // só no 3D
  fp?: { on: boolean; controls?: { isLocked: boolean } };
  enterFirstPerson?(key?: string): void;
  exitFirstPerson?(): void;
  goToMeeting?(firstPerson?: boolean): void;
  toPatio?(): void;
  changeFloor?(dir: number): void;
}
