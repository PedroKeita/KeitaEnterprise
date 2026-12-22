import '../core/paths.ts'; // loads .env before reading LMSTUDIO_URL
// API-based AIs in the OpenAI-compatible format (/chat/completions and /models).
// Each one uses the user's own key, saved to .env from the Connections screen.
// Anthropic's API is allowed too (decision of 22/12); the subscription stays the main way to use Claude.

export interface ApiCompat {
  nome: string;
  url: string;
  env: string; // .env variable holding the key ('' = no key needed)
  site: string; // where to get the key
  filtro?: RegExp; // which models to list (drops embeddings, audio, image...)
  local?: boolean;
  /** The owner gives the address (Azure OpenAI, a custom API); it is kept in <env>_URL. */
  endereco?: boolean;
  /** Extra headers some providers want next to the Bearer key. */
  extra?: (key: string) => Record<string, string>;
  /** Models to offer when the provider has no /models list. */
  fixos?: string[];
}

const TEXT_ONLY = /^(?!.*(embed|whisper|tts|audio|image|dall|moderation|realtime|transcribe|search|vision-preview|guard)).*$/i;

export const APIS: Record<string, ApiCompat> = {
  openai: { nome: 'OpenAI (ChatGPT)', url: 'https://api.openai.com/v1', env: 'OPENAI_API_KEY', site: 'platform.openai.com/api-keys', filtro: /^(gpt|o\d)/i },
  openrouter: { nome: 'OpenRouter (many models)', url: 'https://openrouter.ai/api/v1', env: 'OPENROUTER_API_KEY', site: 'openrouter.ai/keys' },
  groq: { nome: 'Groq (very fast)', url: 'https://api.groq.com/openai/v1', env: 'GROQ_API_KEY', site: 'console.groq.com/keys' },
  deepseek: { nome: 'DeepSeek', url: 'https://api.deepseek.com/v1', env: 'DEEPSEEK_API_KEY', site: 'platform.deepseek.com/api_keys' },
  mistral: { nome: 'Mistral', url: 'https://api.mistral.ai/v1', env: 'MISTRAL_API_KEY', site: 'console.mistral.ai/api-keys' },
  xai: { nome: 'xAI (Grok)', url: 'https://api.x.ai/v1', env: 'XAI_API_KEY', site: 'console.x.ai', filtro: /^grok/i },
  cerebras: { nome: 'Cerebras (very fast)', url: 'https://api.cerebras.ai/v1', env: 'CEREBRAS_API_KEY', site: 'cloud.cerebras.ai' },
  together: { nome: 'Together AI (open models)', url: 'https://api.together.xyz/v1', env: 'TOGETHER_API_KEY', site: 'api.together.ai/settings/api-keys' },
  fireworks: { nome: 'Fireworks AI (open models)', url: 'https://api.fireworks.ai/inference/v1', env: 'FIREWORKS_API_KEY', site: 'fireworks.ai/account/api-keys' },
  nvidia: { nome: 'NVIDIA NIM (free tier)', url: 'https://integrate.api.nvidia.com/v1', env: 'NVIDIA_API_KEY', site: 'build.nvidia.com' },
  moonshot: { nome: 'Moonshot (Kimi)', url: 'https://api.moonshot.ai/v1', env: 'MOONSHOT_API_KEY', site: 'platform.moonshot.ai/console/api-keys' },
  qwen: { nome: 'Qwen (Alibaba Cloud)', url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', env: 'DASHSCOPE_API_KEY', site: 'modelstudio.console.alibabacloud.com', filtro: /^(qwen|qwq)/i },
  anthropic: { nome: 'Anthropic API', url: 'https://api.anthropic.com/v1', env: 'ANTHROPIC_API_KEY', site: 'console.anthropic.com/settings/keys', extra: (k) => ({ 'x-api-key': k, 'anthropic-version': '2023-06-01' }), fixos: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], filtro: /^claude/i },
  cohere: { nome: 'Cohere', url: 'https://api.cohere.ai/compatibility/v1', env: 'COHERE_API_KEY', site: 'dashboard.cohere.com/api-keys', fixos: ['command-a-03-2025', 'command-r-plus', 'command-r'] },
  azure: { nome: 'Azure OpenAI', url: '', env: 'AZURE_OPENAI_API_KEY', site: 'portal.azure.com', endereco: true, extra: (k) => ({ 'api-key': k }) },
  custom: { nome: 'Custom API', url: '', env: 'CUSTOM_API_KEY', site: '', endereco: true },
  lmstudio: { nome: 'LM Studio (local, free)', url: (process.env.LMSTUDIO_URL || 'http://127.0.0.1:1234/v1').replace(/\/$/, ''), env: '', site: 'lmstudio.ai', local: true },
};
export const API_IDS = Object.keys(APIS);
export const isApi = (p: string) => Object.hasOwn(APIS, p);

