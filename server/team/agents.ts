// The employees: each agent is an AI with a role, level, personality and tools.
// Each agent uses a "brain" (Claude Pro, Gemini or a local model), see providers.ts.
//
// Hierarchy:
//   👑 diretora  → coordinates the heads of every department
//   ⭐ chefe     → plans the department's work (Claude)
//   🤝 braço     → details instructions, hands them to the rooms and reviews (Gemini)
//   🔧 agente    → does small, specific tasks in its room (local model)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  state, changed, emit, id, findAgent, findDept, findRoom, slug, DELIVERABLES_DIR, RANKS,
} from '../core/store.ts';
import { resolveModel, llmLoop, providers, GEMINI_RIGHT_HAND } from '../ai/providers.ts';
import { seedSkills, readSkill, writeSkill, skillsSummary } from './skills.ts';
import { listProject, readProject, searchProject, projectRoots } from '../code/projects.ts';
import { escapeRegex } from '../core/validation.ts';
import { writeProjectFile, editFile, verifyProject, canWrite } from '../code/writer.ts';

import { addStep, progressSummary } from '../core/checkpoint.ts';
import { readDifficulty, classificationPrompt } from '../core/difficulty.ts';
import { evaluateResponse } from '../core/response.ts';
import type { NewTask } from '../core/types.ts';
import { MAX_DEPTH, bump, rankOf, subordinates, actionablesOf, readsCode, systemPrompt } from './hierarchy.ts';
import { hasCapability } from './capabilities.ts';
import { usageScope } from '../ai/quota.ts';
import { untrusted } from '../core/fence.ts';
import { readMemory, writeMemory, addFact } from '../core/memory.ts';
import { workspaceScope, mergeWorkspaces, discardWorkspaces, rootTaskOf } from '../code/worktrees.ts';
import { isMcpTool, resolveTool, permissionOf, callMcpTool } from '../core/mcp.ts';

/** Asking the owner before a connector tool runs (permission "ask"): becomes a Decision. */
export function mcpPermissionDecision(agentId: string, connectorName: string, connectorId: string, tool: string, key: string, input: unknown): Decision {
  const args = JSON.stringify(input ?? {});
  return {
    pergunta: `Allow ${findAgent(agentId)?.name ?? 'the agent'} to use "${tool}" from ${connectorName}?`,
    contexto: `Arguments: ${args.length > 600 ? args.slice(0, 600) + '…' : args}`,
    opcoes: [{ titulo: 'Allow this time' }, { titulo: 'Always allow', detalhe: `${tool} on ${connectorName}` }, { titulo: 'Block', detalhe: 'The agent continues without this tool' }],
    recomendada: null, origem: 'agente', agentId, pedidaEm: Date.now(), mcp: { connector: connectorId, tool, key },
  };
}
import { toolsFor, TOOL_ASK_OWNER, TOOL_ASK_LEAD } from './tools.ts';
import { adjustmentFrom, adjustmentsSummary } from '../core/review.ts';
import { decisionFromTool, decisionFromAnswer, ownerAnswer, decisionsSummary, type Decision } from '../core/decision.ts';
import { saveDeliverable, listDeliverables, readDeliverable, searchDocs, readDoc, writeDoc } from './documents.ts';
// ---------- tasks ----------
export const MODES = ['urgente', 'normal', 'prazo'];
export function createTask({ agentId, title, description, parentId = null, createdBy = 'dono', modo: modeName, prazo: dueAt = null, model = '' }: NewTask) {
  const agent = findAgent(agentId);
  if (!agent) throw new Error(`Employee ${agentId} does not exist`);
  const now = Date.now();
  const task = {
    id: id('tsk'), agentId, title, description, parentId, createdBy,
    // urgent: Claude at low effort · deadline: local/free AI only, one at a time · normal: the role's brain
    modo: MODES.includes(modeName) ? modeName : (parentId && state.tasks.find((t) => t.id === parentId)?.modo) || 'normal',
    prazo: dueAt || (parentId && state.tasks.find((t) => t.id === parentId)?.prazo) || null,
    model: model || '', // AI picked by hand for this task ('' = automatic)
    status: 'pendente', result: null, files: [], log: [], createdAt: now, updatedAt: now,
  };
  state.tasks.push(task);
  changed();
  return task;
}

export function log(task, text, extra: { tipo?: string; ia?: string; ms?: number; conector?: string } = {}) {
  task.log.push({ at: Date.now(), text, ...extra });
  task.updatedAt = Date.now();
}

/** The task stopped for the owner to decide (not an error: it resumes with the answer). */
export class NeedsOwner extends Error {
  decision: Decision;
  constructor(decision: Decision) { super('Needs a decision from the owner'); this.decision = decision; }
}

/** Stops the task and keeps the question for the Decisions screen. */
function pauseForOwner(task, agent, decision: Decision) {
  task.status = 'precisa_dono';
  task.decisao = decision;
  log(task, `${agent.name} stopped to ask: ${decision.pergunta}`, { tipo: 'espera' });
  emit({ type: 'decisao', taskId: task.id, agentId: agent.id, pergunta: decision.pergunta, titulo: task.title });
  emit({ type: 'speech', agentId: agent.id, text: 'I need a decision from you ✋' });
}

