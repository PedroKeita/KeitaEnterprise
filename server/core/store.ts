// Estado da "empresa": departamentos, funcionários (agentes), tarefas e conversas.
// Tudo fica salvo em data/empresa.json, então nada se perde ao reiniciar o PC.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

import type { DefaultGroup } from './types.ts';
import { DATA_DIR } from './paths.ts';
export { DATA_DIR };
export const DELIVERABLES_DIR = path.join(DATA_DIR, 'entregas');
const FILE = path.join(DATA_DIR, 'empresa.json');

export const bus = new EventEmitter();
bus.setMaxListeners(100);

export const id = (p) => `${p}_${randomUUID().slice(0, 8)}`;

export const RANKS = {
  diretora: { label: 'Diretora', icon: '👑' },
  chefe: { label: 'Chefe', icon: '⭐' },
  braco: { label: 'Braço direito', icon: '🤝' },
  agente: { label: 'Agente', icon: '🔧' },
};

// Grupos = edifícios do campus (só dados; o layout fica em src/scene/campus.ts). O Central tem andares fixos.
export const DEFAULT_GROUPS: ReadonlyArray<Readonly<DefaultGroup>> = Object.freeze([
  Object.freeze({ id: 'central', nome: 'Central', fixo: Object.freeze(['recepcao', 'dep_diretoria', 'reuniao']) }),
  Object.freeze({ id: 'vida', nome: 'Vida e Estudos' }),
  Object.freeze({ id: 'trabalho', nome: 'Trabalho e Conhecimento' }),
  Object.freeze({ id: 'qualidade', nome: 'Qualidade e Arquitetura' }),
]);
// grupo de cada departamento padrão (a ordem dentro do grupo = ordem dos andares)
const DEPT_GROUP = Object.freeze({
  diretoria: 'central',
  faculdade: 'vida', estudos: 'vida', projetos: 'vida',
  empresa: 'trabalho', docs: 'trabalho', pesquisa: 'trabalho',
  ux: 'qualidade', qa: 'qualidade', arquitetura: 'qualidade',
});
const defaultGroups = () => DEFAULT_GROUPS.map((g) => (g.fixo ? { ...g, fixo: [...g.fixo] } : { ...g }));

