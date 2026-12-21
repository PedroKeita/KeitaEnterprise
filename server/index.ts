// Servidor do Keita Enterprise: API dos agentes + interface 3D, tudo em http://localhost:5173
import { PACKAGED, DIST_DIR } from './core/paths.ts';
import { seedSkills } from './team/skills.ts';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { applyTemplate } from './team/templates.ts';
import { appVersion, diagnostics } from './core/diagnostics.ts';
import { defaultStructure, state, changed, bus, publicState, id, findAgent, findDept, findRoom, RANKS } from './core/store.ts';
import { chat, createTask, runTask, answerDecision, listDeliverables, readDeliverable, beginMeeting, closeMeeting, speakInMeeting, refreshRadar, radarInfo, runRoutine, routinesInfo, startRoutines } from './team/agents.ts';
import { agentChanges, revertChange, codeWriters } from './code/writer.ts';
import { validModel, seconds, isValidName, isValidColor, isValidText, localGuard, readDeadline, modeWithDeadline } from './core/validation.ts';
import { providers, refreshProviders, modelOptions, resolveModel, transcribe, testBrain, brainStatus, quotas, usageSamples } from './ai/providers.ts';

const PORT = Number(process.env.PORT) || 5173;
const PROD = process.argv.includes('--prod') || PACKAGED;
const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b7cf6', '#ef4444', '#14b8a6', '#f97316', '#84cc16', '#06b6d4'];

const app = express();
app.use(express.json({ limit: '2mb' }));
import { startClaudeUsage } from './ai/claudeUsage.ts';
import { connectionsState, saveApiKey, removeApiKey, saveGeminiKey, removeGeminiKey, downloadModel, openTerminal, writeTerminal, resizeTerminal, closeTerminal, listenTerminal } from './core/connections.ts';

const api = express.Router();
// QA: só a tela do próprio app pode chamar a API (bloqueia sites externos e DNS rebinding)
api.use(localGuard(PORT));
// segundo plano: erro de tarefa nunca derruba o servidor
const inBackground = (p) => Promise.resolve(p).catch((e) => console.error('[tarefa]', e?.message ?? e));
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); }
};


api.get('/state', (req, res) => res.json(publicState()));

// Cérebros disponíveis (modelos locais do Ollama e do Gemini)
api.get('/codigo/mudancas', async (req, res) => res.json({ escritores: codeWriters(), mudancas: await agentChanges(30) }));
api.post('/codigo/reverter', async (req, res) => {
  try { res.json({ ok: true, resultado: await revertChange(String(req.body?.hash ?? '')) }); } catch (e) { res.status(400).json({ ok: false, erro: e.message }); }
});
api.post('/cerebro/testar', async (req, res) => {
  try { res.json(await testBrain(validModel(req.body?.spec))); } catch (e) { res.status(400).json({ ok: false, erro: e.message }); }
});
// Conexões: chave do Gemini, Ollama e terminal de login das assinaturas
api.get('/conexoes', async (req, res) => { await refreshProviders(); res.json(connectionsState()); });
api.put('/conexoes/gemini', wrap(async (req, res) => { const r = await saveGeminiKey(req.body?.chave); await refreshProviders(); res.json(r); }));
api.put('/conexoes/api/:id', wrap(async (req, res) => res.json(await saveApiKey(req.params.id, req.body?.chave))));
api.delete('/conexoes/api/:id', wrap(async (req, res) => res.json(await removeApiKey(req.params.id))));
api.delete('/conexoes/gemini', (req, res) => res.json(removeGeminiKey()));
api.post('/conexoes/ollama/baixar', wrap((req, res) => res.json(downloadModel(req.body?.modelo))));
api.post('/terminal', wrap(async (req, res) => res.json(await openTerminal(req.body?.provedor, req.body?.cols, req.body?.rows))));
api.post('/terminal/:id/entrada', wrap((req, res) => { writeTerminal(req.params.id, req.body?.dados); res.json({ ok: true }); }));
api.post('/terminal/:id/tamanho', wrap((req, res) => { resizeTerminal(req.params.id, req.body?.cols, req.body?.rows); res.json({ ok: true }); }));
api.delete('/terminal/:id', (req, res) => { closeTerminal(req.params.id); res.json({ ok: true }); });
api.get('/terminal/:id/saida', (req, res) => {
  let unsubscribe = () => {};
  try {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    unsubscribe = listenTerminal(req.params.id, (t) => res.write(`data: ${JSON.stringify(t)}\n\n`));
  } catch (e) { res.end(`event: erro\ndata: ${JSON.stringify(e.message)}\n\n`); }
  req.on('close', () => unsubscribe());
});
api.get('/cotas', (req, res) => res.json({ cotas: quotas(), orcamentos: state.settings.orcamentos ?? {} }));
api.get('/cotas/amostras', (req, res) => res.json(usageSamples()));
api.put('/cotas/orcamentos', wrap((req, res) => {
  const o = {};
  for (const [k, v] of Object.entries(req.body ?? {})) if (/^(claude|copilot|agy):[a-z_]+$/.test(k) && Number(v) > 0) o[k] = Math.round(Number(v));
  state.settings.orcamentos = o;
  changed();
  res.json({ ok: true, orcamentos: o });
}));
api.get('/models', async (req, res) => {
  await refreshProviders();
  const brains = {};
  for (const a of state.agents) brains[a.id] = (await resolveModel(a)).label;
  res.json({ providers, options: modelOptions(), brains, cerebros: brainStatus() });
});