/** The owner answered: keeps the answer, puts the task back in the queue and runs it again (from where it stopped). */
export function answerDecision(taskId: string, choice: unknown, freeText: unknown) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Task not found');
  if (task.status !== 'precisa_dono' || !task.decisao) throw new Error('This task is not waiting for a decision');
  const d = task.decisao as Decision;
  const { resposta, error } = ownerAnswer(d, choice, freeText);
  if (error) throw new Error(error);
  (task.decisoes ??= []).push({ pergunta: d.pergunta, resposta, rascunho: d.rascunho, em: Date.now() });
  if (d.mcp) {
    // connector permission: once (this task), always (connector setting) or block
    const i = choice === null || choice === undefined || choice === '' ? -1 : Number(choice);
    const c = resolveTool(d.mcp.key)?.connector;
    if (i === 0) (task.mcpGrants ??= []).push(d.mcp.key);
    if (c && (i === 1 || i === 2)) c.permissions = { ...(c.permissions ?? {}), [d.mcp.tool]: i === 1 ? 'allow' : 'block' };
  }
  delete task.decisao;
  task.status = 'pendente';
  log(task, `You decided: ${resposta}`);
  changed();
  return runTask(task.id);
}

/** The owner asked to pause: the task stops at the end of the current step and keeps its progress. */
export class TaskPaused extends Error {
  constructor() { super('Paused by the owner'); }
}

/** Pauses a task. Running: stops after the current step. Queued: stops right away. */
export function pauseTask(taskId: string) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Task not found');
  if (task.status === 'em_andamento') {
    task.pausar = true;
    log(task, 'You asked to pause: it stops after the current step');
  } else if (['pendente', 'aguardando'].includes(task.status)) {
    task.status = 'pausada';
    task.pausadaEm = Date.now();
    delete task.esperarAte;
    log(task, 'Paused by you before it started');
  } else throw new Error('Only a queued or running task can be paused');
  changed();
}

/** Continues a paused (or interrupted) task from where it stopped. */
export function resumeTask(taskId: string) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Task not found');
  if (!['pausada', 'interrompida'].includes(task.status) || task.cancelada) throw new Error('This task is not paused');
  delete task.pausar;
  task.status = 'pendente';
  log(task, 'You told it to continue');
  changed();
  return runTask(task.id);
}

/** Cancel task (W05c, asks first): a stopped task ends here; a running one stops after the current step. */
export function cancelTask(taskId: string) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Task not found');
  if (task.status === 'concluida' || task.cancelada) throw new Error('This task has already ended');
  if (task.status === 'em_andamento') { task.pausar = true; task.cancelar = true; log(task, 'You canceled it: it stops after the current step'); }
  else { task.status = 'interrompida'; task.cancelada = true; delete task.esperarAte; delete task.decisao; log(task, 'Canceled by you'); }
  changed();
}

/** Wait until (W10): the AI is out of quota; the task goes back to the queue and starts by itself at that time. */
const waits = new Map<string, NodeJS.Timeout>();
export function waitUntil(taskId: string, at: number) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Task not found');
  if (!['erro', 'pausada', 'interrompida'].includes(task.status)) throw new Error('Only a stopped task can wait');
  if (!Number.isFinite(at) || at <= Date.now()) throw new Error('Choose a time in the future');
  task.status = 'pendente';
  task.esperarAte = at;
  log(task, `Waiting until ${new Date(at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })} to continue`);
  changed();
  scheduleWait(task);
}
function scheduleWait(task) {
  clearTimeout(waits.get(task.id));
  const ms = Math.max(0, task.esperarAte - Date.now());
  // long waits are checked again later (timers over ~24 days overflow)
  waits.set(task.id, setTimeout(() => {
    const t = state.tasks.find((x) => x.id === task.id);
    if (!t || t.status !== 'pendente' || !t.esperarAte) return;
    if (t.esperarAte > Date.now()) return scheduleWait(t);
    delete t.esperarAte;
    log(t, 'Starting again, as you asked');
    runTask(t.id).catch(() => {});
  }, Math.min(ms, 6 * 3600e3)));
}
/** On startup: tasks that were waiting keep waiting (or start, if the time passed while Keita was closed). */
export function resumeWaits() { for (const t of state.tasks) if (t.status === 'pendente' && t.esperarAte) scheduleWait(t); }

/** The owner approved the deliverable in review. */
export async function approveTask(taskId: string) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Task not found');
  if (task.status !== 'concluida') throw new Error('Only a finished task can be approved');
  // code tasks: the branch goes into the project now (V2 / O1); a failed merge keeps the review open
  const merged = await mergeWorkspaces(task);
  await saveBoardFile(task); // the task's LousIA board becomes a file of the deliverable (M8 / LA-4)
  const copied = copyApproved(task); // the folder chosen in Settings (L2)
  if (copied) log(task, `Copied ${copied} file(s) to ${state.settings.destinoEntregas}`);
  task.revisao = 'aprovada';
  log(task, merged.length ? `You approved the deliverable; merged ${merged.join(', ')}` : 'You approved the deliverable');
  changed();
  // routines tied to events (O11): e.g. a QA review right after code goes into the project
  if (merged.length) fireEvent('code_merged', `the changes just merged from "${task.title}" (${merged.join(', ')})`);
  fireEvent('deliverable_approved', `the deliverable "${task.title}"`);
}

/**
 * If the task drew on LousIA, asks LousIA for its board as an .excalidraw file and saves it with the deliverable.
 * LousIA needs an open page of that board (the review shows it), so this is tried on approve; failing is quiet.
 */
