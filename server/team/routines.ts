// Routines (Figma W26, W39): ready-made ones (AI radar, Backup, Week planning), the owner's own, and Keita's
// internal UX and QA reviews. Each runs on its schedule, even when nobody is looking, and from Run now.
import fs from 'node:fs';
import path from 'node:path';
import {
  state, changed, emit, id, findAgent, findDept, findRoom, slug, DELIVERABLES_DIR, RANKS,
} from '../core/store.ts';
import { resolveModel, llmLoop, providers, GEMINI_RIGHT_HAND } from '../ai/providers.ts';
import { seedSkills, readSkill, writeSkill, skillsSummary } from './skills.ts';
import { listProject, readProject, searchProject, projectRoots } from '../code/projects.ts';
import { escapeRegex } from '../core/validation.ts';
import { writeProjectFile, editFile, verifyProject, canWrite } from '../code/writer.ts';
import type { Tool, Routine } from '../core/types.ts';
import { rankOf } from './hierarchy.ts';
import { saveDeliverable, vault, OBS_FOLDER } from './documents.ts';
import { createTask, runTask } from './agents.ts';
import { DATA_DIR } from '../core/paths.ts';
import { nextRun, agendaText, validAgenda, type Agenda } from './schedule.ts';

// ---------- ROUTINES: radar (Research) and UX and QA reviews ----------
// They run on their own from time to time and also from the buttons. Each one asks the department chief for the work
// (who delegates to the team), stores the result in Deliverables and in Obsidian and notifies the owner.
export const RADAR_FILE = path.join(path.dirname(DELIVERABLES_DIR), 'radar.md');
export const ROUTINES_FILE = path.join(path.dirname(DELIVERABLES_DIR), 'rotinas.json');
export const inProgress = new Set();

