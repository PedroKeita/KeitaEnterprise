import { $, api, escape } from '../ui/util.ts';
import { ctx } from './ctx.ts';
import { renderSimulationBand } from '../screens/simulation.ts';

export async function loadModels() {
  ctx.models = await api('/models');
  const { ollama, gemini } = ctx.models.providers;
  const badge = $('#mode-badge');
  // indicator for the subscription brains: Claude, Copilot and Antigravity (green = connected, yellow = out of quota, gray = off)
  const ic = { ok: 'ok', sem_cota: 'sem-cota', desligado: 'desligado' };
  const missing = (t) => { const h = Math.max(0, Math.round((t - Date.now()) / 3600000)); return h >= 24 ? `${Math.round(h / 24)}d` : `${h}h`; };
  const cb = ctx.models.cerebros ?? [];
  badge.innerHTML = cb.map((c) => `<span class="estado ${ic[c.estado] ?? 'desligado'}"><span class="bolinha" aria-hidden="true"></span>${escape(c.nome)}${c.estado === 'sem_cota' ? ` (volta ${missing(c.volta)})` : ''}</span>`).join('');
  badge.className = 'badge ' + (cb.some((c) => c.estado === 'ok') ? 'live' : 'mock');
  badge.title = cb.map((c) => `${c.nome}: ${c.estado === 'ok' ? `connected${c.versao ? ` (${c.versao})` : ''}${c.chamadas ? ` · ${c.chamadas} tasks ok since it opened` : ''}`
    : c.estado === 'sem_cota' ? `out of quota, back ${new Date(c.volta).toLocaleString('en-US')}` : 'not installed or not logged in'}${c.ultimoErro && c.estado === 'ok' ? `\n   last error: ${c.ultimoErro}` : ''}`).join('\n') +
    `\n\nLocal (Ollama): ${ollama.online ? 'on' : 'off'} · Gemini API: ${gemini.configured ? 'configured' : 'no key'}`;
  renderSimulationBand();
}

export const modelSelect = (current = '', name = 'model', auto = 'Automatic') => {
  const groups: Record<string, any[]> = {};
  for (const o of ctx.models.options) (groups[o.group ?? ''] ??= []).push(o);
  const opt = (o) => `<option value="${escape(o.id)}" ${o.id === current ? 'selected' : ''}>${escape(o.id ? o.label : auto)}</option>`;
  const known = ctx.models.options.some((o) => o.id === current);
  return `<select name="${name}">${!known && current ? `<option value="${escape(current)}" selected>${escape(current)} (unavailable)</option>` : ''}${
    Object.entries(groups).map(([g, os]) => (g ? `<optgroup label="${g}">${os.map(opt).join('')}</optgroup>` : os.map(opt).join(''))).join('')}</select>`;
};

// ---------- utilidades ----------
export const modeLabel = (t) => (t?.modo === 'prazo' ? ' · local AI queue (free)' : t?.modo === 'urgente' ? ' · urgent' : '');
