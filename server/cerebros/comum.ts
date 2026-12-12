// Peças comuns dos cérebros: estado dos provedores, constantes, poda de contexto e POST com novas tentativas.
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept } from '../store.ts';
import type { RespostaJson, Saida, SaudeProvedor, UsoCerebros } from '../tipos.ts';


export const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
export let GEMINI_KEY = process.env.GEMINI_API_KEY || '';
export const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
export const GEMINI_DEFAULT = process.env.GEMINI_MODEL || 'gemini-3.7-flash';
// o braço direito usa um Gemini mais leve e rápido (pode trocar no .env)
export const GEMINI_BRACO = process.env.GEMINI_BRACO_MODEL || 'gemini-3.5-flash-lite';
export const MAX_TURNS = 10;
export const CLAUDE_CMD = process.env.CLAUDE_CMD || 'claude';
export const CLAUDE_DIR = path.resolve('data', 'claude-workspace'); // pasta vazia: o Claude Code não lê nada do projeto

export const CLI = {
  copilot: { cmd: process.env.COPILOT_CMD || 'copilot', nome: 'GitHub Copilot' },
  agy: { cmd: process.env.AGY_CMD || 'agy', nome: 'Antigravity' },
};
export const semAnsi = (t) => String(t ?? '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');


export const providers = {
  ollama: { online: false, models: [] },
  gemini: { configured: !!GEMINI_KEY, models: [] },
  claude: { available: false, version: '', checkedAt: 0 },
  copilot: { available: false, version: '', checkedAt: 0 },
  agy: { available: false, version: '', checkedAt: 0, models: [] },
};


export const toolDefs = (tools) => tools.map((t) => ({
  type: 'function',
  function: { name: t.name, description: t.description, parameters: t.input_schema },
}));

export const clean = (txt) => String(txt ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();


/** Corta resultados de ferramenta antigos (leituras grandes) para não reenviar tudo a cada passo. */
export const MANTER_RESULTADOS = 3, CORTE = 1500;
const CORTADO = '(resultado antigo cortado', RESUMIDO = '(resumo do resultado antigo';
const cortar = (t: string) => t.slice(0, 400) + '\n…(resultado antigo cortado para economizar; chame a ferramenta de novo se precisar)';

/**
 * Resultados de ferramenta antigos e grandes (leituras de arquivo, buscas) não são reenviados inteiros a cada passo:
 * a IA local faz um resumo (grátis) e, sem ela, o texto é cortado. Os últimos MANTER_RESULTADOS ficam inteiros.
 */
export async function podar(transcript: string[], resumir: (t: string) => Promise<string | null> = resumirComIaLocal) {
  const idx = transcript.map((t, i) => (t.startsWith('[RESULTADO DE ') ? i : -1)).filter((i) => i >= 0);
  for (const i of idx.slice(0, -MANTER_RESULTADOS)) {
    const t = transcript[i];
    if (t.length <= CORTE || t.includes(CORTADO) || t.includes(RESUMIDO)) continue;
    const cabecalho = t.slice(0, t.indexOf(']') + 1);
    const resumo = await resumir(t).catch(() => null);
    transcript[i] = resumo ? `${cabecalho}\n${RESUMIDO}, feito pela IA local; chame a ferramenta de novo se precisar do texto exato)\n${resumo}` : cortar(t);
  }
}

const MAX_ENTRADA_RESUMO = 8000, MAX_RESUMO = 700, TEMPO_RESUMO_MS = 60000;
const resumosFeitos = new Map<string, string>();
/** Resumo curto pela IA local (Ollama). null se ela não estiver ligada ou falhar: aí quem chamou corta o texto. */
export async function resumirComIaLocal(texto: string): Promise<string | null> {
  const modelo = providers.ollama.models[0] ? process.env.OLLAMA_MODEL || providers.ollama.models[0].id : null;
  if (!modelo) return null;
  const chave = `${texto.length}:${texto.slice(0, 200)}:${texto.slice(-200)}`;
  if (resumosFeitos.has(chave)) return resumosFeitos.get(chave);
  const res = await fetch(`${OLLAMA_URL}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(TEMPO_RESUMO_MS),
    body: JSON.stringify({
      model: modelo,
      temperature: 0,
      messages: [
        { role: 'system', content: 'Resuma o resultado de ferramenta abaixo em até 8 linhas, em português, guardando nomes de arquivos, números, trechos de código importantes e conclusões. Sem comentários. /no_think' },
        { role: 'user', content: texto.slice(0, MAX_ENTRADA_RESUMO) },
      ],
    }),
  });
  if (!res.ok) return null;
  const json: any = await res.json();
  const resumo = clean(json.choices?.[0]?.message?.content).slice(0, MAX_RESUMO);
  if (!resumo) return null;
  if (resumosFeitos.size > 200) resumosFeitos.clear();
  resumosFeitos.set(chave, resumo);
  return resumo;
}
export function podarMsgs(msgs) {
  const idx = msgs.map((m, i) => (m.role === 'tool' ? i : -1)).filter((i) => i >= 0);
  for (const i of idx.slice(0, -MANTER_RESULTADOS)) {
    const c = String(msgs[i].content);
    if (c.length > CORTE && !c.includes('(resultado antigo cortado')) msgs[i].content = c.slice(0, 400) + '\n…(resultado antigo cortado para economizar; chame a ferramenta de novo se precisar)';
  }
}


export async function postJson(url, headers, body, { timeout = 60000, tentativas = 3 } = {}): Promise<RespostaJson> {
  const data = Buffer.from(JSON.stringify(body));
  let ultimo;
  for (let t = 1; t <= tentativas; t++) {
    try {
      return await new Promise<RespostaJson>((resolve, reject) => {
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

/** Troca a chave do Gemini sem reiniciar (tela Conexões). Os imports de GEMINI_KEY veem o valor novo. */
export function definirChaveGemini(chave: string) {
  GEMINI_KEY = chave;
  process.env.GEMINI_API_KEY = chave;
  providers.gemini = { configured: !!chave, models: [] };
}
