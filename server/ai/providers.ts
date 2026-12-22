import https from 'node:https';
// "Brains" available to the agents:
//   ollama:<model>  → local AI running on your PC (free, no internet)
//   gemini:<model>  → Google Gemini (needs GEMINI_API_KEY in .env)
//   claude:<model>  → Claude from your Pro plan, via Claude Code ("claude" must be installed and logged in)
//   copilot:<model> → GitHub Copilot from your plan, via Copilot CLI ("copilot" must be installed and logged in)
//   agy:<model>     → Gemini from your Google plan, via Antigravity CLI ("agy", must be logged in)
//   simulacao       → sample answers, no AI
// Ollama and Gemini use the OpenAI chat format, so a single loop serves both.
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept } from '../core/store.ts';
import { hasCapability, canReadCode } from '../team/capabilities.ts';

import { APIS, API_IDS, isApi, apiState, refreshApis, buildHeaders, defaultModelFor, isConfigured, urlOf } from './apis.ts';
import { OLLAMA_URL, GEMINI_KEY, GEMINI_URL, GEMINI_DEFAULT, GEMINI_RIGHT_HAND, MAX_TURNS, CLI, providers, toolDefs, clean, pruneMsgs, postJson } from './common.ts';
import { Slots, DEFAULT_LIMITS } from './slots.ts';
import { health, markLimit, markOk, outOfQuota, NAMES, alternative, noQuotaMessage, recordTaskUsage } from './quota.ts';
import { checkClaude, claudeLoop } from './claude.ts';
import { runCli, cliText, checkCli, cliLoop } from './cli.ts';
// On Windows, broken IPv6 connections make Gemini "hang"; IPv4 first fixes it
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
    } catch { /* try again later */ }
  }
  await refreshApis();
  return providers;
}
refreshProviders();
setInterval(refreshProviders, 30000);

/** List of brain options for the interface. */
export function modelOptions() {
  const opts: { id: string; label: string; group?: string }[] = [{ id: '', label: 'Automatic' }];
  for (const m of providers.ollama.models) opts.push({ id: `ollama:${m.id}`, label: `💻 Local · ${m.id}`, group: 'Local (Ollama)' });
  if (GEMINI_KEY) {
    const ids = new Set([GEMINI_DEFAULT, GEMINI_RIGHT_HAND, ...providers.gemini.models.map((m) => m.id)]);
    for (const m of ids) opts.push({ id: `gemini:${m}`, label: `✨ Gemini · ${m}`, group: 'Gemini' });
  }
  if (providers.claude.available) {
    for (const [m, desc] of [['sonnet', 'balanced'], ['opus', 'smartest, uses more of the limit'], ['haiku', 'fast, uses less']]) {
      opts.push({ id: `claude:${m}`, label: `🟠 Claude Pro · ${m} (${desc})`, group: 'Claude (your Pro plan)' });
    }
  }
  if (providers.copilot.available) opts.push({ id: 'copilot:default', label: '🐙 GitHub Copilot · default model', group: 'GitHub Copilot (your plan)' });
  if (providers.agy.available) {
    opts.push({ id: 'agy:default', label: '🔷 Gemini (Antigravity) · default', group: 'Gemini via Google plan (agy)' });
    for (const m of providers.agy.models) opts.push({ id: `agy:${m}`, label: `🔷 Gemini (Antigravity) · ${m}`, group: 'Gemini via Google plan (agy)' });
  }
  for (const id of API_IDS) {
    for (const m of apiState[id].models.slice(0, 40)) opts.push({ id: `${id}:${m.id}`, label: `${APIS[id].nome} · ${m.id}`, group: APIS[id].nome });
  }
  opts.push({ id: 'simulacao', label: '🎭 Simulation (no AI)' });
  return opts;
}

/**
 * Decides which brain an agent uses.
 * "Automatic": picks by rank (see the order below), with fallbacks when a brain is missing.
 */