export function defaultStructure() {
  const d = (key, name, color, description) => ({ id: `dep_${key}`, name, color, description, grupo: DEPT_GROUP[key] ?? null });
  const r = (key, dep, name, description) => ({ id: `sala_${key}`, departmentId: `dep_${dep}`, name, description });
  const a = (key, name, role, dep, rank, personality, room = null) => ({
    id: `ag_${key}`, name, role, departmentId: `dep_${dep}`, rank, roomId: room ? `sala_${room}` : null,
    personality, model: '', status: 'livre',
  });
  return {
    grupos: defaultGroups(),
    departments: [
      d('diretoria', 'Diretoria', '#8b7cf6', 'Visão geral da vida do dono: prioridades, agenda e coordenação de todos os departamentos.'),
      d('faculdade', 'Faculdade', '#10b981', 'Faculdade ou curso: faltas, conteúdos, matérias, trabalhos, provas e prazos.'),
      d('estudos', 'Estudos', '#ec4899', 'Aprendizado contínuo: idiomas e programação.'),
      d('projetos', 'Projetos Pessoais', '#f59e0b', 'Projetos pessoais do dono, cada projeto em sua própria sala.'),
      d('empresa', 'Trabalho', '#3b82f6', 'O seu trabalho, organizado por componentes e gestão de arquivos (file management).'),
      d('docs', 'Documentação', '#64748b', 'Guarda e organiza a documentação do dono no cofre do Obsidian: busca, resume e cria notas. Também mantém as skills (procedimentos) que os agentes usam.'),
      d('ux', 'UX / Design', '#a855f7', 'Melhora a experiência de uso do Keita Enterprise e dos projetos do dono: fluxos, textos, acessibilidade e visual. Lê o código e propõe melhorias.'),
      d('qa', 'QA / Qualidade', '#ef4444', 'Procura bugs, casos de borda, riscos e falta de testes no Keita Enterprise e nos projetos do dono. Lê o código e propõe correções.'),
      d('arquitetura', 'Arquitetura', '#14b8a6', 'Planeja a arquitetura do próprio Keita Enterprise (como o prédio, o código e os sistemas devem ser organizados) antes de qualquer obra.'),
      d('pesquisa', 'Pesquisa', '#06b6d4', 'Pesquisa na internet as novidades de IA e tecnologia (gerais e específicas) para manter o dono e os outros agentes atualizados.'),
    ],
    rooms: [
      r('faltas', 'faculdade', 'Controle de Faltas', 'Acompanha presença e faltas por matéria e alerta sobre limites.'),
      r('conteudos', 'faculdade', 'Controle de Conteúdos', 'Organiza o conteúdo visto em cada aula e o que falta estudar.'),
      r('materias', 'faculdade', 'Matérias', 'Informações de cada matéria: professores, avaliações, prazos.'),
      r('espanhol', 'estudos', 'Espanhol', 'Plano de estudos, exercícios e conversação em espanhol.'),
      r('ingles', 'estudos', 'Inglês', 'Plano de estudos, exercícios e conversação em inglês.'),
      r('engsoft', 'estudos', 'Engenharia de Software', 'Conhecimentos técnicos: arquitetura, padrões, linguagens e ferramentas.'),
      r('backlog', 'projetos', 'Backlog de Projetos', 'Ideias e próximos passos dos projetos (crie uma sala por projeto).'),
      r('componentes', 'empresa', 'Componentes', 'Componentes do sistema do trabalho: documentação, demandas e manutenção.'),
      r('files', 'empresa', 'File Management', 'Gestão de arquivos do trabalho: organização, versões e entregas.'),
      r('biblioteca', 'docs', 'Biblioteca Obsidian', 'Busca, leitura e organização das notas do cofre do Obsidian.'),
      r('skills', 'docs', 'Skills', 'Procedimentos prontos (skills) que os agentes consultam para organizar tarefas e rotina do dono.'),
      r('ux_software', 'ux', 'UX do Keita Enterprise', 'Revisa a interface e o uso do próprio Keita Enterprise.'),
      r('ux_projetos', 'ux', 'UX dos Projetos', 'Revisa a experiência dos projetos do dono.'),
      r('qa_software', 'qa', 'QA do Keita Enterprise', 'Procura bugs e riscos no código do próprio Keita Enterprise.'),
      r('qa_projetos', 'qa', 'QA dos Projetos', 'Procura bugs e monta planos de teste dos projetos do dono.'),
      r('arq_campus', 'arquitetura', 'Projeto do Campus', 'Planos técnicos de como implementar o campus e as próximas mudanças de estrutura.'),
      r('radar_ia', 'pesquisa', 'Radar de IA', 'Novidades de IA: modelos, ferramentas, agentes, pesquisas e lançamentos.'),
      r('radar_tech', 'pesquisa', 'Radar de Tecnologia', 'Tecnologia em geral: linguagens, frameworks, mercado de software e segurança.'),
      r('radar_foco', 'pesquisa', 'Pesquisa Específica', 'Pesquisas sob demanda sobre um tema pedido pelo dono ou por outro departamento.'),
    ],
    agents: [
      a('ada', 'Isadora', 'Diretora geral', 'diretoria', 'diretora',
        'Estratégica, calma e decidida. Enxerga o todo, prioriza sem dó e delega para o chefe certo. Nunca faz trabalho operacional.'),
      a('clara', 'Clara', 'Chefe da Faculdade', 'faculdade', 'chefe', 'Metódica e paciente. Pensa em prazos e riscos acadêmicos.'),
      a('marina', 'Marina', 'Braço direito da faculdade', 'faculdade', 'braco', 'Organizada e minuciosa. Transforma pedidos em instruções claras e revisa tudo.'),
      a('lucas', 'Lucas', 'Agente de faltas', 'faculdade', 'agente', 'Objetivo, adora tabelas e números.', 'faltas'),
      a('julia', 'Júlia', 'Agente de conteúdos', 'faculdade', 'agente', 'Didática, resume bem e organiza tópicos.', 'conteudos'),
      a('caio', 'Caio', 'Agente de matérias', 'faculdade', 'agente', 'Prático, controla avaliações e prazos.', 'materias'),
      a('theo', 'Theo', 'Chefe de Estudos', 'estudos', 'chefe', 'Curioso e didático. Monta trilhas de aprendizado.'),
      a('sofia', 'Sofia', 'Braço direito de Estudos', 'estudos', 'braco', 'Exigente com qualidade, revisa exercícios e explicações.'),
      a('valentina', 'Valentina', 'Agente de espanhol', 'estudos', 'agente', 'Animada, fala espanhol nativo e corrige com gentileza.', 'espanhol'),
      a('oliver', 'Oliver', 'Agente de inglês', 'estudos', 'agente', 'Paciente, foca em conversação e vocabulário útil.', 'ingles'),
      a('davi', 'Davi', 'Agente de engenharia de software', 'estudos', 'agente', 'Técnico e direto, explica com exemplos de código.', 'engsoft'),
      a('rafa', 'Rafa', 'Chefe de Projetos Pessoais', 'projetos', 'chefe', 'Criativo e realista. Transforma ideias em planos executáveis.'),
      a('lara', 'Lara', 'Braço direito de Projetos', 'projetos', 'braco', 'Pragmática, quebra planos em tarefas pequenas e cobra resultados.'),
      a('nina', 'Nina', 'Agente de backlog', 'projetos', 'agente', 'Organizada, mantém listas de ideias e próximos passos.', 'backlog'),
      a('leo', 'Leo', 'Chefe do Trabalho', 'empresa', 'chefe', 'Pragmático e detalhista. Pensa em entregas, riscos e prazos.'),
      a('bia', 'Bia', 'Braço direito do Trabalho', 'empresa', 'braco', 'Comunicativa e cuidadosa. Escreve bem e revisa entregas.'),
      a('gabriel', 'Gabriel', 'Agente de componentes', 'empresa', 'agente', 'Analítico, documenta componentes com precisão.', 'componentes'),
      a('helena', 'Helena', 'Agente de file management', 'empresa', 'agente', 'Organizadíssima, padroniza nomes, pastas e versões.', 'files'),
      a('arthur', 'Arthur', 'Chefe de Documentação', 'docs', 'chefe', 'Sistemático. Gosta de notas bem ligadas e fáceis de achar.'),
      a('livia', 'Lívia', 'Braço direito de Documentação', 'docs', 'braco', 'Atenta a detalhes, resume e revisa notas.'),
      a('otto', 'Otto', 'Bibliotecário', 'docs', 'agente', 'Rápido para achar qualquer nota e citar a fonte.', 'biblioteca'),
      a('sara', 'Sara', 'Curadora de skills', 'docs', 'agente', 'Metódica. Transforma bons jeitos de fazer as coisas em passo a passo curto e reutilizável.', 'skills'),
      a('camila', 'Camila', 'Chefe de UX / Design', 'ux', 'chefe', 'Sensível ao usuário e prática. Prioriza o que tira atrito do dia a dia antes do que é só bonito.'),
      a('pietro', 'Pietro', 'Braço direito de UX', 'ux', 'braco', 'Detalhista. Cobra exemplos concretos e arquivo de origem em cada achado.'),
      a('yara', 'Yara', 'Designer de UX do Keita Enterprise', 'ux', 'agente', 'Olhar crítico para telas, textos e fluxos. Sugere mudanças pequenas e claras.', 'ux_software'),
      a('nico', 'Nico', 'Designer de UX dos projetos', 'ux', 'agente', 'Pensa na pessoa que vai usar. Aponta o que confunde e o que falta de feedback.', 'ux_projetos'),
      a('bento', 'Bento', 'Chefe de QA', 'qa', 'chefe', 'Cético por ofício. Só aceita bug com prova no código e prioriza pelo estrago que causa.'),
      a('alice', 'Alice', 'Braço direito de QA', 'qa', 'braco', 'Rigorosa. Derruba achado sem evidência e exige passo a passo para reproduzir.'),
      a('dudu', 'Dudu', 'QA do Keita Enterprise', 'qa', 'agente', 'Caça erro sem tratamento, casos de borda e risco de segurança no código.', 'qa_software'),
      a('maya', 'Maya', 'QA dos projetos', 'qa', 'agente', 'Monta cenários de teste e procura onde o projeto quebra primeiro.', 'qa_projetos'),
      { ...a('heitor', 'Heitor', 'Arquiteto do campus', 'arquitetura', 'chefe', 'Metódico e crítico. Lê o que existe antes de propor, pensa em etapas pequenas e testáveis e desconfia do próprio primeiro rascunho.', 'arq_campus'), pensarMin: 120 },
      a('vera', 'Vera', 'Chefe de Pesquisa', 'pesquisa', 'chefe', 'Curiosa e cética. Só aceita o que tem fonte e data, e separa o que é hype do que importa.'),
      a('iago', 'Iago', 'Braço direito de Pesquisa', 'pesquisa', 'braco', 'Rigoroso. Confere fontes, corta repetição e entrega um resumo que dá para ler em 2 minutos.'),
      a('ines', 'Inês', 'Pesquisadora de IA', 'pesquisa', 'agente', 'Acompanha modelos, agentes e ferramentas de IA. Direta, sem exagero.', 'radar_ia'),
      a('tomas', 'Tomás', 'Pesquisador de tecnologia', 'pesquisa', 'agente', 'Acompanha linguagens, frameworks e mercado. Prático, diz o que muda para quem programa.', 'radar_tech'),
      a('bruna', 'Bruna', 'Pesquisadora sob demanda', 'pesquisa', 'agente', 'Mergulha fundo em um tema específico e volta com comparativo e fontes.', 'radar_foco'),
    ],
  };
}

