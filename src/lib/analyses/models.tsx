/**
 * Analysis family: relationships, curves and multivariable models.
 *
 * - `run…` functions for the existing analyses (correlation, linear and nonlinear regression,
 *   multiple linear and logistic regression, correlation matrix, area under the curve); the
 *   matching `case` blocks of analyses.ts call them.
 * - Option panels for those analyses, used by AnalyzeDialog.tsx.
 * - MODELS_ANALYSES: new analyses (Deming regression, Bland-Altman, Poisson regression, PCA,
 *   partial correlation, smoothing / derivative / integral).
 *
 * Built on ../analysisKit (never import from ../analyses: that would be a cycle).
 */
import React from "react";
import type { AnalysisOptions, AnalysisSpec, AnalysisType, DataTable } from "../../types";
import * as S from "../../stats";
import * as MM from "../../stats/mixedModels";
import { MODELS, type CurveModel, type FitOptions, type FitResult, type ModelId } from "../../stats/nonlinear";
import { EquationError } from "../../stats/expr";
import { stars } from "../../stats/descriptive";
import { columnValues, isSummaryMode, summarize, usable, usedRows, xyPoints } from "../tableData";
import { letter } from "../factory";
import { all, dsTitle, empty, fmt, fmtCI, formatP, mvRows, pairProblem, type AnalysisInfo, type AnalysisOptionsProps, type AssumptionCheck, type CurveData, type ResultSection, type ResultSheet } from "../analysisKit";
import { Check, Field, Select, TextInput } from "../../components/common";

// ---------------------------------------------------------------- shared helpers

/** Confidence level as a fraction (default 0.95). */
export const levelOf = (o: AnalysisOptions) => (o.confidenceLevel != null && o.confidenceLevel > 0 && o.confidenceLevel < 1 ? o.confidenceLevel : 0.95);
/** Significance threshold (default 0.05). */
export const alphaOf = (o: AnalysisOptions) => (o.alpha != null && o.alpha > 0 && o.alpha < 1 ? o.alpha : 0.05);
/** "95%" from 0.95. */
const pct = (c: number) => `${fmt(100 * c, 3)}%`;
const tq = (c: number, df: number) => S.tInv(1 - (1 - c) / 2, df);
const zq = (c: number) => S.normInv(1 - (1 - c) / 2);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const sigText = (p: number, alpha: number) => (!Number.isFinite(p) ? "—" : p < alpha ? "Yes" : "No");
/** "P = 0.0123" or "P < 0.0001". */
export const pText = (p: number) => {
  const s = formatP(p);
  return s.startsWith("<") || s.startsWith(">") ? `P ${s}` : `P = ${s}`;
};
const pRowsA = (p: number, alpha: number): Array<[string, string]> => [
  ["P value", formatP(p)],
  ["P value summary", stars(p)],
  [`Significant (α = ${fmt(alpha)})?`, sigText(p, alpha)],
];

/** Residual normality (Shapiro-Wilk, or D'Agostino-Pearson for larger samples). */
export function normalityCheck(values: number[], what: string, alpha = 0.05): AssumptionCheck {
  const tests = S.normalityTests(values);
  const use = tests.find((t) => t.name.startsWith("Shapiro") && t.ok) ?? tests.find((t) => t.ok);
  if (!use) return { name: `Normality: ${what}`, ok: null, detail: "Too few values (or all identical) to test normality." };
  const ok = use.p >= alpha;
  return { name: `Normality: ${what}`, ok, detail: `${use.name}: ${use.statLabel} = ${fmt(use.statistic)}, ${pText(use.p)}${ok ? " (consistent with a normal distribution)" : " (departs from a normal distribution)"}.` };
}

function runsCheck(r: S.RunsTestResult, what: string, alpha: number): AssumptionCheck {
  if (!r.nAbove || !r.nBelow) return { name: `Runs test: ${what}`, ok: null, detail: "All residuals have the same sign, so the runs test cannot be computed." };
  const ok = r.p >= alpha;
  return { name: `Runs test: ${what}`, ok, detail: `${r.runs} runs (${fmt(r.expected, 3)} expected), ${pText(r.p)}${ok ? ": no sign of systematic deviation from the curve." : ": too few runs, so the curve deviates systematically from the data."}` };
}

function replicatesCheck(r: S.ReplicatesTestResult, what: string, alpha: number): AssumptionCheck {
  const ok = r.p >= alpha;
  return { name: `Replicates test: ${what}`, ok, detail: `Lack of fit F(${r.dfLackOfFit}, ${r.dfPureError}) = ${fmt(r.f)}, ${pText(r.p)}${ok ? ": the scatter around the curve matches the scatter among replicates." : ": the points are further from the curve than the replicates are from each other; another model may fit better."}` };
}

/** Equal scatter at every X: Brown-Forsythe test on the replicate Y values at each X (needs ≥ 2 X values with 2+ replicates). */
function homoscedasticityCheck(x: number[], y: number[], what: string, alpha: number): AssumptionCheck | null {
  const g = new Map<number, number[]>();
  x.forEach((v, i) => g.set(v, [...(g.get(v) ?? []), y[i]]));
  const groups = [...g.values()].filter((v) => v.length >= 2);
  if (groups.length < 2) return null;
  const bf = S.oneWayAnova(groups).brownForsytheVariance;
  if (!bf || !Number.isFinite(bf.p)) return null;
  const ok = bf.p >= alpha;
  return { name: `Equal scatter at every X: ${what}`, ok, detail: `Brown-Forsythe test on the replicates: F(${bf.dfn}, ${bf.dfd}) = ${fmt(bf.f)}, ${pText(bf.p)}${ok ? "." : ": the scatter changes with X; consider weighting the fit."}` };
}

function vifCheck(vif: number[]): AssumptionCheck | null {
  if (vif.length < 2) return null;
  const m = Math.max(...vif);
  return { name: "Multicollinearity (VIF)", ok: m < 5, detail: m > 10 ? `Severe: largest VIF = ${fmt(m)}. Some X variables carry nearly the same information.` : m >= 5 ? `Moderate: largest VIF = ${fmt(m)}.` : `All VIF below 5 (largest ${fmt(m)}).` };
}

function epvCheck(events: number, nPred: number, what: string): AssumptionCheck {
  const epv = nPred ? events / nPred : Infinity;
  return { name: "Events per variable", ok: epv >= 10, detail: `${fmt(epv, 3)} ${what} per X variable (${events} for ${nPred})${epv >= 10 ? "." : ": below the usual minimum of 10, so estimates may be unstable or biased."}` };
}

/** Piecewise-linear curve through points sorted by X. */
function interpolator(xs: number[], ys: number[]): (x: number) => number {
  return (x) => {
    const n = xs.length;
    if (!n) return NaN;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (xs[m] <= x) lo = m;
      else hi = m;
    }
    const f = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
    return ys[lo] + f * (ys[hi] - ys[lo]);
  };
}

/** Numeric text input that allows a blank value (null). */
export function NumInput({ value, onChange, width = 90, placeholder }: { value: number | null | undefined; onChange: (v: number | null) => void; width?: number; placeholder?: string }) {
  const [text, setText] = React.useState(value == null ? "" : String(value));
  return (
    <input
      className="rounded border border-sp-border bg-white px-2 py-0.5 text-[12px] outline-none focus:border-[#1a73e8]"
      style={{ width }}
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        const v = e.target.value.trim();
        if (v === "") onChange(null);
        else if (Number.isFinite(Number(v))) onChange(Number(v));
      }}
    />
  );
}

const Hint = ({ children }: { children: React.ReactNode }) => <div className="mt-1 text-[11.5px] text-[#607d8b]">{children}</div>;
const Box = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="mt-3 rounded border border-sp-border bg-[#f8fafc] p-2">
    <div className="mb-1 text-[12px] font-semibold text-[#23405f]">{title}</div>
    {children}
  </div>
);

function varOptions(t: DataTable) {
  return t.datasets.map((d, i) => ({ value: i, label: `${letter(i)}: ${d.title}` }));
}

