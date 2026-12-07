import type { Cell, DataTable } from "../types";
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
export function summarize(t: DataTable, ds: number, row: number | null): Summary | null {
  if (isSummaryMode(t)) {
    if (row === null) return null;
    const m = usable(t, ds, 0, row);
    const e = usable(t, ds, 1, row);
    const n = usable(t, ds, 2, row) ?? 1;
    if (m == null) return null;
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

/** Survival subjects for one group: rows with a time and a 0/1 code in this column. */
export function survivalSubjects(t: DataTable, ds: number): SurvivalSubject[] {
  const out: SurvivalSubject[] = [];
  const n = usedRows(t);
  for (let r = 0; r < n; r++) {
    const time = usable(t, -1, 0, r);
    const code = usable(t, ds, 0, r);
    if (time == null || code == null) continue;
    out.push({ time, event: code === 0 ? 0 : 1 });
  }
  return out;
}

export function contingencyMatrix(t: DataTable): number[][] {
  const n = usedRows(t);
  const m: number[][] = [];
  for (let r = 0; r < n; r++) m.push(t.datasets.map((_, ds) => usable(t, ds, 0, r) ?? 0));
  return m;
}

// ---------------------------------------------------------------- Transforms

export type TransformKind = "log10x" | "log10y" | "normalizeMinMax" | "normalizeControl" | "baselineFirstRow" | "baselineDataset";

export const TRANSFORM_LABELS: Record<TransformKind, string> = {
  log10x: "X = Log10(X)",
  log10y: "Y = Log10(Y)",
  normalizeMinMax: "Normalize: 0% = smallest, 100% = largest mean (each data set)",
  normalizeControl: "Normalize: 100% = mean of control data set",
  baselineFirstRow: "Subtract baseline: first row of each data set",
  baselineDataset: "Subtract baseline: control data set (row by row)",
};

const log10 = (v: Cell): Cell => (v != null && v > 0 ? Math.log10(v) : null);

/** Returns a new table containing the transformed copy of t. */
export function transformTable(t: DataTable, kind: TransformKind, control = 0): DataTable {
  const c: DataTable = structuredClone(t);
  c.id = uid("tbl");
  c.name = `${t.name} (${kind.startsWith("log") ? TRANSFORM_LABELS[kind] : kind.startsWith("normalize") ? "normalized" : "baseline-subtracted"})`;
  c.datasets.forEach((d) => (d.id = uid("ds")));
  const mapY = (fn: (v: Cell, ds: number, sub: number, row: number) => Cell) => {
    const summary = isSummaryMode(t);
    c.datasets.forEach((d, ds) =>
      d.values.forEach((col, sub) => {
        if (summary && sub > 0) return;
        for (let r = 0; r < col.length; r++) col[r] = fn(col[r], ds, sub, r);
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
    case "normalizeMinMax": {
      const ranges = t.datasets.map((_, ds) => {
        const ms = (t.kind === "column" || t.kind === "multivar") ? clean(columnValues(t, ds)) : rowMeans(ds).filter(Number.isFinite);
        return [Math.min(...ms), Math.max(...ms)];
      });
      mapY((v, ds) => (v == null ? null : (100 * (v - ranges[ds][0])) / (ranges[ds][1] - ranges[ds][0])));
      if (isSummaryMode(t)) c.datasets.forEach((d, ds) => (d.values[1] = d.values[1].map((e) => (e == null ? null : (100 * e) / (ranges[ds][1] - ranges[ds][0])))));
      break;
    }
    case "normalizeControl": {
      if (t.kind === "column" || t.kind === "multivar") {
        const ref = mean(clean(columnValues(t, control)));
        mapY((v) => (v == null ? null : (100 * v) / ref));
      } else {
        const refs = rowMeans(control);
        mapY((v, _ds, _s, r) => (v == null || !Number.isFinite(refs[r]) ? null : (100 * v) / refs[r]));
      }
      break;
    }
    case "baselineFirstRow": {
      const first = t.datasets.map((_, ds) => ((t.kind === "column" || t.kind === "multivar") ? usable(t, ds, 0, 0) ?? 0 : rowMeans(ds)[0]));
      mapY((v, ds) => (v == null ? null : v - first[ds]));
      break;
    }
    case "baselineDataset": {
      if (t.kind === "column" || t.kind === "multivar") {
        mapY((v, _ds, _s, r) => {
          const b = usable(t, control, 0, r);
          return v == null || b == null ? null : v - b;
        });
      } else {
        const refs = rowMeans(control);
        mapY((v, _ds, _s, r) => (v == null || !Number.isFinite(refs[r]) ? null : v - refs[r]));
      }
      break;
    }
  }
  return c;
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
