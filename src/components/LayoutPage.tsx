import type { LayoutPanel, LayoutSpec, Project } from "../types";
import { PAGE_SIZES, letter } from "../lib/factory";
import { GraphView } from "../graph/GraphView";
import { runAnalysis } from "../lib/analyses";
import { LayoutContentSvg } from "./LayoutContent";

export function pageSize(l: LayoutSpec): { w: number; h: number } {
  const s = PAGE_SIZES[l.page];
  return l.orientation === "portrait" ? { w: s.w, h: s.h } : { w: s.h, h: s.w };
}

/** Number of pages of a layout (at least 1, and enough for every panel). */
export function pageCount(l: LayoutSpec): number {
  return Math.max(1, l.pages ?? 1, ...l.panels.map((p) => (p.page ?? 0) + 1));
}

/** The page each layout is showing on screen (set by the layout view), for copy and other "this page" actions. */
const shownPages = new Map<string, number>();

export function setShownLayoutPage(layoutId: string, page: number): void {
  shownPages.set(layoutId, page);
}

/** The page of a layout shown on screen (0 when it has not been shown), kept within the layout's pages. */
export function shownLayoutPage(l: LayoutSpec): number {
  return Math.max(0, Math.min(pageCount(l) - 1, shownPages.get(l.id) ?? 0));
}

/** Panels on one page of a layout. */
export const panelsOnPage = (l: LayoutSpec, page: number): LayoutPanel[] => l.panels.filter((p) => (p.page ?? 0) === page);

/** Panel label ("A", "B"…) of each graph panel: graphs are lettered in order across all pages. */
export function panelLetters(l: LayoutSpec): Map<string, string> {
  const m = new Map<string, string>();
  let i = 0;
  const order = [...l.panels].sort((a, b) => (a.page ?? 0) - (b.page ?? 0));
  for (const p of order) if (!p.content) m.set(p.id, letter(i++));
  return m;
}

/** Height kept free at the top of each graph panel for its label, so the letter never sits on the graph. */
export function labelBand(l: LayoutSpec): number {
  return l.showLabels ? Math.round(l.labelSize * 1.2 * 10) / 10 : 0;
}

/** The box a panel's graph is drawn in: the panel, less the label band at the top. */
export function graphBox(l: LayoutSpec, pn: LayoutPanel): { x: number; y: number; width: number; height: number } {
  const band = Math.min(labelBand(l), pn.h * 0.4);
  return { x: pn.x, y: pn.y + band, width: pn.w, height: Math.max(1, pn.h - band) };
}

/** Static SVG rendering of one page of a multi-panel figure (used on screen and for export). */
export function LayoutPage({ layout, project, standalone, pageIndex = 0 }: { layout: LayoutSpec; project: Project; standalone?: boolean; pageIndex?: number }) {
  const { w, h } = pageSize(layout);
  const letters = panelLetters(layout);
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: "block", width: "100%", height: "100%" }}>
      <rect x={0} y={0} width={w} height={h} fill="#ffffff" />
      {panelsOnPage(layout, pageIndex).map((pn) => {
        if (pn.content) return <LayoutContentSvg key={pn.id} pn={pn} project={project} />;
        const g = project.graphs.find((x) => x.id === pn.graphId);
        const t = g && project.tables.find((x) => x.id === g.tableId);
        if (!g || !t) return null;
        const results = project.analyses.filter((a) => a.tableId === t.id).map((a) => runAnalysis(a, t));
        return (
          <g key={pn.id}>
            <GraphView graph={g} table={t} results={results} idSuffix={`-${pn.id}`} nested={graphBox(layout, pn)} />
            {layout.showLabels && (
              <text x={pn.x + 2} y={pn.y + layout.labelSize * 0.9} fontSize={layout.labelSize} fontWeight="bold" fontFamily={layout.labelFont}>
                {letters.get(pn.id)}
              </text>
            )}
          </g>
        );
      })}
      {!standalone && null}
    </svg>
  );
}
