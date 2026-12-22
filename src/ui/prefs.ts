import type { SceneMode } from '../app/views.ts';
import { HAIR_STYLES, type HairStyle } from '../pixel/sprites.ts';

// Accessibility and performance preferences (kept on this computer, not on the server).
export interface Prefs { fontScale: number; contrast: boolean; reduceMotion: boolean; lowPower: boolean; sceneMode: SceneMode; singleKeys: boolean; pixelSize: 16 | 32; avatar: Avatar }

/** Your character in the playable 2D mode. */
export interface Avatar { name: string; skin: string; hair: HairStyle; hairColor: string; shirt: string; pants: string }
export const DEFAULT_AVATAR: Avatar = { name: '', skin: '#e8b48f', hair: 'curto', hairColor: '#2b1d16', shirt: '#6366f1', pants: '#334155' };
const COLOR = /^#[0-9a-f]{6}$/i;

/** Accepts only what the character editor produces (localStorage may be stale or tampered with). */
export function cleanAvatar(a: any): Avatar {
  const d = DEFAULT_AVATAR;
  const color = (v, def) => (typeof v === 'string' && COLOR.test(v) ? v : def);
  return {
    name: typeof a?.name === 'string' ? a.name.trim().slice(0, 24) : '',
    skin: color(a?.skin, d.skin),
    hair: HAIR_STYLES.includes(a?.hair) ? a.hair : d.hair,
    hairColor: color(a?.hairColor, d.hairColor),
    shirt: color(a?.shirt, d.shirt),
    pants: color(a?.pants, d.pants),
  };
}

const KEY = 'keita-prefs';
export const FONT_SCALES = [1, 1.15, 1.3];

export function loadPrefs(): Prefs {
  const sysMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const base: Prefs = { fontScale: 1, contrast: false, reduceMotion: sysMotion, lowPower: false, sceneMode: '3d', singleKeys: true, pixelSize: 16, avatar: DEFAULT_AVATAR };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const merged = { ...base, ...saved };
    const sceneMode = ['3d', '2d', 'painel'].includes(merged.sceneMode) ? merged.sceneMode : '3d';
    return { ...merged, sceneMode, pixelSize: merged.pixelSize === 32 ? 32 : 16, avatar: cleanAvatar(merged.avatar), fontScale: FONT_SCALES.includes(merged.fontScale) ? merged.fontScale : 1 };
  } catch { return base; }
}

export function savePrefs(p: Prefs) {
  localStorage.setItem(KEY, JSON.stringify(p));
}

/** Applies to the document: font size, high contrast and less animation. */
export function applyPrefs(p: Prefs) {
  const html = document.documentElement;
  html.style.setProperty('--ui-zoom', String(p.fontScale));
  html.classList.toggle('alto-contraste', p.contrast);
  html.classList.toggle('menos-movimento', p.reduceMotion);
}

export const prefsFields = (p: Prefs) => `
  <label class="f" for="pref-font">Font size</label>
  <select id="pref-font" name="fontScale">${FONT_SCALES.map((v, i) => `<option value="${v}" ${v === p.fontScale ? 'selected' : ''}>${['Normal', 'Large', 'Larger'][i]}</option>`).join('')}</select>
  <label class="check"><input type="checkbox" name="contrast" ${p.contrast ? 'checked' : ''}> High contrast</label>
  <label class="check"><input type="checkbox" name="reduceMotion" ${p.reduceMotion ? 'checked' : ''}> Reduce motion (camera and animations)</label>
  <label class="check"><input type="checkbox" name="lowPower" ${p.lowPower ? 'checked' : ''}> Low-end PC mode (lighter 3D: no shadows and less sharpness)</label>
  <label class="check"><input type="checkbox" name="singleKeys" ${p.singleKeys ? 'checked' : ''}> Single-key shortcuts (like <kbd>?</kbd>). Turn off if you use dictation or a screen reader</label>
  <label class="f" for="pref-pixel">2D characters</label>
  <select id="pref-pixel" name="pixelSize"><option value="16" ${p.pixelSize === 16 ? 'selected' : ''}>16×16 (classic)</option><option value="32" ${p.pixelSize === 32 ? 'selected' : ''}>32×32 (more detail)</option></select>`;

export const prefsFromForm = (f: FormData, prev: Prefs): Prefs => ({
  ...prev,
  pixelSize: f.get('pixelSize') === '32' ? 32 : 16,
  fontScale: Number(f.get('fontScale')) || 1,
  contrast: f.get('contrast') === 'on',
  reduceMotion: f.get('reduceMotion') === 'on',
  lowPower: f.get('lowPower') === 'on',
  singleKeys: f.get('singleKeys') === 'on',
});
