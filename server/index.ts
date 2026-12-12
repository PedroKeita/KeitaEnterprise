// Servidor do Keita Enterprise: API dos agentes + interface 3D, tudo em http://localhost:5173
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { state, changed, bus, publicState, id, findAgent, findDept, findRoom, RANKS } from './store.ts';
import { chat, createTask, runTask, listDeliverables, readDeliverable, iniciarReuniao, encerrarReuniao, falarNaReuniao, atualizarRadar, radarInfo, rodarRotina, rotinasInfo, iniciarRotinas } from './agents.ts';
import { mudancasDeAgentes, reverterMudanca, escritoresCodigo } from './codigo.ts';
import { modeloValido, segundos, nomeValido, corValida, textoValido, guardaLocal, lerPrazo, modoComPrazo } from './validacao.ts';
import { providers, refreshProviders, modelOptions, resolveModel, transcribe, testarCerebro, statusCerebros, cotas, amostrasUso } from './providers.ts';

const PORT = Number(process.env.PORT) || 5173;
const PROD = process.argv.includes('--prod');
const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b7cf6', '#ef4444', '#14b8a6', '#f97316', '#84cc16', '#06b6d4'];

const app = express();
app.use(express.json({ limit: '2mb' }));
import { iniciarUsoClaude } from './cerebros/usoClaude.ts';
import { estadoConexoes, salvarChaveApi, removerChaveApi, salvarChaveGemini, removerChaveGemini, baixarModelo, abrirTerminal, escreverTerminal, redimensionarTerminal, fecharTerminal, ouvirTerminal } from './conexoes.ts';

const api = express.Router();
// QA: só a tela do próprio app pode chamar a API (bloqueia sites externos e DNS rebinding)
api.use(guardaLocal(PORT));
// segundo plano: erro de tarefa nunca derruba o servidor
const emSegundoPlano = (p) => Promise.resolve(p).catch((e) => console.error('[tarefa]', e?.message ?? e));
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); }
};


api.get('/state', (req, res) => res.json(publicState()));

// Cérebros disponíveis (modelos locais do Ollama e do Gemini)
api.get('/codigo/mudancas', async (req, res) => res.json({ escritores: escritoresCodigo(), mudancas: await mudancasDeAgentes(30) }));
api.post('/codigo/reverter', async (req, res) => {
  try { res.json({ ok: true, resultado: await reverterMudanca(String(req.body?.hash ?? '')) }); } catch (e) { res.status(400).json({ ok: false, erro: e.message }); }
});
api.post('/cerebro/testar', async (req, res) => {
  try { res.json(await testarCerebro(modeloValido(req.body?.spec))); } catch (e) { res.status(400).json({ ok: false, erro: e.message }); }
});
// Conexões: chave do Gemini, Ollama e terminal de login das assinaturas
api.get('/conexoes', async (req, res) => { await refreshProviders(); res.json(estadoConexoes()); });
api.put('/conexoes/gemini', wrap(async (req, res) => { const r = await salvarChaveGemini(req.body?.chave); await refreshProviders(); res.json(r); }));
api.put('/conexoes/api/:id', wrap(async (req, res) => res.json(await salvarChaveApi(req.params.id, req.body?.chave))));
api.delete('/conexoes/api/:id', wrap(async (req, res) => res.json(await removerChaveApi(req.params.id))));
api.delete('/conexoes/gemini', (req, res) => res.json(removerChaveGemini()));
api.post('/conexoes/ollama/baixar', wrap((req, res) => res.json(baixarModelo(req.body?.modelo))));
api.post('/terminal', wrap(async (req, res) => res.json(await abrirTerminal(req.body?.provedor, req.body?.cols, req.body?.rows))));
api.post('/terminal/:id/entrada', wrap((req, res) => { escreverTerminal(req.params.id, req.body?.dados); res.json({ ok: true }); }));
api.post('/terminal/:id/tamanho', wrap((req, res) => { redimensionarTerminal(req.params.id, req.body?.cols, req.body?.rows); res.json({ ok: true }); }));
api.delete('/terminal/:id', (req, res) => { fecharTerminal(req.params.id); res.json({ ok: true }); });
api.get('/terminal/:id/saida', (req, res) => {
  let parar = () => {};
  try {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    parar = ouvirTerminal(req.params.id, (t) => res.write(`data: ${JSON.stringify(t)}\n\n`));
  } catch (e) { res.end(`event: erro\ndata: ${JSON.stringify(e.message)}\n\n`); }
  req.on('close', () => parar());
});
api.get('/cotas', (req, res) => res.json({ cotas: cotas(), orcamentos: state.settings.orcamentos ?? {} }));
api.get('/cotas/amostras', (req, res) => res.json(amostrasUso()));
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
  res.json({ providers, options: modelOptions(), brains, cerebros: statusCerebros() });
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

