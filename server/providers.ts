import https from 'node:https';
// "Cérebros" disponíveis para os agentes:
//   ollama:<modelo>  → IA local rodando no seu PC (grátis, sem internet)
//   gemini:<modelo>  → Google Gemini (precisa de GEMINI_API_KEY no .env)
//   claude:<modelo>  → Claude do seu plano Pro, via Claude Code (precisa do "claude" instalado e logado)
//   copilot:<modelo> → GitHub Copilot do seu plano, via Copilot CLI (precisa do "copilot" instalado e logado)
//   agy:<modelo>     → Gemini do seu plano Google, via Antigravity CLI ("agy", precisa estar logado)
//   simulacao        → respostas de exemplo, sem IA
// Os dois usam o formato de chat da OpenAI, então um único loop atende ambos.
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept } from './store.ts';

import { APIS, IDS_API, ehApi, estadoApis, atualizarApis, cabecalhos, modeloPadrao, configurada } from './cerebros/apis.ts';
import { OLLAMA_URL, GEMINI_KEY, GEMINI_URL, GEMINI_DEFAULT, GEMINI_BRACO, MAX_TURNS, CLI, providers, toolDefs, clean, podarMsgs, postJson } from './cerebros/comum.ts';
import { Vagas, LIMITES_PADRAO } from './cerebros/vagas.ts';
import { saude, marcarLimite, marcarOk, semCota, NOMES, alternativa, msgSemCota } from './cerebros/cota.ts';
import { checkClaude, claudeLoop } from './cerebros/claude.ts';
import { runCli, textoCli, checkCli, cliLoop } from './cerebros/cli.ts';
// No Windows, conexões IPv6 quebradas fazem o Gemini "travar"; IPv4 primeiro resolve
dns.setDefaultResultOrder('ipv4first');

export async function refreshProviders() {
  checkClaude();
  checkCli('copilot');
  checkCli('agy');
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
  await atualizarApis();
  return providers;
}
refreshProviders();
setInterval(refreshProviders, 30000);

/** Lista de opções de cérebro para a interface. */
export function modelOptions() {
  const opts: { id: string; label: string; group?: string }[] = [{ id: '', label: 'Automático' }];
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
  if (providers.copilot.available) opts.push({ id: 'copilot:default', label: '🐙 GitHub Copilot · modelo padrão', group: 'GitHub Copilot (seu plano)' });
  if (providers.agy.available) {
    opts.push({ id: 'agy:default', label: '🔷 Gemini (Antigravity) · padrão', group: 'Gemini pelo plano Google (agy)' });
    for (const m of providers.agy.models) opts.push({ id: `agy:${m}`, label: `🔷 Gemini (Antigravity) · ${m}`, group: 'Gemini pelo plano Google (agy)' });
  }
  for (const id of IDS_API) {
    for (const m of estadoApis[id].models.slice(0, 40)) opts.push({ id: `${id}:${m.id}`, label: `${APIS[id].nome} · ${m.id}`, group: APIS[id].nome });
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
    const copilot = providers.copilot.available ? 'copilot:default' : null;
    const agy = providers.agy.available ? 'agy:default' : null;
    const gem = (m) => (GEMINI_KEY ? `gemini:${m}` : null);
    if (['dep_ux', 'dep_qa'].includes(agent.departmentId)) { spec = claude ?? gem(GEMINI_DEFAULT) ?? local ?? 'simulacao'; return resolveSpec(spec); } // UX e QA leem código: Claude
    if (agent.departmentId === 'dep_pesquisa') { spec = claude ?? 'simulacao'; return resolveSpec(spec); } // pesquisa: só o Claude (busca web nativa dele)
    const ordem = {
      diretora: [claude, gem(GEMINI_DEFAULT), local],
      chefe: agent.departmentId === 'dep_projetos' ? [copilot, claude, gem(GEMINI_DEFAULT), local] : [claude, gem(GEMINI_DEFAULT), local], // Projetos Pessoais: líder é o Copilot
      braco: [gem(GEMINI_BRACO), agy, local],
      agente: [local, gem(GEMINI_BRACO), agy],
    }[rank] ?? [local, gem(GEMINI_BRACO)];
    // por último, qualquer IA por API que o usuário conectou
    const api = IDS_API.map((id) => (configurada(id) && estadoApis[id].online && modeloPadrao(id) ? `${id}:${modeloPadrao(id)}` : null)).find(Boolean);
    spec = [...ordem, api].find(Boolean) ?? 'simulacao';
  }
  return resolveSpec(spec);
}

