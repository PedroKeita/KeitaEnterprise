// Os funcionários: cada agente é uma IA com cargo, nível, personalidade e ferramentas.
// Cada agente usa um "cérebro" (Claude Pro, Gemini ou modelo local), veja providers.ts.
//
// Hierarquia:
//   👑 diretora  → coordena os chefes de todos os departamentos
//   ⭐ chefe     → planeja o trabalho do departamento (Claude)
//   🤝 braço     → detalha instruções, distribui para as salas e revisa (Gemini)
//   🔧 agente    → executa tarefas pequenas e específicas na sua sala (modelo local)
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

import { addStep, progressSummary } from '../core/checkpoint.ts';
import { readDifficulty, classificationPrompt } from '../core/difficulty.ts';
import { evaluateResponse } from '../core/response.ts';
import type { NewTask } from '../core/types.ts';
import { MAX_DEPTH, bump, rankOf, subordinates, actionablesOf, READERS, systemPrompt } from './hierarchy.ts';
import { toolsFor, TOOL_ASK_OWNER } from './tools.ts';
import { decisionFromTool, decisionFromAnswer, ownerAnswer, decisionsSummary, type Decision } from '../core/decision.ts';
import { saveDeliverable, listDeliverables, readDeliverable, searchDocs, readDoc, writeDoc } from './documents.ts';
// ---------- tarefas ----------
export const MODES = ['urgente', 'normal', 'prazo'];
export function createTask({ agentId, title, description, parentId = null, createdBy = 'dono', modo: modeName, prazo: dueAt = null, model = '' }: NewTask) {
  const agent = findAgent(agentId);
  if (!agent) throw new Error(`Funcionário ${agentId} não existe`);
  const now = Date.now();
  const task = {
    id: id('tsk'), agentId, title, description, parentId, createdBy,
    // urgente: Claude em esforço baixo · prazo: só IA local/gratuita, uma por vez · normal: cérebro do cargo
    modo: MODES.includes(modeName) ? modeName : (parentId && state.tasks.find((t) => t.id === parentId)?.modo) || 'normal',
    prazo: dueAt || (parentId && state.tasks.find((t) => t.id === parentId)?.prazo) || null,
    model: model || '', // IA escolhida à mão para esta tarefa ('' = automático)
    status: 'pendente', result: null, files: [], log: [], createdAt: now, updatedAt: now,
  };
  state.tasks.push(task);
  changed();
  return task;
}

export function log(task, text, extra: { tipo?: string; ia?: string; ms?: number } = {}) {
  task.log.push({ at: Date.now(), text, ...extra });
  task.updatedAt = Date.now();
}

/** A tarefa parou para o dono decidir (não é erro: ela retoma com a resposta). */
export class NeedsOwner extends Error {
  decision: Decision;
  constructor(decision: Decision) { super('Precisa de uma decisão do dono'); this.decision = decision; }
}

/** Para a tarefa e guarda a pergunta para a tela Decisões. */
function pauseForOwner(task, agent, decision: Decision) {
  task.status = 'precisa_dono';
  task.decisao = decision;
  log(task, `${agent.name} parou para perguntar: ${decision.pergunta}`, { tipo: 'espera' });
  emit({ type: 'decisao', taskId: task.id, agentId: agent.id, pergunta: decision.pergunta, titulo: task.title });
  emit({ type: 'speech', agentId: agent.id, text: 'Preciso de uma decisão sua ✋' });
}

/** O dono respondeu: guarda a resposta, volta a tarefa para a fila e roda de novo (continua de onde parou). */
export function answerDecision(taskId: string, choice: unknown, freeText: unknown) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Tarefa não encontrada');
  if (task.status !== 'precisa_dono' || !task.decisao) throw new Error('Esta tarefa não está esperando uma decisão');
  const d = task.decisao as Decision;
  const { resposta, error } = ownerAnswer(d, choice, freeText);
  if (error) throw new Error(error);
  (task.decisoes ??= []).push({ pergunta: d.pergunta, resposta, rascunho: d.rascunho, em: Date.now() });
  delete task.decisao;
  task.status = 'pendente';
  log(task, `Você decidiu: ${resposta}`);
  changed();
  return runTask(task.id);
}

