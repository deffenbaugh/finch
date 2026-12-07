import { chi2Sf, logGamma, normInv } from "./distributions";

function logChoose(n: number, k: number): number {
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

export interface FisherResult {
  p: number;
  pOneSidedLess: number;
  pOneSidedGreater: number;
  oddsRatio: number;
  oddsRatioCI: [number, number];
  relativeRisk: number;
  relativeRiskCI: [number, number];
  /** True when a zero cell made us add 0.5 to every cell (Haldane) for the odds ratio and relative risk. */
  haldane?: boolean;
}

/**
 * Fisher's exact test for a 2×2 table [[a, b], [c, d]].
 * Two-sided P sums all tables as or less likely than observed (same
 * method as R, with a relative tolerance of 1e-7).
 */
export function fisherExact(table: [[number, number], [number, number]], confidence = 0.95): FisherResult {
  const [[a, b], [c, d]] = table;
  const r1 = a + b;
  const r2 = c + d;
  const c1 = a + c;
  const n = r1 + r2;
  const lo = Math.max(0, c1 - r2);
  const hi = Math.min(r1, c1);
  const logp = (x: number) => logChoose(r1, x) + logChoose(r2, c1 - x) - logChoose(n, c1);
  const probs: number[] = [];
  for (let x = lo; x <= hi; x++) probs.push(Math.exp(logp(x)));
  const pObs = Math.exp(logp(a));
  let two = 0;
  let less = 0;
  let greater = 0;
  for (let x = lo; x <= hi; x++) {
    const pr = probs[x - lo];
    if (pr <= pObs * (1 + 1e-7)) two += pr;
    if (x <= a) less += pr;
    if (x >= a) greater += pr;
  }
  const z = normInv(1 - (1 - confidence) / 2);
  // Odds ratio with Woolf (logit) CI; Haldane correction if any cell is zero
  const hz = a === 0 || b === 0 || c === 0 || d === 0 ? 0.5 : 0;
  const or = ((a + hz) * (d + hz)) / ((b + hz) * (c + hz));
  const seLogOr = Math.sqrt(1 / (a + hz) + 1 / (b + hz) + 1 / (c + hz) + 1 / (d + hz));
  // Relative risk (row 1 vs row 2 for outcome in column 1), Katz log CI.
  // With a zero cell the same Haldane correction as for the odds ratio is
  // applied (0.5 added to each cell, so 1 to each row total); otherwise the
  // CI would be [0, NaN] or [NaN, ∞]. The estimate is corrected likewise.
  const rr = (a + hz) / (r1 + 2 * hz) / ((c + hz) / (r2 + 2 * hz));
  const seLogRr = Math.sqrt(1 / (a + hz) - 1 / (r1 + 2 * hz) + 1 / (c + hz) - 1 / (r2 + 2 * hz));
  return {
    p: Math.min(1, two),
    pOneSidedLess: Math.min(1, less),
    pOneSidedGreater: Math.min(1, greater),
    oddsRatio: or,
    oddsRatioCI: [Math.exp(Math.log(or) - z * seLogOr), Math.exp(Math.log(or) + z * seLogOr)],
    relativeRisk: rr,
    relativeRiskCI: [Math.exp(Math.log(rr) - z * seLogRr), Math.exp(Math.log(rr) + z * seLogRr)],
    haldane: hz > 0,
  };
}

export interface ChiSquareResult {
  chi2: number;
  df: number;
  p: number;
  expected: number[][];
  yates: boolean;
}

/** Pearson chi-square test of independence for an R×C table. */
export function chiSquare(table: number[][], opts: { yates?: boolean } = {}): ChiSquareResult {
  const R = table.length;
  const C = table[0].length;
  const rowSums = table.map((r) => r.reduce((a, b) => a + b, 0));
  const colSums = Array.from({ length: C }, (_, j) => table.reduce((s, r) => s + r[j], 0));
  const n = rowSums.reduce((a, b) => a + b, 0);
  const yates = !!opts.yates && R === 2 && C === 2;
  let chi2 = 0;
  const expected = table.map((r, i) =>
    r.map((o, j) => {
      const e = (rowSums[i] * colSums[j]) / n;
      const dev = yates ? Math.max(0, Math.abs(o - e) - 0.5) : Math.abs(o - e);
      chi2 += (dev * dev) / e;
      return e;
    }),
  );
  const df = (R - 1) * (C - 1);
  return { chi2, df, p: chi2Sf(chi2, df), expected, yates };
}
