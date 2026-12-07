/**
 * Survival extras: Kaplan-Meier table with a choice of confidence transform,
 * median survival with CI, pairwise and trend log-rank tests, weighted
 * log-rank tests (Gehan-Breslow-Wilcoxon, Tarone-Ware, Peto-Peto), ratio of
 * medians, number at risk, restricted mean survival time and the Cox
 * proportional-hazards test (scaled Schoenfeld residual score test).
 * Pure functions, no UI.
 */
import { chi2Sf, normInv } from "./distributions";
import { solve } from "./linalg";
import { logRank, type SurvivalSubject } from "./survival";
import { coxRegression } from "./coxroc";

/**
 * Transform for the pointwise CI of S(t):
 * - "log": S·exp(±z·se), R survfit's default conf.type;
 * - "log-log": S^exp(±z·se/log S), the transform used by Finch's Kaplan-Meier curves (kaplanMeier);
 * - "plain": S ± z·S·se.
 * se is the Greenwood standard error of log S.
 */
export type SurvConfType = "log" | "log-log" | "plain";

export interface KMRow {
  time: number;
  nRisk: number;
  nEvent: number;
  nCensor: number;
  surv: number;
  /** Greenwood standard error of log S (R survfit's std.err). */
  seLog: number;
  lower: number;
  upper: number;
}

const zOf = (confidence: number) => normInv(1 - (1 - confidence) / 2);

/** Kaplan-Meier table with one row per distinct time (events and censorings), as R survfit. */
export function kmTable(subjects: ReadonlyArray<SurvivalSubject>, confType: SurvConfType = "log-log", confidence = 0.95): KMRow[] {
  const z = zOf(confidence);
  const data = subjects.filter((s) => Number.isFinite(s.time)).sort((a, b) => a.time - b.time);
  const rows: KMRow[] = [];
  let atRisk = data.length;
  let S = 1;
  let gw = 0;
  let i = 0;
  while (i < data.length) {
    const t = data[i].time;
    let d = 0;
    let c = 0;
    while (i < data.length && data[i].time === t) {
      if (data[i].event === 1) d++;
      else c++;
      i++;
    }
    if (d > 0) {
      S *= 1 - d / atRisk;
      gw += atRisk - d > 0 ? d / (atRisk * (atRisk - d)) : Infinity;
    }
    const se = Math.sqrt(gw);
    let lower = NaN;
    let upper = NaN;
    if (S > 0) {
      if (se === 0) {
        lower = S;
        upper = S;
      } else if (confType === "log") {
        lower = S * Math.exp(-z * se);
        upper = Math.min(1, S * Math.exp(z * se));
      } else if (confType === "log-log") {
        if (S < 1) {
          const th = se / Math.abs(Math.log(S));
          lower = Math.pow(S, Math.exp(z * th));
          upper = Math.pow(S, Math.exp(-z * th));
        }
      } else {
        lower = Math.max(0, S - z * S * se);
        upper = Math.min(1, S + z * S * se);
      }
    }
    rows.push({ time: t, nRisk: atRisk, nEvent: d, nCensor: c, surv: S, seLog: se, lower, upper });
    atRisk -= d + c;
  }
  return rows;
}

/** First time a step curve drops below 0.5, averaging over an exact 0.5 plateau (as R print.survfit). */
function crossHalf(y: number[], x: number[]): number {
  const tol = Math.sqrt(Number.EPSILON);
  const keep = y.map((_, i) => i).filter((i) => !Number.isNaN(y[i]) && y[i] < 0.5 + tol);
  if (!keep.length) return NaN;
  const first = keep[0];
  if (Math.abs(y[first] - 0.5) < tol) {
    const lowerIdx = keep.find((i) => y[i] < y[first]);
    if (lowerIdx != null) return (x[first] + x[lowerIdx]) / 2;
  }
  return x[first];
}

export interface MedianSurvivalResult {
  /** NaN when survival never falls to 0.5 ("undefined"). */
  median: number;
  /** Brookmeyer-Crowley limits: times at which the CI bands cross 0.5; NaN when not reached. */
  lower: number;
  upper: number;
  confType: SurvConfType;
}

/**
 * Median survival with the Brookmeyer-Crowley CI, i.e. inverting the pointwise
 * CI of S(t) (as R print(survfit(...), conf.type = …)). Default transform:
 * "log-log", consistent with Finch's Kaplan-Meier bands; pass "log" to match R's default.
 */
