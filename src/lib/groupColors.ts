/**
 * Group colors: one color per group name for the whole project, so "Vehicle" is the same color in
 * every graph. The project keeps `groupColors` (group name in lower case → color); every graph that
 * takes part shows each data set whose title matches in that color.
 *
 * A graph takes part unless `format.independentColors` is set. Changing a matching data set's
 * color in any graph changes the group's color everywhere (`syncGroupColors` runs after each edit).
 */
import type { GraphKind, GraphSpec, Project } from "../types";
import { resolveStyle } from "./styles";
import { graphTable } from "./graphVars";

/** Graph kinds whose data sets are groups drawn in their own color. */
const GROUP_KINDS = new Set<GraphKind>(["bar", "scatter", "box", "violin", "beforeAfter", "xy", "km", "contingencyBar", "stacked", "stacked100", "histogram", "nestedScatter", "superplot", "estimation", "floatingBar", "ecdf"]);

export const groupKey = (title: string) => title.trim().toLowerCase();

export function takesPart(g: GraphSpec): boolean {
  return GROUP_KINDS.has(g.kind) && !g.format.independentColors;
}

/** After an edit: adopt a group color the user just changed in a graph, then apply the colors everywhere. */
export function syncGroupColors(prev: Project, draft: Project): void {
  const map = draft.groupColors;
  if (!map || !Object.keys(map).length) return;
  // a graph of chosen variables draws its groups, not the table's variables
  const titles = (g: GraphSpec) => {
    const t = draft.tables.find((x) => x.id === g.tableId);
    return t ? graphTable(g, t).datasets.map((d) => groupKey(d.title)) : [];
  };
  // 1. a color changed in one graph during this edit (and the group's color did not) → it is the new group color
  for (const g of draft.graphs) {
    if (!takesPart(g)) continue;
    const before = prev.graphs.find((x) => x.id === g.id);
    if (!before || !takesPart(before)) continue;
    titles(g).forEach((k, i) => {
      const c = g.datasetStyles?.[i]?.color;
      if (k in map && c && c !== before.datasetStyles?.[i]?.color && prev.groupColors?.[k] === map[k]) map[k] = c;
    });
  }
  // 2. every taking-part graph shows each matching data set in its group color
  for (const g of draft.graphs) {
    if (!takesPart(g)) continue;
    titles(g).forEach((k, i) => {
      const c = map[k];
      if (!c || g.datasetStyles?.[i]?.color === c) return;
      g.datasetStyles ??= {};
      g.datasetStyles[i] = { ...(g.datasetStyles[i] ?? {}), color: c };
    });
  }
}

/** Link a graph's groups to the project colors; groups not yet known keep the color they have now. */
export function linkGraph(draft: Project, graphId: string): void {
  const g = draft.graphs.find((x) => x.id === graphId);
  const t0 = g && draft.tables.find((x) => x.id === g.tableId);
  if (!g || !t0) return;
  const t = graphTable(g, t0);
  delete g.format.independentColors;
  const map = (draft.groupColors ??= {});
  t.datasets.forEach((d, i) => {
    const k = groupKey(d.title);
    if (k && !(k in map)) map[k] = resolveStyle(g, i, t.kind === "grouped").color;
  });
}

/** Let one graph keep its own colors. */
export function unlinkGraph(draft: Project, graphId: string): void {
  const g = draft.graphs.find((x) => x.id === graphId);
  if (g) g.format.independentColors = true;
}

/** Is this graph showing project group colors for at least one of its data sets? */
export function graphLinked(p: Project, g: GraphSpec): boolean {
  if (!takesPart(g) || !p.groupColors) return false;
  const t = p.tables.find((x) => x.id === g.tableId);
  return !!t && graphTable(g, t).datasets.some((d) => groupKey(d.title) in p.groupColors!);
}
