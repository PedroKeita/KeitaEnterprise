// End-to-end flows (V2 / L5): the real server, a fake local AI (an Ollama-compatible endpoint answering from
// a script), and the HTTP API the screens use. Create → finish → approve, and create → decide → finish → approve.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const freePort = () => new Promise<number>((ok) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as any).port; s.close(() => ok(p)); }); });

// fake AI: asks the owner when the task title says ASK and no answer is in the conversation yet
let aiCalls = 0;
const ai = http.createServer(async (req, res) => {
  if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'fake', size: 1 }] }));
  let body = '';
  for await (const c of req) body += c;
  aiCalls++;
  const { messages = [], tools = [] } = JSON.parse(body || '{}');
  const text = messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
  const canAsk = tools.some((t) => t.function?.name === 'pedir_decisao');
  const message = /# ASK/.test(text) && canAsk && !/The owner answered/.test(text) && !messages.some((m) => m.role === 'tool')
    ? { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'pedir_decisao', arguments: JSON.stringify({ pergunta: 'Short or long version?', opcoes: [{ titulo: 'Short' }, { titulo: 'Long' }], recomendada: 0 }) } }] }
    : { role: 'assistant', content: 'Delivered: the note is ready, in three short paragraphs.' };
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message }], usage: { total_tokens: 42 } }));
});

let server: ChildProcess, base = '';
const call = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(`${base}/api${url}`, { method, headers: { 'Content-Type': 'application/json', 'X-Keita': '1' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (!r.ok) throw new Error(`${method} ${url}: ${j.error}`);
  return j;
};
const until = async (id: string, ok: (t: any) => boolean, ms = 60000) => {
  const end = Date.now() + ms;
  for (;;) {
    const t = await call('GET', `/tasks/${id}`);
    if (ok(t)) return t;
    if (Date.now() > end) throw new Error(`task ${id} stuck at ${t.status}: ${t.log.at(-1)?.text}`);
    await new Promise((r) => setTimeout(r, 300));
  }
};

before(async () => {
  const aiPort = await freePort();
  await new Promise<void>((ok) => ai.listen(aiPort, '127.0.0.1', () => ok()));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server/index.ts', '--prod'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), KEITA_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'keita-e2e-')), KEITA_APP_DIR: ROOT, KEITA_SAFE_MODE: '1', OLLAMA_URL: `http://127.0.0.1:${aiPort}`, GEMINI_API_KEY: '' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try { await fetch(`${base}/api/state`); return; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error('server did not start');
});
after(() => { server?.kill(); ai.close(); });

test('create a task, it finishes ready for review, approve it', async () => {
  const state = await call('GET', '/state');
  const director = state.agents[0];
  const t = await call('POST', '/tasks', { agentId: director.id, title: 'Write a note', description: 'About the week', model: 'ollama:fake' });
  const done = await until(t.id, (x) => x.status === 'concluida');
  assert.equal(done.revisao, 'pendente');
  assert.match(done.result, /Delivered/);
  assert.ok(done.uso?.tokens >= 42, 'the cost of the task is recorded');
  await call('POST', `/tasks/${t.id}/aprovar`);
  assert.equal((await call('GET', `/tasks/${t.id}`)).revisao, 'aprovada');
});

test('a task that needs the owner stops, takes the decision, then finishes', async () => {
  const state = await call('GET', '/state');
  const t = await call('POST', '/tasks', { agentId: state.agents[0].id, title: 'ASK', description: 'Needs a choice', model: 'ollama:fake' });
  const asking = await until(t.id, (x) => x.status === 'precisa_dono');
  assert.equal(asking.decisao.pergunta, 'Short or long version?');
  const callsWhileWaiting = aiCalls;
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(aiCalls, callsWhileWaiting, 'a waiting task spends nothing');
  await call('POST', `/tasks/${t.id}/decisao`, { opcao: 0 });
  const done = await until(t.id, (x) => x.status === 'concluida');
  assert.equal(done.decisoes[0].resposta, 'Short');
  await call('POST', `/tasks/${t.id}/aprovar`);
  assert.equal((await call('GET', `/tasks/${t.id}`)).revisao, 'aprovada');
});