// tarefas com prazo usam a IA local, que roda uma de cada vez no PC: entram numa fila
export let localQueue = Promise.resolve();
export function runTask(taskId, depth = 0) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (task?.modo !== 'prazo' || depth > 0 || task.parentId) return runTaskNow(taskId, depth); // subtarefas não entram na fila (o pai já está nela)
  if (task.status === 'pendente') log(task, 'Na fila da IA local (tarefa com prazo, sem custo)');
  const turnPromise = localQueue.then(() => runTaskNow(taskId, depth));
  localQueue = turnPromise.catch(() => {});
  return turnPromise;
}

/** Cérebro e esforço conforme o modo da tarefa. */
export function taskBrain(agent, task) {
  const research = agent.departmentId === 'dep_pesquisa'; // pesquisa precisa da busca web do Claude
  if (task.model) {
    // IA escolhida à mão na tarefa: vale acima da regra de urgência
    const free = /^(ollama|gemini):/.test(task.model);
    return { ag: { ...agent, model: task.model, _soGratis: task.modo === 'prazo' && free }, effort: task.modo === 'urgente' ? 'low' : ['diretora', 'chefe'].includes(rankOf(agent)) ? 'medium' : 'low', refletir: task.modo !== 'urgente' };
  }
  if (task.modo === 'urgente') return { ag: providers.claude.available ? { ...agent, model: 'claude:sonnet' } : agent, effort: 'low', refletir: false };
  if (task.modo === 'prazo') { // com prazo é sem custo para todos, inclusive a Pesquisa (fica sem busca na internet)
    const local = providers.ollama.models.length ? `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}` : null;
    const freeTier = local ?? (process.env.GEMINI_API_KEY ? `gemini:${GEMINI_RIGHT_HAND}` : null);
    if (freeTier) return { ag: { ...agent, model: freeTier, _soGratis: true }, effort: 'low', refletir: true, semWeb: research };
  }
  return { ag: agent, effort: ['diretora', 'chefe'].includes(rankOf(agent)) ? 'medium' : 'low', refletir: true };
}

const localModel = () => (providers.ollama.models.length ? `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}` : null);

/** Tarefa normal que iria para o Claude: a IA local classifica antes; se for fácil, roda na local (sem custo).
 *  Fica de fora: IA escolhida à mão, urgente/prazo, Pesquisa (precisa da web) e quem escreve código. */
async function cheapenIfEasy(task, agent, taskMode) {
  const local = localModel();
  if (!local || task.model || task.modo !== 'normal' || agent.departmentId === 'dep_pesquisa' || canWrite(agent)) return taskMode;
  if ((await resolveModel(taskMode.ag)).provider !== 'claude') return taskMode;
  if (!task.dificuldade) {
    try {
      const answer = await llmLoop({ agent: { ...agent, model: local, _soGratis: true }, system: 'Você classifica tarefas. Responda só FACIL ou DIFICIL.', messages: [{ role: 'user', content: classificationPrompt(task) }], maxTurns: 1 });
      task.dificuldade = readDifficulty(answer) ?? 'dificil'; // na dúvida, fica com o Claude
    } catch { task.dificuldade = 'dificil'; }
    log(task, `Dificuldade avaliada pela IA local: ${task.dificuldade === 'facil' ? 'fácil' : 'difícil'}`);
  }
  if (task.dificuldade !== 'facil') return taskMode;
  log(task, `Tarefa fácil: roda na IA local (${local}), sem gastar cota do Claude`);
  return { ...taskMode, ag: { ...agent, model: local, _soGratis: true }, refletir: false };
}

/** Roda a tarefa e confere a resposta: falha disfarçada (vazia, aviso de cota, limite de passos) ganha UMA
 *  nova tentativa; se falhar de novo, vira erro (com a resposta guardada) em vez de "concluída". */
