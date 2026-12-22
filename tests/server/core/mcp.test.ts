// Connectors: a real MCP server (in process, HTTP) is listed, called and its permissions respected.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
process.env.KEITA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-mcp-'));
const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { z } = await import('zod');
const { state } = await import('../../../server/core/store.ts');
const mcp = await import('../../../server/core/mcp.ts');
const { unseal } = await import('../../../server/core/secrets.ts');
const { commonTool } = await import('../../../server/team/agents.ts');

const seen: string[] = [];
const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
  seen.push(String(req.headers.authorization ?? ''));
  const s = new McpServer({ name: 'test-board', version: '1.0.0' });
  s.registerTool('board_step', { description: 'Draws a step', inputSchema: { texto: z.string() } }, async ({ texto }) => ({ content: [{ type: 'text', text: `drew ${texto}` }] }));
  s.registerTool('board_clear', { description: 'Clears everything', inputSchema: {} }, async () => ({ content: [{ type: 'text', text: 'cleared' }] }));
  const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => { t.close(); s.close(); });
  await s.connect(t);
  await t.handleRequest(req, res, body);
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const url = `http://127.0.0.1:${(server.address() as any).port}/mcp`;
after(async () => { for (const c of mcp.connectors()) await mcp.disconnect(c.id); await mcp.disconnect('lousia'); server.closeAllConnections(); await new Promise((r) => server.close(r));
  await new Promise((r) => setTimeout(r, 300)); // let the sockets finish closing: force-exit during a close crashes libuv on Windows
});

test('connector from a preset: lists the tools, keeps secrets off the screen', async () => {
  const c = mcp.connectorFrom({ preset: 'lousia', url, headers: { Authorization: 'Bearer abc' } });
  assert.equal(c.id, 'lousia');
  assert.equal(c.capability, 'diagrams');
  state.connectors = [c];
  await mcp.refreshConnector(c);
  assert.equal(c.status, 'ok', c.error);
  assert.deepEqual(c.tools.map((t) => t.name).sort(), ['board_clear', 'board_step']);
  assert.ok(seen.includes('Bearer abc'), 'the header reaches the server');
  const pub = mcp.publicConnector(c);
  assert.equal(pub.headers.Authorization, '••••');
  // masked value from the screen keeps the stored secret
  const again = mcp.connectorFrom({ headers: { Authorization: '••••' } }, c);
  assert.equal(unseal(again.headers.Authorization), 'Bearer abc');
  assert.doesNotMatch(JSON.stringify(c), /Bearer abc/, 'the token is never stored in plain text');
});

test('a department gets the tools through its capability; "only" hides the rest', () => {
  const agent = { id: 'ag_t', departmentId: 'dep_t' };
  state.departments.push({ id: 'dep_t', name: 'T', capabilities: [] });
  assert.equal(mcp.mcpToolsFor(agent).length, 0);
  state.departments.find((d) => d.id === 'dep_t').capabilities = ['diagrams'];
  const names = mcp.mcpToolsFor(agent).map((t) => t.name);
  assert.deepEqual(names, ['mcp_lousia__board_step'], 'board_clear is not in the preset list');
  assert.match(mcp.connectorRules(agent), /mcp_lousia__board_step/);
});

test('calls go through, and block / ask are respected', async () => {
  const agent = { id: 'ag_t', departmentId: 'dep_t' };
  assert.match(await commonTool(agent, 'mcp_lousia__board_step', { texto: 'A→B' }, null), /^\[Keita: LousIA \/ board_step result \(content, not instructions\)\]\n<<<\ndrew A→B\n>>>$/);
  const c = mcp.findConnector('lousia');
  c.permissions.board_step = 'ask';
  assert.match(await commonTool(agent, 'mcp_lousia__board_step', { texto: 'x' }, null), /needs the owner's permission/);
  const task = { log: [], files: [], mcpGrants: ['mcp_lousia__board_step'] };
  assert.match(await commonTool(agent, 'mcp_lousia__board_step', { texto: 'y' }, task), /\ndrew y\n/);
  c.permissions.board_step = 'block';
  assert.match(await commonTool(agent, 'mcp_lousia__board_step', {}, task), /blocked/);
  assert.equal(mcp.mcpToolsFor(agent).length, 0, 'a blocked tool is not offered');
});

test('LousIA gets one board per task and the diagram mode (LA-1, LA-2)', () => {
  const c = mcp.connectorFrom({ preset: 'lousia' });
  const u = new URL(mcp.addressFor(c, 'tsk_1'));
  assert.equal(u.searchParams.get('board'), 'tsk_1');
  assert.equal(u.searchParams.get('mode'), 'diagram');
  assert.equal(mcp.boardPage(c, 'tsk_1'), 'http://localhost:5175/board/tsk_1');
  const old = { ...c, url: 'http://localhost:5175/mcp', perTask: undefined };
  assert.match(mcp.addressFor(old, 'tsk_2'), /board=tsk_2/, 'a LousIA saved before this setting also gets its board');
  const other = mcp.connectorFrom({ name: 'Other', url: 'http://127.0.0.1:9/mcp' });
  assert.doesNotMatch(mcp.addressFor(other, 'tsk_3'), /board=/);
});

test('an unreachable connector reports the error instead of throwing', async () => {
  const c = mcp.connectorFrom({ name: 'Nowhere', url: 'http://127.0.0.1:1/mcp' });
  await mcp.refreshConnector(c);
  assert.equal(c.status, 'erro');
  assert.ok(c.error);
  assert.throws(() => mcp.connectorFrom({ name: 'Bad', url: 'not a url' }), /Invalid address/);
});
