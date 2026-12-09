import https from 'node:https';
// "Cérebros" disponíveis para os agentes:
//   ollama:<modelo>  → IA local rodando no seu PC (grátis, sem internet)
//   gemini:<modelo>  → Google Gemini (precisa de GEMINI_API_KEY no .env)
//   claude:<modelo>  → Claude do seu plano Pro, via Claude Code (precisa do "claude" instalado e logado)
//   simulacao        → respostas de exemplo, sem IA
// Os dois usam o formato de chat da OpenAI, então um único loop atende ambos.
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept } from './store.js';

// No Windows, conexões IPv6 quebradas fazem o Gemini "travar"; IPv4 primeiro resolve
dns.setDefaultResultOrder('ipv4first');

const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const GEMINI_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
export const GEMINI_DEFAULT = process.env.GEMINI_MODEL || 'gemini-3.7-flash';
// o braço direito usa um Gemini mais leve e rápido (pode trocar no .env)
export const GEMINI_BRACO = process.env.GEMINI_BRACO_MODEL || 'gemini-3.5-flash-lite';
const MAX_TURNS = 10;
const CLAUDE_CMD = process.env.CLAUDE_CMD || 'claude';
const CLAUDE_DIR = path.resolve('data', 'claude-workspace'); // pasta vazia: o Claude Code não lê nada do projeto

export const providers = {
  ollama: { online: false, models: [] },
  gemini: { configured: !!GEMINI_KEY, models: [] },
  claude: { available: false, version: '', checkedAt: 0 },
};

/** Roda o Claude Code (claude -p) e devolve a saída. O texto vai pelo stdin para evitar problemas de aspas. */
function runClaude(args, input = '', timeoutMs = 5 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(CLAUDE_DIR, { recursive: true });
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY; // garante que usa a assinatura Pro, não uma chave de API
    const child = spawn(CLAUDE_CMD, args, { cwd: CLAUDE_DIR, env, shell: true, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Claude demorou demais para responder')); }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
    child.stdin.end(input);
  });
}

async function checkClaude() {
  const c = providers.claude;
  if (c.available || Date.now() - c.checkedAt < 5 * 60 * 1000) return;
  c.checkedAt = Date.now();
  try {
    const r = await runClaude(['--version'], '', 20000);
    c.available = r.code === 0 && /\d/.test(r.out);
    c.version = r.out.trim();
  } catch { c.available = false; }
  if (c.available) prewarmClaude();
}

