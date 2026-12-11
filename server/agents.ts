// Os funcionários: cada agente é uma IA com cargo, nível, personalidade e ferramentas.
// Cada agente usa um "cérebro" (Claude Pro, Gemini ou modelo local), veja providers.js.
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
} from './store.ts';
import { resolveModel, llmLoop, providers, GEMINI_BRACO } from './providers.ts';
import { seedSkills, readSkill, writeSkill, skillsResumo } from './skills.ts';
import { listarProjeto, lerProjeto, buscarProjeto, raizesProjetos } from './projetos.ts';
import { escaparRegex } from './validacao.ts';
import { escreverArquivo, editarArquivo, verificarProjeto, podeEscrever } from './codigo.ts';

import { avaliarResposta } from './resposta.ts';
import type { Ferramenta, NovaTarefa, Rotina } from './tipos.ts';
const MAX_DEPTH = 4; // diretora → chefe → braço → agente

// ---------- status visual dos agentes ----------
const activity = new Map(); // agentId -> { tasks, waiting, chat }
function act(agentId) {
  if (!activity.has(agentId)) activity.set(agentId, { tasks: 0, waiting: 0, chat: 0 });
  return activity.get(agentId);
}
function bump(agentId, key, delta) {
  const a = act(agentId);
  a[key] = Math.max(0, a[key] + delta);
  const agent = findAgent(agentId);
  if (!agent) return;
  agent.status = a.tasks - a.waiting > 0 ? 'trabalhando' : a.waiting > 0 ? 'aguardando' : a.chat > 0 ? 'pensando' : 'livre';
  changed();
}

// ---------- hierarquia ----------
const rankOf = (a) => a?.rank ?? 'agente';
const roomName = (a) => findRoom(a.roomId)?.name ?? 'Chefia';

/** Quem este agente pode acionar (delegar ou criar tarefas). */
export function subordinates(agent) {
  const r = rankOf(agent);
  if (r === 'diretora') return state.agents.filter((a) => rankOf(a) === 'chefe');
  if (r === 'chefe') return state.agents.filter((a) => a.departmentId === agent.departmentId && ['braco', 'agente'].includes(rankOf(a)));
  if (r === 'braco') return state.agents.filter((a) => a.departmentId === agent.departmentId && rankOf(a) === 'agente');
  return [];
}
/** Quem o agente pode acionar: a equipe dele e, se for chefe, os chefes dos outros departamentos (colegas). */
export function acionaveis(agent) {
  const base = subordinates(agent);
  if (rankOf(agent) !== 'chefe') return base;
  const colegas = state.agents.filter((x) => rankOf(x) === 'chefe' && x.id !== agent.id);
  return [...base, ...colegas];
}
const boss = (agent) => {
  const r = rankOf(agent);
  if (r === 'diretora') return null;
  if (r === 'chefe') return state.agents.find((a) => rankOf(a) === 'diretora');
  return state.agents.find((a) => a.departmentId === agent.departmentId && rankOf(a) === (r === 'agente' ? 'braco' : 'chefe'))
    ?? state.agents.find((a) => a.departmentId === agent.departmentId && rankOf(a) === 'chefe');
};

const ROLE_RULES = {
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

const LEITORES = ['dep_ux', 'dep_qa', 'dep_arquitetura']; // quem pode ler o código dos projetos (somente leitura)

const ARQ_REGRAS = `Você é do departamento de Arquitetura: planeja ANTES de qualquer obra. Leia o código e as especificações de verdade com listar_projeto e ler_projeto (para planejar você só lê; quando a tarefa pedir para IMPLEMENTAR e você tiver as ferramentas de código, aí escreve) e planeje em cima do que existe, citando arquivos, funções e constantes reais. Não invente funções. Divida o trabalho em etapas pequenas, cada uma com critério de aceite que dê para testar, aponte riscos e diga o que ainda precisa ser decidido pelo dono. Desconfie do seu primeiro rascunho: revise antes de entregar.`;
const ESC_REGRAS = `Você PODE escrever código (escrever_arquivo, editar_arquivo) e verificá-lo (verificar_projeto). Como trabalhar:
- Antes de mexer, leia o arquivo de verdade (ler_projeto; em arquivo grande use de/ate) e ache o ponto exato com buscar_projeto. Nunca invente nomes de funções ou arquivos.
- Faça mudanças pequenas e focadas, uma etapa por vez. Prefira editar_arquivo (troca um trecho) a reescrever o arquivo inteiro. Mantenha o estilo do código vizinho.
- Depois de cada etapa rode verificar_projeto: "sintaxe" sempre; "build" se mexeu em src/ ou index.html; "testes" se houver testes. Se falhar, conserte antes de seguir. Se não conseguir, diga claramente o que ficou quebrado.
- Cada gravação vira um commit "agente: ..." e o dono pode reverter. Você não mexe em segredos, dados, dependências (package.json), scripts de instalação, desktop/ nem nos arquivos de segurança.
- Mudanças em server/ só valem depois do dono reiniciar o app: diga isso no relatório. No relatório final liste: arquivos alterados, o que mudou, o resultado das verificações e o que ficou pendente. Sem inventar: só relate o que as ferramentas confirmaram.
- Mesmo sendo chefe, neste departamento você implementa pessoalmente as partes difíceis; delegue só tarefas pequenas, bem especificadas e fáceis de verificar.`;
const UX_REGRAS = `Você é do departamento de UX / Design: melhora a experiência de uso do próprio Keita Enterprise e dos projetos do dono. Leia o código de verdade com listar_projeto e ler_projeto (você NÃO altera arquivos). Avalie fluxos, clareza de textos, acessibilidade, consistência visual, feedback ao usuário e estados de erro/carregamento. Para cada achado entregue: o problema, onde está (arquivo), por que importa, a sugestão concreta, esforço (P/M/G) e prioridade (alta/média/baixa). Não afirme nada de um arquivo que você não leu.`;
const QA_REGRAS = `Você é do departamento de QA / Qualidade: encontra falhas no próprio Keita Enterprise e nos projetos do dono. Leia o código de verdade com listar_projeto e ler_projeto (você NÃO altera arquivos). Procure bugs prováveis, casos de borda, tratamento de erro ausente, condições de corrida, riscos de segurança básicos e falta de testes. Para cada achado entregue: onde (arquivo e trecho), como reproduzir, severidade (crítica/alta/média/baixa), correção sugerida e um teste que o pegaria. Não afirme nada de um arquivo que você não leu e diga quando algo for só suspeita.`;

// ---------- prompt de sistema ----------
/** Tarefas recentes do agente (as dele e as que ele pediu), para a conversa lembrar o que foi entregue e perguntado. */
function tarefasRecentes(agent) {
  const lista = state.tasks
    .filter((t) => (t.agentId === agent.id || t.createdBy === agent.id) && Date.now() - (t.updatedAt ?? t.createdAt) < 3 * 24 * 3600 * 1000)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, 5);
  if (!lista.length) return '';
  const blocos = lista.map((t, i) => {
    const quem = t.createdBy === 'dono' ? state.settings.ownerName : findAgent(t.createdBy)?.name ?? 'alguém';
    const resp = findAgent(t.agentId)?.name ?? '?';
    const lim = i < 2 ? 3000 : 500;
    const res = t.result ? String(t.result).slice(0, lim) + (String(t.result).length > lim ? '\n[…resultado cortado]' : '') : '(sem resultado ainda)';
    return `### ${t.title}\nStatus: ${t.status} · feita por ${resp} · pedida por ${quem}\nResultado:\n${res}`;
  });
  return `\n# Suas tarefas recentes (é o que você sabe do trabalho em andamento)\n${blocos.join('\n\n')}\n`;
}

