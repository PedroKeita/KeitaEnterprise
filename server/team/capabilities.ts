// Department capabilities (V2 / H7): what a department can do is data the owner ticks on the Team screen,
// not code tied to department ids. The seed departments keep their old powers as defaults.
// Pure apart from reading the department and settings passed in.

export type Capability = 'web' | 'read_code' | 'write_code' | 'notes' | 'skills' | 'diagrams';

export const CAPABILITIES: { id: Capability; label: string; hint: string }[] = [
  { id: 'web', label: 'Search the web', hint: 'Web search with sources (needs Claude).' },
  { id: 'read_code', label: 'Read project code', hint: 'Read-only access to the allowed projects.' },
  { id: 'write_code', label: 'Write code', hint: 'Edits project files with checks and a commit per change. Also needs "Agents can edit code" in Settings.' },
  { id: 'notes', label: 'Save notes', hint: 'Creates notes in the notes folder (local, or your Obsidian vault).' },
  { id: 'skills', label: 'Create skills', hint: 'Writes new step-by-step procedures for the whole team.' },
  { id: 'diagrams', label: 'Draw diagrams', hint: 'Turns on the diagram connector (LousIA) for this department.' },
];
const KNOWN = new Set(CAPABILITIES.map((c) => c.id));

/** Powers the seed departments had in v1 (they become the defaults until the owner edits them). */
export const DEFAULT_CAPABILITIES: Record<string, Capability[]> = {
  dep_pesquisa: ['web'],
  dep_docs: ['notes', 'skills'],
  dep_ux: ['read_code'],
  dep_qa: ['read_code'],
  dep_arquitetura: ['read_code', 'write_code', 'diagrams'],
  dep_projetos: ['write_code'],
};

/** Cleans what comes from the screen: known ids only, no repeats. */
export function cleanCapabilities(list: unknown): Capability[] {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(String).filter((c) => KNOWN.has(c as Capability)))] as Capability[];
}

/**
 * The department's capabilities. `dept.capabilities` wins once set; before that, the v1 defaults.
 * `settings.escritoresCodigo` (the v1 list of code writers) still adds or removes "write_code" when present.
 */
export function capabilitiesOf(dept: any, settings: any = {}): Capability[] {
  if (!dept) return [];
  const caps = new Set<Capability>(Array.isArray(dept.capabilities) ? cleanCapabilities(dept.capabilities) : DEFAULT_CAPABILITIES[dept.id] ?? []);
  if (!Array.isArray(dept.capabilities) && Array.isArray(settings?.escritoresCodigo)) {
    if (settings.escritoresCodigo.includes(dept.id)) caps.add('write_code');
    else caps.delete('write_code');
  }
  return [...caps];
}

export const hasCapability = (dept: any, cap: Capability, settings: any = {}) => capabilitiesOf(dept, settings).includes(cap);

/** Reading code comes with writing it. */
export const canReadCode = (dept: any, settings: any = {}) => hasCapability(dept, 'read_code', settings) || hasCapability(dept, 'write_code', settings);

// ---------- department instructions ----------
export const ARCHITECTURE_RULES = `You plan BEFORE any build. Read the real code and specs with listar_projeto and ler_projeto (to plan you only read; when the task asks you to IMPLEMENT and you have the code tools, then you write) and plan on top of what exists, citing real files, functions and constants. Do not invent functions. Split the work into small steps, each with a testable acceptance criterion, point out risks and say what still needs to be decided by the owner. Distrust your first draft: review it before delivering.`;
export const UX_RULES = `You improve the user experience of Keita Enterprise itself and of the owner's projects. Read the real code with listar_projeto and ler_projeto (you do NOT change files). Evaluate flows, text clarity, accessibility, visual consistency, user feedback and error/loading states. For each finding deliver: the problem, where it is (file), why it matters, the concrete suggestion, effort (S/M/L) and priority (high/medium/low). Do not claim anything about a file you have not read.`;
export const QA_RULES = `You find flaws in Keita Enterprise itself and in the owner's projects. Read the real code with listar_projeto and ler_projeto (you do NOT change files). Look for likely bugs, edge cases, missing error handling, race conditions, basic security risks and missing tests. For each finding deliver: where (file and snippet), how to reproduce, severity (critical/high/medium/low), suggested fix and a test that would catch it. Do not claim anything about a file you have not read and say when something is only a suspicion.`;
export const RESEARCH_RULES = `Cover the general and the specific, always with date and source, separate confirmed fact from rumor and NEVER invent. At the end, say what this means in practice for the owner and what you RECOMMEND they do (study, try, adopt or ignore).`;

export const DEFAULT_INSTRUCTIONS: Record<string, string> = {
  dep_ux: UX_RULES,
  dep_qa: QA_RULES,
  dep_arquitetura: ARCHITECTURE_RULES,
  dep_pesquisa: RESEARCH_RULES,
};

export const MAX_INSTRUCTIONS = 4000;

/** Free-text "Department instructions" (owner's text, or the v1 rules of the seed departments). */
export function instructionsOf(dept: any): string {
  if (!dept) return '';
  if (typeof dept.instructions === 'string') return dept.instructions.slice(0, MAX_INSTRUCTIONS);
  return DEFAULT_INSTRUCTIONS[dept.id] ?? '';
}