// Eventos ao vivo (Server-Sent Events)
api.get('/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  const send = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
  send({ type: 'state', state: publicState() });
  bus.on('event', send);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { bus.off('event', send); clearInterval(ping); });
});

// Primeiro uso: nome, como te chamar, modelo de equipe (só enquanto o assistente não foi concluído)
api.post('/onboarding', wrap((req, res) => {
  if (state.settings.onboarded) throw new Error('O primeiro uso já foi concluído.');
  const { companyName, ownerName, template, skip, companyColor } = req.body ?? {};
  if (!skip) {
    if (companyColor) state.settings.companyColor = isValidColor(companyColor);
    if (companyName !== undefined) state.settings.companyName = isValidName(companyName, 'Nome da empresa', 40);
    if (ownerName !== undefined) state.settings.ownerName = String(ownerName).trim().slice(0, 40) || 'Chefe';
    if (template && template !== 'completa') {
      const next = applyTemplate(defaultStructure(), String(template));
      Object.assign(state, { departments: next.departments, rooms: next.rooms, agents: next.agents });
      const ids = new Set(state.agents.map((a) => a.id));
      for (const k of Object.keys(state.chats)) if (!ids.has(k)) delete state.chats[k];
    }
  }
  state.settings.onboarded = true;
  changed();
  res.json({ ok: true });
}));

// Ajuda: versão e diagnóstico (sem chaves)
// iniciadoEm: in development, Electron compares it with the files in server/ to tell whether this process runs stale code
const STARTED_AT = Date.now();
api.get('/versao', (req, res) => res.json({ versao: appVersion(), iniciadoEm: STARTED_AT }));
api.get('/diagnostico', (req, res) => res.type('text/plain').send(diagnostics(
  brainStatus().map((b) => ({ ia: b.nome, estado: b.estado, ultimoErro: b.ultimoErro })),
  { ollama: providers.ollama?.online ?? false, gemini: providers.gemini?.configured ?? false, funcionarios: state.agents.length, tarefas: state.tasks.length },
)));

// Configurações
api.patch('/settings', wrap((req, res) => {
  const { ownerName, context, defaultModel, obsidianVault, companyName, codeEditing, companyColor } = req.body ?? {};
  if (companyColor) state.settings.companyColor = isValidColor(companyColor);
  if (codeEditing !== undefined) state.settings.codeEditing = codeEditing === true || codeEditing === 'on';
  if (companyName !== undefined) state.settings.companyName = isValidName(companyName, 'Nome da empresa', 40);
  if (obsidianVault !== undefined) state.settings.obsidianVault = String(obsidianVault).trim();
  if (defaultModel !== undefined) state.settings.defaultModel = validModel(defaultModel);
  if (ownerName !== undefined) state.settings.ownerName = String(ownerName).trim() || 'Chefe';
  if (context !== undefined) state.settings.context = String(context);
  changed();
  res.json(state.settings);
}));

// Validação dos campos de departamento e sala (erros viram 400 pelo wrap)
// Grupo = edifício do campus. Vazio = sem grupo (vai para a Expansão). O Central só aceita a Diretoria (andares fixos).
const isValidGroup = (v, depId) => {
  if (v == null || v === '') return null;
  const g = String(v);
  if (!(state.grupos ?? []).some((x) => x.id === g)) throw new Error('Grupo desconhecido');
  if (g === 'central' && depId !== 'dep_diretoria') throw new Error('O edifício Central já está cheio: escolha outro grupo ou "Sem grupo"');
  return g;
};

