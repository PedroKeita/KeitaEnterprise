// Core shapes of Keita Enterprise. Used by JSDoc in .js files (// @ts-check) and later by the .ts files.

export type TaskMode = 'urgente' | 'normal' | 'prazo';
export type TaskStatus = 'pendente' | 'rodando' | 'concluida' | 'falhou' | string;

export interface Agent {
  id: string;
  name: string;
  departmentId: string;
  role?: string;
  model?: string;
  [extra: string]: unknown;
}

export interface Task {
  id: string;
  agentId: string;
  title: string;
  description: string;
  parentId: string | null;
  createdBy: string;
  modo: TaskMode;
  prazo: number | null;
  model: string;
  status: TaskStatus;
  [extra: string]: unknown;
}

export interface NewTask {
  agentId: string;
  title: string;
  description: string;
  parentId?: string | null;
  createdBy?: string;
  modo?: TaskMode | string;
  prazo?: number | null;
  model?: string;
}

/** Tool offered to the model (tool use format). */
export interface Tool {
  name: string;
  description: string;
  input_schema: { type: string; properties: Record<string, unknown>; required?: string[] };
}

/** Result of writing/editing a project file. */
export interface Recording {
  rel: string;
  existia: boolean;
  linhas: number;
  git: string;
  aviso: string;
}

export interface DefaultGroup {
  id: string;
  nome: string;
  fixo?: readonly string[];
}

/** Output of a process (CLI, git, npm). */
export interface Output {
  code: number;
  out: string;
  err?: string;
}

/** postJson response. */
export interface JsonResponse {
  ok: boolean;
  status: number;
  json: any;
}

/** Periodic routine (radar, summary etc.). */
export interface Routine {
  horas: number;
  dep: string;
  pasta: string;
  titulo: string;
  tarefa: (focusTopic?: string) => string;
  salvarRadar?: boolean;
  manual?: boolean;
  /** Event that also starts it (V2 / O11); the owner changes it on the Routines screen. */
  gatilho?: RoutineTrigger;
  /** Shown on the Routines page (W26): one line on what it does, and its icon. */
  descricao?: string;
  icone?: string;
  /** Default schedule (the owner changes it in W39). Routines without one run every `horas`. */
  agenda?: { repete: 'dia' | 'semana' | 'mes'; dia?: number; hora: string };
  /** Keita's own reviews: run on their own, not listed for the owner. */
  interno?: boolean;
  /** Who does it: the department chief (default) or the director. */
  quem?: 'chefe' | 'diretora';
  /** Runs here, with no AI (Backup); returns a short summary. */
  local?: () => string;
}

export type RoutineTrigger = 'code_merged' | 'deliverable_approved';

/** Provider health (quota, failures). */
export interface ProviderHealth {
  bloqueadoAte?: number;
  ultimoErro?: string;
  ultimoOk?: number;
  chamadas?: number;
  falhas?: number;
  [extra: string]: unknown;
}

/** Measured brain usage, saved in data/uso-cerebros.json. */
export interface BrainUsage {
  pedidos: any[];
  limites: Record<string, any>;
  amostras: Record<string, any>;
  /** provider -> end of the block (epoch ms) */
  bloqueios?: Record<string, number>;
}
