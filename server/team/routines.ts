// Periodic routines: the Research radar and the UX and QA reviews.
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
    horas: 24, dep: 'dep_pesquisa', pasta: 'Research', titulo: 'AI and tech radar',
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
  ux: {
    horas: 24 * 7, dep: 'dep_ux', pasta: 'UX', titulo: 'UX review',
    tarefa: (focusArg) => `Do the UX review. Delegate in ONE batch: Yara reviews the interface of Keita Enterprise itself (index.html, src/main.ts, src/style.css, src/ui/ and src/scene/) and Nico reviews the experience of the owner allowed projects (listar_projeto without a path shows the roots; if there is only Keita Enterprise, also review the end-to-end usage flow: chat, meeting, tasks, deliverables)${focusArg ? `. Requested focus: ${focusArg}` : ''}.
Ask for real findings, coming from the code that was read. Consolidate in Markdown: "## Summary" (3 lines), "## Prioritized improvements" (table: priority, problem, file, suggestion, effort) and "## Do first" (the best 3). At most 12 findings.`,
  },
  arquiteto: {
    horas: 0, manual: true, dep: 'dep_arquitetura', pasta: 'Architecture', titulo: 'Campus technical plan',
    tarefa: (focusArg) => `Plan the campus implementation described in docs/campus-spec.md. Read that file FIRST and then the real code (src/scene/office.ts in full, and src/main.ts, src/style.css and server/core/store.ts where needed) with listar_projeto and ler_projeto. Plan on top of what exists: cite real files, functions and constants, without inventing anything.
Deliver in Markdown: 1) "## Diagnosis": what in the code drives the layout today (constants, grid, routes, colliders, camera) and what blocks the campus; 2) "## Data model": how to describe buildings, groups and floors as data; 3) "## Changes per file": function by function, what changes and why; 4) "## Route between buildings": the algorithm, reusing corridorPath and route; 5) "## Camera, panel and first person"; 6) "## Steps": small, in order, each with a testable acceptance criterion and what must NOT break; 7) "## Risks": and how to reduce them; 8) "## Questions for the owner".${focusArg ? ` Requested focus: ${focusArg}.` : ''}
Before delivering, critique your own draft and fix it.`,
  },
  qa: {
    horas: 24 * 7, dep: 'dep_qa', pasta: 'QA', titulo: 'QA review', gatilho: 'code_merged',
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

/** Asks the department chief for the routine. Returns at once; the work runs in the background. */
export function runRoutine(keyName, focusArg = '') {
  const routine = ROUTINES[keyName];
  if (!routine) return { ok: false, motivo: 'Unknown routine.' };
  if (inProgress.has(keyName)) return { ok: false, motivo: `${routine.titulo}: already running.` };
  const chief = state.agents.find((a) => a.departmentId === routine.dep && rankOf(a) === 'chefe');
  if (!chief) return { ok: false, motivo: 'This department has no chief yet.' };
  inProgress.add(keyName);
  const t = createTask({ agentId: chief.id, title: routine.titulo, description: routine.tarefa(focusArg), createdBy: 'dono' });
  setTimeout(async () => {
    try {
      const r = String(await runTask(t.id) ?? '').trim();
      if (r && !/^(Error|Erro|FAILED|FALHOU)/i.test(r)) {
        markRoutine(keyName);
        if (routine.salvarRadar) { fs.mkdirSync(path.dirname(RADAR_FILE), { recursive: true }); fs.writeFileSync(RADAR_FILE, r); }
        const rel = storeReport(chief, routine.pasta, routine.titulo, r);
        emit({ type: 'toast', kind: 'ok', text: `✅ ${routine.titulo} ready: see 📄 Deliverables (${rel})` });
      } else {
        emit({ type: 'toast', kind: 'erro', text: `⚠️ ${routine.titulo} was not finished: ${r.slice(0, 140)}` });
      }
    } catch (e) {
      console.error(`[routine ${keyName}]`, e.message);
      emit({ type: 'toast', kind: 'erro', text: `⚠️ ${routine.titulo} failed: ${e.message}` });
    } finally { inProgress.delete(keyName); changed(); }
  }, 300);
  return { ok: true, tarefa: t.id };
}
export const refreshRadar = (focusArg) => runRoutine('radar', focusArg);

export function routinesInfo() {
  const doneItems = loadRoutines();
  return Object.entries(ROUTINES).map(([keyName, r]) => ({ chave: keyName, titulo: r.titulo, rodando: inProgress.has(keyName), ultima: doneItems[keyName] ?? null, a_cada_horas: r.horas, gatilho: triggerOf(keyName) }));
}

/** On startup: prepares the skills and schedules the routines (they only run if overdue). */
export async function startRoutines() {
  try { seedSkills(); } catch (e) { console.error('Skills:', e.message); }
  if (process.env.ROTINAS_AUTO === '0' || process.env.RADAR_AUTO === '0') return;
  const check = async () => {
    for (const [keyName, routineDef] of Object.entries(ROUTINES)) {
      if (routineDef.manual) continue; // only runs from the button
      const hours = Number(process.env[`ROTINA_${keyName.toUpperCase()}_HORAS`]) || routineDef.horas;
      const last = loadRoutines()[keyName] ?? 0;
      if (Date.now() - last < hours * 3600e3 || inProgress.size) continue; // one routine at a time
      const chief = state.agents.find((a) => a.departmentId === routineDef.dep && rankOf(a) === 'chefe');
      if (chief && !(await resolveModel(chief)).mock) { console.log(`🔁 Routine: ${routineDef.titulo}`); runRoutine(keyName); }
    }
  };
  setTimeout(check, 90e3); // wait for the brains to come up
  setInterval(check, 3600e3);
}