// Departamentos
api.post('/departments', wrap((req, res) => {
  const { name, description = '', color, grupo: group } = req.body ?? {};
  const dep = {
    id: id('dep'),
    name: isValidName(name, 'ao departamento'),
    description: isValidText(description),
    color: color === undefined || color === null ? COLORS[state.departments.length % COLORS.length] : isValidColor(color),
    grupo: null,
  };
  dep.grupo = isValidGroup(group, dep.id);
  state.departments.push(dep);
  changed();
  res.json(dep);
}));
api.patch('/departments/:id', wrap((req, res) => {
  const dep = findDept(req.params.id);
  if (!dep) throw new Error('Departamento não encontrado');
  const b = req.body ?? {};
  // valida tudo antes de mudar qualquer campo
  const newValue: Record<string, any> = {};
  if (b.name !== undefined) newValue.name = isValidName(b.name, 'ao departamento');
  if (b.color !== undefined) newValue.color = isValidColor(b.color);
  if (b.description !== undefined) newValue.description = isValidText(b.description);
  if (b.grupo !== undefined) newValue.grupo = isValidGroup(b.grupo, dep.id);
  Object.assign(dep, newValue);
  changed();
  res.json(dep);
}));
api.delete('/departments/:id', wrap((req, res) => {
  const gone = state.agents.filter((a) => a.departmentId === req.params.id).map((a) => a.id);
  state.departments = state.departments.filter((d) => d.id !== req.params.id);
  state.rooms = state.rooms.filter((r) => r.departmentId !== req.params.id);
  state.agents = state.agents.filter((a) => !gone.includes(a.id));
  for (const g of gone) delete state.chats[g];
  cancelTasksOf(gone);
  changed();
  res.json({ ok: true });
}));

// Salas (subdivisões de um departamento)
api.post('/rooms', wrap((req, res) => {
  const { name, description = '', departmentId } = req.body ?? {};
  const displayName = isValidName(name, 'à sala');
  if (!findDept(departmentId)) throw new Error('Escolha um departamento');
  const room = { id: id('sala'), departmentId, name: displayName, description: isValidText(description) };
  state.rooms.push(room);
  changed();
  res.json(room);
}));
api.patch('/rooms/:id', wrap((req, res) => {
  const room = findRoom(req.params.id);
  if (!room) throw new Error('Sala não encontrada');
  const b = req.body ?? {};
  // valida antes de mudar qualquer campo
  const updated: Record<string, any> = {};
  if (b.name !== undefined) updated.name = isValidName(b.name, 'à sala');
  if (b.description !== undefined) updated.description = isValidText(b.description);
  Object.assign(room, updated);
  changed();
  res.json(room);
}));
api.delete('/rooms/:id', wrap((req, res) => {
  state.rooms = state.rooms.filter((r) => r.id !== req.params.id);
  for (const a of state.agents) if (a.roomId === req.params.id) a.roomId = null;
  changed();
  res.json({ ok: true });
}));

