// Quota forecast: "at the current pace, runs out at X". Pure, so it can be tested without a real clock.

export interface ForecastInput {
  pct: number | null; // current window usage (0-100)
  inicio: number; // when the window started counting (ms)
  volta: number | null; // when the window renews (ms), if known
  agora?: number;
}

const MIN_ELAPSED_MS = 10 * 60000; // with less than 10 min of data, the pace says nothing yet
const MIN_PCT = 3;

/** Estimated moment the window hits 100%, or null (no data, already full, or it renews before that). */
export function forecastEnd({ pct, inicio: startAt, volta: returnsAt, agora: nowTs = Date.now() }: ForecastInput): number | null {
  if (pct == null || pct < MIN_PCT || pct >= 100) return null;
  const elapsed = nowTs - startAt;
  if (elapsed < MIN_ELAPSED_MS) return null;
  const endAt = nowTs + ((100 - pct) / pct) * elapsed;
  return returnsAt && endAt >= returnsAt ? null : Math.round(endAt);
}
