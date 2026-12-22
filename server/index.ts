// Keita Enterprise server: the agents' API + the 3D interface, all at http://localhost:5173
import { PACKAGED, DIST_DIR, DATA_DIR } from './core/paths.ts';
import { seedSkills, listSkills, readSkill } from './team/skills.ts';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { applyTemplate } from './team/templates.ts';
import { appVersion, diagnostics } from './core/diagnostics.ts';
import { defaultStructure, state, changed, bus, publicState, id, findAgent, findDept, findRoom, RANKS, DELIVERABLES_DIR } from './core/store.ts';
import { chat, createTask, runTask, answerDecision, pauseTask, resumeTask, cancelTask, waitUntil, resumeWaits, approveTask, discardCode, requestAdjustment, taskBrain, listDeliverables, readDeliverable, beginMeeting, closeMeeting, speakInMeeting, refreshRadar, radarInfo, runRoutine, routinesInfo, startRoutines, setTrigger, saveRoutine, deleteRoutine, deliverablesDestination } from './team/agents.ts';
import { agentChanges, revertChange, codeWriters } from './code/writer.ts';
import { costKind, typicalMinutes } from './core/review.ts';
import { workspaceDiff, discardWorkspaces } from './code/worktrees.ts';
import { readMemory, writeMemory } from './core/memory.ts';
import { cleanCapabilities, MAX_INSTRUCTIONS, DEFAULT_INSTRUCTIONS } from './team/capabilities.ts';
import { connectors, findConnector, connectorFrom, refreshConnector, refreshAll, disconnect, publicConnector, PRESETS, finishSignIn } from './core/mcp.ts';
import { connectorOfState, forgetTokens } from './core/mcpAuth.ts';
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
// QA: only the app's own screen can call the API (blocks external sites and DNS rebinding)
api.use(localGuard(PORT));
// background: a task error never brings the server down
const inBackground = (p) => Promise.resolve(p).catch((e) => console.error('[task]', e?.message ?? e));
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); }
};


api.get('/state', (req, res) => res.json(publicState()));

// Available brains (local Ollama models and Gemini)
api.get('/codigo/mudancas', async (req, res) => res.json({ escritores: codeWriters(), mudancas: await agentChanges(30) }));
api.post('/codigo/reverter', async (req, res) => {
  try { res.json({ ok: true, resultado: await revertChange(String(req.body?.hash ?? '')) }); } catch (e) { res.status(400).json({ ok: false, erro: e.message }); }
});
api.post('/cerebro/testar', async (req, res) => {
  try { res.json(await testBrain(validModel(req.body?.spec))); } catch (e) { res.status(400).json({ ok: false, erro: e.message }); }
});
// Connections: Gemini key, Ollama and the subscriptions' login terminal
api.get('/conexoes', async (req, res) => { await refreshProviders(); res.json(connectionsState()); });
api.put('/conexoes/gemini', wrap(async (req, res) => { const r = await saveGeminiKey(req.body?.chave); await refreshProviders(); res.json(r); }));
api.put('/conexoes/api/:id', wrap(async (req, res) => res.json(await saveApiKey(req.params.id, req.body?.chave, req.body?.endereco))));
// Test key (W21c): checks the key without saving it
api.post('/conexoes/api/:id/testar', wrap(async (req, res) => res.json(await saveApiKey(req.params.id, req.body?.chave, req.body?.endereco, false))));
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

// Live events (Server-Sent Events)
api.get('/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  const send = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
  send({ type: 'state', state: publicState() });
  bus.on('event', send);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { bus.off('event', send); clearInterval(ping); });
});