const changedFileList = (task, since: number): string[] =>
  task.log.slice(since).map((l) => /^(?:Alterou|Criou) (.+)$/.exec(l.text)?.[1]).filter(Boolean);

/** QA obrigatório: tarefa que mexeu em código só conclui com tipos e testes passando (e build, se mexeu na interface). */
async function codeQa(task, changedFiles: string[]) {
  if (!changedFiles.length) return;
  const checks = ['tipos', 'testes', ...(changedFiles.some((f) => /^src\/|^index\.html$/.test(f)) ? ['build'] : [])];
  log(task, `QA: conferindo ${changedFiles.length} arquivo(s) alterado(s) (${checks.join(', ')})`);
  changed();
  for (const c of checks) {
    const r = String(await verifyProject(c, ''));
    if (/FALH/i.test(r.split('\n')[0])) throw new Error(`QA reprovou (${c}). As mudanças continuam nos arquivos e no git; corrija ou reverta.\n${r.slice(0, 1500)}`);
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
  // se já delegou ou mexeu em arquivos, repetir duplicaria o trabalho: vira erro direto (o dono decide o retry)
  const delegated = state.tasks.filter((t) => t.parentId === task.id).length > subtasksBefore;
  const wrote = task.log.slice(logBefore).some((l) => /^(Alterou|Criou) /.test(l.text));
  if (delegated || wrote) throw new Error(`resposta suspeita (${evaluation.motivo}); não repeti porque a tarefa já ${delegated ? 'delegou subtarefas' : 'alterou arquivos'}`);
  log(task, `Resposta suspeita (${evaluation.motivo}): tentando de novo`);
  outcome = await realTask(task, agent, depth);
  evaluation = evaluateResponse(outcome);
  if (evaluation.ok) {
    await codeQa(task, changedFileList(task, logBefore));
    return outcome;
  }
  const textValue = String(outcome ?? '').trim();
  throw new Error(`resposta suspeita (${evaluation.motivo}) nas 2 tentativas${textValue ? `. Última resposta: ${textValue.slice(0, 1500)}` : ''}`);
}

export async function runTaskNow(taskId, depth = 0) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return null; // QA: apagada enquanto esperava na fila
  const agent = findAgent(task.agentId);
  if (!agent) {
    task.status = 'erro';
    task.result = 'Erro: o funcionário desta tarefa foi removido';
    log(task, 'Funcionário removido: tarefa cancelada');
    changed();
    return task.result;
  }
  task.status = 'em_andamento';
  log(task, `${agent.name} começou a tarefa`);
  bump(agent.id, 'tasks', +1);
  emit({ type: 'speech', agentId: agent.id, text: `Mãos à obra: ${task.title}` });
  try {
    if (task.model) log(task, `IA escolhida para esta tarefa: ${task.model}`);
    if (task.modo && task.modo !== 'normal') log(task, task.modo === 'urgente' ? 'Modo urgente: Claude, resposta rápida' : `Modo com prazo${task.prazo ? ` (até ${new Date(task.prazo).toLocaleDateString('pt-BR')})` : ''}: IA local, sem custo`);
    const simulated = (await resolveModel(agent)).mock;
    const outcome = simulated ? await mockTask(task, agent, depth) : await deliveryVerified(task, agent, depth);
    // tarefa pedida direto que terminou perguntando algo ao dono: não está concluída, vira decisão
    const asked = !simulated && depth === 0 ? decisionFromAnswer(String(outcome ?? ''), agent.id, Date.now(), task.files.length > 0) : null;
    // TEMPORARY (phase 2 diagnosis): remove once the fallback rule is confirmed to fire
    if (depth === 0) console.log(`[decisao] ${task.id} ${agent.name}: simulated=${simulated} found=${asked ? `"${asked.pergunta}" (${asked.opcoes.length} options)` : 'nothing'}`);
    if (asked) throw new NeedsOwner(asked);
    task.result = outcome;
    task.status = 'concluida';
    delete task.checkpoint; // concluída: o progresso parcial não serve mais
    log(task, 'Tarefa concluída');
    emit({ type: 'toast', kind: 'ok', text: `✅ ${agent.name} concluiu "${task.title}"` });
    emit({ type: 'speech', agentId: agent.id, text: 'Pronto! ✅' });
  } catch (e) {
    if (e instanceof NeedsOwner) {
      console.log(`[decisao] ${task.id} ${agent.name}: paused (origem=${e.decision.origem}) "${e.decision.pergunta}"`); // TEMPORARY
      pauseForOwner(task, agent, e.decision);
      return `A tarefa parou esperando uma decisão do dono: ${e.decision.pergunta}`;
    }
    task.status = 'erro';
    task.result = `Erro: ${e.message}`;
    log(task, `Erro: ${e.message}`);
    emit({ type: 'toast', kind: 'erro', text: `⚠️ ${agent.name}: ${e.message}` });
  } finally {
    task.updatedAt = Date.now();
    bump(agent.id, 'tasks', -1);
    changed();
  }
  return task.result;
}