function resolveSpec(spec) {
  if (spec === 'simulacao') return { mock: true, spec, label: 'simulação' };
  const i = spec.indexOf(':');
  const provider = spec.slice(0, i), model = spec.slice(i + 1);
  const nome = ehApi(provider) ? APIS[provider].nome : { ollama: 'local', gemini: 'Gemini', claude: 'Claude Pro', copilot: 'Copilot', agy: 'Gemini (plano Google)' }[provider] ?? provider;
  return { mock: false, spec, provider, model, label: `${nome} · ${model}` };
}

/** Loop de conversa com ferramentas: o modelo pede ferramentas até dar a resposta final. */
// no máximo N chamadas simultâneas por IA paga (settings.concorrencia sobrepõe os padrões)
export const vagas = new Vagas((p) => Number(state.settings?.concorrencia?.[p] ?? LIMITES_PADRAO[p] ?? 0));

export async function llmLoop(opts) {
  const agent = opts.agent;
  const tentados = agent._tentados ?? [];
  const r = await resolveModel(agent);
  const comCota = ['claude', 'copilot', 'agy'].includes(r.provider);
  const evento = (tipo, texto, extra = {}) => { try { opts.aoEvento?.({ tipo, texto, ...extra }); } catch { /* registro não derruba a tarefa */ } };
  const trocar = () => {
    const alt = opts.web ? null : alternativa([...tentados, r.provider], !!agent._soGratis);
    if (!alt) throw new Error(msgSemCota());
    evento('troca', `${NOMES[r.provider] ?? r.provider} sem cota: trocando para ${alt}`, { ia: alt });
    console.log(`[ia] ${agent.name}: ${NOMES[r.provider]} sem cota, usando ${alt}`);
    return llmLoop({ ...opts, agent: { ...agent, model: alt, _tentados: [...tentados, r.provider] } });
  };
  if (comCota && semCota(r.provider)) return trocar();
  // a vaga fica livre enquanto o agente usa ferramentas: um chefe esperando a subtarefa
  // (que pode usar a mesma IA) não segura a vaga, então ninguém trava esperando o outro
  if (vagas.situacao(r.provider).emUso >= (Number(state.settings?.concorrencia?.[r.provider] ?? LIMITES_PADRAO[r.provider] ?? 0) || Infinity)) {
    evento('espera', `Esperando vaga: ${NOMES[r.provider] ?? r.provider} já está com o máximo de tarefas ao mesmo tempo`, { ia: r.spec });
  }
  let soltar = await vagas.ocupar(r.provider);
  if (semCota(r.provider) && comCota) { soltar(); return trocar(); } // a cota pode ter acabado enquanto esperava
  const onTool = opts.onTool && (async (nome, args) => {
    soltar();
    try { return await opts.onTool(nome, args); } finally { soltar = await vagas.ocupar(r.provider); }
  });
  const t0 = Date.now();
  evento('ia', `Pensando com ${r.spec}`, { ia: r.spec });
  try {
    const out = await llmLoopBruto({ ...opts, onTool }, r);
    if (comCota) marcarOk(r.provider);
    evento('ia', `${r.spec} respondeu em ${Math.round((Date.now() - t0) / 1000)} s`, { ia: r.spec, ms: Date.now() - t0 });
    return out;
  } catch (e) {
    if (comCota && /^Limite d/.test(e.message)) { marcarLimite(r.provider, e.message); soltar(); return trocar(); }
    if (comCota) saude[r.provider] = { ...(saude[r.provider] ?? {}), ultimoErro: e.message.slice(0, 200) };
    throw e;
  } finally {
    soltar();
  }
}

