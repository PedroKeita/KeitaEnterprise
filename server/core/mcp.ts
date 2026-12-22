// Connectors (V2 / H9): Keita is an MCP client. Each connector's tools enter the same text tool protocol
// every AI already uses (toolsFor), so Claude, Gemini, Copilot and the local AI all get them at once.
// A department uses a connector when it is ticked for it, or when the department has the capability the
// connector is tied to (LousIA ↔ "Draw diagrams"). Each tool has a permission: allow, ask (becomes a Decision) or block.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { state, changed, findDept } from './store.ts';
import { hasCapability, type Capability } from '../team/capabilities.ts';
import { sealAll, unsealAll, isSealed } from './secrets.ts';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { oauthProvider } from './mcpAuth.ts';

export type Permission = 'allow' | 'ask' | 'block';
export interface ConnectorTool { name: string; description: string; input_schema: any }
export interface Connector {
  id: string;
  name: string;
  preset?: string;
  kind: 'http' | 'stdio';
  url?: string;
  command?: string;
  args?: string[];
  /** Secrets (Authorization header, tokens). Never sent to the screen. */
  headers?: Record<string, string>;
  env?: Record<string, string>;
  enabled: boolean;
  /** Department capability that turns the connector on by itself. */
  capability?: Capability;
  /** Only these tools are exposed (empty = all). */
  only?: string[];
  /** One session per task (LousIA: one board per task, `?board=<task>`). */
  perTask?: boolean;
  /** "oauth": the owner signs in on the provider's page (Notion, Figma…); tokens kept sealed in `oauth`. */
  auth?: 'oauth';
  oauth?: { client?: string; tokens?: string; verifier?: string; pendingUrl?: string };
  defaultPermission: Permission;
  permissions: Record<string, Permission>;
  tools: ConnectorTool[];
  status: 'off' | 'ok' | 'erro' | 'auth';
  error?: string;
  checkedAt?: number;
}

/** Connectors that come ready on the Connectors screen (D12). */
export const PRESETS: Record<string, Omit<Connector, 'id' | 'enabled' | 'permissions' | 'tools' | 'status'> & { hint: string }> = {
  lousia: {
    name: 'LousIA', preset: 'lousia', kind: 'http', url: 'http://localhost:5175/mcp?mode=diagram', capability: 'diagrams', perTask: true,
    only: ['board_step', 'board_read', 'board_edit', 'board_delete', 'board_view'], defaultPermission: 'allow',
    hint: 'Live Excalidraw board. Start LousIA on this computer; departments with "Draw diagrams" use it.',
  },
  figma: {
    name: 'Figma', preset: 'figma', kind: 'http', url: 'https://mcp.figma.com/mcp', auth: 'oauth', defaultPermission: 'ask',
    hint: 'Sign in with your Figma account. If Figma refuses the sign-in, use "Figma (desktop app)".',
  },
  'figma-desktop': {
    name: 'Figma (desktop app)', preset: 'figma-desktop', kind: 'http', url: 'http://127.0.0.1:3845/mcp', defaultPermission: 'ask',
    hint: 'Figma desktop app → Preferences → Enable Dev Mode MCP server.',
  },
  github: {
    name: 'GitHub', preset: 'github', kind: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ' }, defaultPermission: 'ask',
    hint: 'Paste a GitHub personal access token after "Bearer ".',
  },
  notion: {
    name: 'Notion', preset: 'notion', kind: 'http', url: 'https://mcp.notion.com/mcp', auth: 'oauth', defaultPermission: 'ask',
    hint: 'Sign in with your Notion account and pick the pages Keita can use.',
  },
  'notion-token': {
    name: 'Notion (integration token)', preset: 'notion-token', kind: 'stdio', command: 'npx', args: ['-y', '@notionhq/notion-mcp-server'], env: { NOTION_TOKEN: '' }, defaultPermission: 'ask',
    hint: 'Create an internal integration in Notion and paste its token in NOTION_TOKEN.',
  },
  gdrive: {
    name: 'Google Drive', preset: 'gdrive', kind: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-gdrive'], env: { GDRIVE_CREDENTIALS_PATH: '', GDRIVE_OAUTH_PATH: '' }, defaultPermission: 'ask',
    hint: 'Docs, sheets and files. Create an OAuth client in Google Cloud and give the paths of its files here.',
  },
  obsidian: {
    name: 'Obsidian', preset: 'obsidian', kind: 'stdio', command: '', args: [], defaultPermission: 'ask',
    hint: 'Optional: notes already work with a local folder or your vault (Settings). Add an Obsidian MCP server here for more.',
  },
};

