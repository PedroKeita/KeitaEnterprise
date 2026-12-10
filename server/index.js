// Servidor do Keita Enterprise: API dos agentes + interface 3D, tudo em http://localhost:5173
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { state, changed, bus, publicState, id, findAgent, findDept, findRoom, RANKS } from './store.js';
import { chat, createTask, runTask, listDeliverables, readDeliverable, iniciarReuniao, encerrarReuniao, falarNaReuniao, atualizarRadar, radarInfo, rodarRotina, rotinasInfo, iniciarRotinas } from './agents.js';
import { mudancasDeAgentes, reverterMudanca, escritoresCodigo } from './codigo.js';
import { providers, refreshProviders, modelOptions, resolveModel, transcribe, testarCerebro, statusCerebros, cotas, amostrasUso } from './providers.js';

const PORT = Number(process.env.PORT) || 5173;
const PROD = process.argv.includes('--prod');
const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b7cf6', '#ef4444', '#14b8a6', '#f97316', '#84cc16', '#06b6d4'];

const app = express();
app.use(express.json({ limit: '2mb' }));
const api = express.Router();
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); }
};

// Cérebro: só 'simulacao' ou provedor:modelo com caracteres simples (o valor vai para a linha de comando do Claude Code)
const modeloValido = (m) => {
  const v = String(m ?? '').trim();
  if (v && !/^(simulacao|(ollama|gemini|claude|copilot|agy):[A-Za-z0-9._:\-/]+)$/.test(v)) throw new Error('Cérebro inválido');
  return v;
};
const segundos = (v) => Math.min(600, Math.max(0, Math.round(Number(v) || 0)));

api.get('/state', (req, res) => res.json(publicState()));

// Cérebros disponíveis (modelos locais do Ollama e do Gemini)
api.get('/codigo/mudancas', async (req, res) => res.json({ escritores: escritoresCodigo(), mudancas: await mudancasDeAgentes(30) }));
api.post('/codigo/reverter', async (req, res) => {
  try { res.json({ ok: true, resultado: await reverterMudanca(String(req.body?.hash ?? '')) }); } catch (e) { res.status(400).json({ ok: false, erro: e.message }); }
});
api.post('/cerebro/testar', async (req, res) => {
  try { res.json(await testarCerebro(modeloValido(req.body?.spec))); } catch (e) { res.status(400).json({ ok: false, erro: e.message }); }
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
  const { ownerName, context, defaultModel, obsidianVault } = req.body;
  if (obsidianVault !== undefined) state.settings.obsidianVault = String(obsidianVault).trim();
  if (defaultModel !== undefined) state.settings.defaultModel = String(defaultModel);
  if (ownerName !== undefined) state.settings.ownerName = String(ownerName).trim() || 'Chefe';
  if (context !== undefined) state.settings.context = String(context);
  changed();
  res.json(state.settings);
}));

// Validação dos campos de departamento e sala (erros viram 400 pelo wrap)
const MAX_NOME = 60;
const nomeValido = (v, oque) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw new Error(`Dê um nome ${oque}`);
  if (s.length > MAX_NOME) throw new Error(`O nome ${oque} pode ter no máximo ${MAX_NOME} caracteres`);
  return s;
};
const corValida = (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!/^#[0-9a-fA-F]{6}$/.test(s)) throw new Error('Escolha uma cor válida (formato #rrggbb)');
  return s.toLowerCase();
};
const textoValido = (v) => (v == null ? '' : String(v));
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
  const novo = {};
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
  const novo = {};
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
api.post('/agents', wrap((req, res) => {
  const { name, role, departmentId, personality = '', model = '', rank = 'agente', roomId = null } = req.body;
  if (!name?.trim() || !role?.trim()) throw new Error('Preencha nome e cargo');
  if (!findDept(departmentId)) throw new Error('Escolha um departamento');
  if (!RANKS[rank]) throw new Error('Nível inválido');
  const ag = { id: id('ag'), name: name.trim(), role: role.trim(), departmentId, rank, roomId: roomId || null, personality, model: modeloValido(model), pensarMin: segundos(req.body.pensarMin), status: 'livre' };
  state.agents.push(ag);
  changed();
  res.json(ag);
}));
api.patch('/agents/:id', wrap((req, res) => {
  const ag = findAgent(req.params.id);
  if (!ag) throw new Error('Funcionário não encontrado');
  for (const k of ['name', 'role', 'departmentId', 'personality', 'model', 'rank']) if (req.body[k] !== undefined) ag[k] = req.body[k];
  if (req.body.model !== undefined) ag.model = modeloValido(req.body.model);
  if (req.body.pensarMin !== undefined) ag.pensarMin = segundos(req.body.pensarMin);
  if (req.body.roomId !== undefined) ag.roomId = req.body.roomId || null;
  if (ag.roomId && findRoom(ag.roomId)?.departmentId !== ag.departmentId) ag.roomId = null;
  changed();
  res.json(ag);
}));
api.delete('/agents/:id', wrap((req, res) => {
  state.agents = state.agents.filter((a) => a.id !== req.params.id);
  delete state.chats[req.params.id];
  changed();
  res.json({ ok: true });
}));

