// Real Claude subscription usage (the same as /usage), read with the login Claude Code already stored on the PC.
// No API key. The token is never logged and never leaves this module; it only goes in the header to Anthropic.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { recordLimit } from './quota.ts';

const CREDENTIALS_FILE = path.join(os.homedir(), '.claude', '.credentials.json');
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const INTERVAL_MS = 3 * 60 * 1000;
const WINDOWS = ['five_hour', 'seven_day'] as const;

/** Converts the endpoint response into the format recordLimit understands (percentage already 0-100). */
export function usageWindows(j: any): Record<string, { used_percentage: number; resets_at: string | null }> | null {
  const outputText = {};
  for (const k of WINDOWS) {
    const w = j?.[k];
    const pct = w?.utilization_precise ?? w?.utilization;
    if (typeof pct === 'number' && Number.isFinite(pct)) outputText[k] = { used_percentage: pct, resets_at: w.resets_at ?? null };
  }
  return Object.keys(outputText).length ? outputText : null;
}

function readToken(): string | null {
  try {
    const c = JSON.parse(fs.readFileSync(CREDENTIALS_FILE, 'utf8'));
    const o = c?.claudeAiOauth;
    // expired token: Claude Code itself renews it when used; here we just wait
    return o?.accessToken && (!o.expiresAt || o.expiresAt > Date.now()) ? o.accessToken : null;
  } catch { return null; }
}

/**
 * After a 429 (too many requests) the next reading waits longer: Retry-After when given, else doubling
 * from 6 to 60 minutes (V2 / O7; Orca notes this endpoint throttles polling). Success resets it. Pure.
 */
export function nextBackoff(status: number, retryAfter: string | null, current: number): number {
  if (status !== 429) return 0;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(3600_000, seconds * 1000);
  return Math.min(3600_000, Math.max(6 * 60_000, current * 2));
}

let warned = false;
let backoffMs = 0, waitUntil = 0;
export async function refreshClaudeUsage(): Promise<boolean> {
  if (Date.now() < waitUntil) return false;
  const token = readToken();
  if (!token) return false;
  try {
    const r = await fetch(USAGE_URL, { headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20' }, signal: AbortSignal.timeout(10000) });
    backoffMs = nextBackoff(r.status, r.headers.get('retry-after'), backoffMs);
    waitUntil = backoffMs ? Date.now() + backoffMs : 0;
    if (!r.ok) throw new Error(`status ${r.status}${backoffMs ? `; next reading in ${Math.round(backoffMs / 60000)} min` : ''}`);
    const windowList = usageWindows(await r.json());
    if (!windowList) return false;
    recordLimit('claude', { rate_limit_info: windowList });
    return true;
  } catch (e) {
    if (!warned) { console.warn('[Claude usage] could not read real usage:', e.message); warned = true; }
    return false;
  }
}

export function startClaudeUsage() {
  refreshClaudeUsage();
  setInterval(refreshClaudeUsage, INTERVAL_MS).unref();
}