export function medianSurvival(subjects: ReadonlyArray<SurvivalSubject>, opts: { confType?: SurvConfType; confidence?: number } = {}): MedianSurvivalResult {
  const confType = opts.confType ?? "log-log";
  const rows = kmTable(subjects, confType, opts.confidence ?? 0.95);
  const t = rows.map((r) => r.time);
  return {
    median: crossHalf(
      rows.map((r) => r.surv),
      t,
    ),
    lower: crossHalf(
      rows.map((r) => r.lower),
      t,
    ),
    upper: crossHalf(
      rows.map((r) => r.upper),
      t,
    ),
    confType,
  };
}

// ------------------------------------------------------------------ weighted log-rank family

/**
 * Weights for the k-sample log-rank family, applied at each event time:
 * - "logrank": 1 (Mantel-Cox);
 * - "gehan-breslow": number at risk N (Gehan-Breslow-Wilcoxon);
 * - "tarone-ware": sqrt(N);
 * - "peto-peto": pooled Kaplan-Meier S(t−) (R survdiff(rho = 1), Peto-Peto-Prentice);
 * - { rho }: S(t−)^rho (Fleming-Harrington G-rho, R survdiff(rho = …)).
 */
export type LogRankWeight = "logrank" | "gehan-breslow" | "tarone-ware" | "peto-peto" | { rho: number };

interface WeightedStats {
  O: number[];
  E: number[];
  /** Weighted observed − expected per group. */
  U: number[];
  V: number[][];
}

function weightedStats(groups: ReadonlyArray<ReadonlyArray<SurvivalSubject>>, weight: LogRankWeight): WeightedStats {
  const k = groups.length;
  const all = groups.flatMap((g, gi) => g.filter((s) => Number.isFinite(s.time)).map((s) => ({ time: s.time, event: s.event, g: gi })));
  all.sort((a, b) => a.time - b.time);
  const nAt = groups.map((_, gi) => all.filter((s) => s.g === gi).length);
  const O = new Array(k).fill(0);
  const E = new Array(k).fill(0);
  const U = new Array(k).fill(0);
  const V = Array.from({ length: k }, () => new Array(k).fill(0));
  let km = 1;
  let i = 0;
  while (i < all.length) {
    const t = all[i].time;
    const dAt = new Array(k).fill(0);
    const leaving = new Array(k).fill(0);
    while (i < all.length && all[i].time === t) {
      leaving[all[i].g]++;
      if (all[i].event === 1) dAt[all[i].g]++;
      i++;
    }
    const N = nAt.reduce((a, b) => a + b, 0);
    const D = dAt.reduce((a, b) => a + b, 0);
    if (D > 0) {
      const w =
        weight === "logrank" ? 1 : weight === "gehan-breslow" ? N : weight === "tarone-ware" ? Math.sqrt(N) : weight === "peto-peto" ? km : Math.pow(km, weight.rho);
      const vf = N > 1 ? (D * (N - D)) / (N - 1) : 0;
      for (let a = 0; a < k; a++) {
        const e = (D * nAt[a]) / N;
        O[a] += dAt[a];
        E[a] += e;
        U[a] += w * (dAt[a] - e);
        for (let b = 0; b < k; b++) V[a][b] += w * w * vf * (nAt[a] / N) * ((a === b ? 1 : 0) - nAt[b] / N);
      }
      km *= 1 - D / N;
    }
    for (let a = 0; a < k; a++) nAt[a] -= leaving[a];
  }
  return { O, E, U, V };
}

export interface WeightedLogRankResult {
  chi2: number;
  df: number;
  p: number;
  observed: number[];
  expected: number[];
  weight: LogRankWeight;
}

/** k-sample log-rank test with a choice of weights (see LogRankWeight). */
export function weightedLogRank(groups: ReadonlyArray<ReadonlyArray<SurvivalSubject>>, weight: LogRankWeight = "logrank"): WeightedLogRankResult {
  const k = groups.length;
  const { O, E, U, V } = weightedStats(groups, weight);
  const m = k - 1;
  const Vs = V.slice(0, m).map((r) => r.slice(0, m));
  const sol = solve(Vs, U.slice(0, m));
  const chi2 = sol ? sol.reduce((s, v, i) => s + v * U[i], 0) : NaN;
  return { chi2, df: m, p: chi2Sf(chi2, m), observed: O, expected: E, weight };
}