export const loadRoutines = () => {
  try { return JSON.parse(fs.readFileSync(ROUTINES_FILE, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return {};
    // QA: a corrupted file must not silently trigger all the paid routines again
    console.error(`[routines] ${ROUTINES_FILE} unreadable (${e.message}); kept a .bak copy and the routines are marked as done now`);
    try { fs.copyFileSync(ROUTINES_FILE, ROUTINES_FILE + '.bak'); } catch { /* no copy */ }
    const now = Object.fromEntries(Object.keys(ROUTINES).map((k) => [k, Date.now()]));
    saveRoutines(now);
    return now;
  }
};
export function saveRoutines(r) {
  fs.mkdirSync(path.dirname(ROUTINES_FILE), { recursive: true });
  fs.writeFileSync(ROUTINES_FILE + '.tmp', JSON.stringify(r));
  fs.renameSync(ROUTINES_FILE + '.tmp', ROUTINES_FILE);
}
export const markRoutine = (apiKey) => {
  const r = loadRoutines();
  r[apiKey] = Date.now();
  saveRoutines(r);
};

export function readRadar() {
  try { return { texto: fs.readFileSync(RADAR_FILE, 'utf8'), em: fs.statSync(RADAR_FILE).mtimeMs }; } catch { return null; }
}

/** Short summary of the latest news, which goes into everyone prompt so they stay up to date. */
export function radarText() {
  const r = readRadar();
  if (!r) return '';
  const data = new Date(r.em).toLocaleDateString('en-US');
  return `AI and tech radar (updated on ${data} by the Research department; use it as current context):\n${r.texto.slice(0, 1500)}`;
}

export function radarInfo() {
  const r = readRadar();
  return { rodando: inProgress.has('radar'), atualizadoEm: r?.em ?? null, texto: r?.texto ?? '' };
}

export const todayStr = () => new Date().toISOString().slice(0, 10);

/** Saves the report in Deliverables and, if there is a vault, also in Obsidian (folder "Escritório IA/<folder>"). */
export function storeReport(leader, folder, heading, textValue) {
  const fileName = `${slug(heading)}-${todayStr()}.md`;
  const reportBody = `# ${heading} (${todayStr()})\n\n${textValue}\n`;
  const rel = saveDeliverable(leader, fileName, reportBody);
  try {
    const v = vault();
    if (v && fs.existsSync(v)) {
      const full = path.join(v, OBS_FOLDER, folder, `${heading} ${todayStr()}.md`);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, reportBody, 'utf8');
    }
  } catch (e) { console.error('Obsidian:', e.message); }
  return rel;
}

export const ROUTINES: Record<string, Routine> = {
  radar: {
    horas: 24, dep: 'dep_pesquisa', pasta: 'Research', titulo: 'AI radar', descricao: 'Searches the web for AI news that affects you', icone: 'globe', agenda: { repete: 'dia', hora: '08:00' },
    tarefa: (focusTopic) => `Build the radar of the latest news and say what I RECOMMEND to the owner. Use web search (WebSearch/WebFetch).
Delegate in ONE batch: Inês researches AI (models, agents, tools, research, launches) and Tomás researches technology in general (languages, frameworks, software market, security)${focusTopic ? `; Bruna researches in depth: ${focusTopic}` : ''}.
Ask each one for 3 to 5 items from the last 30 days, each with a date, a source (outlet and link) and one sentence on what changes in practice. Reject any item without a date or source.
Deliver in Markdown, in this order:
1. "## AI radar" and "## Tech radar": short bullet points with date and source.
2. "## Specific to you": what relates to the owner work, studies and projects (see the company context).
3. "## What I recommend": 3 to 5 CONCRETE recommendations, each with: what to do (study, try, adopt or ignore), why and how long it takes.
If the research fails and there are no verified items, answer ONLY "FAILED: " and the reason. Owner context: ${state.settings.context}`,
    salvarRadar: true,
  },
  backup: {
    horas: 24, dep: '', pasta: 'Backup', titulo: 'Backup', descricao: 'Copies tasks, notes and settings', icone: 'database', agenda: { repete: 'dia', hora: '23:00' }, quem: 'diretora',
    tarefa: () => '', local: () => backupNow(),
  },
  semana: {
    horas: 24 * 7, dep: '', pasta: 'Planning', titulo: 'Week planning', descricao: 'Suggests priorities from open tasks', icone: 'calendar', agenda: { repete: 'semana', dia: 1, hora: '07:30' }, quem: 'diretora',
    tarefa: () => {
      const open = state.tasks.filter((t) => !t.parentId && ['pendente', 'em_andamento', 'aguardando', 'precisa_dono', 'pausada', 'erro'].includes(t.status));
      const list = open.slice(0, 40).map((t) => `- [${t.status}] ${t.title}${t.prazo ? ` (due ${new Date(t.prazo).toISOString().slice(0, 10)})` : ''} · ${findAgent(t.agentId)?.name ?? '?'}`).join('\n') || '- (no open tasks)';
      return `Plan the owner's week. These are the open tasks:\n${list}\n\nDeliver in Markdown: "## This week" (the 3 to 5 priorities, each with why and who does it), "## Can wait" and "## Blocked" (what needs the owner, and the question to answer). Be short and concrete; do not create tasks. Owner context: ${state.settings.context}`;
    },
  },
  ux: {
    horas: 24 * 7, interno: true, dep: 'dep_ux', pasta: 'UX', titulo: 'UX review',
    tarefa: (focusArg) => `Do the UX review. Delegate in ONE batch: Yara reviews the interface of Keita Enterprise itself (index.html, src/main.ts, src/style.css, src/ui/ and src/scene/) and Nico reviews the experience of the owner allowed projects (listar_projeto without a path shows the roots; if there is only Keita Enterprise, also review the end-to-end usage flow: chat, meeting, tasks, deliverables)${focusArg ? `. Requested focus: ${focusArg}` : ''}.
Ask for real findings, coming from the code that was read. Consolidate in Markdown: "## Summary" (3 lines), "## Prioritized improvements" (table: priority, problem, file, suggestion, effort) and "## Do first" (the best 3). At most 12 findings.`,
  },
  arquiteto: {
    horas: 0, manual: true, interno: true, dep: 'dep_arquitetura', pasta: 'Architecture', titulo: 'Campus technical plan',
    tarefa: (focusArg) => `Plan the campus implementation described in docs/campus-spec.md. Read that file FIRST and then the real code (src/scene/office.ts in full, and src/main.ts, src/style.css and server/core/store.ts where needed) with listar_projeto and ler_projeto. Plan on top of what exists: cite real files, functions and constants, without inventing anything.
Deliver in Markdown: 1) "## Diagnosis": what in the code drives the layout today (constants, grid, routes, colliders, camera) and what blocks the campus; 2) "## Data model": how to describe buildings, groups and floors as data; 3) "## Changes per file": function by function, what changes and why; 4) "## Route between buildings": the algorithm, reusing corridorPath and route; 5) "## Camera, panel and first person"; 6) "## Steps": small, in order, each with a testable acceptance criterion and what must NOT break; 7) "## Risks": and how to reduce them; 8) "## Questions for the owner".${focusArg ? ` Requested focus: ${focusArg}.` : ''}
Before delivering, critique your own draft and fix it.`,
  },
  qa: {
    horas: 24 * 7, interno: true, dep: 'dep_qa', pasta: 'QA', titulo: 'QA review', gatilho: 'code_merged',
    tarefa: (focusArg) => `Do the QA review. Delegate in ONE batch: Dudu reviews the code of Keita Enterprise itself (server/ and src/) looking for bugs, edge cases, unhandled errors and security risks; Maya does the same on the allowed projects (listar_projeto without a path shows the roots) or builds the Keita Enterprise test plan if there are no others${focusArg ? `. Requested focus: ${focusArg}` : ''}.
Ask for real findings, coming from the code that was read, with file, how to reproduce and fix. Consolidate in Markdown: "## Summary" (3 lines), "## Prioritized findings" (table: severity, problem, file, how to reproduce, fix) and "## Do first" (the 3 most serious). At most 12 findings, and discard anything that is only a suspicion with no basis in the code.`,
  },
};

// ---------- event triggers (V2 / O11, idea from Orca's automations) ----------
export const TRIGGERS: Record<string, string> = { code_merged: 'when code is merged', deliverable_approved: 'when a deliverable is approved' };
/** At most one run per routine in this window, however many events come (several approvals in a row). */
export const TRIGGER_GAP_MS = 30 * 60 * 1000;
const lastTriggered = new Map<string, number>();

/** The trigger in use: the owner's choice (settings.gatilhos), else the routine's default. "" = none. */
export const triggerOf = (key: string) => {
  const chosen = state.settings.gatilhos?.[key];
  return chosen !== undefined ? chosen : ROUTINES[key]?.gatilho ?? '';
};

/** Should this event start the routine now? Pure. */
export function shouldTrigger(trigger: string, event: string, last: number | undefined, now: number, gap = TRIGGER_GAP_MS) {
  return !!trigger && trigger === event && (last === undefined || now - last >= gap);
}

/** An event happened (code merged, deliverable approved): starts the routines tied to it, with the context as focus. */
export function fireEvent(event: string, focus = '') {
  const now = Date.now();
  for (const key of Object.keys(ROUTINES)) {
    if (!shouldTrigger(triggerOf(key), event, lastTriggered.get(key), now)) continue;
    const r = runRoutine(key, focus.slice(0, 200));
    if (r.ok) { lastTriggered.set(key, now); console.log(`🔁 Routine ${key}: started by ${event}`); }
  }
}

export function setTrigger(key: string, event: string) {
  if (!ROUTINES[key]) throw new Error('Unknown routine.');
  if (event && !TRIGGERS[event]) throw new Error('Unknown trigger.');
  state.settings.gatilhos = { ...(state.settings.gatilhos ?? {}), [key]: event };
  changed();
}

// ---------- Backup (no AI): tasks, notes, memories and settings, the last 7 copies ----------
export const BACKUP_DIR = () => path.join(DATA_DIR, 'backups');
export function backupNow(now = new Date()): string {
  const stamp = now.toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const dest = path.join(BACKUP_DIR(), stamp);
  fs.mkdirSync(dest, { recursive: true });
  let n = 0;
  for (const item of ['empresa.json', 'notas', 'memoria', 'rotinas.json']) {
    const from = path.join(DATA_DIR, item);
    if (!fs.existsSync(from)) continue;
    fs.cpSync(from, path.join(dest, item), { recursive: true });
    n++;
  }
  const all = fs.readdirSync(BACKUP_DIR()).filter((d) => /^\d{4}-/.test(d)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - 7))) fs.rmSync(path.join(BACKUP_DIR(), old), { recursive: true, force: true });
  return `${n} item${n === 1 ? '' : 's'} copied to backups/${stamp}`;
}