function defaultState() {
  return {
    version: 6,
    settings: {
      ownerName: 'Chefe',
      companyName: installerCompanyName() ?? 'Keita Enterprise',
      onboarded: false, // mostra o assistente de primeiro uso
      codeEditing: false, // agentes só escrevem código se o dono ligar nas configurações
      context:
        'Conte aqui quem você é: onde trabalha ou estuda, seus projetos e o que quer que a empresa faça por você. ' +
        'Esta "empresa" existe para me ajudar a organizar e executar tudo isso.',
      projetosPermitidos: [], // pastas de projetos que UX e QA podem ler (somente leitura), além do próprio Keita Enterprise
      obsidianVault: process.env.OBSIDIAN_VAULT || path.join(process.env.USERPROFILE || process.env.HOME || '', 'Documents', 'obsidian'),
    },
    ...defaultStructure(),
    tasks: [],
    chats: {},
  };
}

/** Nome que a pessoa digitou no instalador (arquivo UTF-16 gravado pelo NSIS). */
export function installerCompanyName(dir = DATA_DIR): string | null {
  try {
    const raw = fs.readFileSync(path.join(dir, 'company-name.txt'));
    const txt = raw[0] === 0xff && raw[1] === 0xfe ? raw.subarray(2).toString('utf16le') : raw.toString('utf8');
    const name = txt.replace(/[\r\n]+/g, ' ').trim().slice(0, 40);
    return name || null;
  } catch { return null; }
}