export interface LogRankTrendResult {
  chi2: number;
  df: 1;
  p: number;
  /** Σ score·(O − E): positive when groups with higher scores have more events than expected. */
  statistic: number;
  variance: number;
  scores: number[];
}

/**
 * Log-rank test for trend across ordered groups: U = Σ s_i (O_i − E_i),
 * χ² = U² / (sᵀ V s) with 1 df. Scores default to 1, 2, …, k.
 */
export function logRankTrend(groups: ReadonlyArray<ReadonlyArray<SurvivalSubject>>, scores?: number[], weight: LogRankWeight = "logrank"): LogRankTrendResult {
  const s = scores ?? groups.map((_, i) => i + 1);
  const { U, V } = weightedStats(groups, weight);
  const stat = U.reduce((a, u, i) => a + s[i] * u, 0);
  let variance = 0;
  for (let i = 0; i < s.length; i++) for (let j = 0; j < s.length; j++) variance += s[i] * V[i][j] * s[j];
  const chi2 = (stat * stat) / variance;
  return { chi2, df: 1, p: chi2Sf(chi2, 1), statistic: stat, variance, scores: s };
}

export interface PairwiseLogRankRow {
  i: number;
  j: number;
  labelI: string;
  labelJ: string;
  chi2: number;
  p: number;
  pAdjusted: number;
}

/** Holm (step-down Bonferroni) adjusted P values, as R p.adjust(method = "holm"). */
export function holmAdjust(p: number[]): number[] {
  const m = p.length;
  const idx = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
  const out = new Array<number>(m);
  let prev = 0;
  idx.forEach((i, k) => {
    prev = Math.max(prev, Math.min(1, (m - k) * p[i]));
    out[i] = prev;
  });
  return out;
}

/** Log-rank (or weighted) tests between every pair of groups, with Bonferroni or Holm adjustment. */
export function pairwiseLogRank(
  groups: ReadonlyArray<ReadonlyArray<SurvivalSubject>>,
  labels: string[] = [],
  opts: { adjust?: "bonferroni" | "holm" | "none"; weight?: LogRankWeight } = {},
): PairwiseLogRankRow[] {
  const rows: PairwiseLogRankRow[] = [];
  for (let i = 0; i < groups.length; i++)
    for (let j = i + 1; j < groups.length; j++) {
      const r = weightedLogRank([groups[i], groups[j]], opts.weight ?? "logrank");
      rows.push({ i, j, labelI: labels[i] ?? `Group ${i + 1}`, labelJ: labels[j] ?? `Group ${j + 1}`, chi2: r.chi2, p: r.p, pAdjusted: r.p });
    }
  const adj = opts.adjust ?? "holm";
  const ps = rows.map((r) => r.p);
  const pa = adj === "holm" ? holmAdjust(ps) : adj === "bonferroni" ? ps.map((p) => Math.min(1, p * ps.length)) : ps;
  rows.forEach((r, k) => (r.pAdjusted = pa[k]));
  return rows;
}

// ------------------------------------------------------------------ hazard ratio and ratio of medians

export interface HazardRatioResult {
  /** Group 1 vs group 2, log-rank (O/E) method; CI from se(log HR) = sqrt(1/E1 + 1/E2). */
  logRank: { hr: number; ci: [number, number] };
  /** Mantel-Haenszel method: exp((O1 − E1)/V), CI exp((O1 − E1)/V ± z/sqrt(V)). */
  mantelHaenszel: { hr: number; ci: [number, number] };
}

/** Hazard ratio of group 1 vs group 2 by the log-rank and Mantel-Haenszel methods (wraps logRank). */
export function hazardRatio(group1: SurvivalSubject[], group2: SurvivalSubject[], confidence = 0.95): HazardRatioResult {
  const r = logRank([group1, group2], confidence);
  return { logRank: { hr: r.hazardRatio!, ci: r.hazardRatioCI! }, mantelHaenszel: { hr: r.hazardRatioMH!, ci: r.hazardRatioMHCI! } };
}