/** Delegação em lote: as subtarefas rodam ao mesmo tempo e os resultados voltam juntos. */
export async function delegateBatch(task, agent, depth, taskArr = []) {
  if (!Array.isArray(taskArr) || !taskArr.length) return 'Nenhuma tarefa informada.';
  if (depth >= MAX_DEPTH) return 'Limite de delegação atingido. Faça você mesmo.';
  const allowed = new Set(actionablesOf(agent).map((a) => a.id));
  const valid = [], errors = [];
  for (const t of taskArr.slice(0, 8)) {
    const colleague = findAgent(t.agente_id);
    if (!colleague) errors.push(`- ${t.agente_id}: não existe`);
    else if (!allowed.has(colleague.id)) errors.push(`- ${colleague.name}: não faz parte da sua equipe`);
    else valid.push({ colega: colleague, t });
  }
  if (!valid.length) return `Nenhuma tarefa enviada:\n${errors.join('\n')}`;

  task.status = 'aguardando';
  bump(agent.id, 'waiting', +1);
  try {
    const results = await Promise.all(valid.map(async ({ colega: peer, t }, i) => {
      const sub = createTask({ agentId: peer.id, title: t.titulo, description: t.descricao, parentId: task.id, createdBy: agent.id });
      log(task, `Delegou "${t.titulo}" para ${peer.name}`);
      // o "chefe" passa nas mesas uma de cada vez (só visual)
      setTimeout(() => emit({ type: 'visit', from: agent.id, to: peer.id, text: `${peer.name}: ${t.titulo}` }), i * 7000);
      const r = await runTask(sub.id, depth + 1);
      log(task, `${peer.name} devolveu "${t.titulo}"`);
      return `## Resultado de ${peer.name} (${t.titulo})\n${r}`;
    }));
    return results.join('\n\n') + (errors.length ? `\n\nNão enviadas:\n${errors.join('\n')}` : '');
  } finally {
    bump(agent.id, 'waiting', -1);
    task.status = 'em_andamento';
  }
}

