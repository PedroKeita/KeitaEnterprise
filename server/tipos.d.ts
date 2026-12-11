// Formatos centrais do Keita Enterprise. Usados por JSDoc nos .js (// @ts-check) e, depois, pelos .ts.

export type ModoTarefa = 'urgente' | 'normal' | 'prazo';
export type StatusTarefa = 'pendente' | 'rodando' | 'concluida' | 'falhou' | string;

export interface Agente {
  id: string;
  name: string;
  departmentId: string;
  role?: string;
  model?: string;
  [extra: string]: unknown;
}

export interface Tarefa {
  id: string;
  agentId: string;
  title: string;
  description: string;
  parentId: string | null;
  createdBy: string;
  modo: ModoTarefa;
  prazo: number | null;
  model: string;
  status: StatusTarefa;
  [extra: string]: unknown;
}

export interface NovaTarefa {
  agentId: string;
  title: string;
  description: string;
  parentId?: string | null;
  createdBy?: string;
  modo?: ModoTarefa | string;
  prazo?: number | null;
  model?: string;
}

/** Ferramenta oferecida ao modelo (formato de tool use). */
export interface Ferramenta {
  name: string;
  description: string;
  input_schema: { type: string; properties: Record<string, unknown>; required?: string[] };
}

/** Resultado de escrever/editar um arquivo do projeto. */
export interface Gravacao {
  rel: string;
  existia: boolean;
  linhas: number;
  git: string;
  aviso: string;
}

export interface GrupoPadrao {
  id: string;
  nome: string;
  fixo?: readonly string[];
}
