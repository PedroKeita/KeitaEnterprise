import '../core/paths.ts'; // carrega o .env antes de ler LMSTUDIO_URL
// IAs por API no formato compatível com OpenAI (/chat/completions e /models).
// Cada uma usa a chave do próprio usuário, salva no .env pela tela Conexões.
// Sem Anthropic aqui: o Claude entra só pela assinatura (regra do projeto).

export interface ApiCompat {
  nome: string;
  url: string;
  env: string; // variável do .env com a chave ('' = não precisa de chave)
  site: string; // onde pegar a chave
  filtro?: RegExp; // quais modelos listar (corta embeddings, áudio, imagem…)
  local?: boolean;
}

const TEXT_ONLY = /^(?!.*(embed|whisper|tts|audio|image|dall|moderation|realtime|transcribe|search|vision-preview|guard)).*$/i;

export const APIS: Record<string, ApiCompat> = {
  openai: { nome: 'OpenAI (ChatGPT)', url: 'https://api.openai.com/v1', env: 'OPENAI_API_KEY', site: 'platform.openai.com/api-keys', filtro: /^(gpt|o\d)/i },
  openrouter: { nome: 'OpenRouter (vários modelos)', url: 'https://openrouter.ai/api/v1', env: 'OPENROUTER_API_KEY', site: 'openrouter.ai/keys' },
  groq: { nome: 'Groq (muito rápido)', url: 'https://api.groq.com/openai/v1', env: 'GROQ_API_KEY', site: 'console.groq.com/keys' },
  deepseek: { nome: 'DeepSeek', url: 'https://api.deepseek.com/v1', env: 'DEEPSEEK_API_KEY', site: 'platform.deepseek.com/api_keys' },
  mistral: { nome: 'Mistral', url: 'https://api.mistral.ai/v1', env: 'MISTRAL_API_KEY', site: 'console.mistral.ai/api-keys' },
  lmstudio: { nome: 'LM Studio (local, grátis)', url: (process.env.LMSTUDIO_URL || 'http://127.0.0.1:1234/v1').replace(/\/$/, ''), env: '', site: 'lmstudio.ai', local: true },
};
export const API_IDS = Object.keys(APIS);
export const isApi = (p: string) => Object.hasOwn(APIS, p);

export const keyOf = (id: string) => (APIS[id]?.env ? process.env[APIS[id].env] || '' : '');
export const isConfigured = (id: string) => (APIS[id]?.local ? true : !!keyOf(id));

export const apiState: Record<string, { online: boolean; models: { id: string }[]; erro?: string }> =
  Object.fromEntries(API_IDS.map((id) => [id, { online: false, models: [] }]));

/** Cabeçalhos da chamada (chave do usuário; OpenRouter pede identificação do app). */
export function buildHeaders(id: string): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  const k = keyOf(id);
  if (k) h.Authorization = `Bearer ${k}`;
  if (id === 'openrouter') h['X-Title'] = 'Keita Enterprise';
  return h;
}

/** Lista os modelos; com chave errada lança erro claro. */
export async function listModels(id: string, apiKey = keyOf(id)): Promise<{ id: string }[]> {
  const api = APIS[id];
  const h: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const r = await fetch(`${api.url}/models`, { headers: h, signal: AbortSignal.timeout(api.local ? 2500 : 10000) });
  if (r.status === 401 || r.status === 403) throw new Error(`${api.nome} recusou essa chave`);
  if (!r.ok) throw new Error(`${api.nome} respondeu ${r.status}`);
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

/** Modelo usado quando o agente escolhe só o provedor (ou no automático). */
export function defaultModelFor(id: string): string | null {
  const ms = apiState[id]?.models ?? [];
  const pref = process.env[`${id.toUpperCase()}_MODEL`];
  if (pref) return pref;
  return ms[0]?.id ?? null;
}
