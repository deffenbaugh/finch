/**
 * "Plan the next experiment": the effect and variability observed in a result, turned into a
 * power-calculation starting point (how many subjects to detect an effect this large).
 *
 * Effects seen in small pilot studies tend to be larger than the true effect (only striking pilots
 * get followed up), so the plan also lists the sample size for 75% and 50% of the observed effect.
 */
import type { AnalysisSpec, DataTable } from "../types";
import * as S from "../stats";
import { columnValues, contingencyMatrix, isSummaryMode, summarize, survivalSubjects } from "./tableData";
import { all, dsHasValues, dsTitle } from "./analysisKit";
import { DEFAULT_POWER_SPEC, solvePower, type PowerSpec } from "./tools";

export interface ExperimentPlan {
  spec: PowerSpec;
  /** What was observed, in words. */
  observed: string;
  /** Sample size needed at 100%, 75% and 50% of the observed effect (null when it can't be solved). */
  shrink: Array<{ fraction: number; n: number | null }>;
  note?: string;
}

const num = (x: number) => String(Number(x.toPrecision(3)));

/** A plan for the analysis, or null when it has no single effect to plan from. */
export function planFromResult(a: AnalysisSpec, t: DataTable | undefined): ExperimentPlan | null {
  if (!t) return null;
  const o = a.options;
  const base: PowerSpec = { ...DEFAULT_POWER_SPEC, alpha: o.alpha ?? 0.05, tails: o.tails === "greater" || o.tails === "less" ? "one" : "two", power: 0.8, solveFor: "n" };
  const summary = isSummaryMode(t);
  let spec: PowerSpec | null = null;
  let observed = "";
  let note: string | undefined;
  const ia = o.a ?? 0;
  const ib = o.b ?? 1;
  const raw = (i: number) => S.clean(columnValues(t, i));

  switch (a.type) {
    case "ttest":
    case "mannwhitney":
    case "equivalence": {
      if (ia >= t.datasets.length || ib >= t.datasets.length) return null;
      if (o.paired && a.type !== "mannwhitney") {
        if (summary) {
          if (o.diffMean == null || o.diffSd == null) return null;
          spec = { ...base, design: "paired", effect: Math.abs(o.diffMean), sd: o.diffSd };
        } else {
          const ca = columnValues(t, ia);
          const cb = columnValues(t, ib);
          const d: number[] = [];
          for (let r = 0; r < Math.min(ca.length, cb.length); r++) if (ca[r] != null && cb[r] != null) d.push(cb[r]! - ca[r]!);
          if (d.length < 2) return null;
          spec = { ...base, design: "paired", effect: Math.abs(S.mean(d)), sd: Math.sqrt(S.variance(d)) };
        }
        observed = `a mean difference of ${num(spec.effect)} with an SD of the differences of ${num(spec.sd)}`;
      } else {
        const A = summary ? summarize(t, ia, 0) : (() => { const v = raw(ia); return v.length > 1 ? { mean: S.mean(v), sd: Math.sqrt(S.variance(v)), n: v.length } : null; })();
        const B = summary ? summarize(t, ib, 0) : (() => { const v = raw(ib); return v.length > 1 ? { mean: S.mean(v), sd: Math.sqrt(S.variance(v)), n: v.length } : null; })();
        if (!A || !B) return null;
        const sd = Math.sqrt(((A.n - 1) * A.sd ** 2 + (B.n - 1) * B.sd ** 2) / (A.n + B.n - 2));
        spec = { ...base, design: "unpaired", effect: Math.abs(B.mean - A.mean), sd };
        observed = `a difference of ${num(spec.effect)} between the means of ${dsTitle(t, ib)} and ${dsTitle(t, ia)}, with a pooled SD of ${num(sd)}`;
        if (a.type === "mannwhitney") note = "Planned as a t test. A Mann-Whitney test needs about 5–15% more subjects, depending on how the data are distributed.";
      }
      break;
    }
    case "wilcoxon": {
      const ca = columnValues(t, ia);
      const cb = columnValues(t, ib);
      const d: number[] = [];
      for (let r = 0; r < Math.min(ca.length, cb.length); r++) if (ca[r] != null && cb[r] != null) d.push(cb[r]! - ca[r]!);
      if (d.length < 2) return null;
      spec = { ...base, design: "paired", effect: Math.abs(S.mean(d)), sd: Math.sqrt(S.variance(d)) };
      observed = `a mean difference of ${num(spec.effect)} with an SD of the differences of ${num(spec.sd)}`;
      note = "Planned as a paired t test. The Wilcoxon test needs about 5–15% more pairs.";
      break;
    }
    case "onesample": {
      const i = (o.datasets ?? all(t)).find((k) => k < t.datasets.length && dsHasValues(t, k));
      if (i == null) return null;
      const v = raw(i);
      if (v.length < 2) return null;
      spec = { ...base, design: "oneSample", effect: Math.abs(S.mean(v) - (o.hypothetical ?? 0)), sd: Math.sqrt(S.variance(v)) };
      observed = `a difference of ${num(spec.effect)} between the mean of ${dsTitle(t, i)} and ${num(o.hypothetical ?? 0)}, with an SD of ${num(spec.sd)}`;
      break;
    }
    case "oneway":
    case "kruskal": {
      const list = (o.datasets ?? all(t)).filter((k) => k < t.datasets.length && dsHasValues(t, k));
      const groups = list.map((i) => (summary ? summarize(t, i, 0) : (() => { const v = raw(i); return v.length > 1 ? { mean: S.mean(v), sd: Math.sqrt(S.variance(v)), n: v.length } : null; })()));
      if (list.length < 2 || groups.some((g) => !g)) return null;
      const means = groups.map((g) => g!.mean);
      const dfW = groups.reduce((s, g) => s + g!.n - 1, 0);
      const mse = groups.reduce((s, g) => s + (g!.n - 1) * g!.sd ** 2, 0) / dfW;
      spec = { ...base, tails: "two", design: "anova", groups: list.length, effect: Math.sqrt(S.variance(means)), sd: Math.sqrt(mse) };
      observed = `${list.length} group means with an SD of ${num(spec.effect)} and a within-group SD of ${num(spec.sd)}`;
      if (a.type === "kruskal") note = "Planned as a one-way ANOVA. A Kruskal-Wallis test needs somewhat more subjects.";
      break;
    }
    case "correlation": {
      const x = columnValues(t, ia);
      const y = columnValues(t, ib);
      if (t.kind === "xy") return null;
      const keep = x.map((_, k) => k).filter((k) => x[k] != null && y[k] != null);
      if (keep.length < 4) return null;
      const r = S.pearson(keep.map((k) => x[k]!), keep.map((k) => y[k]!)).r;
      if (!(Math.abs(r) > 0 && Math.abs(r) < 1)) return null;
      spec = { ...base, design: "correlation", effect: Math.abs(r) };
      observed = `a correlation of ${num(r)}`;
      break;
    }
    case "contingency": {
      const m = contingencyMatrix(t);
      if (m.length < 2 || t.datasets.length < 2) return null;
      const n1 = m[0][0] + m[1][0];
      const n2 = m[0][1] + m[1][1];
      if (!n1 || !n2 || m.some((row, r) => r > 1 && row.some((v) => v > 0)) || m.some((row) => row.slice(2).some((v) => v > 0))) return null;
      const p1 = m[0][0] / n1;
      const p2 = m[0][1] / n2;
      if (!(p1 > 0 && p1 < 1 && p2 > 0 && p2 < 1) || p1 === p2) return null;
      spec = { ...base, design: "proportions", p1, effect: p2 };
      observed = `${t.rowTitles[0] || "the first outcome"} in ${num(100 * p1)}% of ${dsTitle(t, 0)} vs. ${num(100 * p2)}% of ${dsTitle(t, 1)}`;
      break;
    }
    case "survival": {
      const g = t.datasets.map((_, i) => survivalSubjects(t, i)).filter((x) => x.length);
      if (g.length !== 2) return null;
      const lr = S.weightedLogRank(g, "logrank");
      const oe = lr.observed.map((ob: number, k: number) => ob / lr.expected[k]);
      const hr = oe[1] / oe[0];
      if (!(hr > 0 && hr !== 1 && Number.isFinite(hr))) return null;
      const all2 = g.flat();
      spec = { ...base, design: "logrank", effect: hr, eventProbability: Math.max(0.05, Math.min(1, all2.filter((s) => s.event === 1).length / all2.length)) };
      observed = `a hazard ratio of ${num(hr)} (${dsTitle(t, 1)} vs. ${dsTitle(t, 0)}), with ${num(100 * spec.eventProbability)}% of subjects having an event`;
      break;
    }
    default:
      return null;
  }
  if (!spec) return null;
  const shrink = [1, 0.75, 0.5].map((fraction) => {
    const s = { ...spec!, effect: shrinkEffect(spec!, fraction) };
    try {
      return { fraction, n: solvePower(s).nCeiling };
    } catch {
      return { fraction, n: null };
    }
  });
  return { spec, observed, shrink, note };
}

/** The effect at a fraction of its observed size (proportions shrink toward group 1, hazard ratios toward 1 on the log scale). */
export function shrinkEffect(spec: PowerSpec, fraction: number): number {
  if (spec.design === "proportions") return spec.p1 + (spec.effect - spec.p1) * fraction;
  if (spec.design === "logrank") return Math.exp(Math.log(spec.effect) * fraction);
  return spec.effect * fraction;
}