// First run: name, what to call you, team template (only while the wizard is not finished)
api.post('/onboarding', wrap((req, res) => {
  if (state.settings.onboarded) throw new Error('The first run is already finished.');
  const { companyName, ownerName, template, skip, companyColor } = req.body ?? {};
  if (!skip) {
    if (companyColor) state.settings.companyColor = isValidColor(companyColor);
    if (companyName !== undefined) state.settings.companyName = isValidName(companyName, 'the company', 40);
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

// Help: version and diagnostics (no keys)
// iniciadoEm: in development, Electron compares it with the files in server/ to tell whether this process runs stale code
const STARTED_AT = Date.now();
api.get('/versao', (req, res) => res.json({ versao: appVersion(), iniciadoEm: STARTED_AT }));
api.get('/diagnostico', (req, res) => res.type('text/plain').send(diagnostics(
  brainStatus().map((b) => ({ ia: b.nome, estado: b.estado, ultimoErro: b.ultimoErro })),
  { ollama: providers.ollama?.online ?? false, gemini: providers.gemini?.configured ?? false, funcionarios: state.agents.length, tarefas: state.tasks.length },
)));

// Settings
api.patch('/settings', wrap((req, res) => {
  const { ownerName, context, defaultModel, obsidianVault, companyName, codeEditing, companyColor, destinoEntregas } = req.body ?? {};
  if (companyColor) state.settings.companyColor = isValidColor(companyColor);
  if (codeEditing !== undefined) state.settings.codeEditing = codeEditing === true || codeEditing === 'on';
  if (companyName !== undefined) state.settings.companyName = isValidName(companyName, 'the company', 40);
  if (obsidianVault !== undefined) state.settings.obsidianVault = String(obsidianVault).trim();
  if (destinoEntregas !== undefined) {
    const d = String(destinoEntregas).trim();
    if (d && !path.isAbsolute(d)) throw new Error('Use a full folder path, e.g. C:\\Users\\you\\Documents\\Keita');
    state.settings.destinoEntregas = d;
  }
  if (defaultModel !== undefined) state.settings.defaultModel = validModel(defaultModel);
  if (ownerName !== undefined) state.settings.ownerName = String(ownerName).trim() || 'Chefe';
  if (context !== undefined) state.settings.context = String(context);
  changed();
  res.json(state.settings);
}));

// Company logo (V2 / M9): the screen crops it to a 256 px square PNG; the server only takes PNG, so no SVG script runs
const LOGO_FILE = () => path.join(DATA_DIR, 'logo.png');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
api.put('/settings/logo', express.raw({ type: 'image/png', limit: '600kb' }), wrap((req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length < 16 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('Send the logo as a PNG image');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(LOGO_FILE(), buf);
  state.settings.companyLogo = Date.now(); // version: the screen reloads the image when it changes
  changed();
  res.json({ ok: true, companyLogo: state.settings.companyLogo });
}));
api.delete('/settings/logo', (req, res) => {
  try { fs.rmSync(LOGO_FILE(), { force: true }); } catch { /* already gone */ }
  delete state.settings.companyLogo;
  changed();
  res.json({ ok: true });
});
api.get('/logo', (req, res) => {
  if (!state.settings.companyLogo || !fs.existsSync(LOGO_FILE())) return res.status(404).end();
  res.set('Cache-Control', 'no-cache').type('image/png').sendFile(LOGO_FILE());
});

// Validation of department and room fields (errors become 400 through wrap)
// Group = campus building. Empty = no group (goes to Expansion). Central only takes the Board (fixed floors).
const isValidGroup = (v, depId) => {
  if (v == null || v === '') return null;
  const g = String(v);
  if (!(state.grupos ?? []).some((x) => x.id === g)) throw new Error('Unknown group');
  if (g === 'central' && depId !== 'dep_diretoria') throw new Error('The Central building is already full: pick another group or "No group"');
  return g;
};

// Departments
api.post('/departments', wrap((req, res) => {
  const { name, description = '', color, grupo: group } = req.body ?? {};
  const dep = {
    id: id('dep'),
    name: isValidName(name, 'the department'),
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
  if (!dep) throw new Error('Department not found');
  const b = req.body ?? {};
  // validate everything before changing any field
  const newValue: Record<string, any> = {};
  if (b.name !== undefined) newValue.name = isValidName(b.name, 'the department');
  if (b.color !== undefined) newValue.color = isValidColor(b.color);
  if (b.description !== undefined) newValue.description = isValidText(b.description);
  if (b.grupo !== undefined) newValue.grupo = isValidGroup(b.grupo, dep.id);
  // V2 / H7: capabilities, free-text instructions and the connectors the department uses
  if (b.capabilities !== undefined) newValue.capabilities = cleanCapabilities(b.capabilities);
  if (b.instructions !== undefined) {
    const text = String(b.instructions ?? '').slice(0, MAX_INSTRUCTIONS);
    if (text.trim() === (DEFAULT_INSTRUCTIONS[dep.id] ?? '').trim()) delete dep.instructions; // unchanged default: keep following it
    else newValue.instructions = text;
  }
  if (b.connectors !== undefined) newValue.connectors = (Array.isArray(b.connectors) ? b.connectors : []).map(String).filter((c) => findConnector(c));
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

// Rooms (subdivisions of a department)
api.post('/rooms', wrap((req, res) => {
  const { name, description = '', departmentId } = req.body ?? {};
  const displayName = isValidName(name, 'the room');
  if (!findDept(departmentId)) throw new Error('Pick a department');
  const room = { id: id('sala'), departmentId, name: displayName, description: isValidText(description) };
  state.rooms.push(room);
  changed();
  res.json(room);
}));
api.patch('/rooms/:id', wrap((req, res) => {
  const room = findRoom(req.params.id);
  if (!room) throw new Error('Room not found');
  const b = req.body ?? {};
  // validate before changing any field
  const updated: Record<string, any> = {};
  if (b.name !== undefined) updated.name = isValidName(b.name, 'the room');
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

// Employees (agents)
/** Not-yet-started tasks of removed employees become errors (instead of breaking when their turn comes). */
function cancelTasksOf(ids) {
  for (const t of state.tasks) if (ids.includes(t.agentId) && ['pendente', 'aguardando', 'precisa_dono'].includes(t.status)) {
    t.status = 'erro';
    t.result = 'Error: this task\'s employee was removed';
    t.log.push({ at: Date.now(), text: 'Employee removed: task canceled' });
  }
}
const deptRoom = (roomId, depId) => (roomId && findRoom(roomId)?.departmentId === depId ? roomId : null);
api.post('/agents', wrap((req, res) => {
  const b = req.body ?? {};
  const { departmentId, rank = 'agente' } = b;
  if (!findDept(departmentId)) throw new Error('Pick a department');
  if (!RANKS[rank]) throw new Error('Invalid level');
  const ag = { id: id('ag'), name: isValidName(b.name, 'the employee'), role: isValidName(b.role, 'the role', 120), departmentId, rank,
    roomId: deptRoom(b.roomId, departmentId), personality: isValidText(b.personality, 4000), model: validModel(b.model), pensarMin: seconds(b.pensarMin), status: 'livre' };
  state.agents.push(ag);
  changed();
  res.json(ag);
}));
api.patch('/agents/:id', wrap((req, res) => {
  const ag = findAgent(req.params.id);
  if (!ag) throw new Error('Employee not found');
  const b = req.body ?? {};
  // QA: validate everything before changing any field
  const updated: Record<string, any> = {};
  if (b.name !== undefined) updated.name = isValidName(b.name, 'the employee');
  if (b.role !== undefined) updated.role = isValidName(b.role, 'the role', 120);
  if (b.departmentId !== undefined) { if (!findDept(b.departmentId)) throw new Error('Department not found'); updated.departmentId = b.departmentId; }
  if (b.rank !== undefined) { if (!RANKS[b.rank]) throw new Error('Invalid level'); updated.rank = b.rank; }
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

// All-hands meeting with the CEO
api.post('/reuniao/iniciar', (req, res) => { beginMeeting(); res.json({ ok: true }); });
api.post('/reuniao/encerrar', (req, res) => { res.json({ ok: true, ata: closeMeeting() }); });
api.post('/reuniao/falar', wrap(async (req, res) => {
  const b = req.body ?? {};
  const textValue = String(b.texto ?? '').trim();
  if (!textValue) return res.status(400).json({ error: 'Empty message' });
  res.json(speakInMeeting(textValue, { falado: !!b.falado, modo: b.modo }));
}));

// Chat
// agent memory (V2 / O8)
api.get('/agents/:id/memoria', wrap((req, res) => { if (!findAgent(req.params.id)) throw new Error('Employee not found'); res.json({ text: readMemory(req.params.id) }); }));
api.put('/agents/:id/memoria', wrap((req, res) => { if (!findAgent(req.params.id)) throw new Error('Employee not found'); writeMemory(req.params.id, String(req.body?.text ?? '')); res.json({ ok: true }); }));
api.get('/agents/:id/chat', (req, res) => res.json(state.chats[req.params.id] ?? []));
api.post('/agents/:id/chat', wrap(async (req, res) => {
  const textArg = String(req.body?.message ?? '').trim();
  if (!textArg) throw new Error('Write a message');
  const reply = await chat(req.params.id, textArg, { falado: !!req.body?.falado });
  res.json({ reply });
}));
// Microphone: receives the audio (WAV) and returns the text transcribed by Gemini
api.post('/transcrever', express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '25mb' }), wrap(async (req, res) => {
  res.json({ texto: await transcribe(req.body, req.get('content-type') || 'audio/wav') });
}));
api.delete('/agents/:id/chat', (req, res) => { delete state.chats[req.params.id]; changed(); res.json({ ok: true }); });

// Restarts the server (used after updating the files). Windows only, through the same launcher as startup.
api.post('/admin/reiniciar', (req, res) => {
  // installed: the app (Electron) brings the server back up on its own when it exits
  if (PACKAGED) { res.json({ ok: true }); setTimeout(() => process.exit(0), 300); return; }
  const vbs = path.resolve('scripts', 'start-hidden.vbs');
  if (process.platform !== 'win32' || !fs.existsSync(vbs)) return res.status(400).json({ error: 'Automatic restart only works on Windows' });
  res.json({ ok: true });
  // ping waits ~3 s (timeout doesn't work without a window); literal arguments so cmd understands the quotes
  const child = spawn('cmd.exe', ['/d', '/s', '/c', `"ping -n 4 127.0.0.1 >nul & wscript.exe "${vbs}" /semnavegador & echo reinicio %date% %time% >> "${path.resolve('logs', 'reinicio.log')}""`],
    { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
  child.unref();
  setTimeout(() => process.exit(0), 500);
});

// Tasks
// Estimate before starting: which AI will do it, the kind of cost (quota, free or API) and the typical duration.
// It doesn't make up a money amount: a subscription shows the quota used now; the local AI is free.
api.get('/tasks/estimativa', wrap(async (req, res) => {
  const agentId = String(req.query.agentId ?? '');
  const a = findAgent(agentId) ?? state.agents.find((x) => x.rank === 'diretora');
  if (!a) throw new Error('Employee not found');
  const plan = taskBrain(a, { modo: String(req.query.modo ?? 'normal'), model: validModel(String(req.query.model ?? '')) });
  const brain = await resolveModel(plan.ag);
  const provider = brain.mock ? 'mock' : brain.provider;
  const quota = quotas().find((q) => q.id === provider);
  const window = quota?.janelas?.[0];
  res.json({
    agentId: a.id, ia: brain.label, provider, custo: costKind(provider),
    cota: window ? { nome: quota.nome, janela: window.nome, pct: window.pct ?? null } : null,
    minutos: typicalMinutes(state.tasks, a.id),
  });
}));

api.get('/tasks/:id', wrap((req, res) => {
  const t = state.tasks.find((x) => x.id === req.params.id);
  if (!t) throw new Error('Task not found');
  res.json({ ...t, subtasks: state.tasks.filter((x) => x.parentId === t.id) });
}));
api.post('/tasks', wrap((req, res) => {
  const { agentId, title, description = '', modo: taskMode = 'normal', prazo: deadline = '', model = '' } = req.body ?? {};
  if (typeof title !== 'string' || !title.trim()) throw new Error('Give the task a title');
  const when = readDeadline(deadline);
  const finalMode = modeWithDeadline(taskMode, when);
  const t = createTask({ agentId, title: title.trim().slice(0, 200), description: isValidText(description, 20000), modo: finalMode, prazo: Number.isFinite(when) ? when : null, model: validModel(model) });
  inBackground(runTask(t.id)); // runs in the background
  res.json(t);
}));
// The owner answers a stopped task's question: { opcao: option index, texto: free answer }
api.post('/tasks/:id/decisao', wrap((req, res) => {
  const result = answerDecision(req.params.id, req.body?.opcao, req.body?.texto);
  inBackground(result);
  res.json({ ok: true });
}));

// Pause and continue: running, it stops after the current step; queued, it stops right away. Continue resumes from the saved progress.
api.post('/tasks/:id/pausar', wrap((req, res) => { pauseTask(req.params.id); res.json({ ok: true }); }));
api.post('/tasks/:id/continuar', wrap((req, res) => { inBackground(resumeTask(req.params.id)); res.json({ ok: true }); }));
api.post('/tasks/:id/cancelar', wrap((req, res) => { cancelTask(req.params.id); res.json({ ok: true }); }));
api.post('/tasks/:id/esperar', wrap((req, res) => { waitUntil(req.params.id, Number(req.body?.ate)); res.json({ ok: true }); }));
// Open in editor (W10): the task's code branch, or the project, in the default editor (VS Code when installed)
api.post('/tasks/:id/editor', wrap((req, res) => {
  const t = state.tasks.find((x) => x.id === req.params.id);
  if (!t) throw new Error('Task not found');
  const ws = Object.values(t.workspaces ?? {}) as any[];
  const dir = ws[0]?.dir ?? Object.keys(t.workspaces ?? {})[0];
  if (!dir || !fs.existsSync(dir)) throw new Error('This task has no code to open');
  const child = spawn(process.platform === 'win32' ? 'code.cmd' : 'code', [dir], { detached: true, stdio: 'ignore', shell: process.platform === 'win32' });
  child.on('error', () => spawn(process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [dir], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref());
  child.unref();
  res.json({ ok: true });
}));
// Deliverable review: approve or ask for a change (goes back to the same agent with the request)
api.post('/tasks/:id/aprovar', wrap(async (req, res) => { await approveTask(req.params.id); res.json({ ok: true }); }));
api.post('/tasks/:id/descartar-codigo', wrap(async (req, res) => { await discardCode(req.params.id); res.json({ ok: true }); }));
// code changes of a task's branch, for the review (V2 / O2)
api.get('/tasks/:id/diff', wrap(async (req, res) => {
  const t = state.tasks.find((x) => x.id === req.params.id);
  if (!t) throw new Error('Task not found');
  res.json(await workspaceDiff(t));
}));
api.post('/tasks/:id/ajuste', wrap((req, res) => { inBackground(requestAdjustment(req.params.id, req.body?.texto)); res.json({ ok: true }); }));

api.post('/tasks/:id/retry', wrap((req, res) => {
  const t = state.tasks.find((x) => x.id === req.params.id);
  if (!t) throw new Error('Task not found');
  // QA: never run the same task twice at the same time
  if (['em_andamento', 'aguardando', 'pendente'].includes(t.status)) return res.status(409).json({ error: 'This task is still queued or running' });
  if (t.status === 'precisa_dono') return res.status(409).json({ error: 'This task is waiting for your decision: answer it in Decisions' });
  delete t.revisao;
  // when retrying you can switch the person and the AI
  if (req.body?.agentId && req.body.agentId !== t.agentId) {
    if (!findAgent(req.body.agentId)) throw new Error('Employee not found');
    t.log.push({ at: Date.now(), text: `Handed over from ${findAgent(t.agentId)?.name ?? '?'} to ${findAgent(req.body.agentId).name}` });
    t.agentId = req.body.agentId;
  }
  if (req.body?.model !== undefined) t.model = validModel(req.body.model);
  delete t.cancelada; delete t.esperarAte;
  // Start over (W25): forget the saved steps and run from zero
  if (req.body?.fresh) { delete t.checkpoint; t.log.push({ at: Date.now(), text: 'Started over from zero' }); }
  inBackground(runTask(t.id));
  res.json({ ok: true });
}));
api.delete('/tasks/:id', wrap((req, res) => {
  const kill = new Set([req.params.id]);
  for (const t of state.tasks) if (kill.has(t.parentId)) kill.add(t.id);
  const doomed = state.tasks.find((t) => t.id === req.params.id);
  if (doomed?.workspaces) discardWorkspaces(doomed).catch(() => {}); // its branch goes too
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

// Deliverables (documents the agents saved)
api.get('/entregas', (req, res) => res.json(listDeliverables()));
// Where approved deliverables go (Settings, Files): the folder set, or the default one
api.get('/entregas/pasta', (req, res) => res.json({ pasta: deliverablesDestination(), definida: !!String(state.settings.destinoEntregas ?? '').trim() }));
// Opens the deliverable's folder in the file manager, with the file selected
api.post('/entregas/abrir', wrap((req, res) => {
  // no path: the folder itself (Open folder, W37): the approved folder when it exists, else the agents' folder
  if (!req.body?.path) {
    const approved = deliverablesDestination();
    const dir = approved && fs.existsSync(approved) ? approved : DELIVERABLES_DIR;
    fs.mkdirSync(dir, { recursive: true });
    spawn(process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [dir], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    return res.json({ ok: true, dir });
  }
  readDeliverable(String(req.body?.path ?? '')); // validates the path (only inside the deliverables folder)
  const full = path.resolve(DELIVERABLES_DIR, String(req.body.path));
  const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [`/select,${full}`]] : process.platform === 'darwin' ? ['open', ['-R', full]] : ['xdg-open', [path.dirname(full)]];
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  res.json({ ok: true });
}));
api.get('/entregas/arquivo', wrap((req, res) => res.type('text/plain').send(readDeliverable(String(req.query.path)))));

// AI and tech radar (Research department)
// ---------- connectors (V2 / H9) ----------
api.get('/connectors', (req, res) => res.json({ connectors: connectors().map(publicConnector), presets: Object.entries(PRESETS).map(([id, p]) => ({ id, ...p, headers: undefined, env: p.env ? Object.fromEntries(Object.keys(p.env).map((k) => [k, ''])) : undefined })) }));
api.post('/connectors', wrap(async (req, res) => {
  const c = connectorFrom(req.body);
  if (findConnector(c.id)) { let n = 2; while (findConnector(`${c.id}-${n}`)) n++; c.id = `${c.id}-${n}`; }
  connectors().push(c);
  changed();
  res.json(publicConnector(await refreshConnector(c)));
}));
api.patch('/connectors/:id', wrap(async (req, res) => {
  const current = findConnector(req.params.id);
  if (!current) throw new Error('Connector not found');
  const next = connectorFrom(req.body, current);
  Object.assign(current, next);
  changed();
  // permissions alone don't need a reconnect
  const onlyPermissions = Object.keys(req.body ?? {}).every((k) => ['permissions', 'defaultPermission'].includes(k));
  res.json(publicConnector(onlyPermissions ? current : await refreshConnector(current)));
}));
api.post('/connectors/:id/refresh', wrap(async (req, res) => {
  const c = findConnector(req.params.id);
  if (!c) throw new Error('Connector not found');
  res.json(publicConnector(await refreshConnector(c)));
}));
// "Sign in" for hosted connectors (Notion, Figma): returns the provider's page; the browser comes back to the callback
api.post('/connectors/:id/entrar', wrap(async (req, res) => {
  const c = findConnector(req.params.id);
  if (!c || c.auth !== 'oauth') throw new Error('This connector does not use sign-in');
  forgetTokens(c);
  await disconnect(c.id);
  await refreshConnector(c);
  const out = publicConnector(c);
  if (c.status !== 'ok' && !out.signInUrl) throw new Error(c.error || 'The server did not offer a sign-in page');
  res.json(out);
}));
api.post('/connectors/:id/sair', wrap(async (req, res) => {
  const c = findConnector(req.params.id);
  if (!c) throw new Error('Connector not found');
  forgetTokens(c);
  await disconnect(c.id);
  c.status = 'auth'; c.error = 'Sign in to connect.'; c.tools = [];
  res.json(publicConnector(c));
}));
api.get('/connectors/oauth/callback', wrap(async (req, res) => {
  const page = (title: string, text: string) => res.type('html').send(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;padding:48px;max-width:560px;margin:auto"><h1 style="font-size:22px">${title}</h1><p>${text}</p></body>`);
  const id = connectorOfState(String(req.query.state ?? ''));
  const c = id ? findConnector(id) : null;
  if (!c) return page('Sign-in expired', 'Go back to Keita and press “Sign in” again.');
  if (req.query.error) return page('Sign-in canceled', `${String(req.query.error_description ?? req.query.error).replace(/[<>&"]/g, '')}. You can close this tab.`);
  try {
    const r = await finishSignIn(c, String(req.query.code ?? ''));
    page(r.status === 'ok' ? `${r.name} connected` : `${r.name}: signed in`, r.status === 'ok' ? `${r.tools.length} tools ready. You can close this tab and go back to Keita.` : `Signed in, but the connection failed: ${String(r.error ?? '').replace(/[<>&"]/g, '')}`);
  } catch (e) { page('Sign-in failed', String(e?.message ?? e).replace(/[<>&"]/g, '')); }
}));
api.delete('/connectors/:id', wrap(async (req, res) => {
  await disconnect(req.params.id);
  state.connectors = connectors().filter((c) => c.id !== req.params.id);
  for (const d of state.departments) if (Array.isArray(d.connectors)) d.connectors = d.connectors.filter((x) => x !== req.params.id);
  changed();
  res.json({ ok: true });
}));

// Skills (shown inside Team): the procedures every agent can read
api.get('/skills', (req, res) => res.json(listSkills()));
api.get('/skills/:name', wrap((req, res) => {
  const found = listSkills().find((x) => x.file === req.params.name);
  if (!found) throw new Error('Skill not found');
  res.json({ ...found, texto: readSkill(found.file) });
}));
api.get('/radar', (req, res) => res.json(radarInfo()));
api.get('/rotinas', (req, res) => res.json(routinesInfo()));
// W39: create, change or delete a routine (ready-made ones change schedule, who and on/off)
api.post('/rotinas', wrap((req, res) => res.json({ chave: saveRoutine(null, req.body) })));
api.put('/rotinas/:chave', wrap((req, res) => res.json({ chave: saveRoutine(req.params.chave, req.body) })));
api.delete('/rotinas/:chave', wrap((req, res) => { deleteRoutine(req.params.chave); res.json({ ok: true }); }));
api.post('/rotinas/:chave', wrap((req, res) => res.json(runRoutine(req.params.chave, String(req.body?.foco ?? '').slice(0, 200)))));
api.put('/rotinas/:chave/gatilho', wrap((req, res) => { setTrigger(req.params.chave, String(req.body?.gatilho ?? '')); res.json({ ok: true }); }));
api.post('/radar/atualizar', wrap((req, res) => res.json(refreshRadar(String(req.body?.foco ?? '').slice(0, 200)))));

// a route that doesn't exist: clear JSON (it used to fall through to the page and the screen broke with an odd error)
api.use((req, res) => res.status(404).json({ error: 'This function does not exist on this server; restart the app to load the new version' }));
app.use('/api', api);

// 3D interface
if (PROD && fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('/{*splat}', (req, res) => res.sendFile(path.join(DIST_DIR, 'index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🏢 Keita Enterprise running at http://localhost:${PORT}`);
  // safe mode (tests): no AI running on its own in the background
  try { seedSkills(); } catch (e) { console.error('Skills:', e.message); }
  if (!process.env.KEITA_SAFE_MODE) startRoutines();
  resumeWaits();
  startClaudeUsage(); // Claude bar like /usage (reads every 3 min)
  if (!process.env.KEITA_SAFE_MODE) refreshAll().catch(() => {}); // connectors: read each one's tool list
  refreshProviders().then((p) => {
    console.log(p.ollama.online ? `💻 Ollama: ${p.ollama.models.map((m) => m.id).join(', ') || 'no models downloaded'}` : '💻 Ollama: not found');
    console.log(p.gemini.configured ? '✨ Gemini: configured' : '✨ Gemini: no GEMINI_API_KEY in .env');
  });
});
