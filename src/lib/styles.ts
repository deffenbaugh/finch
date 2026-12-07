import { getSettings } from "./settings";
import type { AxisFormat, BracketStyle, DatasetStyle, GraphFormat, GraphKind, GraphSpec, LineDash, SymbolShape } from "../types";
import { darken, lighten, paletteColor } from "./palettes";

export const SYMBOL_SHAPES: SymbolShape[] = ["circle", "square", "triangle", "diamond", "triangleDown", "hexagon", "star", "plus", "cross"];

export const DASH_ARRAY: Record<LineDash, string | undefined> = {
  solid: undefined,
  dash: "5 3",
  longdash: "10 4",
  dot: "1.2 2.4",
  dashdot: "7 3 1.5 3",
};

export function dashArray(d: LineDash | undefined, width = 1): string | undefined {
  const base = DASH_ARRAY[d ?? "solid"];
  if (!base) return undefined;
  const k = Math.max(1, width);
  return base
    .split(" ")
    .map((x) => String(Math.round(Number(x) * k * 10) / 10))
    .join(" ");
}

export const DEFAULT_BRACKET_STYLE: BracketStyle = {
  lineWidth: 1,
  color: "#000000",
  dash: "solid",
  tipLength: 5,
  fontSize: null,
  labelColor: "#000000",
  bold: false,
  gap: 9,
  spacing: 18,
};

export function axisDefaults(title: string): AxisFormat {
  return {
    title,
    scale: "linear",
    auto: true,
    min: 0,
    max: 100,
    major: null,
    minorCount: 0,
    tickDir: "out",
    labelAngle: 0,
    grid: false,
    show: true,
    thickness: null,
    color: "#000000",
    tickLength: 5,
    minorTickLength: 3,
    reverse: false,
    titleFontSize: null,
    titleBold: true,
    titleItalic: false,
    titleColor: "#000000",
    showLabels: true,
    labelFontSize: null,
    labelBold: false,
    labelColor: "#000000",
    numberFormat: "auto",
    decimals: null,
    thousands: false,
    prefix: "",
    suffix: "",
    gridColor: "#d9d9d9",
    gridWidth: 0.5,
    gridDash: "solid",
    minorGrid: false,
    refLines: [],
    breakEnabled: false,
    breakFrom: 0,
    breakTo: 0,
    breakPosition: 0.3,
  };
}

export function formatDefaults(): Omit<GraphFormat, "xAxis" | "yAxis"> {
  const pref = getSettings();
  return {
    width: 260,
    height: 220,
    title: "",
    titleFontSize: null,
    titleBold: true,
    fontFamily: pref.graphFont,
    fontSize: pref.graphFontSize,
    axisThickness: 1,
    palette: pref.palette,
    errorBar: pref.errorBar === "auto" ? "sd" : pref.errorBar,
    showPoints: true,
    pointSize: 5,
    pointLayout: "aligned",
    barFill: "light",
    barWidth: 0.7,
    boxWhiskers: "tukey",
    centerLine: "mean",
    connectLine: false,
    showFit: true,
    showBand: true,
    showCensorTicks: true,
    showLegend: true,
    pLabelStyle: pref.pLabelStyle,
    frame: "axes",
    axisOffset: 6,
    xAxisAt: "bottom",
    plotBackground: "#ffffff",
    pageBackground: "#ffffff",
    legendPosition: "right",
    legendFontSize: null,
    legendFrame: false,
    legendDx: 0,
    legendDy: 0,
    bracketStyle: { ...DEFAULT_BRACKET_STYLE },
    kmShowBand: false,
    kmAtRisk: false,
    kmPercent: true,
  };
}

/** Fill in any formatting fields missing from older project files. */
export function migrateGraph(g: GraphSpec): GraphSpec {
  const f = g.format as Partial<GraphFormat>;
  g.format = {
    ...formatDefaults(),
    ...f,
    bracketStyle: { ...DEFAULT_BRACKET_STYLE, ...(f.bracketStyle ?? {}) },
    xAxis: { ...axisDefaults(""), ...(f.xAxis ?? {}) },
    yAxis: { ...axisDefaults(""), ...(f.yAxis ?? {}) },
  } as GraphFormat;
  g.brackets ??= [];
  g.datasetStyles ??= {};
  g.annotations ??= [];
  g.shapes ??= [];
  return g;
}