async function llmLoopBruto({ agent, system, messages, tools, onTool, effort, web = false, maxTurns = MAX_TURNS }, r) {
  if (r.provider === 'claude') return claudeLoop({ agent, model: r.model, system, messages, tools, onTool, effort, web, maxTurns });
  if (r.provider === 'copilot' || r.provider === 'agy') return cliLoop({ agent, provider: r.provider, model: r.model, system, messages, tools, onTool, maxTurns });
  let url: string, headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (r.provider === 'ollama') {
    url = `${OLLAMA_URL}/v1/chat/completions`;
    // Qwen3 "pensa" antes de responder; desligar deixa bem mais rápido no PC
    if (/qwen3/i.test(r.model)) system += '\n\n/no_think';
  } else if (r.provider === 'gemini') {
    if (!GEMINI_KEY) throw new Error('Gemini sem chave: coloque GEMINI_API_KEY no arquivo .env e reinicie');
    url = `${GEMINI_URL}/chat/completions`;
    headers.Authorization = `Bearer ${GEMINI_KEY}`;
  } else if (ehApi(r.provider)) {
    if (!configurada(r.provider)) throw new Error(`${APIS[r.provider].nome} sem chave: conecte em Conexões`);
    url = `${APIS[r.provider].url}/chat/completions`;
    headers = cabecalhos(r.provider);
  } else {
    throw new Error(`Cérebro desconhecido: ${r.spec}`);
  }

  const msgs = [{ role: 'system', content: system }, ...messages];
  for (let turn = 0; turn < maxTurns; turn++) {
    let res;
    podarMsgs(msgs);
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
      if (res.status === 429 && r.provider === 'gemini' && providers.agy.available && !agent.fallbackLocal && !agent._soGratis) {
        // cota da API esgotada: tenta o Gemini do plano Google (agy) antes do modelo local
        console.log(`[ia] ${agent.name}: cota do Gemini (API) esgotada, usando o Gemini do plano Google`);
        return llmLoop({ agent: { ...agent, model: 'agy:default', fallbackLocal: true }, system, messages, tools, onTool, effort, web, maxTurns });
      }
      if (res.status === 429 && r.provider === 'gemini' && providers.ollama.models.length && !agent.fallbackLocal) {
        // cota do Gemini esgotada: refaz esta chamada com o modelo local em vez de falhar a tarefa
        console.log(`[ia] ${agent.name}: cota do Gemini esgotada, usando o modelo local`);
        return llmLoop({ agent: { ...agent, model: `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}`, fallbackLocal: true }, system, messages, tools, onTool, effort, web, maxTurns });
      }
      if (res.status === 429) throw new Error('Gemini: limite gratuito atingido, tente de novo em alguns minutos');
      if (res.status === 404 && r.provider === 'ollama') throw new Error(`Modelo ${r.model} não está baixado no Ollama`);
      throw new Error(`${r.provider} ${res.status}: ${body.slice(0, 300)}`);
    }
    const msg = JSON.parse(body).choices?.[0]?.message ?? {};
    const calls = msg.tool_calls ?? [];
    const assistant: { role: string; content: any; tool_calls?: any[] } = { role: 'assistant', content: msg.content ?? '' };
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

export async function testarCerebro(spec) {
  const r = resolveSpec(spec);
  if (r.mock) return { ok: true, saida: '(simulação)', ms: 0 };
  const t0 = Date.now();
  try {
    if (r.provider === 'copilot' || r.provider === 'agy') {
      const res = await runCli(r.provider, r.model, 'Responda só com a palavra: ok', 3 * 60 * 1000);
      return { ok: res.code === 0 && !!textoCli(r.provider, res.out), saida: textoCli(r.provider, res.out).slice(0, 300), erro: res.err.trim().slice(0, 400), codigo: res.code, bruto: res.out.split('\n').filter((l) => !/"init"/.test(l)).join('\n').slice(-2500), ms: Date.now() - t0 };
    }
    return { ok: false, erro: 'Esse teste é só para Copilot e Antigravity' };
  } catch (e) { return { ok: false, erro: e.message, ms: Date.now() - t0 }; }
}

/** POST JSON com node:https (sem o limite de 10 s de conexão do fetch do Node) e novas tentativas em falha de rede. */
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

// O resto do app importa tudo de providers.ts; as peças moram em ./cerebros/.
export { providers, GEMINI_DEFAULT, GEMINI_BRACO } from './cerebros/comum.ts';
export { saude, marcarLimite, registrarUso, cotas, amostrasUso, semCota, statusCerebros } from './cerebros/cota.ts';
export { prewarmClaude } from './cerebros/claude.ts';
