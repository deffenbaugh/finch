/**
 * Shared building blocks for analyses: result-sheet types, number formatting and data-set helpers.
 * Analysis families in src/lib/analyses/*.tsx import from here (not from analyses.ts) to avoid import cycles.
 */
import type React from "react";
import type { AnalysisOptions, AnalysisSpec, AnalysisType, DataTable, TableKind } from "../types";
import { stars } from "../stats/descriptive";
import { exKey, isSummaryMode, usable } from "./tableData";
import { letter } from "./factory";
import type { ForestData } from "../graph/forest";

export interface ResultTable {
  headers: string[];
  rows: string[][];
}

export interface ResultSection {
  title: string;
  rows?: Array<[string, string]>;
  table?: ResultTable;
  note?: string;
  /** Plain-language sentence for reporting this result (shown with "Show how to report" on the result sheet). */
  reportSentence?: string;
}

/** One assumption check shown in the result sheet's "Check assumptions" list (ok: null = could not be checked). */
export interface AssumptionCheck {
  name: string;
  ok: boolean | null;
  detail: string;
}

/** A multiplicity-adjusted comparison usable for significance brackets. */
export interface BracketSource {
  keyA: string;
  keyB: string;
  p: number;
  label: string;
}

export interface CurveData {
  ds: number;
  predict: (x: number) => number;
  band?: (x: number) => [number, number];
  /** Prediction band (where new observations are expected), drawn when the graph asks for it. */
  predBand?: (x: number) => [number, number];
  xMin: number;
  xMax: number;
}

export interface ResultSheet {
  title: string;
  subtitle: string;
  sections: ResultSection[];
  error?: string;
  /** Advisory note (results are still valid). */
  warning?: string;
  brackets: BracketSource[];
  curves: CurveData[];
  /** Assumption checks for this analysis (shown as a checklist on the result sheet). */
  assumptions?: AssumptionCheck[];
  /** Estimates with CIs for a forest plot (Cox, logistic, multiple regression, …). */
  forest?: ForestData;
  /** The analysis this sheet came from (set by resultsWithIds; never on the cached result itself). */
  sourceId?: string;
}

/** Props for an analysis family's option controls in the Analyze dialog. */
export interface AnalysisOptionsProps {
  t: DataTable;
  opts: AnalysisOptions;
  set: (patch: Partial<AnalysisOptions>) => void;
}

export interface AnalysisInfo {
  type: AnalysisType;
  label: string;
  category: string;
  kinds: TableKind[];
  description: string;
  defaults: (t: DataTable) => AnalysisOptions;
  /** Analyses defined outside analyses.ts compute their result sheet here. */
  run?: (spec: AnalysisSpec, t: DataTable) => ResultSheet;
  /** Option controls shown in the Analyze dialog (analyses defined outside AnalyzeDialog.tsx). */
  Options?: React.ComponentType<AnalysisOptionsProps>;
  /** Analyses that take their data sets from options.datasets (shows the data-set checklist; empty list → message). */
  usesDatasetList?: boolean;
}

export const all = (t: DataTable) => t.datasets.map((_, i) => i);

// ---------------------------------------------------------------- formatting

export function fmt(v: number | undefined, digits = 4): string {
  if (v === undefined || v === null || Number.isNaN(v)) return "—";
  if (!Number.isFinite(v)) return v > 0 ? "∞" : "-∞";
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-4 || a >= 1e7)) return v.toExponential(3);
  const s = v.toPrecision(Math.max(digits, 1) + (a >= 1 ? Math.floor(Math.log10(a)) : 0));
  return String(Number(s));
}

export const fmtCI = (lo: number, hi: number) => `${fmt(lo)} to ${fmt(hi)}`;

/** Significance thresholds used by the star summary. */
export const P_CUTS = [0.05, 0.01, 0.001, 0.0001];

/**
 * Add digits until rounding no longer carries a P value up to (or past) a
 * threshold it is below, e.g. 0.04996 shows "0.04996", not "0.0500".
 */
export function keepBelowCut(p: number, show: (extraDigits: number) => string): string {
  for (let k = 0; k < 12; k++) {
    const s = show(k);
    if (!P_CUTS.some((c) => p < c && Number(s) >= c)) return s;
  }
  return show(12);
}

/** P value with four decimals (<0.0001 / >0.9999 bounds), never rounded up to a significance threshold. */
export function formatP(p: number): string {
  if (!Number.isFinite(p)) return "—";
  if (p < 0.0001) return "<0.0001";
  if (p >= 0.9999) return ">0.9999";
  return keepBelowCut(p, (k) => p.toFixed(4 + k));
}
export const pRow = (p: number): Array<[string, string]> => [
  ["P value", formatP(p)],
  ["P value summary", stars(p)],
  ["Significant (α = 0.05)?", !Number.isFinite(p) ? "— (can't be computed: check for empty columns or identical values)" : p < 0.05 ? "Yes" : "No"],
];
export const tailText = (t?: string) => (t === "two" || !t ? "Two-tailed" : "One-tailed");

export function dsTitle(t: DataTable, i: number) {
  return t.datasets[i]?.title || letter(i);
}