/** Descobre quais modelos estão disponíveis (roda no início e a cada 30s). */
export async function refreshProviders() {
  checkClaude();
  try {
    const r = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3000) });
    const j = await r.json();
    providers.ollama = { online: true, models: j.models.map((m) => ({ id: m.name, size: m.size })) };
  } catch {
    providers.ollama = { online: false, models: [] };
  }
  if (GEMINI_KEY && !providers.gemini.models.length) {
    try {
      const r = await fetch(`${GEMINI_URL}/models`, { headers: { Authorization: `Bearer ${GEMINI_KEY}` }, signal: AbortSignal.timeout(8000) });
      const j = await r.json();
      providers.gemini.models = (j.data ?? [])
        .map((m) => ({ id: m.id.replace(/^models\//, '') }))
        .filter((m) => /^gemini-.*(flash|pro)/.test(m.id) && !/(tts|audio|image|live|embedding)/.test(m.id));
    } catch { /* tenta de novo depois */ }
  }
  return providers;
}
refreshProviders();
setInterval(refreshProviders, 30000);

/** Lista de opções de cérebro para a interface. */
export function modelOptions() {
  const opts = [{ id: '', label: 'Automático' }];
  for (const m of providers.ollama.models) opts.push({ id: `ollama:${m.id}`, label: `💻 Local · ${m.id}`, group: 'Local (Ollama)' });
  if (GEMINI_KEY) {
    const ids = new Set([GEMINI_DEFAULT, GEMINI_BRACO, ...providers.gemini.models.map((m) => m.id)]);
    for (const m of ids) opts.push({ id: `gemini:${m}`, label: `✨ Gemini · ${m}`, group: 'Gemini' });
  }
  if (providers.claude.available) {
    for (const [m, desc] of [['sonnet', 'equilibrado'], ['opus', 'mais inteligente, gasta mais do limite'], ['haiku', 'rápido, gasta menos']]) {
      opts.push({ id: `claude:${m}`, label: `🟠 Claude Pro · ${m} (${desc})`, group: 'Claude (seu plano Pro)' });
    }
  }
  opts.push({ id: 'simulacao', label: '🎭 Simulação (sem IA)' });
  return opts;
}

/**
 * Decide qual cérebro um agente usa.
 * "Automático": a Diretoria usa Gemini (se configurado), o resto usa o modelo local padrão.
 */
export async function resolveModel(agent) {
  let spec = agent.model || state.settings.defaultModel || '';
  if (!spec) {
    // Automático por nível: 👑/⭐ Claude Pro → 🤝 Gemini → 🔧 local, com plano B se faltar algum
    const rank = agent.rank ?? 'agente';
    const local = providers.ollama.models.length ? `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}` : null;
    const claude = providers.claude.available ? 'claude:sonnet' : null;
    const gem = (m) => (GEMINI_KEY ? `gemini:${m}` : null);
    const ordem = {
      diretora: [claude, gem(GEMINI_DEFAULT), local],
      chefe: [claude, gem(GEMINI_DEFAULT), local],
      braco: [gem(GEMINI_BRACO), local],
      // pesquisadores: buscar e resumir a web rende muito mais com Gemini do que com o modelo local pequeno
      agente: agent.departmentId === 'dep_pesquisa' ? [gem(GEMINI_BRACO), local] : [local, gem(GEMINI_BRACO)],
    }[rank] ?? [local, gem(GEMINI_BRACO)];
    spec = ordem.find(Boolean) ?? 'simulacao';
  }
  if (spec === 'simulacao') return { mock: true, spec, label: 'simulação' };
  const i = spec.indexOf(':');
  const provider = spec.slice(0, i), model = spec.slice(i + 1);
  const nome = { ollama: 'local', gemini: 'Gemini', claude: 'Claude Pro' }[provider] ?? provider;
  return { mock: false, spec, provider, model, label: `${nome} · ${model}` };
}

const toolDefs = (tools) => tools.map((t) => ({
  type: 'function',
  function: { name: t.name, description: t.description, parameters: t.input_schema },
}));

const clean = (txt) => String(txt ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();

/** Loop de conversa com ferramentas: o modelo pede ferramentas até dar a resposta final. */
export async function llmLoop({ agent, system, messages, tools, onTool, effort }) {
  const r = await resolveModel(agent);
  if (r.provider === 'claude') return claudeLoop({ agent, model: r.model, system, messages, tools, onTool, effort });
  let url, headers = { 'Content-Type': 'application/json' };
  if (r.provider === 'ollama') {
    url = `${OLLAMA_URL}/v1/chat/completions`;
    // Qwen3 "pensa" antes de responder; desligar deixa bem mais rápido no PC
    if (/qwen3/i.test(r.model)) system += '\n\n/no_think';
  } else if (r.provider === 'gemini') {
    if (!GEMINI_KEY) throw new Error('Gemini sem chave: coloque GEMINI_API_KEY no arquivo .env e reinicie');
    url = `${GEMINI_URL}/chat/completions`;
    headers.Authorization = `Bearer ${GEMINI_KEY}`;
  } else {
    throw new Error(`Cérebro desconhecido: ${r.spec}`);
  }

  const msgs = [{ role: 'system', content: system }, ...messages];
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    let res;
    const t0 = Date.now();
    console.log(`[ia] ${agent.name} → ${r.spec} (passo ${turn + 1})`);
    try {
      // até 5 tentativas se a conexão falhar
      for (let tentativa = 1; ; tentativa++) {
        try {
          res = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ model: r.model, messages: msgs, ...(tools?.length ? { tools: toolDefs(tools) } : {}) }),
            signal: AbortSignal.timeout((r.provider === 'gemini' ? 2 : 10) * 60 * 1000),
          });
          break;
        } catch (e) {
          if (tentativa >= 5 || e.name === 'TimeoutError') throw e;
          console.log(`[ia] conexão falhou (${e.cause?.code ?? e.message}), tentando de novo...`);
          await new Promise((ok) => setTimeout(ok, 1500 * tentativa));
        }
      }
    } catch (e) {
      console.log(`[ia] ${agent.name} falhou: ${e.message} ${e.cause ? `(${e.cause.code ?? ''} ${e.cause.message ?? e.cause})` : ''}`);
      if (e.name === 'TimeoutError') throw new Error(`${r.provider} demorou demais para responder`);
      if (r.provider === 'ollama') throw new Error('Ollama não respondeu. Ele está aberto? (ícone da lhama perto do relógio)');
      throw new Error(`Sem conexão com o ${r.provider}: ${e.cause?.code ?? e.cause?.message ?? e.message}`);
    }
    const body = await res.text();
    console.log(`[ia] ${agent.name} ← ${res.status} em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    if (!res.ok) {
      if (res.status === 429) throw new Error('Gemini: limite gratuito atingido, tente de novo em alguns minutos');
      if (res.status === 404 && r.provider === 'ollama') throw new Error(`Modelo ${r.model} não está baixado no Ollama`);
      throw new Error(`${r.provider} ${res.status}: ${body.slice(0, 300)}`);
    }
    const msg = JSON.parse(body).choices?.[0]?.message ?? {};
    const calls = msg.tool_calls ?? [];
    const assistant = { role: 'assistant', content: msg.content ?? '' };
    if (calls.length) {
      assistant.tool_calls = calls; // devolve como veio (o Gemini exige)
      console.log(`[ia] ${agent.name} usou: ${calls.map((c) => c.function.name).join(', ')}`);
    }
    msgs.push(assistant);
    if (!calls.length) return clean(msg.content) || '(sem resposta)';

    for (const [k, call] of calls.entries()) {
      call.id ??= `call_${turn}_${k}`;
      let args = {};
      try { args = JSON.parse(call.function.arguments || '{}'); } catch { /* argumentos inválidos */ }
      let out;
      try { out = await onTool(call.function.name, args); } catch (e) { out = `Erro: ${e.message}`; }
      msgs.push({ role: 'tool', tool_call_id: call.id, content: String(out) });
    }
  }
  return 'Parei aqui porque atingi o limite de passos para esta tarefa.';
}

// ---------- Claude (plano Pro) via Claude Code ----------
// O Claude Code roda sem nenhuma ferramenta própria (não mexe em arquivos do PC).
// As ferramentas do escritório viram um protocolo simples em texto: o Claude responde com
// um bloco ```acao {json}``` quando quer usar uma, e o escritório devolve o resultado.
function protocolo(tools) {
  if (!tools?.length) return '';
  return `\n\n# Ferramentas do escritório
Você não tem ferramentas nativas. Para usar uma ferramenta do escritório, responda SOMENTE com um bloco assim (uma ação por resposta):
\`\`\`acao
{"ferramenta": "nome", "args": { ... }}
\`\`\`
Você receberá o resultado e poderá continuar. Quando terminar, responda normalmente, sem bloco acao.

Ferramentas disponíveis:
${tools.map((t) => `- ${t.name}: ${t.description}\n  args: ${JSON.stringify(t.input_schema.properties)}`).join('\n')}`;
}

// Opções para o Claude Code abrir rápido: sem MCP, skills, hooks, ferramentas nativas e sem salvar sessão.
let fastFlags = true;
function claudeArgs(model, sysFile, effort) {
  const base = ['-p', '--output-format', 'json', '--model', model, '--system-prompt-file', `"${sysFile}"`];
  if (!fastFlags) return [...base, '--disallowedTools', '"*"'];
  const mcp = path.join(CLAUDE_DIR, 'mcp-vazio.json');
  const settings = path.join(CLAUDE_DIR, 'config-rapida.json');
  if (!fs.existsSync(mcp)) fs.writeFileSync(mcp, '{"mcpServers":{}}');
  if (!fs.existsSync(settings)) fs.writeFileSync(settings, '{"disableAllHooks":true}');
  return [...base, '--tools', '""', '--strict-mcp-config', '--mcp-config', `"${mcp}"`, '--settings', `"${settings}"`,
    '--disable-slash-commands', '--no-session-persistence', ...(effort ? ['--effort', effort] : [])];
}

// ---------- Claude Code "aquecido" ----------
// Abrir o Claude Code leva alguns segundos. Para não esperar a cada mensagem, deixamos processos já abertos,
// parados esperando a próxima pergunta (modo stream-json). Cada processo responde UMA vez e é trocado por
// outro novo em segundo plano, então nenhuma conversa vaza para outra.
const WARM_PER_KEY = Number(process.env.CLAUDE_AQUECIDOS || 2); // processos prontos por modelo/esforço
const WARM_IDLE_MS = 30 * 60 * 1000; // sem uso por 30 min: fecha os processos daquele tipo
const warm = new Map(); // "modelo|esforço" -> { ready: [proc], lastUse }
let warmBroken = false;
const GENERIC_SYS = 'Você é um funcionário do "Escritório IA". Cada mensagem traz um bloco [INSTRUÇÕES DO SISTEMA] ' +
  'que define quem você é e como agir: siga-o como se fosse o seu prompt de sistema, com prioridade máxima, ' +
  'e responda somente como o personagem indicado.';

function spawnWarm(model, effort) {
  const sysFile = path.join(CLAUDE_DIR, 'sistema-generico.txt');
  fs.mkdirSync(CLAUDE_DIR, { recursive: true });
  if (!fs.existsSync(sysFile)) fs.writeFileSync(sysFile, GENERIC_SYS, 'utf8');
  const args = claudeArgs(model, sysFile, effort).map((a) => (a === 'json' ? 'stream-json' : a));
  args.push('--input-format', 'stream-json', '--verbose');
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  const child = spawn(CLAUDE_CMD, args, { cwd: CLAUDE_DIR, env, shell: true, windowsHide: true });
  const proc = { child, buf: '', err: '', dead: false, waiter: null, bornAt: Date.now() };
  child.stdout.on('data', (d) => {
    proc.buf += d;
    let i;
    while ((i = proc.buf.indexOf('\n')) >= 0) {
      const line = proc.buf.slice(0, i).trim();
      proc.buf = proc.buf.slice(i + 1);
      if (!line) continue;
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type === 'result' && proc.waiter) { proc.waiter.resolve(ev); proc.waiter = null; }
    }
  });
  child.stderr.on('data', (d) => (proc.err += d));
  const die = (e) => {
    proc.dead = true;
    if (proc.waiter) { proc.waiter.reject(e ?? new Error(proc.err.trim().slice(0, 300) || 'Claude Code fechou antes de responder')); proc.waiter = null; }
  };
  child.on('error', die);
  child.on('close', () => die());
  return proc;
}

