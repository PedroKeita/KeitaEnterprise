// Hierarchy (who reports to whom), agents' visual status, per-rank rules and the system prompt.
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
import { meetingMinutes } from './meeting.ts';
import { radarText, todayStr } from './routines.ts';
import { chat } from './agents.ts';
import { capabilitiesOf, canReadCode, instructionsOf } from './capabilities.ts';
import { connectorRules } from '../core/mcp.ts';
import { FENCE_RULE } from '../core/fence.ts';
import { readMemory, memoryForPrompt } from '../core/memory.ts';

export const MAX_DEPTH = 4; // director → chief → right hand → agent

// ---------- agents' visual status ----------
export const activity = new Map(); // agentId -> { tasks, waiting, chat }
export function act(agentId) {
  if (!activity.has(agentId)) activity.set(agentId, { tasks: 0, waiting: 0, chat: 0 });
  return activity.get(agentId);
}
export function bump(agentId, key, delta) {
  const a = act(agentId);
  a[key] = Math.max(0, a[key] + delta);
  const agent = findAgent(agentId);
  if (!agent) return;
  agent.status = a.tasks - a.waiting > 0 ? 'trabalhando' : a.waiting > 0 ? 'aguardando' : a.chat > 0 ? 'pensando' : 'livre';
  changed();
}

// ---------- hierarchy ----------
export const rankOf = (a) => a?.rank ?? 'agente';
export const roomName = (a) => findRoom(a.roomId)?.name ?? 'Leadership';

/** Who this agent can direct (delegate to or create tasks for). */
export function subordinates(agent) {
  const r = rankOf(agent);
  if (r === 'diretora') return state.agents.filter((a) => rankOf(a) === 'chefe');
  if (r === 'chefe') return state.agents.filter((a) => a.departmentId === agent.departmentId && ['braco', 'agente'].includes(rankOf(a)));
  if (r === 'braco') return state.agents.filter((a) => a.departmentId === agent.departmentId && rankOf(a) === 'agente');
  return [];
}
/** Who the agent can direct: their team and, for a chief, the chiefs of other departments (peers). */
export function actionablesOf(agent) {
  const base = subordinates(agent);
  if (rankOf(agent) !== 'chefe') return base;
  const colleagues = state.agents.filter((x) => rankOf(x) === 'chefe' && x.id !== agent.id);
  return [...base, ...colleagues];
}
export const boss = (agent) => {
  const r = rankOf(agent);
  if (r === 'diretora') return null;
  if (r === 'chefe') return state.agents.find((a) => rankOf(a) === 'diretora');
  return state.agents.find((a) => a.departmentId === agent.departmentId && rankOf(a) === (r === 'agente' ? 'braco' : 'chefe'))
    ?? state.agents.find((a) => a.departmentId === agent.departmentId && rankOf(a) === 'chefe');
};

export const ROLE_RULES = {
  diretora: `Your role: GENERAL DIRECTOR. You do not do operational work.
- Understand the owner's goal and decide which departments to involve.
- Delegate to the department chiefs in ONE SINGLE batch (delegar_tarefas), with the goal, context and what you expect to receive.
- When the results come back, consolidate them into a short, useful final answer for the owner.
- If the request is simple and needs no department, answer it yourself.`,
  chefe: `Your role: department CHIEF. You plan and decide; you do not execute operational tasks.
- Break the request into small, well-defined subtasks.
- Delegate in ONE SINGLE batch (delegar_tarefas): tasks that need coordination, review or reading a lot of material go to the right hand; simple, specific tasks can go straight to the agent in the right room.
- Each subtask must have: goal, needed context, exact delivery format.
- When the results come back, consolidate and deliver. Only delegate again if something comes back clearly wrong.`,
  braco: `Your role: the chief's RIGHT HAND. You coordinate the room agents and ensure quality.
- Turn the task you received into VERY specific instructions for the agents (goal, minimal context, delivery format, short checklist). They are small models: narrow, clear tasks.
- Delegate in ONE SINGLE batch (delegar_tarefas) to the agents in the right rooms.
- REVIEW what comes back: if something does not meet the request, ask the same agent for ONE correction explaining what to change.
- Deliver the consolidated, reviewed result to the chief.`,
  agente: `Your role: AGENT of your room. You execute.
- Do exactly what was asked, in the requested format, without padding.
- If information is missing, make the best reasonable assumption and say what it was.`,
};

/** Who can read project code: departments with Read project code or Write code (V2 / H7). */
export const readsCode = (agent) => canReadCode(findDept(agent.departmentId), state.settings);

export const CODE_WRITING_RULES = `You CAN write code (escrever_arquivo, editar_arquivo) and verify it (verificar_projeto). How to work:
- Before changing anything, read the actual file (ler_projeto; for large files use de/ate) and find the exact spot with buscar_projeto. Never invent function or file names.
- Make small, focused changes, one step at a time. Prefer editar_arquivo (replaces a snippet) over rewriting the whole file. Keep the style of the surrounding code.
- After each step run verificar_projeto: "sintaxe" always; "build" if you touched src/ or index.html; "testes" if there are tests. If it fails, fix it before moving on. If you cannot, say clearly what was left broken.
- In a task, your writes go to the task's own git branch and folder (each one an "agente: ..." commit); the project only changes when the owner approves the deliverable, and a requested change continues on the same branch. You do not touch secrets, data, dependencies (package.json), install scripts, desktop/ or the security files.
- Changes in server/ only take effect after the owner restarts the app: say so in the report. In the final report list: changed files, what changed, the verification results and what is still pending. No inventing: only report what the tools confirmed.
- Even as a chief, in this department you personally implement the hard parts; delegate only small, well-specified tasks that are easy to verify.`;

