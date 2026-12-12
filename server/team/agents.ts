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
  state, changed, emit, id, findAgent, findDept, findRoom, slug, ENTREGAS_DIR, RANKS,
} from '../core/store.ts';
import { resolveModel, llmLoop, providers, GEMINI_BRACO } from '../ai/providers.ts';
import { seedSkills, readSkill, writeSkill, skillsResumo } from './skills.ts';
import { listarProjeto, lerProjeto, buscarProjeto, raizesProjetos } from '../code/projects.ts';
import { escaparRegex } from '../core/validation.ts';
import { escreverArquivo, editarArquivo, verificarProjeto, podeEscrever } from '../code/writer.ts';

import { adicionarPasso, resumoDoProgresso } from '../core/checkpoint.ts';
import { lerDificuldade, pedidoDeClassificacao } from '../core/difficulty.ts';
import { avaliarResposta } from '../core/response.ts';
import type { NovaTarefa } from '../core/types.ts';
import { MAX_DEPTH, bump, rankOf, subordinates, acionaveis, LEITORES, systemPrompt } from './hierarchy.ts';
import { toolsFor } from './tools.ts';
import { saveDeliverable, listDeliverables, readDeliverable, searchDocs, readDoc, writeDoc } from './documents.ts';
// ---------- tarefas ----------
export const MODOS = ['urgente', 'normal', 'prazo'];
export function createTask({ agentId, title, description, parentId = null, createdBy = 'dono', modo, prazo = null, model = '' }: NovaTarefa) {
  const agent = findAgent(agentId);
  if (!agent) throw new Error(`Funcionário ${agentId} não existe`);
  const now = Date.now();
  const task = {
    id: id('tsk'), agentId, title, description, parentId, createdBy,
    // urgente: Claude em esforço baixo · prazo: só IA local/gratuita, uma por vez · normal: cérebro do cargo
    modo: MODOS.includes(modo) ? modo : (parentId && state.tasks.find((t) => t.id === parentId)?.modo) || 'normal',
    prazo: prazo || (parentId && state.tasks.find((t) => t.id === parentId)?.prazo) || null,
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

// tarefas com prazo usam a IA local, que roda uma de cada vez no PC: entram numa fila
export let filaLocal = Promise.resolve();
export function runTask(taskId, depth = 0) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (task?.modo !== 'prazo' || depth > 0 || task.parentId) return runTaskAgora(taskId, depth); // subtarefas não entram na fila (o pai já está nela)
  if (task.status === 'pendente') log(task, 'Na fila da IA local (tarefa com prazo, sem custo)');
  const vez = filaLocal.then(() => runTaskAgora(taskId, depth));
  filaLocal = vez.catch(() => {});
  return vez;
}

/** Cérebro e esforço conforme o modo da tarefa. */
export function cerebroDaTarefa(agent, task) {
  const pesquisa = agent.departmentId === 'dep_pesquisa'; // pesquisa precisa da busca web do Claude
  if (task.model) {
    // IA escolhida à mão na tarefa: vale acima da regra de urgência
    const gratis = /^(ollama|gemini):/.test(task.model);
    return { ag: { ...agent, model: task.model, _soGratis: task.modo === 'prazo' && gratis }, effort: task.modo === 'urgente' ? 'low' : ['diretora', 'chefe'].includes(rankOf(agent)) ? 'medium' : 'low', refletir: task.modo !== 'urgente' };
  }
  if (task.modo === 'urgente') return { ag: providers.claude.available ? { ...agent, model: 'claude:sonnet' } : agent, effort: 'low', refletir: false };
  if (task.modo === 'prazo') { // com prazo é sem custo para todos, inclusive a Pesquisa (fica sem busca na internet)
    const local = providers.ollama.models.length ? `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}` : null;
    const gratis = local ?? (process.env.GEMINI_API_KEY ? `gemini:${GEMINI_BRACO}` : null);
    if (gratis) return { ag: { ...agent, model: gratis, _soGratis: true }, effort: 'low', refletir: true, semWeb: pesquisa };
  }
  return { ag: agent, effort: ['diretora', 'chefe'].includes(rankOf(agent)) ? 'medium' : 'low', refletir: true };
}

const modeloLocal = () => (providers.ollama.models.length ? `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}` : null);

/** Tarefa normal que iria para o Claude: a IA local classifica antes; se for fácil, roda na local (sem custo).
 *  Fica de fora: IA escolhida à mão, urgente/prazo, Pesquisa (precisa da web) e quem escreve código. */
async function baratearSeFacil(task, agent, modo) {
  const local = modeloLocal();
  if (!local || task.model || task.modo !== 'normal' || agent.departmentId === 'dep_pesquisa' || podeEscrever(agent)) return modo;
  if ((await resolveModel(modo.ag)).provider !== 'claude') return modo;
  if (!task.dificuldade) {
    try {
      const resposta = await llmLoop({ agent: { ...agent, model: local, _soGratis: true }, system: 'Você classifica tarefas. Responda só FACIL ou DIFICIL.', messages: [{ role: 'user', content: pedidoDeClassificacao(task) }], maxTurns: 1 });
      task.dificuldade = lerDificuldade(resposta) ?? 'dificil'; // na dúvida, fica com o Claude
    } catch { task.dificuldade = 'dificil'; }
    log(task, `Dificuldade avaliada pela IA local: ${task.dificuldade === 'facil' ? 'fácil' : 'difícil'}`);
  }
  if (task.dificuldade !== 'facil') return modo;
  log(task, `Tarefa fácil: roda na IA local (${local}), sem gastar cota do Claude`);
  return { ...modo, ag: { ...agent, model: local, _soGratis: true }, refletir: false };
}

/** Roda a tarefa e confere a resposta: falha disfarçada (vazia, aviso de cota, limite de passos) ganha UMA
 *  nova tentativa; se falhar de novo, vira erro (com a resposta guardada) em vez de "concluída". */
const arquivosAlterados = (task, desde: number): string[] =>
  task.log.slice(desde).map((l) => /^(?:Alterou|Criou) (.+)$/.exec(l.text)?.[1]).filter(Boolean);

/** QA obrigatório: tarefa que mexeu em código só conclui com tipos e testes passando (e build, se mexeu na interface). */
async function qaDeCodigo(task, alterados: string[]) {
  if (!alterados.length) return;
  const checagens = ['tipos', 'testes', ...(alterados.some((f) => /^src\/|^index\.html$/.test(f)) ? ['build'] : [])];
  log(task, `QA: conferindo ${alterados.length} arquivo(s) alterado(s) (${checagens.join(', ')})`);
  changed();
  for (const c of checagens) {
    const r = String(await verificarProjeto(c, ''));
    if (/FALH/i.test(r.split('\n')[0])) throw new Error(`QA reprovou (${c}). As mudanças continuam nos arquivos e no git; corrija ou reverta.\n${r.slice(0, 1500)}`);
    log(task, `QA: ${r.split('\n')[0]}`, { tipo: 'qa' });
  }
}

export async function entregaConferida(task, agent, depth) {
  const subtarefasAntes = state.tasks.filter((t) => t.parentId === task.id).length;
  const logAntes = task.log.length;
  let resultado = await realTask(task, agent, depth);
  let aval = avaliarResposta(resultado);
  if (aval.ok) {
    await qaDeCodigo(task, arquivosAlterados(task, logAntes));
    return resultado;
  }
  // se já delegou ou mexeu em arquivos, repetir duplicaria o trabalho: vira erro direto (o dono decide o retry)
  const delegou = state.tasks.filter((t) => t.parentId === task.id).length > subtarefasAntes;
  const escreveu = task.log.slice(logAntes).some((l) => /^(Alterou|Criou) /.test(l.text));
  if (delegou || escreveu) throw new Error(`resposta suspeita (${aval.motivo}); não repeti porque a tarefa já ${delegou ? 'delegou subtarefas' : 'alterou arquivos'}`);
  log(task, `Resposta suspeita (${aval.motivo}): tentando de novo`);
  resultado = await realTask(task, agent, depth);
  aval = avaliarResposta(resultado);
  if (aval.ok) {
    await qaDeCodigo(task, arquivosAlterados(task, logAntes));
    return resultado;
  }
  const texto = String(resultado ?? '').trim();
  throw new Error(`resposta suspeita (${aval.motivo}) nas 2 tentativas${texto ? `. Última resposta: ${texto.slice(0, 1500)}` : ''}`);
}

export async function runTaskAgora(taskId, depth = 0) {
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
    const simulado = (await resolveModel(agent)).mock;
    task.result = simulado ? await mockTask(task, agent, depth) : await entregaConferida(task, agent, depth);
    task.status = 'concluida';
    delete task.checkpoint; // concluída: o progresso parcial não serve mais
    log(task, 'Tarefa concluída');
    emit({ type: 'toast', kind: 'ok', text: `✅ ${agent.name} concluiu "${task.title}"` });
    emit({ type: 'speech', agentId: agent.id, text: 'Pronto! ✅' });
  } catch (e) {
    task.status = 'erro';
    task.result = `Erro: ${e.message}`;
    log(task, `Erro: ${e.message}`);
    emit({ type: 'toast', kind: 'erro', text: `⚠️ ${agent.name}: ${e.message}` });
  } finally {
    task.updatedAt = Date.now();
    bump(agent.id, 'tasks', -1);
  }
  return task.result;
}

