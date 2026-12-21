// Diagnostics for asking for help: version, system, AIs and the end of the log. Never includes keys or tokens.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOGS_DIR, PACKAGED, APP_DIR } from './paths.ts';

const LOG_LINES = 40;

export function appVersion(): string {
  if (process.env.KEITA_VERSION) return process.env.KEITA_VERSION;
  try { return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version ?? '?'; } catch { return '?'; }
}

/** Removes anything that looks like a key, a token or a path with the user name from the text. */
export function scrub(text: string): string {
  const user = os.userInfo().username;
  return text
    .replace(/\b(sk|gsk|pk|rk|xai|AIza)[-_A-Za-z0-9]{12,}/g, '[key removed]')
    .replace(/\b(Bearer|token|key|apikey|api_key|authorization)(["':=\s]+)[^\s"',]+/gi, '$1$2[removed]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[removed]')
    .split(user).join('<user>');
}

export function diagnostics(brains: unknown[], extra: Record<string, unknown>): string {
  let log = '';
  try { log = fs.readFileSync(path.join(LOGS_DIR, 'servidor.log'), 'utf8').split('\n').slice(-LOG_LINES).join('\n'); } catch { log = '(no log)'; }
  const body = {
    versao: appVersion(), instalado: PACKAGED, sistema: `${os.type()} ${os.release()} ${os.arch()}`,
    memoriaGB: Math.round(os.totalmem() / 1e9), node: process.versions.node, ias: brains, ...extra,
  };
  return scrub(`Keita Enterprise — diagnostics\n${JSON.stringify(body, null, 2)}\n\nEnd of log:\n${log}`);
}
