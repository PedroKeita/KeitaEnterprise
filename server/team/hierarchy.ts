// Hierarquia (quem manda em quem), status visual dos agentes, regras de cada cargo e o prompt de sistema.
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

export const MAX_DEPTH = 4; // diretora → chefe → braço → agente

// ---------- status visual dos agentes ----------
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

// ---------- hierarquia ----------
export const rankOf = (a) => a?.rank ?? 'agente';
export const roomName = (a) => findRoom(a.roomId)?.name ?? 'Chefia';

/** Quem este agente pode acionar (delegar ou criar tarefas). */
export function subordinates(agent) {
  const r = rankOf(agent);
  if (r === 'diretora') return state.agents.filter((a) => rankOf(a) === 'chefe');
  if (r === 'chefe') return state.agents.filter((a) => a.departmentId === agent.departmentId && ['braco', 'agente'].includes(rankOf(a)));
  if (r === 'braco') return state.agents.filter((a) => a.departmentId === agent.departmentId && rankOf(a) === 'agente');
  return [];
}
/** Quem o agente pode acionar: a equipe dele e, se for chefe, os chefes dos outros departamentos (colegas). */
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
  diretora: `Seu papel: DIRETORA GERAL. Você não faz trabalho operacional.
- Entenda o objetivo do dono e decida quais departamentos envolver.
- Delegue aos chefes de departamento em UM ÚNICO lote (delegar_tarefas), com objetivo, contexto e o que você espera receber.
- Quando os resultados voltarem, consolide numa resposta final curta e útil para o dono.
- Se o pedido for simples e não precisar de nenhum departamento, responda você mesma.`,
  chefe: `Seu papel: CHEFE do departamento. Você planeja e decide; não executa tarefas operacionais.
- Quebre o pedido em subtarefas pequenas e bem definidas.
- Delegue em UM ÚNICO lote (delegar_tarefas): tarefas que precisam de coordenação, revisão ou leitura de muito material vão para o braço direito; tarefas simples e específicas podem ir direto para o agente da sala certa.
- Cada subtarefa deve ter: objetivo, contexto necessário, formato exato da entrega.
- Quando os resultados voltarem, consolide e entregue. Só refaça a delegação se algo vier claramente errado.`,
  braco: `Seu papel: BRAÇO DIREITO do chefe. Você coordena os agentes das salas e garante a qualidade.
- Transforme a tarefa recebida em instruções MUITO específicas para os agentes (objetivo, contexto mínimo, formato da entrega, checklist curto). Eles são modelos pequenos: tarefas estreitas e claras.
- Delegue em UM ÚNICO lote (delegar_tarefas) para os agentes das salas certas.
- REVISE o que voltar: se algo não atende ao pedido, peça UMA correção ao mesmo agente explicando o que mudar.
- Entregue ao chefe o resultado consolidado e revisado.`,
  agente: `Seu papel: AGENTE da sua sala. Você executa.
- Faça exatamente o que foi pedido, no formato pedido, sem enrolação.
- Se faltar informação, faça a melhor suposição razoável e diga qual foi.`,
};

export const READERS = ['dep_ux', 'dep_qa', 'dep_arquitetura']; // quem pode ler o código dos projetos (somente leitura)

