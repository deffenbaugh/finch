/**
 * Cox proportional hazards regression (Efron ties, as R's coxph default)
 * and ROC curve analysis (AUC with Hanley-McNeil standard error).
 */
import { chi2Sf, normInv, normSf } from "./distributions";
import { invert, type Matrix } from "./linalg";

export interface CoxResult {
  coef: number[];
  se: number[];
  hr: number[];
  hrCI: Array<[number, number]>;
  z: number[];
  p: number[];
  logLik: number;
  logLik0: number;
  lr: { chi2: number; df: number; p: number };
  wald: { chi2: number; df: number; p: number };
  score: { chi2: number; df: number; p: number };
  n: number;
  events: number;
  converged: boolean;
}

/** Fit a Cox model: time, event (1/0), covariates z[i][j]. */
export function coxRegression(time: number[], event: number[], z: number[][]): CoxResult {
  const n = time.length;
  const p = z[0]?.length ?? 0;
  const order = time.map((_, i) => i).sort((a, b) => time[b] - time[a]); // descending: risk sets accumulate
  const evalAt = (beta: number[]) => {
    let ll = 0;
    const U = new Array(p).fill(0);
    const I: Matrix = Array.from({ length: p }, () => new Array(p).fill(0));
    let S0 = 0;
    const S1 = new Array(p).fill(0);
    const S2: Matrix = Array.from({ length: p }, () => new Array(p).fill(0));
    let k = 0;
    while (k < n) {
      const t = time[order[k]];
      // add everyone with this time to the risk set; collect deaths
      const deaths: number[] = [];
      let j = k;
      while (j < n && time[order[j]] === t) {
        const i = order[j];
        const eta = z[i].reduce((a, v, c) => a + v * beta[c], 0);
        const r = Math.exp(eta);
        S0 += r;
        for (let a = 0; a < p; a++) {
          S1[a] += r * z[i][a];
          for (let b = 0; b < p; b++) S2[a][b] += r * z[i][a] * z[i][b];
        }
        if (event[i]) deaths.push(i);
        j++;
      }
      const d = deaths.length;
      if (d > 0) {
        let D0 = 0;
        const D1 = new Array(p).fill(0);
        const D2: Matrix = Array.from({ length: p }, () => new Array(p).fill(0));
        for (const i of deaths) {
          const eta = z[i].reduce((a, v, c) => a + v * beta[c], 0);
          const r = Math.exp(eta);
          ll += eta;
          D0 += r;
          for (let a = 0; a < p; a++) {
            U[a] += z[i][a];
            D1[a] += r * z[i][a];
            for (let b = 0; b < p; b++) D2[a][b] += r * z[i][a] * z[i][b];
          }
        }
        for (let l = 0; l < d; l++) {
          const f = l / d;
          const s0 = S0 - f * D0;
          const s1 = S1.map((v, a) => v - f * D1[a]);
          ll -= Math.log(s0);
          for (let a = 0; a < p; a++) {
            U[a] -= s1[a] / s0;
            for (let b = 0; b < p; b++) I[a][b] += (S2[a][b] - f * D2[a][b]) / s0 - (s1[a] * s1[b]) / (s0 * s0);
          }
        }
      }
      k = j;
    }
    return { ll, U, I };
  };
  let beta = new Array(p).fill(0);
  const e0 = evalAt(beta);
  let cur = e0;
  let converged = false;
  for (let it = 0; it < 50; it++) {
    const Iinv = invert(cur.I);
    if (!Iinv) break;
    const step = Iinv.map((r) => r.reduce((a, v, c) => a + v * cur.U[c], 0));
    let next = beta.map((b, i) => b + step[i]);
    let e = evalAt(next);
    let halve = 0;
    while (!(e.ll >= cur.ll - 1e-10) && halve < 20) {
      next = beta.map((b, i) => b + step[i] / 2 ** (halve + 1));
      e = evalAt(next);
      halve++;
    }
    const done = Math.abs(e.ll - cur.ll) < 1e-10 * (1 + Math.abs(cur.ll));
    beta = next;
    cur = e;
    if (done) {
      converged = true;
      break;
    }
  }
  const V = invert(cur.I) ?? cur.I.map((r) => r.map(() => NaN));
  const se = beta.map((_, i) => Math.sqrt(V[i][i]));
  const z975 = normInv(0.975);
  const I0inv = invert(e0.I);
  const score = I0inv ? e0.U.reduce((a, u, i) => a + u * I0inv[i].reduce((s, v, j) => s + v * e0.U[j], 0), 0) : NaN;
  const wald = beta.reduce((a, b, i) => a + b * cur.I[i].reduce((s, v, j) => s + v * beta[j], 0), 0);
  const lr = 2 * (cur.ll - e0.ll);
  return {
    coef: beta,
    se,
    hr: beta.map(Math.exp),
    hrCI: beta.map((b, i) => [Math.exp(b - z975 * se[i]), Math.exp(b + z975 * se[i])] as [number, number]),
    z: beta.map((b, i) => b / se[i]),
    p: beta.map((b, i) => 2 * normSf(Math.abs(b / se[i]))),
    logLik: cur.ll,
    logLik0: e0.ll,
    lr: { chi2: lr, df: p, p: chi2Sf(lr, p) },
    wald: { chi2: wald, df: p, p: chi2Sf(wald, p) },
    score: { chi2: score, df: p, p: chi2Sf(score, p) },
    n,
    events: event.filter(Boolean).length,
    converged,
  };
}

