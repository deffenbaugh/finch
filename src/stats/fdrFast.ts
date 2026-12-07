/**
 * Fast q values for the two-stage step-up method of Benjamini, Krieger & Yekutieli.
 *
 * Same definition as bkyAdjust in extras.ts (the smallest FDR Q, found by bisection,
 * at which a P value is a discovery), but each discovery check takes O(log m)
 * instead of sorting all P values again, so thousands of rows take milliseconds.
 *
 * With p sorted ascending and B_k = min_{j ≥ k} m p_(j) / j (Benjamini-Hochberg
 * adjusted P values), the step-up rule at level q rejects exactly the ranks with
 * B_k ≤ q. Stage 1 uses q1 = Q / (1 + Q) and rejects r1 hypotheses; if 0 < r1 < m,
 * stage 2 uses q2 = q1 m / (m - r1).
 */
export function bkyAdjustFast(p: number[]): number[] {
  const m = p.length;
  if (!m) return [];
  const idx = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
  const B = new Float64Array(m);
  let run = Infinity;
  for (let k = m - 1; k >= 0; k--) {
    run = Math.min(run, (p[idx[k]] * m) / (k + 1));
    B[k] = run;
  }
  /** Number of ranks with B_k ≤ q (B is nondecreasing). */
  const count = (q: number) => {
    let lo = 0;
    let hi = m;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (B[mid] <= q) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  /** Is the hypothesis at sorted position k (0-based) a discovery at FDR Q? */
  const discovery = (k: number, Q: number) => {
    const q1 = Q / (1 + Q);
    const r1 = count(q1);
    if (r1 === 0) return false;
    if (r1 === m) return true;
    return B[k] <= (q1 * m) / (m - r1);
  };
  const out = new Array<number>(m);
  idx.forEach((i, k) => {
    if (!discovery(k, 1)) {
      out[i] = 1;
      return;
    }
    let lo = 0;
    let hi = 1;
    for (let it = 0; it < 40; it++) {
      const mid = (lo + hi) / 2;
      if (discovery(k, mid)) hi = mid;
      else lo = mid;
    }
    out[i] = hi;
  });
  return out;
}
