// "Sign in" for hosted connectors: a fake MCP server protected by OAuth (discovery, dynamic registration, PKCE).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
process.env.KEITA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-oauth-'));
const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
const mcp = await import('../../../server/core/mcp.ts');
const { connectorOfState } = await import('../../../server/core/mcpAuth.ts');

const TOKEN = 'tok-secret-123';
let origin = '';
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString();
  const url = new URL(req.url!, origin);
  if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(res, 200, { resource: `${origin}/mcp`, authorization_servers: [origin] });
  if (url.pathname.startsWith('/.well-known/oauth-authorization-server')) return json(res, 200, {
    issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register`,
    response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['none'],
  });
  if (url.pathname === '/register') return json(res, 201, { ...JSON.parse(raw), client_id: 'keita-client' });
  if (url.pathname === '/token') {
    const form = new URLSearchParams(raw);
    if (form.get('code') !== 'good-code' || !form.get('code_verifier')) return json(res, 400, { error: 'invalid_grant' });
    return json(res, 200, { access_token: TOKEN, token_type: 'Bearer', expires_in: 3600, refresh_token: 'r-1' });
  }
  if (req.headers.authorization !== `Bearer ${TOKEN}`) {
    res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` });
    return res.end();
  }
  const s = new McpServer({ name: 'notes', version: '1.0.0' });
  s.registerTool('search_pages', { description: 'Searches pages', inputSchema: {} }, async () => ({ content: [{ type: 'text', text: 'ok' }] }));
  const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => { t.close(); s.close(); });
  await s.connect(t);
  await t.handleRequest(req, res, raw ? JSON.parse(raw) : undefined);
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
origin = `http://127.0.0.1:${(server.address() as any).port}`;
after(() => server.close());

test('a sign-in connector asks to sign in, then connects with the code; tokens are stored sealed', async () => {
  const c = mcp.connectorFrom({ name: 'Notes', kind: 'http', url: `${origin}/mcp`, auth: 'oauth' });
  (await import('../../../server/core/store.ts')).state.connectors = [c];
  await mcp.refreshConnector(c);
  assert.equal(c.status, 'auth');
  const pub = mcp.publicConnector(c);
  assert.equal(pub.signedIn, false);
  const page = new URL(pub.signInUrl);
  assert.equal(page.pathname, '/authorize');
  assert.equal(page.searchParams.get('client_id'), 'keita-client');
  assert.equal(page.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(connectorOfState(page.searchParams.get('state')!), c.id);
  assert.equal(connectorOfState(page.searchParams.get('state')!), null, 'a state works once');

  const r = await mcp.finishSignIn(c, 'good-code');
  assert.equal(r.status, 'ok', r.error);
  assert.deepEqual(r.tools.map((t) => t.name), ['search_pages']);
  assert.equal(mcp.publicConnector(c).signedIn, true);
  assert.ok(!JSON.stringify(c.oauth).includes(TOKEN), 'the token is sealed');
  assert.ok(!JSON.stringify(mcp.publicConnector(c)).includes(TOKEN));
  await mcp.disconnect(c.id);
});
