// Formatos centrais do Keita Enterprise. Usados por JSDoc nos .js (// @ts-check) e, depois, pelos .ts.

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

/** Ferramenta oferecida ao modelo (formato de tool use). */
export interface Tool {
  name: string;
  description: string;
  input_schema: { type: string; properties: Record<string, unknown>; required?: string[] };
}

/** Resultado de escrever/editar um arquivo do projeto. */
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

/** Saída de um processo (CLI, git, npm). */
export interface Output {
  code: number;
  out: string;
  err?: string;
}

/** Resposta de postJson. */
export interface JsonResponse {
  ok: boolean;
  status: number;
  json: any;
}

/** Rotina periódica (radar, resumo etc.). */
export interface Routine {
  horas: number;
  dep: string;
  pasta: string;
  titulo: string;
  tarefa: (focusTopic?: string) => string;
  salvarRadar?: boolean;
  manual?: boolean;
}

/** Saúde de um provedor (cota, falhas). */
export interface ProviderHealth {
  bloqueadoAte?: number;
  ultimoErro?: string;
  ultimoOk?: number;
  chamadas?: number;
  falhas?: number;
  [extra: string]: unknown;
}

/** Uso medido dos cérebros, salvo em data/uso-cerebros.json. */
export interface BrainUsage {
  pedidos: any[];
  limites: Record<string, any>;
  amostras: Record<string, any>;
  /** provedor -> fim do bloqueio (epoch ms) */
  bloqueios?: Record<string, number>;
}
