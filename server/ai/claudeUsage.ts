// Uso real da assinatura do Claude (o mesmo do /usage), lido com o login que o Claude Code já guardou no PC.
// Sem chave de API. O token nunca é logado nem sai deste módulo; só vai no cabeçalho para a Anthropic.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registrarLimite } from './quota.ts';

const CREDENCIAIS = path.join(os.homedir(), '.claude', '.credentials.json');
const URL_USO = 'https://api.anthropic.com/api/oauth/usage';
const INTERVALO_MS = 3 * 60 * 1000;
const JANELAS = ['five_hour', 'seven_day'] as const;

/** Converte a resposta do endpoint no formato que registrarLimite entende (porcentagem já em 0–100). */
export function janelasDoUso(j: any): Record<string, { used_percentage: number; resets_at: string | null }> | null {
  const saida = {};
  for (const k of JANELAS) {
    const w = j?.[k];
    const pct = w?.utilization_precise ?? w?.utilization;
    if (typeof pct === 'number' && Number.isFinite(pct)) saida[k] = { used_percentage: pct, resets_at: w.resets_at ?? null };
  }
  return Object.keys(saida).length ? saida : null;
}

function lerToken(): string | null {
  try {
    const c = JSON.parse(fs.readFileSync(CREDENCIAIS, 'utf8'));
    const o = c?.claudeAiOauth;
    // token vencido: o próprio Claude Code renova quando for usado; aqui só espera
    return o?.accessToken && (!o.expiresAt || o.expiresAt > Date.now()) ? o.accessToken : null;
  } catch { return null; }
}

let avisou = false;
export async function atualizarUsoClaude(): Promise<boolean> {
  const token = lerToken();
  if (!token) return false;
  try {
    const r = await fetch(URL_USO, { headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`status ${r.status}`);
    const janelas = janelasDoUso(await r.json());
    if (!janelas) return false;
    registrarLimite('claude', { rate_limit_info: janelas });
    return true;
  } catch (e) {
    if (!avisou) { console.warn('[uso do Claude] não deu para ler o uso real:', e.message); avisou = true; }
    return false;
  }
}

export function iniciarUsoClaude() {
  atualizarUsoClaude();
  setInterval(atualizarUsoClaude, INTERVALO_MS).unref();
}