export const connectors = (): Connector[] => (state.connectors ??= []);
export const findConnector = (id: string) => connectors().find((c) => c.id === id);

// ---------- tool names in the text protocol ----------
const safe = (s: string) => String(s).replace(/[^a-zA-Z0-9_]/g, '_');
export const toolKey = (c: Connector, tool: string) => `mcp_${safe(c.id)}__${safe(tool)}`;
export const isMcpTool = (name: string) => String(name).startsWith('mcp_') && String(name).includes('__');

/** Which connector and tool a text-protocol name points to. */
export function resolveTool(name: string): { connector: Connector; tool: ConnectorTool } | null {
  for (const c of connectors()) for (const t of c.tools ?? []) if (toolKey(c, t.name) === name) return { connector: c, tool: t };
  return null;
}

/** Default by what the tool does (W23): reading is always allowed, merging and deleting are blocked, the rest asks.
 *  A connector that set "Always allow" for new tools (LousIA) keeps it. */
export function defaultFor(c: Pick<Connector, 'defaultPermission'>, tool: string): Permission {
  if (c.defaultPermission === 'allow' || c.defaultPermission === 'block') return c.defaultPermission;
  const name = tool.toLowerCase();
  if (/(^|_)(merge|delete|remove|destroy|drop|purge|archive|force)(_|$)/.test(name)) return 'block';
  if (/(^|_)(get|list|read|search|find|view|fetch|query|describe|show|download)(_|$)/.test(name)) return 'allow';
  return 'ask';
}
export const permissionOf = (c: Connector, tool: string): Permission => c.permissions?.[tool] ?? defaultFor(c, tool);

/** Connectors a department uses: ticked for it, or tied to one of its capabilities. Enabled ones only. */
export function connectorsForDept(dept: any): Connector[] {
  if (!dept) return [];
  const ticked = new Set(Array.isArray(dept.connectors) ? dept.connectors : []);
  return connectors().filter((c) => c.enabled && (ticked.has(c.id) || (c.capability && hasCapability(dept, c.capability, state.settings))));
}

const exposed = (c: Connector) => (c.tools ?? []).filter((t) => (!c.only?.length || c.only.includes(t.name)) && permissionOf(c, t.name) !== 'block');

/** Tools of the agent's connectors, in Keita's tool format. */
export function mcpToolsFor(agent: any) {
  return connectorsForDept(findDept(agent.departmentId)).flatMap((c) => exposed(c).map((t) => ({
    name: toolKey(c, t.name),
    description: `[${c.name}] ${t.description || t.name}`.slice(0, 900),
    input_schema: t.input_schema?.type === 'object' ? t.input_schema : { type: 'object', properties: {} },
  })));
}

/** Short note in the system prompt about the agent's connectors. */
export function connectorRules(agent: any): string {
  const list = connectorsForDept(findDept(agent.departmentId)).filter((c) => exposed(c).length);
  if (!list.length) return '';
  const lines = list.map((c) => c.preset === 'lousia'
    ? `- ${c.name}: a live board the owner watches. To draw a diagram use ${toolKey(c, 'board_step')} (describe nodes and links; never coordinates), check it with ${toolKey(c, 'board_read')}, fix it with ${toolKey(c, 'board_edit')}. Mention in your answer that the diagram is on the board.`
    : `- ${c.name}: tools starting with mcp_${safe(c.id)}__.`);
  return `\n- Connectors you can use (some tools ask the owner first; if one is blocked, do without it):\n${lines.join('\n')}`;
}

// ---------- connection ----------
const clients = new Map<string, Promise<Client>>();

/** The address of a connector for a board/task (LousIA: ?board=<task id>; adds mode=diagram for old saved addresses). */
export function addressFor(c: Connector, board: string | null): string {
  if (!c.url) return '';
  const u = new URL(c.url);
  if (c.preset === 'lousia' && !u.searchParams.has('mode')) u.searchParams.set('mode', 'diagram');
  if (board && isPerTask(c)) u.searchParams.set('board', board);
  return u.toString();
}

/** The board page of a task, for the embed (LousIA: <origin>/board/<task id>). */
export function boardPage(c: Connector, board: string | null): string {
  try { const u = new URL(c.url); return board ? `${u.origin}/board/${encodeURIComponent(board)}` : `${u.origin}/`; } catch { return ''; }
}

