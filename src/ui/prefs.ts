import type { SceneMode } from '../app/views.ts';

// Preferências de acessibilidade e desempenho (ficam neste computador, não no servidor).
export interface Prefs { fontScale: number; contrast: boolean; reduceMotion: boolean; lowPower: boolean; sceneMode: SceneMode; singleKeys: boolean }

const KEY = 'keita-prefs';
const FONT_SCALES = [1, 1.15, 1.3];

export function loadPrefs(): Prefs {
  const sysMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const base: Prefs = { fontScale: 1, contrast: false, reduceMotion: sysMotion, lowPower: false, sceneMode: '3d', singleKeys: true };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const merged = { ...base, ...saved };
    const sceneMode = ['3d', '2d', 'painel'].includes(merged.sceneMode) ? merged.sceneMode : '3d';
    return { ...merged, sceneMode, fontScale: FONT_SCALES.includes(merged.fontScale) ? merged.fontScale : 1 };
  } catch { return base; }
}

export function savePrefs(p: Prefs) {
  localStorage.setItem(KEY, JSON.stringify(p));
}

/** Aplica no documento: tamanho da letra, alto contraste e menos animação. */
export function applyPrefs(p: Prefs) {
  const html = document.documentElement;
  html.style.setProperty('--ui-zoom', String(p.fontScale));
  html.classList.toggle('alto-contraste', p.contrast);
  html.classList.toggle('menos-movimento', p.reduceMotion);
}

export const prefsFields = (p: Prefs) => `
  <label class="f" for="pref-font">Tamanho da letra</label>
  <select id="pref-font" name="fontScale">${FONT_SCALES.map((v, i) => `<option value="${v}" ${v === p.fontScale ? 'selected' : ''}>${['Normal', 'Grande', 'Maior'][i]}</option>`).join('')}</select>
  <label class="check"><input type="checkbox" name="contrast" ${p.contrast ? 'checked' : ''}> Alto contraste</label>
  <label class="check"><input type="checkbox" name="reduceMotion" ${p.reduceMotion ? 'checked' : ''}> Menos movimento (câmera e animações)</label>
  <label class="check"><input type="checkbox" name="lowPower" ${p.lowPower ? 'checked' : ''}> Modo PC fraco (3D mais leve: sem sombras e menos nitidez)</label>
  <label class="check"><input type="checkbox" name="singleKeys" ${p.singleKeys ? 'checked' : ''}> Atalhos de uma tecla só (como <kbd>?</kbd>). Desligue se usa ditado ou leitor de tela</label>`;

export const prefsFromForm = (f: FormData, sceneMode: SceneMode): Prefs => ({
  sceneMode,
  fontScale: Number(f.get('fontScale')) || 1,
  contrast: f.get('contrast') === 'on',
  reduceMotion: f.get('reduceMotion') === 'on',
  lowPower: f.get('lowPower') === 'on',
  singleKeys: f.get('singleKeys') === 'on',
});
