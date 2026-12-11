import type { AxisFormat, DataSet, DataTable, EntryMode, GraphFormat, GraphKind, GraphSpec, InfoSheet, LayoutSpec, TableKind } from "../types";
import { uid } from "./ids";
import { getSettings } from "./settings";
import { axisDefaults, formatDefaults } from "./styles";

export const TABLE_KIND_LABEL: Record<TableKind, string> = {
  xy: "XY",
  column: "Column",
  grouped: "Grouped",
  contingency: "Contingency",
  survival: "Survival",
  nested: "Nested",
  multivar: "Multiple variables",
};

export function letter(i: number): string {
  let s = "";
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

export function subcolumnCount(t: Pick<DataTable, "entryMode" | "replicates" | "kind">): number {
  if (t.kind === "contingency" || t.kind === "survival") return 1;
  if (t.entryMode === "meanSdN" || t.entryMode === "meanSemN") return 3;
  return Math.max(1, t.replicates);
}

export function newDataSet(title: string, nSub: number, nRows: number): DataSet {
  return { id: uid("ds"), title, values: Array.from({ length: nSub }, () => new Array(nRows).fill(null)) };
}

export function newTable(kind: TableKind, opts: { name?: string; replicates?: number; entryMode?: EntryMode; datasets?: number; rows?: number } = {}): DataTable {
  const replicates = kind === "nested" ? opts.replicates ?? 3 : kind === "column" || kind === "contingency" || kind === "survival" || kind === "multivar" ? 1 : opts.replicates ?? 3;
  const entryMode: EntryMode = kind === "xy" || kind === "grouped" || kind === "column" ? opts.entryMode ?? "replicates" : "replicates";
  const nRows = opts.rows ?? (kind === "contingency" ? 2 : kind === "grouped" ? 3 : 10);
  const nds = opts.datasets ?? (kind === "contingency" ? 2 : kind === "survival" ? 2 : 3);
  const t: DataTable = {
    id: uid("tbl"),
    name: opts.name ?? `Data ${TABLE_KIND_LABEL[kind]}`,
    kind,
    entryMode,
    replicates,
    xTitle: kind === "survival" ? "Days elapsed" : "X",
    x: new Array(nRows).fill(null),
    rowTitles: new Array(nRows).fill("").map((_, i) => (kind === "grouped" ? `Row ${i + 1}` : kind === "contingency" ? (i === 0 ? "Outcome 1" : `Outcome ${i + 1}`) : "")),
    datasets: [],
    nRows,
    excluded: [],
  };
  const nSub = subcolumnCount(t);
  const defaultTitle = (i: number) =>
    kind === "multivar" ? `Variable ${letter(i)}` : kind === "contingency" || kind === "survival" || kind === "grouped" || kind === "nested" ? `Group ${letter(i)}` : `Data Set-${letter(i)}`;
  for (let i = 0; i < nds; i++) t.datasets.push(newDataSet(defaultTitle(i), nSub, nRows));
  return t;
}

export function defaultAxis(title: string, overrides: Partial<AxisFormat> = {}): AxisFormat {
  return { ...axisDefaults(title), ...overrides };
}

export function defaultGraphKind(kind: TableKind): GraphKind {
  switch (kind) {
    case "xy":
      return "xy";
    case "survival":
      return "km";
    case "contingency":
      return "contingencyBar";
    case "nested":
      return "nestedScatter";
    case "multivar":
      return "corrmatrix";
    default:
      return "bar";
  }
}

/** Graph kinds that need raw values (not available for Mean / SD / N tables). */
const RAW_ONLY: GraphKind[] = ["beforeAfter", "histogram", "qq", "roc", "box", "violin", "volcano", "estimation", "blandAltman", "ecdf"];

/** Graph kinds whose X axis shows groups (categories) rather than numbers. */
export function hasCategoryAxis(kind: GraphKind): boolean {
  return ["bar", "scatter", "box", "violin", "beforeAfter", "contingencyBar", "stacked", "stacked100", "heatmap", "corrmatrix", "nestedScatter", "superplot", "estimation", "floatingBar"].includes(kind);
}

/** Graph kinds that can be drawn sideways (bars, dot plots and boxes of groups). */
export const HORIZONTAL_KINDS: ReadonlySet<GraphKind> = new Set<GraphKind>(["bar", "scatter", "box", "violin", "beforeAfter", "contingencyBar", "stacked", "stacked100", "nestedScatter", "superplot", "floatingBar"]);

/** Families of graph kinds whose formatting can be copied between each other without surprises. */
function formatFamily(kind: GraphKind): string {
  if (kind === "pie" || kind === "donut") return "pie";
  if (kind === "heatmap" || kind === "corrmatrix") return "heat";
  if (kind === "forest") return "forest";
  return hasCategoryAxis(kind) ? "category" : "numeric";
}

/** True when one graph's formatting suits another graph of the given kind (same family of graph types). */
export function formatCompatible(a: GraphKind, b: GraphKind): boolean {
  return formatFamily(a) === formatFamily(b);
}

export function allowedGraphKinds(kind: TableKind, summaryMode = false): Array<{ id: GraphKind; label: string }> {
  const all = graphKindsFor(kind);
  return summaryMode ? all.filter((k) => !RAW_ONLY.includes(k.id)) : all;
}

function graphKindsFor(kind: TableKind): Array<{ id: GraphKind; label: string }> {
  switch (kind) {
    case "xy":
      return [
        { id: "xy", label: "XY: points, lines & fitted curves" },
        { id: "residuals", label: "Residuals of the curve fit / regression" },
      ];
    case "survival":
      return [{ id: "km", label: "Kaplan-Meier survival curve" }];
    case "nested":
      return [
        { id: "nestedScatter", label: "Nested scatter (each subcolumn separately)" },
        { id: "superplot", label: "SuperPlot (replicates colored by subcolumn, subcolumn means)" },
        { id: "bar", label: "Bar of pooled values + points" },
        { id: "scatter", label: "Scatter dot plot (pooled)" },
        { id: "box", label: "Box & whiskers (pooled)" },
        { id: "violin", label: "Violin plot (pooled)" },
      ];
    case "contingency":
      return [
        { id: "contingencyBar", label: "Grouped bars (counts)" },
        { id: "pie", label: "Pie chart (column totals)" },
        { id: "donut", label: "Donut chart (column totals)" },
      ];
    case "multivar":
      return [
        { id: "corrmatrix", label: "Correlation matrix (heat map of r)" },
        { id: "scatter", label: "Scatter dot plot of each variable" },
        { id: "box", label: "Box & whiskers of each variable" },
        { id: "bar", label: "Bar + points of each variable" },
        { id: "violin", label: "Violin plot of each variable" },
        { id: "qq", label: "QQ plot (normality check)" },
        { id: "histogram", label: "Histogram" },
        { id: "bubble", label: "Bubble plot (X, Y, size and color variables)" },
        { id: "ecdf", label: "Cumulative distribution of each variable" },
      ];
    case "column":
      return [
        { id: "bar", label: "Bar + individual points" },
        { id: "scatter", label: "Scatter dot plot" },
        { id: "box", label: "Box & whiskers" },
        { id: "violin", label: "Violin plot" },
        { id: "beforeAfter", label: "Before-after (paired)" },
        { id: "histogram", label: "Histogram (frequency distribution)" },
        { id: "roc", label: "ROC curve (A = controls, B = patients)" },
        { id: "qq", label: "QQ plot (normality check)" },
        { id: "pie", label: "Pie chart (parts of whole)" },
        { id: "donut", label: "Donut chart (parts of whole)" },
        { id: "estimation", label: "Estimation plot (A vs B, mean difference with 95% CI)" },
        { id: "floatingBar", label: "Floating bars (min to max, or mean ± SD)" },
        { id: "blandAltman", label: "Bland-Altman agreement (A and B paired by row)" },
        { id: "ecdf", label: "Cumulative distribution (step plot)" },
        { id: "forest", label: "Forest plot (mean and 95% CI of each data set, or analysis results)" },
      ];
    case "grouped":
      return [
        { id: "bar", label: "Grouped bars + points" },
        { id: "scatter", label: "Grouped scatter dot plot" },
        { id: "box", label: "Grouped box & whiskers" },
        { id: "violin", label: "Grouped violin plot" },
        { id: "stacked", label: "Stacked bars" },
        { id: "stacked100", label: "Stacked bars, 100% (fraction of total)" },
        { id: "heatmap", label: "Heat map (mean of each cell)" },
        { id: "volcano", label: "Volcano plot (A vs B at each row)" },
        { id: "floatingBar", label: "Floating bars (min to max, or mean ± SD)" },
        { id: "forest", label: "Forest plot (A = estimate, B = lower, C = upper limit per row)" },
      ];
  }
}

/** Axis titles that suit a graph type (null = keep the table-based default). */
export function kindAxisTitles(t: DataTable, kind: GraphKind): { x: string; y: string } | null {
  switch (kind) {
    case "histogram":
      return { x: "Value", y: "Number of values" };
    case "qq":
      return { x: "Predicted (normal distribution)", y: "Actual" };
    case "volcano":
      return { x: `Difference (${t.datasets[1]?.title ?? "B"} - ${t.datasets[0]?.title ?? "A"})`, y: "-log10(P value)" };
    case "stacked100":
      return { x: "", y: "Percent of total" };
    case "roc":
      return { x: "100% - Specificity%", y: "Sensitivity%" };
    case "residuals":
      return { x: t.xTitle || "X", y: "Residual" };
    case "blandAltman": {
      const a = t.datasets[0]?.title || "A";
      const b = t.datasets[1]?.title || "B";
      return { x: `Mean of ${a} and ${b}`, y: `Difference (${a} − ${b})` };
    }
    case "ecdf":
      return { x: "Value", y: "Cumulative percent" };
    case "forest":
      return { x: "Estimate (95% CI)", y: "" };
    case "bubble":
      return { x: t.datasets[0]?.title || "X", y: t.datasets[1]?.title || "Y" };
    case "heatmap":
    case "corrmatrix":
    case "pie":
    case "donut":
      return { x: "", y: "" };
    default:
      return null;
  }
}

export function defaultFormat(t: DataTable, kind: GraphKind): GraphFormat {
  return withGraphPrefs(automaticFormat(t, kind));
}

/**
 * The preferences in one section that can safely be applied: plain values whose type matches the
 * automatic value (a value whose automatic setting is unset or null may be any plain value).
 */
function prefsMatching<T extends object>(prefs: unknown, base: T | null): Partial<T> {
  const out: Record<string, unknown> = {};
  if (typeof prefs !== "object" || prefs === null || Array.isArray(prefs)) return out as Partial<T>;
  for (const [k, v] of Object.entries(prefs as Record<string, unknown>)) {
    if (v === null || v === undefined || typeof v === "object" || typeof v === "function" || (typeof v === "number" && !Number.isFinite(v))) continue;
    const cur = base ? (base as Record<string, unknown>)[k] : undefined;
    if (cur !== undefined && cur !== null && typeof cur !== typeof v) continue;
    out[k] = v;
  }
  return out as Partial<T>;
}

/** Apply the user's Graph preferences on top of Finch's automatic formatting. */
export function withGraphPrefs(f: GraphFormat): GraphFormat {
  const gp = getSettings().graph;
  const fmt = prefsMatching(gp.format, f);
  const bracket = prefsMatching(gp.bracket, f.bracketStyle);
  const dataset = prefsMatching(gp.dataset, null);
  const out: GraphFormat = {
    ...f,
    ...fmt,
    bracketStyle: { ...f.bracketStyle, ...bracket },
    xAxis: { ...f.xAxis, ...prefsMatching(gp.axis, f.xAxis) },
    yAxis: { ...f.yAxis, ...prefsMatching(gp.axis, f.yAxis) },
    ...(Object.keys(dataset).length ? { datasetDefaults: { ...dataset } } : {}),
  };
  // survival as a fraction: the default 0–100 % axis becomes 0–1
  if (f.kmPercent && !out.kmPercent && !out.yAxis.auto && out.yAxis.max === 100 && /survival/i.test(out.yAxis.title)) {
    out.yAxis = { ...out.yAxis, max: 1, major: out.yAxis.major ? out.yAxis.major / 100 : null, title: out.yAxis.title === "Percent survival" ? "Fraction survival" : out.yAxis.title };
  }
  return out;
}

function automaticFormat(t: DataTable, kind: GraphKind): GraphFormat {
  const yTitle = t.kind === "survival" ? "Percent survival" : t.kind === "contingency" ? "Count" : "Y axis";
  const kt = kindAxisTitles(t, kind);
  const square = kind === "corrmatrix" || kind === "qq" || kind === "volcano" || kind === "pie" || kind === "donut" || kind === "roc" || kind === "bubble" || kind === "blandAltman";
  return {
    ...formatDefaults(),
    ...(getSettings().graphTitleFromTable ? { title: t.name } : {}),
    ...(square ? { height: kind === "corrmatrix" ? Math.max(160, Math.min(420, 36 * t.datasets.length)) : 240 } : {}),
    ...(kind === "corrmatrix" ? { heatPalette: "blueRed" as const, heatShowValues: true, heatRange: [-1, 1] as [number, number] } : {}),
    ...(kind === "pie" || kind === "donut" || kind === "stacked" || kind === "stacked100" ? { barFill: "solid" as const } : {}),
    ...(kind === "forest" ? { height: Math.max(100, Math.min(480, 22 * (t.kind === "grouped" && t.datasets.length >= 3 ? t.nRows : t.datasets.length) + 20)) } : {}),
    width: kind === "corrmatrix" ? Math.max(160, Math.min(420, 36 * t.datasets.length)) : square ? 240 : kind === "xy" || kind === "km" || kind === "histogram" ? 300 : kind === "heatmap" ? Math.max(120, 40 * t.datasets.length) : kind === "stacked" || kind === "stacked100" ? Math.max(140, Math.min(360, 55 * Math.max(2, t.nRows))) : Math.max(180, Math.min(420, 60 * Math.max(3, t.datasets.length) + (t.kind === "grouped" ? 80 * t.nRows : 0))),
    errorBar: getSettings().errorBar !== "auto" ? (getSettings().errorBar as GraphFormat["errorBar"]) : kind === "violin" ? "quartiles" : kind === "scatter" ? "sem" : "sd",
    centerLine: kind === "scatter" ? "mean" : "median",
    showLegend: ((t.kind !== "column" && t.kind !== "nested" && t.kind !== "multivar") || kind === "histogram" || kind === "qq" || kind === "pie" || kind === "donut" || kind === "ecdf") && kind !== "bubble" && kind !== "forest" && kind !== "blandAltman" && kind !== "estimation",
    ...(kind === "pie" || kind === "donut" ? { legendPosition: "right" as const } : {}),
    xAxis: defaultAxis(kt ? kt.x : (t.kind === "xy" || t.kind === "survival") && t.xTitle && t.xTitle !== "X" ? t.xTitle : t.kind === "grouped" && t.rowFactorTitle?.trim() ? t.rowFactorTitle.trim() : "X axis"),
    yAxis: defaultAxis(kt ? kt.y : yTitle, t.kind === "survival" ? { auto: false, min: 0, max: 100, major: 25 } : kind === "stacked100" ? { auto: false, min: 0, max: 100, major: 25 } : {}),
    y2Axis: defaultAxis(""),
  };
}

export function newGraph(t: DataTable, kind?: GraphKind, name?: string): GraphSpec {
  const k = kind ?? defaultGraphKind(t.kind);
  return { id: uid("gr"), name: name ?? t.name, tableId: t.id, kind: k, format: defaultFormat(t, k), brackets: [], datasetStyles: {}, annotations: [] };
}

export function newLayout(name = "Layout 1"): LayoutSpec {
  return { id: uid("lay"), name, page: "letter", orientation: "portrait", panels: [], showLabels: true, labelSize: 16, labelFont: "Arial" };
}

export function newInfo(name = "Project info"): InfoSheet {
  return { id: uid("info"), name, title: "", date: new Date().toISOString().slice(0, 10), experimenter: "", protocol: "", notes: "" };
}

export const PAGE_SIZES = { letter: { w: 612, h: 792 }, a4: { w: 595.28, h: 841.89 } };