async function open(c: Connector, board: string | null = null): Promise<Client> {
  const client = new Client({ name: 'keita-enterprise', version: '2.0.0' });
  if (c.kind === 'stdio') {
    if (!c.command) throw new Error('No command set');
    const env = { ...getDefaultEnvironment(), ...unsealAll(c.env ?? {}) };
    await client.connect(new StdioClientTransport({ command: c.command, args: c.args ?? [], env, stderr: 'ignore' }));
    return client;
  }
  if (!c.url) throw new Error('No address set');
  const url = new URL(addressFor(c, board));
  const headers = Object.fromEntries(Object.entries(unsealAll(c.headers ?? {})).filter(([, v]) => String(v).trim() && !/^Bearer\s*$/.test(String(v))));
  const authProvider = c.auth === 'oauth' ? oauthProvider(c) : undefined;
  try {
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers }, authProvider }));
  } catch (e) {
    if (e instanceof UnauthorizedError) throw e; // needs the owner to sign in (refreshConnector shows it)
    // older servers only speak SSE
    const legacy = new Client({ name: 'keita-enterprise', version: '2.0.0' });
    try { await legacy.connect(new SSEClientTransport(url, { requestInit: { headers }, authProvider })); return legacy; } catch { throw e; }
  }
  return client;
}

/** One session per board: the LousIA preset always (also connectors saved before this setting existed). */
export const isPerTask = (c: Connector) => c.perTask ?? c.preset === 'lousia';
const clientKey = (c: Connector, board: string | null) => (isPerTask(c) && board ? `${c.id}|${board}` : c.id);
function clientFor(c: Connector, board: string | null = null) {
  const k = clientKey(c, board);
  let p = clients.get(k);
  if (!p) {
    p = open(c, isPerTask(c) ? board : null);
    clients.set(k, p);
    p.catch(() => clients.delete(k));
  }
  return p;
}

/** Closes every session of a connector (all its boards). */
export async function disconnect(id: string) {
  for (const k of [...clients.keys()]) {
    if (k !== id && !k.startsWith(`${id}|`)) continue;
    const p = clients.get(k);
    clients.delete(k);
    if (p) try { await (await p).close(); } catch { /* already closed */ }
  }
}

/** Connects and reads the tool list (kept in the state so toolsFor stays synchronous). */
export async function refreshConnector(c: Connector) {
  await disconnect(c.id);
  if (!c.enabled) { c.status = 'off'; c.error = undefined; changed(); return c; }
  try {
    const client = await clientFor(c);
    const { tools } = await client.listTools(undefined, { timeout: 20000 });
    c.tools = tools.map((t) => ({ name: t.name, description: String(t.description ?? '').slice(0, 900), input_schema: t.inputSchema }));
    c.status = 'ok';
    c.error = undefined;
  } catch (e) {
    const needsSignIn = e instanceof UnauthorizedError || (c.auth === 'oauth' && !!c.oauth?.pendingUrl && !c.oauth?.tokens);
    c.status = needsSignIn ? 'auth' : 'erro';
    c.error = needsSignIn ? 'Sign in to connect.' : String(e?.message ?? e).slice(0, 300);
  }
  c.checkedAt = Date.now();
  changed();
  return c;
}

/** Connectors saved before sealing existed get their secrets sealed. */
export function sealStoredSecrets() {
  let changedAny = false;
  for (const c of connectors()) {
    for (const field of ['headers', 'env'] as const) {
      const o = c[field];
      if (o && Object.values(o).some((v) => v && !isSealed(v) && !/^Bearer\s*$/.test(String(v)))) { c[field] = sealAll(o); changedAny = true; }
    }
  }
  if (changedAny) changed();
}

export function refreshAll() {
  sealStoredSecrets();
  return Promise.all(connectors().filter((c) => c.enabled).map((c) => refreshConnector(c)));
}

const MAX_RESULT = 20000;

