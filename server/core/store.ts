// The "company" state: departments, employees (agents), tasks and chats.
// Everything is saved in data/empresa.json, so nothing is lost when the PC restarts.
import { capabilitiesOf, instructionsOf, CAPABILITIES } from '../team/capabilities.ts';
import { publicConnector, PRESETS } from './mcp.ts';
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
  diretora: { label: 'Director', icon: '👑' },
  chefe: { label: 'Head', icon: '⭐' },
  braco: { label: 'Right hand', icon: '🤝' },
  agente: { label: 'Agent', icon: '🔧' },
};

// Groups = campus buildings (data only; the layout lives in src/scene/campus.ts). Central has fixed floors.
export const DEFAULT_GROUPS: ReadonlyArray<Readonly<DefaultGroup>> = Object.freeze([
  Object.freeze({ id: 'central', nome: 'Central', fixo: Object.freeze(['recepcao', 'dep_diretoria', 'reuniao']) }),
  Object.freeze({ id: 'vida', nome: 'Life and Studies' }),
  Object.freeze({ id: 'trabalho', nome: 'Work and Knowledge' }),
  Object.freeze({ id: 'qualidade', nome: 'Quality and Architecture' }),
]);
// group of each default department (order inside the group = floor order)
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
      d('diretoria', 'Board', '#8b7cf6', 'Overview of the owner\'s life: priorities, schedule and coordination of every department.'),
      d('faculdade', 'College', '#10b981', 'College or course: absences, content, subjects, assignments, exams and deadlines.'),
      d('estudos', 'Studies', '#ec4899', 'Continuous learning: languages and programming.'),
      d('projetos', 'Personal Projects', '#f59e0b', 'The owner\'s personal projects, each project in its own room.'),
      d('empresa', 'Work', '#3b82f6', 'Your job, organized by components and file management.'),
      d('docs', 'Documentation', '#64748b', 'Keeps and organizes the owner\'s documentation in the Obsidian vault: searches, summarizes and creates notes. Also maintains the skills (procedures) the agents use.'),
      d('ux', 'UX / Design', '#a855f7', 'Improves the experience of Keita Enterprise and the owner\'s projects: flows, copy, accessibility and visuals. Reads the code and proposes improvements.'),
      d('qa', 'QA / Quality', '#ef4444', 'Looks for bugs, edge cases, risks and missing tests in Keita Enterprise and the owner\'s projects. Reads the code and proposes fixes.'),
      d('arquitetura', 'Architecture', '#14b8a6', 'Plans the architecture of Keita Enterprise itself (how the building, the code and the systems should be organized) before any construction.'),
      d('pesquisa', 'Research', '#06b6d4', 'Searches the web for AI and tech news (general and specific) to keep the owner and the other agents up to date.'),
    ],
    rooms: [
      r('faltas', 'faculdade', 'Attendance', 'Tracks attendance and absences per subject and warns about limits.'),
      r('conteudos', 'faculdade', 'Course Content', 'Organizes what was covered in each class and what is left to study.'),
      r('materias', 'faculdade', 'Subjects', 'Information on each subject: teachers, assessments, deadlines.'),
      r('espanhol', 'estudos', 'Spanish', 'Study plan, exercises and conversation in Spanish.'),
      r('ingles', 'estudos', 'English', 'Study plan, exercises and conversation in English.'),
      r('engsoft', 'estudos', 'Software Engineering', 'Technical knowledge: architecture, patterns, languages and tools.'),
      r('backlog', 'projetos', 'Project Backlog', 'Ideas and next steps for the projects (create one room per project).'),
      r('componentes', 'empresa', 'Components', 'Components of the work system: documentation, requests and maintenance.'),
      r('files', 'empresa', 'File Management', 'Work file management: organization, versions and deliveries.'),
      r('biblioteca', 'docs', 'Obsidian Library', 'Searching, reading and organizing the notes in the Obsidian vault.'),
      r('skills', 'docs', 'Skills', 'Ready-made procedures (skills) the agents look up to organize the owner\'s tasks and routine.'),
      r('ux_software', 'ux', 'Keita Enterprise UX', 'Reviews the interface and use of Keita Enterprise itself.'),
      r('ux_projetos', 'ux', 'Projects UX', 'Reviews the experience of the owner\'s projects.'),
      r('qa_software', 'qa', 'Keita Enterprise QA', 'Looks for bugs and risks in Keita Enterprise\'s own code.'),
      r('qa_projetos', 'qa', 'Projects QA', 'Looks for bugs and builds test plans for the owner\'s projects.'),
      r('arq_campus', 'arquitetura', 'Campus Project', 'Technical plans for building the campus and the next structural changes.'),
      r('radar_ia', 'pesquisa', 'AI Radar', 'AI news: models, tools, agents, research and launches.'),
      r('radar_tech', 'pesquisa', 'Tech Radar', 'Tech in general: languages, frameworks, the software market and security.'),
      r('radar_foco', 'pesquisa', 'Focused Research', 'On-demand research on a topic requested by the owner or another department.'),
    ],
    agents: [
      a('ada', 'Isadora', 'Managing director', 'diretoria', 'diretora',
        'Strategic, calm and decisive. Sees the big picture, prioritizes ruthlessly and delegates to the right head. Never does operational work.'),
      a('clara', 'Clara', 'Head of College', 'faculdade', 'chefe', 'Methodical and patient. Thinks about deadlines and academic risks.'),
      a('marina', 'Marina', 'College right hand', 'faculdade', 'braco', 'Organized and thorough. Turns requests into clear instructions and reviews everything.'),
      a('lucas', 'Lucas', 'Attendance agent', 'faculdade', 'agente', 'Objective, loves tables and numbers.', 'faltas'),
      a('julia', 'Júlia', 'Content agent', 'faculdade', 'agente', 'A good teacher, summarizes well and organizes topics.', 'conteudos'),
      a('caio', 'Caio', 'Subjects agent', 'faculdade', 'agente', 'Practical, keeps track of assessments and deadlines.', 'materias'),
      a('theo', 'Theo', 'Head of Studies', 'estudos', 'chefe', 'Curious and a good teacher. Builds learning paths.'),
      a('sofia', 'Sofia', 'Studies right hand', 'estudos', 'braco', 'Demanding about quality, reviews exercises and explanations.'),
      a('valentina', 'Valentina', 'Spanish agent', 'estudos', 'agente', 'Cheerful, a native Spanish speaker who corrects kindly.', 'espanhol'),
      a('oliver', 'Oliver', 'English agent', 'estudos', 'agente', 'Patient, focuses on conversation and useful vocabulary.', 'ingles'),
      a('davi', 'Davi', 'Software engineering agent', 'estudos', 'agente', 'Technical and direct, explains with code examples.', 'engsoft'),
      a('rafa', 'Rafa', 'Head of Personal Projects', 'projetos', 'chefe', 'Creative and realistic. Turns ideas into workable plans.'),
      a('lara', 'Lara', 'Projects right hand', 'projetos', 'braco', 'Pragmatic, breaks plans into small tasks and follows up on results.'),
      a('nina', 'Nina', 'Backlog agent', 'projetos', 'agente', 'Organized, keeps lists of ideas and next steps.', 'backlog'),
      a('leo', 'Leo', 'Head of Work', 'empresa', 'chefe', 'Pragmatic and detail-oriented. Thinks about deliveries, risks and deadlines.'),
      a('bia', 'Bia', 'Work right hand', 'empresa', 'braco', 'Communicative and careful. Writes well and reviews deliverables.'),
      a('gabriel', 'Gabriel', 'Components agent', 'empresa', 'agente', 'Analytical, documents components precisely.', 'componentes'),
      a('helena', 'Helena', 'File management agent', 'empresa', 'agente', 'Extremely organized, standardizes names, folders and versions.', 'files'),
      a('arthur', 'Arthur', 'Head of Documentation', 'docs', 'chefe', 'Systematic. Likes well-linked notes that are easy to find.'),
      a('livia', 'Lívia', 'Documentation right hand', 'docs', 'braco', 'Detail-minded, summarizes and reviews notes.'),
      a('otto', 'Otto', 'Librarian', 'docs', 'agente', 'Quick to find any note and cite the source.', 'biblioteca'),
      a('sara', 'Sara', 'Skills curator', 'docs', 'agente', 'Methodical. Turns good ways of doing things into short, reusable step-by-step guides.', 'skills'),
      a('camila', 'Camila', 'Head of UX / Design', 'ux', 'chefe', 'User-minded and practical. Puts removing everyday friction before what is merely pretty.'),
      a('pietro', 'Pietro', 'UX right hand', 'ux', 'braco', 'Detail-oriented. Asks for concrete examples and the source file in every finding.'),
      a('yara', 'Yara', 'Keita Enterprise UX designer', 'ux', 'agente', 'A critical eye for screens, copy and flows. Suggests small, clear changes.', 'ux_software'),
      a('nico', 'Nico', 'Projects UX designer', 'ux', 'agente', 'Thinks about the person who will use it. Points out what is confusing and where feedback is missing.', 'ux_projetos'),
      a('bento', 'Bento', 'Head of QA', 'qa', 'chefe', 'Skeptical by trade. Only accepts a bug with proof in the code and prioritizes by the damage it does.'),
      a('alice', 'Alice', 'QA right hand', 'qa', 'braco', 'Rigorous. Rejects findings without evidence and demands steps to reproduce.'),
      a('dudu', 'Dudu', 'Keita Enterprise QA', 'qa', 'agente', 'Hunts unhandled errors, edge cases and security risks in the code.', 'qa_software'),
      a('maya', 'Maya', 'Projects QA', 'qa', 'agente', 'Builds test scenarios and looks for where the project breaks first.', 'qa_projetos'),
      { ...a('heitor', 'Heitor', 'Campus architect', 'arquitetura', 'chefe', 'Methodical and critical. Reads what exists before proposing, thinks in small testable steps and distrusts his own first draft.', 'arq_campus'), pensarMin: 120 },
      a('vera', 'Vera', 'Head of Research', 'pesquisa', 'chefe', 'Curious and skeptical. Only accepts what has a source and a date, and separates hype from what matters.'),
      a('iago', 'Iago', 'Research right hand', 'pesquisa', 'braco', 'Rigorous. Checks sources, cuts repetition and delivers a summary you can read in 2 minutes.'),
      a('ines', 'Inês', 'AI researcher', 'pesquisa', 'agente', 'Follows AI models, agents and tools. Direct, no exaggeration.', 'radar_ia'),
      a('tomas', 'Tomás', 'Tech researcher', 'pesquisa', 'agente', 'Follows languages, frameworks and the market. Practical, says what changes for programmers.', 'radar_tech'),
      a('bruna', 'Bruna', 'On-demand researcher', 'pesquisa', 'agente', 'Dives deep into a specific topic and comes back with a comparison and sources.', 'radar_foco'),
    ],
  };
}