function refillWarm(key) {
  if (warmBroken || !providers.claude.available) return;
  const [model, effort] = key.split('|');
  const slot = warm.get(key);
  slot.ready = slot.ready.filter((p) => !p.dead);
  while (slot.ready.length < WARM_PER_KEY) slot.ready.push(spawnWarm(model, effort || undefined));
}

function closeProc(p) {
  try { p.child.stdin.end(); } catch { /* já fechado */ }
  setTimeout(() => { if (!p.dead) try { p.child.kill(); } catch { /* ok */ } }, 5000);
}

/** Pede uma resposta a um Claude Code já aberto. Devolve no mesmo formato de runClaude. */
async function runClaudeWarm(model, effort, system, prompt, timeoutMs = 5 * 60 * 1000) {
  const key = `${model}|${effort ?? ''}`;
  if (!warm.has(key)) warm.set(key, { ready: [], lastUse: 0 });
  const slot = warm.get(key);
  slot.lastUse = Date.now();
  slot.ready = slot.ready.filter((p) => !p.dead);
  const proc = slot.ready.shift() ?? spawnWarm(model, effort);
  setTimeout(() => refillWarm(key), 200); // já prepara o próximo
  const text = `[INSTRUÇÕES DO SISTEMA]\n${system}\n[FIM DAS INSTRUÇÕES DO SISTEMA]\n\n${prompt}`;
  const result = new Promise((resolve, reject) => {
    proc.waiter = { resolve, reject };
    if (proc.dead) reject(new Error(proc.err.trim().slice(0, 300) || 'Claude Code fechou antes de responder'));
  });
  proc.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
  let timer;
  try {
    const ev = await Promise.race([result, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('Claude demorou demais para responder')), timeoutMs); })]);
    return { code: ev.is_error ? 1 : 0, out: JSON.stringify(ev), err: proc.err };
  } finally {
    clearTimeout(timer);
    closeProc(proc);
  }
}