/** The address of an API: fixed, or the one the owner gave (<env>_URL) for Azure and a custom API. */
export const urlOf = (id: string) => (APIS[id]?.endereco ? String(process.env[`${APIS[id].env}_URL`] ?? '').replace(/\/$/, '') : APIS[id]?.url ?? '');
export const keyOf = (id: string) => (APIS[id]?.env ? process.env[APIS[id].env] || '' : '');
export const isConfigured = (id: string) => (APIS[id]?.local ? true : !!keyOf(id) && !!urlOf(id));

export const apiState: Record<string, { online: boolean; models: { id: string }[]; erro?: string }> =
  Object.fromEntries(API_IDS.map((id) => [id, { online: false, models: [] }]));

/** Request headers (user key; OpenRouter asks for app identification). */
export function buildHeaders(id: string): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  const k = keyOf(id);
  if (k) { h.Authorization = `Bearer ${k}`; Object.assign(h, APIS[id]?.extra?.(k) ?? {}); }
  if (id === 'openrouter') h['X-Title'] = 'Keita Enterprise';
  return h;
}

/** Lists the models; throws a clear error on a wrong key. */
export async function listModels(id: string, apiKey = keyOf(id), url = urlOf(id)): Promise<{ id: string }[]> {
  const api = APIS[id];
  if (!url) throw new Error(`Give the address of ${api.nome}`);
  const h: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}`, ...(api.extra?.(apiKey) ?? {}) } : {};
  const r = await fetch(`${url}/models`, { headers: h, signal: AbortSignal.timeout(api.local ? 2500 : 10000) });
  if (r.status === 401 || r.status === 403) throw new Error(`${api.nome} rejected this key`);
  // some providers have no model list: the key is checked by the request, the models are the known ones
  if (r.status === 404 && api.fixos) return api.fixos.map((m) => ({ id: m }));
  if (!r.ok) throw new Error(`${api.nome} answered ${r.status}`);
  const j = await r.json();
  const filterRe = api.filtro ?? TEXT_ONLY;
  return (j.data ?? []).map((m) => ({ id: String(m.id) })).filter((m) => filterRe.test(m.id) && TEXT_ONLY.test(m.id)).sort((a, b) => a.id.localeCompare(b.id));
}

export async function refreshApis() {
  await Promise.all(API_IDS.map(async (id) => {
    if (!isConfigured(id)) { apiState[id] = { online: false, models: [] }; return; }
    try { apiState[id] = { online: true, models: await listModels(id) }; } catch (e) { apiState[id] = { online: false, models: [], erro: e.message }; }
  }));
}

/** Model used when the agent picks only the provider (or in auto mode). */
export function defaultModelFor(id: string): string | null {
  const ms = apiState[id]?.models ?? [];
  const pref = process.env[`${id.toUpperCase()}_MODEL`];
  if (pref) return pref;
  return ms[0]?.id ?? null;
}
