import { loadPrefs } from '../ui/prefs.ts';

/** Public state the server sends (GET /api/state and SSE events). */
export interface AppState {
  departments: any[];
  rooms: any[];
  agents: any[];
  tasks: any[];
  settings: Record<string, any>;
  grupos?: any[];
  reuniao?: any;
  /** V2 / H7 and H9 */
  capabilityList?: { id: string; label: string; hint: string }[];
  connectors?: any[];
  connectorPresets?: any[];
}
/** Available brains (GET /api/models). */
export interface Models {
  providers: Record<string, any>;
  options: any[];
  brains: Record<string, any>;
  cerebros?: any[];
}

/** Shared UI state: what the server sent and what the user chose. */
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
