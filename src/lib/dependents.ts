/**
 * What else in a project uses a sheet or a data set, so deleting it can warn first
 * ("2 results, 1 graph and 1 layout use this table").
 */
import type { AnalysisSpec, Project, Selection } from "../types";

export interface Dependents {
  analyses: string[];
  graphs: string[];
  /** Layouts showing an affected graph ("Layout 1 (2 graphs)"). */
  layouts: string[];
}

const empty = (): Dependents => ({ analyses: [], graphs: [], layouts: [] });

function layoutsShowing(p: Project, graphIds: string[]): string[] {
  const out: string[] = [];
  for (const l of p.layouts) {
    const n = (l.panels ?? []).filter((pn) => graphIds.includes(pn.graphId)).length;
    if (n) out.push(n > 1 ? `${l.name} (${n} graphs)` : l.name);
  }
  return out;
}

/** Sheets that change or disappear when `sel` is deleted. */
export function sheetDependents(p: Project, sel: Selection): Dependents {
  const d = empty();
  if (sel.type === "table") {
    const graphs = p.graphs.filter((g) => g.tableId === sel.id);
    d.analyses = p.analyses.filter((a) => a.tableId === sel.id).map((a) => a.name);
    d.graphs = graphs.map((g) => g.name);
    d.layouts = layoutsShowing(p, graphs.map((g) => g.id));
  } else if (sel.type === "graph") {
    d.layouts = layoutsShowing(p, [sel.id]);
  }
  return d;
}

/** Does this analysis read data set `ds` of its table? (No explicit choice means every data set.) */
export function analysisUsesDataset(a: AnalysisSpec, ds: number): boolean {
  const o = a.options ?? {};
  const singles = [o.a, o.b, o.control, o.yVar, o.eventVar].filter((x): x is number => typeof x === "number");
  const lists = [...(o.datasets ?? []), ...(o.xVars ?? [])];
  const explicit = o.datasets !== undefined || o.xVars !== undefined || o.a !== undefined || o.b !== undefined || o.yVar !== undefined;
  if (!explicit) return true;
  return singles.includes(ds) || lists.includes(ds);
}

/** Results, graphs and layouts that show data set `ds` of a table. */
export function datasetDependents(p: Project, tableId: string, ds: number): Dependents {
  const d = empty();
  d.analyses = p.analyses.filter((a) => a.tableId === tableId && analysisUsesDataset(a, ds)).map((a) => a.name);
  const graphs = p.graphs.filter((g) => g.tableId === tableId);
  d.graphs = graphs.map((g) => g.name);
  d.layouts = layoutsShowing(p, graphs.map((g) => g.id));
  return d;
}

export const hasDependents = (d: Dependents) => d.analyses.length + d.graphs.length + d.layouts.length > 0;

function list(names: string[], max = 4): string {
  const shown = names.slice(0, max).map((n) => `“${n}”`);
  if (names.length > max) shown.push(`and ${names.length - max} more`);
  return shown.join(", ");
}

/** Plain-language lines for a confirmation dialog. */
export function describeDependents(d: Dependents, mode: "removed" | "changed"): string {
  const lines: string[] = [];
  const verb = mode === "removed" ? "will be deleted too" : "will change";
  if (d.analyses.length) lines.push(`• ${d.analyses.length === 1 ? "Result sheet" : `${d.analyses.length} result sheets`} ${verb}: ${list(d.analyses)}`);
  if (d.graphs.length) lines.push(`• ${d.graphs.length === 1 ? "Graph" : `${d.graphs.length} graphs`} ${verb}: ${list(d.graphs)}`);
  if (d.layouts.length) {
    const what = d.layouts.length === 1 ? "Layout" : `${d.layouts.length} layouts`;
    lines.push(mode === "removed" ? `• ${what} will lose these graphs: ${list(d.layouts)}` : `• ${what} showing these graphs: ${list(d.layouts)}`);
  }
  return lines.join("\n");
}

/** The full confirmation message for deleting a sheet. */
export function deleteSheetMessage(p: Project, sel: Selection, label: string): string {
  const d = sheetDependents(p, sel);
  if (!hasDependents(d)) return `Delete “${label}”? (You can undo this with ⌘Z.)`;
  if (sel.type === "graph") return `Delete “${label}”? It is placed on a layout:\n\n${describeDependents(d, "removed").replace("will lose these graphs", "will lose this graph")}\n\n(You can undo this with ⌘Z.)`;
  return `Delete “${label}”? Other sheets use it:\n\n${describeDependents(d, "removed")}\n\n(You can undo this with ⌘Z.)`;
}

/** The full confirmation message for deleting a data set (column). */
export function deleteDatasetMessage(p: Project, tableId: string, ds: number): string {
  const t = p.tables.find((x) => x.id === tableId);
  const title = t?.datasets[ds]?.title || `data set ${ds + 1}`;
  const d = datasetDependents(p, tableId, ds);
  if (!hasDependents(d)) return `Delete the data set “${title}”? (You can undo this with ⌘Z.)`;
  return `Delete the data set “${title}”? It is used by:\n\n${describeDependents(d, "changed")}\n\n(You can undo this with ⌘Z.)`;
}
