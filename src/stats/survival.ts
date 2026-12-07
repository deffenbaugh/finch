import { chi2Sf, normInv } from "./distributions";
import { invert } from "./linalg";

export interface SurvivalSubject {
  time: number;
  /** 1 = event (death), 0 = censored */
  event: 0 | 1;
}

export interface KMStep {
  time: number;
  survival: number;
  se: number;
  lower: number;
  upper: number;
  atRisk: number;
  events: number;
  censored: number;
}

export interface KaplanMeierResult {
  steps: KMStep[];
  /** Censoring times (for tick marks) with the survival value at that time. */
  censorTicks: Array<{ time: number; survival: number }>;
  median: number;
  n: number;
  events: number;
}

/**
 * Kaplan–Meier product-limit estimator with Greenwood standard errors and
 * asymmetrical (log-log transformed) 95% confidence limits.
 */
export function kaplanMeier(subjects: SurvivalSubject[], confidence = 0.95): KaplanMeierResult {
  const z = normInv(1 - (1 - confidence) / 2);
  const data = subjects.filter((s) => Number.isFinite(s.time)).sort((a, b) => a.time - b.time);
  const times = Array.from(new Set(data.map((s) => s.time))).sort((a, b) => a - b);
  let atRisk = data.length;
  let S = 1;
  let greenwood = 0;
  const steps: KMStep[] = [{ time: 0, survival: 1, se: 0, lower: 1, upper: 1, atRisk, events: 0, censored: 0 }];
  const censorTicks: Array<{ time: number; survival: number }> = [];
  let median = NaN;
  let halfAt = NaN; // survival is exactly 0.5 from this time: the median is midway to the next event
  for (const t of times) {
    const here = data.filter((s) => s.time === t);
    const d = here.filter((s) => s.event === 1).length;
    const c = here.length - d;
    if (d > 0) {
      S *= 1 - d / atRisk;
      if (atRisk - d > 0) greenwood += d / (atRisk * (atRisk - d));
      const se = S * Math.sqrt(greenwood);
      let lower = S;
      let upper = S;
      if (S > 0 && S < 1) {
        const logS = Math.log(S);
        const theta = Math.sqrt(greenwood) / Math.abs(logS);
        lower = Math.pow(S, Math.exp(z * theta));
        upper = Math.pow(S, Math.exp(-z * theta));
      } else if (S === 0) {
        lower = 0;
        upper = 0;
      }
      steps.push({ time: t, survival: S, se, lower, upper, atRisk, events: d, censored: c });
      if (Number.isNaN(median) && !Number.isNaN(halfAt)) median = (halfAt + t) / 2;
      else if (Number.isNaN(median) && Math.abs(S - 0.5) < 1e-12) halfAt = t;
      else if (Number.isNaN(median) && S < 0.5) median = t;
    } else if (c > 0) {
      const last = steps[steps.length - 1];
      steps.push({ ...last, time: t, atRisk, events: 0, censored: c });
    }
    for (let i = 0; i < c; i++) censorTicks.push({ time: t, survival: S });
    atRisk -= here.length;
  }
  if (Number.isNaN(median) && !Number.isNaN(halfAt)) median = halfAt;
  return { steps, censorTicks, median, n: data.length, events: data.filter((s) => s.event === 1).length };
}

export interface LogRankResult {
  chi2: number;
  df: number;
  p: number;
  observed: number[];
  expected: number[];
  /** Hazard ratio group 1 vs group 2 (logrank method), with 95% CI. */
  hazardRatio?: number;
  hazardRatioCI?: [number, number];
  /** Mantel–Haenszel hazard ratio (two groups) */
  hazardRatioMH?: number;
  hazardRatioMHCI?: [number, number];
  gehan?: { chi2: number; p: number };
}

/** Log-rank (Mantel–Cox) test comparing k survival curves. */
export function logRank(groups: SurvivalSubject[][], confidence = 0.95): LogRankResult {
  const k = groups.length;
  const all = groups.flatMap((g, gi) => g.filter((s) => Number.isFinite(s.time)).map((s) => ({ ...s, g: gi })));
  const times = Array.from(new Set(all.filter((s) => s.event === 1).map((s) => s.time))).sort((a, b) => a - b);
  const O = new Array(k).fill(0);
  const E = new Array(k).fill(0);
  const V: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  const Ow = new Array(k).fill(0);
  const Ew = new Array(k).fill(0);
  const Vw: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  for (const t of times) {
    const nAt = groups.map((_, gi) => all.filter((s) => s.g === gi && s.time >= t).length);
    const dAt = groups.map((_, gi) => all.filter((s) => s.g === gi && s.time === t && s.event === 1).length);
    const N = nAt.reduce((a, b) => a + b, 0);
    const D = dAt.reduce((a, b) => a + b, 0);
    if (N === 0) continue;
    for (let i = 0; i < k; i++) {
      const e = (D * nAt[i]) / N;
      O[i] += dAt[i];
      E[i] += e;
      Ow[i] += N * dAt[i];
      Ew[i] += N * e;
      for (let j = 0; j < k; j++) {
        const v = N > 1 ? ((D * (N - D)) / (N - 1)) * (nAt[i] / N) * ((i === j ? 1 : 0) - nAt[j] / N) : 0;
        V[i][j] += v;
        Vw[i][j] += N * N * v;
      }
    }
  }
  const quad = (Oa: number[], Ea: number[], Va: number[][]) => {
    // Drop the last group to obtain a full-rank (k-1)×(k-1) system
    const m = k - 1;
    const u = Array.from({ length: m }, (_, i) => Oa[i] - Ea[i]);
    const Vs = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j) => Va[i][j]));
    const inv = invert(Vs);
    if (!inv) return NaN;
    let q = 0;
    for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) q += u[i] * inv[i][j] * u[j];
    return q;
  };
  const chi2 = quad(O, E, V);
  const df = k - 1;
  const res: LogRankResult = { chi2, df, p: chi2Sf(chi2, df), observed: O, expected: E };
  const gw = quad(Ow, Ew, Vw);
  res.gehan = { chi2: gw, p: chi2Sf(gw, df) };
  if (k === 2) {
    const z = normInv(1 - (1 - confidence) / 2);
    const hr = O[0] / E[0] / (O[1] / E[1]);
    const se = Math.sqrt(1 / E[0] + 1 / E[1]);
    res.hazardRatio = hr;
    res.hazardRatioCI = [Math.exp(Math.log(hr) - z * se), Math.exp(Math.log(hr) + z * se)];
    // Mantel–Haenszel: HR = exp((O1 - E1)/V), CI = exp((O1-E1)/V ± z/sqrt(V))
    const v = V[0][0];
    const lmh = (O[0] - E[0]) / v;
    res.hazardRatioMH = Math.exp(lmh);
    res.hazardRatioMHCI = [Math.exp(lmh - z / Math.sqrt(v)), Math.exp(lmh + z / Math.sqrt(v))];
  }
  return res;
}