// Funcionários (agentes)
/** Tarefas ainda não começadas de funcionários removidos viram erro (em vez de quebrar quando chegar a vez). */
function cancelTasksOf(ids) {
  for (const t of state.tasks) if (ids.includes(t.agentId) && ['pendente', 'aguardando', 'precisa_dono'].includes(t.status)) {
    t.status = 'erro';
    t.result = 'Erro: o funcionário desta tarefa foi removido';
    t.log.push({ at: Date.now(), text: 'Funcionário removido: tarefa cancelada' });
  }
}
const deptRoom = (roomId, depId) => (roomId && findRoom(roomId)?.departmentId === depId ? roomId : null);
api.post('/agents', wrap((req, res) => {
  const b = req.body ?? {};
  const { departmentId, rank = 'agente' } = b;
  if (!findDept(departmentId)) throw new Error('Escolha um departamento');
  if (!RANKS[rank]) throw new Error('Nível inválido');
  const ag = { id: id('ag'), name: isValidName(b.name, 'ao funcionário'), role: isValidName(b.role, 'ao cargo', 120), departmentId, rank,
    roomId: deptRoom(b.roomId, departmentId), personality: isValidText(b.personality, 4000), model: validModel(b.model), pensarMin: seconds(b.pensarMin), status: 'livre' };
  state.agents.push(ag);
  changed();
  res.json(ag);
}));
api.patch('/agents/:id', wrap((req, res) => {
  const ag = findAgent(req.params.id);
  if (!ag) throw new Error('Funcionário não encontrado');
  const b = req.body ?? {};
  // QA: valida tudo antes de mudar qualquer campo
  const updated: Record<string, any> = {};
  if (b.name !== undefined) updated.name = isValidName(b.name, 'ao funcionário');
  if (b.role !== undefined) updated.role = isValidName(b.role, 'ao cargo', 120);
  if (b.departmentId !== undefined) { if (!findDept(b.departmentId)) throw new Error('Departamento não encontrado'); updated.departmentId = b.departmentId; }
  if (b.rank !== undefined) { if (!RANKS[b.rank]) throw new Error('Nível inválido'); updated.rank = b.rank; }
  if (b.personality !== undefined) updated.personality = isValidText(b.personality, 4000);
  if (b.model !== undefined) updated.model = validModel(b.model);
  if (b.pensarMin !== undefined) updated.pensarMin = seconds(b.pensarMin);
  updated.roomId = deptRoom(b.roomId !== undefined ? b.roomId : ag.roomId, updated.departmentId ?? ag.departmentId);
  Object.assign(ag, updated);
  changed();
  res.json(ag);
}));
api.delete('/agents/:id', wrap((req, res) => {
  state.agents = state.agents.filter((a) => a.id !== req.params.id);
  delete state.chats[req.params.id];
  cancelTasksOf([req.params.id]);
  changed();
  res.json({ ok: true });
}));

// Reunião geral com o CEO
api.post('/reuniao/iniciar', (req, res) => { beginMeeting(); res.json({ ok: true }); });
api.post('/reuniao/encerrar', (req, res) => { closeMeeting(); res.json({ ok: true }); });
api.post('/reuniao/falar', wrap(async (req, res) => {
  const b = req.body ?? {};
  const textValue = String(b.texto ?? '').trim();
  if (!textValue) return res.status(400).json({ error: 'Mensagem vazia' });
  res.json(speakInMeeting(textValue, { falado: !!b.falado, modo: b.modo }));
}));

// Conversa
api.get('/agents/:id/chat', (req, res) => res.json(state.chats[req.params.id] ?? []));
api.post('/agents/:id/chat', wrap(async (req, res) => {
  const textArg = String(req.body?.message ?? '').trim();
  if (!textArg) throw new Error('Escreva uma mensagem');
  const reply = await chat(req.params.id, textArg, { falado: !!req.body?.falado });
  res.json({ reply });
}));
// Microfone: recebe o áudio (WAV) e devolve o texto transcrito pelo Gemini
api.post('/transcrever', express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '25mb' }), wrap(async (req, res) => {
  res.json({ texto: await transcribe(req.body, req.get('content-type') || 'audio/wav') });
}));
api.delete('/agents/:id/chat', (req, res) => { delete state.chats[req.params.id]; changed(); res.json({ ok: true }); });