export interface MedianRatioResult {
  median1: number;
  median2: number;
  /** median1 / median2 */
  ratio: number;
  /**
   * CI assuming exponential survival in each group: log ratio ± z·sqrt(1/d1 + 1/d2),
   * d = number of events. NaN when a median is undefined.
   */
  ci: [number, number];
}

/** Ratio of median survival times (group 1 / group 2) with an approximate CI. */
export function medianRatio(group1: SurvivalSubject[], group2: SurvivalSubject[], confidence = 0.95): MedianRatioResult {
  const m1 = medianSurvival(group1).median;
  const m2 = medianSurvival(group2).median;
  const d1 = group1.filter((s) => s.event === 1).length;
  const d2 = group2.filter((s) => s.event === 1).length;
  const ratio = m1 / m2;
  const se = Math.sqrt(1 / d1 + 1 / d2);
  const z = zOf(confidence);
  const ok = Number.isFinite(ratio) && ratio > 0 && d1 > 0 && d2 > 0;
  return { median1: m1, median2: m2, ratio, ci: ok ? [ratio * Math.exp(-z * se), ratio * Math.exp(z * se)] : [NaN, NaN] };
}

// ------------------------------------------------------------------ number at risk and RMST

/** Number at risk (time ≥ t) in each group at each requested time: result[group][timeIndex]. */
export function numberAtRisk(groups: ReadonlyArray<ReadonlyArray<SurvivalSubject>>, times: number[]): number[][] {
  return groups.map((g) => times.map((t) => g.filter((s) => Number.isFinite(s.time) && s.time >= t).length));
}

export interface RmstResult {
  tau: number;
  /** Area under the Kaplan-Meier curve from 0 to tau. */
  rmst: number;
  se: number;
  ci: [number, number];
}

/** Restricted mean survival time up to tau with its SE (as R print(survfit(...), rmean = tau)). */
export function restrictedMeanSurvival(subjects: ReadonlyArray<SurvivalSubject>, tau: number, confidence = 0.95): RmstResult {
  const rows = kmTable(subjects);
  const keep = rows.filter((r) => r.time <= tau);
  const tt = [...keep.map((r) => r.time), tau];
  const ss = [...keep.map((r) => r.surv), keep.length ? keep[keep.length - 1].surv : 1];
  const hh = [...keep.map((r) => (r.nRisk - r.nEvent === 0 ? 0 : r.nEvent / (r.nRisk * (r.nRisk - r.nEvent)))), 0];
  const n = tt.length;
  const rect: number[] = [];
  for (let i = 0; i < n; i++) rect.push((tt[i] - (i === 0 ? 0 : tt[i - 1])) * (i === 0 ? 1 : ss[i - 1]));
  const mean = rect.reduce((a, b) => a + b, 0);
  // varmean = Σ cumsum(rev(rect[-1]))² · rev(hh)[-1]
  const revRect = rect.slice(1).reverse();
  const revH = [...hh].reverse().slice(1);
  let cum = 0;
  let v = 0;
  for (let i = 0; i < revRect.length; i++) {
    cum += revRect[i];
    v += cum * cum * revH[i];
  }
  const se = Math.sqrt(v);
  const z = zOf(confidence);
  return { tau, rmst: mean, se, ci: [mean - z * se, mean + z * se] };
}

// ------------------------------------------------------------------ Cox proportional-hazards test

export interface CoxZphResult {
  /** One row per covariate, then "GLOBAL". */
  rows: Array<{ name: string; chi2: number; df: number; p: number }>;
  transform: "km" | "identity" | "rank" | "log";
}

/**
 * Test of the proportional-hazards assumption (as R cox.zph, survival ≥ 3.0):
 * a score test, at the fitted β and γ = 0, for adding the time-varying terms
 * x·g(t), where g is the transformed time centred on its mean over events.
 * Default transform "km": g(t) = 1 − S(t−) from the pooled Kaplan-Meier curve.
 * Efron ties, as coxRegression.
 */