export async function saveBoardFile(task) {
  const used = new Set((task.log ?? []).map((l) => l.conector).filter(Boolean));
  const c = (state.connectors ?? []).find((x) => x.preset === 'lousia' && used.has(x.id) && x.url);
  if (!c) return;
  const board = rootTaskOf(task).id;
  try {
    const url = `${new URL(c.url).origin}/api/boards/${encodeURIComponent(board)}/export.excalidraw?wait=8000`;
    const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!r.ok) { log(task, `Board file not saved (${r.status === 504 ? 'the board page was not open' : `LousIA answered ${r.status}`})`); return; }
    const agent = findAgent(task.agentId);
    const rel = saveDeliverable(agent ?? { name: 'Keita', departmentId: null }, `${slug(task.title)}.excalidraw`, await r.text());
    task.files.push(rel);
    log(task, `Saved ${rel}`);
  } catch (e) { log(task, `Board file not saved (${e?.message ?? e})`); }
}

/** Copies an approved task's deliverable files to the folder chosen in Settings (none set = nothing). */
/** Where approved deliverables go (W27, Files): the folder set in Settings, or Documents/Keita/Deliverables. */
export function deliverablesDestination(): string {
  const set = String(state.settings.destinoEntregas ?? '').trim();
  if (set) return set;
  // tests and safe mode never write into the person's Documents
  if (process.env.NODE_TEST_CONTEXT || process.env.KEITA_SAFE_MODE) return '';
  return path.join(os.homedir(), 'Documents', 'Keita', 'Deliverables');
}

export function copyApproved(task): number {
  const dest = deliverablesDestination();
  if (!dest || !path.isAbsolute(dest)) return 0;
  let n = 0;
  for (const rel of task.files ?? []) {
    const from = path.resolve(DELIVERABLES_DIR, rel);
    if (!from.startsWith(path.resolve(DELIVERABLES_DIR) + path.sep) || !fs.existsSync(from)) continue;
    const dir = path.join(dest, path.dirname(rel));
    fs.mkdirSync(dir, { recursive: true });
    const ext = path.extname(rel), base = path.basename(rel, ext);
    let target = path.join(dir, base + ext);
    for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, `${base}-${i}${ext}`); // never overwrites
    fs.copyFileSync(from, target);
    n++;
  }
  return n;
}

/** Throws away a code task's branch: the project stays as it was. */
export async function discardCode(taskId: string) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Task not found');
  if (!task.workspaces) throw new Error('This task has no code changes to discard');
  await discardWorkspaces(task);
  log(task, 'You discarded the code changes');
  changed();
}

/** The owner asked for a change in review: the task goes back to the same agent with the request and the previous deliverable. */
export function requestAdjustment(taskId: string, textValue: unknown) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Task not found');
  if (task.status !== 'concluida') throw new Error('A change can only be requested on a finished task');
  const { adjustment, error } = adjustmentFrom(textValue, task.result);
  if (error) throw new Error(error);
  (task.ajustes ??= []).push(adjustment);
  delete task.revisao;
  task.status = 'pendente';
  log(task, `You asked for a change: ${adjustment.texto}`);
  changed();
  return runTask(task.id);
}

/** "Search the web" capability (V2 / H7). */
export const usesWeb = (agent) => hasCapability(findDept(agent.departmentId), 'web', state.settings);

// deadline tasks use the local AI, which runs one at a time on the PC: they go into a queue
export let localQueue = Promise.resolve();
export function runTask(taskId, depth = 0) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (task?.modo !== 'prazo' || depth > 0 || task.parentId) return runTaskNow(taskId, depth); // subtasks don't join the queue (the parent is already in it)
  if (task.status === 'pendente') log(task, 'In the local AI queue (deadline task, free)');
  const turnPromise = localQueue.then(() => runTaskNow(taskId, depth));
  localQueue = turnPromise.catch(() => {});
  return turnPromise;
}

/** Brain and effort according to the task mode. */
export function taskBrain(agent, task) {
  const research = usesWeb(agent); // web search needs Claude
  if (task.model) {
    // AI picked by hand on the task: overrides the urgency rule
    const free = /^(ollama|gemini):/.test(task.model);
    return { ag: { ...agent, model: task.model, _soGratis: task.modo === 'prazo' && free }, effort: task.modo === 'urgente' ? 'low' : ['diretora', 'chefe'].includes(rankOf(agent)) ? 'medium' : 'low', refletir: task.modo !== 'urgente' };
  }
  if (task.modo === 'urgente') return { ag: providers.claude.available ? { ...agent, model: 'claude:sonnet' } : agent, effort: 'low', refletir: false };
  if (task.modo === 'prazo') { // deadline is free for everyone, Research included (it goes without web search)
    const local = providers.ollama.models.length ? `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}` : null;
    const freeTier = local ?? (process.env.GEMINI_API_KEY ? `gemini:${GEMINI_RIGHT_HAND}` : null);
    if (freeTier) return { ag: { ...agent, model: freeTier, _soGratis: true }, effort: 'low', refletir: true, semWeb: research };
  }
  return { ag: agent, effort: ['diretora', 'chefe'].includes(rankOf(agent)) ? 'medium' : 'low', refletir: true };
}

const localModel = () => (providers.ollama.models.length ? `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}` : null);

/** A normal task that would go to Claude: the local AI classifies it first; if it is easy, it runs locally (free).
 *  Left out: AI picked by hand, urgent/deadline, Research (needs the web) and whoever writes code. */