// Configurações
api.patch('/settings', wrap((req, res) => {
  const { ownerName, context, defaultModel, obsidianVault } = req.body ?? {};
  if (obsidianVault !== undefined) state.settings.obsidianVault = String(obsidianVault).trim();
  if (defaultModel !== undefined) state.settings.defaultModel = modeloValido(defaultModel);
  if (ownerName !== undefined) state.settings.ownerName = String(ownerName).trim() || 'Chefe';
  if (context !== undefined) state.settings.context = String(context);
  changed();
  res.json(state.settings);
}));

// Validação dos campos de departamento e sala (erros viram 400 pelo wrap)
// Grupo = edifício do campus. Vazio = sem grupo (vai para a Expansão). O Central só aceita a Diretoria (andares fixos).
const grupoValido = (v, depId) => {
  if (v == null || v === '') return null;
  const g = String(v);
  if (!(state.grupos ?? []).some((x) => x.id === g)) throw new Error('Grupo desconhecido');
  if (g === 'central' && depId !== 'dep_diretoria') throw new Error('O edifício Central já está cheio: escolha outro grupo ou "Sem grupo"');
  return g;
};

// Departamentos
api.post('/departments', wrap((req, res) => {
  const { name, description = '', color, grupo } = req.body ?? {};
  const dep = {
    id: id('dep'),
    name: nomeValido(name, 'ao departamento'),
    description: textoValido(description),
    color: color === undefined || color === null ? COLORS[state.departments.length % COLORS.length] : corValida(color),
    grupo: null,
  };
  dep.grupo = grupoValido(grupo, dep.id);
  state.departments.push(dep);
  changed();
  res.json(dep);
}));
api.patch('/departments/:id', wrap((req, res) => {
  const dep = findDept(req.params.id);
  if (!dep) throw new Error('Departamento não encontrado');
  const b = req.body ?? {};
  // valida tudo antes de mudar qualquer campo
  const novo: Record<string, any> = {};
  if (b.name !== undefined) novo.name = nomeValido(b.name, 'ao departamento');
  if (b.color !== undefined) novo.color = corValida(b.color);
  if (b.description !== undefined) novo.description = textoValido(b.description);
  if (b.grupo !== undefined) novo.grupo = grupoValido(b.grupo, dep.id);
  Object.assign(dep, novo);
  changed();
  res.json(dep);
}));
api.delete('/departments/:id', wrap((req, res) => {
  const gone = state.agents.filter((a) => a.departmentId === req.params.id).map((a) => a.id);
  state.departments = state.departments.filter((d) => d.id !== req.params.id);
  state.rooms = state.rooms.filter((r) => r.departmentId !== req.params.id);
  state.agents = state.agents.filter((a) => !gone.includes(a.id));
  for (const g of gone) delete state.chats[g];
  cancelarTarefasDe(gone);
  changed();
  res.json({ ok: true });
}));

