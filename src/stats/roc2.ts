/**
 * ROC extras: DeLong comparison of two correlated (paired) or independent ROC
 * curves, the optimal cutoff by the Youden index, and the partial AUC.
 * Pure functions, no UI.
 */
import { normInv, normSf, tTwoTailed } from "./distributions";

export type RocDirection = "higher" | "lower";

interface Placements {
  auc: number;
  direction: RocDirection;
  /** One per patient (case): share of controls it beats. */
  v10: number[];
  /** One per control: share of patients that beat it. */
  v01: number[];
}

/**
 * AUC and DeLong placement values. Direction "higher": patients tend to have
 * higher values. When omitted it is chosen so that AUC ≥ 0.5 (as rocCurve).
 */
function placements(controls: ReadonlyArray<number>, patients: ReadonlyArray<number>, direction?: RocDirection): Placements {
  const psiH = (a: number, c: number) => (a > c ? 1 : a === c ? 0.5 : 0);
  const nA = patients.length;
  const nN = controls.length;
  let dir = direction;
  if (!dir) {
    let w = 0;
    for (const a of patients) for (const c of controls) w += psiH(a, c);
    dir = w / (nA * nN) >= 0.5 ? "higher" : "lower";
  }
  const psi = dir === "higher" ? psiH : (a: number, c: number) => psiH(c, a);
  const v10 = patients.map((a) => controls.reduce((s, c) => s + psi(a, c), 0) / nN);
  const v01 = controls.map((c) => patients.reduce((s, a) => s + psi(a, c), 0) / nA);
  const auc = v10.reduce((s, v) => s + v, 0) / nA;
  return { auc, direction: dir, v10, v01 };
}

const cov = (x: number[], y: number[]) => {
  const n = x.length;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let s = 0;
  for (let i = 0; i < n; i++) s += (x[i] - mx) * (y[i] - my);
  return s / (n - 1);
};

export interface RocComparisonResult {
  auc1: number;
  auc2: number;
  /** auc1 − auc2 with its DeLong CI. */
  difference: number;
  ci: [number, number];
  se: number;
  z: number;
  /** Two-sided P (normal for paired; Welch-type t with `df` for unpaired, as pROC). */
  p: number;
  /** Unpaired only: Welch-Satterthwaite degrees of freedom used for P. */
  df?: number;
  direction1: RocDirection;
  direction2: RocDirection;
  paired: boolean;
}

/**
 * DeLong test for two correlated ROC curves: two markers measured on the same
 * subjects (as pROC roc.test(method = "delong", paired = TRUE)).
 * `status[i]` is 1 for a patient (case), 0 for a control.
 */
export function rocComparePaired(
  marker1: ReadonlyArray<number>,
  marker2: ReadonlyArray<number>,
  status: ReadonlyArray<number>,
  opts: { direction1?: RocDirection; direction2?: RocDirection; confidence?: number } = {},
): RocComparisonResult {
  const ctl = (m: ReadonlyArray<number>) => m.filter((_, i) => !status[i]);
  const pat = (m: ReadonlyArray<number>) => m.filter((_, i) => !!status[i]);
  const a = placements(ctl(marker1), pat(marker1), opts.direction1);
  const b = placements(ctl(marker2), pat(marker2), opts.direction2);
  const nA = a.v10.length;
  const nN = a.v01.length;
  const v = (cov(a.v10, a.v10) + cov(b.v10, b.v10) - 2 * cov(a.v10, b.v10)) / nA + (cov(a.v01, a.v01) + cov(b.v01, b.v01) - 2 * cov(a.v01, b.v01)) / nN;
  return finish(a, b, Math.sqrt(v), true, opts.confidence ?? 0.95);
}

/**
 * DeLong test for two independent ROC curves (different subjects), as pROC
 * roc.test(method = "delong", paired = FALSE): D = (A1 − A2)/sqrt(V1 + V2), with P from
 * a t distribution with Welch-Satterthwaite df = (V1 + V2)² / (V1²/(n1 − 1) + V2²/(n2 − 1)),
 * n = total subjects per curve. The CI of the difference uses the normal quantile.
 */
export function rocCompareUnpaired(
  roc1: { controls: ReadonlyArray<number>; patients: ReadonlyArray<number>; direction?: RocDirection },
  roc2: { controls: ReadonlyArray<number>; patients: ReadonlyArray<number>; direction?: RocDirection },
  confidence = 0.95,
): RocComparisonResult {
  const a = placements(roc1.controls, roc1.patients, roc1.direction);
  const b = placements(roc2.controls, roc2.patients, roc2.direction);
  const varOf = (p: Placements) => cov(p.v10, p.v10) / p.v10.length + cov(p.v01, p.v01) / p.v01.length;
  const v1 = varOf(a);
  const v2 = varOf(b);
  const r = finish(a, b, Math.sqrt(v1 + v2), false, confidence);
  const n1 = roc1.controls.length + roc1.patients.length;
  const n2 = roc2.controls.length + roc2.patients.length;
  r.df = (v1 + v2) ** 2 / (v1 ** 2 / (n1 - 1) + v2 ** 2 / (n2 - 1));
  r.p = tTwoTailed(r.z, r.df);
  return r;
}