async function cheapenIfEasy(task, agent, taskMode) {
  const local = localModel();
  if (!local || task.model || task.modo !== 'normal' || usesWeb(agent) || canWrite(agent)) return taskMode;
  if ((await resolveModel(taskMode.ag)).provider !== 'claude') return taskMode;
  if (!task.dificuldade) {
    try {
      const answer = await llmLoop({ agent: { ...agent, model: local, _soGratis: true }, system: 'You classify tasks. Answer only EASY or HARD.', messages: [{ role: 'user', content: classificationPrompt(task) }], maxTurns: 1 });
      task.dificuldade = readDifficulty(answer) ?? 'dificil'; // when in doubt, stay with Claude
    } catch { task.dificuldade = 'dificil'; }
    log(task, `Difficulty rated by the local AI: ${task.dificuldade === 'facil' ? 'easy' : 'hard'}`);
  }
  if (task.dificuldade !== 'facil') return taskMode;
  log(task, `Easy task: runs on the local AI (${local}), without spending Claude quota`);
  return { ...taskMode, ag: { ...agent, model: local, _soGratis: true }, refletir: false };
}

/** Runs the task and checks the answer: a disguised failure (empty, quota notice, step limit) gets ONE
 *  retry; if it fails again, it becomes an error (with the answer kept) instead of "done". */
const changedFileList = (task, since: number): string[] =>
  task.log.slice(since).map((l) => /^(?:Alterou|Criou|Changed|Created) (.+)$/.exec(l.text)?.[1]).filter(Boolean);

/** Mandatory QA: a task that touched code only finishes with types and tests passing (and build, if it touched the UI). */
async function codeQa(task, changedFiles: string[]) {
  if (!changedFiles.length) return;
  const checks = ['tipos', 'testes', ...(changedFiles.some((f) => /^src\/|^index\.html$/.test(f)) ? ['build'] : [])];
  log(task, `QA: conferindo ${changedFiles.length} arquivo(s) alterado(s) (${checks.join(', ')})`);
  changed();
  for (const c of checks) {
    const r = String(await verifyProject(c, ''));
    if (/FALH/i.test(r.split('\n')[0])) throw new Error(`QA failed (${c}). The changes are still in the files and in git; fix or revert them.\n${r.slice(0, 1500)}`);
    log(task, `QA: ${r.split('\n')[0]}`, { tipo: 'qa' });
  }
}

export async function deliveryVerified(task, agent, depth) {
  const subtasksBefore = state.tasks.filter((t) => t.parentId === task.id).length;
  const logBefore = task.log.length;
  let outcome = await realTask(task, agent, depth);
  let evaluation = evaluateResponse(outcome);
  if (evaluation.ok) {
    await codeQa(task, changedFileList(task, logBefore));
    return outcome;
  }
  // if it already delegated or touched files, a retry would duplicate the work: it becomes an error (the owner decides on retry)
  const delegated = state.tasks.filter((t) => t.parentId === task.id).length > subtasksBefore;
  const wrote = task.log.slice(logBefore).some((l) => /^(?:Alterou|Criou|Changed|Created) /.test(l.text));
  if (delegated || wrote) throw new Error(`suspicious answer (${evaluation.motivo}); not retried because the task already ${delegated ? 'delegated subtasks' : 'changed files'}`);
  log(task, `Suspicious answer (${evaluation.motivo}): trying again`);
  outcome = await realTask(task, agent, depth);
  evaluation = evaluateResponse(outcome);
  if (evaluation.ok) {
    await codeQa(task, changedFileList(task, logBefore));
    return outcome;
  }
  const textValue = String(outcome ?? '').trim();
  throw new Error(`suspicious answer (${evaluation.motivo}) in both attempts${textValue ? `. Last answer: ${textValue.slice(0, 1500)}` : ''}`);
}

export async function runTaskNow(taskId, depth = 0) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return null; // QA: deleted while waiting in the queue
  const agent = findAgent(task.agentId);
  if (!agent) {
    task.status = 'erro';
    task.result = 'Error: this task\'s employee was removed';
    log(task, 'Employee removed: task canceled');
    changed();
    return task.result;
  }
  if (task.status === 'pausada') return task.result; // paused while waiting in the queue
  task.status = 'em_andamento';
  log(task, `${agent.name} started the task`);
  bump(agent.id, 'tasks', +1);
  emit({ type: 'speech', agentId: agent.id, text: `On it: ${task.title}` });
  try {
    if (task.model) log(task, `AI picked for this task: ${task.model}`);
    if (task.modo && task.modo !== 'normal') log(task, task.modo === 'urgente' ? 'Urgent mode: Claude, quick answer' : `Deadline mode${task.prazo ? ` (by ${new Date(task.prazo).toLocaleDateString('en-US')})` : ''}: local AI, free`);
    const simulated = (await resolveModel(agent)).mock;
    const outcome = simulated ? await mockTask(task, agent, depth) : await deliveryVerified(task, agent, depth);
    // a directly requested task that ended by asking the owner something: it is not done, it becomes a decision
    const asked = !simulated && depth === 0 ? decisionFromAnswer(String(outcome ?? ''), agent.id, Date.now(), task.files.length > 0) : null;
    if (asked) throw new NeedsOwner(asked);
    task.result = outcome;
    task.status = 'concluida';
    delete task.pausar;
    if (depth === 0 && !task.parentId) task.revisao = 'pendente'; // main deliverable: waits for the owner's review
    delete task.checkpoint; // done: the partial progress is no longer needed
    log(task, 'Task done');
    emit({ type: 'toast', kind: 'ok', text: `✅ ${agent.name} finished "${task.title}"` });
    emit({ type: 'speech', agentId: agent.id, text: 'Done! ✅' });
  } catch (e) {
    if (e instanceof TaskPaused) {
      delete task.pausar;
      if (task.cancelar) { delete task.cancelar; task.status = 'interrompida'; task.cancelada = true; log(task, 'Canceled by you'); return task.result; }
      task.status = 'pausada';
      task.pausadaEm = Date.now();
      log(task, 'Paused: progress is kept to continue later', { tipo: 'espera' });
      return task.result;
    }
    if (e instanceof NeedsOwner) {
      pauseForOwner(task, agent, e.decision);
      return `The task stopped waiting for an owner decision: ${e.decision.pergunta}`;
    }
    task.status = 'erro';
    task.result = `Error: ${e.message}`;
    log(task, `Error: ${e.message}`);
    emit({ type: 'toast', kind: 'erro', text: `⚠️ ${agent.name}: ${e.message}` });
  } finally {
    task.updatedAt = Date.now();
    bump(agent.id, 'tasks', -1);
    changed();
  }
  return task.result;
}

