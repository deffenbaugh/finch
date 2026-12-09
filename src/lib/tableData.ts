import type { Cell, DataTable, DerivedStep } from "../types";
import { clean, mean, median, percentile, sd, sortedCopy } from "../stats/descriptive";
import { tInv } from "../stats/distributions";
import type { SurvivalSubject } from "../stats/survival";
import { subcolumnCount } from "./factory";
import { uid } from "./ids";

export const exKey = (ds: number, sub: number, row: number) => `${ds}:${sub}:${row}`;

export function isExcluded(t: DataTable, ds: number, sub: number, row: number): boolean {
  return t.excluded.includes(exKey(ds, sub, row));
}

/** Raw cell value or null. ds = -1 → X column. */
export function cell(t: DataTable, ds: number, sub: number, row: number): Cell {
  if (ds === -1) return t.x[row] ?? null;
  return t.datasets[ds]?.values[sub]?.[row] ?? null;
}

/** Cell value honoring exclusions. */
export function usable(t: DataTable, ds: number, sub: number, row: number): Cell {
  if (isExcluded(t, ds, sub, row)) return null;
  const v = cell(t, ds, sub, row);
  return v != null && Number.isFinite(v) ? v : null;
}

export function isSummaryMode(t: DataTable): boolean {
  return t.entryMode === "meanSdN" || t.entryMode === "meanSemN";
}

/** Number of rows actually containing data (last non-empty row + 1). */
export function usedRows(t: DataTable): number {
  let last = -1;
  for (let r = 0; r < t.nRows; r++) {
    if (t.x[r] != null || (t.rowTitles[r] ?? "") !== "") last = r;
    for (const ds of t.datasets) for (const sub of ds.values) if (sub[r] != null) last = Math.max(last, r);
  }
  return last + 1;
}

/**
 * Values of one data set stacked across all subcolumns and rows (column
 * tables put replicates down the rows). Keeps row alignment for paired
 * tests when only one subcolumn exists.
 */
export function columnValues(t: DataTable, ds: number): Cell[] {
  // Mean / SD / N tables have no raw values (the three cells are a summary, not three data points)
  if (isSummaryMode(t)) return [];
  const n = usedRows(t);
  const nSub = subcolumnCount(t);
  const out: Cell[] = [];
  for (let s = 0; s < nSub; s++) for (let r = 0; r < n; r++) out.push(usable(t, ds, s, r));
  if (nSub === 1) return out;
  return out.filter((v) => v != null);
}

export interface Summary {
  mean: number;
  sd: number;
  sem: number;
  n: number;
  median: number;
  q1: number;
  q3: number;
  min: number;
  max: number;
  ci: number;
  values: number[];
  fromSummary: boolean;
}

export function summaryFromValues(values: number[]): Summary {
  const n = values.length;
  const s = sortedCopy(values);
  const m = mean(values);
  const sdv = n > 1 ? sd(values) : NaN;
  const sem = sdv / Math.sqrt(n);
  return {
    mean: m,
    sd: sdv,
    sem,
    n,
    median: median(values),
    q1: percentile(s, 0.25, true),
    q3: percentile(s, 0.75, true),
    min: s[0],
    max: s[n - 1],
    ci: n > 1 ? tInv(0.975, n - 1) * sem : NaN,
    values,
    fromSummary: false,
  };
}

/** Summary of one data set at a row (XY / grouped) or overall (column tables, row = null). */
export function summarize(t: DataTable, ds: number, row: number | null, opts?: { allowMissingN?: boolean }): Summary | null {
  if (isSummaryMode(t)) {
    if (row === null) return null;
    const m = usable(t, ds, 0, row);
    const e = usable(t, ds, 1, row);
    const n = usable(t, ds, 2, row);
    if (m == null) return null;
    // a blank N means the row can't be analyzed (it is not N = 1); graphs still draw the mean,
    // and the SD when it was entered directly, but no error that needs N
    if (n == null || !(n >= 1)) {
      if (!opts?.allowMissingN) return null;
      const sdv = e != null && t.entryMode === "meanSdN" ? e : NaN;
      return { mean: m, sd: sdv, sem: NaN, n: NaN, median: m, q1: NaN, q3: NaN, min: NaN, max: NaN, ci: NaN, values: [], fromSummary: true };
    }
    const sdv = e == null ? NaN : t.entryMode === "meanSdN" ? e : e * Math.sqrt(n);
    const sem = sdv / Math.sqrt(n);
    return { mean: m, sd: sdv, sem, n, median: m, q1: NaN, q3: NaN, min: NaN, max: NaN, ci: n > 1 ? tInv(0.975, n - 1) * sem : NaN, values: [], fromSummary: true };
  }
  let values: number[];
  if (row === null) values = clean(columnValues(t, ds));
  else {
    values = [];
    const nSub = subcolumnCount(t);
    for (let s = 0; s < nSub; s++) {
      const v = usable(t, ds, s, row);
      if (v != null) values.push(v);
    }
  }
  if (!values.length) return null;
  return summaryFromValues(values);
}