export async function resolveModel(agent) {
  let spec = agent.model || state.settings.defaultModel || '';
  if (!spec) {
    // Automatic by rank: 👑/⭐ Claude Pro → 🤝 Gemini → 🔧 local, with a plan B if one is missing
    const rank = agent.rank ?? 'agente';
    const local = providers.ollama.models.length ? `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}` : null;
    const claude = providers.claude.available ? 'claude:sonnet' : null;
    const copilot = providers.copilot.available ? 'copilot:default' : null;
    const agy = providers.agy.available ? 'agy:default' : null;
    const gem = (m) => (GEMINI_KEY ? `gemini:${m}` : null);
    const dept = findDept(agent.departmentId);
    if (hasCapability(dept, 'web', state.settings)) { spec = claude ?? 'simulacao'; return resolveSpec(spec); } // web search: Claude only (its native web search)
    if (canReadCode(dept, state.settings) && !hasCapability(dept, 'write_code', state.settings)) { spec = claude ?? gem(GEMINI_DEFAULT) ?? local ?? 'simulacao'; return resolveSpec(spec); } // code reviewers: Claude
    const sequence = {
      diretora: [claude, gem(GEMINI_DEFAULT), local],
      chefe: agent.departmentId === 'dep_projetos' ? [copilot, claude, gem(GEMINI_DEFAULT), local] /* model preference, not a power */ : [claude, gem(GEMINI_DEFAULT), local], // Personal Projects: the lead is Copilot
      braco: [gem(GEMINI_RIGHT_HAND), agy, local],
      agente: [local, gem(GEMINI_RIGHT_HAND), agy],
    }[rank] ?? [local, gem(GEMINI_RIGHT_HAND)];
    // last, any API AI the user connected
    const api = API_IDS.map((id) => (isConfigured(id) && apiState[id].online && defaultModelFor(id) ? `${id}:${defaultModelFor(id)}` : null)).find(Boolean);
    spec = [...sequence, api].find(Boolean) ?? 'simulacao';
  }
  return resolveSpec(spec);
}

function resolveSpec(spec) {
  if (spec === 'simulacao') return { mock: true, spec, label: 'simulation' };
  const i = spec.indexOf(':');
  const provider = spec.slice(0, i), model = spec.slice(i + 1);
  const displayName = isApi(provider) ? APIS[provider].nome : { ollama: 'local', gemini: 'Gemini', claude: 'Claude Pro', copilot: 'Copilot', agy: 'Gemini (Google plan)' }[provider] ?? provider;
  return { mock: false, spec, provider, model, label: `${displayName} · ${model}` };
}

// at most N simultaneous calls per paid AI (settings.concorrencia overrides the defaults)
export const slotPool = new Slots((p) => Number(state.settings?.concorrencia?.[p] ?? DEFAULT_LIMITS[p] ?? 0));

/** Chat loop with tools: the model requests tools until it gives the final answer. */
export async function llmLoop(opts) {
  const agent = opts.agent;
  const tried = agent._tentados ?? [];
  const r = await resolveModel(agent);
  const hasQuota = ['claude', 'copilot', 'agy'].includes(r.provider);
  const emitEvent = (typeName, textValue, extra = {}) => { try { opts.aoEvento?.({ tipo: typeName, texto: textValue, ...extra }); } catch { /* logging never breaks the task */ } };
  const fallbackTo = () => {
    const alt = opts.web ? null : alternative([...tried, r.provider], !!agent._soGratis);
    if (!alt) throw new Error(noQuotaMessage());
    emitEvent('troca', `${NAMES[r.provider] ?? r.provider} out of quota: switching to ${alt}`, { ia: alt });
    console.log(`[ia] ${agent.name}: ${NAMES[r.provider]} out of quota, using ${alt}`);
    return llmLoop({ ...opts, agent: { ...agent, model: alt, _tentados: [...tried, r.provider] } });
  };
  if (hasQuota && outOfQuota(r.provider)) return fallbackTo();
  // the slot is freed while the agent uses tools: a boss waiting on a subtask
  // (which may use the same AI) does not hold the slot, so nobody deadlocks waiting on the other
  if (slotPool.snapshot(r.provider).emUso >= (Number(state.settings?.concorrencia?.[r.provider] ?? DEFAULT_LIMITS[r.provider] ?? 0) || Infinity)) {
    emitEvent('espera', `Waiting for a slot: ${NAMES[r.provider] ?? r.provider} is already running the maximum number of tasks at once`, { ia: r.spec });
  }
  let release = await slotPool.acquire(r.provider);
  if (outOfQuota(r.provider) && hasQuota) { release(); return fallbackTo(); } // the quota may have run out while waiting
  const onTool = opts.onTool && (async (nameText, args) => {
    release();
    try { return await opts.onTool(nameText, args); } finally { release = await slotPool.acquire(r.provider); }
  });
  const t0 = Date.now();
  emitEvent('ia', `Thinking with ${r.spec}`, { ia: r.spec });
  try {
    const out = await llmLoopRaw({ ...opts, onTool }, r);
    if (hasQuota) markOk(r.provider);
    emitEvent('ia', `${r.spec} answered in ${Math.round((Date.now() - t0) / 1000)} s`, { ia: r.spec, ms: Date.now() - t0 });
    return out;
  } catch (e) {
    if (hasQuota && /^(Limite d|Pro plan limit reached:|[\w ()]+ limit reached:)/.test(e.message)) { markLimit(r.provider, e.message); release(); return fallbackTo(); }
    if (hasQuota) health[r.provider] = { ...(health[r.provider] ?? {}), ultimoErro: e.message.slice(0, 200) };
    throw e;
  } finally {
    release();
  }
}

