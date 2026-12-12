// Previsão de cota: "no ritmo atual, acaba em X". Puro, para testar sem relógio real.

export interface ForecastInput {
  pct: number | null; // uso atual da janela (0–100)
  inicio: number; // quando a janela começou a contar (ms)
  volta: number | null; // quando a janela renova (ms), se souber
  agora?: number;
}

const MIN_ELAPSED_MS = 10 * 60000; // com menos de 10 min de dado, o ritmo ainda não diz nada
const MIN_PCT = 3;

/** Momento estimado em que a janela chega a 100%, ou null (sem dado, já cheia ou só renova antes disso). */
export function forecastEnd({ pct, inicio: startAt, volta: returnsAt, agora: nowTs = Date.now() }: ForecastInput): number | null {
  if (pct == null || pct < MIN_PCT || pct >= 100) return null;
  const elapsed = nowTs - startAt;
  if (elapsed < MIN_ELAPSED_MS) return null;
  const endAt = nowTs + ((100 - pct) / pct) * elapsed;
  return returnsAt && endAt >= returnsAt ? null : Math.round(endAt);
}
