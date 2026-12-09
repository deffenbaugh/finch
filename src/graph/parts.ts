/**
 * Graph parts: the smaller pieces of a graph that don't belong to one data set
 * (non-significant volcano points, cutoff and reference lines, point labels,
 * heat-map cell borders, stacked-bar outlines…). Each can be clicked and styled;
 * settings live in `format.parts[id]`, and anything unset uses the default here.
 */
import type { GraphFormat, GraphKind, GraphPartId, PartStyle } from "../types";

export type { GraphPartId, PartStyle } from "../types";

type Field = keyof PartStyle;

interface PartInfo {
  label: string | ((kind: GraphKind) => string);
  fields: Field[];
  defaults: PartStyle;
  /** Explains what the part is, shown under its settings. */
  hint?: string;
}

export const PART_INFO: Record<GraphPartId, PartInfo> = {
  volcanoNS: {
    label: "Non-significant points",
    fields: ["show", "fill", "color", "size"],
    defaults: { show: true, fill: "#b8bfc7", color: "#8a939d" },
    hint: "Rows that miss the P value or difference cutoff. The significant points take the colors of data sets A (up) and B (down).",
  },
  volcanoGuides: { label: "Cutoff lines", fields: ["show", "color", "width", "dash"], defaults: { show: true, color: "#888888", dash: "dash" } },
  pointLabels: { label: "Point labels", fields: ["show", "color", "fontSize", "count"], defaults: { show: true, color: "#333333", count: 15 }, hint: "The most significant points are labeled with their row titles." },
  refLine: {
    label: (k) => (k === "roc" ? "Line of no discrimination" : k === "qq" ? "Line of identity" : k === "forest" ? "Line of no effect" : "Zero line"),
    fields: ["show", "color", "width", "dash"],
    defaults: { show: true, color: "#777777", dash: "dash" },
  },
  statLabel: { label: (k) => (k === "roc" ? "AUC label" : "Label"), fields: ["show", "color", "fontSize"], defaults: { show: true, color: "#000000" } },
  baLimits: { label: "Limits of agreement", fields: ["show", "color", "width", "dash"], defaults: { show: true, color: "#666666", dash: "dash" }, hint: "The bias line takes the color of the data set's line." },
  heatCells: { label: "Cell borders", fields: ["color", "width", "fill"], defaults: { color: "#ffffff", width: 0.5, fill: "#eeeeee" }, hint: "Fill is used for empty cells." },
  colorBar: { label: "Color scale", fields: ["show", "color", "fontSize"], defaults: { show: true, color: "#000000" } },
  stackOutline: {
    label: "Bar outlines",
    fields: ["show", "color", "width"],
    defaults: { show: true, color: "#000000", width: 0.75 },
    hint: "The outline of each stacked bar and the lines between its segments.",
  },
  atRisk: { label: "Number at risk", fields: ["color"], defaults: { color: "#000000" } },
};

export function partLabel(id: GraphPartId, kind: GraphKind): string {
  const l = PART_INFO[id].label;
  return typeof l === "function" ? l(kind) : l;
}

/** Sizes that follow the graph's base font size, line thickness and point size unless set. */
export function partAuto(id: GraphPartId, f: Pick<GraphFormat, "fontSize" | "axisThickness" | "pointSize">): PartStyle {
  const line = Math.max(0.6, f.axisThickness * 0.8);
  switch (id) {
    case "volcanoNS":
      return { size: f.pointSize * 0.9 };
    case "volcanoGuides":
    case "refLine":
      return { width: line };
    case "baLimits":
      return { width: Math.max(0.75, f.axisThickness) };
    case "pointLabels":
      return { fontSize: f.fontSize * 0.75 };
    case "statLabel":
      return { fontSize: f.fontSize };
    case "colorBar":
      return { fontSize: f.fontSize * 0.85 };
    default:
      return {};
  }
}

/** The part's settings: what the user set, over the renderer's defaults for this spot, over the part's defaults. */
export function partStyle(f: Pick<GraphFormat, "parts" | "fontSize" | "axisThickness" | "pointSize">, id: GraphPartId, auto: PartStyle = {}): PartStyle & { show: boolean } {
  const out: PartStyle = { ...PART_INFO[id].defaults, ...partAuto(id, f), ...auto };
  for (const [k, v] of Object.entries(f.parts?.[id] ?? {})) if (v !== undefined && v !== null) (out as Record<string, unknown>)[k] = v;
  return { ...out, show: out.show !== false };
}

/** The parts each graph kind draws, in the order they are listed under "Format graph". */
export function partsFor(kind: GraphKind, opts: { atRisk?: boolean } = {}): GraphPartId[] {
  switch (kind) {
    case "volcano":
      return ["volcanoNS", "volcanoGuides", "pointLabels"];
    case "qq":
    case "residuals":
    case "forest":
      return ["refLine"];
    case "roc":
      return ["refLine", "statLabel"];
    case "blandAltman":
      return ["baLimits", "refLine"];
    case "heatmap":
    case "corrmatrix":
      return ["heatCells", "colorBar"];
    case "stacked":
    case "stacked100":
      return ["stackOutline"];
    case "km":
      return opts.atRisk ? ["atRisk"] : [];
    default:
      return [];
  }
}