// ---------- the owner's routines and the choices on the ready-made ones (W39) ----------
export interface OwnRoutine { chave: string; titulo: string; texto: string; agentId: string; model: string; agenda: Agenda; ligada: boolean; criadaEm: number }
export const ownRoutines = (): OwnRoutine[] => (state.settings.rotinasProprias ??= []);
const choiceOf = (key: string) => state.settings.rotinas?.[key] ?? {};
const director = () => state.agents.find((a) => rankOf(a) === 'diretora');
const lastResult = (): Record<string, { em: number; ok: boolean; motivo?: string }> => (state.settings.rotinasResultado ??= {});

/** Who runs a ready-made routine: the owner's choice, else the director or the department chief. */
function runnerOf(key: string) {
  const r = ROUTINES[key];
  const chosen = choiceOf(key).agentId && findAgent(choiceOf(key).agentId);
  if (chosen) return chosen;
  if (r.quem === 'diretora') return director();
  return state.agents.find((a) => a.departmentId === r.dep && rankOf(a) === 'chefe');
}
export const agendaOf = (key: string): Agenda | null => {
  const own = ownRoutines().find((x) => x.chave === key);
  if (own) return own.agenda;
  const r = ROUTINES[key];
  return r?.agenda ? validAgenda(choiceOf(key).agenda ?? r.agenda) : null;
};
export const isOn = (key: string) => {
  const own = ownRoutines().find((x) => x.chave === key);
  return own ? own.ligada : choiceOf(key).ligada !== false;
};

