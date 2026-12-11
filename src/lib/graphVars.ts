/**
 * Graphs of chosen variables: on a Multiple-variables table (one column per variable, one row per subject),
 * a graph can show one variable (Y) split into groups by another variable or by the row titles, the way
 * statistics packages that work on long data do. The table itself is never reshaped: the graph draws from a
 * column table made on the fly, with one data set per group.
 */
import type { DataTable, GraphKind, GraphSpec } from "../types";
import { exKey } from "./tableData";

/** Graph kinds that can show a chosen variable split into groups. */
export const VAR_GRAPH_KINDS: ReadonlySet<GraphKind> = new Set<GraphKind>(["scatter", "box", "bar", "violin", "histogram", "qq", "ecdf"]);

export function usesVars(graph: Pick<GraphSpec, "vars" | "kind">, t: Pick<DataTable, "kind"> | undefined): boolean {
  return !!graph.vars && t?.kind === "multivar" && VAR_GRAPH_KINDS.has(graph.kind);
}

const fmtLevel = (v: number) => String(Number(v.toPrecision(10)));
const CODES = /\s*\(((?:\s*-?[\d.]+\s*=\s*[^,;=)]+[,;]?)+)\)\s*$/;

/** Labels written into a variable's name, as in "Sex (0=F, 1=M)" → { "0": "F", "1": "M" }. */
export function levelLabels(title: string): Record<string, string> {
  const m = CODES.exec(title);
  if (!m) return {};
  const out: Record<string, string> = {};
  for (const part of m[1].split(/[,;]/)) {
    const kv = /^\s*(-?[\d.]+)\s*=\s*(.+?)\s*$/.exec(part);
    if (kv) out[fmtLevel(Number(kv[1]))] = kv[2];
  }
  return out;
}

/** Name of the grouping chosen for a graph ("" when there is none), without the codes: "Sex (0=F, 1=M)" → "Sex". */
export function groupVarName(t: DataTable, group: number | "rows" | undefined): string {
  if (group === undefined) return "";
  if (group === "rows") return "Row title";
  return (t.datasets[group]?.title ?? "").replace(CODES, "");
}

/** The table a graph draws: for a graph of chosen variables, a column table with one data set per group. */
export function graphTable(graph: Pick<GraphSpec, "vars" | "kind">, t: DataTable): DataTable {
  if (!usesVars(graph, t)) return t;
  const { y, group } = graph.vars!;
  const yd = t.datasets[y];
  if (!yd) return t;
  const ex = new Set(t.excluded);
  const levels = new Map<string, number[]>();
  const order: Array<{ key: string; num: number | null }> = [];
  for (let r = 0; r < t.nRows; r++) {
    const v = yd.values[0]?.[r];
    if (v == null || !Number.isFinite(v) || ex.has(exKey(y, 0, r))) continue;
    let key = "";
    let num: number | null = null;
    if (group === "rows") key = (t.rowTitles[r] ?? "").trim();
    else if (group !== undefined) {
      const g = t.datasets[group]?.values[0]?.[r];
      if (g == null || !Number.isFinite(g) || ex.has(exKey(group, 0, r))) continue;
      num = g;
      key = fmtLevel(g);
    } else key = yd.title || "Y";
    if (!key) continue;
    if (!levels.has(key)) {
      levels.set(key, []);
      order.push({ key, num });
    }
    levels.get(key)!.push(v);
  }
  // numeric groups in increasing order; row titles in the order they first appear
  if (group !== undefined && group !== "rows") order.sort((a, b) => (a.num ?? 0) - (b.num ?? 0));
  const labels = typeof group === "number" ? levelLabels(t.datasets[group]?.title ?? "") : {};
  const nRows = Math.max(1, ...[...levels.values()].map((x) => x.length));
  return {
    ...t,
    kind: "column",
    entryMode: "replicates",
    replicates: 1,
    x: new Array(nRows).fill(null),
    rowTitles: new Array(nRows).fill(""),
    nRows,
    excluded: [],
    formulas: undefined,
    datasets: order.map(({ key }) => {
      const vals: Array<number | null> = [...levels.get(key)!];
      while (vals.length < nRows) vals.push(null);
      return { id: `${yd.id}:${key}`, title: labels[key] ?? key, values: [vals] };
    }),
  };
}