/** Checklist of variables (multiple-variables tables). */
function VarChecks({ t, label, selected, exclude, onChange }: { t: DataTable; label: string; selected: number[]; exclude: number[]; onChange: (v: number[]) => void }) {
  return (
    <div className="mt-2">
      <div className="mb-1 text-[12px] font-semibold text-[#23405f]">{label}</div>
      <div className="max-h-40 overflow-auto rounded border border-sp-border p-2">
        {t.datasets.map((d, i) =>
          exclude.includes(i) ? null : (
            <Check
              key={d.id}
              label={`${letter(i)}: ${d.title}`}
              checked={selected.includes(i)}
              onChange={(v) => {
                const cur = new Set(selected);
                v ? cur.add(i) : cur.delete(i);
                onChange([...cur].sort((a, b) => a - b));
              }}
            />
          ),
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- correlation

const CORR_NAME = { pearson: "Pearson r", spearman: "Spearman r", kendall: "Kendall's tau-b" } as const;

interface CorrOut {
  r: number;
  lo: number;
  hi: number;
  p: number;
  n: number;
  r2?: number;
  pMethod?: string;
}

function corrOf(method: "pearson" | "spearman" | "kendall", x: ReadonlyArray<number | null>, y: ReadonlyArray<number | null>, conf: number): CorrOut {
  if (method === "kendall") {
    const k = S.kendallTau(x, y, conf);
    return { r: k.tau, lo: k.ci[0], hi: k.ci[1], p: k.p, n: k.n, pMethod: k.pMethod === "exact" ? "Exact" : "Normal approximation" };
  }
  const c = (method === "pearson" ? S.pearson : S.spearman)(x, y, conf);
  return { r: c.r, lo: c.ciLower, hi: c.ciUpper, p: c.p, n: c.n, r2: c.r2, pMethod: c.pMethod === "exact" ? "Exact" : c.pMethod ? "Approximate (t distribution)" : undefined };
}

export function runCorrelation(spec: AnalysisSpec, t: DataTable, res: ResultSheet, dsList: number[]): ResultSheet {
  const o = spec.options;
  if (isSummaryMode(t)) return empty(res.title, res.subtitle, "Correlation requires raw values.");
  const method = o.method ?? "pearson";
  const conf = levelOf(o);
  const alpha = alphaOf(o);
  res.title = method === "pearson" ? "Pearson correlation" : method === "spearman" ? "Spearman correlation" : "Kendall rank correlation";
  const results: Array<{ label: string; xName: string; yName: string; x: Array<number | null>; y: Array<number | null>; c: CorrOut }> = [];
  try {
    if (t.kind === "xy") {
      for (const i of dsList) {
        const pts = xyPoints(t, i);
        const x = pts.map((p) => p.x);
        const y = pts.map((p) => p.y);
        if (pts.length < 3) return empty(res.title, res.subtitle, `${dsTitle(t, i)} needs at least three XY pairs.`);
        results.push({ label: `X vs. ${dsTitle(t, i)}`, xName: t.xTitle || "X", yName: dsTitle(t, i), x, y, c: corrOf(method, x, y, conf) });
      }
    } else {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      const bad = pairProblem(t, a, b);
      if (bad) return empty(res.title, res.subtitle, bad);
      const x = columnValues(t, a);
      const y = columnValues(t, b);
      results.push({ label: `${dsTitle(t, a)} vs. ${dsTitle(t, b)}`, xName: dsTitle(t, a), yName: dsTitle(t, b), x, y, c: corrOf(method, x, y, conf) });
    }
  } catch (e) {
    return empty(res.title, res.subtitle, (e as Error).message);
  }
  const rl = CORR_NAME[method];
  const first = results[0];
  const sym = method === "pearson" ? "r" : method === "spearman" ? "rs" : "τb";
  res.sections.push({
    title: "Correlation",
    table: {
      headers: ["", ...results.map((r) => r.label)],
      rows: [
        [rl, ...results.map((r) => fmt(r.c.r))],
        [`${pct(conf)} confidence interval`, ...results.map((r) => fmtCI(r.c.lo, r.c.hi))],
        ...(method !== "kendall" ? [["R squared", ...results.map((r) => fmt(r.c.r2))]] : []),
        ["P (two-tailed)", ...results.map((r) => formatP(r.c.p))],
        ["P value summary", ...results.map((r) => stars(r.c.p))],
        [`Significant (α = ${fmt(alpha)})?`, ...results.map((r) => sigText(r.c.p, alpha))],
        ["Number of XY Pairs", ...results.map((r) => String(r.c.n))],
        ...(method !== "pearson" && results.some((r) => r.c.pMethod) ? [["P value method", ...results.map((r) => r.c.pMethod ?? "—")]] : []),
      ],
    },
    note: method === "kendall" ? "Tau-b is corrected for ties. The confidence interval uses Fisher's z with variance 0.437/(n − 4)." : undefined,
    reportSentence: first
      ? `${first.yName} was ${first.c.p < alpha ? (first.c.r > 0 ? "positively" : "negatively") : "not significantly"} correlated with ${first.xName} (${method === "pearson" ? "Pearson" : method === "spearman" ? "Spearman" : "Kendall"} ${sym} = ${fmt(first.c.r, 3)} [${pct(conf)} CI ${fmtCI(first.c.lo, first.c.hi)}], ${pText(first.c.p)}, n = ${first.c.n}).`
      : undefined,
  });
  if (method === "pearson") {
    const checks: AssumptionCheck[] = [];
    results.forEach((r) => {
      const keep = r.x.map((_, i) => i).filter((i) => r.x[i] != null && r.y[i] != null);
      if (t.kind !== "xy" || r === first) checks.push(normalityCheck(keep.map((i) => r.x[i]!), r.xName, alpha));
      checks.push(normalityCheck(keep.map((i) => r.y[i]!), r.yName, alpha));
    });
    res.assumptions = checks;
  }
  return res;
}

// ---------------------------------------------------------------- correlation matrix

export function runCorrmatrix(spec: AnalysisSpec, t: DataTable, res: ResultSheet, dsList: number[]): ResultSheet {
  const o = spec.options;
  if (isSummaryMode(t)) return empty(res.title, res.subtitle, "A correlation matrix requires raw values.");
  const method = o.method ?? "pearson";
  const alpha = alphaOf(o);
  const vars = dsList;
  res.title = `Correlation matrix (${method === "pearson" ? "Pearson" : method === "spearman" ? "Spearman" : "Kendall"})`;
  if (vars.length < 2) return empty(res.title, res.subtitle, "Choose at least two variables.");
  const cols = vars.map((i) => columnValues(t, i));
  let m: { r: number[][]; p: number[][]; n: number[][] };
  if (method === "kendall") {
    const k = vars.length;
    m = { r: [], p: [], n: [] };
    for (let a = 0; a < k; a++) {
      m.r.push([]);
      m.p.push([]);
      m.n.push([]);
      for (let b = 0; b < k; b++) {
        if (a === b) {
          m.r[a].push(1);
          m.p[a].push(0);
          m.n[a].push(cols[a].filter((v) => v != null).length);
          continue;
        }
        try {
          const kt = S.kendallTau(cols[a], cols[b]);
          m.r[a].push(kt.tau);
          m.p[a].push(kt.p);
          m.n[a].push(kt.n);
        } catch {
          m.r[a].push(NaN);
          m.p[a].push(NaN);
          m.n[a].push(0);
        }
      }
    }
  } else m = S.correlationMatrix(cols, method);
  const names = vars.map((i) => dsTitle(t, i));
  const grid = (f: (a: number, b: number) => string) => names.map((nm, a) => [nm, ...names.map((_, b) => f(a, b))]);
  // strongest off-diagonal correlation, for the report sentence
  let best: [number, number] | null = null;
  let nSig = 0;
  let nPairs = 0;
  for (let a = 0; a < names.length; a++)
    for (let b = a + 1; b < names.length; b++) {
      if (!Number.isFinite(m.r[a][b])) continue;
      nPairs++;
      if (m.p[a][b] < alpha) nSig++;
      if (!best || Math.abs(m.r[a][b]) > Math.abs(m.r[best[0]][best[1]])) best = [a, b];
    }
  const sym = method === "pearson" ? "r" : method === "spearman" ? "rs" : "τb";
  res.sections.push({
    title: method === "pearson" ? "Pearson r" : method === "spearman" ? "Spearman r" : "Kendall's tau-b",
    table: { headers: ["", ...names], rows: grid((a, b) => fmt(m.r[a][b])) },
    reportSentence: best
      ? `Of ${nPairs} pairs of variables, ${nSig} ${nSig === 1 ? "was" : "were"} significantly correlated (α = ${fmt(alpha)}, no correction for multiple comparisons); the strongest correlation was between ${names[best[0]]} and ${names[best[1]]} (${sym} = ${fmt(m.r[best[0]][best[1]], 3)}, ${pText(m.p[best[0]][best[1]])}, n = ${m.n[best[0]][best[1]]}).`
      : undefined,
  });
  res.sections.push({ title: "P value (two-tailed)", table: { headers: ["", ...names], rows: grid((a, b) => (a === b ? "" : formatP(m.p[a][b]))) } });
  res.sections.push({ title: "Number of XY pairs", table: { headers: ["", ...names], rows: grid((a, b) => String(m.n[a][b])) } });
  if (method === "pearson") res.assumptions = vars.map((i, k) => normalityCheck(cols[k].filter((v): v is number => v != null), dsTitle(t, i), alpha));
  return res;
}

// ---------------------------------------------------------------- linear regression

export function runLinreg(spec: AnalysisSpec, t: DataTable, res: ResultSheet, dsList: number[]): ResultSheet {
  const o = spec.options;
  const conf = levelOf(o);
  const alpha = alphaOf(o);
  const mode = o.lineThrough ?? "none";
  const x0 = mode === "point" ? o.fixedX ?? 0 : 0;
  const y0 = mode === "point" ? o.fixedY ?? 0 : 0;
  if (mode !== "none") res.title = mode === "origin" ? "Linear regression through the origin" : `Linear regression through (${fmt(x0)}, ${fmt(y0)})`;
  const H = ["", ...dsList.map((i) => dsTitle(t, i))];
  const data = dsList.map((i) => {
    const pts = xyPoints(t, i);
    return { i, xs: pts.map((p) => p.x), ys: pts.map((p) => p.y) };
  });
  const minN = mode === "none" ? 3 : 2;
  type LinFit = { i: number; xs: number[]; ys: number[]; err?: string; r?: S.LinearRegressionResult; f?: S.FixedPointRegressionResult; predict?: (x: number) => number; band?: (x: number) => [number, number]; pband?: (x: number) => [number, number]; nParams: number };
  const fits: LinFit[] = data.map((d) => {
    if (d.xs.length < minN || new Set(d.xs).size < (mode === "none" ? 2 : 1)) return { ...d, err: "Too few points", nParams: 0 };
    if (mode === "none") {
      const r = S.linearRegression(d.xs, d.ys, conf);
      return { ...d, r, predict: r.predict, band: r.confidenceBand, pband: r.predictionBand, nParams: 2 };
    }
    const f = S.linearRegressionFixedPoint(d.xs, d.ys, { x0, y0, confidence: conf });
    return { ...d, f, predict: f.predict, band: f.confidenceBand, pband: f.predictionBand, nParams: 1 };
  });
  const cell = (fn: (x: LinFit) => string) => fits.map((x) => (x.err ? x.err : fn(x)));
  if (mode === "none") {
    const v = (fn: (r: S.LinearRegressionResult) => string) => cell((x) => fn(x.r!));
    res.sections.push({
      title: "Best-fit values and statistics",
      table: {
        headers: H,
        rows: [
          ["Slope", ...v((r) => `${fmt(r.slope)} ± ${fmt(r.seSlope)}`)],
          ["Y-intercept", ...v((r) => `${fmt(r.intercept)} ± ${fmt(r.seIntercept)}`)],
          ["X-intercept", ...v((r) => fmt(r.xIntercept))],
          ["1/slope", ...v((r) => fmt(1 / r.slope))],
          [`Slope ${pct(conf)} CI`, ...v((r) => fmtCI(r.slopeCI[0], r.slopeCI[1]))],
          [`Y-intercept ${pct(conf)} CI`, ...v((r) => fmtCI(r.interceptCI[0], r.interceptCI[1]))],
          ["R squared", ...v((r) => fmt(r.r2))],
          ["Sy.x", ...v((r) => fmt(r.syx))],
          ["F", ...v((r) => fmt(r.f))],
          ["DFn, DFd", ...v((r) => `${r.dfn}, ${r.dfd}`)],
          ["P value (slope ≠ 0)", ...v((r) => formatP(r.p))],
          ["Deviation from zero?", ...v((r) => (r.p < alpha ? "Significant" : "Not significant"))],
          ["Equation", ...v((r) => `Y = ${fmt(r.slope)}*X ${r.intercept >= 0 ? "+" : "-"} ${fmt(Math.abs(r.intercept))}`)],
          ["Number of X values", ...v((r) => String(r.n))],
        ],
      },
    });
  } else {
    const v = (fn: (r: S.FixedPointRegressionResult) => string) => cell((x) => fn(x.f!));
    res.sections.push({
      title: "Best-fit values and statistics",
      table: {
        headers: H,
        rows: [
          ["Line forced through", ...v(() => (mode === "origin" ? "Origin (0, 0)" : `(${fmt(x0)}, ${fmt(y0)})`))],
          ["Slope", ...v((r) => `${fmt(r.slope)} ± ${fmt(r.seSlope)}`)],
          [`Slope ${pct(conf)} CI`, ...v((r) => fmtCI(r.slopeCI[0], r.slopeCI[1]))],
          ["t, df (slope ≠ 0)", ...v((r) => `t = ${fmt(r.t)}, df = ${r.df}`)],
          ["P value (slope ≠ 0)", ...v((r) => formatP(r.p))],
          ["Deviation from zero?", ...v((r) => (r.p < alpha ? "Significant" : "Not significant"))],
          ["R squared (about the fixed point)", ...v((r) => fmt(r.r2))],
          ["R squared (vs. a horizontal line at the mean)", ...v((r) => fmt(r.r2Centered))],
          ["Sy.x", ...v((r) => fmt(r.syx))],
          ["Equation", ...v((r) => (r.x0 === 0 && r.y0 === 0 ? `Y = ${fmt(r.slope)}*X` : `Y = ${fmt(r.y0)} + ${fmt(r.slope)}*(X - ${fmt(r.x0)})`))],
          ["Number of X values", ...v((r) => String(r.n))],
        ],
      },
      note: "The second R² compares the forced line with a horizontal line through the mean; it is negative when the forced line fits worse than that.",
    });
  }
  // report sentence on the main section
  const firstOk = fits.find((f) => !f.err);
  if (firstOk) {
    const nm = dsTitle(t, firstOk.i);
    if (firstOk.r) {
      const r = firstOk.r;
      res.sections[0].reportSentence = `Linear regression of ${nm} on ${t.xTitle || "X"} (n = ${r.n}): slope = ${fmt(r.slope)} [${pct(conf)} CI ${fmtCI(r.slopeCI[0], r.slopeCI[1])}], intercept = ${fmt(r.intercept)}, R² = ${fmt(r.r2, 3)}; the slope ${r.p < alpha ? "differed significantly from zero" : "did not differ significantly from zero"} (F(${r.dfn}, ${r.dfd}) = ${fmt(r.f)}, ${pText(r.p)}).`;
    } else if (firstOk.f) {
      const r = firstOk.f;
      res.sections[0].reportSentence = `Linear regression of ${nm} on ${t.xTitle || "X"} forced through ${mode === "origin" ? "the origin" : `(${fmt(x0)}, ${fmt(y0)})`} (n = ${r.n}): slope = ${fmt(r.slope)} [${pct(conf)} CI ${fmtCI(r.slopeCI[0], r.slopeCI[1])}], t(${r.df}) = ${fmt(r.t)}, ${pText(r.p)}.`;
    }
  }
  // goodness of fit diagnostics
  const checks: AssumptionCheck[] = [];
  const diag = fits.map((f) => (f.err || !f.predict ? null : S.fitDiagnostics(f.xs, f.ys, f.xs.map(f.predict), f.nParams)));
  if (diag.some((d) => d)) {
    const dv = (fn: (d: S.FitDiagnostics) => string) => diag.map((d) => (d ? fn(d) : "—"));
    const anyRep = diag.some((d) => d?.replicates);
    res.sections.push({
      title: "Goodness of fit tests",
      table: {
        headers: H,
        rows: [
          ["Runs test: number of runs", ...dv((d) => (d.runs.nAbove && d.runs.nBelow ? `${d.runs.runs} (${fmt(d.runs.expected, 3)} expected)` : "—"))],
          ["Runs test: P (too few runs)", ...dv((d) => (d.runs.nAbove && d.runs.nBelow ? formatP(d.runs.p) : "—"))],
          ["Deviation from linearity?", ...dv((d) => (d.runs.nAbove && d.runs.nBelow ? (d.runs.p < alpha ? "Significant" : "Not significant") : "—"))],
          ...(anyRep
            ? [
                ["Replicates test: lack of fit F (DFn, DFd)", ...dv((d) => (d.replicates ? `${fmt(d.replicates.f)} (${d.replicates.dfLackOfFit}, ${d.replicates.dfPureError})` : "No replicates"))],
                ["Replicates test: P", ...dv((d) => (d.replicates ? formatP(d.replicates.p) : "—"))],
              ]
            : []),
        ],
      },
      note: "The runs test asks whether the points lie above and below the line in random order. The replicates test (only with replicate Y values) compares the scatter around the line with the scatter among replicates.",
    });
    fits.forEach((f, k) => {
      const d = diag[k];
      if (!d) return;
      const nm = dsTitle(t, f.i);
      checks.push(normalityCheck(f.ys.map((y, j) => y - f.predict!(f.xs[j])), `residuals of ${nm}`, alpha));
      checks.push(runsCheck(d.runs, nm, alpha));
      if (d.replicates) checks.push(replicatesCheck(d.replicates, nm, alpha));
      const h = homoscedasticityCheck(f.xs, f.ys, nm, alpha);
      if (h) checks.push(h);
    });
  }
  res.assumptions = checks;
  // compare slopes and intercepts
  const okFits = fits.filter((f) => !f.err);
  if (mode === "none" && okFits.length >= 2) {
    try {
      const cmp = S.compareLinearRegressions(okFits.map((f) => ({ x: f.xs, y: f.ys })), alpha);
      const names = okFits.map((f) => dsTitle(t, f.i)).join(", ");
      const rows: Array<[string, string]> = [
        ["Are the slopes equal?", ""],
        ["F (DFn, DFd)", `${fmt(cmp.slopes.f)} (${cmp.slopes.dfn}, ${cmp.slopes.dfd})`],
        ["P value", formatP(cmp.slopes.p)],
        ["Conclusion", cmp.slopesDiffer ? "The slopes differ significantly" : "The slopes do not differ significantly"],
        ["Pooled slope (parallel lines)", `${fmt(cmp.pooledSlope)} ± ${fmt(cmp.pooledSlopeSE)}`],
        ["Are the elevations (intercepts) equal?", ""],
        ["F (DFn, DFd)", `${fmt(cmp.intercepts.f)} (${cmp.intercepts.dfn}, ${cmp.intercepts.dfd})`],
        ["P value", formatP(cmp.intercepts.p)],
        ["Conclusion", cmp.slopesDiffer ? "Not meaningful: the slopes differ, so the lines are not parallel" : cmp.intercepts.p < alpha ? "The elevations differ significantly" : "The elevations do not differ significantly"],
      ];
      if (!cmp.slopesDiffer && cmp.intercepts.p >= alpha) rows.push(["One line for all data", `Y = ${fmt(cmp.single.slope)}*X ${cmp.single.intercept >= 0 ? "+" : "-"} ${fmt(Math.abs(cmp.single.intercept))}`]);
      res.sections.push({
        title: `Compare the lines (${names})`,
        rows,
        note: "Slopes are compared first (separate lines vs. parallel lines). Only when they don't differ are the elevations compared (parallel lines vs. one line, i.e. analysis of covariance).",
        reportSentence: cmp.slopesDiffer
          ? `The slopes of ${names} differed significantly (F(${cmp.slopes.dfn}, ${cmp.slopes.dfd}) = ${fmt(cmp.slopes.f)}, ${pText(cmp.slopes.p)}).`
          : `The slopes of ${names} did not differ significantly (F(${cmp.slopes.dfn}, ${cmp.slopes.dfd}) = ${fmt(cmp.slopes.f)}, ${pText(cmp.slopes.p)}; pooled slope ${fmt(cmp.pooledSlope)}); the elevations ${cmp.intercepts.p < alpha ? "differed" : "did not differ"} significantly (F(${cmp.intercepts.dfn}, ${cmp.intercepts.dfd}) = ${fmt(cmp.intercepts.f)}, ${pText(cmp.intercepts.p)}).`,
      });
    } catch (e) {
      res.sections.push({ title: "Compare the lines", note: (e as Error).message });
    }
  }
  addLinregUses(res, t, fits, o, conf, mode);
  fits.forEach((f) => {
    if (f.err || !f.predict || f.xs.length < 2) return;
    res.curves.push({ ds: f.i, predict: f.predict, band: f.band, predBand: f.pband, xMin: Math.min(...f.xs), xMax: Math.max(...f.xs) });
  });
  return res;
}

/** Numbers typed in a box: separated by spaces, commas or semicolons; anything else is ignored. */
function numberList(text: string | undefined): number[] {
  return (text ?? "")
    .split(/[\s,;]+/)
    .filter((tok) => tok.trim() !== "")
    .map(Number)
    .filter((x) => Number.isFinite(x));
}

/** Reading unknowns off the line, predicting Y at chosen X, and per-point influence checks. */
function addLinregUses(
  res: ResultSheet,
  t: DataTable,
  fits: Array<{ i: number; xs: number[]; ys: number[]; err?: string; predict?: (x: number) => number; band?: (x: number) => [number, number]; pband?: (x: number) => [number, number] }>,
  o: AnalysisOptions,
  conf: number,
  mode: string,
) {
  const ok = fits.filter((f) => !f.err && f.predict);
  if (!ok.length) return;
  const names = ok.map((f) => dsTitle(t, f.i));
  const lineOf = (f: (typeof ok)[number]) => {
    const b0 = f.predict!(0);
    return { b0, b1: f.predict!(1) - b0 };
  };
  const ys = numberList(o.unknowns);
  if (ys.length)
    res.sections.push({
      title: "Unknowns read off the line (X from Y)",
      table: {
        headers: ["Y", ...names.map((n) => `${n}: X`)],
        rows: ys.map((y) => [fmt(y), ...ok.map((f) => {
          const { b0, b1 } = lineOf(f);
          return b1 !== 0 ? fmt((y - b0) / b1) : "—";
        })]),
      },
      note: "X = (Y − intercept) / slope. Values outside the range of the standards are extrapolations; treat them with caution.",
    });
  const xs = numberList(o.predictX);
  if (xs.length)
    res.sections.push({
      title: "Predicted Y at chosen X",
      table: {
        headers: ["X", ...names.flatMap((n) => [`${n}: Y`, `${pct(conf)} CI (mean Y)`, `${pct(conf)} prediction interval`])],
        rows: xs.map((x) => [
          fmt(x),
          ...ok.flatMap((f) => {
            const c = f.band?.(x);
            const p = f.pband?.(x);
            return [fmt(f.predict!(x)), c ? fmtCI(c[0], c[1]) : "—", p ? fmtCI(p[0], p[1]) : "—"];
          }),
        ]),
      },
      note: "The confidence interval is for the average Y at that X; the prediction interval is where a single new measurement is expected to fall.",
    });
  if (o.diagnostics && mode === "none") {
    for (const f of ok) {
      const d = S.regressionDiagnostics(f.xs, f.ys);
      if (!d) continue;
      const flagged = d.points.filter((p) => p.cooks > d.cooksCutoff).length;
      res.sections.push({
        title: `Influence and residuals: ${dsTitle(t, f.i)}`,
        table: {
          headers: ["X", "Y", "Residual", "Standardized residual", "Studentized residual", "Leverage", "Cook's distance", "Influential?"],
          rows: d.points.map((p) => [fmt(p.x), fmt(p.y), fmt(p.residual), fmt(p.standardized), fmt(p.studentized), fmt(p.leverage), fmt(p.cooks), p.cooks > d.cooksCutoff ? "Check" : ""]),
        },
        note: "Leverage measures how far a point's X is from the others; Cook's distance combines leverage with the size of the residual to show how much the line would move without that point. Points above 4/n are worth checking, not removing automatically. A Durbin–Watson statistic near 2 means neighboring residuals are unrelated; values well below 2 suggest the points run in streaks (in the order they appear in the table).",
      });
      res.sections.push({
        title: `Influence summary: ${dsTitle(t, f.i)}`,
        rows: [
          ["Durbin–Watson statistic", fmt(d.durbinWatson)],
          ["Cook's distance cutoff (4/n)", fmt(d.cooksCutoff)],
          ["Points above the cutoff", String(flagged)],
        ],
      });
    }
  }
}

export function LinregOptions({ opts, set }: AnalysisOptionsProps) {
  const mode = opts.lineThrough ?? "none";
  return (
    <Box title="Line">
      <Field label="Fit">
        <Select
          value={mode}
          onChange={(v) => set({ lineThrough: v })}
          width={260}
          options={[
            { value: "none", label: "Best-fit slope and intercept" },
            { value: "origin", label: "Force the line through the origin (0, 0)" },
            { value: "point", label: "Force the line through a point…" },
          ]}
        />
      </Field>
      {mode === "point" && (
        <>
          <Field label="X of the point">
            <NumInput value={opts.fixedX ?? 0} onChange={(v) => set({ fixedX: v ?? 0 })} />
          </Field>
          <Field label="Y of the point">
            <NumInput value={opts.fixedY ?? 0} onChange={(v) => set({ fixedY: v ?? 0 })} />
          </Field>
        </>
      )}
      <Hint>{mode === "none" ? "With two or more data sets the slopes and elevations are also compared." : "Only force the line through a point when it must pass there for scientific reasons."}</Hint>
      <Field label="Read X for these Y values">
        <TextInput value={opts.unknowns ?? ""} onChange={(v) => set({ unknowns: v })} width={220} placeholder="e.g. 0.41, 0.58 (standard curve)" />
      </Field>
      <Field label="Predict Y at these X values">
        <TextInput value={opts.predictX ?? ""} onChange={(v) => set({ predictX: v })} width={220} placeholder="e.g. 10, 20, 50" />
      </Field>
      {mode === "none" && <Check label="List leverage, residuals and Cook's distance for each point" checked={!!opts.diagnostics} onChange={(v) => set({ diagnostics: v })} />}
    </Box>
  );
}

// ---------------------------------------------------------------- nonlinear regression

/** Parameters that a model can't estimate from the data: their values must be entered (fixed). */
/** A model's name as it reads inside a sentence: trailing details dropped, common words in lower case (names of people stay capitalized). */
export function sentenceModelName(name: string): string {
  const base = name.replace(/\s*\([^()]*\)\s*$/, "");
  return /^(Four|Three|Two|Five|Single|Double|Monomolecular|Saturation|Competition|Quadratic|Cubic|Quartic|Straight|Sine|Power|Exponential|Logistic|Substrate|Sum|Biphasic|Bell|Specific)\b/.test(base) ? base[0].toLowerCase() + base.slice(1) : base;
}

export const REQUIRED_FIXED: Partial<Record<ModelId, string[]>> = { operational_agonist: ["Emax"], competitive_ki: ["LigandConc", "LigandKd"] };

/** The curve model chosen in the options: a built-in model or the user's typed equation (may throw EquationError). */
export function nonlinModel(o: AnalysisOptions): { model: CurveModel; id: ModelId | null } {
  if (o.useEquation) {
    const text = o.equation ?? "";
    const model = S.compileEquation(text, { initial: o.initialValues, name: "User-defined equation" });
    return { model, id: null };
  }
  const id: ModelId = o.model ?? "log_agonist_4pl";
  return { model: MODELS[id], id };
}

/** Fit options (constraints, initial values, weighting, robust / outliers, profile CIs) from the analysis options. */
export function nonlinFitOptions(o: AnalysisOptions, params: string[], sd?: number[]): FitOptions {
  const fixed: Record<string, number> = {};
  const bounds: Record<string, [number, number]> = {};
  const initial: Record<string, number> = {};
  for (const p of params) {
    const c = o.constraints?.[p];
    if (c?.mode === "fixed" && finite(c.value)) fixed[p] = c.value;
    if (c?.mode === "range") bounds[p] = [finite(c.lower) ? c.lower : -Infinity, finite(c.upper) ? c.upper : Infinity];
    const iv = o.initialValues?.[p];
    if (finite(iv)) initial[p] = iv;
  }
  return {
    fixed,
    bounds,
    initial,
    weighting: o.weighting ?? "none",
    sd,
    robust: !!o.robust,
    outlierQ: o.removeOutliers ? o.outlierQ ?? 1 : undefined,
    profile: !!o.profileCI,
    confidence: levelOf(o),
  };
}

const WEIGHT_LABEL: Record<string, string> = {
  none: "None (ordinary least squares)",
  "1/Y^2": "1/Y² (relative distances)",
  "1/Y": "1/Y",
  "1/X^2": "1/X²",
  "1/SD^2": "1/SD² (each point's SD)",
  poisson: "Poisson (1/Ŷ)",
};

interface NonlinFit {
  i: number;
  fit: FitResult | null;
  xs: number[];
  ys: number[];
  err?: string;
}

export function runNonlin(spec: AnalysisSpec, t: DataTable, res: ResultSheet, dsList: number[]): ResultSheet {
  const o = spec.options;
  const conf = levelOf(o);
  const alpha = alphaOf(o);
  const summaryMode = isSummaryMode(t);
  let model: CurveModel;
  let modelId: ModelId | null;
  try {
    ({ model, id: modelId } = nonlinModel(o));
  } catch (e) {
    if (e instanceof EquationError) return empty("Nonlinear regression", res.subtitle, `The equation can't be read: ${e.message} (at character ${e.position + 1}).`);
    return empty("Nonlinear regression", res.subtitle, (e as Error).message);
  }
  res.title = "Nonlinear regression";
  res.subtitle = `${model.name} — ${res.subtitle}`;
  const missingFixed = (modelId ? REQUIRED_FIXED[modelId] ?? [] : []).filter((p) => !(o.constraints?.[p]?.mode === "fixed" && finite(o.constraints[p]!.value)));
  if (missingFixed.length) return empty(res.title, res.subtitle, `This model needs fixed values for ${missingFixed.join(" and ")}: enter ${missingFixed.length > 1 ? "them" : "it"} under Constraints.`);
  const weighting = o.weighting ?? "none";
  const nUsed = usedRows(t);
  const fits: NonlinFit[] = dsList.map((i) => {
    let pts: Array<{ x: number; y: number; sd: number }>;
    if (summaryMode) {
      pts = [];
      for (let r = 0; r < nUsed; r++) {
        const x = usable(t, -1, 0, r);
        const s = summarize(t, i, r, { allowMissingN: true });
        if (x != null && s && Number.isFinite(s.mean)) pts.push({ x, y: s.mean, sd: s.sd });
      }
    } else {
      // SD of the replicates at each X (for 1/SD² weighting)
      const raw = xyPoints(t, i);
      const byRow = new Map<number, number[]>();
      raw.forEach((p) => byRow.set(p.row, [...(byRow.get(p.row) ?? []), p.y]));
      const sdOf = (r: number) => {
        const v = byRow.get(r)!;
        if (v.length < 2) return NaN;
        const m = v.reduce((a, b) => a + b, 0) / v.length;
        return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
      };
      pts = raw.map((p) => ({ x: p.x, y: p.y, sd: sdOf(p.row) }));
    }
    const nFree = model.params.length - Object.keys(nonlinFitOptions(o, model.params).fixed ?? {}).length;
    if (pts.length <= nFree) return { i, fit: null, xs: [], ys: [], err: "Too few data points" };
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    try {
      const fit = S.fitModel(model, xs, ys, nonlinFitOptions(o, model.params, weighting === "1/SD^2" ? pts.map((p) => p.sd) : undefined));
      if (!fit.params.every((p) => Number.isFinite(p.value))) return { i, fit: null, xs, ys, err: "The fit failed (no finite best-fit values)" };
      return { i, fit, xs, ys };
    } catch (e) {
      return { i, fit: null, xs, ys, err: (e as Error).message };
    }
  });
  const ok = fits.filter((f) => f.fit);
  const H = ["", ...fits.map((f) => dsTitle(t, f.i))];
  const v = (fn: (fit: FitResult) => string) => fits.map((x) => (x.fit ? fn(x.fit) : x.err ?? "—"));
  const rows: string[][] = [["Best-fit values", ...fits.map(() => "")]];
  model.params.forEach((p, k) => rows.push([p, ...v((fit) => (fit.params[k].fixed ? `${fmt(fit.params[k].value)} (fixed)` : `${fmt(fit.params[k].value)}${fit.params[k].atBound ? " (at a limit)" : ""}`))]));
  const derivedNames = ok[0]?.fit?.derived ?? [];
  derivedNames.forEach((d, k) => rows.push([d.name, ...v((fit) => fmt(fit.derived[k]?.value))]));
  // Cheng-Prusoff Ki from an IC50
  const icIdx = model.params.indexOf("LogIC50");
  const cp = icIdx >= 0 && finite(o.radioligand) && finite(o.kd) && o.kd > 0 && o.radioligand >= 0;
  if (cp) {
    rows.push(["Ki (Cheng-Prusoff)", ...v((fit) => fmt(S.chengPrusoff(Math.pow(10, fit.params[icIdx].value), o.radioligand!, o.kd!)))]);
    rows.push(["LogKi (Cheng-Prusoff)", ...v((fit) => fmt(Math.log10(S.chengPrusoff(Math.pow(10, fit.params[icIdx].value), o.radioligand!, o.kd!))))]);
  }
  const anyRobustOnly = !!o.robust && !o.removeOutliers;
  rows.push(["Std. Error", ...fits.map(() => "")]);
  model.params.forEach((p, k) => rows.push([p, ...v((fit) => (fit.params[k].fixed ? "—" : fmt(fit.params[k].se)))]));
  rows.push([`${pct(conf)} CI (asymptotic)`, ...fits.map(() => "")]);
  model.params.forEach((p, k) => rows.push([p, ...v((fit) => (fit.params[k].fixed ? "—" : fmtCI(fit.params[k].ci[0], fit.params[k].ci[1])))]));
  derivedNames.forEach((d, k) => {
    if (d.ci) rows.push([d.name, ...v((fit) => (fit.derived[k]?.ci ? fmtCI(fit.derived[k].ci![0], fit.derived[k].ci![1]) : "—"))]);
  });
  if (cp) rows.push(["Ki (Cheng-Prusoff)", ...v((fit) => (fit.params[icIdx].fixed ? "—" : fmtCI(S.chengPrusoff(Math.pow(10, fit.params[icIdx].ci[0]), o.radioligand!, o.kd!), S.chengPrusoff(Math.pow(10, fit.params[icIdx].ci[1]), o.radioligand!, o.kd!))))]);
  if (o.profileCI && ok.some((f) => f.fit!.params.some((p) => p.profileCI))) {
    const pf = (c?: [number, number]) => (!c ? "—" : `${Number.isFinite(c[0]) ? fmt(c[0]) : "(not found)"} to ${Number.isFinite(c[1]) ? fmt(c[1]) : "(not found)"}`);
    rows.push([`${pct(conf)} CI (profile likelihood)`, ...fits.map(() => "")]);
    model.params.forEach((p, k) => rows.push([p, ...v((fit) => (fit.params[k].fixed ? "—" : pf(fit.params[k].profileCI)))]));
    derivedNames.forEach((d, k) => {
      if (ok.some((f) => f.fit!.derived[k]?.profileCI)) rows.push([d.name, ...v((fit) => pf(fit.derived[k]?.profileCI))]);
    });
  }
  rows.push(["Dependency (0 = independent, 1 = redundant)", ...fits.map(() => "")]);
  model.params.forEach((p, k) => rows.push([p, ...v((fit) => (fit.params[k].fixed || !Number.isFinite(fit.params[k].dependency) ? "—" : fmt(fit.params[k].dependency, 3)))]));
  rows.push(["Goodness of Fit", ...fits.map(() => "")]);
  rows.push(["Degrees of Freedom", ...v((fit) => String(fit.df))]);
  rows.push([weighting === "none" ? "R squared" : "R squared (weighted)", ...v((fit) => fmt(fit.r2))]);
  rows.push([weighting === "none" ? "Sum of Squares" : "Weighted sum of squares", ...v((fit) => fmt(fit.ssRes))]);
  rows.push(["Sy.x", ...v((fit) => fmt(fit.syx))]);
  rows.push(["Convergence", ...v((fit) => (fit.converged ? `Converged (${fit.iterations} iterations)` : fit.message ?? "Not converged"))]);
  rows.push(["Fitting method", ...v((fit) => `${fit.robust ? "Robust" : "Least squares"}; weighting: ${WEIGHT_LABEL[fit.weighting] ?? fit.weighting}`)]);
  if (o.removeOutliers) rows.push([`Outliers removed (ROUT, Q = ${fmt(o.outlierQ ?? 1)}%)`, ...v((fit) => String(fit.outliers.length))]);
  rows.push(["Number of points analyzed", ...v((fit) => String(fit.n))]);
  const main: ResultSection = { title: "Curve fit results", table: { headers: H, rows }, note: model.equation + (anyRobustOnly ? " A robust fit gives best-fit values only (no SE or CI); choose outlier removal to get them." : "") };
  const f0 = ok[0];
  if (f0) {
    const fit = f0.fit!;
    const parts = fit.params
      .filter((p) => !p.fixed)
      .map((p) => `${p.name} = ${fmt(p.value)}${Number.isFinite(p.ci[0]) ? ` [${pct(conf)} CI ${fmtCI(p.ci[0], p.ci[1])}]` : ""}`);
    main.reportSentence = `${dsTitle(t, f0.i)} was fit to the ${sentenceModelName(model.name)} model by ${fit.robust ? "robust regression" : weighting === "none" ? "least-squares nonlinear regression" : `weighted (${weighting}) nonlinear regression`} (n = ${fit.n}${fit.outliers.length ? `, ${fit.outliers.length} outlier${fit.outliers.length === 1 ? "" : "s"} removed` : ""}): ${parts.join(", ")}; R² = ${fmt(fit.r2, 3)}.`;
  }
  res.sections.push(main);
  const amb = ok.filter((f) => f.fit!.ambiguous);
  if (amb.length)
    res.warning = `Ambiguous fit (${amb.map((f) => dsTitle(t, f.i)).join(", ")}): ${Array.from(new Set(amb.flatMap((f) => f.fit!.params.filter((p) => !p.fixed && p.dependency > 0.99).map((p) => p.name)))).join(", ") || "some parameters"} depend almost entirely on the other parameters, so their values are not well determined by these data. Constrain (fix) a parameter or collect data over a wider range of X.`;
  if (o.interpolate && o.unknowns) {
    const ys = o.unknowns
      .split(/[\s,;]+/)
      .filter((tok) => tok.trim() !== "")
      .map(Number)
      .filter((x) => Number.isFinite(x));
    const logX = !!modelId && modelId.startsWith("log_");
    res.sections.push({
      title: "Interpolated X values (unknowns)",
      table: {
        headers: ["Y", ...fits.map((f) => `${dsTitle(t, f.i)}: X`), ...(logX ? fits.map((f) => `${dsTitle(t, f.i)}: 10^X`) : [])],
        rows: ys.map((y) => {
          const xs = fits.map((f) => (f.fit?.inverse ? f.fit.inverse(y) : NaN));
          return [fmt(y), ...xs.map((x) => fmt(x)), ...(logX ? xs.map((x) => fmt(Math.pow(10, x))) : [])];
        }),
      },
    });
  }
  // goodness-of-fit tests and assumptions
  const checks: AssumptionCheck[] = [];
  const diag = fits.map((f) => (f.fit && f.fit.n > 2 ? S.fitDiagnostics(f.fit.x, f.fit.y, f.fit.x.map(f.fit.predict), f.fit.params.filter((p) => !p.fixed).length) : null));
  if (diag.some((d) => d)) {
    const dv = (fn: (d: S.FitDiagnostics) => string) => diag.map((d) => (d ? fn(d) : "—"));
    const anyRep = diag.some((d) => d?.replicates);
    res.sections.push({
      title: "Goodness of fit tests",
      table: {
        headers: H,
        rows: [
          ["Runs test: number of runs", ...dv((d) => (d.runs.nAbove && d.runs.nBelow ? `${d.runs.runs} (${fmt(d.runs.expected, 3)} expected)` : "—"))],
          ["Runs test: P (too few runs)", ...dv((d) => (d.runs.nAbove && d.runs.nBelow ? formatP(d.runs.p) : "—"))],
          ["Deviation from the model?", ...dv((d) => (d.runs.nAbove && d.runs.nBelow ? (d.runs.p < alpha ? "Significant" : "Not significant") : "—"))],
          ...(anyRep
            ? [
                ["Replicates test: lack of fit F (DFn, DFd)", ...dv((d) => (d.replicates ? `${fmt(d.replicates.f)} (${d.replicates.dfLackOfFit}, ${d.replicates.dfPureError})` : "No replicates"))],
                ["Replicates test: P", ...dv((d) => (d.replicates ? formatP(d.replicates.p) : "—"))],
                ["Adequate model?", ...dv((d) => (d.replicates ? (d.replicates.p < alpha ? "No: the curve misses the replicate means" : "Yes") : "—"))],
              ]
            : []),
          ["Residual normality (Shapiro-Wilk P)", ...dv((d) => {
            const sw = d.normality.find((x) => x.name.startsWith("Shapiro"));
            return sw && sw.ok ? formatP(sw.p) : "—";
          })],
        ],
      },
      note: "Runs test: are points above and below the curve in random order? Replicates test (replicate Y values only): is the scatter around the curve larger than the scatter among replicates?",
    });
    fits.forEach((f, k) => {
      const d = diag[k];
      if (!d) return;
      const nm = dsTitle(t, f.i);
      checks.push(normalityCheck(f.fit!.residuals, `residuals of ${nm}`, alpha));
      checks.push(runsCheck(d.runs, nm, alpha));
      if (d.replicates) checks.push(replicatesCheck(d.replicates, nm, alpha));
      if (!summaryMode && weighting === "none") {
        const h = homoscedasticityCheck(f.fit!.x, f.fit!.y, nm, alpha);
        if (h) checks.push(h);
      }
    });
  }
  res.assumptions = checks;
  // global fits and comparisons (ordinary least squares, no constraints)
  const plain = weighting === "none" && !o.robust && !o.removeOutliers && !Object.keys(nonlinFitOptions(o, model.params).fixed ?? {}).length && !Object.keys(nonlinFitOptions(o, model.params).bounds ?? {}).length;
  const shared = (o.shared ?? []).filter((n) => model.params.includes(n));
  let global: S.GlobalFit | null = null;
  const sets = () => ok.map((f) => ({ x: f.fit!.x, y: f.fit!.y }));
  if ((shared.length || o.compareParam) && ok.length >= 2 && !plain)
    res.sections.push({ title: "Global fit and parameter comparison", note: "Shared parameters and comparing a parameter between data sets use ordinary least squares without constraints, weighting or outlier removal; turn those off to use them." });
  if (plain && shared.length && ok.length >= 2) {
    global = S.fitGlobal(model, sets(), shared, conf);
    const gr: string[][] = [];
    model.params.forEach((pn, j) => gr.push([`${pn}${shared.includes(pn) ? " (shared)" : ""}`, ...global!.sets.map((st) => `${fmt(st.values[j])} ± ${fmt(st.se[j])}`)]));
    gr.push(["Sum of squares (global)", ...global.sets.map((_, k) => (k === 0 ? fmt(global!.ss) : ""))]);
    gr.push(["Degrees of freedom (global)", ...global.sets.map((_, k) => (k === 0 ? String(global!.df) : ""))]);
    gr.push(["Convergence", ...global.sets.map(() => (global!.converged ? "Converged" : "Not converged"))]);
    res.sections.push({ title: `Global fit — shared: ${shared.join(", ")}`, table: { headers: ["Best-fit value ± SE", ...ok.map((f) => dsTitle(t, f.i))], rows: gr }, note: "Shared parameters have one value fit to all data sets at once; the graph shows the global fit." });
  }
  if (plain && o.compareParam && model.params.includes(o.compareParam) && ok.length >= 2) {
    const pn = o.compareParam;
    const ssSep = ok.reduce((a, f) => a + f.fit!.ssRes, 0);
    const dfSep = ok.reduce((a, f) => a + f.fit!.df, 0);
    const g = S.fitGlobal(model, sets(), [pn], conf);
    const ft = S.extraSSFTest(g.ss, g.df, ssSep, dfSep);
    const nTot = ok.reduce((a, f) => a + f.fit!.n, 0);
    const kSep = ok.length * model.params.length;
    const ac = S.aiccCompare(S.aicc(g.ss, nTot, kSep - ok.length + 1), S.aicc(ssSep, nTot, kSep));
    const j = model.params.indexOf(pn);
    res.sections.push({
      title: `Does ${pn} differ between data sets?`,
      rows: [
        ["Null hypothesis", `${pn} is the same for all data sets`],
        ["Extra sum-of-squares F test: F (DFn, DFd)", `${fmt(ft.f)} (${ft.dfn}, ${ft.dfd})`],
        ...pRowsA(ft.p, alpha),
        ["Conclusion", ft.p < alpha ? `Reject the null hypothesis: ${pn} differs between data sets` : `Do not reject: one ${pn} fits all data sets`],
        [`Shared ${pn} (if the same)`, `${fmt(g.sets[0].values[j])} ± ${fmt(g.sets[0].se[j])}`],
        ["AICc: probability different", `${fmt(100 * ac.prob2, 3)}%`],
      ],
      reportSentence: `An extra sum-of-squares F test ${ft.p < alpha ? "showed" : "did not show"} that ${pn} differs between ${ok.map((f) => dsTitle(t, f.i)).join(" and ")} (F(${ft.dfn}, ${ft.dfd}) = ${fmt(ft.f)}, ${pText(ft.p)}).`,
    });
  }
  if (o.compareModel && o.compareModel !== modelId) {
    const alt = MODELS[o.compareModel];
    const crows: string[][] = [];
    const fo = (m: CurveModel) => nonlinFitOptions({ ...o, constraints: undefined, initialValues: undefined, profileCI: false, removeOutliers: false }, m.params);
    const cmp = ok.map((f) => {
      const a = f.fit!;
      let g: FitResult;
      try {
        g = S.fitModel(alt, a.x, a.y, { ...fo(alt), sd: undefined, weighting: a.weighting === "1/SD^2" ? "none" : a.weighting });
      } catch {
        return null;
      }
      const ka = a.params.filter((p) => !p.fixed).length;
      const kg = g.params.length;
      const simplerIsA = ka <= kg;
      const [s1, s2] = simplerIsA ? [a, g] : [g, a];
      const ft = s1.df > s2.df ? S.extraSSFTest(s1.ssRes, s1.df, s2.ssRes, s2.df) : null;
      const ac = S.aiccCompare(S.aicc(a.ssRes, a.n, ka), S.aicc(g.ssRes, g.n, kg));
      return { a, g, ft, ac, simplerIsA };
    });
    const cv = (fn: (c: NonNullable<(typeof cmp)[number]>) => string) => cmp.map((c) => (c ? fn(c) : "Fit failed"));
    crows.push([`SS: ${model.name}`, ...cv((c) => fmt(c.a.ssRes))]);
    crows.push([`SS: ${alt.name}`, ...cv((c) => fmt(c.g.ssRes))]);
    crows.push(["DF (model 1, model 2)", ...cv((c) => `${c.a.df}, ${c.g.df}`)]);
    crows.push(["Extra sum-of-squares F test: F (DFn, DFd)", ...cv((c) => (c.ft ? `${fmt(c.ft.f)} (${c.ft.dfn}, ${c.ft.dfd})` : "Same number of parameters"))]);
    crows.push(["P value", ...cv((c) => (c.ft ? formatP(c.ft.p) : "—"))]);
    crows.push(["Preferred model (F test)", ...cv((c) => (c.ft ? ((c.ft.p < alpha) === c.simplerIsA ? alt.name : model.name) : "—"))]);
    crows.push(["AICc difference (model 2 - model 1)", ...cv((c) => fmt(c.ac.delta))]);
    crows.push(["Probability model 1 is correct (AICc)", ...cv((c) => `${fmt(100 * c.ac.prob1, 3)}%`)]);
    crows.push(["Preferred model (AICc)", ...cv((c) => (c.ac.prob1 >= 0.5 ? model.name : alt.name))]);
    res.sections.push({ title: "Compare models", table: { headers: ["Model 1 vs. model 2", ...ok.map((f) => dsTitle(t, f.i))], rows: crows }, note: "The F test is valid only when the simpler model is a special case of the other (nested models); AICc can compare any two models. Model 2 is fit without constraints." });
  }
  if (global) global.sets.forEach((st, k) => res.curves.push({ ds: ok[k].i, predict: st.predict, band: st.band, xMin: Math.min(...ok[k].fit!.x), xMax: Math.max(...ok[k].fit!.x) }));
  else
    ok.forEach((f) => {
      const fit = f.fit!;
      const hasSE = fit.params.some((p) => !p.fixed && Number.isFinite(p.se));
      res.curves.push({ ds: f.i, predict: fit.predict, band: hasSE ? fit.band : undefined, predBand: hasSE ? fit.predictionBand : undefined, xMin: Math.min(...f.xs), xMax: Math.max(...f.xs) });
    });
  return res;
}

/** Extra nonlinear-regression options: own equation, constraints, initial values, weighting, robust fit, outliers, profile CIs. */
export function NonlinFitOptions({ opts, set }: AnalysisOptionsProps) {
  let params: string[] = [];
  let eqError: { message: string; position: number } | null = null;
  try {
    params = nonlinModel(opts).model.params;
  } catch (e) {
    eqError = e instanceof EquationError ? { message: e.message, position: e.position } : { message: (e as Error).message, position: -1 };
  }
  const required = opts.useEquation ? [] : REQUIRED_FIXED[opts.model ?? "log_agonist_4pl"] ?? [];
  const cons = opts.constraints ?? {};
  const setCons = (p: string, patch: Partial<NonNullable<AnalysisOptions["constraints"]>[string]>) => set({ constraints: { ...cons, [p]: { ...(cons[p] ?? { mode: "free" }), ...patch } } });
  const init = opts.initialValues ?? {};
  const isIC = !opts.useEquation && MODELS[opts.model ?? "log_agonist_4pl"].params.includes("LogIC50");
  const eq = opts.equation ?? "";
  return (
    <>
      <Box title="Your own equation">
        <Check label="Fit this equation instead of the model chosen above" checked={!!opts.useEquation} onChange={(v) => set({ useEquation: v, shared: [], compareParam: "" })} />
        {opts.useEquation && (
          <>
            <textarea
              className="mt-1 w-full rounded border border-sp-border bg-white px-2 py-1 font-mono text-[12px] outline-none focus:border-[#1a73e8]"
              rows={3}
              value={eq}
              placeholder={"Y = Bottom + (Top-Bottom)/(1+10^((LogEC50-X)*Hill))"}
              onChange={(e) => set({ equation: e.target.value })}
            />
            {eqError ? (
              <div className="mt-1 text-[11.5px] text-[#b3261e]">
                {eqError.message}
                {eqError.position >= 0 && (
                  <div className="font-mono">
                    {eq.split("\n").join(" ")}
                    <br />
                    {" ".repeat(Math.max(0, eqError.position))}^
                  </div>
                )}
              </div>
            ) : (
              <Hint>Parameters: {params.join(", ")}. Use X for the independent variable; several lines may define intermediate values. Functions: exp, ln, log, sqrt, abs, sin, cos, min, max, if(…).</Hint>
            )}
          </>
        )}
      </Box>
      {params.length > 0 && (
        <Box title="Constraints and initial values">
          {required.length > 0 && <div className="mb-1 text-[11.5px] text-[#8a4b00]">This model can't estimate {required.join(" and ")} from the data: enter a fixed value for {required.length > 1 ? "each" : "it"}.</div>}
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-left text-[11px] text-[#4f6479]">
                <th className="font-medium">Parameter</th>
                <th className="font-medium">Constraint</th>
                <th className="font-medium">Value / limits</th>
                <th className="font-medium">Initial value</th>
              </tr>
            </thead>
            <tbody>
              {params.map((p) => {
                const c = cons[p] ?? { mode: required.includes(p) ? "fixed" : "free" };
                const mode = required.includes(p) ? "fixed" : c.mode;
                return (
                  <tr key={p}>
                    <td className="pr-2">{p}</td>
                    <td className="pr-2">
                      {required.includes(p) ? (
                        "Fixed (required)"
                      ) : (
                        <Select
                          value={mode}
                          onChange={(v) => setCons(p, { mode: v })}
                          options={[
                            { value: "free", label: "Free" },
                            { value: "fixed", label: "Fixed to" },
                            { value: "range", label: "Between" },
                          ]}
                        />
                      )}
                    </td>
                    <td className="pr-2">
                      {mode === "fixed" && <NumInput key={`${p}-v`} value={c.value ?? null} onChange={(v) => setCons(p, { mode: "fixed", value: v })} width={80} />}
                      {mode === "range" && (
                        <span className="flex items-center gap-1">
                          <NumInput key={`${p}-lo`} value={c.lower ?? null} onChange={(v) => setCons(p, { lower: v })} width={64} placeholder="min" />
                          <NumInput key={`${p}-hi`} value={c.upper ?? null} onChange={(v) => setCons(p, { upper: v })} width={64} placeholder="max" />
                        </span>
                      )}
                    </td>
                    <td>{mode !== "fixed" && <NumInput key={`${p}-i`} value={init[p] ?? null} onChange={(v) => set({ initialValues: Object.fromEntries(Object.entries({ ...init, [p]: v }).filter(([, x]) => x != null)) as Record<string, number> })} width={70} placeholder="auto" />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Hint>Leave the initial value blank to let Finch estimate it from the data.</Hint>
        </Box>
      )}
      <Box title="Fitting method">
        <Field label="Weighting">
          <Select value={opts.weighting ?? "none"} onChange={(v) => set({ weighting: v })} width={240} options={(["none", "1/Y^2", "1/Y", "1/X^2", "1/SD^2", "poisson"] as const).map((w) => ({ value: w, label: WEIGHT_LABEL[w] }))} />
        </Field>
        <Check label="Robust fit (resistant to outliers; best-fit values only)" checked={!!opts.robust} onChange={(v) => set({ robust: v })} />
        <Check label="Find and remove outliers (ROUT), then refit" checked={!!opts.removeOutliers} onChange={(v) => set({ removeOutliers: v })} />
        {opts.removeOutliers && (
          <Field label="Q (max. false discovery rate, %)">
            <Select value={opts.outlierQ ?? 1} onChange={(v) => set({ outlierQ: v })} options={[0.1, 0.5, 1, 2, 5, 10].map((q) => ({ value: q, label: `${q}%` }))} />
          </Field>
        )}
        <Check label="Profile-likelihood confidence intervals (slower; better for asymmetric intervals)" checked={!!opts.profileCI} onChange={(v) => set({ profileCI: v })} />
      </Box>
      {isIC && (
        <Box title="Ki from IC50 (Cheng-Prusoff, optional)">
          <Field label="Radioligand concentration">
            <NumInput value={opts.radioligand ?? null} onChange={(v) => set({ radioligand: v })} />
          </Field>
          <Field label="Radioligand Kd (same units)">
            <NumInput value={opts.kd ?? null} onChange={(v) => set({ kd: v })} />
          </Field>
          <Hint>Ki = IC50 / (1 + [radioligand]/Kd), in the units of 10^X.</Hint>
        </Box>
      )}
    </>
  );
}

// ---------------------------------------------------------------- multiple linear and logistic regression

/** Variables (by data-set index) chosen as categorical / interacting, limited to the chosen X variables. */
function modelTerms(o: AnalysisOptions, xs: number[]) {
  const categorical = (o.categorical ?? []).filter((i) => xs.includes(i));
  const seen = new Set<string>();
  const interactions = (o.interactions ?? []).filter(([a, b]) => {
    const key = `${Math.min(a, b)}:${Math.max(a, b)}`;
    if (a === b || !xs.includes(a) || !xs.includes(b) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { categorical, interactions };
}

export function runMultreg(spec: AnalysisSpec, t: DataTable, res: ResultSheet): ResultSheet {
  const o = spec.options;
  const conf = levelOf(o);
  const alpha = alphaOf(o);
  const yv = o.yVar ?? t.datasets.length - 1;
  const xs = (o.xVars ?? []).filter((i) => i !== yv && i < t.datasets.length);
  res.title = "Multiple linear regression";
  if (!xs.length) return empty(res.title, res.subtitle, "Choose at least one X (predictor) variable.");
  const { y, X, dropped } = mvRows(t, yv, xs);
  const names = xs.map((i) => dsTitle(t, i));
  res.subtitle = `Y = ${dsTitle(t, yv)} · X = ${names.join(", ")}`;
  const { categorical, interactions } = modelTerms(o, xs);
  let r: S.MultipleLinearResult;
  let lm: S.LinearModelResult | null = null;
  try {
    if (categorical.length || interactions.length) {
      const preds: S.PredictorSpec[] = xs.map((i, j) => ({ name: names[j], values: X.map((row) => row[j]), type: categorical.includes(i) ? "categorical" : "numeric" }));
      lm = S.linearModel(y, preds, interactions.map(([a, b]) => [names[xs.indexOf(a)], names[xs.indexOf(b)]]));
      r = lm;
    } else r = S.multipleLinearRegression(y, X, names);
  } catch (e) {
    return empty(res.title, res.subtitle, (e as Error).message);
  }
  const tc = tq(conf, r.dfResid);
  const ci = (c: S.CoefRow): [number, number] => [c.estimate - tc * c.se, c.estimate + tc * c.se];
  const main: ResultSection = {
    title: "Parameter estimates",
    table: {
      headers: ["Variable", "Estimate", "SE", `${pct(conf)} CI`, "|t|", "P value", "Summary", "VIF"],
      rows: r.coefs.map((c, j) => [c.name, fmt(c.estimate), fmt(c.se), fmtCI(...ci(c)), fmt(Math.abs(c.stat)), formatP(c.p), stars(c.p), j === 0 ? "" : fmt(r.vif[j - 1])]),
    },
    note: categorical.length ? `Categorical variables are coded as indicator (dummy) columns; each level is compared with the first (reference) level: ${categorical.map((i) => names[xs.indexOf(i)]).join(", ")}.` : undefined,
  };
  const terms = r.coefs
    .slice(1)
    .map((c) => `${c.name}: β = ${fmt(c.estimate)} [${pct(conf)} CI ${fmtCI(...ci(c))}], ${pText(c.p)}`)
    .join("; ");
  main.reportSentence = `Multiple linear regression of ${dsTitle(t, yv)} on ${names.join(", ")} (n = ${r.n}) explained ${fmt(100 * r.r2, 3)}% of the variance (R² = ${fmt(r.r2, 3)}, adjusted R² = ${fmt(r.adjR2, 3)}; F(${r.p}, ${r.dfResid}) = ${fmt(r.f)}, ${pText(r.pF)}). ${terms}.`;
  res.sections.push(main);
  res.sections.push({
    title: "Goodness of fit",
    rows: [
      ["R squared", fmt(r.r2)],
      ["Adjusted R squared", fmt(r.adjR2)],
      ["Sy.x (residual SD)", fmt(r.sigma)],
      ["AICc", fmt(r.aicc)],
    ],
  });
  res.sections.push({
    title: "Analysis of variance (is the model better than the mean alone?)",
    table: {
      headers: ["Source", "SS", "DF", "MS", "F (DFn, DFd)", "P value"],
      rows: [
        ["Regression", fmt(r.ssReg), String(r.p), fmt(r.ssReg / r.p), `F (${r.p}, ${r.dfResid}) = ${fmt(r.f)}`, formatP(r.pF)],
        ["Residual", fmt(r.ssResid), String(r.dfResid), fmt(r.ssResid / r.dfResid), "", ""],
        ["Total", fmt(r.ssTotal), String(r.n - 1), "", "", ""],
      ],
    },
  });
  if (lm)
    res.sections.push({
      title: "Effect of each term (sequential sums of squares)",
      table: { headers: ["Term", "DF", "SS", "MS", "F", "P value"], rows: lm.anova.map((a) => [a.term === "Residuals" ? "Residual" : a.term, String(a.df), fmt(a.ss), fmt(a.ms), Number.isFinite(a.f) ? fmt(a.f) : "", Number.isFinite(a.p) ? formatP(a.p) : ""]) },
      note: "Each term is tested after the terms listed above it (type I sums of squares), so the order matters for correlated predictors.",
    });
  const maxVif = Math.max(...r.vif);
  res.sections.push({
    title: "Data summary",
    rows: [
      ["Rows analyzed", String(r.n)],
      ["Rows skipped (missing or excluded values)", String(dropped)],
      ["Multicollinearity", maxVif > 10 ? `Severe (largest VIF = ${fmt(maxVif)})` : maxVif > 5 ? `Moderate (largest VIF = ${fmt(maxVif)})` : "Not a concern (all VIF < 5)"],
    ],
  });
  const checks: AssumptionCheck[] = [normalityCheck(r.residuals, "residuals", alpha)];
  if (r.n >= 5) {
    const sp = S.spearman(r.residuals.map(Math.abs), r.fitted);
    if (Number.isFinite(sp.p)) checks.push({ name: "Equal scatter (homoscedasticity)", ok: sp.p >= alpha, detail: `Spearman correlation of |residual| with the fitted value: r = ${fmt(sp.r, 3)}, ${pText(sp.p)}${sp.p >= alpha ? "." : ": the scatter changes with the predicted value."}` });
  }
  const vc = vifCheck(r.vif);
  if (vc) checks.push(vc);
  res.assumptions = checks;
  res.forest = { rows: r.coefs.slice(1).map((c) => ({ label: c.name, estimate: c.estimate, lower: ci(c)[0], upper: ci(c)[1] })), nullValue: 0, axisTitle: `Coefficient (${pct(conf)} CI)`, level: 100 * conf };
  return res;
}

export function runLogistic(spec: AnalysisSpec, t: DataTable, res: ResultSheet): ResultSheet {
  const o = spec.options;
  const conf = levelOf(o);
  const alpha = alphaOf(o);
  const yv = o.yVar ?? t.datasets.length - 1;
  const xs = (o.xVars ?? []).filter((i) => i !== yv && i < t.datasets.length);
  res.title = "Multiple logistic regression";
  if (!xs.length) return empty(res.title, res.subtitle, "Choose at least one X (predictor) variable.");
  const { y, X, dropped } = mvRows(t, yv, xs);
  const names = xs.map((i) => dsTitle(t, i));
  res.subtitle = `Y = ${dsTitle(t, yv)} · X = ${names.join(", ")}`;
  if (y.some((v) => v !== 0 && v !== 1)) return empty(res.title, res.subtitle, `The Y variable (${dsTitle(t, yv)}) must contain only 0 and 1.`);
  if (y.length < xs.length + 2 || !y.includes(0) || !y.includes(1))
    return empty(res.title, res.subtitle, `Logistic regression needs more complete rows (Y and every X filled in), with both 0s and 1s in ${dsTitle(t, yv)}; ${y.length} complete row${y.length === 1 ? "" : "s"} found.`);
  let r: S.LogisticResult;
  try {
    r = S.logisticRegression(y, X, names);
  } catch (e) {
    return empty(res.title, res.subtitle, (e as Error).message);
  }
  const z = zq(conf);
  const ci = (c: S.CoefRow): [number, number] => [c.estimate - z * c.se, c.estimate + z * c.se];
  res.sections.push({
    title: "Parameter estimates",
    table: {
      headers: ["Variable", "β", "SE", `${pct(conf)} CI of β`, "|Z|", "P value", "Summary"],
      rows: r.coefs.map((c) => [c.name, fmt(c.estimate), fmt(c.se), fmtCI(...ci(c)), fmt(Math.abs(c.stat)), formatP(c.p), stars(c.p)]),
    },
  });
  const ors = r.coefs.map((c) => ({ name: c.name, or: Math.exp(c.estimate), ci: ci(c).map(Math.exp) as [number, number], p: c.p }));
  const pr2 = S.pseudoR2(r.deviance, r.nullDeviance, r.n);
  const orSection: ResultSection = {
    title: "Odds ratios",
    table: { headers: ["Variable", "Odds ratio", `${pct(conf)} CI (Wald)`], rows: ors.map((x, j) => [j === 0 ? "Intercept (odds when all X = 0)" : x.name, fmt(x.or), fmtCI(x.ci[0], x.ci[1])]) },
    reportSentence: `In a logistic regression of ${dsTitle(t, yv)} on ${names.join(", ")} (n = ${r.n}, ${r.events} events), ${ors
      .slice(1)
      .map((x) => `${x.name} had an odds ratio of ${fmt(x.or, 3)} [${pct(conf)} CI ${fmtCI(x.ci[0], x.ci[1])}] (${pText(x.p)})`)
      .join("; ")}; likelihood-ratio χ²(${r.lr.df}) = ${fmt(r.lr.chi2)}, ${pText(r.lr.p)}, Nagelkerke R² = ${fmt(pr2.nagelkerke, 3)}, area under the ROC curve = ${fmt(r.auc, 3)}.`,
  };
  // the sentence belongs to the main (first) section
  res.sections[0].reportSentence = orSection.reportSentence;
  delete orSection.reportSentence;
  res.sections.push(orSection);
  res.sections.push({
    title: "Model tests and goodness of fit",
    rows: [
      ["Likelihood ratio test (vs. intercept only)", `χ² = ${fmt(r.lr.chi2)}, df = ${r.lr.df}, P ${formatP(r.lr.p).startsWith("<") ? "" : "= "}${formatP(r.lr.p)}`],
      ["Deviance (null deviance)", `${fmt(r.deviance)} (${fmt(r.nullDeviance)})`],
      ["AIC", fmt(r.aic)],
      ["Tjur's R squared", fmt(r.tjurR2)],
      ["McFadden's pseudo R squared", fmt(r.mcFaddenR2)],
      ["Cox-Snell R squared", fmt(pr2.coxSnell)],
      ["Nagelkerke R squared", fmt(pr2.nagelkerke)],
      ["Area under the ROC curve", fmt(r.auc)],
      ["Hosmer-Lemeshow", r.hosmerLemeshow ? `χ² = ${fmt(r.hosmerLemeshow.chi2)}, df = ${r.hosmerLemeshow.df}, P = ${formatP(r.hosmerLemeshow.p)}` : "Too few rows"],
    ],
  });
  const cut = finite(o.cutoff) && o.cutoff > 0 && o.cutoff < 1 ? o.cutoff : 0.5;
  const c = S.classificationTable(y, r.probabilities, cut);
  const pc = (a: number, b: number) => (b ? `${fmt((100 * a) / b)}%` : "—");
  res.sections.push({
    title: `Classification (cutoff = ${fmt(cut)})`,
    table: {
      headers: ["", "Predicted 0", "Predicted 1", "Total", "% correctly classified"],
      rows: [
        ["Observed 0", String(c.tn), String(c.fp), String(c.tn + c.fp), pc(c.tn, c.tn + c.fp)],
        ["Observed 1", String(c.fn), String(c.tp), String(c.fn + c.tp), pc(c.tp, c.fn + c.tp)],
        ["Total", String(c.tn + c.fn), String(c.fp + c.tp), String(r.n), pc(c.tn + c.tp, r.n)],
      ],
    },
    note: `Sensitivity ${pc(c.tp, c.tp + c.fn)}, specificity ${pc(c.tn, c.tn + c.fp)}, positive predictive value ${pc(c.tp, c.tp + c.fp)}, negative predictive value ${pc(c.tn, c.tn + c.fn)}. A row is predicted 1 when its fitted probability is at least ${fmt(cut)}.`,
  });
  res.sections.push({
    title: "Data summary",
    rows: [
      ["Rows analyzed", String(r.n)],
      ["Number of 1s (events)", String(r.events)],
      ["Number of 0s", String(r.n - r.events)],
      ["Rows skipped (missing or excluded values)", String(dropped)],
      ["Converged", r.converged ? "Yes" : "No"],
    ],
  });
  if (r.separation) res.warning = "Perfect or quasi-complete separation: an X variable predicts the outcome (almost) perfectly, so its odds ratio is not estimable.";
  else if (r.events < 10 * xs.length || r.n - r.events < 10 * xs.length) res.warning = `Fewer than 10 events per X variable (${Math.min(r.events, r.n - r.events)} for ${xs.length}): estimates may be unstable.`;
  const checks: AssumptionCheck[] = [epvCheck(Math.min(r.events, r.n - r.events), xs.length, "events (the rarer outcome)")];
  checks.push({ name: "No separation", ok: !r.separation, detail: r.separation ? "An X variable predicts the outcome (almost) perfectly." : "No X variable predicts the outcome perfectly." });
  if (r.hosmerLemeshow) checks.push({ name: "Calibration (Hosmer-Lemeshow)", ok: r.hosmerLemeshow.p >= alpha, detail: `χ²(${r.hosmerLemeshow.df}) = ${fmt(r.hosmerLemeshow.chi2)}, ${pText(r.hosmerLemeshow.p)}${r.hosmerLemeshow.p >= alpha ? ": predicted and observed event rates agree." : ": predicted probabilities don't match the observed rates."}` });
  if (xs.length >= 2) {
    try {
      const vc = vifCheck(S.multipleLinearRegression(y, X).vif);
      if (vc) checks.push(vc);
    } catch {
      checks.push({ name: "Multicollinearity (VIF)", ok: false, detail: "The X variables are collinear (one is a combination of the others)." });
    }
  }
  res.assumptions = checks;
  res.forest = { rows: ors.slice(1).map((x) => ({ label: x.name, estimate: x.or, lower: x.ci[0], upper: x.ci[1] })), ratio: true, nullValue: 1, axisTitle: `Odds ratio (${pct(conf)} CI)`, level: 100 * conf };
  return res;
}

/** Extra options for multiple linear regression (categorical X, interactions) and logistic regression (cutoff). */
export function MultivarModelOptions({ type, t, opts, set }: AnalysisOptionsProps & { type: AnalysisType }) {
  const yv = opts.yVar ?? 0;
  const xs = (opts.xVars ?? []).filter((i) => i !== yv && i < t.datasets.length);
  if (type === "logistic")
    return (
      <Field label="Classification cutoff (probability)">
        <NumInput value={opts.cutoff ?? 0.5} onChange={(v) => v != null && v > 0 && v < 1 && set({ cutoff: v })} />
      </Field>
    );
  const cat = opts.categorical ?? [];
  const inter = opts.interactions ?? [];
  const pairs: Array<[number, number]> = [];
  for (let a = 0; a < xs.length; a++) for (let b = a + 1; b < xs.length; b++) pairs.push([xs[a], xs[b]]);
  const has = (a: number, b: number) => inter.some(([p, q]) => (p === a && q === b) || (p === b && q === a));
  if (!xs.length) return null;
  return (
    <Box title="Model terms">
      <div className="text-[12px]">Treat as categorical (each value is a group, not a number):</div>
      <div className="flex flex-wrap gap-x-3">
        {xs.map((i) => (
          <Check key={i} label={dsTitle(t, i)} checked={cat.includes(i)} onChange={(v) => set({ categorical: v ? [...cat, i] : cat.filter((x) => x !== i) })} />
        ))}
      </div>
      {pairs.length > 0 && (
        <>
          <div className="mt-1 text-[12px]">Interactions (does the effect of one X depend on another?):</div>
          <div className="max-h-28 overflow-auto">
            {pairs.map(([a, b]) => (
              <Check key={`${a}:${b}`} label={`${dsTitle(t, a)} × ${dsTitle(t, b)}`} checked={has(a, b)} onChange={(v) => set({ interactions: v ? [...inter, [a, b]] : inter.filter(([p, q]) => !((p === a && q === b) || (p === b && q === a))) })} />
            ))}
          </div>
        </>
      )}
    </Box>
  );
}

// ---------------------------------------------------------------- area under the curve

export function runAuc(spec: AnalysisSpec, t: DataTable, res: ResultSheet, dsList: number[]): ResultSheet {
  const o = spec.options;
  const conf = levelOf(o);
  const base = o.baseline ?? 0;
  res.title = "Area under the curve";
  const nUsed = usedRows(t);
  const rs = dsList.map((i) => {
    const pts: Array<{ x: number; y: number; sem?: number; n?: number }> = [];
    for (let r = 0; r < nUsed; r++) {
      const x = usable(t, -1, 0, r);
      if (x == null) continue;
      const s = summarize(t, i, r);
      if (!s) continue;
      pts.push({ x, y: s.mean, sem: s.n > 1 ? s.sem : undefined, n: s.n });
    }
    const a = S.areaUnderCurve(pts, base);
    // CI at the chosen confidence level (same degrees of freedom as areaUnderCurve)
    if (a.se != null) {
      const dfs = pts.reduce((acc, q) => acc + Math.max(0, (q.n ?? 2) - 1), 0);
      const crit = dfs > 0 ? tq(conf, dfs) : zq(conf);
      a.ci = [a.total - crit * a.se, a.total + crit * a.se];
    }
    return a;
  });
  const f0 = rs[0];
  res.sections.push({
    title: "Area under curve",
    table: {
      headers: ["", ...dsList.map((i) => dsTitle(t, i))],
      rows: [
        ["Baseline", ...rs.map(() => fmt(base))],
        ["Total area", ...rs.map((r) => fmt(r.total))],
        ["Std. Error", ...rs.map((r) => (r.se != null ? fmt(r.se) : "—"))],
        [`${pct(conf)} confidence interval`, ...rs.map((r) => (r.ci ? fmtCI(r.ci[0], r.ci[1]) : "—"))],
        ["Positive area", ...rs.map((r) => fmt(r.positive))],
        ["Negative area", ...rs.map((r) => fmt(r.negative))],
        ["Number of peaks", ...rs.map((r) => String(r.peaks.length))],
        ["First X", ...rs.map((r) => fmt(r.xMin))],
        ["Last X", ...rs.map((r) => fmt(r.xMax))],
        ["Number of points", ...rs.map((r) => String(r.n))],
      ],
    },
    note: "Trapezoid rule on the mean Y at each X. The SE is propagated from the SEM of replicates at each X.",
    reportSentence: f0
      ? `The area under the curve of ${dsTitle(t, dsList[0])} from X = ${fmt(f0.xMin)} to ${fmt(f0.xMax)} (trapezoid rule, baseline Y = ${fmt(base)}) was ${fmt(f0.total)}${f0.se != null && f0.ci ? ` (SE ${fmt(f0.se)}; ${pct(conf)} CI ${fmtCI(f0.ci[0], f0.ci[1])})` : ""}.`
      : undefined,
  });
  rs.forEach((r, k) => {
    if (r.peaks.length)
      res.sections.push({
        title: `Peaks: ${dsTitle(t, dsList[k])}`,
        table: { headers: ["Peak", "Start X", "End X", "Peak X", "Peak Y", "Area", "% of positive area"], rows: r.peaks.map((p, j) => [String(j + 1), fmt(p.start), fmt(p.end), fmt(p.peakX), fmt(p.peakY), fmt(p.area), fmt((100 * p.area) / r.positive)]) },
      });
  });
  return res;
}

// ---------------------------------------------------------------- new analyses

const dsListOf = (t: DataTable, o: AnalysisOptions) => (o.datasets ?? all(t)).filter((i) => i < t.datasets.length);
const header = (type: string, t: DataTable): ResultSheet => empty(type, `Data table: ${t.name}`);

/** XY points of a data set (each replicate a point; the means in mean/SD/N tables). */
function xyData(t: DataTable, i: number): { x: number[]; y: number[] } {
  const pts = xyPoints(t, i);
  return { x: pts.map((p) => p.x), y: pts.map((p) => p.y) };
}

// (a) Deming regression
function runDeming(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const conf = levelOf(o);
  const alpha = alphaOf(o);
  const lambda = finite(o.errorRatio) && o.errorRatio > 0 ? o.errorRatio : 1;
  const res = header("Deming regression", t);
  const list = dsListOf(t, o);
  const fits = list.map((i) => {
    const d = xyData(t, i);
    try {
      return { i, d, r: S.demingRegression(d.x, d.y, { lambda, confidence: conf }), err: undefined as string | undefined };
    } catch (e) {
      return { i, d, r: null, err: (e as Error).message };
    }
  });
  const v = (fn: (r: S.DemingResult) => string) => fits.map((f) => (f.r ? fn(f.r) : f.err ?? "—"));
  const f0 = fits.find((f) => f.r);
  res.sections.push({
    title: "Best-fit values",
    table: {
      headers: ["", ...fits.map((f) => dsTitle(t, f.i))],
      rows: [
        ["Slope", ...v((r) => `${fmt(r.slope)} ± ${fmt(r.seSlope)}`)],
        ["Y-intercept", ...v((r) => `${fmt(r.intercept)} ± ${fmt(r.seIntercept)}`)],
        [`Slope ${pct(conf)} CI`, ...v((r) => fmtCI(r.slopeCI[0], r.slopeCI[1]))],
        [`Y-intercept ${pct(conf)} CI`, ...v((r) => fmtCI(r.interceptCI[0], r.interceptCI[1]))],
        ["Slope differs from 1?", ...v((r) => (r.slopeCI[0] > 1 || r.slopeCI[1] < 1 ? "Yes (CI excludes 1)" : "No (CI includes 1)"))],
        ["Intercept differs from 0?", ...v((r) => (r.interceptCI[0] > 0 || r.interceptCI[1] < 0 ? "Yes (CI excludes 0)" : "No (CI includes 0)"))],
        ["Error ratio (Y error SD² / X error SD²)", ...v((r) => fmt(r.lambda))],
        ["Standard errors", ...v((r) => (r.seMethod === "jackknife" ? "Jackknife" : "Analytic"))],
        ["Equation", ...v((r) => `Y = ${fmt(r.slope)}*X ${r.intercept >= 0 ? "+" : "-"} ${fmt(Math.abs(r.intercept))}`)],
        ["Number of points", ...v((r) => String(r.n))],
      ],
    },
    note: "Deming regression allows for measurement error in both X and Y. An error ratio of 1 gives orthogonal regression (equal errors).",
    reportSentence: f0?.r
      ? `Deming regression (error ratio ${fmt(lambda)}) of ${dsTitle(t, f0.i)} on ${t.xTitle || "X"} (n = ${f0.r.n}) gave a slope of ${fmt(f0.r.slope)} [${pct(conf)} CI ${fmtCI(f0.r.slopeCI[0], f0.r.slopeCI[1])}] and an intercept of ${fmt(f0.r.intercept)} [${pct(conf)} CI ${fmtCI(f0.r.interceptCI[0], f0.r.interceptCI[1])}].`
      : undefined,
  });
  if (!f0) res.error = fits[0]?.err ?? "No data.";
  res.assumptions = fits.filter((f) => f.r).map((f) => runsCheck(S.fitDiagnostics(f.d.x, f.d.y, f.d.x.map(f.r!.predict), 2).runs, `linearity of ${dsTitle(t, f.i)}`, alpha));
  fits.forEach((f) => {
    if (f.r) res.curves.push({ ds: f.i, predict: f.r.predict, xMin: Math.min(...f.d.x), xMax: Math.max(...f.d.x) });
  });
  return res;
}

function DemingOptions({ opts, set }: AnalysisOptionsProps) {
  return (
    <>
      <Field label="Error ratio: SD² of Y errors / SD² of X errors">
        <NumInput value={opts.errorRatio ?? 1} onChange={(v) => v != null && v > 0 && set({ errorRatio: v })} />
      </Field>
      <Hint>Use 1 when both methods are equally precise. Each data set is fit separately (Y = the data set, X = the X column).</Hint>
    </>
  );
}

// (b) Bland-Altman
const BA_LABEL = { difference: "Difference (A − B)", ratio: "Ratio (A / B)", percent: "% difference (100 × (A − B) / average)" } as const;

function runBlandAltman(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const conf = levelOf(o);
  const alpha = alphaOf(o);
  const mode = o.baMode ?? "difference";
  const res = header("Bland-Altman method comparison", t);
  if (isSummaryMode(t)) return empty(res.title, res.subtitle, "Bland-Altman analysis needs the raw paired values.");
  const a = o.a ?? 0;
  const b = o.b ?? 1;
  const bad = pairProblem(t, a, b);
  if (bad) return empty(res.title, res.subtitle, bad);
  let r: S.BlandAltmanResult;
  try {
    r = S.blandAltman(columnValues(t, a), columnValues(t, b), { mode, confidence: conf });
  } catch (e) {
    return empty(res.title, res.subtitle, (e as Error).message);
  }
  const A = dsTitle(t, a);
  const B = dsTitle(t, b);
  res.subtitle = `${A} vs. ${B} — ${res.subtitle}`;
  const unit = mode === "percent" ? "%" : "";
  res.sections.push({
    title: "Agreement",
    rows: [
      ["Compared as", mode === "ratio" ? `Ratio (${A} / ${B})` : mode === "percent" ? `% difference (100 × (${A} − ${B}) / average)` : `Difference (${A} − ${B})`],
      ["Bias (mean)", `${fmt(r.bias)}${unit}`],
      ["SD of the " + (mode === "ratio" ? "ratios" : "differences"), `${fmt(r.sd)}${unit}`],
      [`${pct(conf)} CI of the bias`, fmtCI(r.biasCI[0], r.biasCI[1])],
      ["95% limits of agreement", `${fmt(r.lower)}${unit} to ${fmt(r.upper)}${unit}`],
      [`${pct(conf)} CI of the lower limit`, fmtCI(r.lowerCI[0], r.lowerCI[1])],
      [`${pct(conf)} CI of the upper limit`, fmtCI(r.upperCI[0], r.upperCI[1])],
      ["Number of pairs", String(r.n)],
    ],
    note: "Limits of agreement = bias ± 1.96 SD: 95% of the differences between the two methods are expected within them.",
    reportSentence: `Compared with ${B}, ${A} had a mean ${mode === "ratio" ? "ratio" : mode === "percent" ? "percent difference" : "difference"} (bias) of ${fmt(r.bias)}${unit} [${pct(conf)} CI ${fmtCI(r.biasCI[0], r.biasCI[1])}], with 95% limits of agreement from ${fmt(r.lower)}${unit} to ${fmt(r.upper)}${unit} (n = ${r.n} pairs; Bland-Altman analysis).`,
  });
  res.sections.push({ title: "Values plotted (average vs. " + (mode === "ratio" ? "ratio" : "difference") + ")", table: { headers: ["Average", BA_LABEL[mode]], rows: r.points.map((p) => [fmt(p.average), fmt(p.value)]) } });
  const checks: AssumptionCheck[] = [normalityCheck(r.points.map((p) => p.value), mode === "ratio" ? "ratios" : "differences", alpha)];
  if (r.n >= 3) {
    const lr = S.linearRegression(r.points.map((p) => p.average), r.points.map((p) => p.value));
    if (Number.isFinite(lr.p)) checks.push({ name: "No proportional bias", ok: lr.p >= alpha, detail: `Slope of the ${mode === "ratio" ? "ratio" : "difference"} on the average = ${fmt(lr.slope)}, ${pText(lr.p)}${lr.p >= alpha ? ": the bias does not change with the size of the measurement." : ": the bias changes with the size of the measurement; consider the ratio or % difference."}` });
  }
  res.assumptions = checks;
  return res;
}

function BlandAltmanOptions({ t, opts, set }: AnalysisOptionsProps) {
  const ds = varOptions(t);
  return (
    <>
      <Field label="Method A">
        <Select value={opts.a ?? 0} onChange={(v) => set({ a: v })} options={ds} width={200} />
      </Field>
      <Field label="Method B">
        <Select value={opts.b ?? 1} onChange={(v) => set({ b: v })} options={ds} width={200} />
      </Field>
      <Field label="Compare as">
        <Select value={opts.baMode ?? "difference"} onChange={(v) => set({ baMode: v })} width={260} options={(["difference", "ratio", "percent"] as const).map((m) => ({ value: m, label: BA_LABEL[m] }))} />
      </Field>
      <Hint>Each row is one sample measured by both methods.</Hint>
    </>
  );
}

// (c) Poisson regression
function poissonDefaults(t: DataTable): AnalysisOptions {
  const titles = t.datasets.map((d) => d.title.toLowerCase());
  let y = titles.findIndex((x) => /count|events|cases|number/.test(x));
  if (y < 0) y = titles.findIndex((x) => /^n\b|^y\b/.test(x));
  if (y < 0) y = t.datasets.length - 1;
  let off: number | null = titles.findIndex((x, i) => i !== y && /exposure|time|years|days|population|person|offset/.test(x));
  if (off < 0) off = null;
  return { yVar: y, offsetVar: off, xVars: all(t).filter((i) => i !== y && i !== off) };
}

function runPoisson(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const conf = levelOf(o);
  const res = header("Poisson regression", t);
  const yv = o.yVar ?? t.datasets.length - 1;
  const off = o.offsetVar != null && o.offsetVar >= 0 && o.offsetVar < t.datasets.length && o.offsetVar !== yv ? o.offsetVar : undefined;
  const xs = (o.xVars ?? []).filter((i) => i !== yv && i !== off && i < t.datasets.length);
  if (!xs.length) return empty(res.title, res.subtitle, "Choose at least one X (predictor) variable.");
  const { y, X, extra, dropped } = mvRows(t, yv, xs, off);
  const names = xs.map((i) => dsTitle(t, i));
  res.subtitle = `Y = ${dsTitle(t, yv)} · X = ${names.join(", ")}${off != null ? ` · exposure = ${dsTitle(t, off)}` : ""}`;
  if (y.some((v) => !(v >= 0) || Math.round(v) !== v)) return empty(res.title, res.subtitle, `The Y variable (${dsTitle(t, yv)}) must contain counts (whole numbers ≥ 0).`);
  if (off != null && extra.some((v) => !(v > 0))) return empty(res.title, res.subtitle, `The exposure variable (${dsTitle(t, off)}) must be greater than 0 in every row.`);
  if (y.length <= xs.length + 1) return empty(res.title, res.subtitle, `Too few complete rows (${y.length}) for ${xs.length} X variable${xs.length === 1 ? "" : "s"}.`);
  let r: S.PoissonResult;
  try {
    r = S.poissonRegression(y, X, names, { offset: off != null ? extra.map(Math.log) : undefined, confidence: conf });
  } catch (e) {
    return empty(res.title, res.subtitle, (e as Error).message);
  }
  res.sections.push({
    title: "Parameter estimates",
    table: { headers: ["Variable", "β", "SE", `${pct(conf)} CI of β`, "|Z|", "P value", "Summary"], rows: r.coefs.map((c) => [c.name, fmt(c.estimate), fmt(c.se), fmtCI(c.ci[0], c.ci[1]), fmt(Math.abs(c.stat)), formatP(c.p), stars(c.p)]) },
    reportSentence: `In a Poisson regression of ${dsTitle(t, yv)} on ${names.join(", ")}${off != null ? ` with log(${dsTitle(t, off)}) as offset` : ""} (n = ${r.n}), ${r.rateRatios
      .slice(1)
      .map((x, j) => `${x.name} had a rate ratio of ${fmt(x.rr, 3)} [${pct(conf)} CI ${fmtCI(x.ci[0], x.ci[1])}] (${pText(r.coefs[j + 1].p)})`)
      .join("; ")}; likelihood-ratio χ²(${r.lr.df}) = ${fmt(r.lr.chi2)}, ${pText(r.lr.p)}.`,
  });
  res.sections.push({
    title: "Rate ratios",
    table: { headers: ["Variable", "Rate ratio", `${pct(conf)} CI (Wald)`], rows: r.rateRatios.map((x, j) => [j === 0 ? (off != null ? "Intercept (rate per unit of exposure when all X = 0)" : "Intercept (mean count when all X = 0)") : x.name, fmt(x.rr), fmtCI(x.ci[0], x.ci[1])]) },
  });
  res.sections.push({
    title: "Model tests and goodness of fit",
    rows: [
      ["Likelihood ratio test (vs. intercept only)", `χ² = ${fmt(r.lr.chi2)}, df = ${r.lr.df}, ${pText(r.lr.p)}`],
      ["Residual deviance (df)", `${fmt(r.deviance)} (${r.dfResid})`],
      ["Null deviance (df)", `${fmt(r.nullDeviance)} (${r.dfNull})`],
      ["Dispersion (Pearson χ² / df)", fmt(r.dispersion)],
      ["AIC", fmt(r.aic)],
      ["Log-likelihood", fmt(r.logLik)],
      ["Rows analyzed", String(r.n)],
      ["Rows skipped (missing or excluded values)", String(dropped)],
      ["Converged", r.converged ? `Yes (${r.iterations} iterations)` : "No"],
    ],
  });
  const events = y.reduce((s, v) => s + v, 0);
  const checks: AssumptionCheck[] = [
    { name: "No overdispersion", ok: r.dispersion <= 1.5, detail: `Dispersion = ${fmt(r.dispersion, 3)}${r.dispersion <= 1.5 ? " (close to 1, as Poisson data should be)." : ": the counts vary more than a Poisson model allows, so SEs and P values are too small. Consider a negative binomial or quasi-Poisson model."}` },
    epvCheck(events, xs.length, "events (total count)"),
  ];
  if (xs.length >= 2) {
    try {
      const vc = vifCheck(S.multipleLinearRegression(y, X).vif);
      if (vc) checks.push(vc);
    } catch {
      checks.push({ name: "Multicollinearity (VIF)", ok: false, detail: "The X variables are collinear." });
    }
  }
  res.assumptions = checks;
  if (r.dispersion > 1.5) res.warning = `The counts are overdispersed (dispersion ${fmt(r.dispersion, 3)}): standard errors and P values are probably too small.`;
  res.forest = { rows: r.rateRatios.slice(1).map((x) => ({ label: x.name, estimate: x.rr, lower: x.ci[0], upper: x.ci[1] })), ratio: true, nullValue: 1, axisTitle: `Rate ratio (${pct(conf)} CI)`, level: 100 * conf };
  return res;
}

function PoissonOptions({ t, opts, set }: AnalysisOptionsProps) {
  const yv = opts.yVar ?? 0;
  const off = opts.offsetVar ?? null;
  return (
    <>
      <Field label="Y: count variable">
        <Select value={yv} onChange={(v) => set({ yVar: v, xVars: (opts.xVars ?? []).filter((x) => x !== v), offsetVar: off === v ? null : off })} options={varOptions(t)} width={220} />
      </Field>
      <Field label="Exposure (time at risk, population…)">
        <Select value={off ?? -1} onChange={(v) => set({ offsetVar: v < 0 ? null : v, xVars: (opts.xVars ?? []).filter((x) => x !== v) })} options={[{ value: -1, label: "None (equal exposure)" }, ...varOptions(t).filter((d) => d.value !== yv)]} width={220} />
      </Field>
      <VarChecks t={t} label="X: predictors" selected={opts.xVars ?? []} exclude={[yv, ...(off != null ? [off] : [])]} onChange={(v) => set({ xVars: v })} />
      <Hint>The log of the exposure is used as an offset, so the results are rate ratios per unit of exposure.</Hint>
    </>
  );
}

// (c2) mixed-effects models
const SUBJECT_TITLE = /subject|^id\b|\bid$|mouse|mice|rat|animal|patient|participant|litter|donor|cluster|plate|batch|site|herd|individual/i;
const FAMILY_LABEL = { gaussian: "Continuous (linear mixed model)", binomial: "0 / 1 outcome (logistic mixed model)", poisson: "Counts (Poisson mixed model)" } as const;

function mixedDefaults(t: DataTable): AnalysisOptions {
  const titles = t.datasets.map((d) => d.title);
  let subj = titles.findIndex((x) => SUBJECT_TITLE.test(x));
  if (subj < 0) subj = 0;
  let y = t.datasets.length - 1;
  if (y === subj) y = Math.max(0, y - 1);
  const xVars = all(t).filter((i) => i !== y && i !== subj);
  const factorVars = xVars.filter((i) => /\(\d+=/.test(titles[i]));
  return { yVar: y, subjectVar: subj, xVars, factorVars, slopeVar: null, mixedFamily: "gaussian" };
}

/** Level names of a coded category column: "Sex (0=F, 1=M)" → {0: "F", 1: "M"}. */
function codeNames(title: string): Record<number, string> {
  const m = /\(((?:-?\d+=[^,)]+,?\s*)+)\)\s*$/.exec(title);
  const out: Record<number, string> = {};
  if (m) for (const part of m[1].split(",")) {
    const [k, v] = part.split("=");
    if (v !== undefined) out[Number(k.trim())] = v.trim();
  }
  return out;
}
const baseTitle = (title: string) => title.replace(/\s*\((?:-?\d+=[^)]*)\)\s*$/, "");

function runMixed(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const conf = levelOf(o);
  const family = o.mixedFamily ?? "gaussian";
  const res = header(family === "gaussian" ? "Linear mixed-effects model" : family === "binomial" ? "Logistic mixed-effects model" : "Poisson mixed-effects model", t);
  if (isSummaryMode(t)) return empty(res.title, res.subtitle, "Mixed models need raw values.");
  const yv = o.yVar ?? t.datasets.length - 1;
  const sv = o.subjectVar ?? 0;
  if (sv === yv) return empty(res.title, res.subtitle, "Choose different variables for the outcome and the subject.");
  const xs = (o.xVars ?? []).filter((i) => i !== yv && i !== sv && i < t.datasets.length);
  const factors = new Set((o.factorVars ?? []).filter((i) => xs.includes(i)));
  const slope = o.slopeVar != null && xs.includes(o.slopeVar) && !factors.has(o.slopeVar) ? o.slopeVar : null;
  const { y, X: raw, extra: subj, dropped } = mvRows(t, yv, xs, sv);
  res.subtitle = `Y = ${dsTitle(t, yv)} · fixed: ${xs.length ? xs.map((i) => baseTitle(dsTitle(t, i))).join(", ") + (o.mixedInteractions && xs.length > 1 ? " and their interactions" : "") : "intercept only"} · random: intercept${slope != null ? ` + ${baseTitle(dsTitle(t, slope))} slope` : ""} per ${baseTitle(dsTitle(t, sv))}`;
  // design: intercept, then numeric X or dummy-coded categories (first level = reference)
  const names = ["Intercept"];
  const cols: number[][] = [];
  const terms: { name: string; cols: number[] }[] = [];
  xs.forEach((v, j) => {
    const title = baseTitle(dsTitle(t, v));
    if (factors.has(v)) {
      const lv = [...new Set(raw.map((r) => r[j]))].sort((a, b) => a - b);
      const nm = codeNames(dsTitle(t, v));
      const label = (x: number) => nm[x] ?? String(x);
      const idx: number[] = [];
      lv.slice(1).forEach((l) => {
        idx.push(names.length);
        names.push(`${title}: ${label(l)} vs ${label(lv[0])}`);
        cols.push(raw.map((r) => (r[j] === l ? 1 : 0)));
      });
      if (idx.length) terms.push({ name: title, cols: idx });
    } else {
      terms.push({ name: title, cols: [names.length] });
      names.push(title);
      cols.push(raw.map((r) => r[j]));
    }
  });
  // two-way interactions between the fixed effects (every pair), as R's (a + b + …)^2
  if (o.mixedInteractions) {
    const main = terms.slice();
    for (let a = 0; a < main.length; a++)
      for (let b = a + 1; b < main.length; b++) {
        const idx: number[] = [];
        for (const ca of main[a].cols)
          for (const cb of main[b].cols) {
            idx.push(names.length);
            // "Week", or "Diet (High fat vs Chow)" for one level of a category
            const part = (term: { name: string }, c: number) => (names[c] === term.name ? term.name : `${term.name} (${names[c].slice(term.name.length + 2)})`);
            names.push(`${part(main[a], ca)} × ${part(main[b], cb)}`);
            cols.push(cols[ca - 1].map((v, i) => v * cols[cb - 1][i]));
          }
        terms.push({ name: `${main[a].name} × ${main[b].name}`, cols: idx });
      }
  }
  const n = y.length;
  const nSubj = new Set(subj).size;
  if (nSubj < 3) return empty(res.title, res.subtitle, `Only ${nSubj} subject${nSubj === 1 ? "" : "s"} with complete rows: a mixed model needs several subjects (ideally 5 or more).`);
  if (n <= names.length + 1) return empty(res.title, res.subtitle, `Too few complete rows (${n}) for ${names.length} fixed effects.`);
  const slopeCol = slope != null ? raw.map((r) => r[xs.indexOf(slope)]) : null;
  const data: MM.MixedData = { y, X: y.map((_, i) => [1, ...cols.map((c) => c[i])]), Z: y.map((_, i) => (slopeCol ? [1, slopeCol[i]] : [1])), cluster: subj, names };
  let f: MM.MixedFit;
  try {
    f = MM.fitMixed(family, data, { confidence: conf });
  } catch (e) {
    return empty(res.title, res.subtitle, (e as Error).message);
  }
  const lmm = family === "gaussian";
  const statName = lmm ? "t" : "z";
  res.sections.push({
    title: "Fixed effects",
    table: {
      headers: ["Term", "Estimate", "SE", ...(lmm ? ["df"] : []), `${pct(conf)} CI`, `|${statName}|`, "P value", "Summary"],
      rows: f.fixed.map((c) => [c.name, fmt(c.estimate), fmt(c.se), ...(lmm ? [fmt(c.df)] : []), fmtCI(c.ci[0], c.ci[1]), fmt(Math.abs(c.stat)), formatP(c.p), stars(c.p)]),
    },
    note: lmm ? "REML fit; t tests with Satterthwaite degrees of freedom." : "Laplace approximation; Wald z tests.",
    reportSentence: `A ${lmm ? "linear" : family === "binomial" ? "logistic" : "Poisson"} mixed-effects model of ${baseTitle(dsTitle(t, yv))} with a random intercept${slope != null ? ` and a random ${baseTitle(dsTitle(t, slope))} slope` : ""} for each ${baseTitle(dsTitle(t, sv)).toLowerCase()} (${n} observations from ${nSubj} subjects) gave ${f.fixed
      .slice(1)
      .map((c) => `${c.name}: ${lmm ? "β" : family === "binomial" ? "odds ratio" : "rate ratio"} = ${lmm ? fmt(c.estimate, 3) : fmt(Math.exp(c.estimate), 3)} [${pct(conf)} CI ${lmm ? fmtCI(c.ci[0], c.ci[1]) : fmtCI(Math.exp(c.ci[0]), Math.exp(c.ci[1]))}], ${lmm ? `t(${fmt(c.df, 3)})` : "z"} = ${fmt(c.stat, 3)}, ${pText(c.p)}`)
      .join("; ")}.`,
  });
  if (!lmm) {
    const what = family === "binomial" ? "Odds ratio" : "Rate ratio";
    res.sections.push({
      title: `${what}s`,
      table: { headers: ["Term", what, `${pct(conf)} CI (Wald)`], rows: f.fixed.slice(1).map((c) => [c.name, fmt(Math.exp(c.estimate)), fmtCI(Math.exp(c.ci[0]), Math.exp(c.ci[1]))]) },
    });
  }
  if (terms.some((x) => x.cols.length > 1) || terms.length > 1) {
    res.sections.push({
      title: "Tests of fixed effects",
      table: {
        headers: ["Term", lmm ? "F (DFn, DFd)" : "Wald χ² (df)", "P value", "Summary"],
        rows: terms.map((term) => {
          const L = term.cols.map((c) => names.map((_, j) => (j === c ? 1 : 0)));
          const r = f.test(L);
          return [term.name, lmm ? `F(${r.dfn}, ${fmt(r.dfd)}) = ${fmt(r.stat)}` : `χ²(${r.dfn}) = ${fmt(r.stat)}`, formatP(r.p), stars(r.p)];
        }),
      },
      note: lmm ? "Each term tested with all its coefficients together (Satterthwaite F test)." : "Each term tested with all its coefficients together (Wald χ² test).",
    });
  }
  const sd = (v: number) => fmt(Math.sqrt(Math.max(0, v)));
  const reRows: [string, string][] = [[`${baseTitle(dsTitle(t, sv))}: intercept SD (variance)`, `${sd(f.G[0][0])} (${fmt(f.G[0][0])})`]];
  if (slope != null) {
    reRows.push([`${baseTitle(dsTitle(t, sv))}: ${baseTitle(dsTitle(t, slope))} slope SD (variance)`, `${sd(f.G[1][1])} (${fmt(f.G[1][1])})`]);
    const corr = f.G[0][1] / Math.sqrt(f.G[0][0] * f.G[1][1]);
    reRows.push(["Correlation of intercept and slope", Number.isFinite(corr) ? fmt(corr) : "—"]);
  }
  if (lmm) reRows.push(["Residual SD (variance)", `${sd(f.sigma2)} (${fmt(f.sigma2)})`]);
  if (lmm) {
    const icc = f.G[0][0] / (f.G[0][0] + f.sigma2);
    if (slope == null) reRows.push(["Intraclass correlation (share of variance between subjects)", fmt(icc)]);
  }
  res.sections.push({ title: "Random effects", rows: reRows });
  res.sections.push({
    title: "Model",
    rows: [
      ["Observations analyzed", String(n)],
      [`Subjects (${baseTitle(dsTitle(t, sv))})`, String(nSubj)],
      ["Rows skipped (missing or excluded values)", String(dropped)],
      [lmm ? "REML criterion" : "−2 log-likelihood (Laplace)", fmt(f.deviance)],
      ...(lmm ? [] : ([["AIC", fmt(f.aic)]] as [string, string][])),
      ["Converged", f.converged ? "Yes" : "No (results may be unreliable)"],
    ],
  });
  const checks: AssumptionCheck[] = [{ name: "Variance estimates away from zero", ok: !f.singular, detail: f.singular ? "A random-effect variance is (almost) zero or the intercept and slope are perfectly correlated (a singular fit): the random part is too complex for these data. Consider dropping the random slope." : "The random-effect variances were estimated without hitting a boundary." }];
  if (nSubj < 5) checks.push({ name: "Enough subjects", ok: false, detail: `Only ${nSubj} subjects: variance estimates between subjects are very uncertain.` });
  res.assumptions = checks;
  if (f.singular) res.warning = "Singular fit: a random-effect variance is estimated as zero (or a correlation as ±1). The fixed effects are still usable, but the random part could be simpler.";
  if (!lmm) res.forest = { rows: f.fixed.slice(1).map((c) => ({ label: c.name, estimate: Math.exp(c.estimate), lower: Math.exp(c.ci[0]), upper: Math.exp(c.ci[1]) })), ratio: true, nullValue: 1, axisTitle: `${family === "binomial" ? "Odds" : "Rate"} ratio (${pct(conf)} CI)`, level: 100 * conf };
  return res;
}

function MixedOptions({ t, opts, set }: AnalysisOptionsProps) {
  const yv = opts.yVar ?? 0;
  const sv = opts.subjectVar ?? 0;
  const xs = opts.xVars ?? [];
  const factors = opts.factorVars ?? [];
  const numericX = xs.filter((i) => !factors.includes(i));
  const strip = (v: number[]) => v.filter((i) => i !== yv && i !== sv);
  return (
    <>
      <Field label="Outcome type">
        <Select value={opts.mixedFamily ?? "gaussian"} onChange={(v) => set({ mixedFamily: v })} options={(["gaussian", "binomial", "poisson"] as const).map((k) => ({ value: k, label: FAMILY_LABEL[k] }))} width={260} />
      </Field>
      <Field label="Y: outcome">
        <Select value={yv} onChange={(v) => set({ yVar: v, xVars: xs.filter((x) => x !== v), factorVars: factors.filter((x) => x !== v), slopeVar: opts.slopeVar === v ? null : opts.slopeVar })} options={varOptions(t)} width={260} />
      </Field>
      <Field label="Subject (each has several rows)">
        <Select value={sv} onChange={(v) => set({ subjectVar: v, xVars: xs.filter((x) => x !== v), factorVars: factors.filter((x) => x !== v), slopeVar: opts.slopeVar === v ? null : opts.slopeVar })} options={varOptions(t)} width={260} />
      </Field>
      <VarChecks t={t} label="Fixed effects (X variables)" selected={xs} exclude={[yv, sv]} onChange={(v) => set({ xVars: strip(v), factorVars: factors.filter((x) => v.includes(x)), slopeVar: opts.slopeVar != null && v.includes(opts.slopeVar) ? opts.slopeVar : null })} />
      {xs.length > 0 && <VarChecks t={t} label="Treat as categories (groups, not numbers)" selected={factors} exclude={t.datasets.map((_, i) => i).filter((i) => !xs.includes(i))} onChange={(v) => set({ factorVars: v, slopeVar: opts.slopeVar != null && v.includes(opts.slopeVar) ? null : opts.slopeVar })} />}
      {xs.length > 1 && <Check label="Include interactions between the fixed effects (e.g. does the effect of time differ by group?)" checked={!!opts.mixedInteractions} onChange={(v) => set({ mixedInteractions: v })} />}
      <Field label="Random slope (varies by subject)">
        <Select value={opts.slopeVar ?? -1} onChange={(v) => set({ slopeVar: v < 0 ? null : v })} options={[{ value: -1, label: "None (random intercept only)" }, ...varOptions(t).filter((o) => numericX.includes(o.value))]} width={260} />
      </Field>
      <Hint>One row per measurement. Categories coded as numbers (0, 1, 2…) are compared with the first level. A random slope lets the effect of a numeric X (such as time) differ between subjects.</Hint>
    </>
  );
}

// (d) principal component analysis
function runPca(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const res = header("Principal component analysis", t);
  if (isSummaryMode(t)) return empty(res.title, res.subtitle, "PCA needs raw values.");
  const list = dsListOf(t, o);
  if (list.length < 2) return empty(res.title, res.subtitle, "Choose at least two variables.");
  const n = usedRows(t);
  const rowsIdx: number[] = [];
  const data: Array<Array<number | null>> = [];
  for (let r = 0; r < n; r++) {
    const row = list.map((i) => usable(t, i, 0, r));
    if (row.every((v) => v == null)) continue;
    rowsIdx.push(r);
    data.push(row);
  }
  const complete = data.map((row) => row.every((v) => v != null));
  const standardize = o.standardize ?? true;
  const iters = finite(o.parallelIters) ? Math.max(0, Math.min(5000, Math.round(o.parallelIters))) : 500;
  let r: S.PcaResult;
  try {
    r = S.pca(data, { standardize, parallel: iters || undefined });
  } catch (e) {
    return empty(res.title, res.subtitle, (e as Error).message);
  }
  const names = list.map((i) => dsTitle(t, i));
  const m = r.eigenvalues.length;
  const pcs = Array.from({ length: m }, (_, k) => `PC${k + 1}`);
  const keep = r.parallel ? r.parallel.retain : r.kaiser;
  res.sections.push({
    title: "Eigenvalues (scree data)",
    table: {
      headers: ["Component", "Eigenvalue", "% of variance", "Cumulative %", ...(r.parallel ? ["Parallel analysis: 95th percentile", "Keep?"] : [])],
      rows: pcs.map((pc, k) => [pc, fmt(r.eigenvalues[k]), fmt(r.percent[k]), fmt(r.cumulative[k]), ...(r.parallel ? [fmt(r.parallel.percentile95[k]), k < r.parallel.retain ? "Yes" : "No"] : [])]),
    },
    note: `${standardize ? "Variables were standardised (correlation matrix)." : "Variables were centred only (covariance matrix)."} Kaiser rule (eigenvalue above ${standardize ? "1" : "the average eigenvalue"}): keep ${r.kaiser} component${r.kaiser === 1 ? "" : "s"}.${r.parallel ? ` Parallel analysis (${r.parallel.iterations} random data sets): keep ${r.parallel.retain}.` : ""}`,
    reportSentence: `Principal component analysis of ${names.length} ${standardize ? "standardised " : ""}variables (n = ${r.n}) found that the first ${Math.max(1, keep)} component${Math.max(1, keep) === 1 ? "" : "s"} explained ${fmt(r.cumulative[Math.max(1, keep) - 1], 3)}% of the variance (${r.parallel ? `parallel analysis retained ${r.parallel.retain}; ` : ""}Kaiser rule retained ${r.kaiser}).`,
  });
  res.sections.push({ title: "Loadings (weight of each variable in each component)", table: { headers: ["Variable", ...pcs], rows: names.map((nm, j) => [nm, ...pcs.map((_, k) => fmt(r.loadings[j][k]))]) } });
  let ci = 0;
  const scoreRows: string[][] = [];
  data.forEach((_, k) => {
    if (!complete[k]) return;
    const row = rowsIdx[k];
    scoreRows.push([t.rowTitles[row] || `Row ${row + 1}`, ...pcs.map((__, c) => fmt(r.scores[ci][c]))]);
    ci++;
  });
  res.sections.push({ title: "Scores (each row on each component)", table: { headers: ["Row", ...pcs], rows: scoreRows }, note: complete.some((c) => !c) ? `${complete.filter((c) => !c).length} row(s) with a missing value were left out.` : undefined });
  const perVar = r.n / names.length;
  res.assumptions = [{ name: "Enough rows", ok: perVar >= 5, detail: `${fmt(perVar, 3)} rows per variable (${r.n} rows, ${names.length} variables)${perVar >= 5 ? "." : ": fewer than 5 per variable, so the components may not be stable."}` }];
  return res;
}

function PcaOptions({ opts, set }: AnalysisOptionsProps) {
  return (
    <>
      <Check label="Standardise variables (use when they have different units)" checked={opts.standardize ?? true} onChange={(v) => set({ standardize: v })} />
      <Field label="Parallel analysis: random data sets (0 = skip)">
        <NumInput value={opts.parallelIters ?? 500} onChange={(v) => v != null && v >= 0 && set({ parallelIters: Math.round(v) })} />
      </Field>
      <Hint>Each row is one observation; rows missing a value are left out. Choose the variables below.</Hint>
    </>
  );
}

// (e) partial correlation
function runPartialCorr(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const conf = levelOf(o);
  const alpha = alphaOf(o);
  const res = header("Partial correlation", t);
  if (isSummaryMode(t)) return empty(res.title, res.subtitle, "Partial correlation needs raw values.");
  const a = o.a ?? 0;
  const b = o.b ?? 1;
  const bad = pairProblem(t, a, b);
  if (bad) return empty(res.title, res.subtitle, bad);
  const zs = (o.xVars ?? []).filter((i) => i !== a && i !== b && i < t.datasets.length);
  if (!zs.length) return empty(res.title, res.subtitle, "Choose at least one variable to control for.");
  const { y, X } = mvRows(t, b, [a, ...zs]);
  const x = X.map((row) => row[0]);
  const Z = zs.map((_, j) => X.map((row) => row[j + 1]));
  if (y.length < zs.length + 4) return empty(res.title, res.subtitle, `Too few complete rows (${y.length}) to control for ${zs.length} variable${zs.length === 1 ? "" : "s"}.`);
  let r: S.PartialCorrelationResult;
  try {
    r = S.partialCorrelation(x, y, Z, conf);
  } catch (e) {
    return empty(res.title, res.subtitle, (e as Error).message);
  }
  const plain = S.pearson(x, y, conf);
  const A = dsTitle(t, a);
  const B = dsTitle(t, b);
  const zn = zs.map((i) => dsTitle(t, i)).join(", ");
  res.subtitle = `${A} vs. ${B}, controlling for ${zn}`;
  res.sections.push({
    title: "Partial correlation",
    rows: [
      ["Partial r", fmt(r.r)],
      [`${pct(conf)} confidence interval`, fmtCI(r.ci[0], r.ci[1])],
      ["t, df", `t = ${fmt(r.t)}, df = ${r.df}`],
      ...pRowsA(r.p, alpha),
      ["Controlling for", zn],
      ["Number of complete rows", String(r.n)],
      ["Ordinary (zero-order) Pearson r", `${fmt(plain.r)} (${pText(plain.p)})`],
    ],
    note: "The partial correlation is the correlation between what is left of each variable after removing the linear effect of the control variables.",
    reportSentence: `After controlling for ${zn}, ${A} and ${B} were ${r.p < alpha ? "significantly" : "not significantly"} correlated (partial r = ${fmt(r.r, 3)} [${pct(conf)} CI ${fmtCI(r.ci[0], r.ci[1])}], t(${r.df}) = ${fmt(r.t)}, ${pText(r.p)}, n = ${r.n}; without controlling, r = ${fmt(plain.r, 3)}).`,
  });
  res.assumptions = [normalityCheck(x, A, alpha), normalityCheck(y, B, alpha)];
  return res;
}

function PartialCorrOptions({ t, opts, set }: AnalysisOptionsProps) {
  const a = opts.a ?? 0;
  const b = opts.b ?? 1;
  return (
    <>
      <Field label="Variable X">
        <Select value={a} onChange={(v) => set({ a: v, xVars: (opts.xVars ?? []).filter((x) => x !== v) })} options={varOptions(t)} width={220} />
      </Field>
      <Field label="Variable Y">
        <Select value={b} onChange={(v) => set({ b: v, xVars: (opts.xVars ?? []).filter((x) => x !== v) })} options={varOptions(t)} width={220} />
      </Field>
      <VarChecks t={t} label="Control for" selected={opts.xVars ?? []} exclude={[a, b]} onChange={(v) => set({ xVars: v })} />
    </>
  );
}

// (f) smoothing, derivative and integral
const SMOOTH_LABEL = { none: "No smoothing", lowess: "LOWESS", spline: "Smoothing spline", movingAverage: "Moving average" } as const;
const CALC_LABEL = { none: "None (smoothed values)", derivative: "First derivative (slope)", second: "Second derivative", integral: "Cumulative area (integral)" } as const;

/** Average the Y values of points sharing an X; sorted by X. */
function collapse(x: number[], y: number[]): { x: number[]; y: number[] } {
  const m = new Map<number, number[]>();
  x.forEach((v, i) => m.set(v, [...(m.get(v) ?? []), y[i]]));
  const xs = [...m.keys()].sort((p, q) => p - q);
  return { x: xs, y: xs.map((v) => m.get(v)!.reduce((s, q) => s + q, 0) / m.get(v)!.length) };
}

export function smoothSeries(x: number[], y: number[], o: AnalysisOptions): { x: number[]; y: number[]; predict?: (x: number) => number; info: string } {
  const method = o.smoothMethod ?? "lowess";
  let cur: { x: number[]; y: number[] };
  let predict: ((x: number) => number) | undefined;
  let info: string = SMOOTH_LABEL[method];
  if (method === "lowess") {
    const f = finite(o.span) && o.span > 0 && o.span <= 1 ? o.span : 2 / 3;
    const lw = S.lowess(x, y, { f });
    cur = collapse(lw.x, lw.y);
    info = `LOWESS (span ${fmt(f, 3)})`;
  } else if (method === "spline") {
    const nx = new Set(x).size;
    const df = finite(o.splineDf) && o.splineDf > 1 ? Math.min(o.splineDf, nx) : Math.min(4, nx);
    const s = S.smoothingSpline(x, y, { df });
    cur = { x: s.x, y: s.fitted };
    predict = s.predict;
    info = `Cubic smoothing spline (${fmt(s.df, 3)} degrees of freedom)`;
  } else if (method === "movingAverage") {
    const k = finite(o.window) && o.window >= 2 ? Math.round(o.window) : 3;
    const c = collapse(x, y);
    const ma = S.movingAverage(c.y, k);
    const keep = ma.map((_, i) => i).filter((i) => Number.isFinite(ma[i]));
    cur = { x: keep.map((i) => c.x[i]), y: keep.map((i) => ma[i]) };
    info = `Centred moving average of ${k} points`;
  } else cur = collapse(x, y);
  const calc = o.calculus ?? "none";
  if (calc !== "none") {
    cur = calc === "derivative" ? S.derivative(cur.x, cur.y) : calc === "second" ? S.secondDerivative(cur.x, cur.y) : S.cumulativeIntegral(cur.x, cur.y);
    predict = undefined;
    info = `${CALC_LABEL[calc].replace(/ \(.*\)$/, "")} of ${method === "none" ? "the data" : `the ${info} curve`}`;
  }
  return { ...cur, predict, info };
}

function runSmoothing(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const method = o.smoothMethod ?? "lowess";
  const calc = o.calculus ?? "none";
  const res = header(calc === "none" ? (method === "none" ? "XY values" : `Smoothing (${SMOOTH_LABEL[method]})`) : calc === "integral" ? "Cumulative area (integral)" : calc === "derivative" ? "First derivative" : "Second derivative", t);
  const list = dsListOf(t, o);
  const out = list.map((i) => {
    const d = xyData(t, i);
    if (new Set(d.x).size < 3) return { i, err: "Needs at least three distinct X values" };
    try {
      return { i, s: smoothSeries(d.x, d.y, o) };
    } catch (e) {
      return { i, err: (e as Error).message };
    }
  });
  const good = out.filter((r) => r.s);
  if (!good.length) return empty(res.title, res.subtitle, out[0]?.err ?? "No data.");
  const info = good[0].s!.info;
  good.forEach((r) => {
    const s = r.s!;
    const okIdx = s.x.map((_, k) => k).filter((k) => Number.isFinite(s.y[k]));
    const xs = okIdx.map((k) => s.x[k]);
    const ys = okIdx.map((k) => s.y[k]);
    res.sections.push({
      title: `${dsTitle(t, r.i)}`,
      table: { headers: ["X", calc === "none" ? "Smoothed Y" : calc === "integral" ? "Cumulative area" : calc === "derivative" ? "dY/dX" : "d²Y/dX²"], rows: xs.map((x, k) => [fmt(x), fmt(ys[k])]) },
    });
    if (xs.length >= 2) res.curves.push({ ds: r.i, predict: s.predict ?? interpolator(xs, ys), xMin: xs[0], xMax: xs[xs.length - 1] } as CurveData);
  });
  const bad = out.filter((r) => r.err);
  const g0 = good[0].s!;
  const lastArea = g0.y[g0.y.length - 1];
  res.sections.unshift({
    title: "Method",
    rows: [
      ["Calculation", info],
      ["Data sets", good.map((r) => dsTitle(t, r.i)).join(", ")],
      ...(bad.length ? [["Not computed", bad.map((r) => `${dsTitle(t, r.i)} (${r.err})`).join("; ")] as [string, string]] : []),
    ],
    note: `Replicate Y values at the same X are averaged first${method === "lowess" ? " (after smoothing)" : ""}. Derivatives use three-point differences; the integral uses the trapezoid rule from the first X. The result is drawn on XY graphs of this table.`,
    reportSentence:
      calc === "integral"
        ? `The cumulative area under ${dsTitle(t, good[0].i)} (${info.toLowerCase()}, trapezoid rule) reached ${fmt(lastArea)} at X = ${fmt(g0.x[g0.x.length - 1])}.`
        : `${dsTitle(t, good[0].i)} was processed by ${info.charAt(0).toLowerCase() + info.slice(1)} over ${g0.x.length} X values.`,
  });
  return res;
}

function SmoothingOptions({ opts, set }: AnalysisOptionsProps) {
  const method = opts.smoothMethod ?? "lowess";
  return (
    <>
      <Field label="Smoothing">
        <Select value={method} onChange={(v) => set({ smoothMethod: v })} width={220} options={(["none", "lowess", "spline", "movingAverage"] as const).map((m) => ({ value: m, label: SMOOTH_LABEL[m] }))} />
      </Field>
      {method === "lowess" && (
        <Field label="Span (fraction of points in each local fit)">
          <NumInput value={opts.span ?? 0.667} onChange={(v) => v != null && v > 0 && v <= 1 && set({ span: v })} />
        </Field>
      )}
      {method === "spline" && (
        <Field label="Degrees of freedom (2 = straight line; more = wigglier)">
          <NumInput value={opts.splineDf ?? 4} onChange={(v) => v != null && v > 1 && set({ splineDf: v })} />
        </Field>
      )}
      {method === "movingAverage" && (
        <Field label="Points averaged (window)">
          <NumInput value={opts.window ?? 3} onChange={(v) => v != null && v >= 2 && set({ window: Math.round(v) })} />
        </Field>
      )}
      <Field label="Then compute">
        <Select value={opts.calculus ?? "none"} onChange={(v) => set({ calculus: v })} width={220} options={(["none", "derivative", "second", "integral"] as const).map((m) => ({ value: m, label: CALC_LABEL[m] }))} />
      </Field>
      <Hint>The result appears as a curve on XY graphs of this table and as a table of values.</Hint>
    </>
  );
}

export const MODELS_ANALYSES: AnalysisInfo[] = [
  {
    type: "deming",
    label: "Deming regression (errors in X and Y)",
    category: "Relationships & curves",
    kinds: ["xy"],
    description: "Straight line when both X and Y are measured with error, e.g. comparing two measurement methods. Slope and intercept with jackknife CIs.",
    defaults: () => ({ errorRatio: 1 }),
    run: runDeming,
    Options: DemingOptions,
    usesDatasetList: true,
  },
  {
    type: "blandaltman",
    label: "Bland-Altman method agreement",
    category: "Relationships & curves",
    kinds: ["column"],
    description: "Do two methods agree? Bias (mean difference) and 95% limits of agreement with their confidence intervals, as differences, ratios or % differences.",
    defaults: () => ({ a: 0, b: 1, baMode: "difference" }),
    run: runBlandAltman,
    Options: BlandAltmanOptions,
  },
  {
    type: "poisson",
    label: "Poisson regression (counts)",
    category: "Multivariable models",
    kinds: ["multivar"],
    description: "Model a count outcome (events, cells, cases) from X variables, optionally per unit of exposure time: rate ratios with CI, likelihood-ratio test and overdispersion check.",
    defaults: poissonDefaults,
    run: runPoisson,
    Options: PoissonOptions,
  },
  {
    type: "mixed",
    label: "Mixed-effects model (repeated or clustered data)",
    category: "Multivariable models",
    kinds: ["multivar"],
    description: "Several rows per subject, mouse or litter: fixed effects with a random intercept and optionally a random slope per subject. Continuous outcomes (REML, Satterthwaite df), 0/1 outcomes (logistic) or counts (Poisson).",
    defaults: mixedDefaults,
    run: runMixed,
    Options: MixedOptions,
  },
  {
    type: "pca",
    label: "Principal component analysis (PCA)",
    category: "Multivariable models",
    kinds: ["multivar"],
    description: "Summarise many correlated variables with a few components: eigenvalues (scree), loadings and scores, with the Kaiser rule and parallel analysis to choose how many to keep.",
    defaults: () => ({ standardize: true, parallelIters: 500 }),
    run: runPca,
    Options: PcaOptions,
    usesDatasetList: true,
  },
  {
    type: "partialcorr",
    label: "Partial correlation",
    category: "Multivariable models",
    kinds: ["multivar"],
    description: "Correlation between two variables after removing the effect of one or more other variables, with CI and P value.",
    defaults: (t) => ({ a: 0, b: 1, xVars: all(t).filter((i) => i > 1) }),
    run: runPartialCorr,
    Options: PartialCorrOptions,
  },
  {
    type: "smoothing",
    label: "Smooth, differentiate or integrate",
    category: "Relationships & curves",
    kinds: ["xy"],
    description: "LOWESS, smoothing spline or moving average of XY data; optionally the first or second derivative or the cumulative area. Draws the result on the XY graph.",
    defaults: () => ({ smoothMethod: "lowess", span: 2 / 3, calculus: "none" }),
    run: runSmoothing,
    Options: SmoothingOptions,
    usesDatasetList: true,
  },
];
