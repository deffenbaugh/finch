/**
 * Correct a list of P values for multiple comparisons.
 *
 * Family-wise error methods: Bonferroni, Šídák, Holm (step-down Bonferroni),
 * Holm-Šídák, Hochberg (step-up). False discovery rate methods:
 * Benjamini-Hochberg, Benjamini-Yekutieli and the two-stage step-up method of
 * Benjamini, Krieger & Yekutieli. Adjusted values match R p.adjust for the
 * methods it offers (bonferroni, holm, hochberg, BH, BY).
 */
import { bhAdjust, byAdjust, holmSidakAdjust } from "./extras";
import { bkyAdjustFast } from "./fdrFast";

export type PCorrectionMethod = "bonferroni" | "sidak" | "holm" | "holmSidak" | "hochberg" | "bh" | "by" | "bky";

export const P_CORRECTION_LABEL: Record<PCorrectionMethod, string> = {
  bonferroni: "Bonferroni",
  sidak: "Šídák",
  holm: "Holm (step-down Bonferroni)",
  holmSidak: "Holm-Šídák",
  hochberg: "Hochberg (step-up)",
  bh: "Benjamini-Hochberg FDR",
  by: "Benjamini-Yekutieli FDR",
  bky: "Two-stage step-up (Benjamini, Krieger & Yekutieli) FDR",
};

/** True for methods that control the false discovery rate rather than the family-wise error rate. */
export function isFdrMethod(m: PCorrectionMethod): boolean {
  return m === "bh" || m === "by" || m === "bky";
}

export interface PCorrectionResult {
  method: PCorrectionMethod;
  /** Adjusted P values (FWER methods) or q values (FDR methods), in input order; NaN where the input was not a valid P. */
  adjusted: number[];
  /** True where the hypothesis is rejected (a "discovery") at level alpha (FWER) or Q (FDR). */
  discovery: boolean[];
  /** Number of valid P values (the family size m). */
  m: number;
  alpha: number;
}

function holmAdjust(p: number[]): number[] {
  const m = p.length;
  const idx = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
  const out = new Array<number>(m);
  let run = 0;
  idx.forEach((i, k) => {
    run = Math.max(run, Math.min(1, (m - k) * p[i]));
    out[i] = run;
  });
  return out;
}

function hochbergAdjust(p: number[]): number[] {
  const m = p.length;
  const idx = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
  const out = new Array<number>(m);
  let run = 1;
  for (let k = m - 1; k >= 0; k--) {
    const i = idx[k];
    run = Math.min(run, (m - k) * p[i]);
    out[i] = Math.min(1, run);
  }
  return out;
}

/** Discoveries of the two-stage step-up BKY procedure at FDR level Q (Benjamini, Krieger & Yekutieli 2006, definition 6). */
function bkyDiscoveriesAt(p: number[], Q: number): boolean[] {
  const m = p.length;
  const idx = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
  const stepUp = (q: number) => {
    let r = 0;
    idx.forEach((i, k) => {
      if (p[i] <= ((k + 1) / m) * q) r = k + 1;
    });
    return r;
  };
  const q1 = Q / (1 + Q);
  const r1 = stepUp(q1);
  let r = r1;
  if (r1 > 0 && r1 < m) r = stepUp((q1 * m) / (m - r1));
  const out = new Array<boolean>(m).fill(false);
  for (let k = 0; k < r; k++) out[idx[k]] = true;
  return out;
}

/**
 * Adjust P values for multiple comparisons. Non-finite entries or values
 * outside [0, 1] are left out of the family (as R p.adjust treats NA) and get
 * NaN. FWER discoveries are adjusted P < alpha; FDR discoveries follow each
 * procedure at Q = alpha (adjusted q ≤ Q for BH and BY; the two-stage rule for BKY).
 */
export function correctPValues(pIn: ReadonlyArray<number>, method: PCorrectionMethod, alpha = 0.05): PCorrectionResult {
  const valid: number[] = [];
  const where: number[] = [];
  pIn.forEach((v, i) => {
    if (Number.isFinite(v) && v >= 0 && v <= 1) {
      valid.push(v);
      where.push(i);
    }
  });
  const m = valid.length;
  let adj: number[];
  switch (method) {
    case "bonferroni":
      adj = valid.map((x) => Math.min(1, x * m));
      break;
    case "sidak":
      adj = valid.map((x) => 1 - Math.pow(1 - x, m));
      break;
    case "holm":
      adj = holmAdjust(valid);
      break;
    case "holmSidak":
      adj = holmSidakAdjust(valid);
      break;
    case "hochberg":
      adj = hochbergAdjust(valid);
      break;
    case "bh":
      adj = bhAdjust(valid);
      break;
    case "by":
      adj = byAdjust(valid);
      break;
    case "bky":
      adj = bkyAdjustFast(valid);
      break;
  }
  let disc: boolean[];
  if (method === "bky") disc = bkyDiscoveriesAt(valid, alpha);
  else if (isFdrMethod(method)) disc = adj.map((q) => q <= alpha);
  else disc = adj.map((q) => q < alpha);
  const adjusted = new Array<number>(pIn.length).fill(NaN);
  const discovery = new Array<boolean>(pIn.length).fill(false);
  where.forEach((i, k) => {
    adjusted[i] = adj[k];
    discovery[i] = disc[k];
  });
  return { method, adjusted, discovery, m, alpha };
}
