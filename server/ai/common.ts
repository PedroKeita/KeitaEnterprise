// Shared brain pieces: provider state, constants, context pruning and POST with retries.
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { state, findDept, DATA_DIR } from '../core/store.ts';
import type { JsonResponse, Output, ProviderHealth, BrainUsage } from '../core/types.ts';


export const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
export let GEMINI_KEY = process.env.GEMINI_API_KEY || '';
export const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
export const GEMINI_DEFAULT = process.env.GEMINI_MODEL || 'gemini-3.7-flash';
// the right hand uses a lighter, faster Gemini (can be changed in .env)
export const GEMINI_RIGHT_HAND = process.env.GEMINI_BRACO_MODEL || 'gemini-3.5-flash-lite';
export const MAX_TURNS = 10;
export const CLAUDE_CMD = process.env.CLAUDE_CMD || 'claude';
export const CLAUDE_DIR = path.join(DATA_DIR, 'claude-workspace'); // empty folder: Claude Code reads nothing from the project

export const CLI = {
  copilot: { cmd: process.env.COPILOT_CMD || 'copilot', nome: 'GitHub Copilot' },
  agy: { cmd: process.env.AGY_CMD || 'agy', nome: 'Antigravity' },
};
export const stripAnsi = (t) => String(t ?? '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');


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


/** Trims old tool results (large reads) so everything is not resent at every step. */
export const KEEP_RESULTS = 3, TRIM_AT = 1500;
const TRIMMED_MARK = '(old result trimmed', SUMMARIZED_MARK = '(summary of old result';
const trim = (t: string) => t.slice(0, 400) + '\n…(old result trimmed to save space; call the tool again if needed)';

/**
 * Old, large tool results (file reads, searches) are not resent whole at every step:
 * the local AI summarizes them (free) and, without it, the text is trimmed. The last KEEP_RESULTS stay whole.
 */
export async function prune(transcript: string[], summarize: (t: string) => Promise<string | null> = summarizeWithLocalAi) {
  const idx = transcript.map((t, i) => (t.startsWith('[RESULT OF ') ? i : -1)).filter((i) => i >= 0);
  for (const i of idx.slice(0, -KEEP_RESULTS)) {
    const t = transcript[i];
    if (t.length <= TRIM_AT || t.includes(TRIMMED_MARK) || t.includes(SUMMARIZED_MARK)) continue;
    const header = t.slice(0, t.indexOf(']') + 1);
    const summary = await summarize(t).catch(() => null);
    transcript[i] = summary ? `${header}\n${SUMMARIZED_MARK}, made by the local AI; call the tool again if you need the exact text)\n${summary}` : trim(t);
  }
}

const MAX_SUMMARY_INPUT = 8000, MAX_SUMMARY = 700, SUMMARY_TIMEOUT_MS = 60000;
const summaryCache = new Map<string, string>();
/** Short summary by the local AI (Ollama). null if it is off or fails: then the caller trims the text. */
export async function summarizeWithLocalAi(textValue: string): Promise<string | null> {
  const modelId = providers.ollama.models[0] ? process.env.OLLAMA_MODEL || providers.ollama.models[0].id : null;
  if (!modelId) return null;
  const apiKey = `${textValue.length}:${textValue.slice(0, 200)}:${textValue.slice(-200)}`;
  if (summaryCache.has(apiKey)) return summaryCache.get(apiKey);
  const res = await fetch(`${OLLAMA_URL}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(SUMMARY_TIMEOUT_MS),
    body: JSON.stringify({
      model: modelId,
      temperature: 0,
      messages: [
        { role: 'system', content: 'Summarize the tool result below in up to 8 lines, in English, keeping file names, numbers, important code snippets and conclusions. No commentary. /no_think' },
        { role: 'user', content: textValue.slice(0, MAX_SUMMARY_INPUT) },
      ],
    }),
  });
  if (!res.ok) return null;
  const json: any = await res.json();
  const summaryText = clean(json.choices?.[0]?.message?.content).slice(0, MAX_SUMMARY);
  if (!summaryText) return null;
  if (summaryCache.size > 200) summaryCache.clear();
  summaryCache.set(apiKey, summaryText);
  return summaryText;
}
export function pruneMsgs(msgs) {
  const idx = msgs.map((m, i) => (m.role === 'tool' ? i : -1)).filter((i) => i >= 0);
  for (const i of idx.slice(0, -KEEP_RESULTS)) {
    const c = String(msgs[i].content);
    if (c.length > TRIM_AT && !c.includes(TRIMMED_MARK)) msgs[i].content = trim(c);
  }
}


export async function postJson(url, headers, body, { timeout = 60000, tentativas: attempts = 3 } = {}): Promise<JsonResponse> {
  const data = Buffer.from(JSON.stringify(body));
  let lastOne;
  for (let t = 1; t <= attempts; t++) {
    try {
      return await new Promise<JsonResponse>((resolve, reject) => {
        const req = https.request(url, {
          method: 'POST',
          family: 4, // IPv4: avoids hanging while trying IPv6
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
        req.on('timeout', () => req.destroy(new Error(`no response in ${timeout / 1000} s`)));
        req.on('error', reject);
        req.end(data);
      });
    } catch (e) {
      lastOne = e;
      console.error(`[transcription] attempt ${t} failed: ${e.code ?? ''} ${e.message}`);
      if (t < attempts) await new Promise((r) => setTimeout(r, 600 * t));
    }
  }
  throw new Error(`could not reach Gemini (${lastOne?.code ?? lastOne?.message})`);
}

/** Swaps the Gemini key without restarting (Connections screen). Imports of GEMINI_KEY see the new value. */
export function setGeminiKey(keyName: string) {
  GEMINI_KEY = keyName;
  process.env.GEMINI_API_KEY = keyName;
  providers.gemini = { configured: !!keyName, models: [] };
}