// ---------- system prompt ----------
/** The agent's recent tasks (own and requested), so the chat remembers what was delivered and asked. */
export function recentTasks(agent) {
  const entries = state.tasks
    .filter((t) => (t.agentId === agent.id || t.createdBy === agent.id) && Date.now() - (t.updatedAt ?? t.createdAt) < 3 * 24 * 3600 * 1000)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, 5);
  if (!entries.length) return '';
  const blockList = entries.map((t, i) => {
    const who = t.createdBy === 'dono' ? state.settings.ownerName : findAgent(t.createdBy)?.name ?? 'someone';
    const resp = findAgent(t.agentId)?.name ?? '?';
    const lim = i < 2 ? 3000 : 500;
    const res = t.result ? String(t.result).slice(0, lim) + (String(t.result).length > lim ? '\n[…result truncated]' : '') : '(no result yet)';
    return `### ${t.title}\nStatus: ${t.status} · done by ${resp} · requested by ${who}\nResult:\n${res}`;
  });
  return `\n# Your recent tasks (what you know about the work in progress)\n${blockList.join('\n\n')}\n`;
}

export function systemPrompt(agent, mode) {
  const dept = findDept(agent.departmentId);
  const room = findRoom(agent.roomId);
  const subs = subordinates(agent);
  const actionable = actionablesOf(agent);
  const leader = boss(agent);
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  const textLine = (a) => `- ${a.id} | ${a.name}: ${a.role} (${RANKS[rankOf(a)]?.label}, ${findDept(a.departmentId)?.name} / ${roomName(a)})`;
  const roomList = state.rooms.filter((r) => r.departmentId === agent.departmentId).map((r) => `- ${r.name}: ${r.description}`).join('\n');
  const caps = capabilitiesOf(dept, state.settings);
  const notes = caps.includes('notes'), skills = caps.includes('skills');
  const instructions = instructionsOf(dept);
  return `You are ${agent.name}, ${agent.role} in the personal "company" of ${state.settings.ownerName}.
This "company" organizes their life into departments and rooms, and the employees are AI agents like you.

About ${state.settings.ownerName}: ${state.settings.context}
Your department: ${dept?.name}: ${dept?.description ?? ''}
${room ? `Your room: ${room.name}: ${room.description}` : ''}
${roomList && rankOf(agent) !== 'agente' ? `Department rooms:\n${roomList}` : ''}
Your personality: ${agent.personality}
Today is ${today}.
${leader ? `You report to: ${leader.name} (${leader.role}).` : ''}

${ROLE_RULES[subs.length ? rankOf(agent) : 'agente']}
${meetingMinutes()}
${skillsSummary()}
${radarText()}
${memoryForPrompt(readMemory(agent.id))}
${mode === 'chat' ? recentTasks(agent) : ''}

${actionable.length ? `Who you can direct (use the id):\n${actionable.map(textLine).join('\n')}${rankOf(agent) === 'chefe' ? '\nThe chiefs of other departments are your peers: if part of the work belongs to their area (e.g. a QA or UX review), create the task for them, with the goal, context and what you expect to receive; they return the result to you.' : ''}` : 'You do not delegate: do it yourself.'}

General rules:
- Always reply in the language the owner writes in (unless the task asks for another language), objectively.
- Deliver concrete results (plans, lists, ready-made texts), not promises.
- Documents worth keeping: use salvar_entrega.
- You can consult the owner's notes with buscar_docs and ler_doc.
${FENCE_RULE}
- Before doing something that resembles a skill on the list, read the skill with ler_skill and follow the steps.${caps.includes('web') ? '\n- Your department can search the internet (WebSearch/WebFetch).' : ''}${readsCode(agent) && !canWrite(agent) ? '\n- Your department can read the projects\' code (listar_projeto, ler_projeto, buscar_projeto), read-only.' : ''}${canWrite(agent) ? '\n- ' + CODE_WRITING_RULES : ''}${notes ? '\n- You can create notes with criar_doc (they go in the owner\'s notes folder).' : ''}${skills ? '\n- You can create new skills with criar_skill (short procedures in numbered steps).' : ''}${connectorRules(agent)}${instructions ? `\n\n# ${dept?.name} instructions\n${instructions}` : ''}
${mode === 'chat'
    ? `- You are talking with the owner. If they ask for real work, use criar_tarefa (for yourself${subs.length ? ' or someone on your team' : ''}) and say the task was created. If the owner message seems to answer questions or requests in the results of your recent tasks (e.g. "Rafa, 30%, yes"), treat it as the answer to them and continue the work (delegate or create the task), without asking for context again.`
    : '- You are executing a task. Your final answer (without tools) is the result delivered to whoever asked.\n- If you have the pedir_decisao tool and need an answer from the owner to continue (a choice, a confirmation, information only they have), use pedir_decisao with concrete options. Do not end your answer with a question to the owner: the task would stop as done.'}`;
}
