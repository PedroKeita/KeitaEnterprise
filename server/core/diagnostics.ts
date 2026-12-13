// Diagnóstico para pedir ajuda: versão, sistema, IAs e o fim do log. Nunca leva chaves nem tokens.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOGS_DIR, PACKAGED, APP_DIR } from './paths.ts';

const LOG_LINES = 40;

export function appVersion(): string {
  if (process.env.KEITA_VERSION) return process.env.KEITA_VERSION;
  try { return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version ?? '?'; } catch { return '?'; }
}

/** Tira do texto qualquer coisa com cara de chave, token ou caminho com o nome do usuário. */
export function scrub(text: string): string {
  const user = os.userInfo().username;
  return text
    .replace(/\b(sk|gsk|pk|rk|xai|AIza)[-_A-Za-z0-9]{12,}/g, '[chave removida]')
    .replace(/\b(Bearer|token|key|apikey|api_key|authorization)(["':=\s]+)[^\s"',]+/gi, '$1$2[removido]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[removido]')
    .split(user).join('<usuario>');
}

export function diagnostics(brains: unknown[], extra: Record<string, unknown>): string {
  let log = '';
  try { log = fs.readFileSync(path.join(LOGS_DIR, 'servidor.log'), 'utf8').split('\n').slice(-LOG_LINES).join('\n'); } catch { log = '(sem log)'; }
  const body = {
    versao: appVersion(), instalado: PACKAGED, sistema: `${os.type()} ${os.release()} ${os.arch()}`,
    memoriaGB: Math.round(os.totalmem() / 1e9), node: process.versions.node, ias: brains, ...extra,
  };
  return scrub(`Keita Enterprise — diagnóstico\n${JSON.stringify(body, null, 2)}\n\nFim do log:\n${log}`);
}