export function coxZph(time: number[], event: number[], z: number[][], opts: { names?: string[]; transform?: CoxZphResult["transform"] } = {}): CoxZphResult {
  const transform = opts.transform ?? "km";
  const n = time.length;
  const p = z[0]?.length ?? 0;
  const beta = coxRegression(time, event, z).coef;
  // transformed times
  let tt: number[];
  if (transform === "identity") tt = [...time];
  else if (transform === "log") tt = time.map(Math.log);
  else if (transform === "rank") {
    const idx = time.map((_, i) => i).sort((a, b) => time[a] - time[b]);
    tt = new Array(n);
    for (let a = 0; a < n; ) {
      let b = a;
      while (b + 1 < n && time[idx[b + 1]] === time[idx[a]]) b++;
      for (let c = a; c <= b; c++) tt[idx[c]] = (a + b) / 2 + 1;
      a = b + 1;
    }
  } else {
    const rows = kmTable(time.map((t, i) => ({ time: t, event: event[i] ? 1 : 0 })));
    tt = time.map((t) => {
      let s = 1;
      for (const r of rows) {
        if (r.time < t) s = r.surv;
        else break;
      }
      return 1 - s;
    });
  }
  const evIdx = time.map((_, i) => i).filter((i) => event[i]);
  const gMean = evIdx.reduce((s, i) => s + tt[i], 0) / evIdx.length;
  const g = tt.map((v) => v - gMean);
  const risk = z.map((row) => Math.exp(row.reduce((s, v, j) => s + v * beta[j], 0)));
  const u = new Array(p).fill(0);
  const P2 = 2 * p;
  const imat = Array.from({ length: P2 }, () => new Array(P2).fill(0));
  const deathTimes = [...new Set(evIdx.map((i) => time[i]))].sort((a, b) => a - b);
  for (const t of deathTimes) {
    let S0 = 0;
    const S1 = new Array(p).fill(0);
    const S2 = Array.from({ length: p }, () => new Array(p).fill(0));
    let D0 = 0;
    const D1 = new Array(p).fill(0);
    const D2 = Array.from({ length: p }, () => new Array(p).fill(0));
    const Ut = new Array(p).fill(0);
    const deaths: number[] = [];
    for (let i = 0; i < n; i++) {
      if (time[i] < t) continue;
      const r = risk[i];
      const dead = time[i] === t && !!event[i];
      if (dead) deaths.push(i);
      S0 += r;
      if (dead) D0 += r;
      for (let a = 0; a < p; a++) {
        S1[a] += r * z[i][a];
        if (dead) {
          D1[a] += r * z[i][a];
          Ut[a] += z[i][a];
        }
        for (let b = 0; b < p; b++) {
          S2[a][b] += r * z[i][a] * z[i][b];
          if (dead) D2[a][b] += r * z[i][a] * z[i][b];
        }
      }
    }
    const d = deaths.length;
    const It = Array.from({ length: p }, () => new Array(p).fill(0));
    for (let l = 0; l < d; l++) {
      const f = l / d;
      const s0 = S0 - f * D0;
      const s1 = S1.map((v, a) => v - f * D1[a]);
      for (let a = 0; a < p; a++) {
        Ut[a] -= s1[a] / s0;
        for (let b = 0; b < p; b++) It[a][b] += (S2[a][b] - f * D2[a][b]) / s0 - (s1[a] * s1[b]) / (s0 * s0);
      }
    }
    const gt = g[deaths[0]];
    for (let a = 0; a < p; a++) {
      u[a] += gt * Ut[a];
      for (let b = 0; b < p; b++) {
        imat[a][b] += It[a][b];
        imat[a][b + p] += gt * It[a][b];
        imat[a + p][b] += gt * It[a][b];
        imat[a + p][b + p] += gt * gt * It[a][b];
      }
    }
  }
  const quad = (idx: number[], uv: number[]) => {
    const M = idx.map((a) => idx.map((b) => imat[a][b]));
    const sol = solve(M, uv);
    return sol ? sol.reduce((s, v, i) => s + v * uv[i], 0) : NaN;
  };
  const rows: CoxZphResult["rows"] = [];
  const base = Array.from({ length: p }, (_, i) => i);
  for (let k = 0; k < p; k++) {
    const chi2 = quad([...base, p + k], [...new Array(p).fill(0), u[k]]);
    rows.push({ name: opts.names?.[k] ?? `X${k + 1}`, chi2, df: 1, p: chi2Sf(chi2, 1) });
  }
  const all = Array.from({ length: P2 }, (_, i) => i);
  const gchi = quad(all, [...new Array(p).fill(0), ...u]);
  rows.push({ name: "GLOBAL", chi2: gchi, df: p, p: chi2Sf(gchi, p) });
  return { rows, transform };
}