/** Cell replicates for a grouped table: data[row][ds] = values. */
export function groupedCells(t: DataTable, datasets?: number[]): number[][][] {
  const n = usedRows(t);
  const dsList = datasets ?? t.datasets.map((_, i) => i);
  const out: number[][][] = [];
  for (let r = 0; r < n; r++) {
    out.push(
      dsList.map((ds) => {
        const vals: number[] = [];
        for (let s = 0; s < subcolumnCount(t); s++) {
          const v = usable(t, ds, s, r);
          if (v != null) vals.push(v);
        }
        return vals;
      }),
    );
  }
  return out;
}

/** All (x, y) points of a data set in an XY table (each replicate is a point). */
export function xyPoints(t: DataTable, ds: number): Array<{ x: number; y: number; row: number }> {
  const pts: Array<{ x: number; y: number; row: number }> = [];
  const n = usedRows(t);
  const nSub = isSummaryMode(t) ? 1 : subcolumnCount(t);
  for (let r = 0; r < n; r++) {
    const x = usable(t, -1, 0, r);
    if (x == null) continue;
    for (let s = 0; s < nSub; s++) {
      const y = usable(t, ds, s, r);
      if (y != null) pts.push({ x, y, row: r });
    }
  }
  return pts;
}

/** Survival rows left out of an analysis because they can't be read. */
export interface SurvivalIssues {
  /** Codes other than 1 (event) or 0 (censored). */
  badCodes: number;
  /** Negative times. */
  negativeTimes: number;
}

/** Survival subjects for one group (rows with a time and a 0/1 code in this column), plus what was left out. */
export function survivalSubjectsChecked(t: DataTable, ds: number): { subjects: SurvivalSubject[]; issues: SurvivalIssues } {
  const subjects: SurvivalSubject[] = [];
  const issues: SurvivalIssues = { badCodes: 0, negativeTimes: 0 };
  const n = usedRows(t);
  for (let r = 0; r < n; r++) {
    const time = usable(t, -1, 0, r);
    const code = usable(t, ds, 0, r);
    if (time == null || code == null) continue;
    if (code !== 0 && code !== 1) issues.badCodes++;
    else if (time < 0) issues.negativeTimes++;
    else subjects.push({ time, event: code });
  }
  return { subjects, issues };
}

/** Survival subjects for one group: rows with a time ≥ 0 and a code of 1 (event) or 0 (censored). */
export function survivalSubjects(t: DataTable, ds: number): SurvivalSubject[] {
  return survivalSubjectsChecked(t, ds).subjects;
}

/** Rows of a survival table (all groups) left out for an unreadable code or a negative time, and a note to show. */
export function survivalIssues(t: DataTable, datasets?: number[]): SurvivalIssues & { note: string | null } {
  const total: SurvivalIssues = { badCodes: 0, negativeTimes: 0 };
  for (const ds of datasets ?? t.datasets.map((_, i) => i)) {
    if (ds < 0 || ds >= t.datasets.length) continue;
    const { issues } = survivalSubjectsChecked(t, ds);
    total.badCodes += issues.badCodes;
    total.negativeTimes += issues.negativeTimes;
  }
  const parts: string[] = [];
  if (total.badCodes) parts.push(`${total.badCodes} value${total.badCodes === 1 ? "" : "s"} other than 1 (event) or 0 (censored)`);
  if (total.negativeTimes) parts.push(`${total.negativeTimes} negative time${total.negativeTimes === 1 ? "" : "s"}`);
  return { ...total, note: parts.length ? `Left out: ${parts.join(" and ")}.` : null };
}

export function contingencyMatrix(t: DataTable): number[][] {
  const n = usedRows(t);
  const m: number[][] = [];
  for (let r = 0; r < n; r++) m.push(t.datasets.map((_, ds) => usable(t, ds, 0, r) ?? 0));
  return m;
}

