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
} from './store.js';
import { resolveModel, llmLoop } from './providers.js';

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

// ---------- prompt de sistema ----------
function systemPrompt(agent, mode) {
  const dept = findDept(agent.departmentId);
  const room = findRoom(agent.roomId);
  const subs = subordinates(agent);
  const chefe = boss(agent);
  const hoje = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  const linha = (a) => `- ${a.id} | ${a.name}: ${a.role} (${RANKS[rankOf(a)]?.label}, ${findDept(a.departmentId)?.name} / ${roomName(a)})`;
  const salas = state.rooms.filter((r) => r.departmentId === agent.departmentId).map((r) => `- ${r.name}: ${r.description}`).join('\n');
  const isDocs = agent.departmentId === 'dep_docs';
  return `Você é ${agent.name}, ${agent.role} na "empresa" pessoal de ${state.settings.ownerName}.
Essa "empresa" organiza a vida dele em departamentos e salas, e os funcionários são agentes de IA como você.

Sobre ${state.settings.ownerName}: ${state.settings.context}
Seu departamento: ${dept?.name}: ${dept?.description ?? ''}
${room ? `Sua sala: ${room.name}: ${room.description}` : ''}
${salas && rankOf(agent) !== 'agente' ? `Salas do departamento:\n${salas}` : ''}
Sua personalidade: ${agent.personality}
Hoje é ${hoje}.
${chefe ? `Você responde a: ${chefe.name} (${chefe.role}).` : ''}

${ROLE_RULES[rankOf(agent)]}

${subs.length ? `Quem você pode acionar (use o id):\n${subs.map(linha).join('\n')}` : 'Você não delega: execute você mesmo.'}

Regras gerais:
- Responda sempre em português do Brasil (a não ser que a tarefa peça outro idioma), de forma objetiva.
- Entregue resultados concretos (planos, listas, textos prontos), não promessas.
- Documentos que valem guardar: use salvar_entrega.
- Você pode consultar a documentação do dono no Obsidian com buscar_docs e ler_doc.${isDocs ? '\n- Você é do departamento de Documentação: pode criar notas novas no Obsidian com criar_doc (ficam na pasta "Escritório IA" do cofre).' : ''}
${mode === 'chat'
    ? `- Você está conversando com o dono. Se ele pedir um trabalho de verdade, use criar_tarefa (para você${subs.length ? ' ou alguém da sua equipe' : ''}) e avise que a tarefa foi criada.`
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
  input_schema: { type: 'object', properties: { caminho: { type: 'string' } }, required: ['caminho'] },
};
const TOOL_DELEGAR = {
  name: 'delegar_tarefas',
  description: 'Envia um lote de subtarefas para pessoas da sua equipe. Elas trabalham ao mesmo tempo e você recebe todos os resultados juntos.',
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

function toolsFor(agent, mode) {
  const t = [TOOL_SALVAR, TOOL_LISTAR, TOOL_LER, TOOL_BUSCAR_DOCS, TOOL_LER_DOC];
  if (agent.departmentId === 'dep_docs') t.push(TOOL_CRIAR_DOC);
  if (subordinates(agent).length) t.push(mode === 'chat' ? TOOL_CRIAR : TOOL_DELEGAR);
  else if (mode === 'chat') t.push(TOOL_CRIAR);
  return t;
}

// ---------- entregas ----------
export function saveDeliverable(agent, nome, conteudo) {
  const dept = findDept(agent.departmentId);
  const dir = path.join(ENTREGAS_DIR, slug(dept?.name ?? 'geral'));
  fs.mkdirSync(dir, { recursive: true });
  const file = slug(path.basename(nome).replace(/\.[a-z0-9]+$/i, '')) + (path.extname(nome) || '.md');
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
export function createTask({ agentId, title, description, parentId = null, createdBy = 'dono' }) {
  const agent = findAgent(agentId);
  if (!agent) throw new Error(`Funcionário ${agentId} não existe`);
  const now = Date.now();
  const task = {
    id: id('tsk'), agentId, title, description, parentId, createdBy,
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

export async function runTask(taskId, depth = 0) {
  const task = state.tasks.find((t) => t.id === taskId);
  const agent = findAgent(task.agentId);
  task.status = 'em_andamento';
  log(task, `${agent.name} começou a tarefa`);
  bump(agent.id, 'tasks', +1);
  emit({ type: 'speech', agentId: agent.id, text: `Mãos à obra: ${task.title}` });
  try {
    task.result = (await resolveModel(agent)).mock ? await mockTask(task, agent, depth) : await realTask(task, agent, depth);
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
  const allowed = new Set(subordinates(agent).map((a) => a.id));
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
  if (name === 'criar_doc') {
    if (agent.departmentId !== 'dep_docs') return 'Só o departamento de Documentação pode escrever no Obsidian.';
    return writeDoc(agent, String(input.caminho ?? 'nota.md'), String(input.conteudo ?? ''));
  }
  return null;
}

async function realTask(task, agent, depth) {
  const quem = task.createdBy === 'dono' ? state.settings.ownerName : findAgent(task.createdBy)?.name ?? 'alguém';
  const messages = [{ role: 'user', content: `Nova tarefa (de ${quem}):\n\n# ${task.title}\n\n${task.description || ''}` }];
  return llmLoop({
    agent,
    system: systemPrompt(agent, 'task'),
    messages,
    tools: toolsFor(agent, 'task'),
    onTool: async (name, input) => {
      if (name === 'delegar_tarefas') return delegateBatch(task, agent, depth, input.tarefas);
      return (await commonTool(agent, name, input, task)) ?? 'Ferramenta desconhecida';
    },
  });
}

// ---------- conversa ----------
export async function chat(agentId, text) {
  const agent = findAgent(agentId);
  if (!agent) throw new Error('Funcionário não encontrado');
  const history = (state.chats[agentId] ??= []);
  history.push({ role: 'user', content: text, at: Date.now() });
  changed();
  bump(agentId, 'chat', +1);
  try {
    let reply;
    if ((await resolveModel(agent)).mock) {
      reply = await mockChat(agent, text);
    } else {
      const messages = history.filter((m) => !m.error).slice(-30).map(({ role, content }) => ({ role, content }));
      if (messages[0]?.role === 'assistant') messages.shift();
      reply = await llmLoop({
        agent,
        system: systemPrompt(agent, 'chat'),
        messages,
        tools: toolsFor(agent, 'chat'),
        onTool: async (name, input) => {
          if (name === 'criar_tarefa') {
            const alvo = findAgent(input.agente_id);
            if (!alvo) return `Não existe ninguém com id ${input.agente_id}.`;
            if (alvo.id !== agent.id && !subordinates(agent).some((s) => s.id === alvo.id)) return `${alvo.name} não faz parte da sua equipe.`;
            const t = createTask({ agentId: alvo.id, title: input.titulo, description: input.descricao, createdBy: agent.id });
            if (alvo.id !== agent.id) emit({ type: 'visit', from: agent.id, to: alvo.id, text: `${alvo.name}, tarefa nova: ${t.title}` });
            setTimeout(() => runTask(t.id), alvo.id !== agent.id ? 4000 : 500);
            return `Tarefa criada (${t.id}) para ${alvo.name}.`;
          }
          return (await commonTool(agent, name, input, null)) ?? 'Ferramenta desconhecida';
        },
      });
    }
    history.push({ role: 'assistant', content: reply || '(sem resposta)', at: Date.now() });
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