/** Batch delegation: the subtasks run at the same time and the results come back together. */
export async function delegateBatch(task, agent, depth, taskArr = []) {
  if (!Array.isArray(taskArr) || !taskArr.length) return 'No task given.';
  if (depth >= MAX_DEPTH) return 'Delegation limit reached. Do it yourself.';
  const allowed = new Set(actionablesOf(agent).map((a) => a.id));
  const valid = [], errors = [];
  for (const t of taskArr.slice(0, 8)) {
    const colleague = findAgent(t.agente_id);
    if (!colleague) errors.push(`- ${t.agente_id}: does not exist`);
    else if (!allowed.has(colleague.id)) errors.push(`- ${colleague.name}: is not part of your team`);
    else valid.push({ colega: colleague, t });
  }
  if (!valid.length) return `No task sent:\n${errors.join('\n')}`;

  task.status = 'aguardando';
  bump(agent.id, 'waiting', +1);
  try {
    const results = await Promise.all(valid.map(async ({ colega: peer, t }, i) => {
      const doneWhen = String(t.pronto_quando ?? '').trim().slice(0, 500);
      const sub = createTask({ agentId: peer.id, title: t.titulo, description: `${t.descricao ?? ''}${doneWhen ? `\n\nDone when: ${doneWhen}` : ''}`, parentId: task.id, createdBy: agent.id });
      log(task, `Delegated "${t.titulo}" to ${peer.name}`);
      // the "head" visits the desks one at a time (visual only)
      setTimeout(() => emit({ type: 'visit', from: agent.id, to: peer.id, text: `${peer.name}: ${t.titulo}` }), i * 7000);
      const r = await runTask(sub.id, depth + 1);
      log(task, `${peer.name} returned "${t.titulo}"`);
      return `## Result from ${peer.name} (${t.titulo})${doneWhen ? `\nYou asked for: ${doneWhen}. Check the result against it before using it.` : ''}\n${r}`;
    }));
    return results.join('\n\n') + (errors.length ? `\n\nNot sent:\n${errors.join('\n')}` : '');
  } finally {
    bump(agent.id, 'waiting', -1);
    task.status = 'em_andamento';
  }
}

export async function commonTool(agent, name, input, task) {
  // code reads and writes of a task go to its own branch (V2 / O1)
  return task ? workspaceScope.run({ task }, () => commonToolNow(agent, name, input, task)) : commonToolNow(agent, name, input, task);
}