// fecha processos de tipos que ninguém usa há muito tempo
setInterval(() => {
  for (const [key, slot] of warm) {
    if (Date.now() - slot.lastUse > WARM_IDLE_MS) { slot.ready.forEach(closeProc); warm.delete(key); }
  }
}, 60 * 1000).unref();
// encerra os processos junto com o servidor
for (const sig of ['exit', 'SIGINT', 'SIGTERM']) {
  process.on(sig, () => { for (const slot of warm.values()) slot.ready.forEach((p) => { try { p.child.kill(); } catch { /* ok */ } }); if (sig !== 'exit') process.exit(0); });
}
/** Deixa prontos os tipos mais usados (conversa e tarefas dos chefes). */
export function prewarmClaude() {
  if (!providers.claude.available) return;
  for (const key of ['sonnet|low', 'sonnet|medium']) {
    if (!warm.has(key)) warm.set(key, { ready: [], lastUse: Date.now() });
    refillWarm(key);
  }
}

async function claudeLoop({ agent, model, system, messages, tools, onTool, effort }) {
  const sysFile = path.join(CLAUDE_DIR, `sistema-${agent.id}-${Date.now()}.txt`);
  fs.mkdirSync(CLAUDE_DIR, { recursive: true });
  fs.writeFileSync(sysFile, system + protocolo(tools), 'utf8');
  const transcript = messages.map((m) => `[${m.role === 'user' ? 'MENSAGEM PARA VOCÊ' : 'VOCÊ'}]\n${m.content}`);
  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const t0 = Date.now();
      console.log(`[ia] ${agent.name} → claude:${model} (passo ${turn + 1})`);
      const prompt = transcript.join('\n\n') + `\n\n[Responda agora como ${agent.name}.]`;
      const call = () => (warmBroken || !fastFlags
        ? runClaude(claudeArgs(model, sysFile, effort), prompt)
        : runClaudeWarm(model, effort, system + protocolo(tools), prompt).catch((e) => {
          console.log(`[ia] processo aquecido falhou (${e.message}); usando o modo normal`);
          if (/unknown option|error: option|input-format/i.test(e.message)) warmBroken = true;
          return runClaude(claudeArgs(model, sysFile, effort), prompt);
        })
      ).catch((e) => {
        if (e.code === 'ENOENT') throw new Error('Claude Code não está instalado (rode instalar-claude.bat)');
        throw e;
      });
      let res = await call();
      if (fastFlags && res.code !== 0 && /unknown option|error: option|invalid/i.test(res.err)) {
        console.log('[ia] Claude Code antigo: usando modo compatível (atualize com: claude update)');
        fastFlags = false;
        res = await call();
      }
      let data = null;
      try { data = JSON.parse(res.out.trim().split('\n').pop()); } catch { /* não veio JSON */ }
      const texto = (data?.result ?? '').toString();
      console.log(`[ia] ${agent.name} ← claude ${res.code === 0 ? 'ok' : 'erro ' + res.code} em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      if (res.code !== 0 || !data || data.is_error) {
        const msg = (texto || res.err || res.out).trim().slice(0, 300);
        if (/log ?in|login|authenticat|não reconhecido|not recognized/i.test(msg)) {
          throw new Error('Claude Code não está logado ou instalado: rode instalar-claude.bat');
        }
        if (/limit|quota|usage/i.test(msg)) throw new Error(`Limite do plano Pro atingido: ${msg}`);
        throw new Error(`Claude: ${msg || 'erro desconhecido'}`);
      }
      const m = texto.match(/```acao\s*([\s\S]*?)```/);
      let acao = null;
      if (m) { try { acao = JSON.parse(m[1]); } catch { /* bloco inválido: trata como resposta final */ } }
      if (!acao?.ferramenta) return texto.replace(/```acao[\s\S]*?```/g, '').trim() || '(sem resposta)';
      console.log(`[ia] ${agent.name} usou: ${acao.ferramenta}`);
      let out;
      try { out = await onTool(acao.ferramenta, acao.args ?? {}); } catch (e) { out = `Erro: ${e.message}`; }
      transcript.push(`[VOCÊ]\n${m[0]}`, `[RESULTADO DE ${acao.ferramenta}]\n${out}`);
    }
    return 'Parei aqui porque atingi o limite de passos para esta tarefa.';
  } finally {
    fs.rmSync(sysFile, { force: true });
  }
}

/** POST JSON com node:https (sem o limite de 10 s de conexão do fetch do Node) e novas tentativas em falha de rede. */
async function postJson(url, headers, body, { timeout = 60000, tentativas = 3 } = {}) {
  const data = Buffer.from(JSON.stringify(body));
  let ultimo;
  for (let t = 1; t <= tentativas; t++) {
    try {
      return await new Promise((resolve, reject) => {
        const req = https.request(url, {
          method: 'POST',
          family: 4, // IPv4: evita travar tentando IPv6
          headers: { 'content-type': 'application/json', 'content-length': data.length, ...headers },
          timeout,
        }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const txt = Buffer.concat(chunks).toString('utf8');
            let json = {};
            try { json = JSON.parse(txt); } catch {}
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json });
          });
          res.on('error', reject);
        });
        req.on('timeout', () => req.destroy(new Error(`sem resposta em ${timeout / 1000} s`)));
        req.on('error', reject);
        req.end(data);
      });
    } catch (e) {
      ultimo = e;
      console.error(`[transcrição] tentativa ${t} falhou: ${e.code ?? ''} ${e.message}`);
      if (t < tentativas) await new Promise((r) => setTimeout(r, 600 * t));
    }
  }
  throw new Error(`não consegui falar com o Gemini (${ultimo?.code ?? ultimo?.message})`);
}

/** Transcreve um áudio curto (fala do dono pelo microfone) usando o Gemini. */
export async function transcribe(buf, mime = 'audio/wav') {
  if (!GEMINI_KEY) throw new Error('Para usar o microfone, coloque GEMINI_API_KEY no .env (a transcrição usa o Gemini)');
  if (!buf?.length) throw new Error('Áudio vazio');
  const model = process.env.GEMINI_STT_MODEL || GEMINI_BRACO;
  const t0 = Date.now();
  const r = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { 'x-goog-api-key': GEMINI_KEY }, {
    contents: [{ parts: [
      { inline_data: { mime_type: mime.split(';')[0], data: Buffer.from(buf).toString('base64') } },
      { text: 'Transcreva exatamente o que foi falado neste áudio, em português do Brasil, com pontuação. Responda só com a transcrição, sem comentários nem aspas. Se não houver fala humana, responda com nada.' },
    ] }],
    generationConfig: { temperature: 0 },
  });
  if (!r.ok) throw new Error(`Gemini (transcrição): ${r.json.error?.message ?? r.status}`);
  const texto = (r.json.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
  console.log(`[transcrição] ${Math.round(buf.length / 1024)} KB em ${Date.now() - t0} ms: ${texto.slice(0, 60)}`);
  const limpo = texto.replace(/<[^>]*>|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  return /^[\d:\s.]*$/.test(limpo) ? '' : limpo;
}

/** Busca reserva sem chave (DuckDuckGo): usada quando a cota do Gemini acaba. */
function decodeHtml(t) {
  return String(t).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
}
export function parseDuckDuckGo(html) {
  const out = [];
  const partes = String(html).split('class="result__a"').slice(1);
  for (const p of partes) {
    if (out.length >= 8) break;
    const href = p.match(/href="([^"]+)"/)?.[1];
    const titulo = p.match(/>([\s\S]*?)<\/a>/)?.[1];
    if (!href || !titulo) continue;
    const trecho = p.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/)?.[1] ?? '';
    let url = href;
    const u = href.match(/uddg=([^&]+)/);
    if (u) url = decodeURIComponent(u[1]);
    else if (href.startsWith('//')) url = 'https:' + href;
    out.push({ titulo: decodeHtml(titulo), url, trecho: decodeHtml(trecho) });
  }
  return out;
}
function getHttps(url, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { family: 4, timeout, headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36', 'accept-language': 'pt-BR,pt;q=0.9' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return resolve(getHttps(new URL(res.headers.location, url).href, timeout)); }
      const ch = [];
      res.on('data', (c) => ch.push(c));
      res.on('end', () => resolve(Buffer.concat(ch).toString('utf8')));
    });
    req.on('timeout', () => req.destroy(new Error('sem resposta')));
    req.on('error', reject);
  });
}

/** Notícias recentes via Google News (RSS, sem chave): título, veículo, data e link. */
export function parseNewsRss(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    if (out.length >= 10) break;
    const it = m[1];
    const pega = (tag) => it.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1]?.replace(/<!\[CDATA\[|\]\]>/g, '');
    const titulo = decodeHtml(pega('title') ?? '');
    if (!titulo) continue;
    out.push({ titulo, url: (pega('link') ?? '').trim(), fonte: decodeHtml(pega('source') ?? ''), data: pega('pubDate') ? new Date(pega('pubDate')).toLocaleDateString('pt-BR') : '' });
  }
  return out;
}
async function buscaReserva(consulta) {
  const limpa = consulta.replace(/\b(20\d\d)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const xml = await getHttps(`https://news.google.com/rss/search?q=${encodeURIComponent(limpa + ' when:30d')}&hl=pt-BR&gl=BR&ceid=BR:pt-419`);
  const n = parseNewsRss(xml);
  if (n.length) {
    return 'Notícias recentes (busca reserva, só títulos; confira a fonte antes de afirmar detalhes):\n' +
      n.map((x, i) => `${i + 1}. [${x.data}] ${x.titulo}${x.fonte ? ` (${x.fonte})` : ''}`).join('\n');
  }
  throw new Error('a busca reserva não retornou resultados');
}

/** Pesquisa na internet (Google Search via Gemini). Qualquer agente pode usar, mesmo os de modelo local. */
export async function pesquisarWeb(consulta) {
  if (!GEMINI_KEY) return buscaReserva(consulta);
  try { return await pesquisarGemini(consulta); } catch (e) {
    console.log(`[pesquisa] Gemini falhou (${e.message.slice(0, 80)}); usando a busca reserva`);
    return buscaReserva(consulta);
  }
}

async function pesquisarGemini(consulta) {
  const model = process.env.GEMINI_PESQUISA_MODEL || GEMINI_DEFAULT;
  const hoje = new Date().toLocaleDateString('pt-BR');
  const r = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { 'x-goog-api-key': GEMINI_KEY }, {
    contents: [{ parts: [{ text: `Hoje é ${hoje}. Pesquise na web e responda em português do Brasil, de forma objetiva, com fatos e datas. Priorize fontes recentes e oficiais.\n\nPergunta: ${consulta}` }] }],
    tools: [{ google_search: {} }],
    generationConfig: { temperature: 0.2 },
  }, { timeout: 90000, tentativas: 2 });
  if (!r.ok) throw new Error(`Gemini (pesquisa): ${r.json.error?.message ?? r.status}`);
  const c = r.json.candidates?.[0];
  const texto = (c?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
  const fontes = [...new Map((c?.groundingMetadata?.groundingChunks ?? [])
    .filter((g) => g.web?.uri).map((g) => [g.web.uri, g.web.title || g.web.uri])).entries()].slice(0, 6);
  return (texto || 'A pesquisa não retornou resultados.') + (fontes.length ? `\n\nFontes:\n${fontes.map(([u, t]) => `- ${t}: ${u}`).join('\n')}` : '');
}