async function llmLoopRaw({ agent, system, messages, tools, onTool, effort, web = false, maxTurns = MAX_TURNS }, r) {
  if (r.provider === 'claude') return claudeLoop({ agent, model: r.model, system, messages, tools, onTool, effort, web, maxTurns });
  if (r.provider === 'copilot' || r.provider === 'agy') return cliLoop({ agent, provider: r.provider, model: r.model, system, messages, tools, onTool, maxTurns });
  let url: string, headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (r.provider === 'ollama') {
    url = `${OLLAMA_URL}/v1/chat/completions`;
    // Qwen3 "thinks" before answering; turning it off makes it much faster on the PC
    if (/qwen3/i.test(r.model)) system += '\n\n/no_think';
  } else if (r.provider === 'gemini') {
    if (!GEMINI_KEY) throw new Error('Gemini has no key: put GEMINI_API_KEY in the .env file and restart');
    url = `${GEMINI_URL}/chat/completions`;
    headers.Authorization = `Bearer ${GEMINI_KEY}`;
  } else if (isApi(r.provider)) {
    if (!isConfigured(r.provider)) throw new Error(`${APIS[r.provider].nome} has no key: connect it under Connections`);
    url = `${urlOf(r.provider)}/chat/completions`;
    headers = buildHeaders(r.provider);
  } else {
    throw new Error(`Unknown brain: ${r.spec}`);
  }

  const msgs = [{ role: 'system', content: system }, ...messages];
  for (let turn = 0; turn < maxTurns; turn++) {
    let res;
    pruneMsgs(msgs);
    const t0 = Date.now();
    console.log(`[ia] ${agent.name} → ${r.spec} (step ${turn + 1})`);
    try {
      // up to 5 attempts if the connection fails
      for (let attempt = 1; ; attempt++) {
        try {
          res = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ model: r.model, messages: msgs, ...(tools?.length ? { tools: toolDefs(tools) } : {}) }),
            signal: AbortSignal.timeout((r.provider === 'gemini' ? 2 : 10) * 60 * 1000),
          });
          break;
        } catch (e) {
          if (attempt >= 5 || e.name === 'TimeoutError') throw e;
          console.log(`[ia] connection failed (${e.cause?.code ?? e.message}), trying again...`);
          await new Promise((ok) => setTimeout(ok, 1500 * attempt));
        }
      }
    } catch (e) {
      console.log(`[ia] ${agent.name} failed: ${e.message} ${e.cause ? `(${e.cause.code ?? ''} ${e.cause.message ?? e.cause})` : ''}`);
      if (e.name === 'TimeoutError') throw new Error(`${r.provider} took too long to answer`);
      if (r.provider === 'ollama') throw new Error('Ollama did not answer. Is it open? (llama icon near the clock)');
      throw new Error(`No connection to ${r.provider}: ${e.cause?.code ?? e.cause?.message ?? e.message}`);
    }
    const body = await res.text();
    console.log(`[ia] ${agent.name} ← ${res.status} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    if (!res.ok) {
      if (res.status === 429 && r.provider === 'gemini' && providers.agy.available && !agent.fallbackLocal && !agent._soGratis) {
        // API quota exhausted: try the Google plan Gemini (agy) before the local model
        console.log(`[ia] ${agent.name}: Gemini (API) quota exhausted, using the Google plan Gemini`);
        return llmLoop({ agent: { ...agent, model: 'agy:default', fallbackLocal: true }, system, messages, tools, onTool, effort, web, maxTurns });
      }
      if (res.status === 429 && r.provider === 'gemini' && providers.ollama.models.length && !agent.fallbackLocal) {
        // Gemini quota exhausted: redo this call with the local model instead of failing the task
        console.log(`[ia] ${agent.name}: Gemini quota exhausted, using the local model`);
        return llmLoop({ agent: { ...agent, model: `ollama:${process.env.OLLAMA_MODEL || providers.ollama.models[0].id}`, fallbackLocal: true }, system, messages, tools, onTool, effort, web, maxTurns });
      }
      if (res.status === 429) throw new Error('Gemini: free limit reached, try again in a few minutes');
      if (res.status === 404 && r.provider === 'ollama') throw new Error(`Model ${r.model} is not downloaded in Ollama`);
      throw new Error(`${r.provider} ${res.status}: ${body.slice(0, 300)}`);
    }
    const parsed = JSON.parse(body);
    recordTaskUsage(r.provider, parsed.usage?.total_tokens ?? 0); // cost per task (V2 / O7)
    const msg = parsed.choices?.[0]?.message ?? {};
    const calls = msg.tool_calls ?? [];
    const assistant: { role: string; content: any; tool_calls?: any[] } = { role: 'assistant', content: msg.content ?? '' };
    if (calls.length) {
      assistant.tool_calls = calls; // returned as it came (Gemini requires it)
      console.log(`[ia] ${agent.name} used: ${calls.map((c) => c.function.name).join(', ')}`);
    }
    msgs.push(assistant);
    if (!calls.length) return clean(msg.content) || '(no answer)';

    for (const [k, call] of calls.entries()) {
      call.id ??= `call_${turn}_${k}`;
      let args = {};
      try { args = JSON.parse(call.function.arguments || '{}'); } catch { /* invalid arguments */ }
      let out;
      try { out = await onTool(call.function.name, args); } catch (e) { out = `Error: ${e.message}`; }
      msgs.push({ role: 'tool', tool_call_id: call.id, content: String(out) });
    }
  }
  return 'I stopped here because I hit the step limit for this task.';
}

export async function testBrain(spec) {
  const r = resolveSpec(spec);
  if (r.mock) return { ok: true, saida: '(simulation)', ms: 0 };
  const t0 = Date.now();
  try {
    if (r.provider === 'copilot' || r.provider === 'agy') {
      const res = await runCli(r.provider, r.model, 'Answer only with the word: ok', 3 * 60 * 1000);
      return { ok: res.code === 0 && !!cliText(r.provider, res.out), saida: cliText(r.provider, res.out).slice(0, 300), erro: res.err.trim().slice(0, 400), codigo: res.code, bruto: res.out.split('\n').filter((l) => !/"init"/.test(l)).join('\n').slice(-2500), ms: Date.now() - t0 };
    }
    return { ok: false, erro: 'This test is only for Copilot and Antigravity' };
  } catch (e) { return { ok: false, erro: e.message, ms: Date.now() - t0 }; }
}

/** Transcribes short audio (the owner speaking into the microphone) using Gemini, via postJson (node:https with retries). */
export async function transcribe(buf, mime = 'audio/wav') {
  if (!GEMINI_KEY) throw new Error('To use the microphone, put GEMINI_API_KEY in .env (transcription uses Gemini)');
  if (!buf?.length) throw new Error('Empty audio');
  const model = process.env.GEMINI_STT_MODEL || GEMINI_RIGHT_HAND;
  const t0 = Date.now();
  const r = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { 'x-goog-api-key': GEMINI_KEY }, {
    contents: [{ parts: [
      { inline_data: { mime_type: mime.split(';')[0], data: Buffer.from(buf).toString('base64') } },
      { text: 'Transcribe exactly what was spoken in this audio, in the language it was spoken, with punctuation. Answer only with the transcription, without comments or quotes. If there is no human speech, answer with nothing.' },
    ] }],
    generationConfig: { temperature: 0 },
  });
  if (!r.ok) throw new Error(`Gemini (transcription): ${r.json.error?.message ?? r.status}`);
  const textArg = (r.json.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
  console.log(`[transcription] ${Math.round(buf.length / 1024)} KB in ${Date.now() - t0} ms: ${textArg.slice(0, 60)}`);
  const cleaned = textArg.replace(/<[^>]*>|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  return /^[\d:\s.]*$/.test(cleaned) ? '' : cleaned;
}

// The rest of the app imports everything from providers.ts; the pieces live in this folder (server/ai/).
export { providers, GEMINI_DEFAULT, GEMINI_RIGHT_HAND } from './common.ts';
export { health, markLimit, recordUsage, quotas, usageSamples, outOfQuota, brainStatus } from './quota.ts';
export { prewarmClaude } from './claude.ts';
