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
      agente: [local, gem(GEMINI_BRACO)],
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
export async function llmLoop({ agent, system, messages, tools, onTool }) {
  const r = await resolveModel(agent);
  if (r.provider === 'claude') return claudeLoop({ agent, model: r.model, system, messages, tools, onTool });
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
      // até 3 tentativas se a conexão falhar
      for (let tentativa = 1; ; tentativa++) {
        try {
          res = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ model: r.model, messages: msgs, tools: toolDefs(tools) }),
            signal: AbortSignal.timeout((r.provider === 'gemini' ? 2 : 10) * 60 * 1000),
          });
          break;
        } catch (e) {
          if (tentativa >= 3 || e.name === 'TimeoutError') throw e;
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
  return `\n\n# Ferramentas do escritório
Você não tem ferramentas nativas. Para usar uma ferramenta do escritório, responda SOMENTE com um bloco assim (uma ação por resposta):
\`\`\`acao
{"ferramenta": "nome", "args": { ... }}
\`\`\`
Você receberá o resultado e poderá continuar. Quando terminar, responda normalmente, sem bloco acao.

Ferramentas disponíveis:
${tools.map((t) => `- ${t.name}: ${t.description}\n  args: ${JSON.stringify(t.input_schema.properties)}`).join('\n')}`;
}

async function claudeLoop({ agent, model, system, messages, tools, onTool }) {
  const sysFile = path.join(CLAUDE_DIR, `sistema-${agent.id}-${Date.now()}.txt`);
  fs.mkdirSync(CLAUDE_DIR, { recursive: true });
  fs.writeFileSync(sysFile, system + protocolo(tools), 'utf8');
  const transcript = messages.map((m) => `[${m.role === 'user' ? 'MENSAGEM PARA VOCÊ' : 'VOCÊ'}]\n${m.content}`);
  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const t0 = Date.now();
      console.log(`[ia] ${agent.name} → claude:${model} (passo ${turn + 1})`);
      const prompt = transcript.join('\n\n') + `\n\n[Responda agora como ${agent.name}.]`;
      const res = await runClaude(
        ['-p', '--output-format', 'json', '--model', model, '--system-prompt-file', `"${sysFile}"`, '--disallowedTools', '"*"'],
        prompt,
      ).catch((e) => {
        if (e.code === 'ENOENT') throw new Error('Claude Code não está instalado (rode instalar-claude.bat)');
        throw e;
      });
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