// ---------------------------------------------------------------- Transforms

export type TransformKind = DerivedStep["kind"];

export const TRANSFORM_LABELS: Record<TransformKind, string> = {
  log10x: "X = Log10(X)",
  log10y: "Y = Log10(Y)",
  log2y: "Y = Log2(Y)",
  lny: "Y = ln(Y)",
  multiply: "Y = Y × a number (change units)",
  normalizeMinMax: "Normalize: 0% = smallest, 100% = largest mean (each data set)",
  normalizeControl: "Normalize: 100% = mean of control data set",
  normalizeFirstRow: "Normalize: 100% = first row of each data set",
  baselineFirstRow: "Subtract baseline: first row of each data set",
  baselineDataset: "Subtract baseline: control data set (row by row)",
};

const log10 = (v: Cell): Cell => (v != null && v > 0 ? Math.log10(v) : null);

/** Transforms that change values non-linearly: they can't be applied to a mean and its SD / SEM. */
const NONLINEAR_Y: TransformKind[] = ["log10y", "log2y", "lny"];

/** Why a transform can't be applied to this table (null if it can). */
export function transformProblem(t: DataTable, kind: TransformKind, control = 0, factor = 1): string | null {
  if (kind === "multiply" && (!Number.isFinite(factor) || factor === 0)) return "Multiply by a number other than 0.";
  if (isSummaryMode(t) && NONLINEAR_Y.includes(kind))
    return "This transform can't be applied to a table of means with SD or SEM: the SD of the transformed values can't be worked out from the summary. Enter the raw replicate values instead.";
  if ((kind === "normalizeControl" || kind === "baselineDataset") && (control < 0 || control >= t.datasets.length)) return "Choose a control data set.";
  return null;
}

/**
 * Returns a new table containing the transformed copy of t (a snapshot: no file link, no formulas).
 * Mean / SD / N tables: linear transforms (normalize, subtract a baseline) are applied to the means, with
 * SD / SEM scaled by the same factor (unchanged by a shift); nonlinear ones (log) throw an Error.
 */
export function transformTable(t: DataTable, kind: TransformKind, control = 0, factor = 1): DataTable {
  const problem = transformProblem(t, kind, control, factor);
  if (problem) throw new Error(problem);
  const c: DataTable = structuredClone(t);
  delete c.link;
  delete c.formulas;
  c.id = uid("tbl");
  c.name = `${t.name} (${kind.startsWith("log") || kind === "lny" ? TRANSFORM_LABELS[kind] : kind === "multiply" ? `× ${factor}` : kind.startsWith("normalize") ? "normalized" : "baseline-subtracted"})`;
  c.datasets.forEach((d) => (d.id = uid("ds")));
  const summary = isSummaryMode(t);
  const columnLike = (t.kind === "column" || t.kind === "multivar") && !summary;
  const mapY = (fn: (v: Cell, ds: number, sub: number, row: number) => Cell) => {
    c.datasets.forEach((d, ds) =>
      d.values.forEach((col, sub) => {
        if (summary && sub > 0) return;
        for (let r = 0; r < col.length; r++) col[r] = fn(col[r], ds, sub, r);
      }),
    );
  };
  /** v → scale·v + shift, row by row; on Mean / SD / N tables the SD or SEM is multiplied by |scale|. */
  const linear = (f: (ds: number, row: number) => { scale: number; shift: number } | null) => {
    c.datasets.forEach((d, ds) =>
      d.values.forEach((col, sub) => {
        if (summary && sub > 1) return; // N
        for (let r = 0; r < col.length; r++) {
          const v = col[r];
          if (v == null) continue;
          const k = f(ds, r);
          const out = k == null || !Number.isFinite(k.scale) || !Number.isFinite(k.shift) ? null : summary && sub === 1 ? Math.abs(k.scale) * v : k.scale * v + k.shift;
          col[r] = out != null && Number.isFinite(out) ? out : null;
        }
      }),
    );
  };
  const rowMeans = (ds: number) => Array.from({ length: t.nRows }, (_, r) => summarize(t, ds, r)?.mean ?? NaN);
  switch (kind) {
    case "log10x":
      c.x = c.x.map(log10);
      c.xTitle = `log(${t.xTitle})`;
      break;
    case "log10y":
      mapY((v) => log10(v));
      break;
    case "log2y":
      mapY((v) => (v != null && v > 0 ? Math.log2(v) : null));
      break;
    case "lny":
      mapY((v) => (v != null && v > 0 ? Math.log(v) : null));
      break;
    case "multiply":
      linear(() => ({ scale: factor, shift: 0 }));
      break;
    case "normalizeFirstRow": {
      const first = t.datasets.map((_, ds) => (columnLike ? usable(t, ds, 0, 0) ?? NaN : rowMeans(ds)[0]));
      linear((ds) => (Number.isFinite(first[ds]) && first[ds] !== 0 ? { scale: 100 / first[ds], shift: 0 } : null));
      break;
    }
    case "normalizeMinMax": {
      const ranges = t.datasets.map((_, ds) => {
        const ms = columnLike ? clean(columnValues(t, ds)) : rowMeans(ds).filter(Number.isFinite);
        return ms.length ? [Math.min(...ms), Math.max(...ms)] : [NaN, NaN];
      });
      linear((ds) => {
        const [lo, hi] = ranges[ds];
        return hi > lo ? { scale: 100 / (hi - lo), shift: (-100 * lo) / (hi - lo) } : null;
      });
      break;
    }
    case "normalizeControl": {
      if (columnLike || (summary && (t.kind === "column" || t.kind === "multivar"))) {
        const ref = summary ? rowMeans(control)[0] : mean(clean(columnValues(t, control)));
        linear(() => (Number.isFinite(ref) && ref !== 0 ? { scale: 100 / ref, shift: 0 } : null));
      } else {
        const refs = rowMeans(control);
        linear((_ds, r) => (Number.isFinite(refs[r]) && refs[r] !== 0 ? { scale: 100 / refs[r], shift: 0 } : null));
      }
      break;
    }
    case "baselineFirstRow": {
      const first = t.datasets.map((_, ds) => (columnLike ? usable(t, ds, 0, 0) ?? 0 : rowMeans(ds)[0]));
      linear((ds) => (Number.isFinite(first[ds]) ? { scale: 1, shift: -first[ds] } : null));
      break;
    }
    case "baselineDataset": {
      if (columnLike) {
        linear((_ds, r) => {
          const b = usable(t, control, 0, r);
          return b == null ? null : { scale: 1, shift: -b };
        });
      } else {
        const refs = rowMeans(control);
        linear((_ds, r) => (Number.isFinite(refs[r]) ? { scale: 1, shift: -refs[r] } : null));
      }
      break;
    }
  }
  return c;
}

