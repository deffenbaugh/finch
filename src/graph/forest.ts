/**
 * Forest plots: one estimate with its confidence interval per row (studies, subgroups, model terms).
 *
 * Input from analyses: an analysis can attach a `ForestData` to its result sheet as
 * `forest?: ForestData` (e.g. Cox regression hazard ratios, logistic-regression odds ratios,
 * multiple-regression coefficients, or the differences of a multiple-comparison test). The graph uses
 * the first result sheet of the graph's table that has one. Without one, the graph reads the table:
 *  - a grouped table: data sets A, B, C = estimate, lower limit, upper limit (one row per line of the plot);
 *  - a column table: the mean of each data set with its 95% confidence interval.
 */
import type { DataTable } from "../types";
import { isSummaryMode, summarize, usedRows } from "../lib/tableData";

export interface ForestRow {
  label: string;
  estimate: number;
  lower: number;
  upper: number;
  /** Relative weight (e.g. inverse variance): sets the size of the square. Optional. */
  weight?: number;
  /** A pooled / overall estimate, drawn as a diamond. */
  summary?: boolean;
}

export interface ForestData {
  rows: ForestRow[];
  /** Value meaning "no effect": 0 for differences and coefficients, 1 for ratios (the default is 0, or 1 when `ratio`). */
  nullValue?: number;
  /** Estimates are ratios (hazard / odds / risk ratios): a log X axis suits them. */
  ratio?: boolean;
  /** X-axis title, e.g. "Hazard ratio (95% CI)". */
  axisTitle?: string;
  /** Confidence level in percent (default 95). */
  level?: number;
}

/** The forest data an analysis result provides, if any (results may carry `forest`). */
export function forestFromResults(results: ReadonlyArray<object>): ForestData | null {
  for (const r of results) {
    const fd = (r as { forest?: ForestData }).forest;
    if (fd && Array.isArray(fd.rows) && fd.rows.length) return fd;
  }
  return null;
}

/** Forest data read from a table (see the module comment for the layouts understood). */
export function forestFromTable(t: DataTable): ForestData | null {
  const rows: ForestRow[] = [];
  if (t.kind === "grouped" && t.datasets.length >= 3) {
    const n = usedRows(t);
    for (let r = 0; r < n; r++) {
      const v = [0, 1, 2].map((ds) => summarize(t, ds, r, { allowMissingN: true })?.mean ?? NaN);
      if (!v.every(Number.isFinite)) continue;
      rows.push({ label: t.rowTitles[r] || `Row ${r + 1}`, estimate: v[0], lower: Math.min(v[1], v[2]), upper: Math.max(v[1], v[2]) });
    }
  } else if (t.kind === "column" || t.kind === "grouped" || t.kind === "multivar") {
    t.datasets.forEach((d, ds) => {
      const s = summarize(t, ds, isSummaryMode(t) ? 0 : null, { allowMissingN: true });
      if (!s || !Number.isFinite(s.mean)) return;
      const ci = Number.isFinite(s.ci) ? s.ci : 0;
      rows.push({ label: d.title || `Data set ${ds + 1}`, estimate: s.mean, lower: s.mean - ci, upper: s.mean + ci });
    });
  }
  return rows.length ? { rows, nullValue: 0 } : null;
}

/** Forest data for a graph: an analysis result's if available, otherwise the table's. */
export function forestData(t: DataTable, results: ReadonlyArray<object>): ForestData | null {
  return forestFromResults(results) ?? forestFromTable(t);
}

/** "1.23 [0.98, 1.54]" with the given number of significant digits. */
export function forestLabel(r: ForestRow, digits = 3): string {
  const f = (v: number) => (Number.isFinite(v) ? String(Number(v.toPrecision(digits))) : "–");
  return `${f(r.estimate)} [${f(r.lower)}, ${f(r.upper)}]`;
}
