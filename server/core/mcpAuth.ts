// "Sign in" for hosted MCP connectors (Notion, Figma and any server that supports OAuth with dynamic client
// registration). Keita registers itself, opens the provider's sign-in page in the browser and receives the code
// on its own local address. Tokens are stored sealed (DPAPI on Windows), never in plain text.
import { randomBytes } from 'node:crypto';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { changed } from './store.ts';
import { seal, unseal } from './secrets.ts';

export const OAUTH_CALLBACK_PATH = '/api/connectors/oauth/callback';
export const redirectUrl = () => `http://localhost:${Number(process.env.PORT) || 5173}${OAUTH_CALLBACK_PATH}`;

/** state → connector id, while a sign-in is open (10 minutes). */
const pending = new Map<string, { connectorId: string; at: number }>();
export function connectorOfState(state: string): string | null {
  const p = pending.get(state);
  pending.delete(state);
  return p && Date.now() - p.at < 10 * 60_000 ? p.connectorId : null;
}

const readJson = (sealed?: string) => { if (!sealed) return undefined; try { return JSON.parse(unseal(sealed)); } catch { return undefined; } };

/** The connector's OAuth data, sealed, in c.oauth. */
export function oauthProvider(c: any): OAuthClientProvider {
  c.oauth ??= {};
  return {
    get redirectUrl() { return redirectUrl(); },
    get clientMetadata() {
      return { client_name: 'Keita Enterprise', redirect_uris: [redirectUrl()], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' };
    },
    state() {
      const s = randomBytes(16).toString('hex');
      pending.set(s, { connectorId: c.id, at: Date.now() });
      return s;
    },
    clientInformation: () => readJson(c.oauth.client),
    saveClientInformation: (info) => { c.oauth.client = seal(JSON.stringify(info)); changed(); },
    tokens: () => readJson(c.oauth.tokens),
    saveTokens: (tokens) => { c.oauth.tokens = seal(JSON.stringify(tokens)); delete c.oauth.pendingUrl; changed(); },
    redirectToAuthorization: (url) => { c.oauth.pendingUrl = url.toString(); changed(); },
    saveCodeVerifier: (v) => { c.oauth.verifier = seal(v); },
    codeVerifier: () => unseal(c.oauth.verifier ?? ''),
  };
}

/** Signs out: forgets the tokens (the registration stays, so signing in again is quick). */
export function forgetTokens(c: any) {
  if (!c.oauth) return;
  delete c.oauth.tokens;
  delete c.oauth.pendingUrl;
  changed();
}