// Salas (subdivisões de um departamento)
api.post('/rooms', wrap((req, res) => {
  const { name, description = '', departmentId } = req.body ?? {};
  const nome = nomeValido(name, 'à sala');
  if (!findDept(departmentId)) throw new Error('Escolha um departamento');
  const room = { id: id('sala'), departmentId, name: nome, description: textoValido(description) };
  state.rooms.push(room);
  changed();
  res.json(room);
}));
api.patch('/rooms/:id', wrap((req, res) => {
  const room = findRoom(req.params.id);
  if (!room) throw new Error('Sala não encontrada');
  const b = req.body ?? {};
  // valida antes de mudar qualquer campo
  const novo: Record<string, any> = {};
  if (b.name !== undefined) novo.name = nomeValido(b.name, 'à sala');
  if (b.description !== undefined) novo.description = textoValido(b.description);
  Object.assign(room, novo);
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
function cancelarTarefasDe(ids) {
  for (const t of state.tasks) if (ids.includes(t.agentId) && ['pendente', 'aguardando'].includes(t.status)) {
    t.status = 'erro';
    t.result = 'Erro: o funcionário desta tarefa foi removido';
    t.log.push({ at: Date.now(), text: 'Funcionário removido: tarefa cancelada' });
  }
}
const salaDoDept = (roomId, depId) => (roomId && findRoom(roomId)?.departmentId === depId ? roomId : null);
api.post('/agents', wrap((req, res) => {
  const b = req.body ?? {};
  const { departmentId, rank = 'agente' } = b;
  if (!findDept(departmentId)) throw new Error('Escolha um departamento');
  if (!RANKS[rank]) throw new Error('Nível inválido');
  const ag = { id: id('ag'), name: nomeValido(b.name, 'ao funcionário'), role: nomeValido(b.role, 'ao cargo', 120), departmentId, rank,
    roomId: salaDoDept(b.roomId, departmentId), personality: textoValido(b.personality, 4000), model: modeloValido(b.model), pensarMin: segundos(b.pensarMin), status: 'livre' };
  state.agents.push(ag);
  changed();
  res.json(ag);
}));
api.patch('/agents/:id', wrap((req, res) => {
  const ag = findAgent(req.params.id);
  if (!ag) throw new Error('Funcionário não encontrado');
  const b = req.body ?? {};
  // QA: valida tudo antes de mudar qualquer campo
  const novo: Record<string, any> = {};
  if (b.name !== undefined) novo.name = nomeValido(b.name, 'ao funcionário');
  if (b.role !== undefined) novo.role = nomeValido(b.role, 'ao cargo', 120);
  if (b.departmentId !== undefined) { if (!findDept(b.departmentId)) throw new Error('Departamento não encontrado'); novo.departmentId = b.departmentId; }
  if (b.rank !== undefined) { if (!RANKS[b.rank]) throw new Error('Nível inválido'); novo.rank = b.rank; }
  if (b.personality !== undefined) novo.personality = textoValido(b.personality, 4000);
  if (b.model !== undefined) novo.model = modeloValido(b.model);
  if (b.pensarMin !== undefined) novo.pensarMin = segundos(b.pensarMin);
  novo.roomId = salaDoDept(b.roomId !== undefined ? b.roomId : ag.roomId, novo.departmentId ?? ag.departmentId);
  Object.assign(ag, novo);
  changed();
  res.json(ag);
}));
api.delete('/agents/:id', wrap((req, res) => {
  state.agents = state.agents.filter((a) => a.id !== req.params.id);
  delete state.chats[req.params.id];
  cancelarTarefasDe([req.params.id]);
  changed();
  res.json({ ok: true });
}));

// Reunião geral com o CEO
api.post('/reuniao/iniciar', (req, res) => { iniciarReuniao(); res.json({ ok: true }); });
api.post('/reuniao/encerrar', (req, res) => { encerrarReuniao(); res.json({ ok: true }); });
api.post('/reuniao/falar', wrap(async (req, res) => {
  const b = req.body ?? {};
  const texto = String(b.texto ?? '').trim();
  if (!texto) return res.status(400).json({ error: 'Mensagem vazia' });
  res.json(falarNaReuniao(texto, { falado: !!b.falado, modo: b.modo }));
}));

// Conversa
api.get('/agents/:id/chat', (req, res) => res.json(state.chats[req.params.id] ?? []));
api.post('/agents/:id/chat', wrap(async (req, res) => {
  const texto = String(req.body?.message ?? '').trim();
  if (!texto) throw new Error('Escreva uma mensagem');
  const reply = await chat(req.params.id, texto, { falado: !!req.body?.falado });
  res.json({ reply });
}));
// Microfone: recebe o áudio (WAV) e devolve o texto transcrito pelo Gemini
api.post('/transcrever', express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '25mb' }), wrap(async (req, res) => {
  res.json({ texto: await transcribe(req.body, req.get('content-type') || 'audio/wav') });
}));
api.delete('/agents/:id/chat', (req, res) => { delete state.chats[req.params.id]; changed(); res.json({ ok: true }); });

// Reinicia o servidor (usado depois de atualizar os arquivos). Só no Windows, pelo mesmo lançador da inicialização.
api.post('/admin/reiniciar', (req, res) => {
  const vbs = path.resolve('scripts', 'iniciar-escondido.vbs');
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
  const { agentId, title, description = '', modo = 'normal', prazo = '', model = '' } = req.body ?? {};
  if (typeof title !== 'string' || !title.trim()) throw new Error('Dê um título à tarefa');
  const quando = lerPrazo(prazo);
  const modoFinal = modoComPrazo(modo, quando);
  const t = createTask({ agentId, title: title.trim().slice(0, 200), description: textoValido(description, 20000), modo: modoFinal, prazo: Number.isFinite(quando) ? quando : null, model: modeloValido(model) });
  emSegundoPlano(runTask(t.id)); // roda em segundo plano
  res.json(t);
}));
api.post('/tasks/:id/retry', wrap((req, res) => {
  const t = state.tasks.find((x) => x.id === req.params.id);
  if (!t) throw new Error('Tarefa não encontrada');
  // QA: não roda a mesma tarefa duas vezes ao mesmo tempo
  if (['em_andamento', 'aguardando', 'pendente'].includes(t.status)) return res.status(409).json({ error: 'Essa tarefa ainda está na fila ou rodando' });
  // ao tentar de novo dá para trocar a pessoa e a IA
  if (req.body?.agentId && req.body.agentId !== t.agentId) {
    if (!findAgent(req.body.agentId)) throw new Error('Funcionário não encontrado');
    t.log.push({ at: Date.now(), text: `Passada de ${findAgent(t.agentId)?.name ?? '?'} para ${findAgent(req.body.agentId).name}` });
    t.agentId = req.body.agentId;
  }
  if (req.body?.model !== undefined) t.model = modeloValido(req.body.model);
  emSegundoPlano(runTask(t.id));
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
  const antes = state.tasks.length;
  state.tasks = state.tasks.filter((t) => t.status !== 'concluida');
  changed();
  res.json({ ok: true, removidas: antes - state.tasks.length });
});

// Entregas (documentos que os agentes salvaram)
api.get('/entregas', (req, res) => res.json(listDeliverables()));
api.get('/entregas/arquivo', wrap((req, res) => res.type('text/plain').send(readDeliverable(String(req.query.path)))));

// Radar de IA e tecnologia (departamento de Pesquisa)
api.get('/radar', (req, res) => res.json(radarInfo()));
api.get('/rotinas', (req, res) => res.json(rotinasInfo()));
api.post('/rotinas/:chave', wrap((req, res) => res.json(rodarRotina(req.params.chave, String(req.body?.foco ?? '').slice(0, 200)))));
api.post('/radar/atualizar', wrap((req, res) => res.json(atualizarRadar(String(req.body?.foco ?? '').slice(0, 200)))));

// rota que não existe: JSON claro (antes caía na página e a tela quebrava com erro estranho)
api.use((req, res) => res.status(404).json({ error: 'Essa função não existe neste servidor; reinicie o app para carregar a versão nova' }));
app.use('/api', api);

// Interface 3D
if (PROD && fs.existsSync('dist')) {
  app.use(express.static('dist'));
  app.get('/{*splat}', (req, res) => res.sendFile(path.resolve('dist/index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🏢 Keita Enterprise rodando em http://localhost:${PORT}`);
  iniciarRotinas();
  iniciarUsoClaude(); // barra do Claude igual ao /usage (lê a cada 3 min)
  refreshProviders().then((p) => {
    console.log(p.ollama.online ? `💻 Ollama: ${p.ollama.models.map((m) => m.id).join(', ') || 'nenhum modelo baixado'}` : '💻 Ollama: não encontrado');
    console.log(p.gemini.configured ? '✨ Gemini: configurado' : '✨ Gemini: sem GEMINI_API_KEY no .env');
  });
});