// ------------------------------------------------------------------ ROC

export interface RocPoint {
  cutoff: number;
  sensitivity: number;
  specificity: number;
  sensCI: [number, number];
  specCI: [number, number];
  lr: number;
}

export interface RocResult {
  auc: number;
  se: number;
  ci: [number, number];
  p: number;
  /** "higher" when patients have higher values than controls. */
  direction: "higher" | "lower";
  points: RocPoint[];
  nControls: number;
  nPatients: number;
}

function wilson(k: number, n: number): [number, number] {
  if (n === 0) return [NaN, NaN];
  const z = normInv(0.975);
  const ph = k / n;
  const den = 1 + (z * z) / n;
  const c = (ph + (z * z) / (2 * n)) / den;
  const h = (z * Math.sqrt((ph * (1 - ph)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

export function rocCurve(controls: number[], patients: number[]): RocResult {
  const nN = controls.length;
  const nA = patients.length;
  let wins = 0;
  for (const a of patients) for (const c of controls) wins += a > c ? 1 : a === c ? 0.5 : 0;
  let auc = wins / (nA * nN);
  const direction: "higher" | "lower" = auc >= 0.5 ? "higher" : "lower";
  if (direction === "lower") auc = 1 - auc;
  const q1 = auc / (2 - auc);
  const q2 = (2 * auc * auc) / (1 + auc);
  const se = Math.sqrt((auc * (1 - auc) + (nA - 1) * (q1 - auc * auc) + (nN - 1) * (q2 - auc * auc)) / (nA * nN));
  const z = normInv(0.975);
  const p = 2 * normSf(Math.abs(auc - 0.5) / se);
  const vals = [...new Set([...controls, ...patients])].sort((a, b) => a - b);
  const cuts = vals.slice(0, -1).map((v, i) => (v + vals[i + 1]) / 2);
  const points: RocPoint[] = cuts.map((c) => {
    const tp = direction === "higher" ? patients.filter((v) => v > c).length : patients.filter((v) => v < c).length;
    const tn = direction === "higher" ? controls.filter((v) => v < c).length : controls.filter((v) => v > c).length;
    const sens = tp / nA;
    const spec = tn / nN;
    return { cutoff: c, sensitivity: sens, specificity: spec, sensCI: wilson(tp, nA), specCI: wilson(tn, nN), lr: spec < 1 ? sens / (1 - spec) : Infinity };
  });
  return { auc, se, ci: [Math.max(0, auc - z * se), Math.min(1, auc + z * se)], p, direction, points, nControls: nN, nPatients: nA };
}