function systemPrompt(agent, mode) {
  const dept = findDept(agent.departmentId);
  const room = findRoom(agent.roomId);
  const subs = subordinates(agent);
  const acion = acionaveis(agent);
  const chefe = boss(agent);
  const hoje = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  const linha = (a) => `- ${a.id} | ${a.name}: ${a.role} (${RANKS[rankOf(a)]?.label}, ${findDept(a.departmentId)?.name} / ${roomName(a)})`;
  const salas = state.rooms.filter((r) => r.departmentId === agent.departmentId).map((r) => `- ${r.name}: ${r.description}`).join('\n');
  const isDocs = agent.departmentId === 'dep_docs';
  const isPesquisa = agent.departmentId === 'dep_pesquisa';
  const isUx = agent.departmentId === 'dep_ux';
  const isQa = agent.departmentId === 'dep_qa';
  const isArq = agent.departmentId === 'dep_arquitetura';
  return `Você é ${agent.name}, ${agent.role} na "empresa" pessoal de ${state.settings.ownerName}.
Essa "empresa" organiza a vida dele em departamentos e salas, e os funcionários são agentes de IA como você.

Sobre ${state.settings.ownerName}: ${state.settings.context}
Seu departamento: ${dept?.name}: ${dept?.description ?? ''}
${room ? `Sua sala: ${room.name}: ${room.description}` : ''}
${salas && rankOf(agent) !== 'agente' ? `Salas do departamento:\n${salas}` : ''}
Sua personalidade: ${agent.personality}
Hoje é ${hoje}.
${chefe ? `Você responde a: ${chefe.name} (${chefe.role}).` : ''}

${ROLE_RULES[subs.length ? rankOf(agent) : 'agente']}
${ataReuniao()}
${skillsResumo()}
${radarTexto()}
${mode === 'chat' ? tarefasRecentes(agent) : ''}

${acion.length ? `Quem você pode acionar (use o id):\n${acion.map(linha).join('\n')}${rankOf(agent) === 'chefe' ? '\nOs chefes de outros departamentos são seus colegas: se uma parte do trabalho é da área deles (ex.: revisão de QA ou de UX), crie a tarefa para eles, com objetivo, contexto e o que espera receber; eles devolvem o resultado a você.' : ''}` : 'Você não delega: execute você mesmo.'}

Regras gerais:
- Responda sempre em português do Brasil (a não ser que a tarefa peça outro idioma), de forma objetiva.
- Entregue resultados concretos (planos, listas, textos prontos), não promessas.
- Documentos que valem guardar: use salvar_entrega.
- Você pode consultar a documentação do dono no Obsidian com buscar_docs e ler_doc.
- Antes de fazer algo que parece com uma skill da lista, leia a skill com ler_skill e siga os passos.${isPesquisa ? '\n- Você é do departamento de Pesquisa e pode pesquisar na internet (WebSearch/WebFetch). Cubra o geral e o específico, sempre com data e fonte, separe fato confirmado de boato e NUNCA invente. Ao final, diga o que isso significa na prática para o dono e o que você INDICA que ele faça (estudar, testar, adotar ou ignorar).' : ''}${isUx ? '\n- ' + UX_REGRAS : ''}${isQa ? '\n- ' + QA_REGRAS : ''}${isArq ? '\n- ' + ARQ_REGRAS : ''}${podeEscrever(agent) ? '\n- ' + ESC_REGRAS : ''}${isDocs ? '\n- Você é do departamento de Documentação: pode criar notas novas no Obsidian com criar_doc (ficam na pasta "Escritório IA" do cofre) e novas skills com criar_skill (procedimentos curtos em passos numerados).' : ''}
${mode === 'chat'
    ? `- Você está conversando com o dono. Se ele pedir um trabalho de verdade, use criar_tarefa (para você${subs.length ? ' ou alguém da sua equipe' : ''}) e avise que a tarefa foi criada. Se a mensagem do dono parecer responder a perguntas ou pedidos que estão no resultado das suas tarefas recentes (ex.: 'Rafa, 30%, sim'), trate como a resposta a elas e continue o trabalho (delegue ou crie a tarefa), sem pedir contexto de novo.`
    : '- Você está executando uma tarefa. Sua resposta final (sem ferramentas) é o resultado entregue a quem pediu.'}`;
}