function finish(a: Placements, b: Placements, se: number, paired: boolean, confidence: number): RocComparisonResult {
  const d = a.auc - b.auc;
  const z = d / se;
  const q = normInv(1 - (1 - confidence) / 2);
  return { auc1: a.auc, auc2: b.auc, difference: d, ci: [d - q * se, d + q * se], se, z, p: 2 * normSf(Math.abs(z)), direction1: a.direction, direction2: b.direction, paired };
}

/** ROC operating points at every cutoff (midpoints between distinct values), plus the two ends. */
export function rocPoints(
  controls: ReadonlyArray<number>,
  patients: ReadonlyArray<number>,
  direction?: RocDirection,
): Array<{ cutoff: number; sensitivity: number; specificity: number }> {
  const dir = direction ?? placements(controls, patients).direction;
  const vals = [...new Set([...controls, ...patients])].sort((x, y) => x - y);
  const cuts = [-Infinity, ...vals.slice(0, -1).map((v, i) => (v + vals[i + 1]) / 2), Infinity];
  return cuts.map((c) => {
    const tp = dir === "higher" ? patients.filter((v) => v > c).length : patients.filter((v) => v < c).length;
    const tn = dir === "higher" ? controls.filter((v) => v < c).length : controls.filter((v) => v > c).length;
    return { cutoff: c, sensitivity: tp / patients.length, specificity: tn / controls.length };
  });
}

export interface YoudenCutoff {
  /** Classify as positive when value > cutoff ("higher") or < cutoff ("lower"). */
  cutoff: number;
  sensitivity: number;
  specificity: number;
  /** J = sensitivity + specificity − 1 */
  youden: number;
  direction: RocDirection;
  /** All cutoffs reaching the same maximum J (ties), in increasing order. */
  ties: number[];
}

/** Optimal cutoff maximizing the Youden index (as pROC coords(roc, "best", best.method = "youden")). */
export function youdenCutoff(controls: ReadonlyArray<number>, patients: ReadonlyArray<number>, direction?: RocDirection): YoudenCutoff {
  const dir = direction ?? placements(controls, patients).direction;
  const pts = rocPoints(controls, patients, dir).filter((p) => Number.isFinite(p.cutoff));
  let best = -Infinity;
  for (const p of pts) best = Math.max(best, p.sensitivity + p.specificity - 1);
  const winners = pts.filter((p) => Math.abs(p.sensitivity + p.specificity - 1 - best) < 1e-12);
  const w = winners[0];
  return { cutoff: w.cutoff, sensitivity: w.sensitivity, specificity: w.specificity, youden: best, direction: dir, ties: winners.map((p) => p.cutoff) };
}

export interface PartialAucResult {
  /** Uncorrected partial area over the specificity range. */
  pauc: number;
  /** McClish standardized partial AUC (0.5 = chance, 1 = perfect). */
  corrected: number;
  range: [number, number];
}

/**
 * Partial AUC over a specificity range [lo, hi] (e.g. [0.8, 1]), integrating the
 * empirical ROC curve with linear interpolation, as pROC auc(partial.auc = c(hi, lo),
 * partial.auc.focus = "specificity").
 */
export function partialAuc(controls: ReadonlyArray<number>, patients: ReadonlyArray<number>, specRange: [number, number], direction?: RocDirection): PartialAucResult {
  const [lo, hi] = specRange[0] <= specRange[1] ? specRange : [specRange[1], specRange[0]];
  // curve from specificity 0 to 1; at equal specificity keep the larger sensitivity first
  const pts = rocPoints(controls, patients, direction)
    .map((p) => ({ x: p.specificity, y: p.sensitivity }))
    .sort((a, b) => a.x - b.x || b.y - a.y);
  let area = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = pts[i];
    const q = pts[i + 1];
    if (q.x <= p.x) continue;
    const x0 = Math.max(p.x, lo);
    const x1 = Math.min(q.x, hi);
    if (x1 <= x0) continue;
    const yAt = (x: number) => p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x);
    area += ((yAt(x0) + yAt(x1)) / 2) * (x1 - x0);
  }
  const max = hi - lo;
  const min = ((1 - lo) ** 2 - (1 - hi) ** 2) / 2; // area under the chance diagonal sens = 1 − spec
  return { pauc: area, corrected: (1 + (area - min) / (max - min)) / 2, range: [lo, hi] };
}