export async function commonTool(agent, name, input, task) {
  if (name === 'salvar_entrega') {
    const rel = saveDeliverable(agent, input.nome_arquivo, input.conteudo);
    if (task) { task.files.push(rel); log(task, `Salvou ${rel}`); changed(); }
    return `Salvo em entregas/${rel}`;
  }
  if (name === 'listar_entregas') {
    const f = (input.filtro ?? '').toLowerCase();
    return JSON.stringify(listDeliverables().map((d) => d.path).filter((p) => p.toLowerCase().includes(f)).slice(0, 50));
  }
  if (name === 'ler_entrega') return readDeliverable(input.caminho);
  if (name === 'buscar_docs') return searchDocs(String(input.consulta ?? ''));
  if (name === 'ler_doc') return readDoc(String(input.caminho ?? ''));
  if (name === 'ler_skill') return readSkill(String(input.nome ?? ''));
  if (name === 'criar_skill') {
    if (agent.departmentId !== 'dep_docs') return 'Só o departamento de Documentação cria skills.';
    return writeSkill(String(input.nome ?? 'skill'), String(input.conteudo ?? ''));
  }
  if (name === 'listar_projeto' || name === 'ler_projeto' || name === 'buscar_projeto') {
    if (!READERS.includes(agent.departmentId) && !canWrite(agent)) return 'Só os departamentos de UX, QA, Arquitetura e quem escreve código leem o código dos projetos.';
    if (name === 'listar_projeto') return listProject(String(input.caminho ?? ''));
    if (name === 'buscar_projeto') return searchProject(String(input.texto ?? ''), String(input.caminho ?? ''));
    return readProject(String(input.caminho ?? ''), input.de, input.ate);
  }
  if (name === 'escrever_arquivo' || name === 'editar_arquivo' || name === 'verificar_projeto') {
    if (!canWrite(agent)) return 'Seu departamento não tem permissão para escrever código.';
    try {
      if (name === 'verificar_projeto') return await verifyProject(String(input.tipo ?? ''), input.caminho ? String(input.caminho) : '');
      const r = name === 'escrever_arquivo'
        ? await writeProjectFile(agent, input.caminho, input.conteudo, input.motivo)
        : await editFile(agent, input.caminho, input.trecho_antigo, input.trecho_novo, input.motivo);
      if (task) { log(task, `${r.existia ? 'Alterou' : 'Criou'} ${r.rel}`); changed(); }
      return `${r.existia ? 'Alterado' : 'Criado'} ${r.rel} (${r.linhas} linhas, ${r.git}).${r.aviso ? ' ' + r.aviso : ''}`;
    } catch (e) { return `Erro: ${e.message}`; }
  }
  if (name === 'criar_doc') {
    if (agent.departmentId !== 'dep_docs') return 'Só o departamento de Documentação pode escrever no Obsidian.';
    return writeDoc(agent, String(input.caminho ?? 'nota.md'), String(input.conteudo ?? ''));
  }
  return null;
}

export async function realTask(task, agent, depth) {
  const who = task.createdBy === 'dono' ? state.settings.ownerName : findAgent(task.createdBy)?.name ?? 'alguém';
  const progress = progressSummary(task.checkpoint);
  if (progress) log(task, `Retomando: ${task.checkpoint.passos.length} passo(s) de uma tentativa anterior`);
  const decisions = decisionsSummary(task.decisoes);
  const messages = [{ role: 'user', content: `Nova tarefa (de ${who}):\n\n# ${task.title}\n\n${task.description || ''}${progress ? `\n\n${progress}` : ''}${decisions ? `\n\n${decisions}` : ''}` }];
  // só a tarefa pedida direto pode parar para perguntar ao dono; subtarefas respondem ao chefe
  const canAsk = depth === 0 && !task.parentId;
  let asked: Decision | null = null;
  const t0 = Date.now();
  const minMs = Math.max(0, Number(agent.pensarMin) || 0) * 1000;
  const onTool = async (name, input) => {
    if (asked) return 'Pare agora: a pergunta já foi enviada ao dono. Responda só "Aguardando o dono."';
    if (name === 'pedir_decisao' && canAsk) {
      const { decision, error } = decisionFromTool(input, agent.id);
      if (error) return `Erro: ${error}`;
      asked = decision;
      log(task, 'Usou pedir_decisao', { tipo: 'ferramenta' });
      return 'Pergunta enviada ao dono. Pare agora e responda só "Aguardando o dono."; a tarefa continua quando ele responder.';
    }
    const r = name === 'delegar_tarefas'
      ? await delegateBatch(task, agent, depth, input.tarefas)
      : (await commonTool(agent, name, input, task)) ?? 'Ferramenta desconhecida';
    task.checkpoint = addStep(task.checkpoint, name, input, r); // salvo junto com o estado
    log(task, `Usou ${name}`, { tipo: 'ferramenta' });
    changed();
    return r;
  };
  const modeName = await cheapenIfEasy(task, agent, taskBrain(agent, task));
  const resultValue = await llmLoop({
    aoEvento: ({ tipo: typeName, texto: textArg, ia, ms }) => { log(task, textArg, { tipo: typeName, ia, ms }); changed(); },
    agent: modeName.ag,
    system: systemPrompt(agent, 'task'),
    effort: modeName.effort, // esforço alto só na revisão final
    web: agent.departmentId === 'dep_pesquisa' && !modeName.semWeb, maxTurns: canWrite(agent) ? 40 : undefined,
    messages,
    tools: canAsk ? [...toolsFor(agent, 'task'), TOOL_ASK_OWNER] : toolsFor(agent, 'task'),
    onTool,
  });
  if (asked) throw new NeedsOwner(asked);
  return minMs && modeName.refletir ? reflect({ agent: modeName.ag, task, pedido: messages[0].content, resultado: resultValue, t0, minMs }) : resultValue;
}