function load() {
  try {
    const s = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    // Tarefas que estavam rodando quando o servidor caiu voltam como interrompidas
    for (const t of s.tasks) if (['em_andamento', 'aguardando'].includes(t.status)) t.status = 'interrompida';
    for (const a of s.agents) a.status = 'livre';
    s.chats ??= {};
    if ((s.version ?? 1) < 2) {
      // migração para a estrutura com salas e níveis (mantém configurações, tarefas e conversas)
      const newValue = defaultState();
      Object.assign(s, defaultStructure(), { version: 2 });
      s.settings = { ...newValue.settings, ...s.settings, context: newValue.settings.context };
      const ids = new Set(s.agents.map((a) => a.id));
      for (const k of Object.keys(s.chats)) if (!ids.has(k)) delete s.chats[k];
      console.log('📦 Escritório atualizado para a estrutura com salas e níveis');
    }
    s.rooms ??= [];
    // empresas criadas antes do assistente: não mostra o primeiro uso e mantém a escrita de código como era
    s.settings.onboarded ??= true;
    s.settings.codeEditing ??= true;
    // nome da empresa escolhido no instalador (só na primeira vez; depois vale o das configurações)
    if (!s.settings.companyName) s.settings.companyName = installerCompanyName() ?? 'Keita Enterprise';
    // adiciona departamentos, salas e funcionários novos da estrutura padrão (sem mexer no que já existe)
    if ((s.version ?? 1) < 5) {
    s.version = 5;
    const fallback = defaultStructure();
    for (const k of ['departments', 'rooms', 'agents']) {
      const has = new Set(s[k].map((x) => x.id));
      const added = fallback[k].filter((x) => !has.has(x.id));
      if (added.length) { s[k].push(...added); console.log(`📦 Novidades em ${k}: ${added.map((x) => x.name).join(', ')}`); }
    }
    }
    // campus: grupos (edifícios) e grupo em cada departamento; só preenche o que está vazio, nada é apagado
    if ((s.version ?? 1) < 6) {
      s.version = 6;
      if (!Array.isArray(s.grupos) || !s.grupos.length) s.grupos = defaultGroups();
      const filled = [];
      for (const dep of s.departments) {
        if (dep.grupo) continue;
        dep.grupo = DEPT_GROUP[String(dep.id).replace(/^dep_/, '')] ?? null;
        if (dep.grupo) filled.push(dep.name);
      }
      console.log(`📦 Campus: grupos definidos para ${filled.length} departamento(s)`);
    }
    if (!Array.isArray(s.grupos) || !s.grupos.length) s.grupos = defaultGroups();
    return s;
  } catch {
    return defaultState();
  }
}

