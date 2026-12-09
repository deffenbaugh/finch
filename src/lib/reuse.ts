/**
 * Reuse a project on new data: a copy of the project in which chosen tables are emptied (ready for new
 * values) or filled from a file, while every analysis, graph, layout and note is kept and recalculates.
 */
import type { Project } from "../types";
import { applyFileContent } from "./actions";
import { recalcProject } from "./formulas";
import type { TableContent } from "./templates";

export type ReuseChoice = { mode: "keep" } | { mode: "clear" } | { mode: "file"; content: TableContent; fileName: string };

/** A new project (not yet saved anywhere) built from `p` with new data. */
export function reuseProject(p: Project, choices: Record<string, ReuseChoice>, name: string): Project {
  const d: Project = structuredClone(p);
  d.name = name;
  delete d.dismissedChecks;
  delete d.history;
  for (const t of d.tables) {
    const c = choices[t.id] ?? { mode: "keep" };
    if (t.derived || c.mode === "keep") continue;
    delete t.link;
    if (c.mode === "clear") {
      // the design stays (titles, X values, row titles, formulas); the measured values go
      const formulas = t.formulas ?? {};
      t.datasets.forEach((ds, di) => ds.values.forEach((col, s) => col.forEach((_, r) => (col[r] = formulas[`${di}:${s}:${r}`] ? col[r] : null))));
      t.excluded = [];
    } else applyFileContent(d, t.id, c.content);
  }
  recalcProject(d);
  return d;
}