/** Complete-case rows of a multiple-variables table: y, X (one column per x variable) and an optional extra column. */
export function mvRows(t: DataTable, yv: number, xs: number[], extraVar?: number) {
  const y: number[] = [];
  const X: number[][] = [];
  const extra: number[] = [];
  let dropped = 0;
  for (let r = 0; r < t.nRows; r++) {
    const yy = usable(t, yv, 0, r);
    const xx = xs.map((i) => usable(t, i, 0, r));
    const ee = extraVar === undefined ? 0 : usable(t, extraVar, 0, r);
    const any = yy != null || xx.some((v) => v != null) || (extraVar !== undefined && ee != null);
    if (yy == null || ee == null || xx.some((v) => v == null)) {
      if (any) dropped++;
      continue;
    }
    y.push(yy);
    X.push(xx as number[]);
    extra.push(ee);
  }
  return { y, X, extra, dropped };
}

export function empty(title: string, subtitle: string, error?: string): ResultSheet {
  return { title, subtitle, sections: [], error, brackets: [], curves: [] };
}

export function dsHasValues(t: DataTable, i: number): boolean {
  const ds = t.datasets[i];
  if (!ds) return false;
  const ex = new Set(t.excluded);
  return ds.values.some((col, sub) => col.some((v, r) => v != null && Number.isFinite(v) && !ex.has(exKey(i, sub, r))));
}

/** Problem with the two data sets chosen for a two-group analysis, or null. */
export function pairProblem(t: DataTable, a: number, b: number): string | null {
  if (t.datasets.length < 2) return "Two data sets are required.";
  if (!(a >= 0 && a < t.datasets.length) || !(b >= 0 && b < t.datasets.length)) return "Choose two data sets.";
  if (a === b) return `Choose two different data sets (both are ${dsTitle(t, a)}).`;
  for (const i of [a, b]) if (!dsHasValues(t, i)) return `Data set ${dsTitle(t, i)} has no values.`;
  return null;
}

/** Summary-entry tables: data set ds has a mean at this row but no N. */
export function missingN(t: DataTable, ds: number, row: number): boolean {
  return isSummaryMode(t) && usable(t, ds, 0, row) != null && usable(t, ds, 2, row) == null;
}

export const missingNMessage = (t: DataTable, list: number[], row = 0) => {
  const miss = list.filter((i) => missingN(t, i, row));
  return miss.length ? `N is missing for data set${miss.length > 1 ? "s" : ""} ${miss.map((i) => dsTitle(t, i)).join(", ")}${row > 0 ? ` (${t.rowTitles[row] || `row ${row + 1}`})` : ""}. Enter the number of values in the N column.` : null;
};

/**
 * Label for a significance bracket. "exact" gives 2 significant figures (P = 0.034, P = 0.00088);
 * "exact4" the older four-decimal form (P = 0.0342). Neither rounds a P value up to a threshold it is below.
 */
export function bracketLabel(p: number, style: "stars" | "exact" | "exact4"): string {
  if (!Number.isFinite(p)) return "n/a";
  if (style === "stars") return stars(p);
  if (p < 0.0001) return "P < 0.0001";
  if (style === "exact4") {
    if (p >= 0.9999) return "P > 0.9999";
    return `P = ${keepBelowCut(p, (k) => (p < 0.001 ? p.toPrecision(2 + k) : p.toFixed(4 + k)))}`;
  }
  if (p >= 0.995) return "P > 0.99";
  return `P = ${keepBelowCut(p, (k) => p.toPrecision(2 + k))}`;
}

/**
 * The label a significance bracket shows now. A bracket made from a results sheet (it has a sourceId and
 * its label was not typed by hand) follows the current P value of that sheet, so changed data, a copied
 * table or a deleted analysis never leave an old P value on the graph. Returns null when that P value
 * can no longer be found (also when the table has no analyses left): the bracket is then not drawn.
 * A bracket without a sourceId (an old file, a preview) keeps its stored label.
 */
export function liveBracketLabel(
  b: { keyA: string; keyB: string; label: string; sourceId?: string; custom?: boolean },
  results: ResultSheet[],
  style: "stars" | "exact" | "exact4",
  pSourceId?: string,
): string | null {
  if (!b.sourceId || b.custom) return b.label;
  const match = (x: { keyA: string; keyB: string }) => (x.keyA === b.keyA && x.keyB === b.keyB) || (x.keyA === b.keyB && x.keyB === b.keyA);
  for (const id of [b.sourceId, pSourceId]) {
    const s = id ? results.find((r) => r.sourceId === id)?.brackets.find(match) : undefined;
    if (s) return bracketLabel(s.p, style);
  }
  return null;
}

/**
 * Name of the row factor: the analysis option, else the heading of a grouped table's row titles, else "Row factor".
 * (Other tables may name their row-titles column too, but their rows are not a factor: on an XY table the
 * row levels of a two-way ANOVA are the X values.)
 */
export function rowFactorName(o: { factorNames?: string[] }, t: { kind?: string; rowFactorTitle?: string } | undefined): string {
  return o.factorNames?.[0]?.trim() || (t?.kind === "grouped" ? t.rowFactorTitle?.trim() : "") || "Row factor";
}