/** Fully resolved appearance for one data set. */
export interface ResolvedStyle {
  color: string;
  legendLabel?: string;
  showSymbols: boolean;
  symbolShape: SymbolShape;
  symbolSize: number;
  symbolFill: string;
  symbolBorderColor: string;
  symbolBorderWidth: number;
  barFill: string;
  barOpacity: number;
  barBorderColor: string;
  barBorderWidth: number;
  barPattern: NonNullable<DatasetStyle["barPattern"]>;
  errorColor: string;
  errorWidth: number;
  errorCapWidth: number;
  errorDirection: "both" | "above" | "below";
  lineShow: boolean;
  lineColor: string;
  lineWidth: number;
  lineDash: LineDash;
  fitShow: boolean;
  fitColor: string;
  fitWidth: number;
  fitDash: LineDash;
  bandShow: boolean;
  bandColor: string;
  bandOpacity: number;
  centerColor: string;
  centerWidth: number;
}

export function resolveStyle(graph: GraphSpec, ds: number, grouped = false): ResolvedStyle {
  const kind: GraphKind = graph.kind;
  const f = graph.format;
  const o: DatasetStyle = { ...(f.datasetDefaults ?? {}), ...(graph.datasetStyles?.[ds] ?? {}) };
  const color = o.color ?? paletteColor(f.palette, ds);
  const aw = Math.max(0.75, f.axisThickness);
  const isBarLike = kind === "bar" || kind === "contingencyBar" || kind === "box" || kind === "violin" || kind === "stacked" || kind === "stacked100" || kind === "histogram" || kind === "pie" || kind === "donut" || kind === "heatmap";
  const solid = f.barFill === "solid";
  const defaultBarFill = f.barFill === "solid" ? color : f.barFill === "light" ? lighten(color, 0.6) : "#ffffff";
  const defaultShape: SymbolShape = kind === "km" ? "plus" : kind === "xy" || grouped ? SYMBOL_SHAPES[ds % SYMBOL_SHAPES.length] : "circle";
  const defaultSymbolFill = kind === "bar" && solid ? "#1b1b1b" : kind === "box" || kind === "violin" ? darken(color, 0.2) : color;
  const hollow = !!o.symbolHollow;
  return {
    color,
    legendLabel: o.legendLabel,
    showSymbols: o.showSymbols ?? (isBarLike ? f.showPoints : true),
    symbolShape: o.symbolShape ?? defaultShape,
    symbolSize: o.symbolSize ?? f.pointSize,
    symbolFill: hollow ? "none" : o.symbolFill ?? defaultSymbolFill,
    symbolBorderColor: o.symbolBorderColor ?? (kind === "bar" && solid ? "#ffffff" : darken(color, 0.35)),
    symbolBorderWidth: o.symbolBorderWidth ?? (hollow ? 1.2 : 0.6),
    barFill: o.barFill ?? defaultBarFill,
    barOpacity: o.barOpacity ?? 1,
    barBorderColor: o.barBorderColor ?? (solid ? darken(color, 0.35) : color),
    barBorderWidth: o.barBorderWidth ?? aw,
    barPattern: o.barPattern ?? "none",
    errorColor: o.errorColor ?? (kind === "xy" ? color : solid || kind === "scatter" ? "#000000" : darken(color, 0.2)),
    errorWidth: o.errorWidth ?? aw,
    errorCapWidth: o.errorCapWidth ?? 8,
    errorDirection: o.errorDirection ?? "both",
    lineShow: o.lineShow ?? (kind === "km" ? true : kind === "beforeAfter" ? f.pairedLines !== false : f.connectLine),
    lineColor: o.lineColor ?? (kind === "beforeAfter" ? "#555555" : color),
    lineWidth: o.lineWidth ?? (kind === "km" ? Math.max(1.2, f.axisThickness * 1.5) : kind === "beforeAfter" ? Math.max(0.6, f.axisThickness * 0.8) : Math.max(1, f.axisThickness * 1.2)),
    lineDash: o.lineDash ?? "solid",
    fitShow: o.fitShow ?? f.showFit,
    fitColor: o.fitColor ?? color,
    fitWidth: o.fitWidth ?? Math.max(1.2, f.axisThickness * 1.5),
    fitDash: o.fitDash ?? "solid",
    bandShow: o.bandShow ?? (kind === "km" ? f.kmShowBand : f.showBand),
    bandColor: o.bandColor ?? color,
    bandOpacity: o.bandOpacity ?? 0.15,
    centerColor: o.centerColor ?? "#000000",
    centerWidth: o.centerWidth ?? Math.max(1, f.axisThickness * 1.4),
  };
}