async function commonToolNow(agent, name, input, task) {
  if (name === 'salvar_entrega') {
    const rel = saveDeliverable(agent, input.nome_arquivo, input.conteudo);
    if (task) { task.files.push(rel); log(task, `Saved ${rel}`); changed(); }
    return `Saved to entregas/${rel}`;
  }
  if (name === 'listar_entregas') {
    const f = (input.filtro ?? '').toLowerCase();
    return JSON.stringify(listDeliverables().map((d) => d.path).filter((p) => p.toLowerCase().includes(f)).slice(0, 50));
  }
  // outside text reaches the AI fenced (V2 / O4)
  if (name === 'ler_entrega') return untrusted(`deliverable ${input.caminho}`, readDeliverable(input.caminho));
  if (name === 'buscar_docs') return untrusted('notes search results', searchDocs(String(input.consulta ?? '')));
  if (name === 'ler_doc') return untrusted(`note ${input.caminho}`, readDoc(String(input.caminho ?? '')));
  if (name === 'ler_skill') return readSkill(String(input.nome ?? ''));
  if (name === 'lembrar') {
    const fact = String(input.fato ?? '').trim();
    if (!fact) return 'Erro: write the fact.';
    writeMemory(agent.id, addFact(readMemory(agent.id), fact, new Date().toISOString().slice(0, 10), task?.title ?? 'chat'));
    if (task) log(task, `Remembered: ${fact.slice(0, 120)}`, { tipo: 'memoria' });
    return 'Saved to your memory.';
  }
  if (isMcpTool(name)) {
    const hit = resolveTool(name);
    if (!hit || !hit.connector.enabled) return 'Erro: this connector is not available now.';
    const perm = permissionOf(hit.connector, hit.tool.name);
    if (perm === 'block') return `Erro: the owner blocked ${hit.tool.name} on ${hit.connector.name}.`;
    if (perm === 'ask' && !task?.mcpGrants?.includes(name)) return `Erro: ${hit.tool.name} on ${hit.connector.name} needs the owner's permission. Create a task for it (the owner is asked before it runs).`;
    try {
      // LousIA: one board per task tree, so agents drawing at the same time don't collide (LA-1)
      const raw = await callMcpTool(hit.connector, hit.tool.name, input, task ? rootTaskOf(task).id : null);
      const r = raw.startsWith('Erro:') ? raw : untrusted(`${hit.connector.name} / ${hit.tool.name} result`, raw);
      if (task) log(task, `${hit.connector.name}: ${hit.tool.name}`, { tipo: 'ferramenta', conector: hit.connector.id });
      return r;
    } catch (e) { return `Erro: ${hit.connector.name} did not answer (${e?.message ?? e}).`; }
  }
  if (name === 'criar_skill') {
    if (!hasCapability(findDept(agent.departmentId), 'skills', state.settings)) return 'Your department cannot create skills (capability "Create skills").';
    return writeSkill(String(input.nome ?? 'skill'), String(input.conteudo ?? ''));
  }
  if (name === 'listar_projeto' || name === 'ler_projeto' || name === 'buscar_projeto') {
    if (!readsCode(agent)) return 'Your department cannot read the projects\' code (capability "Read project code").';
    if (name === 'listar_projeto') return untrusted('project listing', listProject(String(input.caminho ?? '')));
    if (name === 'buscar_projeto') return untrusted('project search results', searchProject(String(input.texto ?? ''), String(input.caminho ?? '')));
    return untrusted(`project file ${input.caminho}`, readProject(String(input.caminho ?? ''), input.de, input.ate));
  }
  if (name === 'escrever_arquivo' || name === 'editar_arquivo' || name === 'verificar_projeto') {
    if (!canWrite(agent)) return 'Your department is not allowed to write code.';
    try {
      if (name === 'verificar_projeto') return await verifyProject(String(input.tipo ?? ''), input.caminho ? String(input.caminho) : '');
      const r = name === 'escrever_arquivo'
        ? await writeProjectFile(agent, input.caminho, input.conteudo, input.motivo)
        : await editFile(agent, input.caminho, input.trecho_antigo, input.trecho_novo, input.motivo);
      if (task) { log(task, `${r.existia ? 'Changed' : 'Created'} ${r.rel}`); changed(); }
      return `${r.existia ? 'Changed' : 'Created'} ${r.rel} (${r.linhas} lines, ${r.git}).${r.aviso ? ' ' + r.aviso : ''}`;
    } catch (e) { return `Erro: ${e.message}`; }
  }
  if (name === 'criar_doc') {
    if (!hasCapability(findDept(agent.departmentId), 'notes', state.settings)) return 'Your department cannot save notes (capability "Save notes").';
    return writeDoc(agent, String(input.caminho ?? 'nota.md'), String(input.conteudo ?? ''));
  }
  return null;
}

/**
 * A subtask's question goes to whoever delegated it (V2 / O3, idea from Orca): one short answer from the lead,
 * with the parent task as context, and the work goes on. If the lead can't answer, the agent follows its best
 * assumption and says so; the lead sees the question in its own timeline.
 */
export async function askLead(task, agent, question: string) {
  const parent = state.tasks.find((t) => t.id === task.parentId);
  const lead = findAgent(parent?.agentId ?? task.createdBy);
  const q = question.replace(/\s+/g, ' ').trim().slice(0, 600);
  if (!q) return 'Erro: write the question.';
  if (!lead) return 'Nobody to ask: follow your best assumption and say which one you made.';
  log(task, `Asked ${lead.name}: ${q}`, { tipo: 'pergunta' });
  if (parent) log(parent, `${agent.name} asked: ${q}`, { tipo: 'pergunta' });
  emit({ type: 'visit', from: agent.id, to: lead.id, text: `${agent.name}: ${q.slice(0, 80)}` });
  try {
    const answer = await llmLoop({
      agent: parent ? taskBrain(lead, parent).ag : lead, // a deadline task keeps its free AI
      system: systemPrompt(lead, 'task'),
      messages: [{ role: 'user', content: `You delegated "${task.title}" to ${agent.name} as part of your task "${parent?.title ?? ''}".\n\nYour task:\n${String(parent?.description ?? '').slice(0, 3000)}\n\n${agent.name} asks: ${q}\n\nAnswer in up to 5 sentences, deciding what you can. If only the owner can decide, say "Follow your best assumption and flag it in your report" and suggest which one.` }],
      maxTurns: 1, effort: 'low',
    });
    const text = String(answer ?? '').trim() || 'Follow your best assumption and flag it in your report.';
    log(task, `${lead.name} answered: ${text.slice(0, 300)}`, { tipo: 'pergunta' });
    if (parent) { log(parent, `You answered ${agent.name}: ${text.slice(0, 300)}`, { tipo: 'pergunta' }); changed(); }
    return `${lead.name} answered: ${text}`;
  } catch (e) {
    return `${lead.name} could not answer now (${e?.message ?? e}). Follow your best assumption and flag it in your report.`;
  }
}

