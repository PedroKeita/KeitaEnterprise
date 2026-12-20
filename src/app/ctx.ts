import { loadPrefs } from '../ui/prefs.ts';

/** Estado público que o servidor manda (GET /api/state e eventos SSE). */
export interface AppState {
  departments: any[];
  rooms: any[];
  agents: any[];
  tasks: any[];
  settings: Record<string, any>;
  grupos?: any[];
  reuniao?: any;
}
/** Cérebros disponíveis (GET /api/models). */
export interface Models {
  providers: Record<string, any>;
  options: any[];
  brains: Record<string, any>;
  cerebros?: any[];
}

/** Estado compartilhado da interface: o que o servidor mandou e o que o usuário escolheu. */
export const ctx = {
  state: { departments: [], rooms: [], agents: [], tasks: [], settings: {} } as AppState,
  models: { providers: { ollama: {}, gemini: {} }, options: [], brains: {} } as Models,
  prefs: loadPrefs(),
  selectedAgent: null as string | null,
  meetingOpen: false,
};

export const dept = (id) => ctx.state.departments.find((d) => d.id === id);
export const agent = (id) => ctx.state.agents.find((a) => a.id === id);
export const room = (id) => (ctx.state.rooms ?? []).find((r) => r.id === id);