/** Delegação em lote: as subtarefas rodam ao mesmo tempo e os resultados voltam juntos. */
export async function delegateBatch(task, agent, depth, tarefas = []) {
  if (!Array.isArray(tarefas) || !tarefas.length) return 'Nenhuma tarefa informada.';
  if (depth >= MAX_DEPTH) return 'Limite de delegação atingido. Faça você mesmo.';
  const allowed = new Set(acionaveis(agent).map((a) => a.id));
  const valid = [], erros = [];
  for (const t of tarefas.slice(0, 8)) {
    const colega = findAgent(t.agente_id);
    if (!colega) erros.push(`- ${t.agente_id}: não existe`);
    else if (!allowed.has(colega.id)) erros.push(`- ${colega.name}: não faz parte da sua equipe`);
    else valid.push({ colega, t });
  }
  if (!valid.length) return `Nenhuma tarefa enviada:\n${erros.join('\n')}`;

  task.status = 'aguardando';
  bump(agent.id, 'waiting', +1);
  try {
    const results = await Promise.all(valid.map(async ({ colega, t }, i) => {
      const sub = createTask({ agentId: colega.id, title: t.titulo, description: t.descricao, parentId: task.id, createdBy: agent.id });
      log(task, `Delegou "${t.titulo}" para ${colega.name}`);
      // o "chefe" passa nas mesas uma de cada vez (só visual)
      setTimeout(() => emit({ type: 'visit', from: agent.id, to: colega.id, text: `${colega.name}: ${t.titulo}` }), i * 7000);
      const r = await runTask(sub.id, depth + 1);
      log(task, `${colega.name} devolveu "${t.titulo}"`);
      return `## Resultado de ${colega.name} (${t.titulo})\n${r}`;
    }));
    return results.join('\n\n') + (erros.length ? `\n\nNão enviadas:\n${erros.join('\n')}` : '');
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
    if (!LEITORES.includes(agent.departmentId) && !podeEscrever(agent)) return 'Só os departamentos de UX, QA, Arquitetura e quem escreve código leem o código dos projetos.';
    if (name === 'listar_projeto') return listarProjeto(String(input.caminho ?? ''));
    if (name === 'buscar_projeto') return buscarProjeto(String(input.texto ?? ''), String(input.caminho ?? ''));
    return lerProjeto(String(input.caminho ?? ''), input.de, input.ate);
  }
  if (name === 'escrever_arquivo' || name === 'editar_arquivo' || name === 'verificar_projeto') {
    if (!podeEscrever(agent)) return 'Seu departamento não tem permissão para escrever código.';
    try {
      if (name === 'verificar_projeto') return await verificarProjeto(String(input.tipo ?? ''), input.caminho ? String(input.caminho) : '');
      const r = name === 'escrever_arquivo'
        ? await escreverArquivo(agent, input.caminho, input.conteudo, input.motivo)
        : await editarArquivo(agent, input.caminho, input.trecho_antigo, input.trecho_novo, input.motivo);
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
  const quem = task.createdBy === 'dono' ? state.settings.ownerName : findAgent(task.createdBy)?.name ?? 'alguém';
  const progresso = resumoDoProgresso(task.checkpoint);
  if (progresso) log(task, `Retomando: ${task.checkpoint.passos.length} passo(s) de uma tentativa anterior`);
  const messages = [{ role: 'user', content: `Nova tarefa (de ${quem}):\n\n# ${task.title}\n\n${task.description || ''}${progresso ? `\n\n${progresso}` : ''}` }];
  const t0 = Date.now();
  const minMs = Math.max(0, Number(agent.pensarMin) || 0) * 1000;
  const onTool = async (name, input) => {
    const r = name === 'delegar_tarefas'
      ? await delegateBatch(task, agent, depth, input.tarefas)
      : (await commonTool(agent, name, input, task)) ?? 'Ferramenta desconhecida';
    task.checkpoint = adicionarPasso(task.checkpoint, name, input, r); // salvo junto com o estado
    log(task, `Usou ${name}`, { tipo: 'ferramenta' });
    changed();
    return r;
  };
  const modo = await baratearSeFacil(task, agent, cerebroDaTarefa(agent, task));
  const resultado = await llmLoop({
    aoEvento: ({ tipo, texto, ia, ms }) => { log(task, texto, { tipo, ia, ms }); changed(); },
    agent: modo.ag,
    system: systemPrompt(agent, 'task'),
    effort: modo.effort, // esforço alto só na revisão final
    web: agent.departmentId === 'dep_pesquisa' && !modo.semWeb, maxTurns: podeEscrever(agent) ? 40 : undefined,
    messages,
    tools: toolsFor(agent, 'task'),
    onTool,
  });
  return minMs && modo.refletir ? refletir({ agent: modo.ag, task, pedido: messages[0].content, resultado, t0, minMs }) : resultado;
}

// ---------- TEMPO MÍNIMO PARA PENSAR ----------
// Agentes com "pensarMin" (segundos) não entregam na primeira resposta: revisam o próprio rascunho
// (crítica + versão melhor, até 2 vezes) e, se ainda não deu o tempo mínimo, esperam o resto antes de entregar.
export const MAX_REFLEXOES = 1; // uma revisão em esforço alto basta (cada uma reenvia a tarefa inteira)
export async function refletir({ agent, task, pedido, resultado, t0, minMs }) {
  let atual = resultado;
  const tools = toolsFor(agent, 'task').filter((t) => !['delegar_tarefas', 'escrever_arquivo', 'editar_arquivo'].includes(t.name)); // a revisão não reescreve código
  const onTool = async (name, input) => (await commonTool(agent, name, input, task)) ?? 'Ferramenta desconhecida';
  for (let i = 1; i <= MAX_REFLEXOES && Date.now() - t0 < minMs; i++) {
    log(task, `Reflexão ${i}: ${agent.name} está revisando o próprio rascunho`);
    emit({ type: 'speech', agentId: agent.id, text: i === 1 ? 'Deixa eu revisar com calma…' : 'Só mais uma revisão…' });
    try {
      const revisada = await llmLoop({
        agent,
        system: systemPrompt(agent, 'task'),
        effort: 'high',
        messages: [{ role: 'user', content: `Tarefa original:\n${pedido}\n\nSeu rascunho atual:\n${atual}\n\nAgora revise como um crítico exigente: o que está vago, errado, faltando ou sem base no que você leu? Confira de verdade (leia arquivos se precisar) e corrija. Responda SOMENTE com a versão final melhorada e completa, sem comentar a revisão.` }],
        tools,
        onTool,
      });
      if (revisada && !/^Parei aqui/.test(revisada)) atual = revisada;
    } catch (e) { log(task, `Reflexão ${i} falhou: ${e.message}`); break; }
  }
  const falta = minMs - (Date.now() - t0);
  if (falta > 0) {
    log(task, `Pensando mais ${Math.ceil(falta / 1000)} s antes de entregar`);
    for (let r = falta; r > 0; r -= 15000) {
      emit({ type: 'speech', agentId: agent.id, text: 'Pensando… 🤔' });
      await new Promise((ok) => setTimeout(ok, Math.min(15000, r)));
    }
  }
  return atual;
}

// ---------- conversa ----------
export async function chat(agentId, text, { falado = false } = {}) {
  const agent = findAgent(agentId);
  if (!agent) throw new Error('Funcionário não encontrado');
  const history = (state.chats[agentId] ??= []);
  history.push({ role: 'user', content: text, at: Date.now(), ...(falado && { falado: true }) });
  changed();
  bump(agentId, 'chat', +1);
  try {
    let reply;
    if ((await resolveModel(agent)).mock) {
      reply = await mockChat(agent, text);
    } else {
      const messages = history.filter((m) => !m.error).slice(-30).map(({ role, content }) => ({ role, content }));
      if (messages[0]?.role === 'assistant') messages.shift();
      if (falado && messages.at(-1)?.role === 'user') {
        // veio do microfone e a resposta vai ser lida em voz alta: fala curta e natural
        messages[messages.length - 1] = { role: 'user', content: `${messages.at(-1).content}\n\n(Mensagem falada pelo microfone; sua resposta será lida em voz alta. Responda curto, em 1 a 3 frases naturais, sem listas, tabelas, emojis nem markdown.)` };
      }
      reply = await llmLoop({
        agent,
        system: systemPrompt(agent, 'chat'),
        effort: 'low', // conversa: resposta rápida
        web: agent.departmentId === 'dep_pesquisa', maxTurns: podeEscrever(agent) ? 40 : undefined,
        messages,
        tools: toolsFor(agent, 'chat'),
        onTool: async (name, input) => {
          if (name === 'criar_tarefa') {
            const alvo = findAgent(input.agente_id);
            if (!alvo) return `Não existe ninguém com id ${input.agente_id}.`;
            if (alvo.id !== agent.id && !acionaveis(agent).some((s) => s.id === alvo.id)) return `${alvo.name} não pode receber tarefas suas.`;
            const t = createTask({ agentId: alvo.id, title: input.titulo, description: input.descricao, createdBy: agent.id });
            if (alvo.id !== agent.id) emit({ type: 'visit', from: agent.id, to: alvo.id, text: `${alvo.name}, tarefa nova: ${t.title}` });
            setTimeout(() => Promise.resolve(runTask(t.id)).catch((e) => console.error('[tarefa]', e.message)), alvo.id !== agent.id ? 4000 : 500);
            return `Tarefa criada (${t.id}) para ${alvo.name}.`;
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
    const escolhidos = rankOf(agent) === 'diretora' ? subs.sort(() => Math.random() - 0.5).slice(0, 2) : subs.slice(0, 1);
    const r = await delegateBatch(task, agent, depth, escolhidos.map((o) => ({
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
export { subordinates, acionaveis } from './hierarchy.ts';
export { saveDeliverable, listDeliverables, readDeliverable, searchDocs, readDoc } from './documents.ts';
export { iniciarReuniao, encerrarReuniao, falarNaReuniao } from './meeting.ts';
export { radarInfo, rodarRotina, atualizarRadar, rotinasInfo, iniciarRotinas } from './routines.ts';