export async function realTask(task, agent, depth) {
  const who = task.createdBy === 'dono' ? state.settings.ownerName : findAgent(task.createdBy)?.name ?? 'someone';
  const progress = progressSummary(task.checkpoint);
  if (progress) log(task, `Resuming: ${task.checkpoint.passos.length} step(s) from an earlier attempt`);
  const decisions = decisionsSummary(task.decisoes);
  const adjustments = adjustmentsSummary(task.ajustes);
  const messages = [{ role: 'user', content: `New task (from ${who}):\n\n# ${task.title}\n\n${task.description || ''}${progress ? `\n\n${progress}` : ''}${decisions ? `\n\n${decisions}` : ''}${adjustments ? `\n\n${adjustments}` : ''}` }];
  // only a directly requested task can stop to ask the owner; subtasks answer to their head
  const canAsk = depth === 0 && !task.parentId;
  let asked: Decision | null = null;
  const t0 = Date.now();
  const minMs = Math.max(0, Number(agent.pensarMin) || 0) * 1000;
  const onTool = async (name, input) => {
    if (task.pausar) return 'Stop now: the owner paused the task. Answer only "Paused."';
    if (asked) return 'Stop now: the question was already sent to the owner. Answer only "Waiting for the owner."';
    if (isMcpTool(name)) {
      const hit = resolveTool(name);
      if (hit && permissionOf(hit.connector, hit.tool.name) === 'ask' && !task.mcpGrants?.includes(name)) {
        if (!canAsk) return `Erro: ${hit.connector.name} / ${hit.tool.name} needs the owner's permission. Do without it and tell whoever asked that this tool needs permission.`;
        asked = mcpPermissionDecision(agent.id, hit.connector.name, hit.connector.id, hit.tool.name, name, input);
        log(task, `Asked permission for ${hit.connector.name} / ${hit.tool.name}`, { tipo: 'ferramenta' });
        return 'Permission requested from the owner. Stop now and answer only "Waiting for the owner."; the task continues when they answer.';
      }
    }
    if (name === 'perguntar_chefe' && !canAsk) {
      const answer = await askLead(task, agent, String(input.pergunta ?? ''));
      task.checkpoint = addStep(task.checkpoint, name, input, answer);
      changed();
      return answer;
    }
    if (name === 'pedir_decisao' && canAsk) {
      const { decision, error } = decisionFromTool(input, agent.id);
      if (error) return `Erro: ${error}`;
      asked = decision;
      log(task, 'Used pedir_decisao', { tipo: 'ferramenta' });
      return 'Question sent to the owner. Stop now and answer only "Waiting for the owner."; the task continues when they answer.';
    }
    const r = name === 'delegar_tarefas'
      ? await delegateBatch(task, agent, depth, input.tarefas)
      : (await commonTool(agent, name, input, task)) ?? 'Unknown tool';
    task.checkpoint = addStep(task.checkpoint, name, input, r); // saved along with the state
    log(task, `Used ${name}`, { tipo: 'ferramenta' });
    changed();
    return r;
  };
  const modeName = await cheapenIfEasy(task, agent, taskBrain(agent, task));
  // each AI call of this task adds to task.uso (V2 / O7: real cost per task)
  const resultValue = await usageScope.run({ task }, () => llmLoop({
    aoEvento: ({ tipo: typeName, texto: textArg, ia, ms }) => { log(task, textArg, { tipo: typeName, ia, ms }); changed(); },
    agent: modeName.ag,
    system: systemPrompt(agent, 'task'),
    effort: modeName.effort, // high effort only in the final review
    web: usesWeb(agent) && !modeName.semWeb, maxTurns: canWrite(agent) ? 40 : undefined,
    messages,
    tools: canAsk ? [...toolsFor(agent, 'task'), TOOL_ASK_OWNER] : task.parentId ? [...toolsFor(agent, 'task'), TOOL_ASK_LEAD] : toolsFor(agent, 'task'),
    onTool,
  }));
  if (asked) throw new NeedsOwner(asked);
  if (task.pausar) throw new TaskPaused();
  return minMs && modeName.refletir ? reflect({ agent: modeName.ag, task, pedido: messages[0].content, resultado: resultValue, t0, minMs }) : resultValue;
}

// ---------- MINIMUM THINKING TIME ----------
// Agents with "pensarMin" (seconds) don't deliver their first answer: they review their own draft
// (critique + better version, up to 2 times) and, if the minimum time hasn't passed yet, wait out the rest before delivering.
export const MAX_REFLECTIONS = 1; // one high-effort review is enough (each one resends the whole task)
export async function reflect({ agent, task, pedido: request, resultado: resultValue, t0, minMs }) {
  let current = resultValue;
  const tools = toolsFor(agent, 'task').filter((t) => !['delegar_tarefas', 'escrever_arquivo', 'editar_arquivo'].includes(t.name)); // the review doesn't rewrite code
  const onTool = async (name, input) => (await commonTool(agent, name, input, task)) ?? 'Unknown tool';
  for (let i = 1; i <= MAX_REFLECTIONS && Date.now() - t0 < minMs; i++) {
    log(task, `Reflection ${i}: ${agent.name} is reviewing its own draft`);
    emit({ type: 'speech', agentId: agent.id, text: i === 1 ? 'Let me review this carefully…' : 'Just one more review…' });
    try {
      const reviewed = await llmLoop({
        agent,
        system: systemPrompt(agent, 'task'),
        effort: 'high',
        messages: [{ role: 'user', content: `Original task:\n${request}\n\nYour current draft:\n${current}\n\nNow review it as a demanding critic: what is vague, wrong, missing or not backed by what you read? Really check (read files if needed) and fix it. Answer ONLY with the improved, complete final version, without commenting on the review.` }],
        tools,
        onTool,
      });
      if (reviewed && !/^I stopped here/.test(reviewed)) current = reviewed;
    } catch (e) { log(task, `Reflection ${i} failed: ${e.message}`); break; }
  }
  const missing = minMs - (Date.now() - t0);
  if (missing > 0) {
    log(task, `Thinking ${Math.ceil(missing / 1000)} s more before delivering`);
    for (let r = missing; r > 0; r -= 15000) {
      emit({ type: 'speech', agentId: agent.id, text: 'Thinking… 🤔' });
      await new Promise((ok) => setTimeout(ok, Math.min(15000, r)));
    }
  }
  return current;
}