// Reunião geral com o CEO
api.post('/reuniao/iniciar', (req, res) => { iniciarReuniao(); res.json({ ok: true }); });
api.post('/reuniao/encerrar', (req, res) => { encerrarReuniao(); res.json({ ok: true }); });
api.post('/reuniao/falar', wrap(async (req, res) => {
  const texto = String(req.body.texto ?? '').trim();
  if (!texto) return res.status(400).json({ error: 'Mensagem vazia' });
  res.json(falarNaReuniao(texto, { falado: !!req.body.falado, modo: req.body.modo }));
}));

// Conversa
api.get('/agents/:id/chat', (req, res) => res.json(state.chats[req.params.id] ?? []));
api.post('/agents/:id/chat', wrap(async (req, res) => {
  const reply = await chat(req.params.id, String(req.body.message ?? '').trim(), { falado: !!req.body.falado });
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
  const { agentId, title, description = '', modo = 'normal', prazo = '', model = '' } = req.body;
  if (!title?.trim()) throw new Error('Dê um título à tarefa');
  const quando = prazo ? Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(prazo) ? `${prazo}T23:59` : prazo) : NaN; // data sem hora = fim do dia, no horário local
  // prazo de 2 dias ou mais sem urgência marcada: vai para a IA local (sem custo)
  const modoFinal = modo === 'normal' && Number.isFinite(quando) && quando - Date.now() >= 2 * 86400000 ? 'prazo' : modo;
  const t = createTask({ agentId, title: title.trim(), description, modo: modoFinal, prazo: Number.isFinite(quando) ? quando : null, model: modeloValido(model) });
  runTask(t.id); // roda em segundo plano
  res.json(t);
}));
api.post('/tasks/:id/retry', wrap((req, res) => {
  const t = state.tasks.find((x) => x.id === req.params.id);
  if (!t) throw new Error('Tarefa não encontrada');
  // ao tentar de novo dá para trocar a pessoa e a IA
  if (req.body?.agentId && req.body.agentId !== t.agentId) {
    if (!findAgent(req.body.agentId)) throw new Error('Funcionário não encontrado');
    t.log.push({ at: Date.now(), text: `Passada de ${findAgent(t.agentId)?.name ?? '?'} para ${findAgent(req.body.agentId).name}` });
    t.agentId = req.body.agentId;
  }
  if (req.body?.model !== undefined) t.model = modeloValido(req.body.model);
  runTask(t.id);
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
  state.tasks = state.tasks.filter((t) => t.status !== 'concluida');
  changed();
  res.json({ ok: true });
});

// Entregas (documentos que os agentes salvaram)
api.get('/entregas', (req, res) => res.json(listDeliverables()));
api.get('/entregas/arquivo', wrap((req, res) => res.type('text/plain').send(readDeliverable(String(req.query.path)))));

// Radar de IA e tecnologia (departamento de Pesquisa)
api.get('/radar', (req, res) => res.json(radarInfo()));
api.get('/rotinas', (req, res) => res.json(rotinasInfo()));
api.post('/rotinas/:chave', wrap((req, res) => res.json(rodarRotina(req.params.chave, String(req.body?.foco ?? '').slice(0, 200)))));
api.post('/radar/atualizar', wrap((req, res) => res.json(atualizarRadar(String(req.body?.foco ?? '').slice(0, 200)))));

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
  refreshProviders().then((p) => {
    console.log(p.ollama.online ? `💻 Ollama: ${p.ollama.models.map((m) => m.id).join(', ') || 'nenhum modelo baixado'}` : '💻 Ollama: não encontrado');
    console.log(p.gemini.configured ? '✨ Gemini: configurado' : '✨ Gemini: sem GEMINI_API_KEY no .env');
  });
});
