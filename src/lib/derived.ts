/**
 * Calculated tables: a table whose values come from another table through a list of steps (normalize,
 * subtract a baseline, log…), worked out again whenever the source changes, so the raw data stay untouched
 * and the steps can be edited or removed later. Pure functions on a project draft.
 */
import type { DataTable, DerivedStep, Project } from "../types";
import { TRANSFORM_LABELS, transformTable } from "./tableData";
import { uid } from "./ids";

/** One step in words, e.g. "Normalize: 100% = mean of control data set (Vehicle)". */
export function stepLabel(s: DerivedStep, source?: DataTable): string {
  const base = s.kind === "multiply" ? `Y = Y × ${s.factor ?? 1}` : TRANSFORM_LABELS[s.kind];
  const control = s.kind === "normalizeControl" || s.kind === "baselineDataset" ? source?.datasets[s.control ?? 0]?.title : undefined;
  return control ? `${base} (${control})` : base;
}

/** Apply the steps to a copy of the source (throws with a plain-language message when a step can't be applied). */
export function applySteps(source: DataTable, steps: DerivedStep[]): DataTable {
  let t = source;
  steps.forEach((s, i) => {
    try {
      t = transformTable(t, s.kind, s.control ?? 0, s.factor ?? 1);
    } catch (e) {
      throw new Error(`Step ${i + 1} (${stepLabel(s, source)}): ${(e as Error).message}`);
    }
  });
  return t === source ? structuredClone(source) : t;
}

/** Copy the calculated values into the derived table, keeping its id, name, data-set ids (graph styles) and spec. */
function adopt(target: DataTable, result: DataTable) {
  target.kind = result.kind;
  target.entryMode = result.entryMode;
  target.replicates = result.replicates;
  target.xTitle = result.xTitle;
  target.x = result.x;
  target.rowTitles = result.rowTitles;
  target.nRows = result.nRows;
  target.excluded = result.excluded.slice();
  delete target.formulas;
  delete target.link;
  const old = target.datasets;
  target.datasets = result.datasets.map((d, i) => ({ id: old[i]?.id ?? uid("ds"), title: d.title, values: d.values }));
}

/** Tables in an order where every source comes before the tables calculated from it (cycles are left out). */
function order(p: Project): DataTable[] {
  const byId = new Map(p.tables.map((t) => [t.id, t]));
  const done = new Set<string>();
  const out: DataTable[] = [];
  const visit = (t: DataTable, path: Set<string>) => {
    if (done.has(t.id) || path.has(t.id)) return;
    path.add(t.id);
    const src = t.derived ? byId.get(t.derived.sourceId) : undefined;
    if (src?.derived) visit(src, path);
    path.delete(t.id);
    if (!done.has(t.id)) {
      done.add(t.id);
      if (t.derived) out.push(t);
    }
  };
  p.tables.forEach((t) => visit(t, new Set()));
  return out;
}

/** Recalculate every calculated table from its source. A missing source or failing step is recorded in `derived.error`. */
export function recalcDerived(p: Project): void {
  if (!p.tables.some((t) => t.derived)) return;
  const byId = new Map(p.tables.map((t) => [t.id, t]));
  for (const t of order(p)) {
    const spec = t.derived!;
    const src = byId.get(spec.sourceId);
    if (!src || src === t) {
      spec.error = "The table it was calculated from has been deleted; the values are the last ones calculated.";
      continue;
    }
    try {
      adopt(t, applySteps(src, spec.steps));
      delete spec.error;
    } catch (e) {
      spec.error = (e as Error).message;
    }
  }
}

/** A new calculated table from `source` (not yet added to the project). */
export function newDerivedTable(source: DataTable, steps: DerivedStep[], name?: string): DataTable {
  const result = applySteps(source, steps);
  const t: DataTable = { ...result, id: uid("tbl"), name: name ?? `${source.name} (${steps.length === 1 ? stepLabel(steps[0], source).replace(/^Normalize: |^Subtract baseline: /, "") : "calculated"})`, derived: { sourceId: source.id, steps: structuredClone(steps) } };
  t.datasets = t.datasets.map((d) => ({ ...d, id: uid("ds") }));
  delete t.link;
  delete t.formulas;
  return t;
}

/** Tables calculated (directly or through others) from this one. */
export function dependents(p: Project, tableId: string): DataTable[] {
  const out: DataTable[] = [];
  const walk = (id: string) =>
    p.tables.forEach((t) => {
      if (t.derived?.sourceId === id && !out.includes(t)) {
        out.push(t);
        walk(t.id);
      }
    });
  walk(tableId);
  return out;
}