function finish(key: string, ok: boolean, motivo = '') {
  lastResult()[key] = { em: Date.now(), ok, ...(motivo && { motivo: motivo.slice(0, 160) }) };
  if (ok) markRoutine(key);
  changed();
}

/** Starts a routine now. Returns at once; the work runs in the background. */
export function runRoutine(keyName, focusArg = '') {
  const own = ownRoutines().find((x) => x.chave === keyName);
  const routine = ROUTINES[keyName];
  if (!routine && !own) return { ok: false, motivo: 'Unknown routine.' };
  const title = own?.titulo ?? routine.titulo;
  if (inProgress.has(keyName)) return { ok: false, motivo: `${title}: already running.` };
  if (routine?.local) {
    try { const summary = routine.local(); finish(keyName, true); emit({ type: 'toast', kind: 'ok', text: `${title}: ${summary}` }); return { ok: true }; }
    catch (e) { finish(keyName, false, e.message); emit({ type: 'toast', kind: 'erro', text: `${title} failed: ${e.message}` }); return { ok: false, motivo: e.message }; }
  }
  const who = own ? findAgent(own.agentId) : runnerOf(keyName);
  if (!who) return { ok: false, motivo: own ? 'The employee of this routine left the team. Choose another one.' : 'This department has no chief yet.' };
  inProgress.add(keyName);
  const t = createTask({ agentId: who.id, title, description: own ? own.texto : routine.tarefa(focusArg), createdBy: 'dono', model: own?.model ?? '' });
  setTimeout(async () => {
    try {
      const r = String(await runTask(t.id) ?? '').trim();
      if (r && !/^(Error|Erro|FAILED|FALHOU)/i.test(r)) {
        finish(keyName, true);
        if (routine?.salvarRadar) { fs.mkdirSync(path.dirname(RADAR_FILE), { recursive: true }); fs.writeFileSync(RADAR_FILE, r); }
        const rel = storeReport(who, routine?.pasta ?? 'Routines', title, r);
        emit({ type: 'toast', kind: 'ok', text: `${title} is ready: see Deliverables (${rel})` });
      } else {
        finish(keyName, false, r.replace(/^(Error|Erro|FAILED|FALHOU):?\s*/i, '') || 'no answer');
        emit({ type: 'toast', kind: 'erro', text: `${title} was not finished: ${r.slice(0, 140)}` });
      }
    } catch (e) {
      console.error(`[routine ${keyName}]`, e.message);
      finish(keyName, false, e.message);
      emit({ type: 'toast', kind: 'erro', text: `${title} failed: ${e.message}` });
    } finally { inProgress.delete(keyName); changed(); }
  }, 300);
  return { ok: true, tarefa: t.id };
}
export const refreshRadar = (focusArg) => runRoutine('radar', focusArg);

/** The Routines page (W26): ready-made first, then the owner's; Keita's internal reviews are left out. */
export function routinesInfo() {
  const done = loadRoutines(), results = lastResult();
  const common = (key: string) => ({ chave: key, rodando: inProgress.has(key), ultima: done[key] ?? null, resultado: results[key] ?? null, ligada: isOn(key), agenda: agendaOf(key), agendaTexto: agendaOf(key) ? agendaText(agendaOf(key)!) : 'Only when you ask', proxima: agendaOf(key) && isOn(key) ? nextRun(agendaOf(key)!, Date.now()) : null });
  const ready = Object.entries(ROUTINES).filter(([, r]) => !r.interno).map(([key, r]) => ({ ...common(key), pronta: true, titulo: r.titulo, descricao: r.descricao ?? '', icone: r.icone ?? 'retry', agentId: runnerOf(key)?.id ?? null, local: !!r.local, gatilho: triggerOf(key) }));
  const mine = ownRoutines().map((o) => ({ ...common(o.chave), pronta: false, titulo: o.titulo, descricao: o.texto.split('\n')[0].slice(0, 90), texto: o.texto, icone: 'file', agentId: o.agentId, model: o.model }));
  return [...ready, ...mine];
}

