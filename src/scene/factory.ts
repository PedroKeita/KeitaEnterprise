// Creates each mode's scene. Without WebGL (very old PC or a broken driver), 3D falls back to the Panel.
import { Office } from './office.ts';
import { PixelScene } from '../pixel/pixelScene.ts';
import { PanelScene } from '../panel/panelScene.ts';
import type { SceneMode, SceneView } from '../app/views.ts';

export let webglFailed = false;

export function createScene(mode: SceneMode, container: HTMLElement): SceneView {
  if (mode === 'painel') return new PanelScene(container);
  if (mode === '2d') return new PixelScene(container);
  try {
    return new Office(container);
  } catch (err) {
    console.error('[3D] failed to open, using the Panel:', err);
    webglFailed = true;
    container.querySelectorAll('canvas, .labels-layer').forEach((el) => el.remove());
    return new PanelScene(container);
  }
}
