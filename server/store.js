// Estado da "empresa": departamentos, funcionários (agentes), tarefas e conversas.
// Tudo fica salvo em data/empresa.json, então nada se perde ao reiniciar o PC.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

export const DATA_DIR = path.resolve('data');
export const ENTREGAS_DIR = path.join(DATA_DIR, 'entregas');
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

function defaultStructure() {
  const d = (key, name, color, description) => ({ id: `dep_${key}`, name, color, description });
  const r = (key, dep, name, description) => ({ id: `sala_${key}`, departmentId: `dep_${dep}`, name, description });
  const a = (key, name, role, dep, rank, personality, room = null) => ({
    id: `ag_${key}`, name, role, departmentId: `dep_${dep}`, rank, roomId: room ? `sala_${room}` : null,
    personality, model: '', status: 'livre',
  });
  return {
    departments: [
      d('diretoria', 'Diretoria', '#8b7cf6', 'Visão geral da vida do dono: prioridades, agenda e coordenação de todos os departamentos.'),
      d('faculdade', 'Universidade X', '#10b981', 'Faculdade na Universidade X: faltas, conteúdos, matérias, trabalhos, provas e prazos.'),
      d('estudos', 'Estudos', '#ec4899', 'Aprendizado contínuo: idiomas e programação.'),
      d('projetos', 'Projetos Pessoais', '#f59e0b', 'Projetos pessoais do dono, cada projeto em sua própria sala.'),
      d('empresa', 'Empresa X', '#3b82f6', 'Trabalho na Empresa X, organizado por componentes e gestão de arquivos (file management).'),
      d('docs', 'Documentação', '#64748b', 'Guarda e organiza a documentação do dono no cofre do Obsidian: busca, resume e cria notas.'),
    ],
    rooms: [
      r('faltas', 'faculdade', 'Controle de Faltas', 'Acompanha presença e faltas por matéria e alerta sobre limites.'),
      r('conteudos', 'faculdade', 'Controle de Conteúdos', 'Organiza o conteúdo visto em cada aula e o que falta estudar.'),
      r('materias', 'faculdade', 'Matérias', 'Informações de cada matéria: professores, avaliações, prazos.'),
      r('espanhol', 'estudos', 'Espanhol', 'Plano de estudos, exercícios e conversação em espanhol.'),
      r('ingles', 'estudos', 'Inglês', 'Plano de estudos, exercícios e conversação em inglês.'),
      r('engsoft', 'estudos', 'Engenharia de Software', 'Conhecimentos técnicos: arquitetura, padrões, linguagens e ferramentas.'),
      r('backlog', 'projetos', 'Backlog de Projetos', 'Ideias e próximos passos dos projetos (crie uma sala por projeto).'),
      r('componentes', 'empresa', 'Componentes', 'Componentes do sistema da Empresa X: documentação, demandas e manutenção.'),
      r('files', 'empresa', 'File Management', 'Gestão de arquivos da Empresa X: organização, versões e entregas.'),
      r('biblioteca', 'docs', 'Biblioteca Obsidian', 'Busca, leitura e organização das notas do cofre do Obsidian.'),
    ],
    agents: [
      a('ada', 'Isadora', 'Diretora geral', 'diretoria', 'diretora',
        'Estratégica, calma e decidida. Enxerga o todo, prioriza sem dó e delega para o chefe certo. Nunca faz trabalho operacional.'),
      a('clara', 'Clara', 'Chefe da Universidade X', 'faculdade', 'chefe', 'Metódica e paciente. Pensa em prazos e riscos acadêmicos.'),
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
      a('leo', 'Leo', 'Chefe da Empresa X', 'empresa', 'chefe', 'Pragmático e detalhista. Pensa em entregas, riscos e prazos.'),
      a('bia', 'Bia', 'Braço direito da Empresa X', 'empresa', 'braco', 'Comunicativa e cuidadosa. Escreve bem e revisa entregas.'),
      a('gabriel', 'Gabriel', 'Agente de componentes', 'empresa', 'agente', 'Analítico, documenta componentes com precisão.', 'componentes'),
      a('helena', 'Helena', 'Agente de file management', 'empresa', 'agente', 'Organizadíssima, padroniza nomes, pastas e versões.', 'files'),
      a('arthur', 'Arthur', 'Chefe de Documentação', 'docs', 'chefe', 'Sistemático. Gosta de notas bem ligadas e fáceis de achar.'),
      a('livia', 'Lívia', 'Braço direito de Documentação', 'docs', 'braco', 'Atenta a detalhes, resume e revisa notas.'),
      a('otto', 'Otto', 'Bibliotecário', 'docs', 'agente', 'Rápido para achar qualquer nota e citar a fonte.', 'biblioteca'),
    ],
  };
}

function defaultState() {
  return {
    version: 2,
    settings: {
      ownerName: 'Chefe',
      context:
        'Eu trabalho na Empresa X, faço faculdade na Universidade X, tenho projetos pessoais e estudo idiomas e programação. ' +
        'Esta "empresa" existe para me ajudar a organizar e executar tudo isso.',
      obsidianVault: process.env.OBSIDIAN_VAULT || path.join(process.env.USERPROFILE || process.env.HOME || '', 'Documents', 'obsidian'),
    },
    ...defaultStructure(),
    tasks: [],
    chats: {},
  };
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
      const novo = defaultState();
      Object.assign(s, defaultStructure(), { version: 2 });
      s.settings = { ...novo.settings, ...s.settings, context: novo.settings.context };
      const ids = new Set(s.agents.map((a) => a.id));
      for (const k of Object.keys(s.chats)) if (!ids.has(k)) delete s.chats[k];
      console.log('📦 Escritório atualizado para a estrutura com salas e níveis');
    }
    s.rooms ??= [];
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
    departments: state.departments,
    rooms: state.rooms,
    agents: state.agents,
    tasks: state.tasks.map(({ log, ...t }) => ({ ...t, logCount: log?.length ?? 0 })),
  };
}

export const findAgent = (agentId) => state.agents.find((a) => a.id === agentId);
export const findDept = (depId) => state.departments.find((d) => d.id === depId);
export const findRoom = (roomId) => state.rooms.find((r) => r.id === roomId);

export function slug(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'geral';
}
