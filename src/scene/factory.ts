// Cria a cena de cada modo. Sem WebGL (PC muito antigo ou driver com problema), o 3D cai no Painel.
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
    console.error('[3D] não abriu, usando o Painel:', err);
    webglFailed = true;
    container.querySelectorAll('canvas, .labels-layer').forEach((el) => el.remove());
    return new PanelScene(container);
  }
}