// ---------- TEMPO MÍNIMO PARA PENSAR ----------
// Agentes com "pensarMin" (segundos) não entregam na primeira resposta: revisam o próprio rascunho
// (crítica + versão melhor, até 2 vezes) e, se ainda não deu o tempo mínimo, esperam o resto antes de entregar.
export const MAX_REFLECTIONS = 1; // uma revisão em esforço alto basta (cada uma reenvia a tarefa inteira)
export async function reflect({ agent, task, pedido: request, resultado: resultValue, t0, minMs }) {
  let current = resultValue;
  const tools = toolsFor(agent, 'task').filter((t) => !['delegar_tarefas', 'escrever_arquivo', 'editar_arquivo'].includes(t.name)); // a revisão não reescreve código
  const onTool = async (name, input) => (await commonTool(agent, name, input, task)) ?? 'Ferramenta desconhecida';
  for (let i = 1; i <= MAX_REFLECTIONS && Date.now() - t0 < minMs; i++) {
    log(task, `Reflexão ${i}: ${agent.name} está revisando o próprio rascunho`);
    emit({ type: 'speech', agentId: agent.id, text: i === 1 ? 'Deixa eu revisar com calma…' : 'Só mais uma revisão…' });
    try {
      const reviewed = await llmLoop({
        agent,
        system: systemPrompt(agent, 'task'),
        effort: 'high',
        messages: [{ role: 'user', content: `Tarefa original:\n${request}\n\nSeu rascunho atual:\n${current}\n\nAgora revise como um crítico exigente: o que está vago, errado, faltando ou sem base no que você leu? Confira de verdade (leia arquivos se precisar) e corrija. Responda SOMENTE com a versão final melhorada e completa, sem comentar a revisão.` }],
        tools,
        onTool,
      });
      if (reviewed && !/^Parei aqui/.test(reviewed)) current = reviewed;
    } catch (e) { log(task, `Reflexão ${i} falhou: ${e.message}`); break; }
  }
  const missing = minMs - (Date.now() - t0);
  if (missing > 0) {
    log(task, `Pensando mais ${Math.ceil(missing / 1000)} s antes de entregar`);
    for (let r = missing; r > 0; r -= 15000) {
      emit({ type: 'speech', agentId: agent.id, text: 'Pensando… 🤔' });
      await new Promise((ok) => setTimeout(ok, Math.min(15000, r)));
    }
  }
  return current;
}