function defaultState() {
  return {
    version: 6,
    settings: {
      ownerName: 'Boss',
      companyName: installerCompanyName() ?? 'Keita Enterprise',
      onboarded: false, // shows the first-run wizard
      codeEditing: false, // agents only write code if the owner turns it on in settings
      context:
        'Tell us here who you are: where you work or study, your projects and what you want the company to do for you. ' +
        'This "company" exists to help me organize and get all of that done.',
      projetosPermitidos: [], // project folders UX and QA can read (read-only), besides Keita Enterprise itself
      obsidianVault: process.env.OBSIDIAN_VAULT || '', // empty until the owner sets the vault in settings
    },
    ...defaultStructure(),
    tasks: [],
    chats: {},
  };
}

/** Name the person typed in the installer (UTF-16 file written by NSIS). */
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
    // Tasks that were running when the server went down come back as interrupted
    for (const t of s.tasks) if (['em_andamento', 'aguardando'].includes(t.status)) t.status = 'interrompida';
    for (const t of s.tasks) delete t.pausar; // a pause request does not survive a restart (the task already stopped)
    for (const a of s.agents) a.status = 'livre';
    s.chats ??= {};
    if ((s.version ?? 1) < 2) {
      // migration to the structure with rooms and levels (keeps settings, tasks and chats)
      const newValue = defaultState();
      Object.assign(s, defaultStructure(), { version: 2 });
      s.settings = { ...newValue.settings, ...s.settings, context: newValue.settings.context };
      const ids = new Set(s.agents.map((a) => a.id));
      for (const k of Object.keys(s.chats)) if (!ids.has(k)) delete s.chats[k];
      console.log('📦 Office updated to the structure with rooms and levels');
    }
    s.rooms ??= [];
    // companies created before the wizard: skip the first run and keep code writing as it was
    s.settings.onboarded ??= true;
    s.settings.codeEditing ??= true;
    // company name chosen in the installer (only the first time; after that, settings win)
    if (!s.settings.companyName) s.settings.companyName = installerCompanyName() ?? 'Keita Enterprise';
    // adds new departments, rooms and employees from the default structure (without touching what exists)
    if ((s.version ?? 1) < 5) {
    s.version = 5;
    const fallback = defaultStructure();
    for (const k of ['departments', 'rooms', 'agents']) {
      const has = new Set(s[k].map((x) => x.id));
      const added = fallback[k].filter((x) => !has.has(x.id));
      if (added.length) { s[k].push(...added); console.log(`📦 New in ${k}: ${added.map((x) => x.name).join(', ')}`); }
    }
    }
    // campus: groups (buildings) and each department's group; only fills what is empty, nothing is deleted
    if ((s.version ?? 1) < 6) {
      s.version = 6;
      if (!Array.isArray(s.grupos) || !s.grupos.length) s.grupos = defaultGroups();
      const filled = [];
      for (const dep of s.departments) {
        if (dep.grupo) continue;
        dep.grupo = DEPT_GROUP[String(dep.id).replace(/^dep_/, '')] ?? null;
        if (dep.grupo) filled.push(dep.name);
      }
      console.log(`📦 Campus: groups set for ${filled.length} department(s)`);
    }
    if (!Array.isArray(s.grupos) || !s.grupos.length) s.grupos = defaultGroups();
    if (!Array.isArray(s.connectors)) s.connectors = []; // V2 / H9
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