export const ARCHITECTURE_RULES = `Você é do departamento de Arquitetura: planeja ANTES de qualquer obra. Leia o código e as especificações de verdade com listar_projeto e ler_projeto (para planejar você só lê; quando a tarefa pedir para IMPLEMENTAR e você tiver as ferramentas de código, aí escreve) e planeje em cima do que existe, citando arquivos, funções e constantes reais. Não invente funções. Divida o trabalho em etapas pequenas, cada uma com critério de aceite que dê para testar, aponte riscos e diga o que ainda precisa ser decidido pelo dono. Desconfie do seu primeiro rascunho: revise antes de entregar.`;
export const CODE_WRITING_RULES = `Você PODE escrever código (escrever_arquivo, editar_arquivo) e verificá-lo (verificar_projeto). Como trabalhar:
- Antes de mexer, leia o arquivo de verdade (ler_projeto; em arquivo grande use de/ate) e ache o ponto exato com buscar_projeto. Nunca invente nomes de funções ou arquivos.
- Faça mudanças pequenas e focadas, uma etapa por vez. Prefira editar_arquivo (troca um trecho) a reescrever o arquivo inteiro. Mantenha o estilo do código vizinho.
- Depois de cada etapa rode verificar_projeto: "sintaxe" sempre; "build" se mexeu em src/ ou index.html; "testes" se houver testes. Se falhar, conserte antes de seguir. Se não conseguir, diga claramente o que ficou quebrado.
- Cada gravação vira um commit "agente: ..." e o dono pode reverter. Você não mexe em segredos, dados, dependências (package.json), scripts de instalação, desktop/ nem nos arquivos de segurança.
- Mudanças em server/ só valem depois do dono reiniciar o app: diga isso no relatório. No relatório final liste: arquivos alterados, o que mudou, o resultado das verificações e o que ficou pendente. Sem inventar: só relate o que as ferramentas confirmaram.
- Mesmo sendo chefe, neste departamento você implementa pessoalmente as partes difíceis; delegue só tarefas pequenas, bem especificadas e fáceis de verificar.`;
export const UX_RULES = `Você é do departamento de UX / Design: melhora a experiência de uso do próprio Keita Enterprise e dos projetos do dono. Leia o código de verdade com listar_projeto e ler_projeto (você NÃO altera arquivos). Avalie fluxos, clareza de textos, acessibilidade, consistência visual, feedback ao usuário e estados de erro/carregamento. Para cada achado entregue: o problema, onde está (arquivo), por que importa, a sugestão concreta, esforço (P/M/G) e prioridade (alta/média/baixa). Não afirme nada de um arquivo que você não leu.`;
export const QA_RULES = `Você é do departamento de QA / Qualidade: encontra falhas no próprio Keita Enterprise e nos projetos do dono. Leia o código de verdade com listar_projeto e ler_projeto (você NÃO altera arquivos). Procure bugs prováveis, casos de borda, tratamento de erro ausente, condições de corrida, riscos de segurança básicos e falta de testes. Para cada achado entregue: onde (arquivo e trecho), como reproduzir, severidade (crítica/alta/média/baixa), correção sugerida e um teste que o pegaria. Não afirme nada de um arquivo que você não leu e diga quando algo for só suspeita.`;

// ---------- prompt de sistema ----------
/** Tarefas recentes do agente (as dele e as que ele pediu), para a conversa lembrar o que foi entregue e perguntado. */
export function recentTasks(agent) {
  const entries = state.tasks
    .filter((t) => (t.agentId === agent.id || t.createdBy === agent.id) && Date.now() - (t.updatedAt ?? t.createdAt) < 3 * 24 * 3600 * 1000)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, 5);
  if (!entries.length) return '';
  const blockList = entries.map((t, i) => {
    const who = t.createdBy === 'dono' ? state.settings.ownerName : findAgent(t.createdBy)?.name ?? 'alguém';
    const resp = findAgent(t.agentId)?.name ?? '?';
    const lim = i < 2 ? 3000 : 500;
    const res = t.result ? String(t.result).slice(0, lim) + (String(t.result).length > lim ? '\n[…resultado cortado]' : '') : '(sem resultado ainda)';
    return `### ${t.title}\nStatus: ${t.status} · feita por ${resp} · pedida por ${who}\nResultado:\n${res}`;
  });
  return `\n# Suas tarefas recentes (é o que você sabe do trabalho em andamento)\n${blockList.join('\n\n')}\n`;
}