// ---------- conversa ----------
export async function chat(agentId, text, { falado: spoken = false } = {}) {
  const agent = findAgent(agentId);
  if (!agent) throw new Error('Funcionário não encontrado');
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
        // veio do microfone e a resposta vai ser lida em voz alta: fala curta e natural
        messages[messages.length - 1] = { role: 'user', content: `${messages.at(-1).content}\n\n(Mensagem falada pelo microfone; sua resposta será lida em voz alta. Responda curto, em 1 a 3 frases naturais, sem listas, tabelas, emojis nem markdown.)` };
      }
      reply = await llmLoop({
        agent,
        system: systemPrompt(agent, 'chat'),
        effort: 'low', // conversa: resposta rápida
        web: agent.departmentId === 'dep_pesquisa', maxTurns: canWrite(agent) ? 40 : undefined,
        messages,
        tools: toolsFor(agent, 'chat'),
        onTool: async (name, input) => {
          if (name === 'criar_tarefa') {
            const targetPath = findAgent(input.agente_id);
            if (!targetPath) return `Não existe ninguém com id ${input.agente_id}.`;
            if (targetPath.id !== agent.id && !actionablesOf(agent).some((s) => s.id === targetPath.id)) return `${targetPath.name} não pode receber tarefas suas.`;
            const t = createTask({ agentId: targetPath.id, title: input.titulo, description: input.descricao, createdBy: agent.id });
            if (targetPath.id !== agent.id) emit({ type: 'visit', from: agent.id, to: targetPath.id, text: `${targetPath.name}, tarefa nova: ${t.title}` });
            setTimeout(() => Promise.resolve(runTask(t.id)).catch((e) => console.error('[tarefa]', e.message)), targetPath.id !== agent.id ? 4000 : 500);
            return `Tarefa criada (${t.id}) para ${targetPath.name}.`;
          }
          return (await commonTool(agent, name, input, null)) ?? 'Ferramenta desconhecida';
        },
      });
    }
    reply = reply || '(sem resposta)';
    history.push({ role: 'assistant', content: reply, at: Date.now() });
    emit({ type: 'speech', agentId, text: reply.slice(0, 80) + (reply.length > 80 ? '…' : '') });
    return reply;
  } catch (e) {
    // mantém a mensagem do dono e mostra o erro na conversa
    history.push({ role: 'assistant', content: `⚠️ Não consegui responder: ${e.message}`, error: true, at: Date.now() });
    emit({ type: 'toast', kind: 'erro', text: `⚠️ ${agent.name}: ${e.message}` });
    return `⚠️ ${e.message}`;
  } finally {
    bump(agentId, 'chat', -1);
  }
}

// ---------- MODO SIMULAÇÃO (sem IA) ----------
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function mockTask(task, agent, depth) {
  await sleep(2000 + Math.random() * 2000);
  const dept = findDept(agent.departmentId);
  let extra = '';
  const subs = subordinates(agent);
  if (subs.length && depth < MAX_DEPTH) {
    const chosen = rankOf(agent) === 'diretora' ? subs.sort(() => Math.random() - 0.5).slice(0, 2) : subs.slice(0, 1);
    const r = await delegateBatch(task, agent, depth, chosen.map((o) => ({
      agente_id: o.id, titulo: `Parte de: ${task.title}`, descricao: `Contribuição de ${o.name}`,
    })));
    extra = `\n\n${r}`;
  }
  await sleep(1000);
  const md = `# ${task.title}\n\n*(modo simulação: sem IA conectada)*\n\n` +
    `**Responsável:** ${agent.name}, ${agent.role} (${dept?.name})\n\n` +
    `1. Entendi o pedido: ${task.description || task.title}\n2. Organizei as etapas.\n3. Próximos passos prontos.${extra}`;
  if (depth === 0) task.files.push(saveDeliverable(agent, `${task.title}.md`, md));
  return md;
}

export async function mockChat(agent, text) {
  await sleep(1000 + Math.random() * 1200);
  return `Oi, aqui é ${agent.name} (${agent.role}). Estou em modo simulação, sem IA conectada. Escolha meu cérebro em ✏️ para eu responder de verdade sobre "${text.slice(0, 60)}".`;
}

// O resto do app importa de agents.ts; as partes moram nesta pasta (server/team/).
export { subordinates, actionablesOf } from './hierarchy.ts';
export { saveDeliverable, listDeliverables, readDeliverable, searchDocs, readDoc } from './documents.ts';
export { beginMeeting, closeMeeting, speakInMeeting } from './meeting.ts';
export { radarInfo, runRoutine, refreshRadar, routinesInfo, startRoutines } from './routines.ts';