// ---------- ferramentas ----------
const TOOL_SALVAR = {
  name: 'salvar_entrega',
  description: 'Salva um documento (Markdown) na pasta de entregas do seu departamento, para o dono consultar depois.',
  input_schema: {
    type: 'object',
    properties: {
      nome_arquivo: { type: 'string', description: 'Nome curto do arquivo, ex.: plano-semana.md' },
      conteudo: { type: 'string', description: 'Conteúdo completo em Markdown' },
    },
    required: ['nome_arquivo', 'conteudo'],
  },
};
const TOOL_LISTAR = {
  name: 'listar_entregas',
  description: 'Lista os documentos já salvos pelos departamentos (para reaproveitar trabalho anterior).',
  input_schema: { type: 'object', properties: { filtro: { type: 'string', description: 'Parte do nome (opcional)' } } },
};
const TOOL_LER = {
  name: 'ler_entrega',
  description: 'Lê um documento salvo, pelo caminho retornado em listar_entregas.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string' }, de: { type: 'number', description: 'Primeira linha a mostrar (opcional; use em arquivos grandes)' }, ate: { type: 'number', description: 'Última linha a mostrar (opcional)' } }, required: ['caminho'] },
};
const TOOL_BUSCAR_PROJETO = {
  name: 'buscar_projeto',
  description: 'Procura um texto (função, variável, trecho) nos arquivos de código e devolve arquivo:linha. Use antes de editar, para achar onde mexer.',
  input_schema: { type: 'object', properties: { texto: { type: 'string' }, caminho: { type: 'string', description: 'Pasta ou arquivo (opcional; padrão: o projeto todo)' } }, required: ['texto'] },
};
const TOOL_ESCREVER = {
  name: 'escrever_arquivo',
  description: 'Cria um arquivo novo ou substitui um inteiro (código, CSS, HTML, MD, JSON). O código é checado antes de salvar e a mudança vira um commit que o dono pode reverter. Para mudar só um trecho, prefira editar_arquivo.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string', description: 'Ex.: src/campus.ts' }, conteudo: { type: 'string', description: 'Conteúdo COMPLETO do arquivo' }, motivo: { type: 'string', description: 'Uma frase: o que e por quê' } }, required: ['caminho', 'conteudo', 'motivo'] },
};
const TOOL_EDITAR = {
  name: 'editar_arquivo',
  description: 'Troca um trecho exato de um arquivo existente por outro. O trecho_antigo deve aparecer UMA vez (copie de ler_projeto, sem os números das linhas). Checa o código antes de salvar e faz commit.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string' }, trecho_antigo: { type: 'string' }, trecho_novo: { type: 'string' }, motivo: { type: 'string', description: 'Uma frase: o que e por quê' } }, required: ['caminho', 'trecho_antigo', 'trecho_novo', 'motivo'] },
};
const TOOL_VERIFICAR = {
  name: 'verificar_projeto',
  description: 'Roda uma verificação fixa: "sintaxe" (confere os arquivos .js), "build" (monta a interface; faz as mudanças de src/ aparecerem) ou "testes" (node --test). Use depois de editar.',
  input_schema: { type: 'object', properties: { tipo: { type: 'string', enum: ['sintaxe', 'build', 'testes'] }, caminho: { type: 'string', description: 'Só para sintaxe: um arquivo específico (opcional)' } }, required: ['tipo'] },
};
const TOOL_DELEGAR = {
  name: 'delegar_tarefas',
  description: 'Envia um lote de subtarefas para pessoas da sua equipe (e, se você é chefe, para os chefes de outros departamentos). Elas trabalham ao mesmo tempo e você recebe todos os resultados juntos.',
  input_schema: {
    type: 'object',
    properties: {
      tarefas: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            agente_id: { type: 'string' },
            titulo: { type: 'string' },
            descricao: { type: 'string', description: 'Objetivo, contexto necessário e formato exato da entrega' },
          },
          required: ['agente_id', 'titulo', 'descricao'],
        },
      },
    },
    required: ['tarefas'],
  },
};
const TOOL_CRIAR = {
  name: 'criar_tarefa',
  description: 'Cria uma tarefa para você ou para alguém da sua equipe. Ela roda em segundo plano e aparece no quadro de tarefas.',
  input_schema: {
    type: 'object',
    properties: { agente_id: { type: 'string' }, titulo: { type: 'string' }, descricao: { type: 'string' } },
    required: ['agente_id', 'titulo', 'descricao'],
  },
};
const TOOL_BUSCAR_DOCS = {
  name: 'buscar_docs',
  description: 'Busca notas no cofre do Obsidian do dono por palavras-chave. Retorna caminhos e trechos.',
  input_schema: { type: 'object', properties: { consulta: { type: 'string' } }, required: ['consulta'] },
};
const TOOL_LER_DOC = {
  name: 'ler_doc',
  description: 'Lê uma nota do Obsidian pelo caminho retornado em buscar_docs.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string' } }, required: ['caminho'] },
};
const TOOL_CRIAR_DOC = {
  name: 'criar_doc',
  description: 'Cria ou atualiza uma nota Markdown no Obsidian, dentro da pasta "Escritório IA" do cofre.',
  input_schema: {
    type: 'object',
    properties: {
      caminho: { type: 'string', description: 'Ex.: Faculdade/Calculo - resumo.md (fica dentro de "Escritório IA/")' },
      conteudo: { type: 'string' },
    },
    required: ['caminho', 'conteudo'],
  },
};

