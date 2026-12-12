// Modelos de equipe do primeiro uso: escolhem quais departamentos (com salas e funcionários) a empresa começa tendo.
export const TEAM_TEMPLATES = Object.freeze({
  estudos: { nome: 'Estudos', deps: ['diretoria', 'faculdade', 'estudos', 'docs', 'pesquisa'] },
  software: { nome: 'Time de software', deps: ['diretoria', 'projetos', 'ux', 'qa', 'arquitetura', 'docs', 'pesquisa'] },
  conteudo: { nome: 'Conteúdo', deps: ['diretoria', 'projetos', 'docs', 'pesquisa'] },
  completa: { nome: 'Completa', deps: null },
});

interface Structure { departments: { id: string }[]; rooms: { departmentId: string }[]; agents: { id: string; departmentId: string }[] }

/** Devolve uma cópia da estrutura só com os departamentos do modelo (não altera a original). */
export function applyTemplate<T extends Structure>(structure: T, templateId: string): T {
  if (!Object.hasOwn(TEAM_TEMPLATES, templateId)) throw new Error('Modelo de equipe desconhecido.');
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
