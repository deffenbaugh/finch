/**
 * Helpers for the group-comparison and descriptive analyses: confidence level / alpha from the
 * options, significance rows, report-sentence formatting and assumption checks.
 * Used by analyses.ts (existing analyses) and groups.tsx (new analyses). Never import from ../analyses.
 */
import type { AnalysisOptions } from "../../types";
import * as S from "../../stats";
import { stars } from "../../stats/descriptive";
import { fmt, formatP, type AssumptionCheck } from "../analysisKit";

/** Confidence level as a fraction (default 0.95; out-of-range values fall back to 0.95). */
export function confOf(o: AnalysisOptions): number {
  const c = o.confidenceLevel;
  return c != null && c > 0 && c < 1 ? c : 0.95;
}

/** Significance threshold (default 0.05). */
export function alphaOf(o: AnalysisOptions): number {
  const a = o.alpha;
  return a != null && a > 0 && a < 1 ? a : 0.05;
}

/** "95%", "99.5%" … */
export function pct(conf: number): string {
  return `${Number((conf * 100).toFixed(2))}%`;
}

/** "95% CI" for the options' confidence level. */
export const ciName = (o: AnalysisOptions) => `${pct(confOf(o))} CI`;

/** "Yes"/"No" at the options' alpha ("—" when P can't be computed). */
export function sigText(p: number, alpha: number): string {
  return !Number.isFinite(p) ? "—" : p < alpha ? "Yes" : "No";
}

/** P value, summary and "Significant?" rows at the options' alpha. */
export function pRowA(p: number, o: AnalysisOptions): Array<[string, string]> {
  const alpha = alphaOf(o);
  return [
    ["P value", formatP(p)],
    ["P value summary", stars(p)],
    [`Significant (alpha = ${fmt(alpha)})?`, !Number.isFinite(p) ? "— (can't be computed: check for empty columns or identical values)" : p < alpha ? "Yes" : "No"],
  ];
}

/** "P = 0.0123" / "P < 0.0001" for report sentences. */
export function pText(p: number): string {
  const s = formatP(p);
  return s.startsWith("<") || s.startsWith(">") ? `P ${s[0]} ${s.slice(1)}` : `P = ${s}`;
}

/** "12.3 ± 2.1 (SD), n = 8" */
export function meanSdText(values: ReadonlyArray<number>): string {
  const n = values.length;
  return `${fmt(S.mean(values as number[]))} ± ${fmt(Math.sqrt(S.variance(values as number[])))}, n = ${n}`;
}

/** Two-sided t critical value for the confidence level. */
export const tCrit = (conf: number, df: number) => S.tInv(1 - (1 - conf) / 2, df);

/**
 * Normality of each group (D'Agostino-Pearson when n ≥ 8, otherwise Shapiro-Wilk).
 * ok = null when no group has enough values to test.
 */
export function normalityCheck(groups: ReadonlyArray<{ label: string; values: ReadonlyArray<number> }>, alpha: number, name = "Normality of each group"): AssumptionCheck {
  const fails: string[] = [];
  const tested: string[] = [];
  for (const g of groups) {
    const tests = S.normalityTests([...g.values]);
    const t = tests.find((x) => x.ok && x.name.startsWith("D'Agostino")) ?? tests.find((x) => x.ok && x.name.startsWith("Shapiro"));
    if (!t) continue;
    tested.push(g.label);
    if (t.p < alpha) fails.push(`${g.label} (${t.name.replace(" test", "")}, ${pText(t.p)})`);
  }
  if (!tested.length) return { name, ok: null, detail: "Too few values to test normality (Shapiro-Wilk needs at least 3)." };
  if (fails.length) return { name, ok: false, detail: `Departure from a Gaussian distribution in ${fails.join(", ")}. Consider a nonparametric test or a log transform.` };
  return { name, ok: true, detail: `No significant departure from normality in ${tested.length === groups.length ? "any group" : tested.join(", ")} (alpha = ${fmt(alpha)}).` };
}

/** Equal SDs: Brown-Forsythe test (Levene with medians). */
export function equalSdCheck(groups: ReadonlyArray<ReadonlyArray<number>>, alpha: number, hint = "Consider Welch's correction."): AssumptionCheck {
  const name = "Equal standard deviations (Brown-Forsythe)";
  if (groups.length < 2 || groups.some((g) => g.length < 2)) return { name, ok: null, detail: "Each group needs at least two values." };
  const bf = S.oneWayAnova(groups.map((g) => [...g]), { postHoc: "none" }).brownForsytheVariance;
  if (!bf || !Number.isFinite(bf.p)) return { name, ok: null, detail: "Could not be computed." };
  const ok = bf.p >= alpha;
  return { name, ok, detail: `F (${bf.dfn}, ${bf.dfd}) = ${fmt(bf.f)}, ${pText(bf.p)}.${ok ? "" : ` The SDs differ. ${hint}`}` };
}

/** Sphericity (Mauchly's test). */
export function sphericityCheck(s: S.SphericityResult | null | undefined, alpha: number): AssumptionCheck {
  const name = "Sphericity (Mauchly's test)";
  if (!s) return { name, ok: null, detail: "Not applicable (only two repeated levels, or too few subjects)." };
  if (!Number.isFinite(s.mauchlyP)) return { name, ok: null, detail: `Mauchly's test is not available; Geisser-Greenhouse epsilon = ${fmt(s.ggEpsilon)}.` };
  const ok = s.mauchlyP >= alpha;
  return { name, ok, detail: `W = ${fmt(s.mauchlyW)}, ${pText(s.mauchlyP)}; Geisser-Greenhouse epsilon = ${fmt(s.ggEpsilon)}.${ok ? "" : " Use a corrected P value (Geisser-Greenhouse or Huynh-Feldt)."}` };
}

/** Plain-language magnitude of a standardized difference. */
export function magnitudeText(d: number): string {
  if (!Number.isFinite(d)) return "—";
  const a = Math.abs(d);
  return a < 0.2 ? "Negligible" : a < 0.5 ? "Small" : a < 0.8 ? "Medium" : "Large";
}

/** Dunn's test correction names. */
export const DUNN_LABEL: Record<S.DunnCorrection, string> = {
  bonferroni: "Bonferroni",
  sidak: "Šídák",
  holm: "Holm",
  holmSidak: "Holm-Šídák",
  none: "None (uncorrected)",
};