const TOOL_LER_SKILL = {
  name: 'ler_skill',
  description: 'Lê uma skill (procedimento passo a passo) pelo nome, como aparece na lista de skills disponíveis.',
  input_schema: { type: 'object', properties: { nome: { type: 'string' } }, required: ['nome'] },
};
const TOOL_CRIAR_SKILL = {
  name: 'criar_skill',
  description: 'Cria ou atualiza uma skill. Conteúdo em Markdown, começando com o bloco "---\nname: ...\ndescription: ...\n---" e depois passos curtos e numerados.',
  input_schema: {
    type: 'object',
    properties: { nome: { type: 'string', description: 'Nome curto, ex.: revisar-codigo' }, conteudo: { type: 'string' } },
    required: ['nome', 'conteudo'],
  },
};
const TOOL_LISTAR_PROJETO = {
  name: 'listar_projeto',
  description: 'Lista arquivos e pastas de um projeto liberado (o próprio Keita Enterprise ou projetos do dono). Sem caminho, mostra as raízes liberadas.',
  input_schema: { type: 'object', properties: { caminho: { type: 'string', description: 'Pasta, ex.: src ou server (relativo à raiz do Keita Enterprise) ou caminho completo' } } },
};
const TOOL_LER_PROJETO = {
  name: 'ler_projeto',
  description: 'Lê um arquivo de código ou texto de um projeto liberado (somente leitura; segredos como .env ficam bloqueados).',
  input_schema: { type: 'object', properties: { caminho: { type: 'string' } }, required: ['caminho'] },
};

function toolsFor(agent, mode) {
  const t: Ferramenta[] = [TOOL_SALVAR, TOOL_LISTAR, TOOL_LER, TOOL_BUSCAR_DOCS, TOOL_LER_DOC, TOOL_LER_SKILL];
  if (agent.departmentId === 'dep_docs') t.push(TOOL_CRIAR_DOC, TOOL_CRIAR_SKILL);
  if (LEITORES.includes(agent.departmentId) || podeEscrever(agent)) t.push(TOOL_LISTAR_PROJETO, TOOL_LER_PROJETO, TOOL_BUSCAR_PROJETO);
  if (podeEscrever(agent)) t.push(TOOL_EDITAR, TOOL_ESCREVER, TOOL_VERIFICAR);
  if (acionaveis(agent).length) t.push(mode === 'chat' ? TOOL_CRIAR : TOOL_DELEGAR);
  else if (mode === 'chat') t.push(TOOL_CRIAR);
  return t;
}

// ---------- entregas ----------
export function saveDeliverable(agent, nome, conteudo) {
  const dept = findDept(agent.departmentId);
  const dir = path.join(ENTREGAS_DIR, slug(dept?.name ?? 'geral'));
  fs.mkdirSync(dir, { recursive: true });
  const base = slug(path.basename(nome).replace(/\.[a-z0-9]+$/i, '')), ext = path.extname(nome) || '.md';
  // QA: nunca sobrescreve uma entrega anterior com o mesmo nome (vira -2, -3…)
  let file = base + ext;
  for (let n = 2; fs.existsSync(path.join(dir, file)); n++) file = `${base}-${n}${ext}`;
  fs.writeFileSync(path.join(dir, file), conteudo, 'utf8');
  const rel = `${path.basename(dir)}/${file}`;
  emit({ type: 'toast', kind: 'ok', text: `📄 ${agent.name} salvou ${rel}` });
  return rel;
}

