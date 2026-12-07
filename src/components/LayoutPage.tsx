import type { LayoutSpec, Project } from "../types";
import { PAGE_SIZES, letter } from "../lib/factory";
import { GraphView } from "../graph/GraphView";
import { runAnalysis } from "../lib/analyses";

export function pageSize(l: LayoutSpec): { w: number; h: number } {
  const s = PAGE_SIZES[l.page];
  return l.orientation === "portrait" ? { w: s.w, h: s.h } : { w: s.h, h: s.w };
}

/** Static SVG rendering of a multi-panel figure page (used on screen and for export). */
export function LayoutPage({ layout, project, standalone }: { layout: LayoutSpec; project: Project; standalone?: boolean }) {
  const { w, h } = pageSize(layout);
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: "block", width: "100%", height: "100%" }}>
      <rect x={0} y={0} width={w} height={h} fill="#ffffff" />
      {layout.panels.map((pn, i) => {
        const g = project.graphs.find((x) => x.id === pn.graphId);
        const t = g && project.tables.find((x) => x.id === g.tableId);
        if (!g || !t) return null;
        const results = project.analyses.filter((a) => a.tableId === t.id).map((a) => runAnalysis(a, t));
        return (
          <g key={pn.id}>
            <GraphView graph={g} table={t} results={results} idSuffix={`-${pn.id}`} nested={{ x: pn.x, y: pn.y, width: pn.w, height: pn.h }} />
            {layout.showLabels && (
              <text x={pn.x + 2} y={pn.y + layout.labelSize * 0.9} fontSize={layout.labelSize} fontWeight="bold" fontFamily={layout.labelFont}>
                {letter(i)}
              </text>
            )}
          </g>
        );
      })}
      {!standalone && null}
    </svg>
  );
}