/** Creates or changes a routine (W39). Ready-made ones change only the schedule, who and on/off. */
export function saveRoutine(key: string | null, body: any) {
  const agenda = body?.agenda !== undefined ? validAgenda(body.agenda) : undefined;
  if (body?.agentId !== undefined && body.agentId && !findAgent(body.agentId)) throw new Error('Employee not found');
  if (key && ROUTINES[key]) {
    const cur = { ...choiceOf(key) };
    if (agenda) cur.agenda = agenda;
    if (body?.ligada !== undefined) cur.ligada = !!body.ligada;
    if (body?.agentId !== undefined) cur.agentId = body.agentId || undefined;
    state.settings.rotinas = { ...(state.settings.rotinas ?? {}), [key]: cur };
    changed();
    return key;
  }
  const texto = String(body?.texto ?? '').trim().slice(0, 4000);
  const existing = key ? ownRoutines().find((x) => x.chave === key) : null;
  if (key && !existing) throw new Error('Unknown routine.');
  if (!existing && !texto) throw new Error('Say what should be done');
  const agentId = body?.agentId ?? existing?.agentId;
  if (!agentId || !findAgent(agentId)) throw new Error('Choose who does it');
  const titulo = String(body?.titulo ?? '').trim().slice(0, 80) || (texto || existing!.texto).split(/[.\n]/)[0].slice(0, 60);
  const next: OwnRoutine = {
    chave: existing?.chave ?? id('r'), titulo, texto: texto || existing!.texto, agentId, model: String(body?.model ?? existing?.model ?? ''),
    agenda: agenda ?? existing?.agenda ?? { repete: 'semana', dia: 1, hora: '09:00' }, ligada: body?.ligada !== undefined ? !!body.ligada : existing?.ligada ?? true, criadaEm: existing?.criadaEm ?? Date.now(),
  };
  state.settings.rotinasProprias = existing ? ownRoutines().map((x) => (x.chave === next.chave ? next : x)) : [...ownRoutines(), next];
  changed();
  return next.chave;
}
export function deleteRoutine(key: string) {
  if (ROUTINES[key]) throw new Error('Ready-made routines can be turned off, not deleted.');
  state.settings.rotinasProprias = ownRoutines().filter((x) => x.chave !== key);
  changed();
}

/** Is it time? The scheduled moment after the last run (or after the routine existed) has passed. Pure. */
export function isDue(agenda: Agenda, last: number | null, since: number, now: number) {
  return nextRun(agenda, last ?? since) <= now;
}

/** On startup: prepares the skills and checks the schedules every few minutes. A missed run (the computer was off)
 *  happens when Keita opens. One routine at a time. */
export async function startRoutines() {
  try { seedSkills(); } catch (e) { console.error('Skills:', e.message); }
  if (process.env.ROTINAS_AUTO === '0' || process.env.RADAR_AUTO === '0') return;
  state.settings.rotinasDesde ??= Date.now();
  const check = async () => {
    if (inProgress.size) return;
    const done = loadRoutines(), now = Date.now();
    for (const [keyName, def] of Object.entries(ROUTINES)) {
      if (def.manual) continue;
      if (def.interno) {
        const hours = Number(process.env[`ROTINA_${keyName.toUpperCase()}_HORAS`]) || def.horas;
        if (now - (done[keyName] ?? 0) < hours * 3600e3) continue;
      } else if (!isOn(keyName) || !isDue(agendaOf(keyName)!, done[keyName] ?? null, state.settings.rotinasDesde, now)) continue;
      const who = runnerOf(keyName);
      if (def.local || (who && !(await resolveModel(who)).mock)) { console.log(`Routine: ${def.titulo}`); runRoutine(keyName); return; }
    }
    for (const own of ownRoutines()) {
      if (!own.ligada || !isDue(own.agenda, done[own.chave] ?? null, own.criadaEm, now)) continue;
      const who = findAgent(own.agentId);
      if (who && !(await resolveModel(who)).mock) { console.log(`Routine: ${own.titulo}`); runRoutine(own.chave); return; }
    }
  };
  setTimeout(check, 90e3); // wait for the brains to come up
  setInterval(check, 5 * 60e3);
}