// Reinicia o servidor (usado depois de atualizar os arquivos). Só no Windows, pelo mesmo lançador da inicialização.
api.post('/admin/reiniciar', (req, res) => {
  // instalado: o app (Electron) sobe o servidor de novo sozinho quando ele sai
  if (PACKAGED) { res.json({ ok: true }); setTimeout(() => process.exit(0), 300); return; }
  const vbs = path.resolve('scripts', 'start-hidden.vbs');
  if (process.platform !== 'win32' || !fs.existsSync(vbs)) return res.status(400).json({ error: 'Reinício automático só funciona no Windows' });
  res.json({ ok: true });
  // ping espera ~3 s (timeout não funciona sem janela); argumentos literais para o cmd entender as aspas
  const child = spawn('cmd.exe', ['/d', '/s', '/c', `"ping -n 4 127.0.0.1 >nul & wscript.exe "${vbs}" /semnavegador & echo reinicio %date% %time% >> "${path.resolve('logs', 'reinicio.log')}""`],
    { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
  child.unref();
  setTimeout(() => process.exit(0), 500);
});

// Tarefas
api.get('/tasks/:id', wrap((req, res) => {
  const t = state.tasks.find((x) => x.id === req.params.id);
  if (!t) throw new Error('Tarefa não encontrada');
  res.json({ ...t, subtasks: state.tasks.filter((x) => x.parentId === t.id) });
}));
api.post('/tasks', wrap((req, res) => {
  const { agentId, title, description = '', modo: taskMode = 'normal', prazo: deadline = '', model = '' } = req.body ?? {};
  if (typeof title !== 'string' || !title.trim()) throw new Error('Dê um título à tarefa');
  const when = readDeadline(deadline);
  const finalMode = modeWithDeadline(taskMode, when);
  const t = createTask({ agentId, title: title.trim().slice(0, 200), description: isValidText(description, 20000), modo: finalMode, prazo: Number.isFinite(when) ? when : null, model: validModel(model) });
  inBackground(runTask(t.id)); // roda em segundo plano
  res.json(t);
}));
// O dono responde a pergunta de uma tarefa parada: { opcao: índice da opção, texto: resposta livre }
api.post('/tasks/:id/decisao', wrap((req, res) => {
  const result = answerDecision(req.params.id, req.body?.opcao, req.body?.texto);
  inBackground(result);
  res.json({ ok: true });
}));

api.post('/tasks/:id/retry', wrap((req, res) => {
  const t = state.tasks.find((x) => x.id === req.params.id);
  if (!t) throw new Error('Tarefa não encontrada');
  // QA: não roda a mesma tarefa duas vezes ao mesmo tempo
  if (['em_andamento', 'aguardando', 'pendente'].includes(t.status)) return res.status(409).json({ error: 'Essa tarefa ainda está na fila ou rodando' });
  if (t.status === 'precisa_dono') return res.status(409).json({ error: 'Essa tarefa está esperando a sua decisão: responda em Decisões' });
  // ao tentar de novo dá para trocar a pessoa e a IA
  if (req.body?.agentId && req.body.agentId !== t.agentId) {
    if (!findAgent(req.body.agentId)) throw new Error('Funcionário não encontrado');
    t.log.push({ at: Date.now(), text: `Passada de ${findAgent(t.agentId)?.name ?? '?'} para ${findAgent(req.body.agentId).name}` });
    t.agentId = req.body.agentId;
  }
  if (req.body?.model !== undefined) t.model = validModel(req.body.model);
  inBackground(runTask(t.id));
  res.json({ ok: true });
}));
api.delete('/tasks/:id', wrap((req, res) => {
  const kill = new Set([req.params.id]);
  for (const t of state.tasks) if (kill.has(t.parentId)) kill.add(t.id);
  state.tasks = state.tasks.filter((t) => !kill.has(t.id));
  changed();
  res.json({ ok: true });
}));
api.post('/tasks/clear-done', (req, res) => {
  const before = state.tasks.length;
  state.tasks = state.tasks.filter((t) => t.status !== 'concluida');
  changed();
  res.json({ ok: true, removidas: before - state.tasks.length });
});

// Entregas (documentos que os agentes salvaram)
api.get('/entregas', (req, res) => res.json(listDeliverables()));
api.get('/entregas/arquivo', wrap((req, res) => res.type('text/plain').send(readDeliverable(String(req.query.path)))));

// Radar de IA e tecnologia (departamento de Pesquisa)
api.get('/radar', (req, res) => res.json(radarInfo()));
api.get('/rotinas', (req, res) => res.json(routinesInfo()));
api.post('/rotinas/:chave', wrap((req, res) => res.json(runRoutine(req.params.chave, String(req.body?.foco ?? '').slice(0, 200)))));
api.post('/radar/atualizar', wrap((req, res) => res.json(refreshRadar(String(req.body?.foco ?? '').slice(0, 200)))));

// rota que não existe: JSON claro (antes caía na página e a tela quebrava com erro estranho)
api.use((req, res) => res.status(404).json({ error: 'Essa função não existe neste servidor; reinicie o app para carregar a versão nova' }));
app.use('/api', api);

// Interface 3D
if (PROD && fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('/{*splat}', (req, res) => res.sendFile(path.join(DIST_DIR, 'index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🏢 Keita Enterprise rodando em http://localhost:${PORT}`);
  // modo seguro (testes): nada de IA rodando sozinha em segundo plano
  try { seedSkills(); } catch (e) { console.error('Skills:', e.message); }
  if (!process.env.KEITA_SAFE_MODE) startRoutines();
  startClaudeUsage(); // barra do Claude igual ao /usage (lê a cada 3 min)
  refreshProviders().then((p) => {
    console.log(p.ollama.online ? `💻 Ollama: ${p.ollama.models.map((m) => m.id).join(', ') || 'nenhum modelo baixado'}` : '💻 Ollama: não encontrado');
    console.log(p.gemini.configured ? '✨ Gemini: configurado' : '✨ Gemini: sem GEMINI_API_KEY no .env');
  });
});