export const state = load();

let saveTimer = null;
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(state, null, 2));
    fs.renameSync(FILE + '.tmp', FILE);
  }, 200);
}

/** Avisa a interface (via SSE) que algo mudou e salva em disco. */
export function changed() {
  save();
  bus.emit('event', { type: 'state', state: publicState() });
}

/** Evento visual (fala, visita a outro agente, notificação). */
export function emit(ev) {
  bus.emit('event', ev);
}

export function publicState() {
  return {
    settings: state.settings,
    grupos: state.grupos ?? [],
    departments: state.departments,
    rooms: state.rooms,
    agents: state.agents,
    // a lista não leva log, resultado nem checkpoint (podem ser enormes e iam a cada evento);
    // o detalhe da tarefa busca tudo em GET /api/tasks/:id
    tasks: state.tasks.map(({ log, result, checkpoint, ...t }) => ({ ...t, logCount: log?.length ?? 0, temResultado: !!result })),
    reuniao: state.reuniao ?? { ativa: false, mensagens: [] },
  };
}

export const findAgent = (agentId) => state.agents.find((a) => a.id === agentId);
export const findDept = (depId) => state.departments.find((d) => d.id === depId);
export const findRoom = (roomId) => state.rooms.find((r) => r.id === roomId);

export function slug(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'geral';
}