/** Calls a connector tool and turns the result into text for the AI. */
export async function callMcpTool(c: Connector, tool: string, input: any, board: string | null = null): Promise<string> {
  const run = async () => {
    const client = await clientFor(c, board);
    return client.callTool({ name: tool, arguments: input ?? {} }, undefined, { timeout: 120000 });
  };
  let r: any;
  try { r = await run(); } catch {
    await disconnect(c.id); // a dropped connection: try once more with a fresh one
    r = await run();
  }
  const parts = (r.content ?? []).map((p) => p.type === 'text' ? p.text : p.type === 'image' ? '[image returned by the tool]' : p.type === 'resource' ? (p.resource?.text ?? `[resource ${p.resource?.uri ?? ''}]`) : `[${p.type}]`);
  const text = parts.join('\n').trim() || (r.structuredContent ? JSON.stringify(r.structuredContent) : '(no content)');
  const out = text.length > MAX_RESULT ? text.slice(0, MAX_RESULT) + '\n[…truncated]' : text;
  return r.isError ? `Erro: ${out}` : out;
}

// ---------- screen data ----------
const mask = (o?: Record<string, string>) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, String(v).replace(/^Bearer\s*$/, '').length ? '••••' : '']));
/** What the screen sees: no secrets. */
export function publicConnector(c: Connector) {
  const { headers, env, oauth, ...rest } = c;
  return { ...rest, headers: mask(headers), env: mask(env), hint: c.preset && PRESETS[c.preset]?.kind === c.kind ? PRESETS[c.preset].hint : undefined,
    effective: Object.fromEntries((c.tools ?? []).map((t) => [t.name, permissionOf(c, t.name)])),
    signedIn: c.auth === 'oauth' ? !!oauth?.tokens : undefined, signInUrl: c.auth === 'oauth' && !oauth?.tokens ? oauth?.pendingUrl : undefined };
}

/** Finishes a sign-in: the provider sent the code back to Keita's local address. */
export async function finishSignIn(c: Connector, code: string) {
  const transport = new StreamableHTTPClientTransport(new URL(addressFor(c, null)), { authProvider: oauthProvider(c) });
  await transport.finishAuth(code);
  return refreshConnector(c);
}

/** Builds or updates a connector from the screen. Masked secrets ("••••") keep the stored value. */
export function connectorFrom(body: any, current?: Connector): Connector {
  const preset = body?.preset && PRESETS[body.preset] ? PRESETS[body.preset] : null;
  const base: any = current ?? { ...(preset ?? {}), permissions: {}, tools: [], status: 'off', enabled: true };
  const keepSecrets = (incoming: any, stored?: Record<string, string>) => {
    if (!incoming || typeof incoming !== 'object') return stored ?? {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(incoming)) {
      const key = String(k).trim();
      if (!key) continue;
      out[key] = v === '••••' ? stored?.[key] ?? '' : String(v ?? '');
    }
    return out;
  };
  const kind = body?.kind === 'stdio' ? 'stdio' : body?.kind === 'http' ? 'http' : base.kind ?? 'http';
  const c: Connector = {
    ...base,
    id: current?.id ?? (String(body?.id ?? body?.preset ?? body?.name ?? 'connector').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'connector'),
    name: String(body?.name ?? base.name ?? 'Connector').trim().slice(0, 60) || 'Connector',
    kind,
    url: kind === 'http' ? String(body?.url ?? base.url ?? '').trim() : undefined,
    command: kind === 'stdio' ? String(body?.command ?? base.command ?? '').trim() : undefined,
    args: kind === 'stdio' ? (Array.isArray(body?.args) ? body.args.map(String) : base.args ?? []) : undefined,
    // secrets are stored sealed (DPAPI on Windows), never in plain text
    headers: sealAll(keepSecrets(body?.headers, base.headers)),
    env: sealAll(keepSecrets(body?.env, base.env)),
    enabled: body?.enabled === undefined ? base.enabled !== false : !!body.enabled,
    auth: body?.auth === 'oauth' || body?.auth === '' ? (body.auth || undefined) : base.auth,
    perTask: base.perTask ?? (body?.preset === 'lousia' ? true : undefined),
    defaultPermission: ['allow', 'ask', 'block'].includes(body?.defaultPermission) ? body.defaultPermission : base.defaultPermission ?? 'ask',
    permissions: { ...(base.permissions ?? {}) },
  };
  if (body?.permissions && typeof body.permissions === 'object') {
    for (const [tool, p] of Object.entries(body.permissions)) if (['allow', 'ask', 'block'].includes(p as string)) c.permissions[tool] = p as Permission;
  }
  if (c.kind === 'http' && c.url) { try { new URL(c.url); } catch { throw new Error('Invalid address'); } }
  return c;
}