export function listDeliverables() {
  if (!fs.existsSync(ENTREGAS_DIR)) return [];
  const out = [];
  for (const dep of fs.readdirSync(ENTREGAS_DIR)) {
    const dir = path.join(ENTREGAS_DIR, dep);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) {
      const st = fs.statSync(path.join(dir, f));
      out.push({ path: `${dep}/${f}`, department: dep, name: f, size: st.size, mtime: st.mtimeMs });
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

export function readDeliverable(rel) {
  const full = path.resolve(ENTREGAS_DIR, rel);
  if (!full.startsWith(path.resolve(ENTREGAS_DIR) + path.sep)) throw new Error('Caminho inválido');
  return fs.readFileSync(full, 'utf8');
}

// ---------- Obsidian ----------
const vault = () => state.settings.obsidianVault || '';
const OBS_FOLDER = 'Escritório IA';

function walkNotes(dir, base = dir, out = []) {
  if (out.length > 8000) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkNotes(full, base, out);
    else if (e.name.endsWith('.md')) out.push(path.relative(base, full));
  }
  return out;
}

function insideVault(rel) {
  const root = path.resolve(vault());
  const full = path.resolve(root, rel);
  if (!vault() || !(full === root || full.startsWith(root + path.sep))) throw new Error('Caminho fora do cofre do Obsidian');
  return full;
}

export function searchDocs(consulta) {
  if (!vault() || !fs.existsSync(vault())) return 'Cofre do Obsidian não encontrado. Configure o caminho em ⚙️.';
  const termos = consulta.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
  const res = [];
  for (const rel of walkNotes(vault())) {
    const nome = rel.toLowerCase();
    let txt = '';
    try { txt = fs.readFileSync(path.join(vault(), rel), 'utf8'); } catch { continue; }
    const low = txt.toLowerCase();
    let score = 0;
    for (const t of termos) {
      if (nome.includes(t)) score += 5;
      score += Math.min(10, low.split(t).length - 1);
    }
    if (score > 0) {
      const i = Math.max(0, low.indexOf(termos.find((t) => low.includes(t)) ?? ''));
      res.push({ rel, score, trecho: txt.slice(Math.max(0, i - 80), i + 220).replace(/\s+/g, ' ') });
    }
  }
  res.sort((a, b) => b.score - a.score);
  if (!res.length) return 'Nenhuma nota encontrada.';
  return res.slice(0, 8).map((r) => `- ${r.rel}\n  …${r.trecho}…`).join('\n');
}

export function readDoc(rel) {
  const full = insideVault(rel);
  const txt = fs.readFileSync(full, 'utf8');
  return txt.length > 20000 ? txt.slice(0, 20000) + '\n\n[…nota cortada…]' : txt;
}

function writeDoc(agent, rel, conteudo) {
  const clean = rel.replace(/^[/\\]+/, '').replace(new RegExp(`^${OBS_FOLDER}[/\\\\]`), '');
  const full = insideVault(path.join(OBS_FOLDER, clean.endsWith('.md') ? clean : `${clean}.md`));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, conteudo, 'utf8');
  const shown = path.relative(vault(), full);
  emit({ type: 'toast', kind: 'ok', text: `🗂️ ${agent.name} escreveu no Obsidian: ${shown}` });
  return `Nota salva em ${shown}`;
}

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

function log(task, text) {
  task.log.push({ at: Date.now(), text });
  task.updatedAt = Date.now();
}

// tarefas com prazo usam a IA local, que roda uma de cada vez no PC: entram numa fila
let filaLocal = Promise.resolve();
export function runTask(taskId, depth = 0) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (task?.modo !== 'prazo' || depth > 0 || task.parentId) return runTaskAgora(taskId, depth); // subtarefas não entram na fila (o pai já está nela)
  if (task.status === 'pendente') log(task, 'Na fila da IA local (tarefa com prazo, sem custo)');
  const vez = filaLocal.then(() => runTaskAgora(taskId, depth));
  filaLocal = vez.catch(() => {});
  return vez;
}

