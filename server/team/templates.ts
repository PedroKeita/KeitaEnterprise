// First-run team templates: pick which departments (with rooms and employees) the company starts with.
export const TEAM_TEMPLATES = Object.freeze({
  estudos: { nome: 'Studies', deps: ['diretoria', 'faculdade', 'estudos', 'docs', 'pesquisa'] },
  software: { nome: 'Software team', deps: ['diretoria', 'projetos', 'ux', 'qa', 'arquitetura', 'docs', 'pesquisa'] },
  conteudo: { nome: 'Content', deps: ['diretoria', 'projetos', 'docs', 'pesquisa'] },
  completa: { nome: 'Complete', deps: null },
});

interface Structure { departments: { id: string }[]; rooms: { departmentId: string }[]; agents: { id: string; departmentId: string }[] }

/** Returns a copy of the structure with only the template departments (does not change the original). */
export function applyTemplate<T extends Structure>(structure: T, templateId: string): T {
  if (!Object.hasOwn(TEAM_TEMPLATES, templateId)) throw new Error('Unknown team template.');
  const deps = TEAM_TEMPLATES[templateId].deps;
  if (!deps) return structure;
  const keep = new Set(deps.map((d) => `dep_${d}`));
  return {
    ...structure,
    departments: structure.departments.filter((d) => keep.has(d.id)),
    rooms: structure.rooms.filter((r) => keep.has(r.departmentId)),
    agents: structure.agents.filter((a) => keep.has(a.departmentId)),
  };
}
