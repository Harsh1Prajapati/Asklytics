/** Small statistics used by the answers. Each one is tested on its own. */

export const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / (v.length || 1);

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2 : 0;
}

export function correlation(x: number[], y: number[]): number {
  const [mx, my] = [mean(x), mean(y)];
  let top = 0, a = 0, b = 0;
  for (let i = 0; i < x.length; i++) {
    top += (x[i] - mx) * (y[i] - my);
    a += (x[i] - mx) ** 2;
    b += (y[i] - my) ** 2;
  }
  return a && b ? top / Math.sqrt(a * b) : 0;
}

/** Distance from the median in robust units, so one huge value cannot hide another. */
export function robustScores(values: number[]): number[] {
  const middle = median(values);
  const spread = median(values.map((v) => Math.abs(v - middle))) * 1.4826 || mean(values.map((v) => Math.abs(v - middle))) * 1.2533;
  return values.map((v) => (spread ? (v - middle) / spread : 0));
}

type Model = (history: number[], ahead: number) => number;

const linear: Model = (h, ahead) => {
  const middle = (h.length - 1) / 2;
  const m = mean(h);
  const slope = h.reduce((s, v, i) => s + (i - middle) * (v - m), 0) / (h.reduce((s, _, i) => s + (i - middle) ** 2, 0) || 1);
  return m + slope * (h.length - 1 + ahead - middle);
};

/** Holt's method with damping: recent periods count more, and the trend slowly flattens. */
const damped: Model = (h, ahead) => {
  let level = h[0];
  let trend = h.length > 1 ? h[1] - h[0] : 0;
  for (const v of h.slice(1)) {
    const last = level;
    level = 0.5 * v + 0.5 * (level + 0.9 * trend);
    trend = 0.3 * (level - last) + 0.7 * 0.9 * trend;
  }
  let sum = 0;
  for (let i = 1; i <= ahead; i++) sum += 0.9 ** i;
  return level + trend * sum;
};

/** The same period last year, moved by how much this year is above or below last year. */
const seasonal = (length: number): Model => (h, ahead) => {
  const recent = mean(h.slice(-length));
  const before = mean(h.slice(-2 * length, -length));
  const step = Math.ceil(ahead / length);
  return h[h.length - length * step + ahead - 1] * (before ? recent / before : 1) ** step;
};

export interface Forecast { values: number[]; low: number[]; high: number[]; method: string; error: number | null; tested: number }

/** Tries each method on the latest known periods and keeps the one that was closest. */
export function forecast(history: number[], ahead: number, season: number): Forecast {
  const models: Array<[string, Model, number]> = [["straight-line trend", linear, 3], ["damped trend", damped, 4]];
  if (season > 1) models.push(["same period last year, adjusted for growth", seasonal(season), season * 2]);
  const tests = Math.min(season > 1 ? 6 : 3, Math.floor(history.length / 3));
  const scored = models
    .filter(([, , need]) => history.length >= need)
    .map(([name, model, need]) => {
      const misses: number[] = [];
      for (let i = history.length - tests; i < history.length; i++) if (i >= need) misses.push(history[i] - model(history.slice(0, i), 1));
      const share = misses.map((m, i) => Math.abs(m / (history[history.length - misses.length + i] || 1)));
      return { name, model, misses, error: misses.length ? mean(share) : null };
    });
  const best = scored.filter((s) => s.error !== null).sort((a, b) => a.error! - b.error!)[0] ?? scored[0];
  const values = Array.from({ length: ahead }, (_, i) => best.model(history, i + 1));
  const typical = best.misses.length ? Math.sqrt(mean(best.misses.map((m) => m * m))) : 0;
  const floor = history.every((v) => v >= 0) ? 0 : -Infinity;
  return {
    values: values.map((v) => Math.max(floor, v)),
    low: values.map((v, i) => Math.max(floor, v - 1.28 * typical * Math.sqrt(i + 1))),
    high: values.map((v, i) => v + 1.28 * typical * Math.sqrt(i + 1)),
    method: best.name, error: best.error === null ? null : best.error * 100, tested: best.misses.length,
  };
}