// ---------- chat ----------
export async function chat(agentId, text, { falado: spoken = false } = {}) {
  const agent = findAgent(agentId);
  if (!agent) throw new Error('Employee not found');
  const history = (state.chats[agentId] ??= []);
  history.push({ role: 'user', content: text, at: Date.now(), ...(spoken && { falado: true }) });
  changed();
  bump(agentId, 'chat', +1);
  try {
    let reply;
    if ((await resolveModel(agent)).mock) {
      reply = await mockChat(agent, text);
    } else {
      const messages = history.filter((m) => !m.error).slice(-30).map(({ role, content }) => ({ role, content }));
      if (messages[0]?.role === 'assistant') messages.shift();
      if (spoken && messages.at(-1)?.role === 'user') {
        // it came from the microphone and the answer will be read aloud: short, natural speech
        messages[messages.length - 1] = { role: 'user', content: `${messages.at(-1).content}\n\n(Message spoken through the microphone; your answer will be read aloud. Answer briefly, in 1 to 3 natural sentences, with no lists, tables, emojis or markdown.)` };
      }
      reply = await llmLoop({
        agent,
        system: systemPrompt(agent, 'chat'),
        effort: 'low', // chat: quick answer
        web: usesWeb(agent), maxTurns: canWrite(agent) ? 40 : undefined,
        messages,
        tools: toolsFor(agent, 'chat'),
        onTool: async (name, input) => {
          if (name === 'criar_tarefa') {
            const targetPath = findAgent(input.agente_id);
            if (!targetPath) return `There is nobody with id ${input.agente_id}.`;
            if (targetPath.id !== agent.id && !actionablesOf(agent).some((s) => s.id === targetPath.id)) return `${targetPath.name} cannot receive tasks from you.`;
            const t = createTask({ agentId: targetPath.id, title: input.titulo, description: input.descricao, createdBy: agent.id });
            if (targetPath.id !== agent.id) emit({ type: 'visit', from: agent.id, to: targetPath.id, text: `${targetPath.name}, new task: ${t.title}` });
            setTimeout(() => Promise.resolve(runTask(t.id)).catch((e) => console.error('[task]', e.message)), targetPath.id !== agent.id ? 4000 : 500);
            return `Task created (${t.id}) for ${targetPath.name}.`;
          }
          return (await commonTool(agent, name, input, null)) ?? 'Unknown tool';
        },
      });
    }
    reply = reply || '(no answer)';
    history.push({ role: 'assistant', content: reply, at: Date.now() });
    emit({ type: 'speech', agentId, text: reply.slice(0, 80) + (reply.length > 80 ? '…' : '') });
    return reply;
  } catch (e) {
    // keep the owner's message and show the error in the chat
    history.push({ role: 'assistant', content: `⚠️ I could not answer: ${e.message}`, error: true, at: Date.now() });
    emit({ type: 'toast', kind: 'erro', text: `⚠️ ${agent.name}: ${e.message}` });
    return `⚠️ ${e.message}`;
  } finally {
    bump(agentId, 'chat', -1);
  }
}

// ---------- SIMULATION MODE (no AI) ----------
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function mockTask(task, agent, depth) {
  await sleep(2000 + Math.random() * 2000);
  const dept = findDept(agent.departmentId);
  let extra = '';
  const subs = subordinates(agent);
  if (subs.length && depth < MAX_DEPTH) {
    const chosen = rankOf(agent) === 'diretora' ? subs.sort(() => Math.random() - 0.5).slice(0, 2) : subs.slice(0, 1);
    const r = await delegateBatch(task, agent, depth, chosen.map((o) => ({
      agente_id: o.id, titulo: `Part of: ${task.title}`, descricao: `Contribution from ${o.name}`,
    })));
    extra = `\n\n${r}`;
  }
  await sleep(1000);
  const md = `# ${task.title}\n\n*(simulation mode: no AI connected)*\n\n` +
    `**Assignee:** ${agent.name}, ${agent.role} (${dept?.name})\n\n` +
    `1. Understood the request: ${task.description || task.title}\n2. Organized the steps.\n3. Next steps ready.${extra}`;
  if (depth === 0) task.files.push(saveDeliverable(agent, `${task.title}.md`, md));
  return md;
}

export async function mockChat(agent, text) {
  await sleep(1000 + Math.random() * 1200);
  return `Hi, this is ${agent.name} (${agent.role}). I am in simulation mode, with no AI connected. Pick my brain in ✏️ so I can really answer about "${text.slice(0, 60)}".`;
}

// The rest of the app imports from agents.ts; the parts live in this folder (server/team/).
export { subordinates, actionablesOf } from './hierarchy.ts';
export { saveDeliverable, listDeliverables, readDeliverable, searchDocs, readDoc } from './documents.ts';
export { beginMeeting, closeMeeting, speakInMeeting } from './meeting.ts';
export { radarInfo, runRoutine, refreshRadar, routinesInfo, startRoutines, setTrigger, TRIGGERS, saveRoutine, deleteRoutine } from './routines.ts';
import { fireEvent } from './routines.ts';