/** Cérebro e esforço conforme o modo da tarefa. */
function cerebroDaTarefa(agent, task) {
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

/** Roda a tarefa e confere a resposta: falha disfarçada (vazia, aviso de cota, limite de passos) ganha UMA
 *  nova tentativa; se falhar de novo, vira erro (com a resposta guardada) em vez de "concluída". */
async function entregaConferida(task, agent, depth) {
  const subtarefasAntes = state.tasks.filter((t) => t.parentId === task.id).length;
  const logAntes = task.log.length;
  let resultado = await realTask(task, agent, depth);
  let aval = avaliarResposta(resultado);
  if (aval.ok) return resultado;
  // se já delegou ou mexeu em arquivos, repetir duplicaria o trabalho: vira erro direto (o dono decide o retry)
  const delegou = state.tasks.filter((t) => t.parentId === task.id).length > subtarefasAntes;
  const escreveu = task.log.slice(logAntes).some((l) => /^(Alterou|Criou) /.test(l.text));
  if (delegou || escreveu) throw new Error(`resposta suspeita (${aval.motivo}); não repeti porque a tarefa já ${delegou ? 'delegou subtarefas' : 'alterou arquivos'}`);
  log(task, `Resposta suspeita (${aval.motivo}): tentando de novo`);
  resultado = await realTask(task, agent, depth);
  aval = avaliarResposta(resultado);
  if (aval.ok) return resultado;
  const texto = String(resultado ?? '').trim();
  throw new Error(`resposta suspeita (${aval.motivo}) nas 2 tentativas${texto ? `. Última resposta: ${texto.slice(0, 1500)}` : ''}`);
}

async function runTaskAgora(taskId, depth = 0) {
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
async function delegateBatch(task, agent, depth, tarefas = []) {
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

async function commonTool(agent, name, input, task) {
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

async function realTask(task, agent, depth) {
  const quem = task.createdBy === 'dono' ? state.settings.ownerName : findAgent(task.createdBy)?.name ?? 'alguém';
  const messages = [{ role: 'user', content: `Nova tarefa (de ${quem}):\n\n# ${task.title}\n\n${task.description || ''}` }];
  const t0 = Date.now();
  const minMs = Math.max(0, Number(agent.pensarMin) || 0) * 1000;
  const onTool = async (name, input) => {
    if (name === 'delegar_tarefas') return delegateBatch(task, agent, depth, input.tarefas);
    return (await commonTool(agent, name, input, task)) ?? 'Ferramenta desconhecida';
  };
  const modo = cerebroDaTarefa(agent, task);
  const resultado = await llmLoop({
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
const MAX_REFLEXOES = 1; // uma revisão em esforço alto basta (cada uma reenvia a tarefa inteira)
async function refletir({ agent, task, pedido, resultado, t0, minMs }) {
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
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function mockTask(task, agent, depth) {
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

async function mockChat(agent, text) {
  await sleep(1000 + Math.random() * 1200);
  return `Oi, aqui é ${agent.name} (${agent.role}). Estou em modo simulação, sem IA conectada. Escolha meu cérebro em ✏️ para eu responder de verdade sobre "${text.slice(0, 60)}".`;
}

// ---------- reunião geral com o CEO ----------
const CEO = () => `${state.settings.ownerName || 'CEO'} (CEO)`;
const reuniao = () => (state.reuniao ??= { ativa: false, mensagens: [] });
const nomeDe = (m) => (m.from === 'ceo' ? CEO() : findAgent(m.from)?.name ?? 'Alguém');

/** Resumo do que foi dito na última reunião geral: entra no prompt de todos para lembrarem. */
function ataReuniao() {
  const r = state.reuniao;
  if (!r?.mensagens?.length) return '';
  const linhas = r.mensagens.slice(-16).map((m) => `${nomeDe(m)}: ${m.text.slice(0, 300)}`);
  const quando = new Date(r.inicio ?? r.mensagens[0].at).toLocaleString('pt-BR');
  return `\n${r.ativa ? 'Reunião geral com o CEO acontecendo agora' : `Última reunião geral com o CEO (${quando})`}. Leve em conta o que foi combinado:\n${linhas.join('\n')}\n`;
}

export function iniciarReuniao() {
  state.reuniao = { ativa: true, inicio: Date.now(), mensagens: [] };
  changed();
  emit({ type: 'reuniao', acao: 'inicio' });
}

export function encerrarReuniao() {
  const r = reuniao();
  r.ativa = false;
  r.fim = Date.now();
  changed();
  emit({ type: 'reuniao', acao: 'fim' });
}

const semAcento = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Quem responde: quem foi chamado pelo nome; senão diretoria e chefes (ou todos / ninguém). */
function quemResponde(texto, modo) {
  const t = semAcento(texto);
  const ordem = { diretora: 0, chefe: 1, braco: 2, agente: 3 };
  const porRank = [...state.agents].sort((a, b) => (ordem[rankOf(a)] ?? 3) - (ordem[rankOf(b)] ?? 3));
  if (modo === 'ninguem') return [];
  const citados = porRank.filter((a) => new RegExp(`\\b${escaparRegex(semAcento(a.name.split(/\s+/)[0]))}\\b`).test(t));
  if (citados.length) return citados;
  if (modo === 'todos') return porRank;
  return porRank.filter((a) => ['diretora', 'chefe'].includes(rankOf(a))).slice(0, 6);
}

let filaReuniao = Promise.resolve();

/** O CEO fala na reunião; os escolhidos respondem um de cada vez (cada um ouve o que os outros disseram). */
export function falarNaReuniao(texto, { falado = false, modo = 'lideres' } = {}) {
  const r = reuniao();
  if (!r.ativa) throw new Error('Nenhuma reunião acontecendo. Clique em 📣 Reunião geral.');
  const msg = { from: 'ceo', text: texto, at: Date.now(), falado };
  r.mensagens.push(msg);
  changed();
  emit({ type: 'reuniao', acao: 'fala', msg });
  const responder = quemResponde(texto, modo);
  filaReuniao = filaReuniao.then(async () => {
    for (const agent of responder) {
      if (!state.reuniao?.ativa) break;
      emit({ type: 'reuniao', acao: 'pensando', agentId: agent.id });
      let text;
      try {
        text = await respostaNaReuniao(agent);
      } catch (e) {
        text = `(não consegui responder: ${e.message})`;
      }
      text = String(text || '').trim();
      if (!text) continue;
      const m = { from: agent.id, text, at: Date.now() };
      r.mensagens.push(m);
      changed();
      emit({ type: 'reuniao', acao: 'fala', msg: m });
    }
    emit({ type: 'reuniao', acao: 'pronto' });
  }).catch(() => {});
  return { responder: responder.map((a) => a.id) };
}

async function respostaNaReuniao(agent) {
  if ((await resolveModel(agent)).mock) {
    await sleep(600);
    return `Entendido! Aqui é ${agent.name}, ${agent.role}. (Estou sem cérebro de IA conectado.)`;
  }
  const r = reuniao();
  const conversa = r.mensagens.slice(-20).map((m) => `${nomeDe(m)}: ${m.text}`).join('\n');
  const presentes = state.agents.map((a) => `${a.name} (${a.role})`).join(', ');
  const pedido = `Você está numa REUNIÃO GERAL presencial, em pé na sala de reunião, com o CEO ${CEO()} e todos os funcionários: ${presentes}.

Conversa até agora:
${conversa}

Agora é a sua vez de falar, como ${agent.name}. Responda ao que o CEO disse do ponto de vista da sua função, sem repetir o que os colegas já falaram. Fale curto (1 a 3 frases), natural, como numa conversa em voz alta: sem listas, sem markdown, sem emojis, sem começar com o seu nome.`;
  return llmLoop({
    agent,
    system: systemPrompt(agent, 'chat'),
    effort: 'low',
    messages: [{ role: 'user', content: pedido }],
    tools: [],
    onTool: async () => 'Na reunião não dá para usar ferramentas.',
  });
}

// ---------- ROTINAS: radar (Pesquisa) e revisões de UX e QA ----------
// Rodam sozinhas de tempos em tempos e também pelos botões. Cada uma pede o trabalho ao chefe do departamento
// (que delega à equipe), guarda o resultado em Entregas e no Obsidian e avisa o dono.
const RADAR_FILE = path.join(path.dirname(ENTREGAS_DIR), 'radar.md');
const ROTINAS_FILE = path.join(path.dirname(ENTREGAS_DIR), 'rotinas.json');
const emAndamento = new Set();

const lerRotinas = () => {
  try { return JSON.parse(fs.readFileSync(ROTINAS_FILE, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return {};
    // QA: arquivo corrompido não pode disparar todas as rotinas pagas de novo em silêncio
    console.error(`[rotinas] ${ROTINAS_FILE} ilegível (${e.message}); guardei uma cópia .bak e as rotinas ficam marcadas como feitas agora`);
    try { fs.copyFileSync(ROTINAS_FILE, ROTINAS_FILE + '.bak'); } catch { /* sem cópia */ }
    const agora = Object.fromEntries(Object.keys(ROTINAS).map((k) => [k, Date.now()]));
    gravarRotinas(agora);
    return agora;
  }
};
function gravarRotinas(r) {
  fs.mkdirSync(path.dirname(ROTINAS_FILE), { recursive: true });
  fs.writeFileSync(ROTINAS_FILE + '.tmp', JSON.stringify(r));
  fs.renameSync(ROTINAS_FILE + '.tmp', ROTINAS_FILE);
}
const marcarRotina = (chave) => {
  const r = lerRotinas();
  r[chave] = Date.now();
  gravarRotinas(r);
};

function radarLer() {
  try { return { texto: fs.readFileSync(RADAR_FILE, 'utf8'), em: fs.statSync(RADAR_FILE).mtimeMs }; } catch { return null; }
}

/** Resumo curto das últimas novidades, que entra no prompt de todos para eles se manterem atualizados. */
function radarTexto() {
  const r = radarLer();
  if (!r) return '';
  const data = new Date(r.em).toLocaleDateString('pt-BR');
  return `Radar de IA e tecnologia (atualizado em ${data} pelo departamento de Pesquisa; use como contexto atual):\n${r.texto.slice(0, 1500)}`;
}

export function radarInfo() {
  const r = radarLer();
  return { rodando: emAndamento.has('radar'), atualizadoEm: r?.em ?? null, texto: r?.texto ?? '' };
}

const hoje = () => new Date().toISOString().slice(0, 10);

/** Salva o relatório em Entregas e, se houver cofre, também no Obsidian (pasta "Escritório IA/<pasta>"). */
function guardarRelatorio(chefe, pasta, titulo, texto) {
  const arq = `${slug(titulo)}-${hoje()}.md`;
  const corpo = `# ${titulo} (${hoje()})\n\n${texto}\n`;
  const rel = saveDeliverable(chefe, arq, corpo);
  try {
    const v = vault();
    if (v && fs.existsSync(v)) {
      const full = path.join(v, OBS_FOLDER, pasta, `${titulo} ${hoje()}.md`);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, corpo, 'utf8');
    }
  } catch (e) { console.error('Obsidian:', e.message); }
  return rel;
}

const ROTINAS: Record<string, Rotina> = {
  radar: {
    horas: 24, dep: 'dep_pesquisa', pasta: 'Pesquisa', titulo: 'Radar de IA e tecnologia',
    tarefa: (foco) => `Monte o radar das últimas novidades e diga o que eu INDICO para o dono. Use a busca na web (WebSearch/WebFetch).
Delegue em UM lote: Inês pesquisa IA (modelos, agentes, ferramentas, pesquisas, lançamentos) e Tomás pesquisa tecnologia em geral (linguagens, frameworks, mercado de software, segurança)${foco ? `; Bruna pesquisa a fundo: ${foco}` : ''}.
Peça a cada um de 3 a 5 itens dos últimos 30 dias, cada um com data, fonte (veículo e link) e uma frase sobre o que muda na prática. Rejeite item sem data ou sem fonte.
Entregue em Markdown, nesta ordem:
1. "## Radar de IA" e "## Radar de tecnologia": tópicos curtos com data e fonte.
2. "## Específico para você": o que se relaciona com Empresa X, Universidade X, estudos (idiomas, programação) e os projetos do dono.
3. "## O que eu indico": de 3 a 5 recomendações CONCRETAS, cada uma com: o que fazer (estudar, testar, adotar ou ignorar), por quê e quanto tempo leva.
Se a pesquisa falhar e não houver itens verificados, responda SOMENTE "FALHOU: " e o motivo. Contexto do dono: ${state.settings.context}`,
    salvarRadar: true,
  },
  ux: {
    horas: 24 * 7, dep: 'dep_ux', pasta: 'UX', titulo: 'Revisão de UX',
    tarefa: (foco) => `Faça a revisão de UX. Delegue em UM lote: Yara revisa a interface do próprio Keita Enterprise (index.html, src/main.ts, src/style.css e src/office.ts) e Nico revisa a experiência dos projetos do dono liberados (listar_projeto sem caminho mostra as raízes; se só houver o Keita Enterprise, revise também o fluxo de uso de ponta a ponta: conversa, reunião, tarefas, entregas)${foco ? `. Foco pedido: ${foco}` : ''}.
Peça achados reais, vindos do código lido. Consolide em Markdown: "## Resumo" (3 linhas), "## Melhorias priorizadas" (tabela: prioridade, problema, arquivo, sugestão, esforço) e "## Fazer primeiro" (as 3 melhores). Máximo de 12 achados.`,
  },
  arquiteto: {
    horas: 0, manual: true, dep: 'dep_arquitetura', pasta: 'Arquitetura', titulo: 'Plano técnico do campus',
    tarefa: (foco) => `Planeje a implementação do campus descrita em docs/campus-especificacoes.md. Leia PRIMEIRO esse arquivo e depois o código real (src/office.ts por inteiro, e src/main.ts, src/style.css e server/store.ts onde precisar) com listar_projeto e ler_projeto. Planeje em cima do que existe: cite arquivos, funções e constantes reais, sem inventar nada.
Entregue em Markdown: 1) "## Diagnóstico": o que no código manda hoje no layout (constantes, grade, rotas, colisores, câmera) e o que impede o campus; 2) "## Modelo de dados": como descrever edifícios, grupos e andares por dados; 3) "## Mudanças por arquivo": função por função, o que muda e por quê; 4) "## Rota entre edifícios": o algoritmo, reaproveitando corridorPath e route; 5) "## Câmera, painel e primeira pessoa"; 6) "## Etapas": pequenas, em ordem, cada uma com critério de aceite testável e o que NÃO deve quebrar; 7) "## Riscos": e como reduzi-los; 8) "## Perguntas para o dono".${foco ? ` Foco pedido: ${foco}.` : ''}
Antes de entregar, critique o seu próprio rascunho e corrija.`,
  },
  qa: {
    horas: 24 * 7, dep: 'dep_qa', pasta: 'QA', titulo: 'Revisão de QA',
    tarefa: (foco) => `Faça a revisão de QA. Delegue em UM lote: Dudu revisa o código do próprio Keita Enterprise (server/*.js e src/*.js) atrás de bugs, casos de borda, erros sem tratamento e riscos de segurança; Maya faz o mesmo nos projetos liberados (listar_projeto sem caminho mostra as raízes) ou monta o plano de testes do Keita Enterprise se não houver outros${foco ? `. Foco pedido: ${foco}` : ''}.
Peça achados reais, vindos do código lido, com arquivo, como reproduzir e correção. Consolide em Markdown: "## Resumo" (3 linhas), "## Achados priorizados" (tabela: severidade, problema, arquivo, como reproduzir, correção) e "## Fazer primeiro" (os 3 mais graves). Máximo de 12 achados e descarte o que for só suspeita sem base no código.`,
  },
};

/** Pede a rotina ao chefe do departamento. Retorna logo; o trabalho roda em segundo plano. */
export function rodarRotina(chave, foco = '') {
  const rot = ROTINAS[chave];
  if (!rot) return { ok: false, motivo: 'Rotina desconhecida.' };
  if (emAndamento.has(chave)) return { ok: false, motivo: `${rot.titulo}: já está rodando.` };
  const chefe = state.agents.find((a) => a.departmentId === rot.dep && rankOf(a) === 'chefe');
  if (!chefe) return { ok: false, motivo: 'Esse departamento ainda não tem chefe.' };
  emAndamento.add(chave);
  const t = createTask({ agentId: chefe.id, title: rot.titulo, description: rot.tarefa(foco), createdBy: 'dono' });
  setTimeout(async () => {
    try {
      const r = String(await runTask(t.id) ?? '').trim();
      if (r && !/^(Erro|FALHOU)/i.test(r)) {
        marcarRotina(chave);
        if (rot.salvarRadar) { fs.mkdirSync(path.dirname(RADAR_FILE), { recursive: true }); fs.writeFileSync(RADAR_FILE, r); }
        const rel = guardarRelatorio(chefe, rot.pasta, rot.titulo, r);
        emit({ type: 'toast', kind: 'ok', text: `✅ ${rot.titulo} pronto: veja em 📄 Entregas (${rel})` });
      } else {
        emit({ type: 'toast', kind: 'erro', text: `⚠️ ${rot.titulo} não ficou pronto: ${r.slice(0, 140)}` });
      }
    } catch (e) {
      console.error(`[rotina ${chave}]`, e.message);
      emit({ type: 'toast', kind: 'erro', text: `⚠️ ${rot.titulo} falhou: ${e.message}` });
    } finally { emAndamento.delete(chave); changed(); }
  }, 300);
  return { ok: true, tarefa: t.id };
}
export const atualizarRadar = (foco) => rodarRotina('radar', foco);

export function rotinasInfo() {
  const feitas = lerRotinas();
  return Object.entries(ROTINAS).map(([chave, r]) => ({ chave, titulo: r.titulo, rodando: emAndamento.has(chave), ultima: feitas[chave] ?? null, a_cada_horas: r.horas }));
}

/** Na partida: prepara as skills e agenda as rotinas (só rodam se estiverem atrasadas). */
export async function iniciarRotinas() {
  try { seedSkills(); } catch (e) { console.error('Skills:', e.message); }
  if (process.env.ROTINAS_AUTO === '0' || process.env.RADAR_AUTO === '0') return;
  const verificar = async () => {
    for (const [chave, rot] of Object.entries(ROTINAS)) {
      if (rot.manual) continue; // só roda pelo botão
      const horas = Number(process.env[`ROTINA_${chave.toUpperCase()}_HORAS`]) || rot.horas;
      const ultima = lerRotinas()[chave] ?? 0;
      if (Date.now() - ultima < horas * 3600e3 || emAndamento.size) continue; // uma rotina por vez
      const chefe = state.agents.find((a) => a.departmentId === rot.dep && rankOf(a) === 'chefe');
      if (chefe && !(await resolveModel(chefe)).mock) { console.log(`🔁 Rotina: ${rot.titulo}`); rodarRotina(chave); }
    }
  };
  setTimeout(verificar, 90e3); // espera os cérebros subirem
  setInterval(verificar, 3600e3);
}