export function systemPrompt(agent, mode) {
  const dept = findDept(agent.departmentId);
  const room = findRoom(agent.roomId);
  const subs = subordinates(agent);
  const actionable = actionablesOf(agent);
  const leader = boss(agent);
  const today = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  const textLine = (a) => `- ${a.id} | ${a.name}: ${a.role} (${RANKS[rankOf(a)]?.label}, ${findDept(a.departmentId)?.name} / ${roomName(a)})`;
  const roomList = state.rooms.filter((r) => r.departmentId === agent.departmentId).map((r) => `- ${r.name}: ${r.description}`).join('\n');
  const isDocs = agent.departmentId === 'dep_docs';
  const isResearch = agent.departmentId === 'dep_pesquisa';
  const isUx = agent.departmentId === 'dep_ux';
  const isQa = agent.departmentId === 'dep_qa';
  const isFile = agent.departmentId === 'dep_arquitetura';
  return `Você é ${agent.name}, ${agent.role} na "empresa" pessoal de ${state.settings.ownerName}.
Essa "empresa" organiza a vida dele em departamentos e salas, e os funcionários são agentes de IA como você.

Sobre ${state.settings.ownerName}: ${state.settings.context}
Seu departamento: ${dept?.name}: ${dept?.description ?? ''}
${room ? `Sua sala: ${room.name}: ${room.description}` : ''}
${roomList && rankOf(agent) !== 'agente' ? `Salas do departamento:\n${roomList}` : ''}
Sua personalidade: ${agent.personality}
Hoje é ${today}.
${leader ? `Você responde a: ${leader.name} (${leader.role}).` : ''}

${ROLE_RULES[subs.length ? rankOf(agent) : 'agente']}
${meetingMinutes()}
${skillsSummary()}
${radarText()}
${mode === 'chat' ? recentTasks(agent) : ''}

${actionable.length ? `Quem você pode acionar (use o id):\n${actionable.map(textLine).join('\n')}${rankOf(agent) === 'chefe' ? '\nOs chefes de outros departamentos são seus colegas: se uma parte do trabalho é da área deles (ex.: revisão de QA ou de UX), crie a tarefa para eles, com objetivo, contexto e o que espera receber; eles devolvem o resultado a você.' : ''}` : 'Você não delega: execute você mesmo.'}

Regras gerais:
- Responda sempre em português do Brasil (a não ser que a tarefa peça outro idioma), de forma objetiva.
- Entregue resultados concretos (planos, listas, textos prontos), não promessas.
- Documentos que valem guardar: use salvar_entrega.
- Você pode consultar a documentação do dono no Obsidian com buscar_docs e ler_doc.
- Antes de fazer algo que parece com uma skill da lista, leia a skill com ler_skill e siga os passos.${isResearch ? '\n- Você é do departamento de Pesquisa e pode pesquisar na internet (WebSearch/WebFetch). Cubra o geral e o específico, sempre com data e fonte, separe fato confirmado de boato e NUNCA invente. Ao final, diga o que isso significa na prática para o dono e o que você INDICA que ele faça (estudar, testar, adotar ou ignorar).' : ''}${isUx ? '\n- ' + UX_RULES : ''}${isQa ? '\n- ' + QA_RULES : ''}${isFile ? '\n- ' + ARCHITECTURE_RULES : ''}${canWrite(agent) ? '\n- ' + CODE_WRITING_RULES : ''}${isDocs ? '\n- Você é do departamento de Documentação: pode criar notas novas no Obsidian com criar_doc (ficam na pasta "Escritório IA" do cofre) e novas skills com criar_skill (procedimentos curtos em passos numerados).' : ''}
${mode === 'chat'
    ? `- Você está conversando com o dono. Se ele pedir um trabalho de verdade, use criar_tarefa (para você${subs.length ? ' ou alguém da sua equipe' : ''}) e avise que a tarefa foi criada. Se a mensagem do dono parecer responder a perguntas ou pedidos que estão no resultado das suas tarefas recentes (ex.: 'Rafa, 30%, sim'), trate como a resposta a elas e continue o trabalho (delegue ou crie a tarefa), sem pedir contexto de novo.`
    : '- Você está executando uma tarefa. Sua resposta final (sem ferramentas) é o resultado entregue a quem pediu.\n- Se você tiver a ferramenta pedir_decisao e precisar de uma resposta do dono para continuar (escolha, confirmação, informação que só ele tem), use pedir_decisao com opções concretas. Não termine a resposta com uma pergunta ao dono: a tarefa pararia como concluída.'}`;
}