/** Tells the UI (via SSE) that something changed and saves to disk. */
export function changed() {
  save();
  bus.emit('event', { type: 'state', state: publicState() });
}

/** Visual event (speech, visit to another agent, notification). */
export function emit(ev) {
  bus.emit('event', ev);
}

export function publicState() {
  return {
    settings: state.settings,
    grupos: state.grupos ?? [],
    // effective capabilities and instructions (seed departments keep their v1 powers until edited)
    departments: state.departments.map((d) => ({ ...d, capabilities: capabilitiesOf(d, state.settings), instructions: instructionsOf(d), connectors: d.connectors ?? [] })),
    capabilityList: CAPABILITIES,
    connectors: (state.connectors ?? []).map(publicConnector),
    connectorPresets: Object.entries(PRESETS).map(([id, p]) => ({ id, name: p.name, kind: p.kind, hint: p.hint, capability: p.capability ?? null })),
    rooms: state.rooms,
    agents: state.agents,
    // the list carries no log, result or checkpoint (they can be huge and went out on every event);
    // the task detail fetches everything from GET /api/tasks/:id
    // the decision draft and the previous deliverable of change requests also stay in the detail only
    tasks: state.tasks.map(({ log, result, checkpoint, ...t }) => ({
      ...t, logCount: log?.length ?? 0, lastLogAt: log?.at(-1)?.at ?? null, temResultado: !!result,
      ...(t.status === 'erro' && result && { erroResumo: String(result).replace(/^(Erro|Error):\s*/, '').split('\n')[0].slice(0, 200) }),
      ...(t.decisao && { decisao: { ...t.decisao, rascunho: undefined } }),
      ...(t.ajustes && { ajustes: t.ajustes.map(({ texto, em }) => ({ texto, em })) }),
    })),
    reuniao: state.reuniao ?? { ativa: false, mensagens: [] },
  };
}

export const findAgent = (agentId) => state.agents.find((a) => a.id === agentId);
export const findDept = (depId) => state.departments.find((d) => d.id === depId);
export const findRoom = (roomId) => state.rooms.find((r) => r.id === roomId);

export function slug(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'general';
}