/**
 * Drop excluded-cell and formula keys that point outside the table's shape (after fewer replicates,
 * data sets or rows). Keys are "ds:sub:row", ds = -1 for the X column.
 */
export function pruneOutOfShapeKeys(t: DataTable): void {
  const nSub = subcolumnCount(t);
  const inShape = (k: string) => {
    const parts = k.split(":");
    if (parts.length !== 3) return false;
    const [ds, sub, row] = parts.map(Number);
    if (![ds, sub, row].every(Number.isInteger) || row < 0 || row >= t.nRows || sub < 0) return false;
    if (ds === -1) return sub === 0;
    return ds >= 0 && ds < t.datasets.length && sub < nSub;
  };
  if (Array.isArray(t.excluded)) t.excluded = t.excluded.filter((k) => typeof k === "string" && inShape(k));
  if (t.formulas) for (const k of Object.keys(t.formulas)) if (!inShape(k)) delete t.formulas[k];
}

/** Ensure every value array has at least nRows entries and the right number of subcolumns. */
export function normalizeShape(t: DataTable): void {
  const nSub = subcolumnCount(t);
  while (t.x.length < t.nRows) t.x.push(null);
  while (t.rowTitles.length < t.nRows) t.rowTitles.push("");
  for (const d of t.datasets) {
    while (d.values.length < nSub) d.values.push([]);
    if (d.values.length > nSub) d.values.length = nSub;
    for (const col of d.values) while (col.length < t.nRows) col.push(null);
  }
  pruneOutOfShapeKeys(t);
}

/** Nested tables: values of each subcolumn (subject) of a data set; empty subjects are omitted. */
export function nestedSubjects(t: DataTable, ds: number): Array<{ sub: number; values: number[] }> {
  const n = usedRows(t);
  const out: Array<{ sub: number; values: number[] }> = [];
  for (let s = 0; s < subcolumnCount(t); s++) {
    const values: number[] = [];
    for (let r = 0; r < n; r++) {
      const v = usable(t, ds, s, r);
      if (v != null) values.push(v);
    }
    if (values.length) out.push({ sub: s, values });
  }
  return out;
}
